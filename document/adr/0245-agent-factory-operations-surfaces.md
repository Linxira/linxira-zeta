# 0245. Agent Factory: authorized read-only ops projection, personal/work roots, and read-only federation

- **Status:** Accepted
- **Date:** 2026-12-31
- **Deciders:** Zeta owner — accepted all recorded defaults D1–D10 on 2026-12-31; drafted by an implementation agent from the same-date design discussion.
- **Release target:** 1.5.x for the shipped personal slice and profile roots; 1.6.0 for the collective floor, federation, and Personal Mesh
- **Links:** [0112](0112-peer-main-sessions-no-pm-leader.md), [0139](0139-standalone-first-serve-optional.md), [0201](0201-remote-endpoint-device-auth.md), [0225](0225-lan-trusted-hosts-shared-model-gateway-and-terminal-remote-records.md), [0232](0232-personal-agent-modes-senses-autonomy-and-operational-db.md), [0241](0241-personal-agent-ambient-streams-and-main-agent-definition.md), [0246](0246-enterprise-hub-go-postgres.md), [0247](0247-enterprise-key-ownership-and-usage-rollup.md), [super-agent-rooms design](../super-agent-rooms.md), [serve web](../../docs/zeta-serve-web.md), [settings](../../docs/settings.md), [default workspace](../../docs/default-workspace.md), [agent modes](../../docs/agent-modes.md)

## Context

The owner wants an operations surface — an "Agent Factory" — where a person can see
their own agents and work, and where an authorized human lead can see the work
floor of the people they are responsible for. The 2026-12-31 design discussion
artifact (`temp/agent-factory-operations-board.html`, not committed) was a
decision aid, not proof of implementation; this ADR records the architecture it
converged on and the defaults the owner accepted on 2026-12-31. The personal
read-only slice is already shipped in 1.5; the collective floor, federation, and
Personal Mesh are 1.6 work.

### What already exists

- **Personal Factory slice (1.5).** `/factory` is a registered pages target
  (`packages/coding-agent/src/server/page-targets.ts:59`) and renders a
  read-only projection from one Host query, `board.get`
  (`packages/coding-agent/src/server/pages-host/contract/operations.ts:205`):
  the Team graph with room bodies removed, the board with card briefs removed,
  profile identity, and the real open session dialogs. It has no Factory store,
  scheduler, or action surface, and nested agents are rolled up at the
  first-level worker boundary
  (`terminal/frontend/zeta-pages/FactoryPage.tsx`,
  `FactoryGraphView.tsx`, `factoryGraph.ts`).
- **Agent tree projection.** `team.graph.get` is a registered pages-host
  operation (`packages/coding-agent/src/server/pages-host/contract/operations.ts:192`)
  that emits nodes/edges/clusters/gaps for live mains, Vibe/Team workers and
  durable rooms. It is consumed by `/home`, `/team`, and the personal `/factory`.
- **Agent identity fields.** `AgentRef` carries `id`, `kind`, `parentId`,
  `generation`, `status` and `activity`
  (`packages/coding-agent/src/registry/agent-registry.ts:92-116`). Status is one
  of `running|idle|parked|aborted`; it is not a work-item stage.
- **Room event fields.** A room event carries host-assigned, immutable,
  room-unique `seq`, plus `kind`, `body`, `replyTo`, actor and `sentAt`
  (`packages/coding-agent/src/rooms/types.ts:62-71`); order is authoritative by
  `seq` only ([super-agent-rooms](../super-agent-rooms.md) §4).
- **Work items.** `.zeta/board/<id>.md` is the existing human/agent board card
  store (`packages/coding-agent/src/tools/board-store.ts:1-35`). Its columns are
  a hardcoded `todo|doing|done` union (`board-store.ts:31-35`); there is no
  schema id, stage metadata, or organization-defined lane set.
- **Serve authentication.** `zetacode serve` authenticates a machine token or a
  paired device (`zdt_`). A paired device's scopes default to `["read","write"]`
  (`packages/coding-agent/src/server/auth/device-registry.ts:453`); the pages
  host checks each operation against those scopes, while local and machine
  callers are treated as read+write
  (`packages/coding-agent/src/server/pages-host/server.ts:389-393`). A `write`
  credential can reach `POST /api/terminal/ensure`
  (`packages/coding-agent/src/server/web-gateway/binding-guard.ts:112`), which
  starts a PTY as the serve OS user
  (`packages/coding-agent/src/server/web-gateway/terminal.ts`).
