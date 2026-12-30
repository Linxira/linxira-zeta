# IM channels from the CLI (`zetacode channels`)

`zetacode channels` manages the WeChat / Feishu / Telegram / Discord / QQ / Slack
bot runtime without a browser and without a running web server. It reads and
writes the same `web.yml` (`~/.zeta/agent/web.yml`) used by `zetacode serve`,
the desktop shell, and the GUI settings page. There is one config source and one
runtime — these are all front-ends onto it.

This page is the CLI/hosting surface. Binding and routing vocabulary is
defined in [agent-modes.md](./agent-modes.md); the chat command grammar is in
[remote-workspaces.md](./remote-workspaces.md).

> **Terminology (2026-12-30):** an IM channel is one capability of a Zeta
> **external source (外部源)**; see the internal
> [external-sources inventory](../document/external-sources.md) for capability and approval boundaries.

## Adapter contract

Every platform implementation is a `ChannelAdapter` registered under one
`ChannelPlatform` in `@linxiraos/pi-channels`. One adapter instance maps to
exactly one bot credential, one `channels.instances[]` entry, and one
`agentProfile`. An instance never routes to a second agent: groups, DMs,
channels, and threads are entrances of that one instance, and a conversation id
is an outbound target rather than an agent selector.

Adapters declare a capability matrix (`dm`, `group`, `thread`, `mentions`,
`replyTo`, `history`, `discovery`, `membershipEvents`). Omitted capabilities
default to `false`, so plugin adapters must opt in explicitly; the runtime and
settings surfaces must not assume a platform feature the adapter did not
declare. Built-in descriptors register through the same registry as plugin
descriptors, and a second registration for one platform is rejected.

The package entry point registers one built-in descriptor for each shipped
platform before any adapter is constructed:

| Platform | Implementation | dm | group | thread | mentions | replyTo | history | discovery | membershipEvents |
| --- | --- | :-: | :-: | :-: | :-: | :-: | :-: | :-: | :-: |
| `feishu` | Feishu / Lark | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `slack` | Slack Socket Mode | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `discord` | Discord Bot API | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | |
| `telegram` | Telegram Bot API | ✓ | ✓ | | | ✓ | | | |
| `qq` | OneBot v11 | ✓ | ✓ | | | ✓ | | | |
| `wechat` | WeChat iLink | ✓ | | | | | | | |

`startChannels` no longer owns a per-platform construction switch: it resolves
`getChannelAdapter(instance.platform)` and calls the descriptor's `create` with
the instance, inbound handler, attachment inbox, and optional QR/membership
callbacks. Credential validation, Feishu domain/group policy, and OneBot
forward/reverse requirements live in those built-in factories. The
`createAdapter` option on `startChannels` remains a host/test seam and wins over
the registry.

A platform has exactly one registered implementation. Registering a second
descriptor for the same platform, including a plugin that targets a built-in
platform, throws and names the existing descriptor; plugins cannot replace a
built-in silently. `listChannelAdapters()` returns the registered descriptors
in registration order for status and settings surfaces that already need the
list; ordinary runtime construction pays only for one registry lookup.

Feishu, Slack, and Discord are the reference adapters. Feishu exposes bot
identity (`/bot/v3/info`), groups from `GET /im/v1/chats`, group metadata, and
bot join/leave events. Slack exposes bot identity (`auth.test`), channels from
`conversations.list`, DMs/group DMs from `users.conversations`, and bot
join/leave membership events (`member_joined_channel` /
`member_left_channel`). Discord exposes bot identity (`/users/@me`), cached
guild channels and threads, and distinguishes a 1:1 DM from a group DM. Feishu
p2p chats are not in its group-list endpoint; they are discovered from the
first inbound event. The platform controls whether a bot may be added to a
group or contacted by an external user; Zeta only records what arrived and
applies its own `allow.mode` (`allowlist`, the default, or `all`).

DM classification is explicit: only Feishu `p2p` (or `private`), Telegram
`private`, and Discord channel type 1 are treated as `dm` and resolve the
private-DM memory scope. A missing/unknown chat type, a Discord type-3 group
DM, or a failed Discord channel lookup is non-private: it follows the group
mention/reply policy and never resolves a private-DM scope. Discord caches
`READY.private_channels` (including type-3 group DMs) so classification does
not depend on a REST lookup.

`GET /api/channels/instances/<id>/conversations` reads the live adapter's
identity and discovered entrances when the instance is running. A stopped
instance returns `409`; an adapter without discovery returns an empty list with
`supported: false`. Discovery reads the adapter that the hosting process
already runs:

```json
{
	"instanceId": "fs-main",
	"supported": true,
	"identity": { "id": "ou-bot", "idType": "open_id", "isBot": true, "name": "Zeta" },
	"conversations": [
		{ "id": "oc-group-1", "kind": "group", "title": "Engineering", "external": false }
	]
}
```

There is intentionally no `zetacode channels discover` CLI action: a separate
CLI process has no live adapter, and starting one there would open a second
platform connection. Use the HTTP route against the running `serve`/desktop
host, or the settings UI that already displays discovered entrances.

Inbound messages carry the cached conversation name as `chatName` (and
`chatExternal` when the platform reports an external/guest chat). Feishu fills
these from `listConversations()` and bot-added events; Discord reuses the
channel or thread name it already cached. An absent name only means the raw
chat id stays the display label: adapters never add a per-message network call
just to name a chat. The model sees `chat "Engineering" (oc-group-1)` in its IM
envelope, and the same `chatName`/`chatExternal` fields are stored on the
durable transcript entry.

