# 0231. Tracking v2: versioned records, requirement inbox, and user-message binding

- **Status:** Accepted
- **Date:** 2026-12-29
- **Deciders:** Zeta owner (2026-12-29 approval of tracking v2 schema and direction; deleted-session fallback and resume/version-update ID-rebuild requirements added the same day)
- **Links:** [roadmap](../roadmap.md), [tracking docs](../../docs/zeta-tracking.md), [tracking_update](../../docs/tools/tracking_update.md), [history protocol](../../packages/coding-agent/src/internal-urls/history-protocol.ts), [session protocol](../../packages/coding-agent/src/internal-urls/session-protocol.ts), [REQ-292](../requirements-ledger.md), [REQ-293](../requirements-ledger.md), [REQ-294](../requirements-ledger.md), [REQ-295](../requirements-ledger.md)

## Context

Tracking is opt-in and project-local under `<project>/.zeta/tracking/`. It
currently writes:

- `status.json`: `phase`, `progress`, `now`, `next`, `blockers`, `decisions`,
  legacy `stage`/`phases`, `lastUpdated`, `lastSessionId`;
- `actions.<day>.jsonl.log`: bounded, rotated rows shaped as
  `{ timestamp, action, detail? }`;
- `INDEX.md`: agent-written human overview;
- `sessions/`, `plans/`, and `summaries/` for plan mirrors and compaction
  summaries;
- `~/.zeta/agent/tracking-index.json`: cross-project discovery rows.

`tracking_update` exposes `update_status`, `update_index`, `log_action`,
`sync_plan`, and the legacy `sync_todo` mirror. A mid-run user amendment
triggers the hidden `tracking-continuity` reminder, and the Web/TUI tracking
surfaces read the same files. The tool and gateway currently maintain separate
`TrackingStatus`/`TrackingAction` interfaces, and neither file format has a
schema version.

This is not enough for the owner-directed role of tracking as a signature
capability: long-term project tracking plus user-message governance. Free-text
`now`/`next` has no stable requirement IDs, lifecycle states, reasons, or
provenance. `actions` has no machine-readable event type or actor. The
`history://` and `session://` internal URLs already render transcripts with
`?detail`, `?budget`, `?turns`, `?only=user`, and time windows, but there is no
way to fetch one persisted user message by its entry ID. Persisted session
messages already carry a stable `SessionMessageEntry.id`; tracking does not
bind to it.

The owner also wants the original user wording to remain available without
copying long user messages into tracking: when an AI needs the exact text
behind a tracking item, it should use the history/session tooling to resolve
the bound message ID and read that user message segment directly. Sessions can
be deleted, moved, or absent on another machine, so a missing conversation or
session ID must degrade to a fallback result rather than a hard error. Resume
and version migration can also rebuild identities: v1→v2 session migration
regenerates entry IDs (`generateId` in `session-migrations.ts`), and resume or
segment rotation can change segment/conversation IDs. A binding that stores
only the current session/entry IDs is therefore not durable across resumes.

## Decision

1. **Keep one tracking store, version the existing files.** Tracking remains
   opt-in under `<project>/.zeta/tracking/`; no new database, scheduler,
   background model, or second requirement register. `status.json` and newly
   written action rows carry `schemaVersion: 2`. Existing unversioned files are
   read as legacy v1 and normalized on read; no destructive migration is
   required. One shared TypeScript schema/normalizer is used by the tool,
   gateway, TUI, and slash-command readers.

