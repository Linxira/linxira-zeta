# 0234. Clean subagent prompt mode for main-agent-created operation subagents

- **Status:** Accepted
- **Date:** 2026-12-29
- **Deciders:** Zeta owner (2026-12-29 requirement: the main agent must be able to strip coding system/tool prompts from subagents; otherwise personal-agent and recorded-operation subagents inherit the coding harness prompt and tools)
- **Links:** [ADR-0147](0147-agent-presets-and-groups.md), [ADR-0216](0216-personal-harness-chat-role-surfaces.md), [ADR-0226](0226-task-level-main-agent-delegation-and-controlled-mode-commands.md), [ADR-0233](0233-personal-agent-source-operation-adapters-and-subagent-binding.md), [roadmap](../roadmap.md), [Task agent discovery](../../docs/task-agent-discovery.md), [manage_agent](../../docs/tools/manage-agent.md), [REQ-305](../requirements-ledger.md)
- [Agent presets](../../packages/coding-agent/src/task/agent-presets.ts), [subagent executor](../../packages/coding-agent/src/task/executor.ts), [system prompt](../../packages/coding-agent/src/system-prompt.ts), [clean surface template](../../packages/coding-agent/src/prompts/system/clean-surface.md)

## Context

Every `task` subagent currently receives the coding base system prompt (`system-prompt.md`) plus the agent contract rendered through `subagent-system-prompt.md`. The base prompt carries coding identity, engineering rules, tool policy, delegation, workflow/verification, project context and tool-command docs. Subagents with an explicit `tools` list still inherit the coding prompt, and ambient extension/MCP/custom tools can be added unless the session is restricted.

Main-agent-created subagents for personal-agent and recorded operation flows (for example sending text/images or running fixed UI/click/shortcut flows) must not inherit coding system or tool prompts. The main agent needs a first-class contract for creating such a child, not ad-hoc prompt editing or a second subagent runtime.

## Decision

1. **Agent presets gain an explicit `prompt-mode` (`promptMode`) frontmatter field.** Accepted values are `inherit` (default, existing behavior) and `clean`. `clean` is persisted and round-tripped through `agent-presets.ts`, `agent-fields.ts`, discovery parsing, the agent definition cache, and `manage_agent` (`create_preset`). The main agent can create a clean preset through `manage_agent` with `promptMode: "clean"` and an explicit `tools` list; it requires the existing host confirmation and remains main-session-only.

2. **Clean mode replaces the base prompt with a minimal runtime surface.** The clean surface renders `clean-surface.md`: working directory, the assigned agent contract (via the existing `subagent-system-prompt.md` wrapper), and only the explicit tool names/inventory. It omits the coding base prompt, engineering/tool-policy/delegation/workflow sections, project context files (`AGENTS.md` and additional roots), skills, rules, memory, workspace/team persona, append prompts, MCP server instructions, workspace tree, active-repo context, personality, and discovered system-prompt templates. The existing subagent cooperation/completion wrapper is preserved.

3. **Clean mode also removes ambient tool sources.** A clean child runs with `restrictToolNames` semantics: only the preset's explicit `tools` list is active (plus the required `yield` tool when structured); an omitted `tools` list means no ambient tools rather than the default coding toolset. Extension/custom/MCP tools, LSP, and session-managed builtins are not injected. `tools.disabled` still subtracts names and no capability is granted implicitly. Coding agents and existing `inherit` presets keep their current behavior.

4. **Persistence and revival keep the contract.** The spawn-time clean flag is part of the subagent prompt/session spec for warm revival. `session_init` persists the rendered clean prompt blocks and the restricted tool list; cold revival replays that persisted contract. No new store, scheduler, or runtime is introduced.

5. **Documentation and tests.** `docs/task-agent-discovery.md`, `docs/tools/manage-agent.md`, and the `manage_agent` prompt document `prompt-mode`; `clean-subagent-prompt.test.ts` covers the clean surface, preset parsing/rendering/validation, and a real `task` spawn asserting no coding prompt and no ambient coding tools.

## Consequences

- Main-agent-created operation/personal subagents can be clean by contract: no coding identity/rules/tool prompts and no ambient coding tools; their system prompt is only runtime + agent contract + subagent cooperation/completion protocol.
- Clean presets must list every tool they need (and structured clean agents still receive `yield`). They do not receive repository context, skills, rules, memory, or MCP tools automatically; the main agent must supply required inputs in the assignment.
- Existing coding subagents and all `inherit` presets are unchanged. `manage_agent` and agent discovery gain one optional field; no migration is required for existing files.
- One additional prompt surface/template and one cache-version bump (parser output changed) are the implementation cost.

## Alternatives

- **Per-spawn prompt surgery by the main agent** — rejected: fragile, duplicated in every operation preset, and cannot remove ambient tool sources.
- **Clean prompt only, keeping default tools** — rejected: the child would still receive coding tool descriptions and ambient tools; prompt and tool isolation must move together.
- **A second operation-subagent runtime/scheduler** — rejected: violates the single-runtime rule; existing `task` lifecycle, consent, and `yield` contracts already cover the child.
- **Make clean the default for all subagents** — rejected: coding subagents intentionally inherit engineering workflow and tool policy; clean is opt-in for presets that must not carry the coding harness.

## Links

- [ADR-0147](0147-agent-presets-and-groups.md), [ADR-0216](0216-personal-harness-chat-role-surfaces.md), [ADR-0226](0226-task-level-main-agent-delegation-and-controlled-mode-commands.md), [ADR-0233](0233-personal-agent-source-operation-adapters-and-subagent-binding.md)
- [Task agent discovery](../../docs/task-agent-discovery.md), [manage_agent](../../docs/tools/manage-agent.md), [REQ-305](../requirements-ledger.md)
- `packages/coding-agent/src/prompts/system/clean-surface.md`, `packages/coding-agent/src/system-prompt.ts`, `packages/coding-agent/src/task/executor.ts`, `packages/coding-agent/test/clean-subagent-prompt.test.ts`
