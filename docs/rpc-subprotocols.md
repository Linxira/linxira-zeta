# RPC Sub-protocols

Back to [rpc](./rpc.md).

## Prompt/Queue Concurrency and Ordering

Ordinary commands run on a serialized queue. Extension UI responses and host
tool/URI updates/results bypass that queue, so they can complete a request
while its command handler is waiting. `bash` also bypasses the serial queue and
is tracked as background command work; its response may arrive out of order.
`prompt` and `steer_subagent` start in queue order but await admission in the
background, so their responses may also arrive after later commands'.

### Immediate ack vs completion

Ordinary `prompt` requests are **acknowledged without waiting for the agent run**;
`abort_and_prompt` first waits for the abort. Builtin slash-command handlers and
skill-file loading can delay acknowledgement:

```json
{ "id": "req_1", "type": "response", "command": "prompt", "success": true }
```

That means:

- command acceptance != run completion
- a prompt completes via `data.agentInvoked: false` on its response or via its own `prompt_result`
- a run completes on an `agent_end` frame where `isTerminal !== false`; that frame carries no prompt identity, so correlate prompts through `prompt_result`
- native `input` handlers run once, in submission order, before command, skill, or queue dispatch. Later input waits until the earlier submission is admitted, including an idle skill's vision description, and does not wait for its model turn. An `abort` cancels input received before it that is not yet admitted, even if that input is still in a hook. A successful `new_session`, `switch_session`, `branch`, `fork` or `open_session` does the same for input received before it; a vetoed one cancels nothing, and input sent after the session change runs in the new session.
- the session is done only at `session_settled`: background jobs can wake the agent after it yields

### While streaming

`AgentSession.prompt()` requires `streamingBehavior` during active streaming:

- `"steer"` => queued steering message (interrupt path)
- `"followUp"` => queued follow-up message (post-turn path)

If omitted during streaming, prompt fails.

Providers supporting live steering may consume queued steering during the
streaming response; otherwise it is delivered at a turn/tool-batch boundary.
`follow_up` waits until the agent would otherwise stop.

### Queue defaults

From `packages/coding-agent/src/modes/settings.ts` (also the core `Agent` defaults):

- `steeringMode`: `"one-at-a-time"`
- `followUpMode`: `"one-at-a-time"`
- `interruptMode`: `"immediate"`

CLI settings can change these initial values. `set_steering_mode`,
`set_follow_up_mode`, and `set_interrupt_mode` affect the calling session only;
they do not write global `config.yml`. `set_auto_compaction` and
`set_auto_retry` likewise use session-scoped settings overrides.

### Mode semantics

- `set_steering_mode` / `set_follow_up_mode`
   - `"one-at-a-time"`: dequeue one delivery group per queue drain, keeping hidden companions with their user message
   - `"all"`: dequeue the entire queue at once
- `set_interrupt_mode`
   - `"immediate"`: queued steering raises a cooperative signal for foreground tools, allowing auto-backgroundable work to step aside; it does not hard-kill or skip non-interruptible tools
   - `"wait"`: omit that cooperative steering signal and let side-effecting work finish before injecting steering at the tool-batch boundary
   - In both modes, interruptible waits are cancelled or skipped when steering arrives. This setting is not equivalent to `abort`.

## Extension UI Sub-Protocol

Extensions in RPC mode use request/response UI frames. `--no-ui` disables the extension runner's UI in both RPC modes: extensions see `ctx.hasUI === false`, dialogs resolve to their defaults without emitting frames, and presentation updates (`notify`, `setStatus`, `setWidget`, `setTitle`, `set_editor_text`) are dropped.

`--mode rpc-ui` independently enables the tool UI context, including with `--no-ui`:

- The `ask` tool sends one `form` request carrying the complete HTML form, without an enable command. Hosts must render the form and reply with submitted `data` or cancellation; the tool no longer walks fields through `select`, `input` or `editor` over RPC. Extension `ui.formDialog` calls send the same `form` request in both RPC modes.
- Other callers using the tool UI context retain its supported dialog methods (`select`, `confirm`, `input`, `editor`, and cancellation) and presentation methods (`notify`, `setStatus`, string-array `setWidget`, `set_editor_text`, and opt-in `setTitle`). `--no-ui` is not a transport-level filter on these methods.
- Tool approval prompts use the extension runner, not the tool UI context. Under `--no-ui`, tools requiring approval fail closed with a no-interactive-UI error rather than sending an approval dialog, just as with `--mode rpc --no-ui`.
- MCP authentication challenges do not gain an RPC UI handler in either mode; the interactive-mode MCP auth handler is not installed.
- A host-issued `login` is independent of both UI settings: it can emit `open_url`, progress `notify`, and non-secret `input` requests after the authorization URL. Provider login prompts marked `secret: true` and prompts before an authorization URL remain unsupported.