## Agent profiles and presets

`imAgents[]` profiles are enforced when the bot session is created; they are
not metadata-only:

- `tools.preset` expands when `tools.builtin` is empty. A non-empty
  `tools.builtin` is the operator's explicit allowlist and is never widened by
  the preset.
  - `read-only-chat`: `read`, `web_search`, plus `present` when enabled.
  - `roleplay`: `read`, `write`, `edit`, `bash`, `web_search`, `eval`, plus
    `present` when enabled and `im_control` / `channel_send` / `workspace_run`
    when the runtime exposes and permits them.
  - `companion`: the broad assistant set (including task/glob/memory tools and
    the legacy migrated tools) limited to built-ins registered in the runtime.
- `extensions`, `customTools`, `mcpServers`, `mcpTools`, `skills`, and `commands`
  are allowlists: `[]` means none. `mcpServers: []` connects no MCP server.
  `tools.disabled` remains absolute and always subtracts from the profile.
- `persona` (`file` / `inline` / `workspace`) is applied to the session. An
  explicit persona replaces the default-workspace persona block to avoid
  duplication; `workspace` mode keeps loading `PERSONA.md` as before.
- `approvalMode` is applied as a session-local `tools.approvalMode` overlay and
  never mutates the caller's settings.
- `channel_send` / `workspace_run` are available only when the session has the
  matching host hook and `channels.enabled` is not `false`. Outbound file
  support follows the channel adapter capability (`supportsFiles`/`sendFile`).

## IM command permission levels

Every message beginning with `!` is a standalone IM command. The host computes
the sender's permission level from `channels.instances[].permissions`
(`owners` = 服主级, `admins` = 管理员级) and the adapter-reported sender id;
adapters never grant permission themselves.

| Level | Name | Typical commands |
| --- | --- | --- |
| 1 | 大众级 (member) | `!help` / `!commands`, `!hello`, `!ping`, `!version`, `!status`, `!lang`, `!roleplay status` |
| 2 | 管理员级 (admin) | `!roleplay` / `!roleplay off`, `!model`, `!session`, `!new`, `!stop` / `!abort`, `!work`, `!plan`, `!draft`, workspace/agent read/switch commands |
| 3 | 服主级 (owner) | `!正文!` direct relay to the main agent, `!agent use`, workspace open/create/close/rename/bind/unbind |
| 4 | 系统级 (system) | Host-only; never accepted from external IM input |

`!正文!` (outer exclamation marks, non-empty inner body) is checked before the
normal command parser, strips the outer marks, and delivers the body directly
to the main agent, bypassing any bound workspace, bot session, or roleplay
child. Unknown `!` commands require at least admin and are delivered to the
main agent rather than falling through to a bound route. Unauthorized commands
receive a permission-denied reply and never start a turn. `!reset`, `!clear`, `!bind`, and `!chat` are deliberately not IM commands; the router replies with the safe alternative (`!new`, `!workspace bind`, `!session project`, `!roleplay`).

The roleplay child (ADR-0238) is separate from the main agent: `/roleplay`
keeps the main agent as the coding/control owner with its full toolset and
relays ordinary prose to a chat-surface child; `/roleplay off` closes it.

## Local configuration and credentials

Each account is a separate `channels.instances` entry with its own note,
credentials, allowlist and reconnect tokens. Instance and chat-binding patches
read the latest file while holding the configuration lock; concurrent writers
patching different accounts or fields preserve each other's changes. Whole-array
replacements remain replacements. Masked form saves resolve unchanged secrets
against the latest stored values under that same lock.

Two enabled instances in one `web.yml` cannot name the same external bot
account: validation rejects duplicate enabled credentials by platform account
identity (Telegram/Discord bot token, Slack bot token, Feishu app id, WeChat bot
token, QQ endpoint/self id). A disabled row with the same credential is allowed
as a staged replacement. Across separate config files, profiles, or config roots,
ownership is enforced at runtime by one machine-wide lease per credential
fingerprint under the machine run directory (`<config root>/run/channel-accounts`,
or the XDG state dir equivalent); a second process/instance refuses to start
that account and its status names the live holder. The per-config-root
`channels.lock` remains the runtime status/lifecycle record and does not by
itself prevent cross-config-root double-polling.

IM credentials and reconnect tokens are **plaintext on disk** in `web.yml`.
Atomic writes and legacy-migration backups use POSIX mode `0600`. On Windows,
protection depends on inherited directory ACLs; this does not establish an
exclusive per-file ACL or encryption. API configuration/status reads mask
credential values and reconnect tokens, but anyone able to read the file or
its backups can read the secrets. Protect the agent directory and backups with
OS access controls, and rotate platform credentials after suspected disclosure.
There is no automatic migration into the provider credential vault.

## Explicit shared conversations

`remote.imBindings` is the chat → conversation registry. One channel instance
is one bot credential and must use that instance's `agentProfile`; several chat
bindings of one bot are entrances of the same agent, never different agents.
The first inbound message on an unbound chat is an auto-entrance: it creates
that chat's binding from the instance's `agentProfile` and target, then
materializes one conversation for the entrance. Repeating from the same
chat/thread/sender reuses the same binding and conversation. A different group,
channel, or thread is a new entrance of the same profile with its own
conversation; it never becomes a second agent identity or inherits another
entrance's transcript. The instance profile is the only agent identity in that
path.
Several instances of one platform may belong to one agent. Several bindings may
name the same `sessionId` only when they also name the same typed target,
`agentProfileId` and explicit model override; that is an explicit shared Agent
conversation with one transcript. The validator rejects a conflicting
target/profile/model instead of rebinding or forking it. Distinct session ids
never merge because their profiles match.

