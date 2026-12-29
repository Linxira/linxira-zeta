# Session history page (`/history`)

`/history` opens one full-screen **Session history** page over the current
conversation. Its five tabs host the surfaces that used to be separate
full-screen or editor-area pickers:

| Tab        | Body                                   | Scope / result                                                           |
| ---------- | -------------------------------------- | ------------------------------------------------------------------------ |
| Sessions   | The `/resume` session picker           | Switches to another session file (same listing and actions as `/resume`)  |
| Tree       | The `/tree` session-tree selector      | Moves the leaf inside the current session file (`navigateTree`)           |
| Context    | The context viewer                     | Read-only snapshot of the viewed session's context                        |
| Trajectory | The read-only trajectory viewer        | Turns, steps, timing and usage of the viewed branch                       |
| Rewind     | The transcript rewind selector         | **Creates a new session**; the current file stays unchanged              |

Use the top tab strip (click it in Tern) or `Tab` / `Shift+Tab` to move
between tabs. Switching tabs keeps each picker's search, filter and selection
state. `Esc` closes the page and restores the previous focus; the pickers'
own Back/Close actions do the same.

## Entry points

- `/history` — opens on Sessions.
- `/context` — opens on Context.
- `/trajectory` — opens on Trajectory.
- `/branch` / `/rewind`, and double-`Esc` on an empty editor with
  `doubleEscapeAction: "rewind"` (the default) — open on Rewind.
- `/tree` and the configured `app.session.tree` keybinding keep opening the
  same tree selector directly in the editor area; the page's Tree tab hosts
  the identical body.
- `/resume` stays the standalone fullscreen picker used by `zetacode --resume`,
  attach mode and the session tab strip `+`; `Ctrl+R` stays prompt-history
  search.

With `doubleEscapeAction: "tree"` the double-`Esc` shortcut still opens the
tree selector, and `none` disables it.

## Scopes that do not change

- **Tree is same-file.** Selecting an entry calls
  `AgentSession.navigateTree`; no new session file is created.
- **Rewind is a new file.** Rewind's bar says `creates a new session`. Picking
  a turn branches the conversation up to that point into a new session file and
  leaves the old file on disk unchanged, with the usual Undo action.
- **Sessions switches files.** Choosing a row resumes that session, exactly as
  `/resume` does.
- Context and Trajectory follow a focused subagent view. Sessions, Tree and
  Rewind are main-session-only: in a focused view their tabs are muted and
  direct entry shows a warning.

## Implementation

- `packages/coding-agent/src/ui/overlays/panels/inspect-screen.tsx` — page
  shell, tabs, lazy detached bodies and the stable Tern `main`/`dock` wrappers.
- `packages/coding-agent/src/ui/overlays/pickers/session-selector.tsx`,
  `tree-selector.tsx`, `rewind-selector.tsx` — the reused bodies; the pickers
  gained an optional controller handle so the page owns their keys while the
  tab strip is focused, and an `embedded` look for the inline Tern page body.
- `packages/coding-agent/src/modes/controllers/selector-controller.ts` — one
  prepared `/resume` listing shared by the standalone picker and the Sessions
  tab, plus the shared tree body.
- `packages/coding-agent/src/modes/controllers/command-controller.ts` — page
  construction and tab routing.

See also [`tree.md`](./tree.md) for the tree selector's filters and selection
outcomes, and [`slash-command-internals.md`](./slash-command-internals.md) §14.

## Agent-facing read-only history URLs

The `/history` page is the interactive UI over the current conversation. Agents
read past transcripts through the internal URL surface instead:

- `session://` lists this project's recent sessions; `session://?all=1` lists
  sessions across every project newest first, with project/cwd metadata and
  segment counts, bounded by `?limit=` (default 30, max 200). Listings accept
  `?since=`/`?until=`. `session://<id>` resolves any session globally by full id
  or unique prefix.
- `session://<id>` and `history://<id>` accept `?only=user` to render only user
  prompts with turn/time context, composing with `?turns=`, `?budget=`, and
  `?detail=`; `?group=turn` groups each logical assistant run (initial and
  mid-run user messages plus the final assistant reply) into one turn; both
  also accept `?since=`/`?until=` time windows.
- Exact user-message lookup: `session://<id>?entry=<entryId>` and
  `history://<id>?entry=<entryId>` select one persisted user message across the
  conversation's compaction segments and return its full original
  user-authored text by default (no silent truncation; `?budget=`/`?detail=`
  compact explicitly). Hostless `session://?entry=<entryId>` and
  `session://?fingerprint=<sha256>` (and the same fingerprint predicate on
  `history://`) search globally across all sessions/segments for missing,
  stale, or renamed session ids and resume/migration-rebuilt entry ids;
  fingerprint search prefers the same project/timestamp and returns all
  ambiguous candidates rather than guessing.
- Missing sessions, missing session ids, deleted conversations, missing
  entries, and non-user entries return a normal structured unavailable notice
  naming the reason and suggesting the tracking fallback excerpt/text instead
  of a hard error; only malformed query syntax throws.
- The `/history` page itself has no user-prompt-only or cross-project view; use
  the URLs above (see [`tools/read.md`](./tools/read.md#internal-urls)).
