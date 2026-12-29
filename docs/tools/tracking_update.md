# tracking_update

> Maintain the project's temporal tracking ledger in `<project>/.zeta/tracking/`: Now (current focus and active user requirements), Next (immediate upcoming steps and waiting user requirements), and Past (completed actions, decisions). Long-term work stays in the `todo` tool. Tracking is both the progress ledger and the queue for temporary user requirements; a mid-run user addition is merged into Now/Next before continuing.

## Source
- Entry: `packages/coding-agent/src/tools/tracking.ts`
- Model-facing prompt: `packages/coding-agent/src/prompts/tools/tracking.md`
- Index template: `packages/coding-agent/src/prompts/tracking/index-template.md`

## Registration / Visibility
- Built-in tool; gated by the `tracking.enabled` setting (off by default — enable via `/settings` → tools → Project Tracking). Not always available: when the setting is off the agent has no `tracking_update` tool.
- Execution is synchronous and single-shot.
- The tracking directory is project-local and survives agent session resets.

## Readers (who consumes these documents)
1. **People** — returning to a project, the INDEX.md + status restore context fast.
2. **Agents** — new or compacted sessions re-read the documents to resume work.
3. **Collaborators** — cross-session/cross-agent views (Web UI tracking panel) show where the project stands.

Keep every section factual and independently readable. Tracking stores *project working state* (plan / progress / blockers / decisions) that travels with the project; it must not store cross-project learned facts — those belong to memory, and cross-references point there by topic.

## Inputs

| Field | Type | Required | Description |
|---|---|---:|---|
| `op` | `"update_status" \| "update_index" \| "log_action" \| "sync_plan" \| "sync_todo" \| "upsert_requirement"` | Yes | Tracking operation to perform. |
| `content` | `string` | No | Markdown content to write (required for `update_index`). |
| `phase` | `string` | No | Durable project phase label (for `update_status`). |
| `progress` | `string` | No | Durable progress summary (for `update_status`). |
| `now` | `string` | No | Present: current focus and active/queued user requirements (for `update_status`). |
| `next` | `string[]` | No | Future: immediate next steps and waiting user requirements, not the long-term todo checklist (for `update_status`). |
| `blockers` | `string[]` | No | Blocker items (for `update_status`). |
| `decisions` | `string[]` | No | Decision items appended to existing list (for `update_status`). |
| `action` | `string` | No | Action description (for `log_action`). |
| `detail` | `string` | No | Extended action detail (for `log_action`). |
| `plan_path` | `string` | No | Absolute path to a plan `.md` file to sync (for `sync_plan`). |
| `requirement_id` | `string` | No | Existing `treq_...` ID to update; omit to create (for `upsert_requirement`). |
| `text` | `string` | No | Requirement statement; required when creating (for `upsert_requirement`). |
| `status` | `"inbox" \| "queued" \| "active" \| "blocked" \| "deferred" \| "done" \| "dropped"` | No | Requirement lifecycle status; defaults to `inbox` on create (for `upsert_requirement`). |
| `priority` | `string` | No | Optional priority label, e.g. `P0`/`P1` (for `upsert_requirement`). |
| `reason` | `string` | No | Reason; required for `deferred`/`dropped`, recommended for `blocked` (for `upsert_requirement`). |
| `owner` | `string` | No | Optional owner (for `upsert_requirement`). |
| `refs` | `string[]` | No | Links to `REQ-NNN`, plans, commits, files or artifacts (for `upsert_requirement`). |
| `source` | `object` | No | User-message provenance (for `upsert_requirement`): `kind`, `sessionId`, `entryId`, `segmentId`, `conversationId`, `turnIndex`, `historyId`, `platformMessageId`, `timestamp`, `binding` (`exact\|pending\|rebound\|fallback`), `fingerprint`, `aliases[]`, `fallback { excerpt, originalLength, truncated }`. |
| `current_phase` | `string` | No | Ignored; `sync_todo` derives the stage from the session todo. |
| `phases` | `string[]` | No | Ignored; `sync_todo` derives the rows from the session todo. |

## Operations

### `update_status`
Merges fields into `status.json`. Only provided fields are written; `now` and
`next` are the temporal Now / Next window, while `phase` and `progress` remain
the durable project summary; `decisions` are appended (deduplicated) rather
than replaced. `lastUpdated` (the write instant) and `lastSessionId` are
refreshed on every status write. This is the status document's own stamp: the
freshness the Web UI reports (`GET /api/tracking` → `updatedAt`) is derived
from the tracking files' mtimes instead, so it does not advance while the
content is unchanged.

Mid-run user additions: when the user adds or amends a requirement while work
is in progress, merge it into `now`/`next` before continuing — put waiting
items in `next` and preserve unfinished earlier items. This is the agent's
responsibility because chat memory is not durable; tracking records both task
progress and active user requirements.