- **The local serve has no member/role entity.** Serve subjects are devices,
  machine tokens, and loopback local callers. There is no "Alice", no
  department, no company-lead role, no local seat record, and no per-agent ACL
  (the 1.6 Hub has principals/seats, but the local serve does not bind to them
  yet). Optional device bindings narrow a device to a session/workspace; they
  are not an organization permission (`server/auth/binding.ts`; pages-host
  `selection.ts`).
- **Config root and profiles.** The personal config root is `~/.zeta`
  (`packages/utils/src/dirs.ts`, `CONFIG_DIR_NAME`). The `work` profile is
  already a sibling root, `~/.zeta-work`, not `~/.zeta/profiles/work`; other
  named profiles stay under `~/.zeta/profiles/<name>`
  (`packages/utils/src/dirs.ts:131-156`). `--profile work`, `ZETA_PROFILE=work`,
  and the spaced launch aliases (`zeta work`, `zetacode work`) select the work
  root today ([settings](../../docs/settings.md)); the hyphenated short
  commands are accepted (D10) but not shipped. `ZETA_CONFIG_DIR` relocates the
  whole base root (relative to the user's home). `~/.zeta/workspace` is the
  Personal Harness default workspace
  ([default workspace](../../docs/default-workspace.md)).
- **Enterprise Hub foundation (1.6 line).** `enterprise/hub/` is a standalone Go
  module for the planned 1.6.0 `zeta-hub` gateway: PostgreSQL schema, key/quota/
  usage foundations, and body-free board-progress, worker-status, and report
  snapshot records for the leadership view. It is AGPL-3.0-only with an optional
  commercial license, and it is not used by `zetacode serve`, the CLI, Terminal,
  npm packages, any local profile, the Bun workspace, or the 1.5.x release scope
  (`enterprise/README.md`, `enterprise/hub/README.md`). It contains no local
  floor UI and no federation client.
- **Licensing.** Root `package.json` and
  `packages/coding-agent/package.json` declare MIT; `terminal/package.json`
  declares Apache-2.0. The `main/` tree is gone. The AGPL-3.0-only subtrees are
  `enterprise/hub/` (the 1.6 Go/PostgreSQL Hub, with an optional commercial
  license, [ADR-0246](0246-enterprise-hub-go-postgres.md)) and the retired
  `retired/zetawork/` workbench; the 1.5 product line itself stays
  MIT/Apache-2.0. The root `LICENSE` still describes the pre-Hub boundary; the
  Hub subtree's own `LICENSE` and `enterprise/README.md` govern
  `enterprise/hub/`.

### What is missing

- A human principal (seat) and visibility scope (member / department lead /
  company lead / observer) on the host, enforced server-side. The seat + pairing
  source is accepted (D2); no external IdP/SSO is required.
- A board-only grant distinct from the default device `read+write` and from any
  PTY/terminal capability.
- A cross-host aggregation contract. `AgentRegistry` and the `/api/agents` view
  are process-level; the mesh directory is per-machine files. A leader cannot
  see several members' runtimes through any existing interface.
- A work-item fact source that is not either a UI drag or an agent's
  self-report, and a broader attention producer: today `/factory` shows only the
  real open session dialogs, not ask/approval/handoff/blocked events.
- Event/delta sync, staleness, and a per-workspace board schema.
- The collective floor and drill-down routes. The personal `/factory` exists;
  `/factory/floor` and the cross-host projection do not.

The first-level address boundary is no longer missing: `agent://`, IRC, and
history resolution already refuse a grandchild id for a first-level coordinator
(`packages/coding-agent/src/registry/addressability.ts`,
`test/registry/first-level-boundary.test.ts`). The Factory reuses that boundary
and adds no address of its own.

### Owner direction accepted 2026-12-31

Separate personal and work **roots on the same computer** — `~/.zeta` for
personal and `~/.zeta-work` for work — with no shared session ids, board,
memory, artifacts, stats, or credentials by default. The roots and the spaced
launch aliases are shipped in 1.5; the work root is the only
organization-federation candidate. One owner's personal profiles may aggregate
across that owner's own devices only in a private, summary-only Personal Mesh;
personal content never enters an organization, department, company, or leader
view. Boards are per-workspace and schema-declared, not a fixed 4/5/6-lane
model.

The owner accepted all recorded defaults (D1–D10) on 2026-12-31: no AGPL in
1.5, seat + pairing, metadata default with summaries by grant, existing board
cards as the work-item fact source, two-level organization, direct pull without
a relay, summary-only Personal Mesh, per-workspace BoardSchema without
migration, and a conventional external web UI for the 1.6 Hub. The collective
floor and the Personal Mesh implementation are deferred to 1.6.

## Decision

The Agent Factory is a **read-only, server-authorized projection over existing
runtimes**, plus an explicit cross-host read-only federation. It is not a new
runtime, scheduler, store, or control plane, and it never becomes an agent
management hierarchy.

1. **Projection, not a plane.** The shipped personal `/factory` and the 1.6
   collective surfaces render from existing sources and write nothing
   themselves. Every mutation (board card, room message, task, ask,
   approval, handoff) routes to the existing surface that already owns it. One
   authoritative source per entity: person from the identity layer, agent from
   `AgentRegistry`/`team.graph.get`, work item from `.zeta/board` plus
   task/handoff events, event from the room log and subagent progress, artifact
   by reference. Any aggregator copy is a cache with a TTL, never a second fact
   store. There is no new database table for agents, sessions, transcripts, or
   boards.

2. **Two content domains; two profile roots.** Personal is `~/.zeta`; work is
   the sibling root `~/.zeta-work`. The split is a profile/identity boundary,
   not a new `ModeId` and not a second runtime: the same binary and agent loop
   run in either root.
   - The active root is chosen only by an explicit selector (`zetacode work`,
     `--profile work`, `ZETA_PROFILE=work`; the hyphenated `zetacode-work`
     entry point is accepted but not shipped, and an equivalent explicit
     config-root selection counts). It is never inferred from cwd,
     repository, organization membership, or a recent session.
   - The work root has its own sessions, agent ids, board, memory, artifacts,
     stats, settings, and credential store. No session id, task id, or board
     card is shared between roots; an id from one root is not addressable in the
     other.
   - Shared provider access, when granted, uses the existing auth-gateway
     per-client token path ([ADR-0225](0225-lan-trusted-hosts-shared-model-gateway-and-terminal-remote-records.md));
     it never copies `agent.db`, provider keys, or a broker snapshot between
     roots. Device pairing and 2FA are per root: a device paired to the work
     serve is not thereby paired to the personal host.
   - `domain: personal|work` is a projection tag on a seat/workspace/agent. Only
     explicitly marked work seats are federation-eligible. There is no
     automatic migration from personal to work; moving content requires an
     explicit, operator-visible export/import with provenance, never a
     background copy or a shared symlink.
   - Work does not publish on its own. After an explicit deployment setup
     (member registration, endpoint pin, and grant), entering Work
     automatically starts work-only sync; unconfigured Work stays off. The
     endpoint is pinned, the sync state is visible, and personal never
     auto-publishes.

3. **Profile launch and surface identity (Terminal/TUI/TSP).** A Terminal tab or
   block is bound to exactly one profile at launch; work tabs carry a Work
   badge, accent, and title and start with the work root. There is no
   mid-session profile switch and no cross-profile resume: resuming a work
   session from a personal root (or the reverse) is refused rather than
   remapped.
   - Spaced aliases and `--profile` are shipped today: `zeta work`,
     `zetacode work`, `zeta personal`, `zetacode personal`, and the canonical
     `zeta --profile work` / `zetacode --profile work`. The accepted primary
     short form is hyphenated (`zeta-work`, `zetacode-work`, `zeta-personal`,
     `zetacode-personal`) but is not shipped yet. Every short form is a thin
     mapping to the same profile root and runtime — no new binary, no second
     runtime, and no separate launcher.
   - For the spaced aliases, `work` and `personal` are reserved only as the
     first token. `--` is the escape hatch for a literal prompt beginning with
     one of those words (`zetacode -- "work"`), so the alias never swallows
     ordinary input.
   - Startup commands are visibly distinct. Terminal buttons use the short form
     and display the exact command (`Zeta Work`, `Zeta Code Work`); docs and
     `--help` show all three forms. Thin convenience wrappers beyond these
     aliases require explicit owner approval.
   - The TUI prompt, status line, and banner, and the TSP header, composer, and
     tab, carry the profile name; color alone is not sufficient identity. The
     Terminal quick-launch surface offers both profiles as separate entries and
     never opens the personal root from a work entry or the reverse.

4. **Human visibility scopes are RBAC/ABAC, not agent rank.** The host
   authorizes four human scopes: `member` (self), `department lead`
   (department/org-unit scope), `company lead` (company scope), and
   `observer`/`auditor` (explicit object scope, read-only). These are human
   permissions over a projection; they grant no spawn, kill, steer, or tool
   authority over another person's agents and create no PM/Leader/Secretary
   agent role ([ADR-0112](0112-peer-main-sessions-no-pm-leader.md)).
   Authorization is evaluated and applied server-side before serialization; UI
   hiding is not a permission. The higher the scope, the more aggregated and the
   less verbatim the default view: leader reads default to metadata only,
   bounded summaries require an explicit per-agent summary grant, and transcript
   body requires a separate grant, step-up, and audit (D3).

5. **One read model, three routes.**
   - `/factory` — the personal surface over the active root; shipped in 1.5 as
     a read-only, body-free projection over `board.get`.
   - `/factory/floor` — the collective surface, deferred to 1.6; visible only
     after authorization, and it lists registered work seats, not "everyone on
     the LAN".
   - `/factory/floor/p/:seatId` — deferred to 1.6: drill-down from a member to
     main agent to long-lived and ephemeral subagents that the graph actually
     exposes, then work items and events. An external agent stays opaque below
     its first-level session.
   One read-only query (`board.get`, already used by `/factory`) assembles the
   personal projection and reports `gaps[]` instead of inventing state; the 1.6
   floor reuses that read model per authorized seat. The Hub-side aggregation
   contract is [ADR-0246](0246-enterprise-hub-go-postgres.md) decision 9; this
   ADR owns the local read-only topology and the member/aggregator keys. The
   projection carries only existing fields plus derived display fields:
   `AgentRegistry` `parentId`/`kind`/`generation`/`status`/`activity`, team-graph
   nodes/edges, room event `actor`/`seq`/`replyTo`/`sentAt`/`body`, subagent
   progress, and task/ask/handoff/approval records. No new communication field
   is introduced. Structural edges (parent/spawn) are separate from
   message/delegation edges; only the former define the tree. Room `body` is
   included only when the caller's `contentLevel` and grant allow it; the
   shipped personal DTO is body-free, and the 1.6 federated DTO is body-free by
   default because `team.graph.get` emits `body`
   (`packages/coding-agent/src/vibe/team-hub-data.ts:154`) and must not cross a
   host boundary unmodified.
   Motion is one-shot per real event (circuit/particle flash, live dot), never a
   loop; hover shows kind/from/to/seq/time/summary; reduced-motion and
   stale/offline states are first-class, and an unreachable or unauthorized seat
   is shown as unregistered/offline, never guessed.

   Nested structure is display-only. The projection may render a worker's
   children when the registry/graph actually exposes them, but it never turns
   that rendering into an address, an action, or a transcript path. A main or
   team lead talks only to its first-level worker; that worker talks to its own
   children. Every third-party agent (Claude, Codex, OpenCode, Pi, OMP,
   DeepSeek Harness, and the rest) is a first-level worker: its own subagents
   are internal to it, Zeta never communicates with them, and its ACP child
   sessions are opaque. An external ACP session exposes plan, tool_call,
   tool_call_update, available_commands_update, mode/config, and session info;
   it has no standard todo or child-session enumeration. Project those events
   as first-level activity on the worker node, carry `externalAgent` and
   `externalSessionId` on that node, and never infer or synthesize vendor
   children. This ADR changes none of the existing `task`/ACP first-level
   contract and adds no scheduler.

   Flat IRC/history addressing is already restricted to direct first-level
   workers: a grandchild id is refused rather than resolved
   (`packages/coding-agent/src/registry/addressability.ts`). The Factory obeys
   that existing boundary and does not create a parallel address or transcript
   path.

6. **BoardSchema replaces the universal three-column assumption.** A board
   declares `schemaId`, `version`, and an ordered `stages[]` of stable stage ids
   with display names and arbitrary counts. The existing `todo|doing|done` set
   stays as the legacy schema for existing cards; it is not the universal model,
   and the UI must not assume three lanes. The schema is owned per workspace and
   lives with the existing board store (workspace `.zeta/board` metadata); there
   is no second board store, no new work-item database, and no migration of
   existing cards (D9). A workspace opts into a declared schema; an unknown
   stage or schema version degrades to a read-only view with an
   `unsupported_schema` gap rather than guessing a column. Federation carries
   the schema id, version, and `stageId` (never the display label). A card's
   stage changes only through the existing board surface or a recorded event,
   never a UI-only drag.

7. **Federation is per-member serves plus a leader aggregator (1.6).** The
   collective topology is one `zetacode serve` per member (each owning that
   member's work root) and a leader aggregator that pulls each member's
   read-only projection.
   A single shared multi-person serve is rejected as a collective topology: its
   device credential is machine-level and reaches a PTY
   (`server/auth/device-registry.ts:453`, `web-gateway/binding-guard.ts:112`),
   so "one serve, many people" is a shared shell, not isolation. It is allowed
   only if per-person isolation (separate OS user/container/port) and a
   board-only grant are added and proven.
   - The data owner issues two **read-only machine principals**: a snapshot key
     held by the aggregator and accepted by the member serve, allowed only
     `federation.snapshot.get`; and a requests key held by the member host and
     accepted by the aggregator, allowed only `federation.requests.get`.
   - Neither key can call `/api/v1/command`, `/api/terminal/*`,
     `/api/remote/devices`, a generic query/execute route, MCP/ACP, or any write
     surface. Neither carries a human role, a device-pairing capability, or a
     member `write` grant. Method allowlists are enforced at the server, not by
     client behavior. There are no cross-domain writes: the aggregator never
     writes a member root, and a member never writes the aggregator's board.
   - Leader requests are proposals, not commands: the member host pulls them,
     decides locally, and may create a local card carrying `origin: leader` and
     the `requestId`. The member can accept or decline; the leader can read the
     outcome but cannot overwrite it, write into the member's board, or grant
     itself tools.
   - Direct member-to-aggregator pull is the only accepted topology (D7). No
     relay/rendezvous server is part of 1.6. A future relay requires a new owner
     decision and a threat review; it must then be end-to-end encrypted, hold
     ciphertext only, expire envelopes by TTL, expose no plaintext content or
     metadata beyond routing, and never become an identity or authorization
     authority. Zeta does not operate a public relay.
   - Revocation and key rotation disconnect the live stream immediately; a
     revoked key does not keep reading cached deltas.

8. **Delta sync (1.6) is keyed, sequenced, bounded, and honest about staleness.**
   - Events are keyed by stable `seatId` plus `sessionId`/`agentId` (opaque
     ids), never by display name, cwd, or array position. Room events keep their
     existing host `seq`; projection entries get a per-seat monotonic cursor
     derived from the source event.
   - The member publishes snapshots and deltas carrying `seq`, a `bootId`
     (process/lifetime id), `emittedAt`, `staleAfterMs`, the board schema
     id/version, and per-entry references. The aggregator applies only
     `seq > lastSeq` for the same `bootId`; a gap, duplicate, out-of-order
     batch, or `bootId` change forces a full resync rather than a silent merge.
     `sentAt`/`emittedAt` are display values; `seq` is the only order.
   - Offline buffers are bounded by count and age. On overflow or TTL expiry the
     member publishes a fresh full snapshot with a new `bootId` and sequence;
     the aggregator marks the seat stale after `staleAfterMs` and never renders
     a stale seat as live.
   - Cadence and backpressure are explicit: a bounded poll/push interval per
     seat (the existing team graph polls at 2 s; the aggregator may not poll
     faster than the member's advertised minimum), per-seat coalescing, a cap on
     entries per batch, exponential backoff on error, and a per-member
     concurrency cap. State changes may drop redundant activity summaries under
     pressure; state and seq are never dropped silently.
   - The message set is fixed and small: a per-scope full snapshot after a
     completed round, entity deltas, heartbeat, and ACK/error. Payloads are
     bounded by entry count and bytes, coalesced per seat, and never one giant
     JSON document per tick; compression is optional. A Rust component may
     implement optional transport/relay/codec only — never a runtime,
     scheduler, or store.
   - Every cache entry has a TTL, and the aggregator may evict it. A missing
     seat, an unauthorized seat, and an unregistered member are distinct gaps.

9. **Tiny-model summaries are display aids, not facts.** The leader default is
   metadata only; bounded summaries require an explicit per-agent grant (D3).
   When granted, a small model may extract a fixed, bounded set of key fields
   (for example a short label, tone, attention kind, and a stage hint) to drive
   animation and attention. It runs through the existing auxiliary-model policy,
   not a new provider/runtime; its input is the already-authorized, body-free
   projection and never a raw transcript. A privacy filter runs before the
   model (drop personal content, identifiers, paths, secrets) and after it
   (allowlist, length, and schema validation). The deterministic fallback —
   rule-based mapping from status, stage, and event kind — is always available
   and is used on timeout, low confidence, invalid output, or a disabled model.
   Summaries are labeled derived, are never the source of a stage/state, and
   expire with their source entry. Personal-domain summaries stay inside the
   personal root; the Personal Mesh carries summary-only data by default (D8).

10. **Privacy, sharing, attention, and audit are part of the projection.**
    - Personal content never enters an organization/department/company/leader
      federation and is never synced to an organization-controlled aggregator.
      The owner-only Personal Mesh is the sole personal sync; work seats are the
      only organization-federation-eligible input; a personal seat is excluded
      even when registered, and the snapshot builder drops it before
      serialization.
    - A per-agent share grant is the minimum sharing unit; sharing a whole seat
      by default is not allowed. An observer/auditor grant is explicit, object
      scoped, and read-only.
    - The "needs you" queue is produced from existing ask/approval/handoff and
      blocked-card events. With no producer the queue is empty; it is never
      filled with invented items.
    - Every cross-person read, drill-down, grant, revoke, transcript access, and
      federation pull records actor, time, object, scope, reason, and result.
      The current serve auth path has no cross-person read audit, so this audit
      is a prerequisite, not an enhancement.
    - Personal multi-device aggregation is a separate, owner-only **Personal
      Mesh**, deferred to 1.6: the same owner's personal profiles across that
      owner's devices, with a per-device grant. It is summary-only by default
      (D8): bounded summaries and references, never raw content or transcripts
      by default. It is never visible to an organization, department, company,
      or leader scope.

### Non-goals (binding limits)

- **No cross-boundary agent action.** Zeta's main or team lead communicates only
  with a first-level worker; that worker owns its own children. There is no
  main↔grandchild messaging, spawn, steer, approval, or direct child transcript,
  and the Factory does not add one. External agents are opaque below their
  first-level session.
- **No second board/work-item store.** BoardSchema extends the existing card
  store; it does not create a new database or a second board surface.
- **No agent rank.** Human scopes are RBAC over a projection; they never become
  an agent PM/Leader hierarchy or a source of tool authority.
- **No shared multi-person serve** without proven per-person isolation.
- **No personal content in an organization/leader view**, including via a
  relay, cache, summary, or audit export.
- **No relay with plaintext content access** or identity authority.
- **No new scheduler, runtime, or control plane.**

### Recorded owner decisions (accepted 2026-12-31)

**Owner decision (2026-12-31):** the defaults below are accepted. They are
binding for the 1.5-compatible increments and the 1.6 collective work, and
changing one requires a new owner decision.

- **D1 — No AGPL in 1.5; the 1.6 enterprise Hub is AGPL-3.0-only.** The 1.5
  product line stays MIT/Apache-2.0 and does not ship, bundle, or import the
  Hub. The AGPL-3.0-only component is confined to `enterprise/hub/` (standalone
  Go module, PostgreSQL) for the 1.6.0 line, with an optional commercial license
  ([ADR-0246](0246-enterprise-hub-go-postgres.md)); `retired/zetawork/` remains
  the other AGPL subtree, and the `main/` tree is gone. No separate repository
  now; commercial packaging is deferred. Extracting or sharing core code into
  the Hub requires a file-level license review, and MIT or Terminal code must
  not be copied into it without notices.
- **D2 — Member identity source: seat plus explicit pairing now.** A member is
  a local seat record on the host plus an explicitly paired device; there is no
  external IdP/SSO and no directory-driven membership in this scope. The seat
  record is implemented with the 1.6 floor; it is an identity record over the
  existing serve auth path, not a second profile root or database, and pairing
  stays per root. SSO can replace or wrap the seat later.
- **D3 — Leader default content level: metadata, summaries by grant.** Leader
  reads default to metadata (state, stage, timestamps, opaque ids, counts).
  Bounded summaries require an explicit per-agent summary grant; transcript body
  requires a separate grant plus step-up and audit in every case.
- **D4 — Work-item fact source: existing `.zeta/board` cards plus task/handoff
  events.** No host work-item store and no second database.
- **D5 — Organization hierarchy: two levels.** Department + company plus an
  object-scoped observer/auditor; no arbitrary org tree.
- **D6 — Deployment packaging: current repository; external Hub UI.** The
  Factory ships in this repository and the Terminal pages, and enterprise
  packaging is deferred. The 1.6 Hub is a separate optional component
  (Go/PostgreSQL) whose admin UI is a conventional external web UI hosted by the
  Hub under a configurable base path, using browser session + CSRF. It is not
  MyGo, a Terminal native shell, or a `zeta-pages` route, and it adds no agent
  surface.
- **D7 — Direct pull, no relay.** Member serves are pulled directly by the
  aggregator; no relay/rendezvous server is accepted. A relay requires a new
  owner decision and a threat review.
- **D8 — Personal Mesh: owner-only, summary-only.** The Personal Mesh aggregates
  the same owner's personal profiles across that owner's devices with a
  per-device grant and carries bounded summaries plus references by default,
  never raw content or transcripts. It is never visible to an organization,
  department, company, or leader scope. Implementation is deferred to 1.6.
- **D9 — BoardSchema ownership and migration: per workspace, no migration.**
  The schema is declared inside each workspace's existing `.zeta/board` store.
  Existing three-column cards keep working unchanged and are not migrated; a
  workspace opts into a schema, and unknown ids/versions degrade to read-only
  with an `unsupported_schema` gap. No second board store.
- **D10 — Profile surface: hyphenated short commands primary, spaced aliases,
  `--profile` canonical.** Spaced aliases and `--profile` are shipped; the
  hyphenated entry points are accepted but not shipped. Badge wording and any
  wrapper beyond these aliases are implementation details, not decision
  blockers.

**Deferred to 1.6:** the seat/member record, the collective floor
(`/factory/floor` and drill-down), federation, delta sync, and the Personal Mesh
implementation. 1.5 keeps the personal read-only Factory and the two profile
roots; BoardSchema remains an opt-in, 1.5-compatible increment.

## Consequences

**Easier**

- The personal `/factory` already answers "what are my agents and work doing?"
  without a new store; the collective floor extends the same read model.
- One authorized place to see a work floor, with a path from person to agent to
  work item to evidence, without copying transcripts into a second database.
- Personal and work data have separate roots, so a compromised or shared work
  serve does not expose the personal profile by construction, and an
  organization never receives personal content.
- Reuse of `team.graph.get`, the room log, the board store, pages auth, and
  subagent events kept the personal slice small and avoided a new runtime.
- Organization-defined board stages stop the UI from pretending every workflow
  is `todo/doing/done`.

**Harder**

- The human seat/member record and board-only grant are prerequisites for the
  collective surface. The identity source is decided (D2), but the seat record
  does not exist yet, and a board-only grant is a new authorization path
  separate from the default `read+write` device pairing.
- Federation adds key issuance, rotation, revocation, method allowlists, delta
  sync, and an aggregator cache that must be provably non-authoritative.
- Two roots double local disk use and create a real "which profile am I in?"
  risk; the Terminal/TUI/TSP identity work is not cosmetic.
- Tiny-model summaries add a derived-data and privacy surface; the
  deterministic fallback and filter must ship with them, not after.
- BoardSchema is opt-in per workspace with no migration by default, so existing
  cards keep their three-column meaning and richer stages need an explicit
  adoption step.

**Forecloses**

- No second scheduler, store, control plane, or transcript replica.
- No agent PM/Leader rank, and no leader tool authority over another person's
  agents.
- No shared multi-person serve without per-person isolation.
- No personal content in any organization/leader view.
- No relay with plaintext content access or identity authority.
- No main↔grandchild action or direct child transcript, and no attempt to
  enumerate an external agent's internal subagents.

**Implementation evidence required (per slice)**

- The owner decisions are settled (D1–D10); the remaining work is the
  implementation evidence below. D2, D3, D4, and D7 are prerequisites for the
  collective floor, and D1 is a prerequisite for any AGPL component work.
- A member seat and board-only grant that the serve enforces server-side.
- A federation test that proves a snapshot key cannot reach command, terminal,
  device, query, or write routes, and that a revoked key disconnects.
- A body-free snapshot test, a personal-seat exclusion test, and a stale/gap
  resync test.
- A first-level-worker test proving an external agent's internal subagents are
  not addressable and no cross-boundary action or direct child transcript is
  exposed. The existing `test/registry/first-level-boundary.test.ts` remains the
  covering check for the address boundary.
- A first-level activity test that projects ACP plan, `tool_call`,
  `tool_call_update`, `available_commands_update`, mode/config, and session
  info on the worker node, and never infers a vendor child session.
- A Factory projection test that renders nested descendants as aggregates only,
  with no address, action, or transcript path.
- A sync message test for snapshot-after-round, entity delta, heartbeat,
  ACK/error, and bounded payloads.
- Parser coverage for `zetacode-work`, `zetacode work`,
  `zetacode work "fix"`, `zetacode -- "work"`, `zetacode --profile work`, and
  cross-profile resume rejection.
- A BoardSchema test with a non-three-stage board and an unknown-version
  fallback.

## Alternatives

- **One shared serve for the whole organization (Option A).** Rejected as a
  multi-person topology: the device credential is machine-level, pairing mints
  `read+write`, and `write` reaches a PTY as the serve OS user. It can return
  only with per-person isolation and a board-only grant.
- **Put the Factory on the existing `/board` page.** Rejected: `/board` is a
  human-authored work-item board with a hardcoded three-column model, not an
  agent tree or event projection. Merging would make one surface pretend to be
  two products and would leave the leader view without an authorization
  boundary.
- **Build a new ops database / read-model service.** Rejected: it duplicates
  agent, room, and board facts, creates a second store to keep consistent, and
  violates the single-source rule.
- **Replicate transcripts to the aggregator.** Rejected: it copies personal and
  work content into a second place, enlarges the blast radius, and makes
  deletion and retention incoherent.
- **Make the leader an agent role.** Rejected by [ADR-0112](0112-peer-main-sessions-no-pm-leader.md):
  rank drift and authority transfer. Human scopes are RBAC.
- **Relay-first federation with a Zeta-operated rendezvous.** Rejected: it adds
  an operator, a central trust point, and a content/metadata exposure path.
  Direct pull is the only accepted topology (D7).
- **One root with a `domain` tag only.** Rejected: personal and work would share
  session ids, board, memory, artifacts, stats, and credentials, so one bug or
  one shared serve crosses the boundary the product is supposed to guarantee.
- **Do nothing beyond the shipped personal `/factory`.** Deferred, not rejected
  as a product option: the personal slice exists, but it does not satisfy the
  leader/collective goal, so the floor and federation stay on the 1.6 line.

## Links

- [ADR-0112: peer main sessions, no PM/Leader hierarchy](0112-peer-main-sessions-no-pm-leader.md)
- [ADR-0139: standalone first, serve optional](0139-standalone-first-serve-optional.md)
- [ADR-0201: remote endpoints, device pairing, 2FA policy](0201-remote-endpoint-device-auth.md)
- [ADR-0225: LAN trusted hosts and shared model gateway](0225-lan-trusted-hosts-shared-model-gateway-and-terminal-remote-records.md)
- [ADR-0232: personal-agent operational DB](0232-personal-agent-modes-senses-autonomy-and-operational-db.md)
- [ADR-0241: personal-agent ambient streams and main-agent definition](0241-personal-agent-ambient-streams-and-main-agent-definition.md)
- [ADR-0246: enterprise hub Go data plane and PostgreSQL](0246-enterprise-hub-go-postgres.md), [enterprise Hub](../../enterprise/hub/README.md)
- [ADR-0247: enterprise key ownership and usage rollup](0247-enterprise-key-ownership-and-usage-rollup.md)
- [Super Agent Rooms design](../super-agent-rooms.md)
- [Serve web](../../docs/zeta-serve-web.md), [settings](../../docs/settings.md), [default workspace](../../docs/default-workspace.md), [agent modes](../../docs/agent-modes.md)
- [Personal Factory page](../../terminal/frontend/zeta-pages/FactoryPage.tsx), [graph projection](../../terminal/frontend/zeta-pages/factoryGraph.ts)
- [Agent registry](../../packages/coding-agent/src/registry/agent-registry.ts), [first-level boundary](../../packages/coding-agent/src/registry/addressability.ts), [team graph data](../../packages/coding-agent/src/vibe/team-hub-data.ts)
- [Board store](../../packages/coding-agent/src/tools/board-store.ts), [pages operations contract](../../packages/coding-agent/src/server/pages-host/contract/operations.ts), [board read model](../../packages/coding-agent/src/server/pages-host/contract/read-models.ts)
- [Device registry](../../packages/coding-agent/src/server/auth/device-registry.ts), [terminal gateway](../../packages/coding-agent/src/server/web-gateway/terminal.ts)
- [Config/root helpers](../../packages/utils/src/dirs.ts)
