# 0232. Personal-agent modes, five senses, group autonomy, and the operational DB

- **Status:** Accepted
- **Date:** 2026-12-29
- **Deciders:** Zeta owner (2026-12-29 approval of the PersonalAgentArchitect proposal; basic/extreme mode, shared five-sense accounting with basic-mode master partial exemption, extreme-mode full cost, autonomous-group host gates, audited deterministic deltas, and the operational-DB boundary confirmed the same day)
- **Links:** [ADR-0216](0216-personal-harness-chat-role-surfaces.md), [ADR-0221](0221-personal-harness-roleplay-surface.md), [ADR-0114](0114-persona-memory-scopes.md), [ADR-0206](0206-external-source-ingress-via-plugin-adapters.md), [ADR-0233](0233-personal-agent-source-operation-adapters-and-subagent-binding.md), [ADR-0002](0002-four-data-store-boundaries.md), [roadmap](../roadmap.md), [Agent modes](../../docs/agent-modes.md), [Default workspace](../../docs/default-workspace.md), [Memory](../../docs/memory.md), [Channels](../../docs/channels.md), [REQ-298](../requirements-ledger.md), [REQ-299](../requirements-ledger.md), [REQ-303](../requirements-ledger.md)

## Context

Personal Harness is the default-workspace role (`~/.zeta/workspace`,
`ZETA_DEFAULT_WORKSPACE`), not a `ModeId`. Its `/chat`, `/roleplay`, `/role`,
and `/bind` surfaces are in-memory session state; `PERSONA.md` is the persona
input and project-scoped `mnemopi` is the default-workspace memory backend
(ADR-0216, ADR-0221, `docs/default-workspace.md`). The default workspace
already carries `.zeta/settings.json` for layered settings, and the owner's
personal-agent work needs a workspace-local mode setting without forking the
runtime or persona store.

IM channels already expose adapter capability flags (`dm`, `group`, `thread`,
`mentions`, `replyTo`, `history`, `discovery`, `membershipEvents`) and binding
roles `answer | mention | observe` (`packages/channels/src/adapter.ts`,
`docs/channels.md`, `packages/coding-agent/src/channels/im-config.ts`). They
have no notion of a personal agent's energy, patience, curiosity, social
state, or mood, no shared accounting across groups, no autonomous free-group
reply policy, and no durable autonomy counters. Existing operational stores
(`agent.db`, `history.db`, `transcripts.db`, `stats.db`, `rooms.db`) each have
an established owner; `rooms.db` is Team operational state, not persona
memory (ADR-0114), and external LKB/LOB stores stay user- or
organization-owned (ADR-0002). Session transcripts stay JSONL.

The owner wants a personal agent that behaves like a grounded person across
its conversations: a basic mode where the master partially does not consume
the agent's senses, an extreme roleplay mode where every interaction costs
like a real person, five internal senses shared across all groups, group
autonomy gated by host rules and a model decision, deterministic auditable
senses changes with no invented telemetry, and one small operational database
for this state that is explicitly not a second memory store.

## Decision

1. **Basic and extreme modes are a default-workspace settings surface, never
   a `ModeId`.** Mode and sense configuration live in owner-written
   `<default-workspace>/.zeta/personal-agent.json`
   (`{ version: 1, mode: "basic" | "extreme", senses: { baselines, decay, caps } }`),
   active only when `isDefaultWorkspace(cwd)` is true. The owner switches mode
   through the builtin slash command `/persona-mode basic|extreme` (headless
   handler, same path as `/chat`/`/role`) and the settings panel. Changing
   mode does not change tools, restart the session, or create a second
   persona store: `PERSONA.md` and `/role` remain the only persona inputs.
   `basic` is the default.
2. **Mode behavior is explicit.** In `basic`, the master DM is partially
   exempt: no negative energy/patience/social cost, positive/mood/social
   deltas still apply, and energy/patience stay floored at the baseline band;
   other DMs and @mentions cost normally. In `extreme`, the full roleplay
   persona layer is always on and every interaction — master DM, group
   traffic, browsing, sharing — has normal cost with lower floors; master DM
   and @mention still always reach the session, but their cost is charged.
   Tool surfaces are unchanged by mode (`/chat` and `/roleplay` keep their
   ADR-0216/0221 whitelists); mode never grants tools.
3. **Five host-owned senses: energy, patience, curiosity, social, mood.**
   Each personal agent has one shared state per workspace and agent identity,
   not one per group: energy spent in an autonomous group is the same energy
   used for @mention groups, DMs, and proactive sends. Values are integers
   0–100 internally and are rendered to the model and UI as qualitative bands
   (for example 充沛 / 正常 / 疲惫 / 耗尽); raw integers are not shown to the
   model. The UI shows the band, last change reason, and audit history.
   Baselines, daily restore/decay, caps, and band thresholds are configurable
   in `.zeta/personal-agent.json`.
