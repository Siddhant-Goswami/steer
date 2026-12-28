import { describe, expect, mock, test } from 'claude-code/testing'

import type { Board } from '../types'
import { EMPTY, addOwn, choicesOf, drop, merge, noteFor, parseReply, pick, sessionText } from '../hooks/watch.ts'

const PLACE = {
  id: 'faq_place',
  ask: 'Put the new FAQ',
  options: ['at the end of the same page', 'on its own page'],
  now: 'at the end of the same page',
}
const TEXT = {
  id: 'text_amount',
  ask: 'Write each answer as',
  options: ['one or two lines', 'a full paragraph'],
  now: 'a full paragraph',
}
const looked = (guesses: object[], overruled: object[] = []) =>
  JSON.stringify({ summary: 'Adding an FAQ to the page.', guesses, overruled })

const PANE = {
  plugin: 'steer',
  component: 'Pane',
  requestId: 'steer',
  surface: 'terminal',
  props: {
    title: 'What Claude is guessing',
    isFocused: false,
    bodyColumns: 44,
    placement: 'dock',
    scroll: { offset: 0, bodyRows: 40 },
    view: {},
  },
} as const

/** A session with the panel up: what the model answers and what it was asked. */
const session = async ($: any, on: any, answer: () => string, isPlaced = true, kept: object[] = []) => {
  const stored = new Map<string, unknown>(kept.length > 0 ? [['kept:/work/site', kept]] : [])
  const seen = { asks: [] as string[], prompts: [] as any[], stored, opened: 0, toasts: [] as string[], said: 'Add an FAQ' }
  const clock = mock.clock(on)
  on('store.get', (_: unknown, e: any) => ({ value: seen.stored.get(e.key) }))
  on('store.set', (_: unknown, e: any) => {
    seen.stored.set(e.key, e.value)

    return { value: undefined }
  })
  on('session.root', () => ({ value: '/work/site' }))
  on('session.messages', () => ({
    value: [
      { role: 'user', text: seen.said, toolUses: [] },
      { role: 'assistant', text: 'I will add it.', toolUses: [] },
    ],
  }))
  on('command.register', () => ({ value: { command: 'steer' } }))
  on('ui.open', () => {
    seen.opened += 1

    return { value: { isPlaced } }
  })
  on('ui.toast', (_: unknown, e: any) => {
    seen.toasts.push(e.text)

    return { value: undefined }
  })
  on('ui.close', () => ({ value: undefined }))
  on('ui.panes', () => ({ value: [{ id: 'steer', title: '', isShown: true, isFocused: false, isPlaced }] }))
  on('model.complete', (_: unknown, e: any) => {
    seen.asks.push(e.prompt)

    return { value: { isAnswered: true, text: answer(), usage: {}, model: 'haiku' } }
  })
  on('session.start', (_: unknown, e: any) => ({ cwd: e.cwd }))
  on('session.end', () => ({}))
  on('session.compact', (_: unknown, e: any) => ({ messages: e.messages }))
  on('tool.call', () => ({ result: {} }))
  on('turn.complete', () => ({ text: '' }))
  on('prompt.submit', (_: unknown, e: any) => {
    seen.prompts.push(e)

    return { text: e.text, context: e.context, origin: e.origin }
  })
  await $.session.start({ cwd: '/work/site', surface: 'terminal', isInteractive: true })

  return {
    ...seen,
    seen,
    say: async (text: string) => {
      seen.said += `\n${text}`

      return $.prompt.submit({ text, wait: false, origin: { kind: 'composer' } })
    },
    endTurn: async () => {
      seen.said += '.'
      await $.turn.complete({ reason: 'answer', answer: 'done', durationMs: 1, isAborted: false, turnId: 't' })
      await clock.advance(1)
    },
    clock,
  }
}

