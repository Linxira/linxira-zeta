# 0216. Personal Harness chat, role and bind surfaces

- **Status:** Accepted
- **Date:** 2026-12-27
- **Deciders:** Zeta owner (2026-12-27 1.5.44 direction: add chat/role/bind surfaces without a new `ModeId` or new storage; reuse `PERSONA.md` and Team personas).
- **Links:** [ADR-0092](0092-team-identity-layers.md), [ADR-0094](0094-team-persona-plugin-packs.md), [ADR-0139](0139-standalone-first-serve-optional.md), [Agent modes](../../docs/agent-modes.md), [Default workspace](../../docs/default-workspace.md), [personal harness module](../../packages/coding-agent/src/personal-harness/index.ts)

## Context

Personal Harness is already a workspace role: the session starts in `~/.zeta/workspace` (`ZETA_DEFAULT_WORKSPACE`), whose `AGENTS.md`, `PERSONA.md`, and memory are the personal context. Its surfaces were only implicit: the same broad coding prompt and toolset ran there, with no chat box, no explicit role switch, and no explicit repository bind command. Adding a `ModeId` or a second profile store would fork the runtime and duplicate Team persona storage, which violates the two-axis model (session execution mode vs workspace role).

## Decision

1. **No new `ModeId` and no new storage.** Personal Harness remains the default-workspace role. Chat/role state lives in memory on the running session; `<workspace>/PERSONA.md` stays the persona document; Team personas are read from the existing Team persona store read-only.
2. **`/chat` enters the chat box surface.** It installs an in-memory chat prompt overlay (`prompts/system/chat-surface.md`, general conversation rules, no coding/engineering rules, no project context) and narrows the active/builtin toolset to the whitelist `web_search`, optional `read`, and `present` only when `present.enabled` is on. Other built-in and mounted tools are added to `tools.disabled` as a runtime override; SVG rendering, embeds, attachments and multimodal inputs stay available. Leaving chat or binding restores the previous `tools.disabled` layer and active tool selection.
3. **`/role` (alias `/persona`) reads and switches role simulation.** With no argument it reports the active role and `PERSONA.md`; `default` loads/uses `PERSONA.md` (the default workspace already loads it in the base prompt, so it is not duplicated); `off` clears the override; a Team persona id/role reuses that enabled Team persona's `identity.instructions`; a markdown file path loads that file. Main-only Team personas are refused. Switching a role affects only the current session's in-memory prompt overlay and never mutates Team persona records or Team workers.
4. **`/bind <repo>` explicitly binds a repository and returns to Coding Agent.** It validates an existing directory, reuses the existing cwd switch/rescope path (with rollback on rescope failure), leaves chat, clears the Personal Harness role overlay, refreshes the base prompt, and records the bound repository in session state. Without a binding the session stays in the default workspace.
5. **Unified surfaces.** `/chat`, `/role`/`/persona`, and `/bind` are ordinary builtin slash commands with a headless `handle`, so TUI, ACP/RPC, `serve` web gateway, and IM channels execute the same code and prompt/tool policy. The TUI keeps its existing composer/overlay presentation; IM and gateway call the same handler.
6. **PERSONA.md replay.** `/role` with no argument replays the current role text or `PERSONA.md` content so an IM/gateway client sees the same persona the session is running under.

## Consequences

- Personal Harness gains explicit chat and role surfaces without adding a `ModeId`, a profile file, or a second persona store.
- The chat whitelist is a runtime `tools.disabled` override; `leavePersonalHarnessChat` and `/bind` restore the exact prior layer, including user-disabled tools.
- Team persona isolation is preserved: Personal Harness sessions read Team persona records but never write them, and other/Team sessions do not receive the chat role overlay.
- `/bind` reuses `rescopeSessionToCwd` so project-scoped memory, rules, and MCP state rebind the same way as `/move`/`/cd`.

## Non-goals

- No new `ModeId`, no persisted chat/role profile, and no separate Personal Harness persona store.
- No general conversation mode for coding sessions that skips the coding prompt without `/chat`.
- No Team persona authoring from `/role`; edits stay in Team config operations.
- No implicit repository binding or automatic cwd switch on startup.

## Alternatives

- **Add a `chat` ModeId.** Rejected: Personal Harness is a workspace role on the existing two-axis model; a mode would conflict with Plan/Goal/Vibe/Team and duplicate tool restoration logic.
- **Persist role selection in a new profile file.** Rejected: `PERSONA.md` and Team personas already own persona data; in-memory overlay is enough for a session.
- **Disable tools by unregistering them.** Rejected: runtime `tools.disabled` already has provenance-aware restore; registration churn would disturb mounted MCP/xd tools.
- **Inject Team persona text into every Team session.** Rejected: `/role` is a Personal Harness surface and must stay isolated from Team workers.

## Links

- [ADR-0092](0092-team-identity-layers.md)
- [ADR-0094](0094-team-persona-plugin-packs.md)
- [ADR-0139](0139-standalone-first-serve-optional.md)
- [Agent modes](../../docs/agent-modes.md)
- [personal harness module](../../packages/coding-agent/src/personal-harness/index.ts)
- [tests](../../packages/coding-agent/test/personal-harness.test.ts)
