# RPC Protocol Reference

RPC mode runs the coding agent as a newline-delimited JSON protocol over stdio.

- **stdin**: commands (`RpcCommand`), extension UI responses, host-tool updates/results, and host-URI results
- **stdout**: a ready frame, command responses (`RpcResponse`), session/agent events, extension UI requests, and host-tool/host-URI requests and cancellations

This is a custom JSONL protocol, not JSON-RPC 2.0.

Primary implementation:

- `packages/coding-agent/src/modes/rpc/rpc-mode.ts`
- `packages/coding-agent/src/modes/rpc/rpc-types.ts`
- `packages/coding-agent/src/session/agent-session.ts`
- `packages/coding-agent/src/session/agent-session-events.ts`
- `packages/agent/src/agent.ts`
- `packages/agent/src/agent-loop.ts`

## Startup

```bash
zetacode --mode rpc [regular CLI options]
```

Behavior notes:

- `@file` CLI arguments are rejected in RPC mode.
- `--no-ui` (with `--mode rpc` or `--mode rpc-ui`) runs extensions headless: `ctx.hasUI` is `false`, dialogs resolve to their defaults, and extension presentation updates are dropped. With `rpc-ui`, tool UI such as `ask` remains enabled. With `rpc`, no UI requests are emitted except for a host-issued `login`. See [Extension UI Sub-Protocol](#extension-ui-sub-protocol) for the exact boundaries.
- CLI RPC modes disable automatic session title generation (`PI_NO_TITLE=1`) to avoid an extra model call. `rpc-ui` also sets `PI_NO_PTY=1`.
- RPC/ACP pin neutral defaults for settings declaring the corresponding `protocolDefault`, including task isolation/execution, memory, advisor, and advisor tier settings. RPC additionally pins async-job and bash/eval auto-background defaults. Explicit project/global config, `--config`, and isolated settings remain authoritative; on-disk config changes are watched in long-lived CLI RPC processes. Todo settings are not host-defaulted.
- The process claims stdin before extension discovery, then parses it one non-empty JSONL line at a time. Malformed JSON emits a recoverable `command: "parse"` failure and does not terminate the loop.
- At startup it writes a `ready` frame before processing commands. The frame advertises supported protocol versions and transport limits.
- A startup resume (`--continue`, `--resume`) whose saved models can no longer be resolved (a provider was renamed or removed, a model id changed, or credentials are missing) fails closed rather than send the transcript to another model: the process writes `{ type: "notice", level: "error", message: "Could not restore model <provider/id>", source: "session-model-restore" }` to stdout, then exits with code `1` without a `ready` frame. `--model` at startup picks the model explicitly and skips the check. A host that needs to recover in-process should start without `--continue`/`--resume` and bind the session with [`open_session`](#open_session-payload) or `switch_session`, which fail as a recoverable command error on the same condition and accept an explicit `provider`/`modelId`.
- Extension startup (`session_start`) runs after `ready`. While it runs, only `extension_ui_response` (an extension may be waiting on a dialog) and `set_ask_dialog` are handled; every other valid frame is read and waits, in order, until startup finishes (a malformed line still gets its `parse` failure at once). If stdin closes during startup, dialogs the extension awaits are rejected so startup can finish.
- When stdin closes, pending extension UI, host-tool, and host-URI requests are rejected; accepted commands are drained, the session is disposed, pending stdout is delivered, and normal shutdown exits with code `0`. A session-persistence failure still latched at disposal exits with code `1` after delivering its `notice` frame.
- Responses/events are written as one JSON object per line.

## Transport and Framing

Protocol v1 stdout frames are a single JSON object followed by `\n`. The server caps each physical stdout frame at 1 MiB, including the newline. Inbound frames are always one unchunked JSONL object; clients SHOULD keep them within the advertised physical-frame limit. Input is not reassembled from `rpc_chunk` frames.

The initial ready frame uses protocol v1 and advertises the opt-in lossless transport:

```json
{
	"type": "ready",
	"protocolVersion": 1,
	"supportedProtocolVersions": [1, 2],
	"maxFrameBytes": 1048576,
	"maxReassembledFrameBytes": 67108864,
	"supportsBashExcludeFromContext": true
}
```

A WebSocket attach adds optional `attachmentId` (an opaque, server-chosen
string) to this frame; stdio omits it. It names this connection, not the
session, and does not change the protocol version. Older clients ignore it.

Clients that support protocol v2 SHOULD immediately send:

```json
{ "id": "protocol-1", "type": "negotiate_protocol", "protocolVersion": 2 }
```

After the success response, oversized stdout objects use an uninterrupted sequence of `rpc_chunk` frames rather than content truncation. Each chunk carries a base64 segment of the UTF-8 JSON object:

```json
{
	"type": "rpc_chunk",
	"chunkId": "rpc-1",
	"index": 0,
	"count": 7,
	"byteLength": 1600042,
	"data": "eyJ0eXBlIjoicmVzcG9uc2UiLC4uLn0="
}
```

Clients MUST validate `chunkId`, `index`, `count`, and `byteLength`, reject interleaved or interrupted sequences, enforce the advertised reassembly limit, concatenate decoded bytes in index order, decode them as strict UTF-8, and parse the result as one JSON object. The TypeScript `RpcFrameDecoder`, exported from `@linxiraos/zeta/modes/rpc/rpc-frame`, implements this validation. The bundled TypeScript and Python `RpcClient` implementations and the Rust and Go clients negotiate v2 automatically when the ready frame advertises it.

For an oversized `agent_end` in either version, the encoder first removes the leading messages already delivered unchanged in `message_end` frames and adds `messageCount` with the original count. Hosts must retain streamed messages rather than treating `agent_end.messages` as a complete transcript.

Legacy clients may ignore the added ready fields and remain on v1. In v1, an oversized response becomes `success: false` with `error: "RPC response exceeded the transport limit"`; oversized events may have strings, arrays, or object fields elided. If a v2 logical frame exceeds 64 MiB after terminal-frame compaction, responses receive the same overflow error, other events produce `rpc_frame_error`, and `agent_end` falls back to an empty `messages` array plus `messageCount`. Large history APIs should use pagination rather than depending on arbitrarily large logical frames.

Output goes directly to stdout while the reader keeps up. Under backpressure, the server spills pending bytes to a private temporary file and drains it in 64 KiB blocks, preserving frame order. This limits queued output memory at the cost of disk I/O and temporary disk usage, which can grow until the reader catches up. The file is removed when the backlog drains or the process shuts down. Output or spool failures are logged, dispose the session, and exit with code `1`.

Clients MUST continue reading stdout after closing stdin. Normal EOF and extension-requested shutdown wait for pending output delivery; a client that keeps its stdout pipe open without reading can delay exit indefinitely.

### Outbound frame categories (stdout)

1. Ready frame (`{ type: "ready" }`)
2. `RpcResponse` (`{ type: "response", ... }`)
3. `AgentSessionEvent` objects (`agent_start`, `message_update`, etc.)
4. `RpcExtensionUIRequest` (`{ type: "extension_ui_request", ... }`)
5. Host tool requests/cancellations (`host_tool_call`, `host_tool_cancel`)
6. Host URI requests/cancellations (`host_uri_request`, `host_uri_cancel`)
7. Extension errors (`{ type: "extension_error", extensionPath, event, error }`)
8. Available-commands updates (`{ type: "available_commands_update", commands }`), emitted at startup and whenever command metadata changes
9. Prompt completion (`{ type: "prompt_result", id?, agentInvoked, status, error?, sessionSettled }`), unless the response already completed the prompt locally; see [`prompt` payload](#prompt-payload)
10.   Session quiescence (`{ type: "session_settled" }`); see [Yield vs settled](#yield-vs-settled)
11.   Subagent frames (`subagent_lifecycle`, `subagent_progress`, `subagent_event`), gated by `set_subagent_subscription`
12.   Side-question frames (`btw_delta`, `btw_record`); see [Side questions](#side-questions-btw)
13.   Builtin slash-command side channels (`command_output`, `session_info_update`, `config_update`)
14.   Transport overflow notifications (`rpc_frame_error`), when an event cannot fit within the transport limits
15.   Live voice frames (`live_phase`, `live_levels`, `live_transcript`, `live_end`); see [Live Voice Sub-Protocol](#live-voice-sub-protocol)
16.   Draft-only dictation frames (`dictation_state`, `dictation_transcript`, `dictation_end`); see [Dictation Sub-Protocol](#dictation-sub-protocol)

Protocol v2 may wrap oversized logical frames from these categories in `rpc_chunk` frames.

### Inbound frame categories (stdin)

1. `RpcCommand`
2. `RpcExtensionUIResponse` (`{ type: "extension_ui_response", ... }`)
3. Host tool updates/results (`host_tool_update`, `host_tool_result`)
4. Host URI results (`host_uri_result`)

## WebSocket Transport

A running backend (`zeta serve`) exposes the same protocol over WebSocket, so a
client can attach to a session the backend owns:

```
ws://127.0.0.1:43143/api/rpc/ws?sessionId=<session-id>
```

- The gateway listener is loopback-only; a remote client has no WS path yet.
  Loopback upgrades are additionally origin-checked (browser CSRF guard).
- Frames are identical to stdio: one JSON object per WebSocket text message,
  inbound and outbound. Framing newlines are not required, and protocol v2
  chunking works unchanged.
- The backend owns the session. Closing the socket only detaches the client;
  the turn keeps running and a later client can attach to the same session.
- Each attach is identified by its own opaque, server-chosen `attachmentId` in
  the `ready` frame. Several attachments may coexist for one session (attached
  TUI, Pages, Team), and the id is diagnostic/fencing data, not a credential.
- When the session moves — local handoff, a Team/remote takeover, or disposal of
  its owning wrapper — the backend closes the old attachments with application
  close code `4009` and reason `attachment revoked: session moved`. The session,
  its transcript and the new owner stay alive. A client must treat `4009` as
  "session moved; reattach once", not as a transient network drop to retry in a
  backoff loop.
- Commands act on the live session (`prompt`, `steer`, `abort`, mode entry and
  exit, tool selection, reload, state snapshots). A client must not assume it is
  the only one: another surface may be attached at the same time.
- Dialog requests (`extension_ui_request`) fan out to every attached surface,
  web UI included. The first `extension_ui_response` for an id settles the
  request for all of them; later answers are no-ops.
- `sessionId` must name a session the backend already hosts. Discovery stays on
  the REST surface (`GET /api/agent/*`): list sessions, resolve or create one,
  then open the socket.

## Request/Response Correlation

All commands accept optional `id?: string`.

- If provided, normal command responses echo the same `id`.
- `RpcClient` relies on this for pending-request resolution.

Important edge behavior from runtime:

- Unknown command responses echo the request `id` when one was provided.
- Malformed JSON and synchronous dispatch failures emit `command: "parse"` without an `id`. Exceptions while handling a recognized command emit a failure with that command's `type` and `id`.
- Ordinary `prompt` handling acknowledges after the message is admitted (queued, given an idle turn slot, or routed to an extension command), not before native `input` handlers or image preparation finish, and without waiting for the agent run. `abort_and_prompt` first awaits the abort, then acknowledges. A failure before admission is the command's error response. A failure after admission can still emit a later error response with the same `id`.
- An accepted `prompt` or `abort_and_prompt` completes exactly once: either its success response carries `data.agentInvoked: false` (finished locally), or a later `prompt_result` frame with the same `id` reports how its work ended. `prompt_result` is always written after the response for that `id`.

## Command Schema (canonical)

`RpcCommand` is defined in `packages/coding-agent/src/modes/rpc/rpc-types.ts`:

### Prompting

- `{ id?, type: "prompt", message: string, images?: ImageContent[], streamingBehavior?: "steer" | "followUp" }`
- `{ id?, type: "steer", message: string, images?: ImageContent[] }`
- `{ id?, type: "follow_up", message: string, images?: ImageContent[] }`
- `{ id?, type: "remove_queued_message", message: string, queue: "steering" | "followUp" }`
- `{ id?, type: "promote_queued_message", message: string }`
- `{ id?, type: "abort" }`
- `{ id?, type: "abort_and_prompt", message: string, images?: ImageContent[] }`
- `{ id?, type: "abort_and_restore_queue" }`
- `{ id?, type: "abort_and_deliver_queue" }`
- `{ id?, type: "resume" }`
- `{ id?, type: "new_session", parentSession?: string }`
- `{ id?, type: "clear_context" }` — clears the conversation in place like the TUI's `/clear`: session ID, title, model, settings and transcript file are kept, a reset boundary is appended, and extensions receive `session_clear`. On success, earlier queued input does not run in the cleared conversation and outstanding prompts settle. Returns `{ droppedCount }`; fails with `session_busy` while a response streams or a foreground bash/eval runs.
- `{ id?, type: "open_session", sessionDir: string, provider?: string, modelId?: string }`

### Protocol

- `{ id?, type: "negotiate_protocol", protocolVersion: 2 }`

### State

- `{ id?, type: "get_state" }`
- `{ id?, type: "set_fast_mode", enabled: boolean }`
- `{ id?, type: "set_slow_mode", enabled: boolean }`
- `{ id?, type: "goal", op: "get" | "create" | "resume" | "pause" | "drop" | "budget", objective?: string, token_budget?: number }`; `op: "budget"` sets the active goal's token limit (`token_budget` omitted clears it), matching `/goal budget`.
- `{ id?, type: "guided_goal", message?: string, images?: ImageContent[] }` starts the same `/guided-goal` interview the TUI runs: it exposes the `goal` tool, sends the hidden kickoff, and keeps `get_state.guidedGoalInterview` true until a goal is created or the first tool-using turn ends.
- `{ id?, type: "set_ask_dialog", enabled: boolean }`
- `{ id?, type: "get_available_commands" }`
- `{ id?, type: "get_entries", since?: string }`
- `{ id?, type: "get_tree" }`
- `{ id?, type: "set_todos", phases: TodoPhase[] }`
- `{ id?, type: "set_host_tools", tools: RpcHostToolDefinition[] }`
- `{ id?, type: "set_host_uri_schemes", schemes: RpcHostUriSchemeDefinition[] }`
- `{ id?, type: "set_subagent_subscription", level: "off" | "progress" | "events" }`
- `{ id?, type: "set_event_filter", events: string[] | null, messageUpdates?: "full" | "delta" }`
- `{ id?, type: "get_subagents" }`
- `{ id?, type: "get_subagent_messages", subagentId?: string, sessionFile?: string, fromByte?: number }`
- `{ id?, type: "cancel_subagent", subagentId: string }`
- `{ id?, type: "steer_subagent", subagentId: string, message: string }`

### Components

- `{ id?, type: "component_list" }`
- `{ id?, type: "component_open", component: "zetacode" | "zetawork" | "zetawork-gui" | "zetaide", args?: string[] }`

`component_list` reports the companion components shipped with the product,
resolved on the host running the backend: beside the running executable
(Windows zip and installer, AppImage), in `/usr/lib/zetawork` (Arch package),
or on `PATH` / `ZETA_BIN_DIR`. Each entry carries `id`, `command`, `openable`,
the resolved `path` when installed, and for non-openable components a `reason`.

`component_open` launches an openable component (`zetawork-gui`, `zetaide`) as
a detached process and returns its `pid`; the child is not tracked, so closing
the session does not close the app. The runtime itself and the terminal
workbench are not openable: they have no detached GUI form.

### Modes and tools

- `{ id?, type: "mode_enter", mode: "plan" | "goal" | "vibe", options?: unknown }`
- `{ id?, type: "mode_exit", mode: "plan" | "goal" | "vibe", options?: unknown }`
- `{ id?, type: "get_tools" }` → `data: { all: string[], active: string[] }`
- `{ id?, type: "set_tools", toolNames: string[] }`
- `{ id?, type: "reload" }`

`mode_enter`/`mode_exit` are the same transitions the TUI's `/plan`, `/goal`
and `/vibe` run. `options` carries the mode's entry state so a remote client
enters the mode with the same parameters instead of the defaults:

| mode | options fields |
| --- | --- |
| `plan` | `planFilePath`, `workflow` (`"parallel"`/`"iterative"`/`"ultra"`), `reentry`, `enteredBy` (`"user"`/`"agent"`), `objective` |
| `goal` | `objective`, `tokenBudget` (positive integer; omitted = unbounded) |
| `vibe` | — |

A goal entered with `options` creates the goal with that objective and budget;
`goal resume` remains the way to continue a paused goal. Mode state is read
back through `get_state.modes` (and the `mode_changed` event on the gateway);
exiting a mode that is not active is a no-op.

`get_tools`/`set_tools` list and replace the active tool set by name; a name the
session does not know is refused. `reload` re-reads the agent, tools and
settings for the live session.

### Model

- `{ id?, type: "set_model", provider: string, modelId: string, thinkingLevel?: ConfiguredThinkingLevel, role?: string }`
- `{ id?, type: "cycle_model" }`
- `{ id?, type: "get_available_models" }`
- `{ id?, type: "get_model_picker", query?: string, limit?: number }`

`get_available_models` waits for background model discovery before returning. `set_model` also waits when the requested model is not already in the available catalog; it returns the selected `Model` or a `Model not found: <provider>/<modelId>` failure. An optional `role` records the model role the switch belongs to (a quick-role pick passes its role); nothing is persisted either way.

`get_model_picker` returns `{ rows, recent, total }`: omp's session model picker (alt+p) served to any client, so a remote picker lists and ranks models exactly as the TUI does. A blank `query` browses with the Recent block first (`recent` counts its leading rows; role-held and recently used models), `provider/` limits matches to a provider, and a query starting with `@` lists the ctrl+p quick roles. A row carries the roles the model holds (`roles`), the steps of its thinking slider (`thinking`) with the level the session would run it at (`thinkingLevel`), `overContext`, and `current`; a quick-role row carries `role`, which `set_model` takes back.

### Thinking

- `{ id?, type: "set_thinking_level", level: ConfiguredThinkingLevel }`
- `{ id?, type: "cycle_thinking_level" }`
- `{ id?, type: "get_available_thinking_levels" }`

`ThinkingLevel` is `"inherit" | "off" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max"`. Discovery returns `"off"` followed by the live model's supported efforts, omitting `"inherit"` and the session-only `"auto"` selector. `set_thinking_level` itself takes `ConfiguredThinkingLevel` (that plus `"auto"`), so a client can opt into per-turn auto effort.

### Queue modes

- `{ id?, type: "set_steering_mode", mode: "all" | "one-at-a-time" }`
- `{ id?, type: "set_follow_up_mode", mode: "all" | "one-at-a-time" }`
- `{ id?, type: "set_interrupt_mode", mode: "immediate" | "wait" }`

### Compaction

- `{ id?, type: "compact", customInstructions?: string }`
- `{ id?, type: "set_auto_compaction", enabled: boolean }`

`compact` answers with the `CompactionResult` once the compaction ends. Progress
arrives as `manual_compaction_start` and `manual_compaction_end` events (see
[Progress events](#progress-events)).

### Cache warming

- `{ id?, type: "set_cache_warming", mode: "off" | "streaming" | "idle" }`

Sets `providers.cacheWarming` for the current session without writing `config.yml`.
`off` clears scheduled refreshes and aborts any refresh in flight; `streaming`
warms during active agent runs; `idle` also warms between runs. Enabling warming
does not replay an old, cancelled run: the next real provider request arms it.
Invalid modes return the usual `success: false` response. Success reports the
effective mode after applying the override:

```json
{ "id": "warming-off", "type": "response", "command": "set_cache_warming", "success": true, "data": { "mode": "off" } }
```

The TypeScript client exposes `setCacheWarming(mode): Promise<CacheWarmingMode>`.

### Retry

- `{ id?, type: "set_auto_retry", enabled: boolean }`
- `{ id?, type: "abort_retry" }`

### Bash

- `{ id?, type: "bash", command: string, excludeFromContext?: boolean }`
- `{ id?, type: "abort_bash" }`

`excludeFromContext: true` keeps the run out of model context, like terminal
`!!`: the output is still returned and recorded in the transcript, where
extensions and `get_messages` see it. Non-boolean values are rejected.

Older runtimes ignore unknown fields and would share the output, so send
`excludeFromContext: true` only when the `ready` frame has
`supportsBashExcludeFromContext: true`. `RpcClient.bash()` enforces this; with
the Python, Go and Rust SDKs, check `client.ready` / `Ready()` / `ready()`.

`bash` is dispatched concurrently: the RPC server continues reading commands
while the shell command runs, so `abort_bash` (or any other command) sent
during a long-running `bash` is handled without waiting for it to finish on
its own. The `bash` response is emitted when the command completes; hosts
correlate it via `id`. Ordering across concurrent commands is not guaranteed
— clients MUST match responses on `id`, not on emission order.

### Session

- `{ id?, type: "get_session_stats" }`
- `{ id?, type: "get_session_lease", sessionIds: string[] }` → `data: { held: string[], unknown: string[] }`: which sessions a running Zeta (this process included) owns, probed without taking their ownership leases. Ids in neither list are free; `unknown` ids could not be probed. `zetacode session lease --json -- <id>...` answers the same without an RPC child (`--` keeps ids starting with `-` from parsing as options).
- `{ id?, type: "export_html", outputPath?: string }`
- `{ id?, type: "switch_session", sessionPath: string, provider?: string, modelId?: string }`
- `{ id?, type: "branch", entryId: string }`
- `{ id?, type: "fork", entryId?: string }`
- `{ id?, type: "navigate_tree", entryId: string, summarize?: boolean, customInstructions?: string }` → `data: { cancelled: boolean, aborted?: true, editorText?: string }`
- `{ id?, type: "abort_branch_summary" }`
- `{ id?, type: "set_label", entryId: string, label?: string }`
- `{ id?, type: "get_branch_messages" }`
- `{ id?, type: "get_last_assistant_text" }`
- `{ id?, type: "set_session_name", name: string }`
- `{ id?, type: "handoff", customInstructions?: string }`

`handoff` fails while a response is streaming. On success, its payload is `{ savedPath? }` or `null` when no handoff was produced. Session transitions (`new_session`, `switch_session`, `branch`, `fork`, `open_session`) report cancellation when an extension prevents the transition.

`fork` moves the process onto a new session file and returns `{ cancelled }`; read the new `sessionFile`/`sessionId` with `get_state`. With `entryId` (any `message` entry from `get_entries`, such as a user or assistant message), the new file holds the root-to-entry path including that entry plus the session's artifacts (spills included), so kept `local://N.log` references still resolve, and its header's `parentSession` is the old session file. When `entryId` sits inside an assistant tool-call batch (the assistant message itself, or one of its tool results), the cut extends through the batch's recorded tool results so the fork never ends on tool calls whose results were dropped. This runs `session_before_branch`/`session_branch` hooks with reason `"fork"`, and the hook's `entryId` is the last kept entry. Without `entryId` it copies the whole session and its artifacts (`/fork`), records the old session id as `parentSession`, runs `session_before_switch`/`session_switch` with reason `"fork"`, and reports `cancelled: true` when the session is not persisted. A non-message `entryId` fails. Both variants fail with `code: "session_busy"` while a response is streaming or bash, eval, compaction, handoff, or retry work is running, including work that starts while the fork's hooks or flushes are awaited; a refused fork keeps the current session, its transcript, and its queued next-turn messages and background jobs. The Python client exposes `fork(entry_id=None) -> CancellationResult`.

`navigate_tree` moves the session's leaf to `entryId` in the same session file, as the interactive `/tree` selector does: a user message rewinds past itself (the leaf moves to its parent and `editorText` carries its text), any other entry becomes the leaf. With `summarize`, the abandoned branch is summarized by the session's model (with `customInstructions`, if given) and the summary entry lands at the target. A refusal never moves the leaf or writes to the transcript. An unknown `entryId` (`code: "entry_not_found"`) and a session already busy when the command runs (`code: "session_busy"`, as for `fork`) are refused before any side effect, so a running `btw` question and a waiting goal continuation are left alone. Two refusals come after the navigation has started, so they still cancel a running `btw` question (a waiting goal continuation is held and then resumes): `code: "session_busy"` when work started while the summary was generated, and `code: "ask_reanswer_unsupported"` for an `ask` tool result whose questions the interactive picker could reopen, since re-answering needs that picker (an `ask` result whose original questions cannot be recovered is a plain leaf move). A goal continuation waiting to start is held until the navigation ends and then runs on the new leaf. Read the new transcript with `get_messages`. `abort_branch_summary` stops a running summary: that `navigate_tree` answers `{ cancelled: true, aborted: true }` and nothing moves; it skips the command queue, which would otherwise hold it behind the `navigate_tree` it stops.

`set_label` sets an entry's label, or clears it when `label` is omitted; it fails for an unknown `entryId`.

### Messages

- `{ id?, type: "get_messages" }`
- `{ id?, type: "get_messages_page", cursor?: string, limit?: number }`

`get_messages_page` returns a stable chronological page with `messages`, `totalMessages`, and an opaque `nextCursor` when more messages remain. Cursors are bound to the session ID, durable leaf, and message count. The server rejects stale cursors if the session changes between requests, and refuses to start a paging walk while the session is streaming or compacting. Failed page requests carry a machine-readable `code` on the error response — `session_busy` (session is streaming or compacting) or `stale_cursor` (the snapshot behind the cursor changed, e.g. a background bash appended a message between pages) — so clients can react without matching error-message text. Pages default to 100 messages; `limit` must be an integer from 1 through 256. The page builder normally caps serialized message content at 768 KiB, but always includes at least one message, so a single large message can exceed that budget. A v1 caller can page ordinary histories, but an individual message whose response exceeds the 1 MiB physical-frame ceiling produces an overflow error; retrieving it losslessly requires negotiated v2 framing.

The bundled TypeScript `RpcClient.getMessages()` and Python `RpcClient.get_messages()` drain this paged endpoint automatically after negotiating v2. They retain the legacy monolithic command when connected to a v1 server, and on either `session_busy` or `stale_cursor` they discard partial pages and fall back to the legacy best-effort snapshot. Direct `getMessagesPage()` and `get_messages_page()` calls remain strict so incremental hosts never mix snapshots silently.

### Login

- `{ id?, type: "get_login_providers" }`
- `{ id?, type: "login", providerId: string }`
- `{ id?, type: "get_logout_accounts", providerId: string }` → `data: { accounts: LogoutAccount[] }`
- `{ id?, type: "logout", providerId: string, credentialId: number }` → `data: { remainingSource?: string }`

Login forwards ordinary OAuth input prompts only after the provider emits an
authorization URL. Prompts marked `secret: true` are always rejected with a
failed `login` response directing the user to the terminal UI; no ordinary
`input` request is emitted because RPC does not negotiate whether a host masks
`secret` inputs. (Extension and tool `input` dialogs may still attach an
unnegotiated `secret?: boolean` hint on `extension_ui_request`; see below.)

Logout works per stored credential, as `/logout` does in the TUI, because one
provider can hold several accounts. `get_logout_accounts` lists them (`credentialId`,
`provider`, `label`, `detail`, `type`, and `active` for credentials the session may
be using), active first. `logout` removes one and refreshes that provider's models;
it fails when the credential is no longer stored. `remainingSource` names the source
that still authenticates the provider: another stored credential, an environment
variable, or a config key.

### Word prediction

- `{ id?, type: "predict_word", text: string, cursor: number }` → `data: { suffix: string | null }`
- `{ id?, type: "predict_word_feedback", text: string, cursor: number, suggestion: string, accepted: boolean }`

Composer ghost text for hosts that render their own input box. `text` is the
whole draft and `cursor` a UTF-16 offset into it. The server applies the same
gates as the terminal editor (the cursor must sit at the end of its line and
end a prose word; code, paths, and slash commands get nothing) and answers from the engine selected by
`spelling.autocomplete`; `off` always answers `suffix: null`.

`predict_word` is dispatched concurrently like `bash`, so a slow prediction
never delays other commands; match responses on `id`. Per session the server
keeps one engine request in flight: a request arriving while one runs waits,
and a newer one replaces it, answering the replaced request `suffix: null`.
Hosts may send on every keystroke; only the newest draft reaches the engine.

The first request may take seconds (worst case about two minutes) while the
shared prediction daemon starts and loads its engine. When the daemon cannot
start or answer, `predict_word` fails (`success: false`), and keeps failing
fast for about 30 seconds while the daemon is backed off. Treat failures as
"no ghost text" rather than surfacing them per keystroke.

Send `predict_word_feedback` with the `text` and `cursor` at which a
suggestion was shown: `accepted: true` when the user took it, `false` when
they typed past it. Feedback tunes the engine's learned state.

### Side questions

- `{ id?, type: "btw", question: string, recordId?: string }` → `data: { record: BtwHistoryRecord }`
- `{ id?, type: "btw_cancel", recordId?: string }` → `data: { cancelled: boolean }`
- `{ id?, type: "get_btw_history" }` → `data: { records: BtwHistoryRecord[] }`

See [Side questions (`/btw`)](#side-questions-btw).

## Response, event, and sub-protocol references

The large schema and protocol chapters are split into:

- [Response schema](./rpc-response-schema.md)
- [Event stream schema](./rpc-event-schema.md)
- [Sub-protocols](./rpc-subprotocols.md)

## Error Model and Recoverability

### Command-level failures

Failures are `success: false` with string `error`.

```json
{
	"id": "req_2",
	"type": "response",
	"command": "set_model",
	"success": false,
	"error": "Model not found: provider/model"
}
```

### Recoverability expectations

- Most command failures are recoverable; process remains alive.
- Malformed JSONL / parse-loop exceptions emit a `parse` error response and continue reading subsequent lines.
- Empty `set_session_name` is rejected (`Session name cannot be empty`).
- Extension UI responses and valid host-tool/host-URI updates/results with unknown `id` are ignored. These side-channel frames do not receive command response frames.
- Normal termination occurs on stdin close or extension-triggered shutdown. Output/spool failures and unrecovered session-persistence failures are fatal.
- A startup resume whose saved model cannot be restored is fatal before `ready`; its `notice` frame has `source: "session-model-restore"` (see [Startup](#startup)).
- Session-persistence errors emit an unfiltered `{ type: "notice", level: "error", message, source: "session-persistence" }` frame and a stderr mirror. A recovered failure can still shut down normally; a failure still latched during disposal exits with code `1` after draining stdout.

## Compact Command Flows

### 1) Prompt and stream

stdin:

```json
{ "id": "req_1", "type": "prompt", "message": "Summarize this repo" }
```

stdout sequence (simplified; message contents omitted):

```json
{ "id": "req_1", "type": "response", "command": "prompt", "success": true }
{ "type": "agent_start" }
{ "type": "message_update", "messageId": "msg-2", "assistantMessageEvent": { "type": "text_delta", "delta": "..." }, "message": { "role": "assistant", "content": [] } }
{ "type": "agent_end", "messages": [], "isTerminal": true, "yielded": true }
{ "type": "prompt_result", "id": "req_1", "agentInvoked": true, "status": "completed", "sessionSettled": true }
{ "type": "session_settled" }
```

### 2) Prompt during streaming with explicit queue policy

stdin:

```json
{
	"id": "req_2",
	"type": "prompt",
	"message": "Also include risks",
	"streamingBehavior": "followUp"
}
```

### 3) Inspect and tune queue behavior

stdin:

```json
{ "id": "q1", "type": "get_state" }
{ "id": "q2", "type": "set_steering_mode", "mode": "all" }
{ "id": "q3", "type": "set_interrupt_mode", "mode": "wait" }
```

### 4) Extension UI round trip

stdout:

```json
{
	"type": "extension_ui_request",
	"id": "ui_7",
	"method": "input",
	"title": "Branch name",
	"placeholder": "feature/...",
	"secret": false
}
```

stdin:

```json
{ "type": "extension_ui_response", "id": "ui_7", "value": "feature/rpc-host" }
```

## Client libraries

### Wire schema and generated clients

`packages/coding-agent/src/modes/rpc/wire` describes every command (parameters,
success `data`, nullability, timeouts), every unsolicited frame, and every shared
type as omptype schemas. `bun run gen:rpc` emits:

- `rpc-wire.schema.json`: a JSON Schema 2020-12 bundle plus an `x-rpc` section:
  the command table, the stdout frame union (`serverFrame`: responses, host
  requests, notifications), the notification and session-event unions, and the
  host-to-server frame union (`inbound`). It is the language-neutral input for
  client generators, with these decoder rules:
   - objects marked `"x-open": true` are open records (messages, content, usage,
     assistant streaming events): decoders check the `role`/`type` discriminator
     and keep every key, so persisted messages missing newer fields still decode;
   - a property `default` is the value decoders substitute when an older server
     omits the field;
   - string enums are closed: an unknown value fails the frame, which clients then
     surface as an unknown notification instead of stopping;
   - `x-unknown-fallback` on a property (a subagent's forwarded event) degrades a
     value that fails to decode to an unknown notification without failing its
     frame, and `x-scalar-or-array` marks an array older servers sent as a bare
     scalar.
- `rpc-wire.generated.ts`: the wire types in TypeScript.
- `sdk/python/zeta-rpc/src/zeta_rpc/_wire.py`: Python types, decoders, command methods,
  and frame listeners for the `zeta-rpc` package.
- `sdk/rust/zeta-rpc/src/wire.rs`: Rust serde types, frame decoders, and a `Command`
  trait implemented by one params struct per command (crate `zeta-rpc`).
- `sdk/go/zeta-rpc/wire.go`: Go types, frame decoders, and one `Commands` method per
  command (module `github.com/Linxira-OS/linxira-zeta/sdk/go/zeta-rpc`).

The Rust and Go packages ship hand-written process transports on top of the
generated types: they negotiate v2 and reassemble chunks, page message history,
wait for a prompt's `prompt_result` (`prompt_and_wait` / `PromptAndWait`), and serve
host-owned tools and URI schemes. Their READMEs cover the APIs.

`packages/coding-agent/test/rpc-wire` fails when a committed output is stale, and
type-checks the generated TypeScript against `rpc-types.ts` and the internal types
behind it: a new command, command parameter, event, event field, or enum value on
the server breaks `bun check` until the schema covers it.

### TypeScript helper

`packages/coding-agent/src/modes/rpc/rpc-client.ts` is a convenience wrapper, not the protocol definition.

Current helper characteristics:

- Spawns `bun <cliPath> --mode rpc` by default (`cliPath` defaults to `dist/cli.js`). A `command` argv prefix receives generated agent arguments; a command builder returns complete argv. A custom `spawn` transport takes precedence.
- Correlates responses by generated `req_<n>` ids, negotiates v2, reassembles chunks, and pages message history
- Dispatches recognized core `AgentEvent` types through `onEvent()` and recognized session events through `onSessionEvent()`; the raw server stream can include additional event types
- Exposes `onPromptResult()`, `onSessionSettled()`, command-availability and subagent listeners, plus extension UI requests
- Supports host-owned custom tools via `setCustomTools()` and automatic handling of `host_tool_call` / `host_tool_cancel`
- Drives live voice sessions with `liveStart()`, `liveStop()`, `liveMute()`, and delivers live frames through `onLive()`
- Drives draft-only speech input with `dictationStart(captureId)`, `dictationStop()`, and `onDictation()`
- `promptAndWait()` waits for that prompt's result (or synchronous local completion); `waitForSettled()` also waits for session quiescence. `waitForIdle()` and `collectEvents()` stop at the next `agent_end`, including a non-terminal one, and are not settle barriers.
- Wraps common protocol commands including OAuth `getLoginProviders()` / `login(...)` and `getLogoutAccounts(...)` / `logout(...)`; use raw protocol frames for unwrapped surfaces such as host-URI registration or delta-only message updates.

### Python package

The bundled [`zeta-rpc`](../sdk/python/zeta-rpc/pyproject.toml) distribution provides the process-backed Python client. Its import package is `zeta_rpc`; the package API, typed commands and events, host-tool/host-URI helpers, and orchestration examples are maintained in the [`zeta-rpc` README](../sdk/python/zeta-rpc/README.md).

```python
from zeta_rpc import RpcClient

with RpcClient(provider="anthropic", model="claude-sonnet-4-5") as client:
    state = client.get_state()
    turn = client.prompt_and_wait("Reply with just the word hello")
    print(turn.require_assistant_text())
```

By default, `RpcClient` starts `zetacode --mode rpc`; pass `command=[...]` to own the exact child command. It handles request correlation, typed notifications, v2 negotiation and chunk reassembly, message pagination, extension UI (including the opt-in `ask` dialog), and host-owned tools and URI schemes. Its command methods and `on_<frame type>` listeners are generated from the wire schema, so it wraps every command above; the `messageUpdates: "delta"` projection stays raw-protocol only. The Python package owns that client API and process lifecycle; this document and `rpc-types.ts` remain the canonical wire contract. Use raw protocol frames when a client library does not wrap the surface you need.