2. **Add a structured requirement queue to `status.json`.** Existing fields
   stay for compatibility; `now` and `next` remain human-readable summaries,
   while `requirements` is the structured user-requirement queue:

   ```json
   {
     "schemaVersion": 2,
     "phase": "implementation",
     "progress": "tracking v2 schema",
     "now": "Designing the tracking v2 record schema",
     "next": ["Add requirement records", "Add entry-bound lookup"],
     "blockers": [],
     "decisions": [],
     "requirements": [
       {
         "id": "treq_7f3a9c21",
         "text": "用户补充：先把 tracking 记录格式规范化",
         "status": "inbox",
         "priority": "P1",
         "source": {
           "kind": "user",
           "sessionId": "session-...",
           "entryId": "entry-...",
           "segmentId": "segment-...",
           "turnIndex": 12,
           "historyId": "agent-...",
           "platformMessageId": "im-...",
           "timestamp": "2026-12-29T10:00:00.000Z",
           "binding": "exact",
           "fingerprint": "sha256:...",
           "aliases": [],
           "fallback": {
             "excerpt": "bounded verbatim user-text excerpt",
             "originalLength": 12345,
             "truncated": true
           }
         },
         "createdAt": "2026-12-29T10:00:00.000Z",
         "updatedAt": "2026-12-29T10:00:00.000Z",
         "closedAt": null,
         "reason": null,
         "owner": null,
         "refs": ["REQ-293"]
       }
     ],
     "stage": "implementation",
     "phases": [],
     "lastUpdated": "2026-12-29T10:00:00.000Z",
     "lastSessionId": "session-..."
   }
   ```

   `id` is a stable project-local `treq_...` ID, distinct from repository
   `REQ-NNN` IDs; `refs` links to `REQ-NNN`, plans, commits, files, or
   artifacts. `status` is one of `inbox`, `queued`, `active`, `blocked`,
   `deferred`, `done`, `dropped`; `deferred`/`dropped` require a `reason`.
   `source.entryId` is the canonical persisted user-message entry ID
   (`SessionMessageEntry.id`); `source.sessionId` identifies the conversation
   or segment, `source.platformMessageId` carries optional IM provenance, and
   `source.turnIndex`/`timestamp` are fallbacks when an entry ID is not yet
   available. `text` is a bounded requirement statement, not a copy of the
   whole conversation. User-source records carry a bounded
   `source.fallback.excerpt` (at most 1,000 characters, verbatim prefix),
   `originalLength`, and `truncated`, plus `binding` (`exact`, `pending`,
   `rebound`, or `fallback`), so a missing session or session ID never leaves
   the requirement unreadable. At capture time the writer checks whether the
   session/entry is available; a missing ID is stored as `binding: "fallback"`
   with the excerpt, not as a dangling reference. `source.fingerprint` is the
   SHA-256 of the exact persisted user-authored text (UTF-8), and
   `source.aliases` keeps previous `{ sessionId, conversationId, segmentId,
   entryId, historyId }` tuples after a resume or migration rebind.

3. **Make the action log a typed event stream.** New rows keep the existing
   `action`/`detail` fields for current readers and add machine-readable
   fields:

   ```json
   {
     "schemaVersion": 2,
     "id": "evt_...",
     "timestamp": "2026-12-29T10:05:00.000Z",
     "type": "requirement.updated",
     "actor": "agent",
     "sessionId": "session-...",
     "requirementId": "treq_7f3a9c21",
     "action": "requirement promoted to active",
     "detail": "merged into Now without dropping earlier work",
     "refs": ["REQ-293"]
   }
   ```

   Event types are `requirement.added`, `requirement.updated`,
   `requirement.rebound`, `requirement.closed`, `status.updated`,
   `action.logged`, `phase.complete`, `plan.synced`, and
   `compaction.recorded`. Legacy rows are mapped to a legacy action on read;
   the existing bounded rotation stays unchanged.

4. **Extend `tracking_update` with a requirement operation.** Add
   `upsert_requirement` with `requirement_id?`, `text?`, `status?`,
   `priority?`, `reason?`, `owner?`, `refs?`, and `source?`. Without an ID it
   creates a `treq_...` record (default `inbox`); with an ID it updates that
   record. It writes `status.json` and the corresponding action event under
   the existing tracking lock. Existing operations keep their contracts;
   `tracking-continuity` carries the pending source binding and instructs the
   agent to triage or merge the new item before continuing.