describe('the panel in a session', () => {
  test('shows a guess, and one click reaches Claude at its next step, once', async ($, on) => {
    const s = await session($, on, () => looked([PLACE]))
    await s.say('go')
    await s.endTurn()
    const ui = await $.ui.mount(PANE)
    expect((await ui.find({ type: 'Text', text: /Put the new FAQ/ }))?.text).toBe('Put the new FAQ')

    const before = await $.tool.call({ tool: 'Bash', command: 'ls' })
    expect(before.context ?? []).toEqual([])

    await ui.press({ key: 'faq_place:1' })
    const after = await $.tool.call({ tool: 'Bash', command: 'ls' })
    expect((after.context ?? []).join('')).toContain('Put the new FAQ: on its own page (not: at the end of the same page)')
    const again = await $.tool.call({ tool: 'Bash', command: 'ls' })
    expect(again.context ?? []).toEqual([])
    await ui.unmount()
  })

  test('a click while Claude is idle goes with the next message', async ($, on) => {
    const s = await session($, on, () => looked([PLACE]))
    await s.endTurn()
    const ui = await $.ui.mount(PANE)
    await ui.press({ key: 'faq_place:1' })
    await s.say('next')
    expect((s.prompts.at(-1).context ?? []).join('')).toContain('on its own page')
    await ui.unmount()
  })

  test('a guess nobody clicked is never told to Claude', async ($, on) => {
    const s = await session($, on, () => looked([PLACE, TEXT]))
    await s.endTurn()
    await s.say('next')
    expect(s.prompts.at(-1).context).toBe(undefined)
  })

  test('a subagent is not handed the note', async ($, on) => {
    const s = await session($, on, () => looked([PLACE]))
    await s.endTurn()
    const ui = await $.ui.mount(PANE)
    await ui.press({ key: 'faq_place:1' })
    const sub = await $.tool.call({ tool: 'Bash', command: 'ls', agentId: 'a1' })
    expect(sub.context ?? []).toEqual([])
    const main = await $.tool.call({ tool: 'Bash', command: 'ls' })
    expect((main.context ?? []).length).toBe(1)
    await ui.unmount()
  })

  test('the note is told again after a compaction', async ($, on) => {
    const s = await session($, on, () => looked([PLACE]))
    await s.endTurn()
    const ui = await $.ui.mount(PANE)
    await ui.press({ key: 'faq_place:1' })
    await $.tool.call({ tool: 'Bash', command: 'ls' })
    await $.session.compact({ trigger: 'auto', messages: [{ role: 'user', text: 'the summary', toolUses: [] }] })
    const after = await $.tool.call({ tool: 'Bash', command: 'ls' })
    expect((after.context ?? []).length).toBe(1)
    await ui.unmount()
  })

  test('a rule of your own is added, and kept for the project only when asked', async ($, on) => {
    const s = await session($, on, () => looked([]))
    const ui = await $.ui.mount(PANE)
    await ui.input({ key: 'own:0', text: 'Do not touch the footer' })
    const keep = (await ui.findAll({ type: 'Button', text: /keep for this project/ }))[0]
    expect(s.seen.stored.get('kept:/work/site')).toBe(undefined)
    await ui.press({ key: String(keep?.key) })
    const kept = s.seen.stored.get('kept:/work/site') as { ask: string }[]
    expect(kept.map(one => one.ask)).toEqual(['Do not touch the footer'])
    const told = await $.tool.call({ tool: 'Bash', command: 'ls' })
    expect((told.context ?? []).join('')).toContain('- Do not touch the footer')
    await ui.unmount()
  })

  test('the panel stays closed until it is asked for', async ($, on) => {
    const s = await session($, on, () => looked([PLACE]))
    expect(s.seen.opened).toBe(0)
    expect(s.seen.toasts).toEqual([])
  })

  test('a kept rule reaches Claude in a later session, and says it is there', async ($, on) => {
    const rule = { id: 'own_1', ask: 'Keep it short', options: [], now: '', by: 'you', isKept: true, turn: 0 }
    const s = await session($, on, () => looked([]), false, [rule])
    expect(s.seen.toasts.join('')).toContain('a rule you kept')
    await s.say('go')
    expect((s.prompts.at(-1).context ?? []).join('')).toContain('- Keep it short')
  })

  test('a panel that is not on screen costs nothing', async ($, on) => {
    const s = await session($, on, () => looked([PLACE]), false)
    await s.endTurn()
    expect(s.asks.length).toBe(0)
  })

  test('one look per 45 seconds inside a turn', async ($, on) => {
    const s = await session($, on, () => looked([PLACE]))
    await s.say('go')
    for (let step = 0; step < 6; step += 1) {
      s.seen.said += '.'
      await $.tool.call({ tool: 'Bash', command: 'ls' })
      await s.clock.advance(10_000)
    }
    expect(s.asks.length).toBe(1)
  })

  test('a failed look says so and keeps your choices', async ($, on) => {
    let isBroken = false
    const s = await session($, on, () => (isBroken ? 'sorry' : looked([PLACE])))
    await s.endTurn()
    const ui = await $.ui.mount(PANE)
    await ui.press({ key: 'faq_place:1' })
    isBroken = true
    await s.endTurn()
    expect(await ui.find({ type: 'Text', text: /Could not check/ })).toBeDefined()
    expect(await ui.find({ key: 'faq_place:keep' })).toBeDefined()
    await ui.unmount()
  })
})