Use `--mode rpc --no-ui` for a host without a tool UI surface; use `--mode rpc-ui --no-ui` to answer tool dialogs while keeping extensions headless. Plain `--mode rpc-ui` enables both extension and tool UI.

### Outbound request

`RpcExtensionUIRequest` (`type: "extension_ui_request"`) methods:

- `select`, `confirm`, `input`, `editor`, `ask`, `form`, `cancel`
   - `select` keeps labels in `options: string[]` and, when any option has a
     description, emits a positionally aligned
     `optionDetails: Array<{ description?: string }>` array. Hosts that do not
     render descriptions can continue using `options` alone.
     When the caller supplies them, it also carries `initialIndex?: number`
     (option to focus first), `selectionMarker?: "radio" | "checkbox"`,
     `checkedIndices?: number[]` (options currently checked in a checkbox
     list) and `markableCount?: number` (leading options that get a marker;
     trailing ones are actions; absent means every option when
     `selectionMarker` is set). `checkedIndices` is the authoritative checked state.
   - `input` carries `title: string` and optional `placeholder?: string`,
     `timeout?: number`, and `secret?: boolean`. `secret` is an unnegotiated
     host hint from `ExtensionUIDialogOptions.secret`; hosts that support
     masked input should hide typed characters when `secret: true`.
   - `ask` is emitted only after `set_ask_dialog` enables it. It carries every
     question of one extension `ui.askDialog` call (the `ask` tool instead sends a `form` request):
     `questions: Array<{ id: string, question: string, header?: string, options: Array<{ label: string, description?: string, preview?: string }>, multi?: boolean, recommended?: number }>`
     plus `timeout?: number`. `options` never include an "Other" entry; hosts
     always offer free text.
   - `form` requires no opt-in. It carries the HTML `<form>` of one `ui.formDialog` call as `html: string`, plus `timeout?: number`. Hosts render the form whole; radio and checkbox groups of two or more options offer a free-text "Other" answer, unless the group already has an option labelled `Other`. Hosts must answer every `form` request with submitted `data` or `{ cancelled: true }`; a host without a form renderer must cancel. An unanswered `form` can block the `ask` call indefinitely, because plan mode disables the ask timeout.
- `notify`, `setStatus`, `setWidget`, `setTitle`, `set_editor_text`
- `open_url` (emitted by RPC login flows): includes `url`, optional `launchUrl`, and optional `instructions`. When present, `launchUrl` is a short loopback redirect and is the recommended copy target so terminal truncation cannot corrupt OAuth query parameters.

Runtime note:

- Automatic session title generation is disabled in RPC mode, and `setTitle` UI
  requests are also suppressed by default because most hosts do not have a
  meaningful terminal-title surface. Set `PI_RPC_EMIT_TITLE=1` to opt back in to
  the UI event only.

Example:

```json
{
	"type": "extension_ui_request",
	"id": "123",
	"method": "confirm",
	"title": "Confirm",
	"message": "Continue?",
	"timeout": 30000
}
```

### Inbound response

`RpcExtensionUIResponse` (`type: "extension_ui_response"`):

- `{ type: "extension_ui_response", id: string, value: string }`
- `{ type: "extension_ui_response", id: string, confirmed: boolean }`
- `{ type: "extension_ui_response", id: string, cancelled: true, timedOut?: boolean }`
- `{ type: "extension_ui_response", id: string, answers: Array<{ id: string, selectedOptions: string[], customInput?: string }> }` (answers an `ask` request)
- `{ type: "extension_ui_response", id: string, data: Record<string, string | number | string[]> }` (answers a `form` request)

`select` and `input` resolve to `undefined`, and `confirm` to `false`, on
cancellation, timeout, or signal abort. Signal abort emits a `cancel` request
with `targetId`. `editor` supports cancellation and signal abort but has no wire timeout.
Presentation methods and `open_url` are fire-and-forget and require no response.

