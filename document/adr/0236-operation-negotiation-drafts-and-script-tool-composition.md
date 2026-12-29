# 0236. Recorded operations are negotiation drafts; compose script tools through existing creation modes

- **Status:** Accepted
- **Date:** 2026-12-29
- **Deciders:** Zeta owner (2026-12-29 correction: slash-command recording is for negotiation between the user and the main agent; the main agent must read its actual tool-call flow, simplify it, and compose a reusable tool as a Python or TypeScript script through the existing creation modes)
- **Links:** Supersedes the raw-replay decision in [ADR-0235](0235-tool-call-macros-and-accelerated-replay.md); extends [ADR-0234](0234-clean-subagent-prompt-mode.md), [ADR-0233](0233-personal-agent-source-operation-adapters-and-subagent-binding.md), [ADR-0226](0226-task-level-main-agent-delegation-and-controlled-mode-commands.md), [roadmap](../roadmap.md), [REQ-306](../requirements-ledger.md)
- [Operation recording docs](../../docs/operation-recording.md), [`/macro` command](../../packages/coding-agent/src/slash-commands/builtin-macro.ts), [plugin_manager](../../docs/tools/plugin-manager.md), [eval kernel-defined tools](../../docs/tools/eval.md#kernel-defined-tools-tool--toolfn)

## Context

The user clarified that slash-command recording is **not** a raw replay tool. It is a negotiation surface between the user and the main agent: the user demonstrates or describes the operation; the main agent reads its own actual tool-call flow, removes redundant steps, extracts parameters, and composes a simplified reusable tool.

Zeta already has two creation modes for that composition:

1. **TypeScript dev plugin tool:** `plugin_manager` `scaffold` creates a session-local plugin with `index.ts`; the main agent edits the tool implementation, calls `validate`, then `load_dev` (live) or `reload`; `discard` removes it.
2. **Python/JavaScript kernel-defined tool:** an `eval` cell defines `@tool` (Python) or `tool(fn, { name, description, parameters })` (JS) when `eval.tools.enabled` is on; `task` items, `agent()`, and `workpool()` accept `tools` names and expose those functions as custom tools to the child session.

The earlier ADR-0235 added a `macro_run` built-in that replayed raw recorded tool calls. That is a second convention, bypasses simplification/parameterization, and does not match the user's intent.

## Decision

1. **`/macro` records a negotiation draft only.** `/macro record <name>`, `/macro stop`, `/macro status`, `/macro list`, `/macro show <name>`, and `/macro delete <name>` manage drafts under `<cwd>/.zeta/macros/<name>.json`. A draft stores successful top-level tool calls with final arguments and start-to-start delays. It is a negotiation artifact, not a runtime tool.

2. **No raw macro replay tool in core.** `macro_run` is removed. The main agent reads the draft (`/macro show` or the JSON file), simplifies it, and writes the actual reusable tool using an existing creation mode:
   - **TypeScript:** `plugin_manager` `scaffold` → edit `index.ts` tool/command implementation → `validate` → `load_dev`; edits reload at the end of the next turn or through `reload`.
   - **Python or JavaScript:** define `@tool` / `tool(fn, { name, description, parameters })` in an `eval` cell (`eval.tools.enabled=true`), then pass the tool name in `task`'s `tools` (or `agent()`/`workpool()`).
   The composed script owns parameters, branching, retries, logging, and millisecond timing (for example `time.sleep(ms / 1000)` in Python or `await Bun.sleep(ms)` in JS) and can call the operation/computer tools through the existing tool bridge/prelude.

3. **Clean subagents consume the composed tool, not raw steps.** ADR-0234 clean presets list the composed tool name in `tools`; explicitly supplied custom tools (including eval-defined script tools passed through `task`'s `tools`) are admitted only when named, while ambient tools stay suppressed. This keeps the subagent prompt and tool surface clean.

4. **Keep the draft recorder small and auditable.** `.zeta/macros` is project-local, mode 0600 where supported, validated slug names, bounded step count, and rejects recursive `macro_run` steps from old files. No scheduler, database, or second runtime is added.

## Consequences

- The workflow matches the user's intent: user/main negotiation → recorded draft → main agent simplifies and parameterizes → existing script-tool creation → clean subagent tool.
- `/macro` no longer promises raw deterministic replay; acceleration lives in the composed script, which can be tested and reviewed like any other tool.
- `macro_run` and its replay engine are removed; docs, built-in registry, and tests no longer advertise a second replay path.
- Clean subagents can use eval-defined script tools when the parent exposes them and the preset names them; TypeScript dev-plugin tools remain live session tools (not loaded into restricted clean children) unless the workflow uses an eval-defined wrapper.

## Alternatives

- **Raw `macro_run` replay as the subagent tool** — rejected by the owner: it preserves redundant steps and parameter values instead of letting the main agent simplify and orchestrate.
- **Add a new macro-to-script compiler in core** — rejected: the existing `plugin_manager` dev-plugin and `eval` kernel-tool creation modes already provide script authoring, validation, and live loading; a compiler would be a second convention.
- **Record raw OS input globally** — rejected for the same scope reasons as ADR-0235; the operation source remains the side main agent's wrapped tool calls.
- **Expose ambient tools to clean subagents so scripts can call them** — rejected: clean children admit only explicitly named tools; script tools must be listed.

## Links

- [ADR-0235](0235-tool-call-macros-and-accelerated-replay.md) (superseded raw-replay decision), [ADR-0234](0234-clean-subagent-prompt-mode.md), [ADR-0233](0233-personal-agent-source-operation-adapters-and-subagent-binding.md), [ADR-0226](0226-task-level-main-agent-delegation-and-controlled-mode-commands.md)
- [Operation recording docs](../../docs/operation-recording.md), [plugin_manager](../../docs/tools/plugin-manager.md), [eval](../../docs/tools/eval.md), [REQ-306](../requirements-ledger.md)
- `packages/coding-agent/src/slash-commands/builtin-macro.ts`, `packages/coding-agent/src/macros/`, `packages/coding-agent/src/extensibility/plugins/dev/`, `packages/coding-agent/src/task/eval-tools.ts`