### `update_index`
Overwrites `INDEX.md` with the supplied markdown `content`. Use this to maintain a structured project overview. On first use of any tracking operation the index is seeded from the fixed template (`# Goal / # Architecture Key Points / # Key Decisions / # Current Phase / # Next Steps / # Open Questions`).

### `log_action`
Appends a timestamped JSON entry to the project action log (`actions.<day>.jsonl.log`; rolled at 5 MB per file, 3 files kept), recording what was done and why. Readers see the newest rows through a bounded tail read.

### `sync_plan`
Copies a plan `.md` file from the agent's session directory into `tracking/sessions/` so it persists across sessions. Logs a typed `plan.synced` action row.

### `upsert_requirement`
Creates or updates one structured requirement in `status.json` `requirements` and appends a typed action row (`requirement.added`, `requirement.updated`, or `requirement.closed`) under the tracking lock. Without `requirement_id` it creates a new stable `treq_...` record with default status `inbox`; with an existing `requirement_id` it updates that record (an unknown ID is an error). `text` must be non-empty when creating; `status` must be one of `inbox | queued | active | blocked | deferred | done | dropped`; `deferred` and `dropped` require `reason`. `closedAt` is set for `done`/`dropped` and cleared when reopened. `now`/`next` remain the human-readable temporal summary.

Capture-time source validation checks a supplied `source.entryId` against the live session's persisted user entries. A verified entry records `binding: "exact"`, computes `source.fingerprint` (`sha256:<hex>` of the exact user text), and stores a bounded `source.fallback` excerpt (<= 1,000 characters, verbatim prefix, `originalLength`, `truncated`). A missing or unverified session/entry ID is never stored as a dangling reference: it degrades to `binding: "fallback"` with the bounded excerpt. A still-queued mid-run message with no persisted entry ID records `binding: "pending"` (never an invented ID) and is backfilled when the entry appears. Resume/migration rebinds matching requirements by fingerprint + timestamp/turn, updates the primary IDs, keeps previous identity tuples in `source.aliases`, sets `binding: "rebound"`, and logs `requirement.rebound`; no match marks `binding: "fallback"` and never deletes the requirement.

### `sync_todo` (legacy compatibility)
Mirrors the **current session todo** into `status.json` as a compatibility
snapshot: `stage` = the in-progress phase (else the first pending phase),
`phases` = ordered `[{name, status}]` rows derived from the todo tasks. It
refuses when no todo list exists; call `todo init` first. When the stage
advances, a typed `phase.complete` entry is appended to the action log. There is no
phase payload — the todo list is the only source. It is NOT the tracking
timeline (`now`/`next`/`log_action`); keep long-term tasks in `todo`.

## Outputs
- `content[0].type = "text"`
- `details` is `{ op, path, message }`, plus `status` after `update_status`/`upsert_requirement`, `requirement` after `upsert_requirement`, `action` after `log_action`, `stage`/`phases` after `sync_todo`, `indexPath` after `update_index`, and `planName`/`planPath` after `sync_plan`.

## Side Effects
- Filesystem: creates and mutates files under `<project>/.zeta/tracking/` (`status.json` schemaVersion 2 with `requirements[]`, `INDEX.md`, the rotated `actions.<day>.jsonl.log` family with typed `schemaVersion: 2` rows alongside legacy rows, `sessions/`, plus `plans/` mirrored by every plan-approval path and `summaries/compaction-<ts>.md` written by every committed compaction — both while `tracking.enabled` is on). `status.json` is published by atomic replace; the rotated action-log files are pruned to the newest 3.
- Also updates the global tracking index (`~/.zeta/agent/tracking-index.json`) so the project is registered for cross-project discovery. The index is a JSON array of objects `{path, name, phase, progress, lastActiveSessionId, lastUpdated}` (v1 stored bare path strings; they are migrated on first write).
- Concurrency: `status.json` and the global index are read-modify-written under an advisory file lease (`<target>.lock`), taken for the whole read-modify-write — `<tracking>/.lock` for `status.json`, the index path for the global index — and the tool itself runs serialized against sibling calls in the same batch — two writers cannot drop each other's update. `upsert_requirement` writes `status.json` and its action event under the same tracking lease.
- Existing unversioned `status.json`/action rows are read as legacy v1 and normalized in memory; no destructive migration runs on read. Session resume/migration scans requirements and logs `requirement.rebound` when it rebinds an entry.

## Errors
- `content is required for update_index operation` — `update_index` called without `content`.
- `plan_path is required for sync_plan operation` — `sync_plan` called without `plan_path`.
- `Failed to read plan file: <reason>` — `sync_plan` could not read the file at `plan_path`.
- `Invalid requirement_id ...` / `Invalid requirement status ...` / `Requirement text must not be empty.` / `text is required to create a requirement.` / `Requirement status "..." requires a reason.` / `Requirement not found: <id>` — `upsert_requirement` validation errors.
