# RPC Event Stream Schema

Back to [rpc](./rpc.md).

## Event Stream Schema

RPC mode forwards `AgentSessionEvent` objects from `AgentSession.subscribe(...)`.

Common event types:

- `agent_start`, `agent_end`
- `turn_start`, `turn_end`
- `message_start`, `message_update`, `message_end`
- `tool_execution_start`, `tool_execution_update`, `tool_stream_update`, `tool_execution_end`
- `auto_compaction_start`, `auto_compaction_end`, `manual_compaction_start`, `manual_compaction_end`
- `auto_retry_start`, `auto_retry_end`
- `cache_warming_start`, `cache_warming_end`
- `retry_fallback_applied`, `retry_fallback_succeeded`
- `model_changed`, `thinking_level_changed`, `config_warnings_changed`
- `advisor_cost_changed`, `advisor_yielded`
- `ttsr_triggered` (rule injection)
- `todo_reminder`, `todo_auto_clear`
- `irc_message`, `notice`, `goal_updated`
- `queue_update`

### `queue_update` event

```json
{ "type": "queue_update", "steering": ["Use the existing parser"], "followUp": [] }
```

Emitted whenever the displayable steering/follow-up queue changes: a `steer`,
`follow_up`, or queued `prompt` adds to it; delivery into the transcript,
`remove_queued_message`, an abort that drops in-flight queued messages,
or a session switch removes from or clears it. The server coalesces this
against the last value sent — a mutation that leaves the snapshot unchanged
(for example, an agent-authored aside that never renders as a chip) never
re-emits. `steering`/`followUp` mirror `get_state`'s `queuedMessages` field and
carry the queue-chip text accepted by `remove_queued_message` while the message
is still pending. Live-steered messages stay listed until recorded in the
transcript, even after they cease to be removable. Render the queue from this
event rather than tracking chips independently, and treat removal replies as
confirmation of a change rather than independent queue state.

Extension runner errors are emitted separately as:

```json
{
	"type": "extension_error",
	"extensionPath": "...",
	"event": "...",
	"error": "..."
}
```

`message_update` includes streaming deltas in `assistantMessageEvent` (text/thinking/toolcall deltas).

`message_start`, `message_update`, and `message_end` carry a `messageId` string assigned by RPC mode. One message keeps the same id from its start through every update to its end; ids are unique within the process. Records injected mid-stream (advisor cards, IRC messages) get their own id and do not disturb the id of the reply streaming around them.

`set_event_filter` restricts which session event frames are written: pass the event `type` strings to forward, or `null` to forward everything (the default). The response echoes the active selection as `{ events, messageUpdates }`. The filter applies to all events emitted through the session subscription, not just the common types listed above; every other outbound category (responses, `prompt_result`, `session_settled`, extension UI and host tool/URI requests, `extension_error`, `available_commands_update`, subagent frames, side-question frames, builtin slash-command side channels, and session-persistence and `btw-history` `notice` frames) is unaffected by this filter. Hosts that fail closed on unknown event kinds can pin the set they understand here instead of breaking when Zeta adds an event.