Conversations may be attached from an existing TUI/Web/main transcript:
`POST /api/im/conversations/attach` records the same file and its canonical
header id, without copying or rewriting the transcript. IM origin is stamped
only when the conversation starts for an IM delivery. A live non-IM writer (or
another process holding the session writer lease) is refused until it closes.

Inbound messages remain `role: user` with immutable per-message platform,
instance, chat/thread/sender and route metadata. Replies correlate to the
message that woke the turn, so a delayed answer goes back to its originating
entrance even when another entrance queued a message later. The outbound sink
receives the originating platform message id (`replyToMessageId`) and thread id
(`threadId`) when known; adapters that support reply refs/topics use them, and
adapters without thread support keep the chat target rather than inventing one.
Unbinding or editing one entrance leaves sibling entrances and the transcript
intact.

### TUI quick bind

`/im bind` (also `/channels bind`) is the thin TUI shortcut over the same
persisted API. Bare `/im bind` lists eligible main / direct long-term child
conversations plus the configured bot instances and Agent Profiles without
writing anything. Pass `--chat <chat-id>` to bind; the target defaults to the
current session conversation or can be explicit with
`--conversation <id|name|#n>` or `--agent <id|name>`, with optional
`--instance <id>`, `--profile <id>`, `--role answer|mention|observe`,
`--thread <id>`, `--user <id>` and `--room main|team|mains`. Existing bindings
for the same instance/chat/thread/sender are updated in place (preserving the
binding id, room/language and any room delivery target) instead of duplicated.
The shortcut reads `GET /api/im/conversations` and writes through
`POST /api/im/conversations/attach` + `PUT /api/im/bindings` via the same
runtime settings client as the settings page: no new route, store, scheduler or
startup auto-binding. Bare `/im` / `/channels` still opens the full IM runtime
settings page, and standalone `zeta` keeps the ADR-0139 serve discovery rules.

Sharing is a trust expansion: every entrance to one conversation can read the
others' history. Use different conversations when isolation is required. See
[ADR-0061](../document/adr/0061-explicit-shared-im-conversation.md) and the
[IM runtime UI](./im-runtime-ui.md).

## Status

