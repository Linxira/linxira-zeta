Delegate a bounded task to one exact live main agent peer and receive its correlated result.

- `target` must name one exact main peer: an agent id (e.g. `Main`, a session id), or a workspace-qualified main address (`<workspaceId>/<agentId>` or `<workspaceAlias>/<agentId>`). Self, subagents, advisors, ambiguous selectors and offline/parked mains are rejected with an explicit error; nothing is queued for an offline target.
- `task` is self-contained: the target sees it as a delegated assignment turn, not your conversation. Include the context and the exact deliverable.
- `mode: "sync"` (default) waits for the correlated result and returns it in the tool result. `mode: "async"` returns an assignment id and an async job id immediately; the result arrives through the normal background-job completion path and is visible/cancellable like any other job.
- Only the target turn answering this `assignmentId` reports back. Ordinary conversation in the target never auto-reports to you, and `agent://` is an artifact/status surface, not a chat channel.
- The result envelope carries `assignmentId`, `status` (`completed | failed | timeout | cancelled`), an inline summary/final text, optional structured fields, and an artifact reference (target session/agent/history) for the full output.
- `outputSchema` asks the target to end its final response with one fenced ```json block matching the schema; parsed fields return as `structured`.
- `timeoutMs` bounds the wait (default 5 minutes). Cancellation follows the call's abort signal.
- One in-flight assignment per target is allowed; a second concurrent assignment to the same target is refused.
- Delegation chains are bounded and loop-checked: a target already in the chain (or beyond the depth limit) is refused, so A → B → A cannot loop.
- No authority, permission or approval is transferred by an assignment; the target works under its own tools, approval policy and mode rules. Use the `task` tool for traditional subagents; their lifecycle and `agent://` artifacts are unchanged.
