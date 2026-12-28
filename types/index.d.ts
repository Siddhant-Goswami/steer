/** One thing Claude is deciding for the person, or a choice the person made. */
export type Guess = {
  id: string
  /** A sentence stem each option finishes; the whole rule when there are no options. */
  ask: string
  options: string[]
  /** The option in force: Claude's guess, or the person's pick. */
  now: string
  by: 'claude' | 'you'
  isKept: boolean
  /** How many messages the person had sent when they picked it. */
  turn: number
}

export type Board = {
  summary: string
  guesses: Guess[]
  /** Guesses the person took off, so the watcher does not bring them back. */
  dropped: { id: string; ask: string }[]
  watch: 'waiting' | 'looking' | 'fresh' | 'failed'
  turn: number
}

declare module 'claude-code' {
  interface PluginState {
    steer: { board: Shaped<Board> }
  }
}