The optional `messageUpdates: "delta"` projects only `message_update` frames to `{ type: "message_update", messageId, message: { role }, assistantMessageEvent }`: `assistantMessageEvent.partial` is omitted, while all other event fields (including subtype, `delta`, and `contentIndex`) are preserved, and enough is added to rebuild the message client-side. `text_start`, `thinking_start`, and `toolcall_start` carry `block`: the shell of the content block at `contentIndex`, with its streamed content emptied (`text` and `thinking` are `""`, a tool call's `arguments` are `{}`; its `id`, `name`, and other metadata are kept), so the deltas that follow always apply from empty. The server snapshots a block when it handles the event, not when the model emitted it, so a start's snapshot can already hold text that a later delta delivers; hence the emptying. `text_end` and `thinking_end` keep `content` and add `block`: the same block without its text, so its signature and other metadata (`textSignature`, `thinkingSignature`, ...) are available; rebuild the block as `{ ...block, text: content }` or `{ ...block, thinking: content }`. `image_end` carries the whole image as `content` and `toolcall_end` the whole tool call as `toolCall`; each is the block at `contentIndex`. A `start` (a restart of the streaming message within a turn) carries `message`: the whole message to restart from; that snapshot can likewise be ahead of the deltas that follow, so treat each block's `*_end` as authoritative for its final content. `text_delta` and `thinking_delta` carry the text to append to the block at `contentIndex`; `toolcall_delta` carries a fragment of the tool call's arguments JSON, and the arguments are complete only in `toolcall_end`'s `toolCall`. Rebuilding covers the message's `content`: `usage`, `responseId`, `stopReason`, and the other message fields arrive only in `message_end`. `message_start`, `message_end`, and all other frames are unchanged; `message_end` still carries the full message and is authoritative: it can differ from the rebuilt content, for example when inline-edit recovery lifts edit payload text out of a text block and synthesizes an `edit` tool call just before it. Block kinds with no start event also arrive only in full there. Hosts must still accept chunked protocol-v2 frames for large blocks and full messages. Switching modes mid-message does not change its `messageId`. The projection applies to the session's own frames only: `subagent_event` payloads forwarded under `set_subagent_subscription` level `"events"` keep their full `message_update` snapshots.

Each command replaces the whole filter state: omitting `messageUpdates` resets it to `"full"`, the default, which retains the original full snapshots. An invalid `events` shape (anything other than `null` or an array of non-empty strings), or a mode other than `"full"` or `"delta"`, returns an error without changing either setting. Event names are not checked against a fixed catalog; unknown non-empty names are accepted. Projection works in protocol v1 and v2, including with `events: null`. Detect support from the echoed `data.messageUpdates` field: older servers ignore the option and do not echo it. This opt-in is raw-protocol only; the TypeScript `RpcClient` and Python client keep their full-message listener contracts.

`agent_end` has this session-level shape (in addition to optional telemetry fields):

```ts
{
  type: "agent_end";
  messages: AgentMessage[];
  isTerminal?: boolean;
  yielded?: boolean;
  awaitingAsyncWork?: boolean;
}
```

`yielded` is `true` when the agent finished its turn: the end is terminal, or the session resumes only for queued input or background-job results. It is `false` while the agent continues its own work (retry, compaction continuation, stop-time reminders). Frames from older runtimes omit it; treat those as yielded only when terminal.

`isTerminal: false` means the run goes on: a continuation, queued input or
outside work resumes it. `awaitingAsyncWork: true` identifies a non-terminal end
whose only possible resume is outside work: a background-job result, a message
from a child agent still running, or a queued peer message. Every run ends with
exactly one terminal `agent_end`, also when that outside work goes away without
resuming it (a cancelled job, a child that finishes without writing back). The
optional fields keep older frames terminal-compatible when `isTerminal` is
absent. Use `yielded` for a prompt's yield and `session_settled` for quiescence.

### Progress events

These events report work the host should show as a thread notice. RPC mode
always forwards them, subject only to `set_event_filter`.
Servers that predate `manual_compaction_start` and `manual_compaction_end`
report a manual compaction only through the `compact` response.

| Event                                          | When                                                                                                                               | Payload                                                                                                                                        |
| ---------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `manual_compaction_start`                      | A manual compaction began: the `compact` command, `/compact`, or an extension's `ctx.compact()`. The live turn is already aborted. | `mode?`: the `/compact <mode>` subcommand                                                                                                      |
| `manual_compaction_end`                        | That compaction ended.                                                                                                             | `aborted`, and one of: `result` (committed), `skipped: true` with `errorMessage` (nothing to compact), or `errorMessage` (failed or cancelled) |
| `auto_compaction_start`, `auto_compaction_end` | An automatic compaction (threshold, overflow, idle, incomplete response) began or ended. Never sent for a manual compaction.       | `reason`, `action`; `result?`, `aborted`, `willRetry`, `errorMessage?`, `skipped?`                                                             |
| `retry_fallback_applied`                       | A retryable failure switched the session to the next model of a `retry.fallbackChains` chain.                                      | `from`, `to` (model selectors), `role`, `reason?` (the error)                                                                                  |
| `retry_fallback_succeeded`                     | The fallback model answered.                                                                                                       | `model`, `role`                                                                                                                                |
| `ttsr_triggered`                               | Rule injection: a TTSR rule matched the streamed output and its text was injected into the conversation.                           | `rules`: each rule object carries at least `name`, `path`, and `content`                                                                       |
| `goal_updated`                                 | Goal mode changed, through the `goal` command or the agent's `goal` tool.                                                          | `goal` (or `null`), `state?`                                                                                                                   |

Every manual compaction sends exactly one start/end pair. When a configured
method fails and the next one is tried, the fallback stays inside the same pair.
A `compact` call refused before it starts (another compaction is running, or
`/compact <mode>` was given focus text it does not take) sends no pair.

```json
{ "type": "manual_compaction_start" }
{ "type": "manual_compaction_end", "aborted": false, "result": { "summary": "…", "firstKeptEntryId": "…", "tokensBefore": 48210, "details": {} } }
{ "type": "manual_compaction_end", "aborted": false, "skipped": true, "errorMessage": "Already compacted" }
{ "type": "retry_fallback_applied", "from": "anthropic/claude-sonnet-4-5:high", "to": "openai/gpt-4o-mini", "role": "default", "reason": "Request failed: overloaded_error: provider returned error 503" }
{ "type": "ttsr_triggered", "rules": [{ "name": "no-forbidden", "path": "/repo/.zeta/rules/no-forbidden.md", "content": "Never write the forbidden word." }] }
```

### Cache warming events

Each refresh handed to the provider stream emits one start and one matching end
(a session disposed mid-refresh emits no end).
Decisions that send no refresh (stop, or bridging the wait with compaction) emit
neither. These are
session events, so **both types must be listed in `set_event_filter` when a filter
is active** to observe complete refresh lifecycles:

```ts
{
  type: "cache_warming_start";
  phase: "streaming" | "idle";
  method: "prewarm" | "replay"; // max_tokens 0 pre-warm, or a one-token replay
  provider: string;
  model: string; // model id
}
{
  type: "cache_warming_end";
  phase: "streaming" | "idle"; // same phase as the matching start
  method: "prewarm" | "replay"; // same method as the matching start
  provider: string;
  model: string;
  outcome: "hit" | "miss" | "error" | "aborted";
  usage?: Usage;
  warmingStopReason?: string;
}
```

- `hit`: the refresh read cached tokens without writing a new cache entry.
- `miss`: it read no cached tokens or wrote cache tokens; warming stops.
- `error`: no response was available or the response reported an error; warming stops, except that
  a `prewarm` the endpoint rejects (HTTP 400) is followed by a `replay` start/end pair in the same
  slot, and the model is replayed for the rest of the session.
- `aborted`: the run was cancelled or replaced while the refresh was in flight.

`usage` is present only when the refresh was recorded as a `model_usage` entry
(`purpose: "cache-warm"`, or `"cache-warm:extension-override"` when an extension
forced it). This includes paid misses, errors, and `aborted` refreshes the
provider had already accepted (usage reported before the cancellation); an
abort before the provider responded has no usage. Summing `usage.cost.total`
attributes the warming costs already included in `get_session_stats`, rather
than adding another charge.

These events are ordinary session events, so `--mode json` output includes them
as well.

`warmingStopReason` explains why warming stopped because of or during the
refresh, for example `"refresh missed the cache"`, `"refresh failed"`,
`"cache warming disabled"`, or `"conversation context changed"`. It is absent
when warming continues: the refresh rescheduled, or a new request replaced the
run.

### Available commands

`get_available_commands` returns `{ commands }`, and the same array is pushed
in `available_commands_update` frames at startup and after command metadata
changes. Each command has `name`, `source`, and optional `aliases`,
`description`, `input.hint`, and `subcommands`.

Command discovery is intentionally a Zeta dialect: Pi's `get_commands` (a
`RpcSlashCommand[]` projection over extensions → prompt templates → skills) is
not served because Zeta's richer catalog (builtins/custom/MCP/file commands,
broader `source` enum, no Pi `sourceInfo`) is not wire-compatible with it.

