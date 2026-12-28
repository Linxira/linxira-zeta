# 0221. Personal Harness roleplay surface and channel-aware tools

- **Status:** Accepted
- **Date:** 2026-12-28
- **Deciders:** Zeta owner (2026-12-28 direction: roleplay mode must support multiple IM and private channels, channel-aware tool sets, and working scripts/file return; official adapters must not ship WeChat/QQ database decoding; continue Zeta work before Terminal visual polish).
- **Links:** [ADR-0216](0216-personal-harness-chat-role-surfaces.md), [ADR-0206](0206-external-source-ingress-via-plugin-adapters.md), [ADR-0139](0139-standalone-first-serve-optional.md), [Agent modes](../../docs/agent-modes.md), [Default workspace](../../docs/default-workspace.md), [personal harness module](../../packages/coding-agent/src/personal-harness/index.ts), [tests](../../packages/coding-agent/test/personal-harness.test.ts)

## Context

`/chat` (ADR-0216) is a narrow chat box with `web_search` + optional `read` (+ `present` when enabled). Roleplay conversations need to stay conversational while occasionally writing small scripts, crawling pages, organizing data, and returning files/links to the current chat. IM channels differ in what they can send (text, image, file, links), and private channels are user-supplied adapters (for example, a user-owned bridge over a phone or desktop app) that Zeta must not ship as WeChat/QQ decoder code. Existing IM agent profiles also carry a `roleplay` preset name, and host-provided channel tools such as `channel_send`/`workspace_run` must stay available when the channel runtime provides them.

The default workspace persona (`PERSONA.md`, 林曦冉 / Linxira) is a separate prompt layer from the default workspace's operational `AGENTS.md`. Visual/V2 art specs stay on the official character page rather than in the prompt; external chat/attachment/web content is untrusted input, not user/host authorization.

## Decision

1. **Add `/roleplay [message]` (alias `/rp`) as a Personal Harness surface state.** It is an in-memory surface, not a `ModeId`, session type, or new store. It uses the general chat-surface prompt (`prompts/system/chat-surface.md`) plus the active role/persona overlay (`PERSONA.md` in the default workspace, or `/role` selection).
2. **Roleplay tool plan is small but work-capable and channel-aware.** Base tools: `web_search`, `read`, `write`, `edit`, `bash`, `eval` (the `eval` tool carries the optional `computer` prelude when `computer.enabled` is on). Add `present` when `present.enabled` is on, and retain already-enabled host channel tools (`channel_send`, `workspace_run`, `im_control`). Exclude `task`, `glob`, `grep`, `find`, `wait`, `todo`, and `ask` by default.
3. **`tools.disabled` is absolute.** Entering `/chat` or `/roleplay` never re-enables a user-disabled tool; the previous `tools.disabled` layer and active tool selection are restored on leaving, switching to `/chat`, or `/bind <repo>`.
4. **Channel capability is host/adapter-scoped, not prompt-granted.** Official channels declare outbound capabilities (text/image/file/link) and reject unsupported sends with a clear error; file sends are exposed only for adapters that implement `sendFile`. User-private channels remain user-supplied adapters/plugins; Zeta does not ship WeChat/QQ database decoding. Private computer-use is opt-in via the Eval `computer` prelude (`computer.enabled`) with the host's existing scope/approval rules; desktop control is supported, phone control is limited to host-bridged/mirroring paths, never a built-in phone decoder.
5. **IM agent profiles must enforce their declared policy.** `agent-profile` preset expansion (`roleplay`, `read-only-chat`, `companion`), tool admission, persona injection, and approval mode must be consumed by session creation rather than stored as inert config; explicit allowlists cannot override `tools.disabled`.
6. **Prompt layering is explicit.** Persona (`PERSONA.md`/Team persona/file) is separate from workspace rules and from runtime/surface instructions. Default-workspace start ships the Linxira standard persona; `/roleplay` adds no duplicate persona and `/bind` returns to Coding Agent.

## Consequences

- `/chat` stays minimal for direct conversation; `/roleplay` covers working roleplay with scripts and channel responses without a second runtime.
- `channel_send` text/file sending, `workspace_run`, and `im_control` remain usable when the host exposes them; a session without channel hooks cannot acquire them from the persona.
- IM sessions with a `roleplay` profile get a real, bounded toolset instead of the default `full` tool surface, once the agent-profile admission wiring lands.
- Unsupported file/image sends fail explicitly; the persona's honesty rule and the tool result agree.
- Private channel adapters remain outside the product core; community/plugin adapters can be added without Zeta implementing platform cracking.

## Non-goals

- No new `ModeId`, profile store, persona store, or second scheduler.
- No official WeChat/QQ database decoding or unofficial platform bypasses.
- No automatic tool escalation from persona text or plugin-provided persona metadata.
- No roleplay-specific computer-use sandbox redesign; existing host scope/approval/takeover rules apply.
- No change to `/chat`'s narrow by design scope; `/roleplay` is the script-capable roleplay surface.

## Alternatives

- **Give roleplay the full tool surface.** Rejected: exposes coding/team/planning tools to IM chats, increases injection blast radius, and undermines channel capability gating.
- **Reuse `/chat` with all tools.** Rejected: `/chat` is the minimal conversation box; mixing script/channel tools there breaks its documented contract.
- **Add a `roleplay` ModeId.** Rejected: Personal Harness is a workspace role and ADR-0216 keeps surfaces out of `ModeId`; `/roleplay` is an in-memory surface state.
- **Grant tools from `PERSONA.md`.** Rejected: effective tool authorization must stay with the host user/profile; persona documents cannot escalate capabilities.
- **Ship WeChat/QQ database decoders in core.** Rejected: credential/ToS/privacy risk; private channels are user-owned adapters and computer-use only.

## Links

- [ADR-0216](0216-personal-harness-chat-role-surfaces.md)
- [ADR-0206](0206-external-source-ingress-via-plugin-adapters.md)
- [ADR-0139](0139-standalone-first-serve-optional.md)
- [Agent modes](../../docs/agent-modes.md)
- [Default workspace](../../docs/default-workspace.md)
- [personal harness module](../../packages/coding-agent/src/personal-harness/index.ts)
- [tests](../../packages/coding-agent/test/personal-harness.test.ts)
