# RPC Response Schema

Back to [rpc](./rpc.md).

## Response Schema

All command results use `RpcResponse`:

- Success: `{ id?, type: "response", command: <command>, success: true, data?: ... }`
- Failure: `{ id?, type: "response", command: string, success: false, error: string, code?: string }`

Data payloads are command-specific and defined in `rpc-types.ts`.

### `prompt` payload

`prompt` is acknowledged once the message is admitted — an idle turn has started for it, it has been pushed onto the steer/follow-up/aside queue while the agent is busy, or it has been routed to a registered extension command (before that command's handler runs) — not after a model turn finishes. Admission runs any image normalization first (and, for a text-only model with vision description enabled, the vision-description call), so those complete before the acknowledgement. The vision-description call is capped at 20 seconds, which keeps the acknowledgement inside the bundled clients' 30-second request timeout; past the cap the image is still saved and the model is told its description is unavailable. The same applies to a `/skill:` invocation sent through `prompt`. A prompt that settles without ever being admitted (dropped by an `abort`, or failing first) is acknowledged once it settles. Gating the acknowledgement does not change completion: the prompt still completes exactly once, through `data.agentInvoked: false` or its `prompt_result` (below).

`prompt` starts after previously received ordinary commands, such as `new_session` or `set_model`, have completed. Its admission then runs in the background: the RPC server keeps handling later commands — `abort`, `steer`, `follow_up`, `get_state`, and so on — without waiting for slow image normalization or vision description. An `abort` that lands while a prompt's images are still being prepared cancels the vision-description call and drops the prompt, whether it would have started an idle turn or been queued with `streamingBehavior`.

```json
{
	"id": "req_1",
	"type": "response",
	"command": "prompt",
	"success": true,
	"data": { "agentInvoked": false }
}
```

`data.agentInvoked: false` is the completion signal for builtin slash commands that finish synchronously without starting an agent turn; no `prompt_result` follows. Every other accepted `prompt` (and every `abort_and_prompt`) is completed by one `prompt_result` frame carrying the command `id`, once its local outcome or agent yield is known. Background work need not have settled:

```json
{ "type": "prompt_result", "id": "req_1", "agentInvoked": true, "status": "completed", "sessionSettled": true }
```

- `agentInvoked: false`: the prompt finished locally (an extension or custom command that started no turn) or failed before reaching the agent.
- `agentInvoked: true`: the prompt was dispatched or queued for agent work; normal completion reports when the agent **yielded** — see [Yield vs settled](#yield-vs-settled). An abort that wins before dispatch can still report `true` with `status: "aborted"`. A prompt dispatched as a fresh turn reports the first run that started after it was accepted, so a late `agent_end` from an earlier run never completes it. A prompt queued into a live run (`streamingBehavior`) reports at the first yield after its message left the queue. An `agent_end` with `yielded: false` (the agent is retrying, compacting, or answering a stop-time reminder) never completes a prompt.
- `status`: `"completed"`, `"aborted"` (interrupted by `abort`, `abort_and_prompt`, or a session transition, or dropped by an abort before dispatch), or `"error"`.
- `error` (only with `status: "error"`): `{ message, provider?, model?, httpStatus?, retryable, code? }`. `message` is the provider's error text with Zeta-local diagnostics (such as saved request-dump paths) removed. `retryable` marks a transient failure; Zeta's own automatic retries have already been exhausted. `code: "cost_cap"` means the session reached `session.maxCost` and Zeta did not send the next request; the server keeps running, and later prompts end the same way until the cap is raised. A prompt that fails before reaching the agent also gets the legacy error response with the same `id` before its `prompt_result`.
- `sessionSettled`: whether the session is already done when the result is written — see [Yield vs settled](#yield-vs-settled). `false` means background work can still wake the agent; a `session_settled` frame follows once it has.

A failed provider turn is not a failed command: the prompt response is still `success: true`, and the turn ends with a normal terminal `agent_end` whose last assistant message has `stopReason: "error"`. Use `prompt_result.status` rather than parsing that message.

Local-only slash commands may emit `command_output` frames before completing. They do not emit `agent_end`.

### Yield vs settled

For agent-invoking work, a prompt's `prompt_result` reports the **agent yield**: it finished its turn (`agent_end` with `yielded: true`), or the prompt was aborted before dispatch or by a session transition. Local-only results and pre-dispatch errors do not require an `agent_end`. The **session is done** only when nothing can wake it again — no run is live or admitted, no steer/follow-up is queued, and no background job (auto-backgrounded `bash`, async `task`, `eval`) or pending delivery will inject its result and start a follow-up turn.

- `session_settled` is written once per stretch of agent activity, when the session becomes done. If background work was pending at the yield, Zeta waits it out; any follow-up runs it triggers stream normally (`agent_start` … `agent_end`) before `session_settled`. It always follows the `prompt_result` frames of the final yield, and is not emitted for prompts that never reached the agent.
- `prompt_result.sessionSettled` answers the same question at the yield, so a host can tear down immediately when it is `true`.
- `get_state` reports `isSettled` (same predicate) and `hasPendingAsyncWork`, for hosts that attach mid-stream.

Wait on `prompt_result` to present a turn's answer; wait on `session_settled` (or `isSettled`) before treating the conversation as finished, e.g. before pausing or recycling a sandbox.

### `open_session` payload

`open_session` binds the process to a host-keyed conversation directory — the runtime equivalent of `--session-dir <dir> --continue`, so a pre-spawned process can adopt a thread after startup. It continues the newest non-empty session in `sessionDir` (or, like `--continue` in a terminal with no record of its last session, the copy of that session's conversation with the newest turn when it went on in another file), or starts a fresh session there when none exists. Reopening the session that is already active (including a still-empty fresh session in the same directory) is a no-op that does not interrupt a running turn; otherwise the current run is aborted as with `switch_session`, and open prompts complete with `status: "aborted"`.

```json
{ "cancelled": false, "resumed": true, "sessionId": "01a0...", "sessionFile": "/srv/threads/t1/2026-...jsonl" }
```

`resumed` is `false` when a fresh session was started. The command fails when the process runs without persistence (`--no-session`).

A successful `open_session` also marks still-open RPC prompt tickets aborted, even for an already-open directory; in that no-op case the underlying turn continues streaming. `cancelled: true` leaves the active session and prompt tickets unchanged.

A resumed session restores its saved model, as `--continue` does. When none of its saved models can be restored (for example, after a model id rename or with no credentials for the provider), `open_session` and `switch_session` keep the current model, or the first credentialed catalog model, record that choice on the target session, and report `Could not restore model <provider/id>. Using <provider/id>` instead of failing.

To bind with a specific model instead, pass `provider` and `modelId` together, as in `set_model`. Like `--model` at startup, they replace the saved model and skip its check. An unknown pair fails with `Model not found: <provider>/<modelId>` before any session change. A resumed session records the model when it differs from the saved one, and an already-open or fresh session selects it as `set_model` does. `switch_session` accepts the same pair.

```json
{
	"id": "open-1",
	"type": "open_session",
	"sessionDir": "/srv/threads/t1",
	"provider": "anthropic",
	"modelId": "claude-sonnet-4-5"
}
```

### `remove_queued_message` payload

Remove the first matching user-authored message from the selected pending queue:

```json
{"id":"req_2","type":"remove_queued_message","message":"Use the existing parser","queue":"steering"}
{"id":"req_2","type":"response","command":"remove_queued_message","success":true,"data":{"removed":true}}
```

`message` first matches the original submitted text retained before slash/custom-command rewriting, prompt-template expansion, or `^model` mention substitution; if that finds nothing, it matches the exact queue-chip text. Removal never reruns a command or template to find a match. Queued RPC skill commands retain their original `/skill:<name>` invocation as the chip text. Removal also drops that message's attachments and contiguous preceding hidden user companions (keyword notices, image descriptions, and video source paths), preserving other messages and the other queue.

Companions and their prompt are enqueued and dequeued as a complete group, including in `one-at-a-time` mode. Once that group leaves the pending queue for delivery, a removal request cannot report success after only part of its context has been emitted.

Agent-authored entries never match, including internal handoffs with `role: "user"` and `attribution: "agent"`. With duplicate text, each request removes only the first matching occurrence; repeating a successful request can remove another occurrence.

The check and removal are synchronous: `data.removed: false` means no matching user message is pending in that queue at dispatch time. Already-dequeued messages and inputs still being preprocessed cannot be cancelled by this command. Live-steered input may remain visible in queue snapshots until the transcript records it, even though it has already left the removable pending queue. It does not resend input, abort a turn, or change interruption behavior. Non-string `message` values and missing or invalid `queue` values produce an error response.

A removal request may hide the chip or restore its draft only after `removed: true`; normal delivery still removes chips through queue snapshots. Older runtimes reject this command; clients must not fall back to aborting or resending queued messages. The TypeScript client exposes `removeQueuedMessage(message, queue): Promise<{ removed, images?, imagesDropped? }>`.

When the removed message carried images, `data.images` lists them (the same `ImageContent` entries `abort_and_restore_queue` returns), so a client can restore the draft with its attachments; text-only messages and `removed: false` responses omit it. If the images would exceed the negotiated transport limit (see `abort_and_restore_queue`), the server omits them and sets `data.imagesDropped: true` instead of failing; the message is still removed. Older runtimes return neither field.

The official Python client exposes `remove_queued_message(message, queue) -> RemoveQueuedMessageResult`; inspect its `.removed` boolean rather than the result object's truthiness.

### `promote_queued_message` payload

Move the first matching user-authored follow-up to the end of the steering queue:

```json
{"id":"req_3","type":"promote_queued_message","message":"Use the existing parser"}
{"id":"req_3","type":"response","command":"promote_queued_message","success":true,"data":{"promoted":true}}
```

The command moves the existing queued message, including its attachments and contiguous preceding hidden user companions, without reprocessing or duplicating it. `message` matches exactly as for `remove_queued_message`, so agent-authored entries never match. With duplicate text, each request moves only the first matching follow-up; repeating a successful request can move another occurrence.

`data.promoted: false` means no matching user follow-up is pending at dispatch time (for example, it was already delivered). Non-string `message` values produce an error response. Existing steering, follow-up, and interrupt modes still apply; promotion does not abort the model stream or guarantee cancellation of running tools. While the agent is idle, a promoted message starts a turn right away, including after a user `abort` — promoting is an explicit request to steer now. The move is reported as one `queue_update` in which the message has already left `followUp` and joined `steering`.

Since `prompt` acknowledges only once the message is admitted (see above), a `promote_queued_message` sent immediately after a queued `prompt`'s acknowledgement reliably observes it. Older runtimes reject this command; clients must not fall back to `steer`, which would enqueue a duplicate. The TypeScript client exposes `promoteQueuedMessage(message): Promise<{ promoted: boolean }>`, and its `prompt(message, images?, streamingBehavior?)` accepts `"steer"` or `"followUp"` to queue a prompt sent while the agent is busy.

The official Python client exposes `promote_queued_message(message) -> PromoteQueuedMessageResult`; inspect its `.promoted` boolean rather than the result object's truthiness.

### `abort_and_restore_queue` payload

Take queued user input back and abort, atomically — the RPC equivalent of pressing Esc in the TUI:

```json
{"id":"req_4","type":"abort_and_restore_queue"}
{"id":"req_4","type":"response","command":"abort_and_restore_queue","success":true,"data":{"steering":[{"text":"Use the existing parser"}],"followUp":[{"text":"Then run the tests","images":[{"type":"image","mimeType":"image/png","data":"..."}]}]}}
```

Before aborting, the server withdraws every user-authored steering and follow-up message, including input the run already took from the queue but never recorded in the transcript: steering the aborted response claimed live, and steering or follow-ups dequeued for its next model call. Visible queued messages that an extension or agent sent (extension cards from `pi.sendMessage`, a parent agent's steer, agent-attributed prompts with their hidden companions, advisor cards) are not returned and not lost: once the run stops, the abort records them in the transcript without starting a turn, so the model sees them with the next prompt. Other hidden queued context is dropped: `display: false` custom messages (goal/plan/budget notices) and synthetic developer directives. The abort starts no turn from the old queue; if another source started a turn while it was finishing, the visible messages join that turn as follow-ups. A plain `abort` instead requeues stranded steers and drains them into a fresh turn; withdrawing them first with `remove_queued_message` races the agent loop.

`data.steering` and `data.followUp` list the withdrawn messages oldest first, as `{ text, images? }` with `text` being the queue-chip text, so a client can put them back in its editor. The command otherwise behaves like `abort`: it stops goal continuation, cancels input received before it that is not yet admitted (that input is dropped, not returned), and responds after the abort completes. Older runtimes reject this command. The TypeScript client exposes `abortAndRestoreQueue(): Promise<{ steering, followUp }>`.

The response always succeeds, even when the withdrawn input is too large for one response under the negotiated protocol (1 MiB per frame on v1, 64 MiB reassembled on v2). Instead of failing with a transport-limit error, which would lose the already-withdrawn input, the server first omits every entry's `images` and sets `data.imagesDropped: true`, keeping all texts. If the texts alone still do not fit, it returns only the oldest entries that fit (steering first, then follow-ups) and sets `data.truncated: true`; entries after the last one listed are gone. Neither flag is present when the full result fits.

### `abort_and_deliver_queue` and `resume` payloads

The TUI's empty Enter and its `.`/`c` continue shortcut:

```json
{"id":"req_5","type":"abort_and_deliver_queue"}
{"id":"req_5","type":"response","command":"abort_and_deliver_queue","success":true,"data":{"aborted":true}}
{"id":"req_6","type":"resume"}
{"id":"req_6","type":"response","command":"resume","success":true}
```

`abort_and_deliver_queue` interrupts a streaming run that has queued user input (or steering the in-flight response took live) and continues it with that input. With no run streaming or nothing queued it does nothing and answers `aborted: false`.

`resume` continues the agent. A running turn is interrupted first; when input is queued, that input continues the run instead of the continue directive. A prompt the model has not answered yet runs again as is. It answers once the continuation is under way, or fails with `Nothing to resume` when the session has no conversation to continue.

Both wait behind user input received before them, so a `prompt` sent just before is queued by the time they run and is the input they deliver. Unlike `abort`, they cancel no earlier input and leave goal continuation running; an `abort` received after them cancels them if they have not started. Older runtimes reject both. The TypeScript client exposes `abortAndDeliverQueue(): Promise<boolean>` and `resume(): Promise<void>`.

### `get_state` payload

`tokensPerSecond` is a number when output throughput is available and `null`
otherwise. `fastModeEnabled` reports the session's selected model-family tier
(`priority` or `ultrafast`), while `fastModeActive` reports the actual computed
active state. For Fireworks, `providers.fireworksTier: priority` is independent
of the `/fast` family setting, so `fastModeActive` may remain `true` for a model
that `/fast` cannot toggle. Fireworks `-fast` serving variants do not use priority.

For direct Anthropic, a provider rejection of `speed: "fast"` uses a sticky
fallback scoped by the resolved endpoint and exact model: `fastModeEnabled` may
remain `true` while `fastModeActive` is `false`. An explicit `set_fast_mode`
enable expresses retry intent and clears that fallback so the provider attempt
is re-armed.

`slowModeSupported` reports whether `/slow` applies to the active model: the
`flex` service tier on OpenAI- and Google-family models, or the low-priority
lane on direct Anthropic models. `slowModeEnabled` reports whether it is on for
the active model, so it is always `false` when `slowModeSupported` is `false`.
That does not mean a persisted setting was turned off. `slowModeScope` says
where the active model's setting lives: `global` for persisted config that
survives model switches and applies to every session and terminal (Claude low
priority, `providers.anthropic.slowMode`), or `session` for this session's
per-family flex tier. It is absent when unsupported. Re-read all three after a
model change; a `global` change made by another session emits no event.

`usageLimit` reports the active model's account past its usage limit, in a
provider-neutral shape. `stage` is `wrap_up` during a short allowance after the
limit or `low_priority` once the account is served on spare capacity.
`resetsAtSec` is an epoch timestamp for client-local formatting; low priority
may also report `allowanceLeftPercent`, while wrap-up reports whether
`extraUsage` follows. Claude subscriptions are the only producer today. The
field is absent outside both stages. No event carries it, so re-read
`get_state` while a run is active, after `agent_end`, and after slash commands.

```json
{
	"model": { "provider": "...", "id": "..." },
	"thinkingLevel": "off|minimal|low|medium|high|xhigh|max",
	"configuredThinkingLevel": "auto|off|minimal|low|medium|high|xhigh|max",
	"thinkingLevels": ["off", "auto", "low", "medium", "high"],
	"isStreaming": false,
	"isCompacting": false,
	"steeringMode": "all|one-at-a-time",
	"followUpMode": "all|one-at-a-time",
	"interruptMode": "immediate|wait",
	"sessionFile": "...",
	"sessionId": "...",
	"sessionName": "...",
	"fastModeEnabled": false,
	"tokensPerSecond": null,
	"fastModeActive": false,
	"slowModeSupported": true,
	"slowModeEnabled": true,
	"slowModeScope": "global",
	"usageLimit": {
		"stage": "low_priority",
		"resetsAtSec": 1770000000,
		"allowanceLeftPercent": 62
	},
	"autoCompactionEnabled": true,
	"messageCount": 0,
	"queuedMessageCount": 0,
	"hasPendingAsyncWork": false,
	"isSettled": true,
	"queuedMessages": { "steering": [], "followUp": [] },
	"todoPhases": [
		{
			"name": "Todos",
			"tasks": [
				{
					"content": "Map the tool surface",
					"status": "in_progress"
				}
			]
		}
	],
	"systemPrompt": ["..."],
	"dumpTools": [
		{
			"name": "read",
			"description": "Read files and URLs",
			"parameters": {}
		}
	],
	"contextUsage": {
		"tokens": 1100,
		"contextWindow": 200000,
		"percent": 0.55
	},
	"goal": null
}
```

Fields whose values are `undefined` are omitted from JSON, including an unset
model/thinking level, session name/file, or unavailable `contextUsage`.
`dumpTools` may also include each tool's `examples` alongside its schema.
It lists only the agent's **top-level tool definitions**, not the full mounted
inventory. With the default `tools.commands: true`, enabled discoverable tools,
including MCP tools, are mounted as bash tool commands instead. An MCP tool's
absence from `dumpTools` does **not** mean its server failed to connect. This
applies to both `--mode rpc` and `--mode rpc-ui`.

The agent invokes a mounted tool by running it as a command in a `bash` call:

- `<tool> --help` prints usage derived from the tool's JSON schema.
- `<tool> --flag value` runs it; required top-level scalars are also accepted positionally, and `-j '{"flag":"value"}'` passes raw JSON arguments.

These are **agent tool calls**, not additional RPC command types, so the outer
`tool_execution_start` / `tool_execution_end` events and result name `bash`. A
host tool mounted as a command is identified by the `host_tool_call` request it
triggers and by the dispatch record in `details.toolCommands` on the bash
result. Use the tool's actual name; MCP runtime names are sanitized and may
differ from the server's original tool name. For invocation verification,
inspect the current turn's frames and result, not just assistant text or an
earlier transcript entry.

MCP configuration follows the normal [MCP configuration rules](./mcp-config.md):
`disabledServers` and `enabledServers` are active-profile **user** lists, and the
denylist wins over the allowlist. Project config can disable a server with its
per-server `enabled: false`; a project `disabledServers` list is not a substitute
for the user denylist. After editing MCP config files externally, restart the
RPC process to apply and verify the new configuration.

`queuedMessages` holds the same displayable queue-chip text as the `queue_update`
event below. Use this text with `remove_queued_message`, subject to its pending-queue
boundary: live-steered input stays visible until recorded but is no longer removable.
Clients should render the queue from these snapshots instead of tracking chips
independently, and treat removal responses as confirmation rather than a second
source of truth. `queuedMessageCount` also includes advisor cards and pending
next-turn messages, so it is not necessarily the number of user-authored chips.

### `goal` payload

`goal` manages goal mode with the same lifecycle as the interactive `/goal` command.
Every op answers `{ goal: Goal | null, state: GoalModeState | null }`; `get_state`
carries the same state as `goal`. `goal_updated` events report every change,
including those made by the agent's `goal` tool.

- `get` only reads. It never starts a turn.
- `create` needs `goal.enabled`, a non-empty `objective`, and no active or paused
  goal. It is refused in plan mode, and `token_budget` must be a positive integer.
  It adds the `goal` tool to the active tools.
- `resume` resumes a paused goal (refused in plan mode). `pause` and `drop` restore
  the active tools from before the goal started.
- Failures are ordinary `success: false` responses.

Goals do not continue on their own over RPC unless `goal.continuationModes`
contains `"rpc"`; this covers both `--mode rpc` and `--mode rpc-ui`. When enabled,
`create`/`resume` and each terminal `agent_end` decide whether to start another goal
turn, sent as a hidden `goal-continuation` message.

- The turn starts once the yielding run has fully unwound. At that moment the goal
  must still be active, the session idle with nothing queued, plan mode off, and
  the session not being disposed.
- While the turn is decided but not yet started, `get_state.isSettled`,
  `prompt_result.sessionSettled` and `session_settled` treat the session as busy.
  `session_settled` follows if the continuation is abandoned.
- `abort` stops continuation before the abort takes effect and pauses the
  interrupted goal, so a later prompt does not restart it; only `goal resume` does
  (or `drop` and a new `create`).
- Continuation also stops after a goal turn with no new tool activity. The next
  turn that is not itself a goal continuation (a host prompt, steer or follow-up,
  for example) re-arms it.
- A session change leaves the previous goal and its tool behind and restores a goal
  journaled in the target session. This covers `new_session`, `switch_session`,
  `branch`, `fork` and `open_session`, and the same changes made by extension commands. As
  in the TUI, an active goal stays active across such a change and continues; a goal
  restored when the process starts is paused until `goal resume`. A change is
  detected by the transcript id, so a host-pinned `--provider-session-id` does not
  hide it. A goal turn that is waiting or becomes due while a change is in progress
  is held. If the change is cancelled, or leaves the session unchanged (tree
  navigation, reopening the open session), the goal continues. While such a turn is
  held, the session is not reported as settled.

The same driver runs for web/desktop gateway sessions under
`"goal.continuationModes": ["web"]` — the default for those hosts, alongside the
TUI's `"interactive"`. Plan approval arms goal mode on every host that executes a
plan (see [`docs/plan-approval.md`](./plan-approval.md)), so a web or desktop
session continues an approved plan without the operator prompting again.

When the agent completes the goal, the goal tool is removed again and
`get_state.goal` becomes `null`.

### `set_slow_mode` payload

`set_slow_mode` turns `/slow` on or off for the active model, exactly like the
slash command: on OpenAI/Google models it sets or clears this session's `flex`
tier for that family; on direct Anthropic models it writes the persisted global
`providers.anthropic.slowMode` setting (`auto`/`off`), entering an offered
low-priority window on enable and stopping an active one on disable.

```json
{ "id": "req_slow_on", "type": "set_slow_mode", "enabled": true }
```

On success, `data.enabled` reports whether `/slow` is now on for the active
model:

```json
{
	"id": "req_slow_on",
	"type": "response",
	"command": "set_slow_mode",
	"success": true,
	"data": { "enabled": true }
}
```

Enabling on a model without a slow mode fails with
`"Slow mode is unavailable for the current model."`. Disabling on such a model
succeeds with `{ "enabled": false }` and changes nothing, so it never clears
another provider's persisted setting. A non-boolean `enabled` is rejected with
`"set_slow_mode requires boolean enabled"`. A change made mid-run applies from
the next request (stopping an active Claude low-priority window takes effect
immediately); no event announces it, so re-read `get_state`.

### `set_fast_mode` payload

`set_fast_mode` changes whether fast mode is enabled for the session. The
request is:

```json
{ "id": "req_fast_on", "type": "set_fast_mode", "enabled": true }
```

On success, `data` always contains both `enabled` and `active`. These are the
actual computed values: `enabled` reports the session setting, and `active`
reports the resulting active state, including any provider-level Fireworks
priority setting:

For direct Anthropic, an explicit enable also re-arms a provider attempt after
the sticky rejection fallback, even when fast mode was already enabled.

```json
{
	"id": "req_fast_on",
	"type": "response",
	"command": "set_fast_mode",
	"success": true,
	"data": { "enabled": true, "active": true }
}
```

Enabling fast mode on a model without a service-tier family, or an OpenAI-family
model that does not offer the priority tier, fails with the error below:

```json
{
	"id": "req_fast_on",
	"type": "response",
	"command": "set_fast_mode",
	"success": false,
	"error": "Fast mode is unavailable for the current model."
}
```

Disabling fast mode is idempotent, including on an unsupported model. It
succeeds as an off/no-op result, but disabling `/fast` does not override
provider-level settings, so a successful disable does not guarantee
`active: false`. For example, with an unsupported
`fireworks/deepseek-v4-flash` model and `providers.fireworksTier: priority`,
the response reports the session setting as disabled while the provider
priority keeps the computed active state true:

```json
{
	"id": "req_fast_off",
	"type": "response",
	"command": "set_fast_mode",
	"success": true,
	"data": { "enabled": false, "active": true }
}
```

The corresponding `get_state` result reports the same computed state:

```json
{
	"fastModeEnabled": false,
	"fastModeActive": true
}
```

### `set_ask_dialog` payload

`set_ask_dialog` opts the host in to the `ask` extension UI request for extension `ui.askDialog` calls (see [Extension UI Sub-Protocol](#extension-ui-sub-protocol)). It is off by default; until enabled, those calls use `select` and `editor`. This setting does not affect the `ask` tool, which always sends a whole `form`. Builds without the command answer with a failed `response`, so hosts should keep handling extension dialogs through `select` and `editor` when enabling fails.

```json
{ "id": "req_ask", "type": "set_ask_dialog", "enabled": true }
```

```json
{
	"id": "req_ask",
	"type": "response",
	"command": "set_ask_dialog",
	"success": true,
	"data": { "enabled": true }
}
```

### `set_todos` payload

Replaces the todo state for the current session and returns `{ todoPhases }`. The list is recorded on the current session branch and restored when that branch is reloaded, compacted, or resumed, like an interactive `/todo` edit.
Phases use `{ name, tasks }`; tasks retain `{ content, status }`. There
are no phase or task IDs. Status is `"pending"`, `"in_progress"`, `"completed"`,
or `"abandoned"`. Snapshot cloning drops extra fields, including
task `details` and `notes`.

```json
{
	"id": "req_2",
	"type": "set_todos",
	"phases": [
		{
			"name": "Evaluation",
			"tasks": [
				{
					"content": "Map the read tool surface",
					"status": "in_progress"
				},
				{
					"content": "Exercise edit operations",
					"status": "pending"
				}
			]
		}
	]
}
```

This is useful for hosts that want to pre-seed a plan before the first prompt.

### `set_host_tools` payload

Replaces the current set of host-owned tools that the RPC server may call back
into over stdio:

```json
{
	"id": "req_3",
	"type": "set_host_tools",
	"tools": [
		{
			"name": "echo_host",
			"label": "Echo Host",
			"description": "Echo a value from the embedding host",
			"parameters": {
				"type": "object",
				"properties": {
					"message": { "type": "string" }
				},
				"required": ["message"],
				"additionalProperties": false
			}
		}
	]
}
```

The response payload is:

```json
{
	"toolNames": ["echo_host"]
}
```

These tools are registered before the next model call. New non-hidden tools
are enabled automatically; new hidden tools are registered without being enabled.
Re-sending `set_host_tools` replaces the previous host-owned set, preserving the
enabled state of surviving host tools. Names must be unique and cannot conflict
with an existing non-host tool.

Definitions also accept `hidden?: boolean`,
`loadMode?: "essential" | "discoverable"`, and `readsSkillUris?: boolean`.
Set `readsSkillUris: true` when the tool can read `skill://` instruction content;
prompt builders use this capability to decide whether to include skill guidance.
An explicit load mode wins. When omitted, known essential built-in names remain
`"essential"`; other host tools default to `"discoverable"`. `toolNames` in the
response lists the registered names.

### `set_host_uri_schemes` payload

Replaces the current set of host-owned URL schemes the RPC server should
dispatch reads/writes through:

```json
{
	"id": "req_4",
	"type": "set_host_uri_schemes",
	"schemes": [
		{
			"scheme": "db",
			"description": "Virtual db row files",
			"writable": true,
			"immutable": false
		}
	]
}
```

The response payload is:

```json
{
	"schemes": ["db"]
}
```

Scheme names are trimmed and lowercased and must match `[a-z][a-z0-9+.-]*`.
`writable` and `immutable` default to `false`. Re-sending `set_host_uri_schemes`
replaces the entire previous set — schemes missing from the new list are
unregistered; an empty list clears all host schemes.

Every built-in scheme (`local://`, `skill://`, `security://`,
`mcp://`, …) is reserved: RPC hosts cannot register or shadow one, and the
request fails with `Host URI scheme is reserved by Zeta: <scheme>://`.