### Pi-compatible history/tree commands with Zeta-native entry payloads

The commands and reconciliation semantics below are Pi-compatible, but the
returned `SessionEntry` payload union is Zeta-native, not wire-identical to
Pi. Concretely: Pi `model_change` carries `provider` + `modelId` while Zeta
carries a combined `model` plus role/fallback metadata; Pi uses a `usage`
entry where Zeta uses `model_usage`; and Zeta has additional entry types (for
example service-tier, title, mode, credential, and reset records). A
permissive client that consumes the common structural subset
(`id`/`parentId` plus message entries) can share one durable-history
algorithm across both, while a strict Pi `SessionEntry` decoder cannot assume
identical payloads.

`get_entries` reads the canonical append-history (not the active branch only)
and returns `{ entries, leafId }`. Without `since` it returns all entries in
append order; with `since` it returns entries strictly after the matching
durable entry id. An unknown `since` fails explicitly with
`code: "unknown_since"`. `get_tree` returns the raw session tree as
`{ tree, leafId }` straight from `SessionManager`, not a UI projection.

`get_available_thinking_levels` returns `{ levels }`: the selectable levels
for the live model with `"off"` first (it is accepted by
`set_thinking_level` but excluded from the effort-only model helper). Zeta-only
`auto`/`inherit` selectors are intentionally omitted from discovery.

