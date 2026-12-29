# 0233. Personal-agent source and operation adapters, and binding IM or external sources to a main or long-term subagent

- **Status:** Accepted
- **Date:** 2026-12-29
- **Deciders:** Zeta owner (2026-12-29 approval of the PersonalAgentArchitect proposal and refinements: separate information sources from operation sources with clean built-in interfaces; the side's main agent chooses which interfaces to enable/use subject to owner bindings and consent; IM and special sources may bind to a main or a specific long-term child subagent; the built-in IM binding selector lists only main agents and explicitly tagged long-term child subagents and rejects ordinary subagents server-side)
- **Links:** [ADR-0206](0206-external-source-ingress-via-plugin-adapters.md), [ADR-0221](0221-personal-harness-roleplay-surface.md), [ADR-0216](0216-personal-harness-chat-role-surfaces.md), [ADR-0114](0114-persona-memory-scopes.md), [ADR-0113](0113-im-instance-agent-entrance.md), [ADR-0035](0035-pause-qq-wecom-channels.md), [ADR-0232](0232-personal-agent-modes-senses-autonomy-and-operational-db.md), [ADR-0226](0226-task-level-main-agent-delegation-and-controlled-mode-commands.md), [roadmap](../roadmap.md), [Channels](../../docs/channels.md), [Plugins](../../docs/plugins.md), [Agent modes](../../docs/agent-modes.md), [Default workspace](../../docs/default-workspace.md), [REQ-298](../requirements-ledger.md), [REQ-303](../requirements-ledger.md)

## Context

Zeta already has two partial adapter stories:

- **IM channels** are host adapters in `packages/channels/src/` with a
  capability matrix (`dm`, `group`, `thread`, `mentions`, `replyTo`,
  `history`, `discovery`, `membershipEvents`), owner config/credentials in
  `~/.zeta/agent/web.yml`, per-conversation bindings with roles
  `answer | mention | observe`, and platform mentions that never select an
  internal agent (ADR-0113, `docs/channels.md`,
  `packages/coding-agent/src/channels/im-config.ts`). Zeta ships official
  API adapters and one generic OneBot source; QQ/WeCom work is paused by
  ADR-0035, and Zeta ships no WeChat/QQ database decoding (ADR-0221).
- **External source ingress** (ADR-0206, Proposed) defines plugin source
  adapters (`zeta.sources[]`, `registerSource`), owner `ingress.yml`
  bindings, transactional dedupe plus room append, existing room delivery,
  owner-confirmed replies, and no second scheduler/store/auto-spawn. Its
  targets are Team-oriented (`main | role | agent`) and its supervisor starts
  on Team entry.

The owner's refinement is that a personal agent needs one clean separation
and one binding surface:

- **Information sources** are read/inbound interfaces (IM chats, GitHub,
  GitHub Issues, email, user bridges, computer-use observations).
- **Operation sources** are actions/outbound tools (send text/image/file/
  link, proactive send, channel actions, workspace/computer actions).
- Built-in interfaces and built-ins must exist for both; the main agent on
  that side decides which enabled interfaces to use, subject to owner
  bindings and consent.
- A personal agent can be played by a main agent's roleplay or by a
  long-term child subagent dispatched by that main. IM and special external
  sources may bind to a specific subagent. The built-in IM binding selector
  must list only main agents and explicit long-term child subagents; ordinary
  subagents are hidden by default and rejected server-side.
- Special sources (root Linux WeChat/QQ bridges, user-supplied DB bridges,
  computer-use) arrive through adapters; Zeta never auto-installs a decoder
  or bridge and adds no second scheduler or store.

## Decision

1. **Separate information sources from operation sources, with built-in
   interfaces and built-ins for both.** An information source adapter owns
   inbound I/O (connection, reconnect/backoff, cursor, normalization) and
   calls the host with a bounded, provenance-tagged inbound event; the host
   owns admission, dedupe, lifecycle, and delivery. An operation source
   adapter exposes declared outbound/action capabilities (text/image/file/
   link sends, proactive send, channel actions, workspace/computer actions)
   and rejects unsupported operations explicitly. Both interfaces share one
   registry/contract for IM and external sources; a plugin may implement
   either or both. Adapters are inert on load, cannot grant themselves
   tools, cannot read raw credentials, and cannot choose their binding
   target. The side's main agent decides which of the owner-enabled
   interfaces to use in a turn or workflow; owner bindings, credentials, and
   consent remain the upper bound, and no adapter, persona, or plugin text
   can widen it.
2. **Declare a source capability matrix and narrow it in owner config.** Each
   source declares:
   - `delivery`: `all` | `mention-only` (source-side receive policy);
   - `trigger`: `mention` | `reply` | `all` (what actually wakes the
     adapter);
   - `canAddBotToGroup`: boolean;
   - `autonomousReply`: boolean (whether the source can deliver enough
     non-mentioned traffic for a free-group policy);
   - `inbound` / `outbound`: text, image, file, link, plus `proactive`;
   - `connectorType`: `official-api` | `protocol-bridge` | `db-bridge` |
     `computer-use` | `external-source`;
   - `auth`: `bot-token` | `oauth` | `qr-session` | `local-token` |
     `owner-session`;
   - `consent`: explicit owner flags (`canReadDMs`, `canReadGroups`,
     `canSend`, `canProactive`).
   Config may narrow a capability but never widen it. The matrix is
   documented in `docs/channels.md` and enforced by `im-config.ts`
   validation and source binding validation.
3. **Keep trigger-level @ restrictions distinct from group policy.** A
   source's `delivery`/`trigger` describes what the platform or admin lets
   the adapter receive or wake on (for example an admin-configured @-only
   bot). A binding's group policy is layered on top:
   - `observe` — record inbound as an observation turn, never send, update
     memory/context; allowed for any source with inbound;
   - `mention-only` — reply only when the source reports the bot is
     addressed (@bot or reply-to-bot); requires `mentions` or `replyTo`;
   - `autonomous` — host may wake the model on non-mentioned group traffic
     and the model decides reply or silence; allowed only when
     `group && delivery === "all" && trigger === "all" && autonomousReply`.
   An unsupported policy is rejected with a clear reason, never silently
   degraded. Platform mentions remain display metadata; only the bound bot's
   mention affects routing (existing semantics). Host gates and sense rules
   from ADR-0232 run before any autonomous model call.
4. **Special sources use adapters; never auto-install a decoder or bridge.**
   GitHub, GitHub Issues, and email use the external-source adapter contract
   (ADR-0206 style: immutable external ID, bounded body/title/url/actor, no
   raw payload, owner-confirmed replies default `off`) with a personal
   target; personal ingress dedupe/cursor lives in `personal_agent.db`
   (ADR-0232), while Team ingress stays in `rooms.db`. Root-Linux WeChat/QQ
   bridges, user-supplied database bridges, and computer-use are
   user-owned adapters/plugins: Zeta does not ship database decryption or
   platform decoders, does not bundle/download/auto-install bridges, does not
   take root or spawn a bridge VM, and does not copy Fish or other bridge
   code into core. A generic loopback bridge contract (HTTP/WS loopback plus
   owner token) is documented as a spec/example. Computer-use stays behind
   the existing `computer.enabled` Eval prelude and host scope/approval
   rules (ADR-0221). The QQ/WeCom pause in ADR-0035 remains until a new
   explicit owner ruling and ADR. There is no second scheduler or store: the
   adapter owns its I/O loop; the host owns admission, dedupe, lifecycle,
   and delivery; existing channel/session primitives carry turns.
5. **A personal agent is played by a main agent or a long-term child
   subagent.** A personal agent is either the main agent's own roleplay
   surface (ADR-0216/0221) or a long-term child subagent dispatched by that
   main through the existing `task`/Vibe worker contract. IM and special
   external sources may bind to a main agent or to a specific long-term
   child subagent; the binding target is an existing session/agent, and a
   missing target fails closed or goes to the owner main as a coordination
   notice — never an auto-spawn.
6. **Long-term subagent tag and selector enforcement.** A direct child
   subagent carries an explicit long-term marker on its child/agent metadata
   (for example `longTerm: true`); Team resident workers qualify as
   long-term. The built-in IM binding selector lists only main agents and
   direct child subagents carrying that marker; ordinary subagents are
   hidden by default and rejected server-side even if a stale or forged
   request names them. The selector displays the long-term tag (with name/
   role) so the owner can see why a target is listed. No automatic creation
   or spawning happens when a source is bound.
7. **Bindings and credentials stay owner-written.** IM instances/profiles/
   bindings remain in `~/.zeta/agent/web.yml` (0600); external source
   bindings and credentials remain in `~/.zeta/agent/ingress.yml` (0600,
   brokered HTTP, redacted status) as in ADR-0206. The model, plugins, and
   personas cannot write binding files or read raw credentials. Account
   leases prevent duplicate live holders; logs/status/DB never carry secret
   values. External content is untrusted text and cannot grant tools, change
   mode, spawn workers, or forward automatically.
8. **Staged delivery.**
   - **P0 — contracts and selector:** information/operation interfaces and
     built-ins; capability matrix fields plus validation; trigger-vs-policy
     enforcement; `longTerm` marker; binding selector filtering and
     server-side rejection; bindings targeting main or long-term child
     subagents; docs and focused tests.
   - **P1 — personal external ingress and bridges:** personal target on the
     ADR-0206 contract with dedupe/cursor in `personal_agent.db`; GitHub/
     email reference adapter; loopback bridge spec/example; reply
     `off`/`draft` with owner confirmation; proactive outbound consent and
     reporting.
   - **P2 — breadth and surfaces:** additional built-in connectors; persisted
     chat → agent bindings for several personal agents; TUI/pages binding
     management and status; observe-mode memory indexing/privacy review.

### Open implementation decisions

- Where the `longTerm` marker lives (agent profile, session header, task
  child metadata, or Team resident record) and whether Team resident workers
  are automatically long-term or must be tagged explicitly.
- Selector placement and presentation (TUI, pages, CLI) and how the tag is
  labeled for the owner.
- Whether plugin/user bridge sources widen `ChannelPlatform` or use a
  `custom` platform with adapter-declared capabilities.
- Loopback bridge protocol shape (HTTP/WS, auth token, event envelope) and
  whether it ships as a spec plus example only.
- Whether personal external ingress dedupe lives in `personal_agent.db`
  (recommended) or reuses `rooms.db`; and reply confirmation surface for
  serve/RPC (recommend TUI/HTML only, refuse headless posting).
- Credential storage for external source bindings vs `web.yml`, and whether
  one credential can serve multiple bindings.
- Whether to reopen QQ/WeCom work (requires a new explicit owner ruling and
  ADR superseding ADR-0035) and which bridge sources are documented first.
- How multiple personal agents in one default workspace are named/identified
  for binding targets.

## Consequences

- Personal agents can consume IM and special external sources through one
  clean inbound/outbound contract, with capability and consent enforced by
  the host rather than prompt text.
- The binding selector stays honest: only mains and explicitly long-term
  children are eligible, ordinary subagents cannot be bound accidentally or
  by a crafted request, and no source binding silently spawns an agent.
- Costs: capability-matrix schema/validation, two interfaces plus built-ins,
  `longTerm` metadata propagation and selector filtering, personal ingress
  target and dedupe, loopback bridge spec/example, and tests for policy
  rejection, selector hiding/server rejection, and no-auto-spawn.
- No new scheduler or store; personal ingress shares `personal_agent.db`,
  Team ingress stays in `rooms.db`, and existing channel/Team behavior is
  unchanged.

## Alternatives

- **One undifferentiated "source" interface** — rejected: reading inbound
  events and performing outbound actions have different capability, consent,
  and failure semantics; keeping them separate makes the matrix honest.
- **Let each adapter or the persona choose tools and bindings** — rejected:
  authorization belongs to the owner and host; the main agent chooses only
  among owner-enabled interfaces.
- **Bind any subagent** — rejected: ordinary transient workers disappear and
  would orphan source bindings; an explicit long-term tag plus server-side
  rejection keeps bindings durable.
- **Auto-spawn a long-term subagent when a source is bound** — rejected:
  violates ADR-0206's no-auto-spawn rule and hides runtime cost.
- **Ship WeChat/QQ decoders or auto-install bridges** — rejected:
  credential/ToS/privacy risk; user-owned adapters and computer-use only.
- **Second scheduler/ingress store for personal targets** — rejected:
  adapters own their I/O loop and `personal_agent.db` holds only dedupe/
  cursor; existing session/channel delivery carries turns.
- **Add `autonomous` without source capability checks** — rejected: sources
  that only deliver @-messages cannot honestly support free-group replies.

## Links

- [ADR-0206](0206-external-source-ingress-via-plugin-adapters.md), [ADR-0221](0221-personal-harness-roleplay-surface.md), [ADR-0216](0216-personal-harness-chat-role-surfaces.md), [ADR-0114](0114-persona-memory-scopes.md), [ADR-0113](0113-im-instance-agent-entrance.md), [ADR-0035](0035-pause-qq-wecom-channels.md), [ADR-0232](0232-personal-agent-modes-senses-autonomy-and-operational-db.md), [ADR-0226](0226-task-level-main-agent-delegation-and-controlled-mode-commands.md)
- [Channels](../../docs/channels.md), [Plugins](../../docs/plugins.md), [Agent modes](../../docs/agent-modes.md), [Default workspace](../../docs/default-workspace.md)
- `packages/channels/src/adapter.ts`, `packages/channels/src/registry.ts`, `packages/channels/src/builtins.ts`, `packages/coding-agent/src/channels/im-config.ts`, `packages/coding-agent/src/channels/session-router.ts`
- [REQ-298](../requirements-ledger.md), [REQ-303](../requirements-ledger.md)
