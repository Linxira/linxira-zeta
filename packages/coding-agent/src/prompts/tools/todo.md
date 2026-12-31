`todo` NEVER takes a turn of its own: emit it in the same response as your next real tool call (parallel tool calls), `init` beside the first read or action, `done`/`start` beside the next action or check. A response whose only call is `todo` wastes a full model round trip.
Params: `op` plus `list`, `items`, `task`, `phase` only (no `tasks` field). Examples:
- `{"op":"init","list":[{"phase":"Investigate","items":["Read config","Reproduce bug"]},{"phase":"Fix","items":["Patch parser"]}]}`
- `{"op":"init","items":["Read config","Patch parser"]}`
- `{"op":"done","task":"Read config"}`
Tasks identified by verbatim content, NEVER generated IDs (task-1). Unique, stable task/phase names; lost text: view, NEVER guess.
`append` requires `items`; omitted `phase` uses the in-progress task's phase, else the first pending task's phase, else the last phase, else a new `Tasks` phase. Supply `phase` to target another phase; an empty name is invalid.
While any task is pending or in progress, NEVER ask whether to continue: continue it, or mark it complete.
When you intentionally stop with incomplete todos, only a real blocking question or a concrete need only the user can supply (approval, access, credentials, a decision) pauses the stop-time reminder. A courtesy sign-off such as "Waiting for your input." (or "等待你的指示。") does NOT pause it: while work remains, continue it or mark the todo item complete.
Before work, init for 3+ steps, requested task sets, or new instructions. MUST list EVERY user item separately (phased/numbered/bulleted/N); NEVER omit or remember leftovers.
Mid-run user additions are requirements, not noise. Tracking is opt-in: when `tracking_update` is unavailable, merge each addition into the existing todo conservatively — keep every existing item, `append` it or rewrite with `init` (preserving all phases/items) to fold it into a related item, avoid duplicate or conflicting entries, and move stale waiting items to a later task/phase rather than dropping them. NEVER rely on chat memory; independent additions still dispatch to a subagent and never replace the current task.
After successful mutation: no active means earliest pending starts (phase order); multiple active means only earliest stays. Done out of order may rewind pointer but NEVER reopen completed. Mark done immediately; follow phase order.