Lifecycle stays Zeta: `agent_end` carries `isTerminal`, `yielded`, and optional
`awaitingAsyncWork`; `prompt_result` correlates prompt completion and
`session_settled` reports quiescence. There is no Pi `agent_settled` frame.
These, `agentInvoked`, `open_session`, `set_event_filter`, `messageId`, `ready`,
negotiation, chunking, host tools, and subagents are Zeta extensions a
Pi-family adapter must dialect around.

### Subagent subscriptions

Subagent forwarding defaults to `"off"`. `set_subagent_subscription` selects:

- `"off"`: no forwarded subagent frames
- `"progress"`: lifecycle and progress frames
- `"events"`: lifecycle, progress, and full subagent event frames

`get_subagents` returns the registry snapshot sorted by subagent index and id.
`get_subagent_messages` selects a transcript by `subagentId` or a registered
`sessionFile` (`subagentId` takes precedence); arbitrary file paths are rejected.
`fromByte` supports incremental reads, defaults to zero, and is clamped to a
non-negative integer. Non-finite values fail. The result contains `sessionFile`,
`fromByte`, `nextByte`, `reset`, raw transcript `entries`, and `messages` from
message entries. Only complete newline-terminated records are consumed; reuse
`nextByte` on the next request. A missing transcript returns empty arrays.
If `fromByte` exceeds the current file size, reading restarts at byte zero and
reports `reset: true`.

### Cancelling subagents

`cancel_subagent` hard-kills one subagent currently listed by `get_subagents`
(foreground or background, at any nesting depth) without aborting the parent
turn. It uses the same path as the Agent Hub kill: the subagent's live turn is
aborted and its registry entry becomes an `aborted` tombstone, so the owning
`task` call settles with an aborted result. The kill stops the subagent without
discarding it: a later `write agent://<id>` message or Agent Hub revive brings it
back from its transcript.
When `set_subagent_subscription` is `"progress"` or `"events"`, a
`subagent_lifecycle` frame with `status: "aborted"` follows.

```json
{ "id": "req_1", "type": "cancel_subagent", "subagentId": "OmpWorker" }
{ "id": "req_1", "type": "response", "command": "cancel_subagent", "success": true, "data": { "cancelled": true } }
```

`cancelled` is `false` when the id is not a running subagent of this session:
unknown, another session's same-name agent, finished (including a subagent
whose result the parent already accepted, even before its terminal lifecycle
frame), or already cancelled, so hosts can treat it as idempotent. If the
`aborted` tombstone cannot be persisted, the subagent is still aborted and
disposed, and the command returns an error response with the write failure.

### Steering subagents

`steer_subagent` sends a message to a running subagent as its user, the same
way Agent Hub chat does: a mid-turn subagent is steered at its next step
boundary, and one between turns starts its next turn. The message is recorded
in the subagent's own transcript; it is not attributed to the parent agent,
and the parent sees only the subagent's eventual result. Isolated (worktree)
subagents run in-process and are steered the same way.

```json
{ "id": "req_1", "type": "steer_subagent", "subagentId": "OmpWorker", "message": "Drop the glob, keep the direct path." }
{ "id": "req_1", "type": "response", "command": "steer_subagent", "success": true }
```

The response arrives once the message is accepted: queued into the running
turn, or the subagent's new turn started. It does not wait for the turn to
finish. Like `prompt`, the command starts in queue order but waits for
acceptance in the background, so later commands (including `abort`) are not
held behind it. As in Agent Hub chat (not RPC `steer`), the message goes
through the subagent's `prompt()`: extension, custom and file slash commands
run and prompt templates expand.

