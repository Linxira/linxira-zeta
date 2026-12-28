# delegate_main

> Bounded task assignment from a main coordinator to one exact live main peer, with a correlated result envelope and an existing-transport lifecycle (ADR-0226).

## Source

- Entry: `packages/coding-agent/src/tools/delegate-main.ts`
- Model-facing prompt: `packages/coding-agent/src/prompts/tools/delegate-main.md`
- Runtime: `packages/coding-agent/src/main-delegation/runtime.ts`
- Types/metadata contract: `packages/coding-agent/src/main-delegation/types.ts`
- Target wiring: `packages/coding-agent/src/sdk.ts` (main sessions only), `packages/coding-agent/src/session/agent-session.ts` (`addIrcWakeTurnObserver`, `setIrcMessageInterceptor`)
- Transport: `packages/coding-agent/src/irc/bus.ts` (`IrcWaitFilter.metadataEquals`), `packages/coding-agent/src/mesh/mesh-node.ts` (`noQueue` for workspace-qualified remote mains)

## Inputs

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `target` | `string` | Yes | Exact live main peer: agent id, live session id, or workspace-qualified main address (`<workspaceId>/<agentId>` or `<workspaceAlias>/<agentId>`). |
| `task` | `string` | Yes | Self-contained bounded task; delivered as the target's assignment turn. |
| `mode` | `"sync" \| "async"` | No | `sync` (default) waits for the correlated result; `async` returns assignment/job ids immediately and completes through `AsyncJobManager`. |
| `timeoutMs` | `number` | No | Maximum wait for the correlated result; default 300000 ms, clamped to 1 h. |
| `outputSchema` | `object` | No | Optional JSON schema; the target is asked to end with one fenced ```json block matching it. |
| `label` | `string` | No | Short async job row label. |

## Outputs

- Sync: `content[0].text` is the formatted result envelope; `details` is `DelegateMainToolDetails` with `mode: "sync"`, `assignmentId`, `target`, and `envelope`.
- Async: `content[0].text` names the target, assignment id and job id; `details` carries `mode: "async"`, `assignmentId`, `jobId`, `target`.
- Result envelope (`MainDelegationResultEnvelope`):
  - `assignmentId`, `kind` (`task`), `status` (`completed | failed | timeout | cancelled`);
  - `summary` — the correlated target turn's final assistant text;
  - `structured?` — parsed fields from the last fenced JSON block;
  - `artifact` — target agent/session/session file/address and a `history://` reference for the full output;
  - `error?` — failure/timeout/cancel reason.
- Non-`completed` sync results set `isError: true`.

## Target resolution and errors

- Only a registered main root may call `delegate_main`; subagents/advisors are refused.
- Target matching covers exact agent id, exact live session id, and workspace-qualified main address (local registry plus the machine-local mesh roster when a `MeshNode` is running).
- Explicit errors: self-delegation, subagent target, advisor transcript, ambiguous selector, unknown target, busy target (`running`/streaming), offline target (`parked`/`aborted`/`gone`/no live session), and second in-flight assignment to the same target.
- No durable offline queue: remote sends use `MeshNode.send(..., noQueue: true)`; a non-live target fails instead of entering a mailbox.

## Correlation and transport

1. The coordinator creates an `assignmentId`, reserves the target, and registers a bus waiter filtered by `metadataEquals: { key: "zeta.mainDelegation.resultId", value: assignmentId }`.
2. The assignment is an ordinary IRC message (local main) or mesh envelope (workspace-qualified remote main) with metadata `zeta.mainDelegation` (`recordType: "assignment"`, chain/depth, task/output schema).
3. The target's pre-delivery interceptor checks loop/depth/busy/plan-mode admission; the target's wake-turn observer correlates only the wake turn whose records include this assignment id, captures the final assistant text at `turn_end`, and sends a result message carrying the envelope and `zeta.mainDelegation.resultId`.
4. The coordinator's waiter consumes the result before it can enter the coordinator transcript; ordinary target turns never report back. `agent://` remains an artifact/status surface and is not used as a chat channel.

## Async mode

- `AsyncJobManager.register("task", label, run, { ownerId, toolCallId })` runs one job that awaits the same correlated assignment promise.
- Completion is delivered through the existing async-result notification path; job cancellation aborts the assignment (status `cancelled`) and frees the target.
- A session without an async job manager fails async mode explicitly.

## Loop prevention and limits

- The delegation chain is carried in metadata as workspace-qualified main keys (participants before the target) plus a depth counter.
- A target already in the chain, or a delegation exceeding depth 4, is rejected on both coordinator and target sides.
- One in-flight task assignment per target; a second is refused with the existing assignment id.
- No authority, permission, approval grant or mode is transferred by an assignment; the target runs under its own tool policy and mode rules.

## Unchanged surfaces

- Traditional `task`/Vibe subagents keep their parent-child lifecycle, `yield` results and `agent://` artifacts.
- `workspace_run` remains the router-local synchronous workspace delegation path.
- The ordinary `mode` tool still refuses `goal`/`vibe`/Team self-entry.
