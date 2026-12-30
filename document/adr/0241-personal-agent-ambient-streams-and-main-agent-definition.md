# 0241. Personal-agent ambient plugin streams ("无感") and main-agent definition

- **Status:** Accepted
- **Date:** 2026-12-30
- **Deciders:** Zeta owner (2026-12-30 direction: expand the Personal Agent's
  ambient/"无感" behavior through plugin streams covering outbound/action
  events, game events, and self-initiated code/research work events; such a
  subagent normally does not contact the main agent; define the main agent
  explicitly)
- **Links:** [ADR-0232](0232-personal-agent-modes-senses-autonomy-and-operational-db.md),
  [ADR-0233](0233-personal-agent-source-operation-adapters-and-subagent-binding.md),
  [ADR-0206](0206-external-source-ingress-via-plugin-adapters.md),
  [ADR-0216](0216-personal-harness-chat-role-surfaces.md),
  [ADR-0221](0221-personal-harness-roleplay-surface.md),
  [ADR-0226](0226-task-level-main-agent-delegation-and-controlled-mode-commands.md),
  [ADR-0238](0238-roleplay-child-relay-and-im-permission-levels.md),
  [Agent modes](../../docs/agent-modes.md),
  [External sources](../external-sources.md),
  [Plugins](../../docs/plugins.md)

## Context

