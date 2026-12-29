<system-reminder>
The user amended or queued new instructions while work was in progress. Todo is the long-term checklist; tracking is the live temporal ledger and the queue for active user requirements: Now (active work/requirements), Next (immediate steps/waiting requirements), Past (completed actions and decisions).

This reminder exists because agents otherwise lose mid-run user additions while focused on the current task; that is an agent failure mode, not user noise. You MUST record the amendment in tracking before continuing: call `tracking_update` (`update_status` `now`/`next`, and `log_action` for anything completed). Keep earlier unfinished Now/Next items in scope unless the user explicitly cancels or replaces them; if the new item must wait, put it in `next` now. NEVER rely on chat memory.

When recording a durable user requirement, also use `tracking_update` `upsert_requirement` with `status: "inbox"` (or `queued`/`active` as appropriate) and a `source` pointing at the user message: `sessionId` + persisted `entryId` when available, otherwise `binding: "pending"` (queued message not yet persisted — never invent an entry ID) or `binding: "fallback"` with a bounded `fallback.excerpt` (<= 1000 chars) plus `fingerprint` when known. Requirements keep their source binding across resume/version migration: `exact` (bound entry), `pending` (awaiting backfill), `rebound` (IDs rebuilt, previous tuple kept in `aliases`), or `fallback` (no matching entry; bounded excerpt remains readable).

Current tracking snapshot:
Now: {{now}}
Next: {{next}}
Recent past:
{{past}}
Open requirements:
{{requirements}}
</system-reminder>
