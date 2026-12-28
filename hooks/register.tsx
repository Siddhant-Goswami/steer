import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { Board, Guess } from '../types'
import {
  EMPTY,
  SCHEMA,
  SYSTEM,
  addOwn,
  choicesOf,
  drop,
  merge,
  noteFor,
  parseReply,
  pick,
  promptFor,
  sessionText,
} from './watch.ts'

const PANE = 'steer'
const TITLE = 'What Claude is guessing'
// Between two looks in one turn. The end of a turn is always looked at.
const GAP_MS = 45_000
// How far into a turn the first look comes: Claude has begun by then.
const HEAD_START_MS = 12_000

const boardAtom = atom({ plugin: 'steer', key: 'board' } as const, EMPTY, { shape: 'board-1' })
const change = ($: EngineInterface, fn: (board: Board) => Board) =>
  update($, boardAtom, fn, { lasts: 'transcript' })

let isLooking = false
let lastLookAt = 0
let lastRead = ''
// The choices Claude was last told. A reload tells it once more, which is harmless.
let told = ''

const keptKey = async ($: EngineInterface): Promise<string> => `kept:${await $.session.root()}`

const keptRules = async ($: EngineInterface): Promise<Guess[]> => {
  const held = await $.store.get(await keptKey($))

  return Array.isArray(held) ? (held as Guess[]) : []
}

const withKept = (board: Board, kept: readonly Guess[]): Board => {
  const have = new Set(board.guesses.map(guess => guess.id))
  const missing = kept.filter(guess => !have.has(guess.id))

  return missing.length === 0
    ? board
    : { ...board, guesses: [...missing.map(guess => ({ ...guess, turn: board.turn })), ...board.guesses] }
}

/** Saves what is marked as kept, for the next session in this project. */
const saveKept = async ($: EngineInterface, board: Board): Promise<void> => {
  const kept = board.guesses.filter(guess => guess.by === 'you' && guess.isKept)
  await $.store.set(await keptKey($), kept)
}

const isUp = async ($: EngineInterface): Promise<boolean> =>
  (await $.ui.panes()).some(pane => pane.id === PANE && pane.isPlaced)

/** Reads the session with a small model and redraws the panel. Never while it is closed. */
const look = async ($: EngineInterface, isTurnOver: boolean): Promise<void> => {
  if (isLooking) return
  const now = await $.clock.now()
  if (isLooking || (!isTurnOver && now - lastLookAt < GAP_MS)) return
  isLooking = true
  lastLookAt = now
  try {
    if (!(await isUp($))) return
    const messages = await $.session.messages({ last: 80 })
    if ('deny' in messages) return
    const session = sessionText(messages)
    if (session === '' || session === lastRead) return
    lastRead = session
    await change($, board => ({ ...board, watch: 'looking' }))
    const reply = await $.model.complete({
      model: 'haiku',
      system: SYSTEM,
      prompt: promptFor(session, await read($, boardAtom)),
      schema: SCHEMA,
      maxTokens: 1_500,
      timeoutMs: 40_000,
    })
    const found = reply.isAnswered ? parseReply(reply.text) : undefined
    await change($, board => (found === undefined ? { ...board, watch: 'failed' } : merge(board, found)))
  } catch (error) {
    $.ui.log(`steer: ${String(error)}`, { to: 'debug' })
    await change($, board => ({ ...board, watch: 'failed' }))
  } finally {
    isLooking = false
  }
}

/** The note Claude has not been given yet, if the person changed something. */
const untold = async ($: EngineInterface): Promise<string | undefined> => {
  const choices = choicesOf(await read($, boardAtom))
  if (choices === told) return undefined
  told = choices

  return noteFor(choices)
}