| Area                                 | Status                        | Where it stands                                                                                                                                                                                                                                                                                                                                                          |
| ------------------------------------ | ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| WeChat / Feishu / Telegram adapters  | **IMPLEMENTED**               | Real server adapters in `packages/channels/src/{wechat,feishu,telegram}.ts`, hosted by the CLI/TUI session and `zetacode serve` from one runtime. The desktop shell and GUI settings page read/write the same `web.yml`. Feishu and Telegram support outbound file delivery (`sendFile`); WeChat does not.                                                                                                                                                 |
| Slack adapter                        | **IMPLEMENTED**               | Official Slack Web API + Socket Mode in `packages/channels/src/slack.ts`: DM/group/channel/thread, mention/reply gate, thread context + bounded channel history, attachments, discovery, bot membership, file upload, dedupe/own-bot filtering and reconnect; plus the OAuth v2 installed-app browser login (`channels login <id> --oauth`). See [Slack](#slack).                                         |
| Slack hosted MCP binding             | **IMPLEMENTED (CONFIG + OAUTH)** | Hosted `https://mcp.slack.com/mcp` OAuth user-token configuration through the existing MCP config/`/mcp reauth`/`mcp_manage`/CLI surfaces, including explicit Slack endpoints and refresh. Agent tool surface only; it is not an inbound channel listener or IM entrance. See [Slack hosted MCP binding](#hosted-slack-mcp-binding-agent-assisted-not-a-channel-listener). |
| Discord adapter                      | **IMPLEMENTED**               | Official Bot API (Gateway v10 + REST) in `packages/channels/src/discord.ts`: guild channels, threads and DMs, @mention/reply or plain `!` command trigger, bounded one-time history backfill, channel/thread labels, slash `/help` + `/status`, attachments, file upload, split at 2 000 chars, 429 handling, resume/reconnect.                                                                                                                                               |
| QQ adapter (OneBot v11)              | **IMPLEMENTED CODE / OWNER-PAUSED (2026-11-12)** | Generic OneBot v11 client in `packages/channels/src/onebot.ts` is retained unchanged: forward or reverse WebSocket, Bearer token, group/private, images, base64 file segments, `echo` correlation, reconnect and `get_status` health. **No bridge is bundled or auto-installed; there is no official QQ Bot API adapter and no live validation.** Not recommended or supported, and not a release asset; see [ADR-0035](../document/adr/0035-pause-qq-wecom-channels.md). |
| WeCom / 企业微信 adapter             | **NOT IMPLEMENTED / OWNER-PAUSED (2026-11-12)** | No WeCom adapter, callback, long connection, or webhook/group-robot support exists in the tree. Both WeCom interface families require IP/enterprise/developer/user-admission allowlists; Feishu is the existing enterprise channel. See [ADR-0035](../document/adr/0035-pause-qq-wecom-channels.md). |
| TIM adapter                          | **PLANNED** — not implemented | No TIM/Tencent-IM adapter exists in the tree; the WeChat/Feishu/Telegram/Discord/QQ adapters are compiled in, but TIM has no code. |
| Channel + chat → agent target        | **IMPLEMENTED**               | In `serve`, each channel+chat resolves to exactly one target: `!agent use` override, active bot session/project, persisted workspace binding, channel-default workspace, else the relay coordinator (the default-workspace bot). See [Remote Workspaces & IM Relay](./remote-workspaces.md).                                                                             |
| Relay answers only unbound chats     | **IMPLEMENTED**               | The relay coordinator is the fallback; a chat with any project/workspace/agent binding is not answered by the default workspace, and an unopenable binding returns an error instead of falling back.                                                                                                                                                                     |
| Allowlist, dedupe, reply correlation | **IMPLEMENTED**               | `channels.allowedPeers` gate (`packages/channels/src/auth.ts`), durable per-channel message-id dedupe (`seen-store.ts`), and per-message reply correlation (`reply-correlator.ts`) are wired into every host.                                                                                                                                                            |
| Local IM session visibility          | **IMPLEMENTED**               | IM/bot/relay transcripts are stamped with `SessionHeader.origin`. The TUI/Web pages, the resume picker, and `history.list` hide IM conversations by default; the Web pages exposes an explicit **IM / Bot** (`includeIm`) view, and IM rows show the workspace alias or `IM · <channel>` instead of an absolute cwd. See [session origin](./session.md#header-sessionheader). |

The CLI surface (`zetacode channels …`) only inspects, pairs, and configures;
it never hosts the runtime. GUI parity is documented in
[GUI IM channels](./gui-im-channels.md).

```sh
zetacode channels status [--json]
zetacode channels login wechat [--json] [--timeout <seconds>]
zetacode channels login feishu [--app-id <id>] [--app-secret <secret>] [--domain feishu|lark] [--json]
zetacode channels login telegram [--token <bot-token>] [--json]
zetacode channels login discord [--token <bot-token>] [--json]
zetacode channels login qq [--endpoint <ws-url>] [--token <access-token>] [--mode forward|reverse] [--port <n>] [--json]
zetacode channels login slack [--token <xoxb-bot-token>] [--app-token <xapp-app-token>] [--json]
zetacode channels login slack --oauth [--client-id <id>] [--client-secret <secret>] [--redirect-uri <url>] [--scopes <scopes>] [--pkce] [--app-token <xapp-app-token>] [--json]
zetacode channels logout <channel> [--json]
zetacode channels enable <channel> [--json]
zetacode channels disable <channel> [--json]
```

`<channel>` is `wechat`, `feishu`, `telegram`, `discord`, `qq`, or `slack`.

## `status`

Reports, per channel:

| Field            | Meaning                                                                          |
| ---------------- | -------------------------------------------------------------------------------- |
| `enabled`        | `channels.<id>.enabled` in `web.yml`; the next host starts the channel.          |
| `running`        | The channel is live in a hosting process (CLI/TUI session or `serve`).           |
| `configured`     | Required credentials exist (Slack needs both `botToken` and `appToken`). WeChat can still pair by QR when this is false. |
| `boundPeers`     | Distinct chats bound through `remote.sessionMappings` (plus WeChat peer tokens). |
| `workspaceRoute` | The channel's `workspaceRoot` and its registered alias, or `session default`.    |
| `login`          | `qr` for WeChat, `credentials` for Feishu/Telegram.                              |
| `accountHolder`  | Machine-wide owner of this instance's bot credential (`pid`, `host`, `channelInstanceId`, `startedAt`, `sessionId?`, `alive`, `stale`), when a lease exists. |

The human form prints one line per channel. `--json` returns:

```json
{
	"configPath": "/home/me/.zeta/agent/web.yml",
	"runtime": {
		"hosting": true,
		"pid": 4812,
		"host": "cli",
		"startedAt": "2026-10-20T09:12:00.000Z",
		"sessionId": "session-...",
		"channels": ["wechat"],
		"stale": false
	},
	"channels": [
		{
			"id": "wechat",
			"enabled": true,
			"configured": true,
			"running": true,
			"boundPeers": 2,
			"workspaceRoute": { "workspaceRoot": null, "alias": null, "source": "default" },
			"login": "qr"
		}
	]
}
```

`runtime` is read from `<agent dir>/run/channels.lock`, written by whichever
process currently hosts the runtime. A lock whose pid is gone is reported as
`stale` and does not block a new host. Per-instance `accountHolder` comes from
the machine-wide credential lease, so two config roots observe the same owner
even though each has its own `channels.lock`.

## `login wechat` (terminal QR, no browser)

```sh
zetacode channels login wechat
```

The command runs the same `WeChatChannel` login flow used by `serve`:

1. Fetch a QR code from the iLink API.
2. Render it in the terminal as UTF-8 upper/lower-half block characters
   (the workspace's own zero-dependency QR encoder — no image fetch).
3. Poll until scanned and confirmed.
4. Persist `channels.wechat.botToken`, `ilinkBotId`, `ilinkUserId`, and
   `baseUrl` through `WebConfig`, exactly like the serve/QR path.

Payload handling:

- A login URL is encoded directly.
- A QR-image URL that carries the content in `?data=` is encoded from that
  parameter, without fetching the image.
- A `data:image/...` payload (or an image URL with no extractable data) cannot
  be decoded locally, so the raw payload is printed instead as a fallback line.
- If the terminal is narrower than the symbol, the raw payload is printed too.
- An expiry fetches a fresh QR and prints it again.

`--timeout <seconds>` bounds the wait (default 180). The state sequence is
`pending → scanned → connected` or `timeout`; `--json` emits one final object:

```json
{
	"channel": "wechat",
	"state": "connected",
	"qrcode": "https://liteapp.weixin.qq.com/q/...",
	"timeoutSeconds": 180,
	"credentialsPersisted": true
}
```

Feishu and Telegram authenticate a bot with a pasted credential, not a QR
code; see the next section.

## `login feishu` / `login telegram` / `login slack` (validated bot credentials and Slack OAuth)

```sh
zetacode channels login feishu [--app-id <id>] [--app-secret <secret>] [--domain feishu|lark] [--json]
zetacode channels login telegram [--token <bot-token>] [--json]
zetacode channels login discord [--token <bot-token>] [--json]
zetacode channels login qq [--endpoint <ws-url>] [--token <access-token>] [--mode forward|reverse] [--port <n>] [--json]
zetacode channels login slack [--token <xoxb-bot-token>] [--app-token <xapp-app-token>] [--json]
```

Missing flags are prompted for on a TTY (the secret is not echoed). With
`--json`, or when stdin is not a TTY, a missing credential is a usage error
instead of a prompt.

Both commands validate the credential against the platform **before writing
anything**:

- Feishu: `POST /open-apis/auth/v3/tenant_access_token/internal` on
  `open.feishu.cn` (or `open.larksuite.com` with `--domain lark`), then
  `GET /open-apis/bot/v3/info` with that token. The reported identity is the
  app name and `open_id`.
- Telegram: `GET /bot<token>/getMe`. The reported identity is the bot's first
  name, `@username` when present, and its bot id.
- Slack: `POST /api/auth.test` with the bot token (`xoxb-…`), then
  `POST /api/apps.connections.open` with the app-level token (`xapp-…`). The
  socket URL returned by the latter is discarded; it only proves the app token
  can open Socket Mode. The reported identity is the bot `user_id` and
  username.

Slack also has a browser OAuth v2 install mode:

```sh
zetacode channels login <instance-id> --oauth [--client-id <id>] [--client-secret <secret>] \
  [--redirect-uri <url>] [--scopes <scopes>] [--pkce] [--app-token <xapp-app-token>] [--json]
```

`--oauth` prefers `--client-id`/`--client-secret`/`--redirect-uri`/`--scopes`,
then `channels.instances[].options.slackOAuth` in `web.yml`, and prompts on a
TTY for a missing Client ID/Secret. The flow:

1. Starts a loopback callback on `127.0.0.1` with an ephemeral port (or the
   exact `--redirect-uri`, optionally with `callbackPort` when a tunnel/HTTPS
   terminator forwards to this host), validates `state` in constant time, and
   enforces `--timeout` seconds (default 180).
2. Opens Slack's `oauth/v2/authorize` URL in the system browser through the
   safe `openPath` helper and prints the URL fallback; nothing is spawned in a
   visible console.
3. Exchanges the code at `oauth/v2.access` (`client_secret`, plus PKCE
   `code_challenge`/`code_verifier` when `--pkce`/`options.slackOAuth.pkce` is
   enabled), accepts only a `xoxb-…` bot token (rotating `xoxe.xoxb-…` tokens
   are refused with guidance because the channel store has no refresh path),
   and validates it with `auth.test` before writing. A user token returned
   under `authed_user` is not stored as the channel credential.
4. Writes only `credentials.botToken` (and the app-level token when available)
   plus the non-running `options.slackOAuth` client settings; all error output
   is redacted of the client secret and tokens.

Slack OAuth cannot mint an app-level token (`xapp-…`) for Socket Mode. Supply
it with `--app-token`, answer the follow-up TTY prompt, or keep an existing
stored `appToken`; otherwise the bot token is saved and the result reports
`appTokenRequired: true` with the exact follow-up command. Create the token in
the Slack app settings (**Basic Information → App-Level Tokens**,
`connections:write`). The Slack app's **OAuth & Permissions → Redirect URLs**
must accept the redirect URI used; the default ephemeral
`http://127.0.0.1:<port>/callback` changes per run, so pass a registered
`--redirect-uri` (and `callbackPort` when it is an HTTPS tunnel) for a fixed
Slack app configuration. PKCE requires enabling PKCE on the Slack app; note
that Slack treats localhost redirects as desktop redirects once PKCE is
enabled and disallows requesting bot scopes there, so keep PKCE off for the
bot-channel flow unless the Slack app setup supports it.

`--json` adds `botTokenStored`, `appTokenRequired`, `appTokenStored`, and
`nextStep` alongside the shared `state`/`identity`/`credentialsPersisted`
fields. `TUI /channels login <instance-id> [--oauth]` runs the same browser
flow using `options.slackOAuth`; gateway `POST /api/channels/credentials` and
`POST /api/channels/instances/<id>/validate` accept `{ "oauth": true, ... }`
for a Slack instance and open the browser on the gateway host.

A blank or absent flag field falls back to the value already stored in
`web.yml`, so re-running the command validates the saved credential. Only after
the platform accepts it are `channels.feishu.appId`, `appSecret`, and `domain`,
or `channels.telegram.botToken`, written. A rejected or timed-out credential
writes nothing.

`--json` emits one object with the same state words as the WeChat login (no
`scanned`):

```json
{
	"channel": "telegram",
	"state": "connected",
	"identity": { "id": "123456789", "name": "build-bot", "username": "build_bot" },
	"credentialsPersisted": true
}
```

`state` is `connected`, `error`, or `timeout`; failures also carry `error`.
Platform error text is redacted (any submitted or stored secret is replaced by
`••••`) — secrets are never echoed. `GET /api/web-config` masks both secrets as
`••••` like every other stored credential.

The GUI equivalent is **Settings → IM 渠道 → 凭据**: a **Validate and save**
button per channel, disabled while a check runs, showing 未验证 while empty,
验证中… while validating, then 已验证：<bot> or 验证失败：<reason>. It posts
`{ channel, appId?, appSecret?, domain?, botToken? }` to
`/api/channels/credentials`; the gateway validates against the platform, saves,
and asks a running `serve` to restart its channels. A blank secret re-validates
the stored one.

## Feishu / Lark context and group policy

The adapter consumes the v2 `im.message.receive_v1` event over the WebSocket
long connection. It preserves `thread_id`, `root_id`, `parent_id`,
`create_time`, `chat_type`, `sender.sender_type`, and `mentions[]` on the
inbound message (`threadId`, `rootMessageId`, `replyToMessageId`, `senderType`,
`chatType`, `mentions`) and, for a reply or thread message, fills
`replyContext` with the quoted message (`im.message.get`) or up to 20 thread
messages (`im.message.list`, hard-capped at 50) before the agent sees the
prompt. A failed lookup is kept as `[quoted message unavailable: …]` or
`[thread context unavailable: …]`, so the agent knows context was lost instead
of silently answering the wrong message. A thread reply also counts as
bot-directed when the fetched thread history contains the bot, even if the
event itself carries only `thread_id`.

Outbound answers reply to the originating message with `im.message.reply`
(`reply_in_thread: true` when the inbound belongs to a thread) and a `uuid`
that is reused across retries; ordinary sends use `im.message.create` with its
own dedupe `uuid`. All text/image/file message sends share a 5 QPS token bucket
and retry rate-limit responses (`230020`, `99991400`, `99991401`, `11232`, HTTP
429) with exponential backoff or the platform's `x-ogw-ratelimit-reset` value.
Generic outbound files upload through `im.file.create` (`file_type: "stream"`,
30 MB platform limit) and send as a `msg_type: "file"` message with `file_key`;
a caption follows as a text message.

### Application scopes

Configure only the receive scopes needed by the deployment:

| Event | Required scope |
| --- | --- |
| Private messages to the bot | `im:message.p2p_msg:readonly` (legacy `im:message.p2p_msg`) |
| Group messages that @ the bot (users only) | `im:message.group_at_msg:readonly` (legacy `im:message.group_at_msg`) |
| Group @ mentions from users and other bots | `im:message.group_at_msg.include_bot:readonly` |
| All group messages (users only; `groupMode: all`) | `im:message.group_msg` (sensitive) |
| All group messages including other bots (`groupMode: all` + `respondToBots: true`) | `im:message.group_msg.include_bot:read` |
| Quoted/thread context | `im:message:readonly` or `im:message.history:readonly`; group history also needs `im:message.group_msg` |

`im.message.create`/`im.message.reply` need one of `im:message`,
`im:message:send_as_bot`, or `im:message:send`; image and file upload need
`im:resource` or `im:resource:upload`. Subscribe the **Receive messages**
event under **Messenger**; without the matching subscription Feishu never
pushes those messages. The bot's own `open_id` is resolved via
`/open-apis/bot/v3/info`; `FeishuChannelOptions.botOpenId` can pin it and the
configured app id (`cli_…`) is used to recognize the bot's `app_id`-keyed
messages in fetched history.

### Group policy and mention semantics

Group messages are **@bot-only by default**. A group message is delivered only
when its `mentions[]` contains the bound bot's `open_id`, or when it replies to
a message authored by the bound bot. An explicit `all` policy is available in
`web.yml`:

```yaml
channels:
  instances:
    - id: feishu-main
      platform: feishu
      # ... credentials, allow, agentProfile ...
      options:
        groupMode: all # omit or "mention" for @bot-only
        respondToBots: false
```

Messages authored by other bots are ignored unless `respondToBots: true`
(which needs an `include_bot` receive scope). `groupMode: all` without
`im:message.group_msg` simply never receives unmentioned group messages.

Platform mentions never select an internal agent or worker. `mentions[]` is
preserved as display metadata and only the bound bot's own mention affects the
group receive gate. A message that @s another bot, another user, or a name
that looks like an internal worker still routes to the session bound to that
chat endpoint — the mention can only reach the endpoint it was sent to. Only
the Team / TSP room UI can select a specific member; the Feishu adapter has no
mention-to-agent routing path.

Rich `post` content (including `content_v2` markdown, `at`, `img`, and `media`
tags) is flattened to readable text. Images/files/audio/video are stored in the
instance inbox; a rich-post video also stores its cover image. Unsupported
message types keep a readable `[Feishu <type> message …]` marker with their
useful fields (name, summary, topic, template, options, …) rather than being
dropped.

## Slack

Slack has **two separate binding forms** (ADR-0182). They use different Slack
apps/scopes and different Zeta subsystems; enabling one does not enable the
other.

### Traditional Slack channel adapter (Socket Mode)

`platform: slack` is a full IM channel adapter over the official Slack Web API
and **Socket Mode** long connection. It needs no public URL, no inbound HTTP
listener, and no signing secret; `zetacode serve` dials
`apps.connections.open` with the app-level token and acknowledges `events_api`
envelopes by `envelope_id`.

#### Slack app setup

1. Create an app at <https://api.slack.com/apps> (internal app is enough; a
   Marketplace app is only required for the hosted MCP binding).
2. **Socket Mode → Enable Socket Mode**, then create an app-level token with
   `connections:write` (`xapp-…`).
3. **OAuth & Permissions → Bot Token Scopes** (least privilege; add only what
   you use):

   | Capability | Bot scopes |
   | --- | --- |
   | Send text / thread replies | `chat:write` |
   | Upload images/files | `files:write` |
   | Download inbound files (`files:read`) | `files:read` |
   | Receive/read channel messages and history | `channels:history`, `groups:history` |
   | Receive/read DMs and group DMs | `im:history`, `mpim:history` |
   | Discover conversations (`conversations.list`, `users.conversations`, `conversations.info`) | `channels:read`, `groups:read`, `im:read`, `mpim:read` |

4. **Event Subscriptions → Subscribe to bot events**:
   `message.channels`, `message.groups`, `message.im`, `message.mpim`,
   `app_mention`, and (for self membership events)
   `member_joined_channel` / `member_left_channel`.
5. Install the app to the workspace, copy the bot token (`xoxb-…`), and invite
   the bot to each channel it should serve (`/invite @bot`). A Slack user token
   (`xoxp-…`) is never accepted in place of the bot token. Alternatively let
   Zeta install the app through the OAuth v2 browser flow (step 6).
6. Validate and save both tokens **before** enabling the instance:

   ```sh
   zetacode channels login slack-main --token xoxb-… --app-token xapp-…
   ```

   Both token prefixes are checked locally (`xoxb-` / `xapp-`), then
   `auth.test` and `apps.connections.open` must accept them before
   `web.yml` changes. Wrong prefixes are rejected by config validation and by
   login; secrets are redacted from errors.

   Or install through Slack's OAuth v2 browser flow (`oauth.v2.access`), which
   mints the bot token and saves it after `auth.test`:

   ```sh
   zetacode channels login slack-main --oauth \
     --client-id 123.456 --client-secret <client-secret> \
     --redirect-uri https://your-host/callback --app-token xapp-…
   ```

   Configure reusable app client settings under the instance (accepted by CLI
   flags and gateway OAuth requests, and reused by the TUI login action):

   ```yaml
   options:
     slackOAuth:
       clientId: "123.456"
       clientSecret: "…"
       redirectUri: "https://your-host/callback" # optional; default loopback
       callbackPort: 43123 # optional; local callback port for a tunnel
       scopes: "app_mentions:read,channels:history,channels:read,chat:write,files:read,files:write,groups:history,groups:read,im:history,im:read,mpim:history,mpim:read"
       pkce: false # optional
   ```

   Slack OAuth cannot create the Socket Mode app-level token; pass
   `--app-token`, answer the TTY prompt, or follow the printed next step after
   the bot token is saved. The callback defaults to a `127.0.0.1` ephemeral
   port; a configured `redirectUri` must be registered in the Slack app
   (**OAuth & Permissions → Redirect URLs**). Use `--scopes` to request a
   narrower bot scope set than the default above. The TUI exposes the same
   flow as `/channels login <instance-id> [--oauth]`.

7. Configure the instance and allowlist:

   ```yaml
   channels:
     instances:
       - id: slack-main
         platform: slack
         label: Slack
         enabled: true
         agentProfile: default
         allow:
           peers: ["C0123456789", "D0123456789"] # channel/DM ids; team:<team_id> also matches
           # users: ["U0123456789"]              # optional sender restriction
           # mode: all                           # explicit allow-all (default is allowlist)
         credentials:
           botToken: "xoxb-…"
           appToken: "xapp-…"
         options:
           groupMode: mention # default; "all" answers every channel/group message
           respondToBots: false
   ```

   The instance is deny-by-default: an enabled Slack row with empty
   `allow.peers` refuses to start. Duplicate enabled instances sharing the same
   bot token are rejected; the machine-wide lease fingerprints `botToken` (the
   app-level token may rotate independently), so two config roots cannot run
   the same bot at once.

#### Inbound and outbound behavior

- **Surfaces.** Only an explicit `im` channel type (or a `D…` channel id) is a
  `dm`; `mpim` is a `group`; public/private channels are `channel`. Threads
  keep the channel id as `peer` and carry the thread root `ts` in `threadId`,
  `rootMessageId`, and `replyToMessageId`.
- **Mention policy.** DMs always pass. Channels and group DMs default to
  `groupMode: "mention"`: the bot must be mentioned (`<@U…>` targeting the bot
  or an `app_mention` event) or the message must reply in a thread that already
  contains the bot (`parent_user_id` naming the bot also counts). `groupMode:
  all` answers every delivered channel/group message and requires the matching
  history scopes. Other bots are ignored unless `respondToBots: true`; messages
  authored by the bound bot itself are always ignored.
- **Threads and history.** A thread reply gets bounded `conversations.replies`
  context (20 messages, hard cap 50) in `replyContext`; a failed fetch stays as
  `[thread context unavailable: …]`. The first delivered message of a non-DM
  channel backfills bounded `conversations.history` once per adapter start
  (20 messages / 4 000 chars by default; DMs skipped unless `historyInDms`).
- **Mentions and mrkdwn.** `<@U…>` mentions are parsed into `mentions[]`, user
  mentions render as `@name`/`@id`, the bot's own mention is removed, channel
  links become `#name`, links become `label (url)` or the raw URL, `<!here>` /
  `<!channel>` render as `@here` / `@channel`, and Slack HTML entities are
  decoded.
- **Attachments.** Inbound files are downloaded into the instance inbox with
  the bot token **only** for `https://files.slack.com` URLs; redirects are
  followed hop-by-hop with the header re-evaluated and remote/external files
  never receive the token. Failures (missing `files:read`, size cap, no storage)
  stay as explicit attachment errors/URLs instead of dropping the message.
  Outbound images/files use `files.getUploadURLExternal` → raw byte POST →
  `files.completeUploadExternal` (the three calls `files.uploadV2` wraps).
- **Outbound text.** `chat.postMessage` splits at 40 000 characters; a known
  thread/reply target sets `thread_ts` (`threadId` first, else
  `replyToMessageId`). HTTP 429 responses retry with `Retry-After`.
- **Identity, discovery, membership.** `auth.test` supplies the bot identity
  (`user_id`, `bot_id`, team, username). `conversations.list` (channels) and
  `users.conversations` (DMs/group DMs) are merged for `listConversations()`
  and `conversations.info` backs `getConversation()`. Bot
  `member_joined_channel` / `member_left_channel` events are reported as
  self membership changes.
- **Reconnect.** Socket Mode `disconnect` frames or socket closes trigger a
  jittered reconnect with a fresh `apps.connections.open` URL; invalid auth or
  token/scopes stop reconnecting and report `auth-failed`.

### Hosted Slack MCP binding (agent-assisted; not a channel listener)

The second binding form gives the **agent** Slack tools through Slack's hosted
MCP server. It is configured through the existing MCP config/`/mcp`/`mcp_manage`
surfaces and is **not** an inbound channel: it does not open Socket Mode,
receive Slack events, create `channels.instances[]` rows, enforce channel
allowlists/leases, or start agent turns from Slack messages.

- Endpoint: `https://mcp.slack.com/mcp` — JSON-RPC 2.0 over Streamable HTTP
  (`type: "http"`), no SSE.
- Authentication: confidential OAuth **user token**; Slack does not support
  Dynamic Client Registration. Register a Slack app (internal or Marketplace)
  and use its `clientId`/`clientSecret`:
  authorization `https://slack.com/oauth/v2_user/authorize`, token
  `https://slack.com/api/oauth.v2.user.access`.
- Config (`~/.zeta/agent/mcp.json` or `.zeta/mcp.json`):

  ```json
  {
    "mcpServers": {
      "slack": {
        "type": "http",
        "url": "https://mcp.slack.com/mcp",
        "oauth": {
          "clientId": "YOUR_SLACK_CLIENT_ID",
          "clientSecret": "YOUR_SLACK_CLIENT_SECRET",
          "authorizationUrl": "https://slack.com/oauth/v2_user/authorize",
          "tokenUrl": "https://slack.com/api/oauth.v2.user.access",
          "scope": "search:read.public,search:read.private,channels:history,chat:write",
          "resource": "https://mcp.slack.com"
        },
        "auth": {
          "type": "oauth",
          "tokenUrl": "https://slack.com/api/oauth.v2.user.access",
          "clientId": "YOUR_SLACK_CLIENT_ID",
          "clientSecret": "YOUR_SLACK_CLIENT_SECRET"
        }
      }
    }
  }
  ```

  Explicit `oauth.authorizationUrl`/`oauth.tokenUrl` let `/mcp reauth slack`
  start the browser flow without probing `mcp.slack.com` metadata first;
  `oauth.scope` and `oauth.resource` are optional overrides. Slack's token
  responses use HTTP 200 `{ "ok": false, "error": … }`; both login and refresh
  reject that envelope instead of storing an empty token. Refresh requires
  token rotation enabled for the Slack app (otherwise the response has no
  `refresh_token`).

- Agent-assisted flow:
  1. Ask the agent to inspect existing servers (`mcp_manage action: "servers"`
     or `"list"`).
  2. Add the Slack definition through the existing MCP surfaces: write/merge
     the `slack` entry above, use `mcp_manage action: "install"` with
     `target: "slack"`, `url: "https://mcp.slack.com/mcp"`, and the `oauth`
     client/endpoint object (the OAuth client block is required because Slack
     has no dynamic registration), or `zetacode mcp install slack --url
     https://mcp.slack.com/mcp --oauth-client-id … --oauth-client-secret …
     --oauth-authorization-url https://slack.com/oauth/v2_user/authorize
     --oauth-token-url https://slack.com/api/oauth.v2.user.access`. When a
     live connection fails with an OAuth challenge, the definition is kept and
     the install reports that authorization is still required instead of
     rolling back.
  3. Complete the user authorization with `/mcp reauth slack` (opens the
     browser; the token is stored per profile keyed by the server URL; CLI
     print mode can run `zetacode -p '/mcp reauth slack'`).
  4. Verify with `mcp_manage action: "describe"` / `"status"` and admit
     on-demand tools with `request_tool` if the server is configured that way.

See [MCP configuration](./mcp-config.md#slack-hosted-server-via-oauth) and
[mcp_manage](./tools/mcp_manage.md). Both binding forms may coexist; the
channel adapter is the IM entrance, while MCP is user-authorized Slack tooling
for the agent.

## Discord, QQ and channel operations

Discord/QQ, logout/enable/disable, `/channels` TUI, serve relationship and examples are in [channel operations](./channels-operations.md).