If a dialog has a timeout, RPC mode resolves to a default value when timeout/abort fires, and emits
`{ method: "cancel", targetId }` so the host closes the dialog; a later answer to it is ignored. For `ask`, a timeout
(Zeta's timer or a host `cancelled: true, timedOut: true` reply) answers every question with its recommended
option, else its first.

`answers` must list one entry per question in request order, with each `id` equal to that question's `id`.
`selectedOptions` holds exact option labels without duplicates; a multi-select may be empty. A single-select
(`multi` absent or false) takes at most one option and not both an option and `customInput`. `customInput`
is trimmed and ignored when empty. Any other shape fails the `ask` tool call instead of guessing.

`data` holds the submitted values by control `name`, as an HTML form submits them. A radio group, a single
`<select>` or a lone checkbox gives one option `value` (omitted when nothing is chosen); a checkbox group or a
multi-select of two or more options gives an array of option values without duplicates (empty when omitted), while one with a single
option gives that one value like a lone checkbox; a text field gives its text, or a number for a
`number`/`range` input (an absent text field counts as empty). A radio or checkbox group of two or more options,
unless it already has an option labelled `Other`, takes one extra string that is not an option value as its "Other"
answer. Hidden inputs keep the form's own values.
Unknown names, disabled options, wrong types, and answers that break `required`, `min`/`max`,
`minlength`/`maxlength`, `email`/`url` or `pattern` fail the `ask` tool call instead of guessing. A `form` timeout
(omp's timer or a host `cancelled: true, timedOut: true` reply) submits the form's defaults. A form whose frame
exceeds the transport limit (1 MiB under protocol v1, 64 MiB after `negotiate_protocol` to v2) fails the `ask` tool
call without being sent, instead of reaching the host truncated.

A valid choice answer, including a permitted "Other" answer, takes precedence over a same-name hidden value. An otherwise invalid choice value that exactly matches that hidden value counts as no selection; it does not satisfy a required field. Inside a checkbox group's or multi-select's array, one entry equal to the hidden value is dropped as the hidden input's echo (as browser form data sends it) when no option carries that value, or when keeping it would make the array invalid.

Fields sharing a `name` share its one entry. Each field whose shape fits the entry takes it; a same-name field that cannot carry it (a radio group beside a checkbox group, a group without "Other" beside a text input) counts as unanswered and must still pass its own constraints. An entry no field of its name can carry fails the call.

An invalid `data` reply fails the whole `ask` call, with no round for correcting a field, so hosts must enforce the form's constraints before sending: `required` (a whitespace-only text answer counts as empty), `min`/`max`, `minlength`/`maxlength`, `email`, `url`, and `pattern` (anchored to the whole value; an invalid pattern is ignored).

```json
{
	"type": "extension_ui_request",
	"id": "ui_9",
	"method": "ask",
	"questions": [
		{
			"id": "db",
			"question": "Which database?",
			"options": [{ "label": "Postgres" }, { "label": "SQLite" }],
			"recommended": 1
		},
		{
			"id": "features",
			"question": "Which features?",
			"options": [{ "label": "Auth" }, { "label": "Billing" }, { "label": "Search" }],
			"multi": true
		}
	]
}
```

```json
{
	"type": "extension_ui_response",
	"id": "ui_9",
	"answers": [
		{ "id": "db", "selectedOptions": [], "customInput": "DuckDB" },
		{ "id": "features", "selectedOptions": ["Auth", "Search"] }
	]
}
```

Terminal-only UI features are unsupported: component factories, custom
headers/footers/editors, raw terminal input, autocomplete composition, theme
switching, and tool expansion. `getEditorText()` returns `""`;
`pasteToEditor()` falls back to `set_editor_text`.

## Host Tool Sub-Protocol

RPC hosts can expose custom tools to the agent by sending `set_host_tools`, then
serving execution requests over the same transport.

### Outbound request

When the agent wants the host to execute one of those tools, RPC mode emits:

```json
{
	"type": "host_tool_call",
	"id": "host_1",
	"toolCallId": "toolu_123",
	"toolName": "echo_host",
	"arguments": { "message": "hello" }
}
```

If the tool execution is later aborted, RPC mode emits:

```json
{
	"type": "host_tool_cancel",
	"id": "host_cancel_1",
	"targetId": "host_1"
}
```

### Inbound updates and completion

Hosts can optionally stream progress:

```json
{
	"type": "host_tool_update",
	"id": "host_1",
	"partialResult": {
		"content": [{ "type": "text", "text": "working" }]
	}
}
```

Completion uses:

```json
{
	"type": "host_tool_result",
	"id": "host_1",
	"result": {
		"content": [{ "type": "text", "text": "done" }]
	}
}
```

Set top-level `isError: true` on `host_tool_result` to reject the pending host tool call and surface the returned text content as a tool error.

## Live Voice Sub-Protocol

RPC hosts can run a legacy GPT realtime live voice session bound to the RPC
session (the terminal's `/live` command now uses the dictation + `speech` TTS
loop described in [zeta-features.md](./zeta-features.md) instead of this RPC
surface). The realtime model talks to the user through the machine's
microphone and speakers and delegates work into the RPC session as ordinary
turns, so delegated work runs with the session's model and any host tools
registered through `set_host_tools`. At most one live session runs per RPC
server.

### Commands

- `{ id?, type: "live_start", voice?: string, instructions?: string }` → `data: { voice: string }`
- `{ id?, type: "live_connect", sdpOffer: string, voice?: string, instructions?: string }` → `data: { voice: string, sdpAnswer: string }`
- `{ id?, type: "live_stop" }`
- `{ id?, type: "live_mute", muted?: boolean }` → `data: { muted: boolean }`

`live_start` responds once the session is connected and recording, so it is
dispatched concurrently like `bash`; `live_stop` sent meanwhile cancels the
connection and the pending `live_start` then fails. `voice` defaults to the
`live.voice` setting and the response reports the voice used. `instructions`
replaces the bundled live prompt; it is rendered as a Handlebars template with
`{{username}}` and `{{firstName}}` of the local OS account. Starting while a
session is connecting, active, or closing, or while dictation is active, fails.

`live_connect` starts the same session with the audio on the client's own
WebRTC peer instead of the host's microphone and speakers. `sdpOffer` is that
peer's offer: one sendrecv Opus audio track plus an `oai-events` data channel.
Apply the returned `sdpAnswer` to the peer right away; the response comes once
the call is signaled and its control socket is open. A missing or empty
`sdpOffer` fails without starting anything. The peer handles echo cancellation
and mute: `live_mute` only moves the phase to `muted`, so silence the peer's
microphone track while that phase lasts. The server sends no `live_levels` and
no `speaking` phase for these sessions. `voice`, `instructions`, `live_stop` and
the frames work as for `live_start`. The server cannot see the client's peer, so
send `live_stop` when that peer disconnects (`connectionstatechange` to `failed`
or `closed`); otherwise the session stays open.

`live_stop` responds after the session has stopped and succeeds when none is
active. `live_mute` sets the microphone mute, or toggles it when `muted` is
omitted, and fails when no session is active.

```json
{ "id": "l1", "type": "live_start", "instructions": "You are Carly. Greet {{firstName}}." }
{ "id": "l1", "type": "response", "command": "live_start", "success": true, "data": { "voice": "sol" } }
```

### Frames

Live frames are not session events: `set_event_filter` never drops them.

- `{ type: "live_phase", phase }` on every phase change; `phase` is one of `connecting`, `listening`, `working`, `speaking`, `muted`, `error`.
- `{ type: "live_levels", input: number, output: number }` — microphone and speaker RMS in `[0, 1]`, at most one frame per 100 ms. Intermediate values are dropped; the latest values are always delivered. Not sent for `live_connect` sessions.
- `{ type: "live_transcript", role: "user" | "assistant", turn: number, text: string, final: boolean }` — the accumulated text of one turn; later frames for the same `role` and `turn` replace earlier ones until `final: true`.
- `{ type: "live_end", error?: string }` — exactly once per session when it ends, carrying the failure when it ended on one (including a failed `live_start` or `live_connect`).

Closing stdin, or `pi.shutdown()`, stops an active live session before the
process exits.

### Custom live endpoint

Live sessions signal Codex with the session's ChatGPT (Codex) sign-in. Set
`live.endpoint` to a server's base URL (for example `http://127.0.0.1:8080/v1`)
to run every legacy realtime session (`live_start`, `live_connect`, extension
`startLive`) on that server instead; no Codex sign-in is needed, and offline mode
(`models.offline`) allows it. Empty uses Codex. This endpoint does not affect
the TUI `/live` TTS conversation. The server speaks the public
OpenAI Realtime WebRTC API relative to the base:

1. `POST {base}/realtime/calls` with the SDP offer as the body
   (`Content-Type: application/sdp`); the response body is the SDP answer and
   its `Location` header names the call, whose last path segment is the call ID
   (`/v1/realtime/calls/rtc_123` → `rtc_123`). Only 307/308 redirects to the same
   origin are followed.
2. A WebSocket at `{base}/realtime?call_id=<id>` (`http` → `ws`, `https` → `wss`;
   a trailing slash and any query on the base are kept). omp's first message there is
   `{ "type": "session.update", "session": { "type": "realtime", "instructions", "audio": { "output": { "voice" } }, "delegation": { "type": "client" } } }`;
   the server picks the model. The session then runs the same events as on Codex:
   `session.started`/`session.updated`, `input_transcript.added`,
   `output_transcript.added`, `turn.done`, `delegation.created` and `error` from the
   server, `delegation.context.append`, `session.context.append` and `session.close`
   from omp.

`live.apiKey`, when set, is sent as `Authorization: Bearer <key>` on both
requests and only to this endpoint; Codex credentials and attestation are never
sent there. Like provider API keys in `models.yml`, it is a literal, the name of
an environment variable, or `!command` whose output is the key. `live.voice` is
passed through unchanged, so set it to a voice the server accepts.

## Dictation Sub-Protocol

Draft-only dictation captures from the machine's microphone using the session's
configured `modelRoles.dictation` speech-to-text engine and `stt.language`.
It requires `stt.enabled: true`; when disabled, start fails before opening the
microphone or initializing a speech model. It does not submit a prompt,
interpret speech submit triggers, or play audio.
Live voice and dictation are mutually exclusive, including while either starts
or stops.

- `{ id?, type: "dictation_start", captureId: string }` starts a capture and responds when recording. `captureId` must be a non-blank string of at most 128 UTF-16 code units; the host must choose a unique ID for each capture.
- `{ id?, type: "dictation_stop" }` stops the microphone and flushes transcription, then responds with `data: { text: string }`. With no capture it succeeds with empty text. A failure returns an error response.

Bundled clients allow 600 seconds for both dictation commands: start may need to download and load a cold speech model, and stop may need to finish a slow local or cloud transcription flush. The TypeScript `RpcClient.dictationStart(captureId, timeoutMs)` and `RpcClient.dictationStop(timeoutMs)` accept caller-selected deadlines in milliseconds. A client timeout only stops waiting; it does not cancel the server operation. Send `dictation_stop` (or call `dictationStop()`) to cancel a pending start or stop an active capture, and keep the `dictation_end` subscription active to receive a flush result that arrives after a request deadline.

Stop can be sent while start is pending: it cancels the start, waits for the
microphone to close, and causes the pending start to fail. The terminal frame
may arrive before either response, so subscribe before starting and correlate
by `captureId` rather than response order.

These unsolicited frames bypass `set_event_filter`:

- `{ type: "dictation_state", captureId, state: "starting" | "recording" | "transcribing" }`
- `{ type: "dictation_transcript", captureId, text }` — full accumulated preview; replace the prior preview for this capture rather than appending it.
- `{ type: "dictation_end", captureId, text, error? }` — exactly one terminal frame for a started capture, with its accumulated result and an optional error. The stop result and terminal frame describe the same text; insert it only once into the draft that initiated the capture.

Session changes stop and flush dictation before changing sessions, including
extension-initiated transitions. A transcription failure is reported in the
terminal frame but does not veto the session change once capture has been
released. On stdin EOF, RPC output failure, or process shutdown, active capture
is disposed and the microphone is closed without waiting for transcription.

## Host URI Sub-Protocol

RPC hosts can also own custom URL schemes (virtual files). After
`set_host_uri_schemes`, every read of `<scheme>://…` and write of
`<scheme>://…` (when registered as `writable`) is bounced back to the host
over the same transport.

### Outbound request

When a session tool resolves a host-owned URL, RPC mode emits:

```json
{
	"type": "host_uri_request",
	"id": "uri_1",
	"operation": "read",
	"url": "db://users/42"
}
```

Writes look the same with `"operation": "write"` and an additional
`"content": "..."` field carrying the full replacement text.

If the request is later aborted (caller cancels, session ends), RPC mode
emits:

```json
{
	"type": "host_uri_cancel",
	"id": "uri_cancel_1",
	"targetId": "uri_1"
}
```

### Inbound result

For successful reads:

```json
{
	"type": "host_uri_result",
	"id": "uri_1",
	"content": "id=42\nname=Alice\n",
	"contentType": "text/plain",
	"notes": ["fresh from cache"],
	"immutable": false
}
```

For successful writes, omit content:

```json
{ "type": "host_uri_result", "id": "uri_1" }
```

To reject the request, set `isError: true` and either populate `error` with
a message or fall back to `content` for textual error surfacing:

```json
{
	"type": "host_uri_result",
	"id": "uri_1",
	"isError": true,
	"error": "row 42 not found"
}
```

### Constraints

- The agent's `edit` tool does not target host URIs. Hosts that want to
  mutate virtual files expose `write` and let the model use the `write` tool
  with replacement content.
- Schemes are global to the process; `set_host_uri_schemes` replaces the
  previous set, unregistering anything not in the new list.
- Schemes are normalized to lowercase before registration.
- Send `content` for successful reads; the current bridge treats an omitted
  value as an empty string. `contentType` defaults to `text/plain` and its
  declared values are `"text/plain"`, `"text/markdown"`, or `"application/json"`.
  A result-level `immutable` overrides the registered scheme's value for that read.