4. **Decay and restore are lazy and deterministic.** No timer runs. On the
   first read or turn after a host-local day rollover, the host applies the
   configured daily decay/restore: energy restores toward its baseline,
   patience restores, curiosity drifts toward baseline, social decays when
   idle, and mood drifts toward neutral. There are no random mood rolls and no
   fabricated telemetry; every delta is deterministic from a documented rule.
5. **Costs and exemptions are single, auditable rules.** Normal costs apply to
   non-master DM/@mention turns, sent autonomous group replies (not evaluated
   silences), proactive sends, browsing/`web_search`, and sharing; per-sense
   daily caps bound runaway drains. Master DM follows the basic partial
   exemption or the extreme normal cost. Senses never suppress a master DM or
   an @mention; they only shape style and autonomous/proactive eligibility.
   Every change writes an audited row (`sense`, `delta`, `reason`, `source`,
   conversation reference, before/after band). The model has no tool to set
   senses; the owner can inspect, reset, or pin values in settings. The prompt
   states that senses are internal state, not evidence to invent experiences
   or claim numeric telemetry.
6. **Autonomous groups use host gates plus a model decision.** A binding's
   group policy is `observe`, `mention-only`, or `autonomous` (ADR-0233);
   `autonomous` is accepted only when the source supports group delivery of
   all messages and autonomous replies. Before any model call, host gates
   check allowlist, binding enabled, capability support, quiet hours,
   cooldown, per-chat and per-instance hourly caps, consecutive bot-message
   cap, durable dedupe, burst batching, addressed classification, and sense
   floors/energy gates. Only then is a bounded batch prompt built with real
   sender IDs/nicknames marked as untrusted input and a reply-or-silence
   control token; the model decides reply or silence, and mixed markers are
   rejected as silent. A sent reply charges senses; a silent evaluation does
   not. Autonomy counters persist in `personal_agent.db` so restart does not
   reset caps. No hidden loop, no auto-spawn.
7. **One operational DB: `~/.zeta/agent/personal-agent.db`.** SQLite in WAL
   mode with migrations and 0600 permissions, keyed by workspace identity
   (`sha1(realpath(workspaceRoot))[:12]`) plus agent identity. Schema:
   - `personal_settings` — mode and owner/audit metadata;
   - `senses_state` — current value, baseline, last tick/update per sense;
   - `senses_events` — append-only audited deltas with reason/source/bands;
   - `senses_daily` — per-sense per-day consumed/cap counters;
   - `group_autonomy_state` — per-binding day, replies, last reply,
     consecutive counter;
   - `personal_ingress` and `personal_ingress_cursor` — durable dedupe and
     cursor for personal external sources (ADR-0233);
   - `social_state` — last human contact, snooze, last proactive, unanswered
     counter;
   - `proactive_log` — audited proactive sends and outcomes.
   This database is **not a memory store**: no embeddings, full-text search,
   semantic recall, persona text copy, transcripts, or secrets. `mnemopi`
   remains the semantic memory backend with the ADR-0114 persona/conversation
   scopes; `PERSONA.md` remains the persona input; `history.db` /
   `transcripts.db` remain the session index and transcript search;
   `stats.db` remains usage accounting; `rooms.db` remains Team operational
   state; external LKB/LOB stores keep their own ownership (ADR-0002).
   `personal_agent.db` references session IDs as opaque strings only.
8. **Proactive messages reuse the existing idle-maintenance hook.** No new
   timer, scheduler, or background loop is added. Proactive eligibility is
   checked lazily through the existing session idle-maintenance hook
   (`packages/coding-agent/src/session/idle-maintenance.ts`) using
   `social_state`, `proactive_log`, sense gates, quiet hours, cooldown,
   snooze, unanswered, and daily caps. Sends go through existing
   channel/source outbound adapters with `outbound.proactive` capability and
   owner consent, report delivery honestly, and are default off.