5. **Bind user messages by entry ID and resolve original text through history
   and session URLs.** A requirement records `source.sessionId` and
   `source.entryId` when the user message is persisted; for a still-queued
   mid-run message, the capture path records available session/turn metadata
   and backfills `entryId` when persistence assigns it. The AI can then read
   the exact original user wording with:

   - `session://<sessionId>?entry=<entryId>` — canonical lookup across the
     conversation's segments;
   - `history://<historyId>?entry=<entryId>` — the same resolver for
     registered or on-disk agent transcripts when `historyId` is known;
   - `session://?entry=<entryId>` — bounded global entry search across all
     sessions/segments when the session ID is missing, stale, or renamed;
   - `session://?fingerprint=<sha256>` (and the same optional fingerprint
     predicate on `history://`) — bounded content lookup when resume or
     migration rebuilt entry IDs.

   Resolution order is: exact session + entry, then any `source.aliases`,
   then history + entry, then global entry search, then global fingerprint
   search (preferring the same project/timestamp and returning all ambiguous
   candidates instead of guessing), then a clearly labeled approximate
   `turnIndex`/time lookup when an exact match is unavailable. `?entry=` or
   `?fingerprint=` selects the matching persisted user message and renders its
   full original user-authored text by default (no silent truncation;
   `?budget=` may explicitly compact it). Missing sessions, missing session
   IDs, deleted conversations, and missing entries MUST NOT throw a hard
   error: the lookup returns a structured unavailable notice naming the reason
   and the tracking fallback excerpt, and the agent may read
   `source.fallback.excerpt`/`text` from tracking. Only a malformed query
   syntax is an error. The lookup does not require rendering the whole
   transcript. Existing `?only=user`, `?turns=`, `?detail=`, `?budget=`, and
   time-window selectors remain unchanged for overview reads. Tracking never
   stores the full user message as a substitute for this pointer; the bounded
   fallback excerpt exists only for deletion and ID-rebuild resilience.

   **Resume rebind.** When a session is resumed, rotated, or migrated and its
   conversation/segment/entry IDs are rebuilt, a deterministic hook in the
   existing session resume/load path scans tracking requirements for matching
   old IDs or fingerprints, matches new user entries by exact `fingerprint`
   plus timestamp/turn index, updates the primary `source` IDs, appends the
   previous identity tuple to `source.aliases`, sets `binding: "rebound"`, and
   logs a `requirement.rebound` action. If no match exists, it keeps the
   aliases and marks `binding: "fallback"`; it never deletes the requirement.
   This is a bounded synchronous or startup hook on existing session lifecycle
   events, not a new scheduler or background model.

6. **Strengthen the capability in stages, all on the same files and tools.**

   - **P0 — schema and binding:** schema v2 types/normalizer, `requirements`,
     typed action rows, `upsert_requirement`, `?entry=` resolution in
     `session://`/`history://`, v1 compatibility, and focused tests.
   - **P1 — governance and continuity:** mid-run capture with message binding,
     triage/merge/close flows, `/tracking inbox`, `/tracking brief`,
     `/tracking doctor`, requirement board in the existing Web/TUI tracking
     surfaces, and evidence links from requirements to plans/actions/refs.
   - **P2 — useful delight:** deterministic timeline/heatmap and streak from
     real action rows, Project Pulse from real state, milestone stamps,
     time-capsule revisit for deferred items, weekly recap/card, and focus
     mode. No fake progress, no synthetic stats, and no new background loop.

7. **Keep the boundaries explicit.** `todo` remains the long-term execution
   checklist; `document/requirements-ledger.md` remains the repository-level
   requirement register; memory tools remain the store for learned facts.
   Tracking is project-local process state and the user-requirement queue;
   requirement `refs` connect to the other registers without copying them.
   Tracking stays opt-in, bounded, and secret-free.

### Follow-up points

- Confirm the exact persisted entry ID available for queued steering/follow-up
  messages, and the backfill point when a queued message becomes a session
  entry. This is a P0 spike; if unavailable, `turnIndex`/`timestamp` remains
  the fallback until the entry is persisted.
- Prefer one shared `?entry=` resolver for both `history://` and `session://`;
  confirm whether `history://` should delegate directly to the session lookup
  when the agent has an on-disk session.
