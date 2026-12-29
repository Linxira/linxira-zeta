# 0235. Tool-call macros: `/macro` recording and `macro_run` accelerated replay

- **Status:** Superseded by [ADR-0236](0236-operation-negotiation-drafts-and-script-tool-composition.md)
- **Date:** 2026-12-29
- **Deciders:** Zeta owner (2026-12-29 requirement: user-side operations must be recordable through a slash command into a set; the side's main agent records a set as a subagent tool; fixed click/shortcut flows can be replayed with millisecond intervals for faster verification; concrete adapters only, with computer control/accessibility wrapped by the side main agent)
- **Links:** Superseded by [ADR-0236](0236-operation-negotiation-drafts-and-script-tool-composition.md); [ADR-0233](0233-personal-agent-source-operation-adapters-and-subagent-binding.md), [ADR-0234](0234-clean-subagent-prompt-mode.md), [ADR-0226](0226-task-level-main-agent-delegation-and-controlled-mode-commands.md), [roadmap](../roadmap.md), [REQ-306](../requirements-ledger.md)
- [Macro recorder](../../packages/coding-agent/src/macros/recorder.ts), [macro store](../../packages/coding-agent/src/macros/store.ts), [macro replay](../../packages/coding-agent/src/macros/replay.ts), [`macro_run` tool](../../packages/coding-agent/src/tools/macro-run.ts), [`/macro` command](../../packages/coding-agent/src/slash-commands/builtin-macro.ts)

## Context

The operation source for a personal agent lives on the machine running the UI: the side's main agent wraps computer-control/accessibility automation (text, images, QQ Zone, click/shortcut flows) as tool calls. Fixed operation flows need to be recorded once and replayed, including accelerated millisecond-spaced replay for verification.

`/record` already records the terminal screen for `zetacode play`; it is not an operation recorder. Zeta needs a separate, concrete recording/replay contract that does not add a second subagent runtime or require Zeta to own computer-control decoders.

## Decision

1. **Add `/macro` as the operation-macro slash command.** `/macro record <name>` starts recording top-level tool calls in the current session; `/macro stop` stops and saves the macro; `/macro status`, `/macro list`, `/macro show <name>`, `/macro play <name> [...]`, and `/macro delete <name>` manage and replay saved macros. The generic handler works in TUI, ACP/text, and headless command surfaces that provide a session.

2. **Macros record successful top-level tool calls with start-to-start delays.** `AgentSession` records call starts before execution and appends completed successful calls with final validated args; failed calls are dropped. Internal/interactive tools (`macro_run`, `ask`, `yield`, `todo`, `tracking_update`) are never recorded. The operation's computer-control/accessibility path remains the side main agent's tool; Zeta records the tool calls, not raw OS input outside Zeta.

3. **Add built-in `macro_run` for replay.** `macro_run` takes `name`, optional `speed`, `intervalMs`, `maxIntervalMs`, and `dryRun`. Steps run sequentially through the session tool bridge (`callSessionTool`), so they use the same tool validation/permission path as normal calls. Delay resolution uses `intervalMs` when given, otherwise the recorded delay; divides by `speed`; caps at `maxIntervalMs`; rounds to a non-negative millisecond; the first step runs immediately. Dry-run reports planned delays without executing. Any failed step stops replay and reports macro name, step number, and tool. `macro_run` is off by default and activated only by an explicit tool list (including a clean subagent preset's `tools`), so it never widens the default coding surface.

4. **Storage is a project-local JSON file, not a new DB or scheduler.** Macros live at `<cwd>/.zeta/macros/<name>.json` with mode `0600` (where supported), version 1, validated lowercase slug names, start-to-start `delayMs`, and bounded step count. Recursive `macro_run` steps are rejected. No background loop is added; recording is session state and replay is synchronous in the requesting turn.

5. **Clean operation subagents use ADR-0234 + `macro_run`.** The main agent can create a clean preset with `promptMode: "clean"` and `tools: ["macro_run", ...recorded tools...]` through `manage_agent`, then dispatch it through the existing `task` lifecycle. The child inherits no coding system/tool prompt; the recorded tools it replays must be available in its session (listed in the preset or supplied by the host).

## Consequences

- Users and the side main agent can record a fixed operation sequence once and replay it with ms-level spacing or speedup; clean subagents can receive the replay capability without the coding harness.
- Macro files are project-local operator artifacts; they may contain tool arguments (for example text/coordinates), so they stay under the project's existing `.zeta` config with restricted permissions and are not uploaded.
- Replay of a macro is only as available as the recorded tools in the replaying session; a clean child that omits a recorded tool fails at that step with an explicit error.
- Raw desktop input performed outside Zeta's tool calls is not captured; the side main agent must wrap the operation as tool calls first (matching the concrete-adapter direction). `/record` remains terminal screen recording and is unchanged.

## Alternatives

- **Reuse `/record`** — rejected: `/record` writes `.zetacast` screen frames for `zetacode play`; operation macros need structured tool args and deterministic replay.
- **Record raw OS input globally** — rejected for this slice: platform-specific input hooks and permissions; the operation source belongs to the side main agent's computer-control tools.
- **Replay by re-running the model turn** — rejected: non-deterministic, slow, and does not provide millisecond spacing or dry-run verification.
- **New scheduler or macro database** — rejected: no background execution is needed; project-local JSON plus session tool bridge is sufficient.
- **Give clean subagents ambient operation tools automatically** — rejected: keeps the clean prompt/tool boundary explicit; presets list the tools they need.

## Links

- [ADR-0233](0233-personal-agent-source-operation-adapters-and-subagent-binding.md), [ADR-0234](0234-clean-subagent-prompt-mode.md), [ADR-0226](0226-task-level-main-agent-delegation-and-controlled-mode-commands.md)
- [macro_run](../../docs/tools/macro_run.md), [manage_agent](../../docs/tools/manage-agent.md), [REQ-306](../requirements-ledger.md)
- `packages/coding-agent/src/macros/`, `packages/coding-agent/src/tools/macro-run.ts`, `packages/coding-agent/src/slash-commands/builtin-macro.ts`, `packages/coding-agent/test/macros.test.ts`
