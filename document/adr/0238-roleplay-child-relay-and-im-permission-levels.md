# 0238. Roleplay child relay and IM permission levels

- **Status:** Accepted
- **Date:** 2026-12-29
- **Deciders:** Zeta owner (explicit 2026-12-29 direction: the main agent must not become the roleplay surface because it would lose the ability to repair itself; roleplay belongs to a dedicated child and the main keeps its tools; IM `!` commands use Minecraft-style permission groups and external adapters must pass verified sender identity)
- **Links:** [0216](0216-personal-harness-chat-role-surfaces.md), [0221](0221-personal-harness-roleplay-surface.md), [0233](0233-personal-agent-source-operation-adapters-and-subagent-binding.md), [Agent modes](../../docs/agent-modes.md), [Channels](../../docs/channels.md), [personal harness](../../packages/coding-agent/src/personal-harness/index.ts), [permissions](../../packages/channels/src/permissions.ts)

## Context

The first roleplay surface implementation switched the main session itself to the
chat prompt and roleplay tool whitelist. That made the main agent lose `task`,
`todo`, and other control-plane tools while it was roleplaying, so a broken
roleplay turn could not be stopped, repaired, or recreated by the main agent.
At the same time, IM `!` commands had no sender permission levels: group
members could reach the same command router as the owner, and the adapter layer
did not carry a host-verified controller identity.

The owner also confirmed that roleplay prompt ownership must be single-owner:
the main agent and the roleplay child must not both inherit the roleplay
surface. The main agent stays the coding/control owner; the child receives the
roleplay base prompt, persona and whitelist, and the main transparently relays
ordinary user prose to it.

## Decision

1. **Main agent is never the roleplay surface.** `/roleplay` creates or reuses a
   dedicated child `AgentSession` with `systemPromptSurface: "chat"`, the active
   role/persona, and the roleplay tool whitelist. The main session keeps its
   coding/control prompt and full toolset. `/roleplay off` disposes the child
   and returns to normal main control.
2. **Single prompt inheritance.** The child builds its own prompt from the chat
   surface, persona and child task contract; it does not copy the main system
   prompt. The main does not receive the chat surface or role persona. Child
   events are relayed to main UI listeners without being persisted into the main
   transcript/model context.
3. **Transparent relay.** Ordinary user prose on the main session is queued to
   the child while the relay is active; slash commands and synthetic prompts
   stay on the main session. Child messages and tool events render in the same
   TUI window. Aborting the main session aborts the child.
4. **IM permission levels (Minecraft-style 1–4).** The host computes the
   effective level from owner-authored `permissions.owners`/`permissions.admins`
   and the adapter-reported sender id:
   - 1 = member (大众级): `!help`, `!hello`, `!status`, `!lang`, `!roleplay status`;
   - 2 = admin (管理员级): `!roleplay`/`!roleplay off`, `!model`, `!session`,
     `!work`, `!plan`, `!draft`, workspace/agent read/switch commands;
   - 3 = owner (服主级): `!正文!` direct relay, `!agent use`, workspace
     open/create/close/rename/bind/unbind;
   - 4 = system (host-only, never accepted from external IM input).
   Adapters may report sender role metadata, but authorization is always
   verified by the host against owner config; a self-declared master bit never
   grants permission.
5. **`!` command routing.** Every `!` message is a standalone command defaulting
   to the main agent rather than a bound workspace/bot/subagent. `!正文!`
   (outer exclamation marks, non-empty inner body) is an owner-only direct
   relay to the main agent and is checked before the normal command parser.
   Unknown `!` commands require at least admin and are delivered to the main
   agent; unauthorized commands receive a permission-denied response.
6. **External ingress contract direction.** Special compatibility adapters
   (user-owned DB/key bridges, root bridges, computer-use) remain outside core
   and expose normalized events with sender identity, conversation type,
   capability and provenance metadata. The host owns admission, permission
   levels, dedupe and routing; Zeta ships no decoder/key-recovery code.

## Consequences

- The main agent always retains `task`, `todo`, mode and repair tools while a
  roleplay child is active.
- Roleplay child compaction keeps the chat surface; main compaction keeps the
  coding surface; neither re-injects the other's tool prompts.
- IM commands are permission-gated by host-computed levels; members cannot
  change roleplay/workspace/model state or use the owner relay.
- Full per-channel external adapter UX (WeChat dedicated personal-assistant
  default, Feishu ID binding, QQ official DM/group policy, custom platform
  registration) remains staged behind the same permission and ingress contract.

## Alternatives

- **Let the main agent roleplay directly** — rejected: it loses repair tools and
  cannot stop/recreate a broken roleplay turn.
- **Copy the main system prompt to the child** — rejected: dual inheritance
  leaks coding/control context into roleplay and makes ownership ambiguous.
- **Trust adapter-reported master flags** — rejected: external bridges are
  untrusted input; host config must verify sender ids.
- **Keep only allowlist membership as permission** — rejected: a public group
  member who can chat must not automatically be able to run owner commands.

## Links

- [ADR-0216](0216-personal-harness-chat-role-surfaces.md)
- [ADR-0221](0221-personal-harness-roleplay-surface.md)
- [ADR-0233](0233-personal-agent-source-operation-adapters-and-subagent-binding.md)
- [Agent modes](../../docs/agent-modes.md)
- [Channels](../../docs/channels.md)
- [personal harness](../../packages/coding-agent/src/personal-harness/index.ts)
- [permissions](../../packages/channels/src/permissions.ts)
- [REQ-310](../requirements-ledger.md)
