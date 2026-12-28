# channel_send

> Push a message and/or a local file to the remote IM channel (WeChat / Feishu / Telegram / Discord / QQ / Slack) the user talks to through `zetacode serve`. The agent decides what is worth forwarding; working-tool output is never sent automatically.

## Source
- Entry: `packages/coding-agent/src/tools/channel-send.ts`
- Model-facing prompt: `packages/coding-agent/src/prompts/tools/channel-send.md`

## Registration / Visibility
- Built-in tool (`channel_send`), registered when the session runs under `zetacode serve` with a `channelSend` hook and `channels.enabled` is not `false`.
- Rejected in plain CLI sessions (`isToolAllowed` returns `false` when `ToolSession.channelSend` is undefined).

## Inputs

| Field | Type | Required | Description |
|---|---|---:|---|
| `text` | `string` | No* | Message body to send; caption/comment when `file` is also present. |
| `file` | `string` | No* | Local path of a file to attach. Relative paths resolve against the session cwd. Regular files only; directories, missing files, and files over the 100 MiB channel attachment limit are rejected. |
| `name` | `string` | No | Recipient-visible filename override. Requires `file`; defaults to the file's basename. MIME type is inferred best-effort from the final filename. |
| `to` | `string` | No | Target peer identifier (WeChat user id / Feishu open_id / Telegram chat_id / Discord channel id / QQ group or user id / Slack channel or DM id). Defaults to the current turn's origin chat (the user who sent the message being answered). Explicit peers must be allowed by the instance allowlist (`allow.peers` or `allow.mode: "all"`) or bound in `remote.imBindings`. |
| `instance` | `string` | No | Exact channel instance id. Use it to choose one bot when several run on the same platform. Defaults to the current turn's origin instance. |
| `channel` | `"wechat" \| "feishu" \| "telegram" \| "discord" \| "qq" \| "slack"` | No | Platform selector. Defaults to the current turn's origin platform. |

\* At least one of `text` or `file` is required. `name` is only valid together with `file`.

### Outbound file support

| Platform | `sendFile` implementation |
|---|---|
| QQ (`qq`, OneBot v11) | Standard OneBot v11 `file` segment with `base64://` data and `name`; optional caption is sent as a following `text` segment. Serialized through the per-peer send queue. |
| Feishu (`feishu`) | `im.file.create` upload (`file_type: "stream"`) followed by an `im.message.create` `msg_type: "file"` message carrying `file_key`; optional caption is a follow-up text message. |
| Telegram (`telegram`) | Multipart `sendDocument` with the document blob (filename + MIME) and optional `caption`. |
| Discord (`discord`) | Existing multipart message upload (caption in `content`). |
| Slack (`slack`) | Existing external upload flow (`initial_comment` caption). |
| WeChat (`wechat`) | Unsupported; fails with an explicit unsupported-file error and never drops the request silently. |

For a Slack instance, configure the bot credential with `zetacode channels login <instance-id> --token xoxb-… --app-token xapp-…` or the browser install `zetacode channels login <instance-id> --oauth` (which also needs the manually minted app-level `xapp-…` token for Socket Mode). The Slack hosted MCP server is a separate agent tool surface, not a `channel_send` target.

## Outputs
- `content[0].type = "text"` — `"Sent."` on success (text, file, or file + caption).
- `isError: true` with an explanatory message when the channel runtime is unavailable, no peer is bound, the target lacks file support, the file cannot be read, or delivery throws.

## Side Effects
- Sends a user-visible message and/or file on the external IM platform. Reads the local file path supplied to `file`; no other local filesystem or process effects.

## Errors
- `channel_send is not available in this session (CLI mode or no channel runtime).`
- `channel_send failed: File not found: …` / `Path is a directory, not a file: …` / `File is too large: …` — invalid `file` input.
- `channel_send failed: channel_send: file attachments are unsupported on this channel runtime` — the runtime wires only text delivery.
- `channel_send failed: Channel instance <id> (<platform>) does not support files (unsupported)` — the resolved adapter has no file sender (e.g. WeChat).
- `No channel or peer bound to this session` — raised when no target can be resolved (no active turn origin and no inbound message yet).
- `channel_send: this turn has <n> IM origins …; pass instance=<id> …` — a turn fed by several instance/chat origins requires an explicit target instead of guessing.
- `channel_send: peer "<peer>" is not bound or allowed for instance "<id>"` — the target is neither in the instance allowlist nor a bound conversation; arbitrary platform ids are refused for every caller (including gateway operators). The gateway route `POST /api/channels/send` applies the same policy and additionally requires a write-scoped credential and the central 2FA write gate.
- `channel_send failed: <reason>` — the underlying channel delivery threw (e.g. WeChat missing `context_token` for the peer, Telegram/Feishu platform API failure).
