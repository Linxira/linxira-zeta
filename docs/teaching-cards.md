# Teaching cards (`/learn`)

`/learn` (alias `/tour`) opens **Learn Zeta**: twelve short cards in the TUI's
focused report sheet. The deck teaches the core loop with static, synthetic
demos. Nothing in a demo runs, no model is called, and no workspace file is
touched. `Try it` only fills the composer; you still press Enter to send.

## Entry points and offer rules

- `/learn` opens the index at the recommended card.
- `/learn <card-id>` opens one card directly. Unknown ids return the available
  id list.
- `/tour` is an alias.
- `/help` lists `/learn` in the starter card.
- After setup (`setupVersion > 0`), a fresh local TUI may show one composer
  hint: `/ commands · /learn takes the tour`. It is offered once, then retired
  permanently. The deck never auto-opens.

The hint is suppressed in quiet startup, resumed sessions, attached sessions,
safe mode, and after the first message. `/learn` itself still works manually
wherever the interactive deck is available.

## Deck keys and layout

| Action | Default | Use |
| --- | --- | --- |
| `tui.select.up` / `down` | ↑/↓ | Move in the index, action menu, or card list |
| `tui.select.confirm` | Enter | Open a card or activate an action |
| `tui.select.cancel` | Esc | Back one level; close from the index |
| `tui.select.pageUp` / `pageDown` | PgUp/PgDn | Previous/next card |
| `app.tools.expand` | Ctrl+O | Toggle the exact demo call |
| `app.interrupt` | Esc | Close when no nested menu is open |

Natively the deck is a centered `zeta.overlay.report` sheet. Text/full-screen
TUI mounts it as a `zeta.app.screen` page on the alternate screen. Below 54
columns or 12 rows the deck is not mounted; `/learn` prints the plain-text
index through the report panel. Mouse reporting is off; every action has a
keyboard path. No new keybinding is added.

## The 12 cards

| # | Id | Title | Hard prerequisite | Actions |
| --- | --- | --- | --- | --- |
| 1 | `start` | Start here | none | Focus the composer |
| 2 | `composer` | The composer is the command line | none | Try `@`; prefill `/help` |
| 3 | `model` | Pick the right brain | a model | Cycle effort; prefill `/model` |
| 4 | `tools` | Read the tool cards | `read` | Prefill a read prompt |
| 5 | `edits` | Change one line | `edit` | Prefill an edit prompt |
| 6 | `shell` | Shell & Python | `bash` | Prefill `!printf`; prefill Python |
| 7 | `plan` | Plan before you build | idle mode | Prefill `/plan`; `/plan-review` when active |
| 8 | `todo` | Todos the agent keeps | `todo.enabled` + `todo` | Prefill a todo prompt; `/todo` |
| 9 | `board` | Your board | `board` | `/pages board`; prefill a board write |
| 10 | `sessions` | Sessions are a tree | saved session | `/resume`, `/btw`, `/history` |
| 11 | `agents` | Send work to subagents | `task` | Open the Agent Hub; prefill a task |
| 12 | `usage` | Context, cost, compaction | one message | `/usage`, `/shake` |

Locked cards stay visible under their chapter with a reason chip. Only affected
`Try it` actions are disabled; `Show exact call` and `Mark done` still work.
`Mark done` disappears from the menu once credited.

## Demo fixture and safety

The first deck open seeds four synthetic files under the session artifact root
`local://learn/demo/`: `greeting.py`, `test_greeting.py`, `README.md`, and
`tasks.json`. Existing files are never overwritten. If they differ from the
shipped examples the card shows **Demo files were edited** and offers **Reset
demo**, which recreates only that directory. A seed failure shows a warning;
the built-in demo text still renders.

All demos are static. Tool-call examples validate against their normal schemas
but are never executed. The board sample uses in-memory text, not the user's
`.zeta/board/`. The `edit` exact call uses the four-hex snapshot tag of the
seeded `greeting.py`. No demo reads credentials, home directories, or other
sessions.

## Progress state

Progress is local and advisory, stored in the existing `hint_usage` table:

| Name | Meaning |
| --- | --- |
| `learn` | Hint offered or deck opened |
| `learn.seen.<card>` | Card opened |
| `learn.done.<card>` | Card completed |
| `learn.fixture` | Demo fixture seeded once |

Opening a card records `seen`; `Mark done` records `done`; completion
predicates credit features already used in this or earlier sessions (`/help`,
`/plan`, `/usage`, effort, agents, tool calls, and so on). Records are
idempotent. There is no schema change, new setting, session field, mode, or
telemetry.

## Exclusions

- No deck in attached/plain-attach sessions; they get the attach notice.
- No deck while a turn streams or a dialog/approval/ask is open.
- No deck below 54×12; the text index is the fallback.
- ACP/RPC/print get the plain-text index and the hint to open a TUI.
- Safe mode and `--no-tools` keep the deck usable; tool prefills are disabled
  and the cards stay static.
- Session switches (`/new`, `/resume`, `/fork`, `/tree`, `/cd`, `/move`) close
  the deck; progress persists.
- Terminal native, IDE, web, IM, ACP, and RPC get no separate deck surface.

## Acceptance

Focused coverage: `test/teaching-cards.test.ts` (copy/registry/help),
`test/teaching-cards-state.test.ts` (progress/hint matrix),
`test/teaching-cards-deck.test.tsx` (rendering/navigation/prefill),
`test/teaching-cards-command.test.ts` (dispatch/exclusions),
`test/teaching-cards-demo.test.ts` (fixture/schemas). Run
`bun run check:ts` and those tests after changes.