Failure responses:

- missing/empty `subagentId` or blank `message` → validation error
- `subagentId` not currently listed as running by `get_subagents` (unknown,
  finished, already cancelled, another session's agent, or one whose result
  the parent already accepted) → `error: "Subagent not running: <id>"`
- the subagent drops or rejects the message before accepting it (for example
  an abort or a usage-limit preflight denial lands first) →
  `error: "Subagent refused the message: <reason>"`

### Side questions (`/btw`)

`btw` asks the TUI's `/btw` side question: one ephemeral model turn over the
current session's context (including a turn still streaming), answered as
text with no tool use. The question and answer are never added to the
transcript; they are checkpointed in the session's BTW history sidecar, which
the TUI `/btw` history reads too. With `recordId`, the question is a follow-up
in that topic and its earlier turns are replayed as context.

```ts
type BtwStatus = "running" | "complete" | "cancelled" | "error" | "interrupted";
interface BtwHistoryTurn {
	question: string;
	answer: string;
	status: BtwStatus;
	createdAt: number;
	updatedAt: number;
	error?: string;
}
interface BtwHistoryRecord extends BtwHistoryTurn {
	id: string;
	leafId: string | null;
	followUps?: BtwHistoryTurn[];
}
```

A record's latest turn is its last follow-up, else the record itself.
`interrupted` marks a turn whose process died while it ran.

```json
{ "id": "req_1", "type": "btw", "question": "why does this test need a lock?" }
{ "type": "btw_record", "record": { "id": "1596…", "question": "why does this test need a lock?", "answer": "", "status": "running", "leafId": "a1b2c3d4", … } }
{ "id": "req_1", "type": "response", "command": "btw", "success": true, "data": { "record": { … } } }
{ "type": "btw_delta", "recordId": "1596…", "delta": "Two workers " }
{ "type": "btw_record", "record": { "id": "1596…", "answer": "Two workers …", "status": "complete", … } }
```

The `btw_record` frame for the started turn and then the response arrive once
the question is checkpointed as running; the turn starts only after that, so
every `btw_delta` and later `btw_record` follows the response. A `btw_record`
frame carries the full record at every lifecycle change (started, complete,
cancelled, error); the last one for an id wins. The frame that completes a
turn also carries `answerArtifact` — a path-free `{ url, format, source,
createdAt, size, title?, question? }` summary of the Markdown workspace answer
the Runtime persisted under `.zeta/answer/`; the file itself stays on the host
and is read through the workspace answer API. Side questions run beside the
main agent: they neither wait for nor block a running prompt.

One side question runs at a time per session. `btw_cancel` bypasses the
command queue and cancels the running question, or a `btw` still starting
(which then fails), only if it is topic `recordId` when given. It answers
`cancelled: false` when nothing matching is running, including for a `btw`
still queued behind other commands. `new_session`, `switch_session`,
`branch`, `fork`, `open_session`, extension-initiated session changes and shutdown
cancel a running question and wait for its checkpoint first, even if the
change is then vetoed.

`get_btw_history` lists the current session's records newest first; a running
record carries its partial answer, so a host that reconnects can rebuild its
view. While nothing runs it re-reads the history from disk, so topics the TUI
added are listed and can take follow-ups; a topic another process is still
answering reads as `interrupted`. The list is not paged: a history larger than
the transport limit fails like any oversized response (protocol v2 chunks it).

Failure responses for `btw`:

- blank `question`
- another side question is still running or starting
- `recordId` is unknown
- no active model
- the history cannot be saved (including a topic another process still holds)
- cancelled by `btw_cancel` or a session change before it started

A checkpoint that fails after the response is reported as a
`{ type: "notice", level: "error", source: "btw-history", message }` frame.
The answer is kept in memory: the next `btw` and every session change retry
it first, and while it still cannot be saved they fail with
`/btw history could not be saved: …` and the session stays where it is. At
shutdown the process exits anyway and reports the loss as another such notice.
If the retry finds the topic deleted or rewritten on disk (for example by
another process), it can never succeed: the answer is reported lost as another
such notice and dropped, and the `btw` or session change proceeds.