9. **Staged delivery.**
   - **P0 — foundation:** ADRs and schema; `personal-agent` module (store,
     pure sense engine, lazy daily decay, prompt block active only in the
     default workspace); `.zeta/personal-agent.json` and `/persona-mode`;
     sense gates wired to autonomous/proactive decisions; adapter capability
     matrix, group-policy validation, host gates, and persisted autonomy
     counters.
   - **P1 — sources and autonomy:** personal external ingress via ADR-0233
     with dedupe/cursor in `personal_agent.db`; reference GitHub/email
     adapter; user-owned loopback bridge spec/example; proactive sends via
     idle-maintenance; senses consumption wired to tool/channel events
     (`web_search`/browse, `channel_send`, source reply).
   - **P2 — surfaces and polish:** TUI/pages settings for sense bands, audit
     ledger, reset/pin; persisted chat → agent bindings for several personal
     agents; observe-mode memory indexing/privacy review; optional persona
     promotion/dreaming surface gated by ADR-0114.

### Open implementation decisions

- Exact sense baselines, daily restore/decay rates, band thresholds, and cost
  weights (starting values in the proposal are defaults, owner-tunable).
- Exact basic-mode master exemption floor (baseline band vs zero cost vs slow
  decay) and whether extreme mode allows master DM energy to reach 0.
- Autonomous default caps, quiet hours, cooldown, and whether `autonomous` is
  a new binding role or a binding option; exact silence-token wording.
- Whether `personal_agent.db` lives under `~/.zeta/agent/` (recommended) or
  workspace `.zeta/`, and whether senses are keyed per workspace or per agent
  profile within a workspace.
- Whether mood is a single valence or valence plus arousal.
- Proactive cadence, timezone, opt-in default, and which existing outbound
  adapter is the first proactive-capable surface.
- Whether the owner can pin/reset individual senses in P2 and whether pinning
  is persisted in `personal_settings` or a dedicated column.
- How multiple personal agents in one default workspace share workspace-level
  mode configuration while keeping separate agent-level senses.

## Consequences

- The personal agent gains coherent, shared internal state and bounded
  autonomy across IM and external sources without a second runtime, persona
  store, memory store, or scheduler.
- Host gates, deterministic formulas, and the audit ledger make behavior
  explainable and inspectable; no fake precision or invented experience is
  shown to the model.
- Costs: new `personal-agent` module and SQLite schema/migrations, capability
  matrix validation, autonomy counters, prompt block, settings/CLI surface,
  and focused tests for decay, costs, exemptions, caps, and gates.
- A new operational database adds one backup/migration surface, but it stays
  small and separate from memory, transcripts, stats, and Team rooms.

## Alternatives

- **Add a `basic`/`extreme` `ModeId` or a second persona store** — rejected:
  Personal Harness is a workspace role on the two-axis model; a mode would
  conflict with Plan/Goal/Vibe/Team and duplicate `PERSONA.md`.
- **Store senses in `mnemopi` or copy Fish's `shared.sqlite3`** — rejected:
  memory has a different query/retention model and must not be polluted with
  operational counters; copying person cards duplicates mnemopi and bypasses
  ADR-0114.
- **Per-group sense state** — rejected: the owner requires one shared energy
  pool across groups, @mention groups, DMs, and proactive sends.
- **Use JSON files for senses/autonomy/ingress dedupe** — rejected: durable
  dedupe plus concurrent CLI/serve access needs atomic SQLite transactions;
  `rooms.db` is Team-scoped and cannot host personal state.
- **Let the model set its own senses or roll random moods** — rejected:
  prompt injection and fake telemetry; state stays host-owned and
  deterministic.
- **Suppress master DM or @mention when senses are low** — rejected: master
  and addressed messages must always reach the session; senses only shape
  style and autonomous/proactive eligibility.
- **Add a background timer for decay/proactive** — rejected: lazy day
  rollover plus the existing idle-maintenance hook needs no scheduler.
- **Let autonomous groups reply to everything** — rejected: host gates and a
  model reply-or-silence decision prevent spam and runaway cost.

## Links

- [ADR-0216](0216-personal-harness-chat-role-surfaces.md), [ADR-0221](0221-personal-harness-roleplay-surface.md), [ADR-0114](0114-persona-memory-scopes.md), [ADR-0206](0206-external-source-ingress-via-plugin-adapters.md), [ADR-0233](0233-personal-agent-source-operation-adapters-and-subagent-binding.md), [ADR-0002](0002-four-data-store-boundaries.md)
- [Agent modes](../../docs/agent-modes.md), [Default workspace](../../docs/default-workspace.md), [Memory](../../docs/memory.md), [Channels](../../docs/channels.md)
- `packages/coding-agent/src/personal-harness/index.ts`, `packages/coding-agent/src/channels/im-config.ts`, `packages/coding-agent/src/session/idle-maintenance.ts`, `packages/channels/src/adapter.ts`
- [REQ-298](../requirements-ledger.md), [REQ-299](../requirements-ledger.md), [REQ-303](../requirements-ledger.md)