const statusLine = (board: Board): string => {
  if (board.watch === 'failed') return 'Could not check just now. Will try again.'
  if (board.summary !== '') return board.summary
  if (board.watch === 'looking') return 'Looking at the session...'

  return 'Guesses show up here once Claude starts working.'
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    const started = await next(e)
    // Headless runs (claude -p, scheduled loops) draw nothing and are never watched.
    if (!e.isInteractive) return started
    await $.command.register({
      name: 'steer',
      description: 'Show what Claude is guessing, and correct it with one click',
    })
    const kept = await keptRules($)
    await change($, board => withKept(board, kept))
    // The panel opens when it is asked for: every look uses the person's own allowance.
    // Kept rules reach Claude either way, so say that they are there.
    if (kept.length > 0) {
      $.ui.toast(kept.length === 1 ? 'Claude has a rule you kept. /steer shows it.' : `Claude has ${kept.length} rules you kept. /steer shows them.`)
    }

    return started
  })

  on('command.run', { command: 'steer' }, async $ => {
    await $.ui.open({ id: PANE, title: TITLE, columns: 46, focus: true })
    lastRead = ''
    $.clock.after(0, () => void look($, true))

    return { text: 'Panel open. Pick an option to correct a guess; close the panel to stop watching.' }
  })

  on('prompt.submit', async ($, e, next) => {
    if (e.command !== undefined || e.isMeta) return next(e)
    if (e.origin.kind === 'composer') {
      await change($, board => ({ ...board, turn: board.turn + 1 }))
      lastLookAt = (await $.clock.now()) - GAP_MS + HEAD_START_MS
    }
    const before = told
    const note = await untold($)
    if (note === undefined) return next(e)
    const entered = await next({ ...e, context: [...(e.context ?? []), note] })
    if (entered.drop !== undefined) told = before

    return entered
  })

  on('tool.call', async ($, e, next) => {
    const ran = await next(e)
    // Subagents have their own brief; the panel steers the main conversation.
    if (e.agentId !== undefined) return ran
    $.clock.after(0, () => void look($, false))
    if (ran.deny !== undefined) return ran
    const note = await untold($)

    return note === undefined ? ran : { ...ran, context: [...(ran.context ?? []), note] }
  })

  on('turn.complete', async ($, e, next) => {
    const done = await next(e)
    if (e.agentId === undefined && !e.isAborted) $.clock.after(0, () => void look($, true))

    return done
  })

  on('session.compact', async ($, e, next) => {
    const compacted = await next(e)
    // The summary may have lost the note, so the next step carries it again.
    if (e.agentId === undefined) told = ''

    return compacted
  })

  on('session.end', { reason: 'clear' }, async ($, e, next) => {
    const ended = await next(e)
    told = ''
    lastRead = ''
    const kept = await keptRules($)
    await change($, () => withKept(EMPTY, kept))

    return ended
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text, Button, Input } = $.ui.resolve(e)
    const board = await read($, boardAtom)
    let digit = 0
    // A new key for each rule added, so the field comes back empty.
    const added = [...board.guesses, ...board.dropped].filter(one => one.id.startsWith('own_')).length

    const guessRow = (guess: Guess) => (
      <Box flexDirection="column">
        <Text bold>{guess.ask}</Text>
        {guess.options.map((option, index) => {
          digit += 1
          const isNow = option === guess.now
          const isSet = isNow && guess.by === 'you'

          return (
            <Button
              key={`${guess.id}:${index}`}
              plain
              {...(digit <= 9 ? { hotkey: String(digit) } : {})}
              onPress={async () => {
                const board = await change($, held => pick(held, guess.id, option))
                await saveKept($, board)
              }}
            >
              <Text color={isSet ? 'success' : undefined} dimColor={!isNow}>
                {isNow ? '●' : '○'} {option}
              </Text>
            </Button>
          )
        })}
        <Box gap={2}>
          {guess.by === 'you' && (
            <Button
              key={`${guess.id}:keep`}
              plain
              dimColor
              label={guess.isKept ? '✓ kept for this project' : 'keep for this project'}
              onPress={async () => {
                const board = await change($, held => ({
                  ...held,
                  guesses: held.guesses.map(one =>
                    one.id === guess.id ? { ...one, isKept: !one.isKept } : one,
                  ),
                }))
                await saveKept($, board)
              }}
            />
          )}
          <Button
            key={`${guess.id}:drop`}
            plain
            dimColor
            label="remove"
            onPress={async () => {
              const board = await change($, held => drop(held, guess.id))
              await saveKept($, board)
            }}
          />
        </Box>
      </Box>
    )

    return (
      <Box flexDirection="column" gap={1}>
        <Text dimColor>{statusLine(board)}</Text>
        {board.guesses.length > 0 && (
          <Box flexDirection="column" gap={1} overflowY="scroll">
            {board.guesses.map(guessRow)}
          </Box>
        )}
        <Input
          key={`own:${added}`}
          placeholder="Add your own rule"
          submitLabel="add"
          onSubmit={async text => {
            const id = `own_${await $.clock.now()}`
            await change($, held => addOwn(held, text, id))
            // The next Enter keeps the rule. Left alone, it would land on whatever moved up.
            // Where focus cannot be moved, the rule is still added.
            await $.ui.focus({ requestId: PANE, key: `${id}:keep` }).catch(() => undefined)
          }}
        />
      </Box>
    )
  })
}