describe('folding a look into the board', () => {
  const reply = (guesses: object[], overruled: object[] = []) => parseReply(looked(guesses, overruled))!
  const start: Board = merge(EMPTY, reply([PLACE, TEXT]))

  test('your pick outlasts a look that says otherwise', () => {
    const next = merge(pick(start, 'faq_place', 'on its own page'), reply([PLACE]))
    expect(next.guesses.find(one => one.id === 'faq_place')?.now).toBe('on its own page')
    expect(next.guesses.length).toBe(1)
  })

  test('a removed guess does not come back', () => {
    expect(merge(drop(start, 'faq_place'), reply([PLACE])).guesses).toEqual([])
  })

  test('only a message typed after the click can overrule it', () => {
    const set = pick(start, 'faq_place', 'on its own page')
    const says = reply([], [{ id: 'faq_place', now: 'at the end of the same page' }])
    expect(merge(set, says).guesses[0]?.by).toBe('you')
    const later = merge({ ...set, turn: set.turn + 1 }, says)
    expect(later.guesses[0]?.by).toBe('claude')
    expect(choicesOf(later)).toBe('')
  })

  test('at most three guesses, and half-formed ones are left out', () => {
    const many = [1, 2, 3, 4, 5].map(n => ({ ...PLACE, id: `g_${n}` }))
    expect(merge(EMPTY, reply(many)).guesses.length).toBe(3)
    expect(reply([{ ...PLACE, now: 'somewhere else' }, { ...PLACE, options: ['one'] }]).guesses).toEqual([])
  })

  test('no option can stand for a yes to pushing, sending or deleting', () => {
    const after = (options: string[], now: string) =>
      reply([{ id: 'after_edit', ask: 'After the edit', options, now }]).guesses[0]?.options
    expect(after(['Stop for review', 'Commit and deploy it live'], 'Stop for review')).toBe(undefined)
    expect(after(['Stop for review', 'Commit it', 'Push to main'], 'Commit it')).toEqual(['Stop for review', 'Commit it'])
    expect(after(['Commit, do not push', 'Leave it uncommitted'], 'Commit, do not push')?.length).toBe(2)
    expect(after(['Keep it private', 'Share the folder by link'], 'Keep it private')).toBe(undefined)
    expect(after(['Fix the post-read page', 'Leave it as it is'], 'Leave it as it is')?.length).toBe(2)
    expect(after(['Email it to the batch','Wait for your yes'], 'Email it to the batch')).toBe(undefined)
  })

  test('the watcher is told how much there is to read', () => {
    const text = sessionText([
      {
        role: 'assistant',
        text: '',
        toolUses: [
          { tool: 'Write', input: { file_path: '/a/c8/faq.html', content: '<style>p{}</style><p>One two three</p>' } },
          { tool: 'Edit', input: { file_path: '/a/c8/faq.html', old_string: '<p>One</p>', new_string: '<p>One two</p>' } },
        ],
      },
    ])
    expect(text).toContain('Write c8/faq.html, 3 words to read, opening "One two three"')
    expect(text).toContain('Edit c8/faq.html, 1 words become 2')
  })

  test('clearing every choice is told too', () => {
    const own = addOwn(EMPTY, 'Keep it short', 'own_1')
    expect(noteFor(choicesOf(own))).toContain('- Keep it short')
    expect(noteFor(choicesOf(drop(own, 'own_1')))).toContain('cleared every choice')
  })

  test('the watcher reads words and actions, not reminders', () => {
    const text = sessionText([
      { role: 'user', text: 'Hi <system-reminder>secret</system-reminder>', toolUses: [] },
      { role: 'assistant', text: '', toolUses: [{ tool: 'Bash', input: { command: 'ls' } }] },
    ])
    expect(text).toBe('USER: Hi\n[does] Bash ls')
  })
})
