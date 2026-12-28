# steer

Everything you leave unsaid, Claude guesses. `steer` is a panel for Claude Code that lists those guesses while Claude works. Pick the other option and Claude follows it from its next step.

New to this? Read the tutorial: [Correct Claude while it works](https://100x-curriculum.vercel.app/c8/steer)

## Install

You need Claude Code 2.1.287 or later (`claude --version` shows yours). In a Claude Code session in your terminal:

```
/plugin install steer --marketplace Siddhant-Goswami/steer
```

If it asks to add the marketplace, type `y`, then press Enter to install it for yourself.

From a shell instead:

```
claude plugin install steer --marketplace Siddhant-Goswami/steer
```

In the desktop app: click + next to the prompt box, then Plugins, then Add marketplace with `Siddhant-Goswami/steer`, then add `steer`.

`steer` has been used in the terminal on a Mac. If something looks wrong elsewhere, please open an issue.

## Use

| You want to | Do this |
| --- | --- |
| Open the panel | Type `/steer`. It stays closed until you ask. |
| Correct a guess | Press its number, or click it. |
| Lock in a guess that is right | Pick it anyway, so it stays that way. |
| Say something the panel missed | Type it under "Add your own rule" and press Enter. |
| Use a rule in every later session in this folder | Choose "keep for this project". Right after you add a rule, that is one more Enter. |
| Drop a question that doesn't matter | Choose "remove". |
| Get back to the chat | Press Esc. |
| Get back to the panel | Click it, or press ctrl+x and then Tab. |

The panel sits beside the chat, or under it in a narrow window. If Claude has already stopped, your pick goes with your next message. "ok go ahead" is enough.

## What it does and doesn't do

- While the panel is open, a small model (Haiku) reads your recent messages and Claude's actions: at most every 45 seconds, and once when Claude stops. It lists up to three guesses.
- Each look uses a little of your own Claude allowance. Close the panel and it stops looking.
- Only what you pick or type reaches Claude. The guesses never do.
- A pick never counts as a yes to pushing, publishing, sharing, sending, paying or deleting.
- It misses things. When it misses what you care about, type your own rule.

## Change what it looks for

[`hooks/watchlist.ts`](hooks/watchlist.ts) holds what the panel looks for first, one plain sentence each. Fork this repository, change those lines to the corrections you type most, and install from your fork.

## Remove it

```
/plugin uninstall steer@steer
```

## Credit

The idea comes from [pirate/codex-structured-steering](https://github.com/pirate/codex-structured-steering), a Mac app that does this for Codex. This is a separate build and shares no code with it.