ADR-0232 defines basic/extreme Personal Agent modes, five host-owned senses,
and a basic-mode master partial exemption ("master partially does not consume
the agent's senses"). The literal term "无感" was not previously defined in the
repository; the closest existing concept is that basic-mode exemption plus
passive observation without waking or charging the agent. The owner now wants
to expand this into an ambient perception model delivered through plugin
streams:

- **outbound/action events** — the agent's or another bound actor's outgoing
  sends/actions (bounded, normalized; no raw secrets);
- **game events** — actions, state changes, outcomes from a game source;
- **self-initiated work events** — an agent/subagent starts, progresses,
  produces an artifact for, completes, or fails code/research work it chose to
  do.

Such a Personal Agent/subagent normally does **not** contact the main agent.
Today, subagent-to-main contact is result-centric: the subagent prompt says
final results reach Main automatically and message Main only for
questions/blockers/decisions (`prompts/system/subagent-system-prompt.md`);
`task` emits parent-scoped observer events; `agent://` is an artifact/status
surface, not chat (ADR-0226). Existing plugin `ExtensionAPI` events are
per-session callbacks, and ADR-0206's `zeta.sources[]` / `registerSource` /
`ingress.yml` runtime is still Proposed/unimplemented. Only
`personal_ingress` / `personal_ingress_cursor` exist in
`personal-agent.db`; they are message-shaped and cannot represent game,
outbound, or self-work streams.

The owner also requires an explicit **main-agent definition** for this model:
the main agent owns the Personal Agent identity/policy and consumes
host-admitted stream events without turning them into subagent-to-main
messages, an implicit reporting line, or `agent://` chat.

The owner's 2026-12-30 clarification: passive perception belongs **inside the
five-sense model** (energy/patience/curiosity/social/mood). The host must
support more perception points and additional perception layers supplied by
plugins **and** by internal temporary custom fields/segments, without making
plugin installation mandatory. Internal code must be able to define as many
bounded custom segments as needed at runtime, subject to host validation,
consent, expiry, and audit.

## Decision

1. **Formalize "无感" as passive perception within the five-sense model,
   separate from ADR-0232's master cost exemption.** "无感" means the host
   admits, bounds, dedupes, and persists ambient stream events and feeds them
   through perception points/layers for the five senses without requiring the
   originating subagent/plugin to contact main and without waking a model turn
   by default. Passive perception may apply deterministic, audited sense
   deltas when a perception point/layer declares a sense mapping (or remain
   observe-only when configured); it never fabricates telemetry, never lets
   the model write sense values directly, and remains separate from ADR-0232's
   basic-mode master partial exemption. An event marked addressed/active, or
   an autonomous reply/proactive send, uses the existing ADR-0232 cost rules.

2. **Main agent definition — stream and perception policy owner.** A main
   agent is the top-level root agent of a session (`kind: "main"`, depth 0)
   that owns its session/transcript, mailbox, active tools/mode, and, in the
   Personal Agent model, the Personal Agent identity, five-sense policy,
   perception points/layers, stream/source bindings, consent, and visibility
   policy. It is the default consumer of host-admitted stream/perception
   events and may define bounded internal temporary custom perception
   layers/fields through the host API. It is not a roleplay child, not an
   ordinary subagent, and not a channel bot account. A stream event reaching
   main is host-routed observation, not a subagent message: it creates no
   reporting line, grants no authority/tools, and is not an `agent://` chat
   message (ADR-0226/ADR-0112 preserved). A roleplay child or long-term child
   remains distinct and does not inherit main stream/perception ownership.

3. **Plugin stream contract and internal custom perception layers
   (host-owned; no second scheduler/store).** Extend the proposed ADR-0206
   source/plugin model with installed-plugin stream declarations (manifest
   `streams` or equivalent validated extension of `sources`) and a host API
   (`registerStream` or a stream-capable `registerSource`):
   - plugins own I/O, transport, reconnect/backoff, cursors, and normalization;
   - declarations are inert on load; only installed persisted plugins may
     register; persona/dev/session-only packages cannot own streams;
   - owner-written bindings choose target (main by default, or a direct
     `longTerm` child per ADR-0233) and category consent; plugins cannot choose
     the target, grant tools, read raw credentials, or write bindings;
   - the host validates workspace/agent identity, exact host allowlists,
     bounds payloads, scrubs secrets/control characters, marks external
     content untrusted, assigns `eventId`/sequence/receivedAt, and dedupes on
     `(workspace_key, agent_id, source_id, external_id)`;
   - **custom perception layers/segments are first-class:** the host supports
     an open-ended registry of layers (`layerId`) and perception points
     (`pointId`) with typed custom fields. Layers may come from a plugin
     (`source: "plugin"`) or from internal temporary definitions
     (`source: "internal"`) created via owner/main-agent host API or
     `.zeta/personal-agent.json`; internal layers do **not** require a plugin.
     Host caps layer/point count, payload size, nesting, and TTL; validates
     types and allowed fields; records provenance/audit; and never executes
     plugin/model code in the perception evaluator;
   - persistence reuses `~/.zeta/agent/personal-agent.db` with new
     `personal_stream_events`, `personal_stream_cursor`, and perception
     layer/point tables (WAL/0600, migrations); `personal_ingress` stays
     unchanged for message-shaped inbound records;
   - no new timer, scheduler, event bus, or second database; high-frequency
     streams are bounded/coalesced and never start a model call per event.

4. **Event categories, perception points, and envelope.** Every stream event
   carries host identity, provenance, untrusted payload, and one category:
   - `inbound` — existing message-shaped external-source events;
   - `outbound` — outbound send/action observations (`message.sent`,
     `proactive.send`, `action.*`; bounded summary, no credentials/raw private
     bodies unless policy explicitly allows);
   - `game` — game action/state/outcome (`game.action`, `game.state`,
     `game.outcome`);
   - `selfWork` — self-initiated code/research work (`work.started`,
     `work.progress`, `work.artifact`, `work.completed`, `work.failed`, with
     task/agent/artifact references and optional causation).
   Suggested envelope fields: `eventId`, `seq`, `workspaceKey`, `agentId`,
   `streamId`, `sourceId`, `category`, `type`, `externalId`, `dedupeKey`,
   `occurredAt`, `receivedAt`, optional `conversation`/`actor`/`target`/
   `game`/`work`/`causation`, bounded `payload`, and
   `provenance { plugin, transport, trust }`.
   Each perception point declares: `pointId`, `layerId`, `label`, target
   `sense` (`energy`/`patience`/`curiosity`/`social`/`mood` or `none` for
   observe-only), `mode: "passive" | "active"`, `fields` (typed custom field
   definitions), optional deterministic `mapping`/weights/caps, `ttl`, and
   `consent`. Custom fields/segments are bounded and host-validated; they may
   be created temporarily by internal code or by installed plugins.

5. **Visibility and sense policy.** Default visibility is `observe`: persist
   and make available on demand; do not start a model turn. `wake` is an
   explicit owner/UI policy for a category/binding; `ignore` drops the event
   before persistence. Passive perception applies only deterministic,
   audited, bounded sense rules declared by perception points/layers (or
   records observation without a delta); addressed/active interactions and
   autonomous/proactive sends follow ADR-0232's deterministic, audited sense
   rules. The model cannot directly set its own senses, visibility, or
   bindings; main may define/update bounded internal perception layers through
   the host API with owner consent and audit.

6. **Subagent self-work does not require main contact.** A subagent performing
   self-initiated code/research continues to return its normal task result
   through the existing task/yield/async-result contract; stream events are
   emitted **in addition to**, not instead of, that result path. The subagent
   does not need to message main, and the main agent does not need to poll the
   subagent; the host stream is the observation surface. Task lifecycle,
   park/revive, Agent Hub, and long-term binding semantics remain unchanged.

7. **Routing and workspace boundaries.** Stream bindings target a main agent
   or a direct `longTerm` child; ordinary subagents stay hidden/rejected as
   targets. Cross-workspace delivery requires the existing mesh/workspace
   authority; plugin streams do not silently reopen the default workspace's
   inbound-closed mesh boundary (`docs/default-workspace.md`). Outbound
   observations are audit/observation only and never grant send/proactive
   authority.

8. **Staged delivery.**
   - **P0 — definition/contract:** this ADR, main-agent/Personal Agent docs,
     event envelope and `personal_agent.db` migration plan; no runtime claim
     that streams exist yet.
   - **P1 — host runtime:** manifest/API validation, host stream registry,
     owner binding/consent, `personal_stream_events`/`personal_stream_cursor`
     persistence, perception layer/point registry (plugin + internal custom
     layers/fields, TTL/caps/audit), outbound/game/selfWork categories,
     visibility/sense policy, and focused tests for dedupe/restart/bounds/
     untrusted input/no second scheduler/no auto-spawn.
   - **P2 — surfaces:** settings/UI for stream status/visibility/senses audit,
     plugin docs and examples, Terminal/page read-only external-source view.

## Consequences

- The Personal Agent gains a clean, host-owned way to observe outbound, game,
  and self-initiated work events without forcing subagent-to-main messages or
  adding a second scheduler/store.
- Main is explicitly the stream owner/consumer and policy boundary; roleplay
  and ordinary subagents cannot inherit stream authority.
- Costs: plugin manifest/API extension, host admission/dedupe/bounds, a small
  operational schema addition, owner policy/UI, and tests. Until P1 lands, docs
  and UI must label stream support as planned/partial.
- "无感" becomes an explicit product term distinct from ADR-0232's basic-mode
  master exemption, preventing ambiguity in future sense/stream work.

## Alternatives

- **Let subagents message main for every self-work event** — rejected: breaks
  the existing result-only contract, creates noisy reporting lines, and
  duplicates `agent://` semantics.
- **Add a new background scheduler/event bus or separate stream DB** —
  rejected: violates ADR-0232/0233's no-second-scheduler/store rule and
  complicates backup/migration.
- **Let plugins choose main/subagent targets or wake turns directly** —
  rejected: bypasses owner consent, enables prompt-injection/authority
  escalation, and makes event storms expensive.
- **Reuse `personal_ingress` for all stream events** — rejected: its required
  message-shaped fields (`conversationId`/`senderId`) cannot cleanly represent
  game/self-work events and would break the verified REQ-307 contract.
- **Let the model set its own senses/visibility** — rejected: fake telemetry
  and prompt-injection risk; state remains host-owned and auditable.
- **Require a plugin for every custom perception segment** — rejected: the
  owner requires internal temporary custom fields/segments that work without
  plugin installation; both plugin and internal layers share one host-owned
  contract.
- **Fix perception points to the five built-in senses only** — rejected: the
  host must support open-ended custom perception layers/points; the five
  senses remain the target state, while custom layers/fields feed them or
  record observation-only events.

## Links

- [ADR-0232](0232-personal-agent-modes-senses-autonomy-and-operational-db.md),
  [ADR-0233](0233-personal-agent-source-operation-adapters-and-subagent-binding.md),
  [ADR-0206](0206-external-source-ingress-via-plugin-adapters.md),
  [ADR-0216](0216-personal-harness-chat-role-surfaces.md),
  [ADR-0221](0221-personal-harness-roleplay-surface.md),
  [ADR-0226](0226-task-level-main-agent-delegation-and-controlled-mode-commands.md),
  [ADR-0238](0238-roleplay-child-relay-and-im-permission-levels.md)
- [Agent modes](../../docs/agent-modes.md), [External sources](../external-sources.md),
  [Plugins](../../docs/plugins.md), [Default workspace](../../docs/default-workspace.md)
- `packages/coding-agent/src/personal-agent/ingress-db.ts`,
  `packages/coding-agent/src/personal-harness/index.ts`,
  `packages/coding-agent/src/extensibility/extensions/types.ts`,
  `packages/coding-agent/src/extensibility/plugins/types.ts`