- Decide retention/archival of resolved requirements in `status.json` (bounded
  active queue vs. full history in rotated action logs), including how long
  `source.fallback.excerpt` is retained after a session is deleted.
- Decide whether mid-run auto-capture defaults on when `tracking.enabled` is
  true, or remains an explicit `upsert_requirement` action.
- Confirm `priority` values/default and whether `blocked` requires a reason in
  addition to `deferred`/`dropped`.
- Bound the global `?entry=` and `?fingerprint=` search cost and decide
  whether they cache an entry-ID/fingerprint index or scan bounded session
  metadata.
- Place the resume rebind hook at the existing session load/resume/migration
  boundary and decide how many alias tuples to retain per requirement.
- Define how ambiguous fingerprint matches (identical user text sent twice) are
  presented; never silently choose one without timestamp/turn evidence.

These implementation points are tracked under P0; the schema, message-binding,
and deleted-session fallback contract are accepted.

## Consequences

- A returning session can distinguish active work, queued user requests,
  blocked/deferred items, and completed/dropped items without re-reading the
  whole conversation.
- User requests are auditable from source message ID to requirement status to
  action/decision evidence, while long original messages stay in session
  history instead of being duplicated into tracking. Deleted or moved
  conversations degrade to a bounded fallback excerpt instead of failing the
  read path; resume/version migrations rebind by fingerprint and keep aliases.
- Costs: schema/migration code, a new tool operation, new `?entry=`/
  `?fingerprint=` query semantics in two internal URL protocols, resume rebind
  hook, prompt/tool updates, and tests for queued-message backfill,
  missing-session fallback, ID-rebuild rebind, global search, and v1/v2
  compatibility.
- Resolved requirements can grow `status.json`; the action log remains bounded
  and a retention rule is an open point.

## Alternatives

- **Keep free-text `now`/`next` only** — rejected: no stable IDs, lifecycle,
  reasons, or provenance for user-message governance.
- **Store full user messages in tracking** — rejected: duplicates chat data,
  leaks long prompts into project files, and makes tracking a transcript
  store; the entry ID pointer plus `history://`/`session://` is bounded and
  authoritative.
- **Hard-error when a session or entry is missing** — rejected: conversations
  are deleted, moved, or absent on another machine; a bounded fallback excerpt
  and non-error unavailable result keep tracking readable and auditable.
- **Keep only the pointer with no fallback** — rejected: deleting the session
  would erase the original wording behind an active requirement; the bounded
  fallback is the minimum deletion-resilience record.
- **Assume session/entry IDs survive resume and version updates** — rejected:
  v1→v2 migration regenerates entry IDs and resume/rotation can change
  session/segment IDs; a content fingerprint plus aliases and resume rebind is
  required for durable provenance.
- **Add a separate SQLite database or `requirements.jsonl` store now** —
  rejected for this ADR: it adds a second persistence surface before the
  existing bounded files are exhausted; revisit only if requirement volume or
  query needs require it.
- **Use repository `REQ-NNN` IDs as tracking IDs** — rejected: repository
  requirements and project-local temporal items have different lifetimes;
  `refs` preserves the link without conflating them.
- **Rely on `?turns=` to find the original message** — rejected: turn numbers
  shift across compaction/segments; a persisted entry ID is exact.

## Links

- [ADR-0139](0139-standalone-first-serve-optional.md), [ADR-0002](0002-four-data-store-boundaries.md)
- [Tracking docs](../../docs/zeta-tracking.md), [tracking_update](../../docs/tools/tracking_update.md), [roadmap](../roadmap.md)
- [history protocol](../../packages/coding-agent/src/internal-urls/history-protocol.ts), [session protocol](../../packages/coding-agent/src/internal-urls/session-protocol.ts)
- [history URL prompt](../../packages/coding-agent/src/prompts/internal-urls/history.md), [session URL prompt](../../packages/coding-agent/src/prompts/internal-urls/session.md)
- [REQ-292](../requirements-ledger.md), [REQ-293](../requirements-ledger.md), [REQ-294](../requirements-ledger.md), [REQ-295](../requirements-ledger.md)
