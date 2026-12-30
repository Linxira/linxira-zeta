# Channel Operations: Discord, QQ, and CLI

Back to [channels](./channels.md).

## Discord and QQ

Both channels are **deny-by-default**: a token/endpoint alone is not enough,
because a public guild or a QQ group is reachable by strangers who could open
workspaces and start turns. The adapter refuses to start until the allowlist
is non-empty, and `/api/channels/status` reports the reason.

### Discord

#### Developer Portal setup

1. In the [Discord Developer Portal](https://discord.com/developers/applications),
   create an application, open **Bot**, and reset/copy the bot token. The token
   is stored plaintext in `web.yml`; protect that file and rotate the token if
   it leaks.
2. Open **Bot → Privileged Gateway Intents** and enable **Message Content**.
   Without it Discord sends `MESSAGE_CREATE` frames without text and closes the
   gateway with 4013/4014 during IDENTIFY; the adapter reports `auth-failed`
   with a `MESSAGE_CONTENT intent is not enabled` detail and stops reconnecting
   instead of hammering the gateway.
3. Invite the bot with the `bot` and `applications.commands` scopes
   (**OAuth2 → URL Generator**). Grant at least **View Channels**, **Send
   Messages**, **Read Message History**, **Attach Files**, and **Send Messages
   in Threads** in the channels it should serve. `Read Message History` is what
   lets the first-turn context backfill work; without it the fetch is skipped
   and the message still reaches the agent.
4. Validate and save the token:

   ```sh
   zetacode channels login discord --token <bot-token>
   ```

5. Set the allowlist in `web.yml` and enable the channel:

   ```yaml
   channels:
      discord:
         enabled: true
         botToken: "…"
         allowedChannels: ["123456789012345678", "987654321098765432", "guild:555555555555555555"]
         allowedUsers: [] # optional sender restriction
   ```

`allowedChannels` holds guild channel ids, thread channel ids, and
`guild:<id>` entries that allow every channel in one guild. A thread message is
also checked against its parent channel id, so allowlisting a parent channel
covers its threads. `allowedUsers` optionally restricts senders to those user
ids. Discord is deny-by-default: an enabled instance with no entries does not
start. DMs are just another channel id for allowlisting; add the DM channel id
to accept one.

#### Inbound behavior

- **Threads.** Discord reports a thread as its own `channel_id`. The adapter
  resolves the channel/thread type from `GUILD_CREATE`/`THREAD_CREATE` (and one
  best-effort `GET /channels/:id` for a channel it has not seen), classifies
  the message as `chatType: "thread"`, sets `threadId`, and keeps `peer` equal
  to `channel_id` (the thread channel id) so bindings and sends target the
  exact conversation. Parent ids are used for allowlist matching and context
  labels.
- **History backfill.** On the first delivered message of each channel/thread in
  an adapter start, the adapter fetches at most 50 recent messages
  (`GET /channels/:id/messages?limit=50`), excludes the triggering message, and
  injects one bounded context block (4 000 characters by default) into that
  message. Later messages are not backfilled again, so the session transcript
  is not replayed on every turn. The fetch is best-effort: a missing permission,
  a deleted channel, or a rate limit leaves the body unchanged. DMs are skipped
  by default (no DM history in context).
- **Labels.** Channel and thread names learned from the gateway are shown in
  the history block with their ids (for example `#general (channel 123)`);
  when a name is unavailable the id is shown directly.
- **Triggers.** In guild channels, normal prose requires an @mention or a reply
  to one of the bot's messages. Plain control commands — `!workspace`,
  `!session`, `!model`, `!status`, plus `!help`/`!hello` and the other router
  commands — are served without a mention; command matching is whole-token, so
  prose such as `!planning` still needs a mention. DMs skip the mention gate
  (the instance allowlist still applies). The command router, not the AI,
  answers control commands.
- **Slash commands.** `/help` (or `/commands`) returns the same shared `!help`
  reference as the text router and `/status` reports channel health; both answer
  ephemerally and never start a turn.

### QQ over OneBot v11 (bring your own bridge; owner-paused)

> **Owner pause (2026-11-12).** The OneBot v11 client is retained in the tree
> but is **not supported or recommended for production**. Zeta does not bundle,
> download, or auto-install a bridge, does not provide an official QQ Bot API
> (QQ Open Platform) adapter, and has no live bridge validation. Third-party
> bridge availability is not guaranteed and any account risk stays with the
> user. QQ is not a release asset; see
> [ADR-0035](../document/adr/0035-pause-qq-wecom-channels.md). The material
> below documents the retained code, not a support commitment.

Zeta implements the MIT-licensed [OneBot v11](https://github.com/botuniverse/onebot-11)
protocol only. It does **not** bundle, download, or auto-install a bridge, and
it never handles QQ login/QR or reads local QQ data. Run a bridge yourself:

| Bridge                                                         | Mode                          | License                                                                    | Notes                                                                           |
| -------------------------------------------------------------- | ----------------------------- | -------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| [LLBot (LLOneBot)](https://github.com/LLOneBot/LuckyLilliaBot) | standalone                    | GPL-2.0                                                                    | OneBot 11 + Satori + Milky                                                      |
| SnowLuma (community mirror: [TomyJan/SnowLuma](https://github.com/TomyJan/SnowLuma))               | injects the desktop QQ client | source-available non-commercial EULA + proprietary native binaries         | newest and least stable; the official repository is currently unreachable, so do not rely on it for production                       |

In the retained code, forward mode (Zeta dials the bridge's OneBot WebSocket) is the default transport:

```sh
zetacode channels login qq --endpoint ws://127.0.0.1:3001 --token <access-token>
```

Reverse mode (the bridge dials a loopback server Zeta owns; token required):

```sh
zetacode channels login qq --mode reverse --port 8082 --token <access-token>
```

```yaml
channels:
   qq:
      enabled: true
      mode: forward # or reverse
      endpoint: ws://127.0.0.1:3001
      token: "…"
      port: 8082 # reverse mode only
      selfId: "10001" # optional; read from get_login_info otherwise
      allowedGroups: ["42"] # bare group numbers
      allowedUsers: ["900"] # bare QQ numbers for private chat
```

Group messages only start a turn when the bot is @mentioned; private chats are
accepted from every allowlisted user. Peers are namespaced `group:<id>` /
`user:<id>` so a group and a user with the same number never collide.

### WeCom / 企业微信 (not implemented; owner-paused)

There is **no WeCom adapter** in the tree: no encrypted callback listener, no
long connection, and no group-robot/webhook support. Both WeCom interface
families require IP, enterprise, developer, and user-admission allowlists,
which makes practical availability worse than Feishu. **Feishu / Lark is the
existing enterprise channel.** The pause is recorded in
[ADR-0035](../document/adr/0035-pause-qq-wecom-channels.md); no WeCom
implementation should be inferred from the QQ/OneBot surface.

## `logout`, `enable`, `disable`

`logout wechat` calls the adapter's `unbind`: it asks the server to reset the
channel, then clears the bot token, iLink ids, and peer tokens. It still clears
local credentials when the reset request cannot reach the network.
`logout feishu` clears `channels.feishu.appId` and `appSecret` (the `domain`
stays); `logout telegram` clears `channels.telegram.botToken`; `logout slack`
clears `botToken` and `appToken`. A process already hosting
that channel keeps its in-memory connection until it stops (the GUI's
in-process unbind is immediate); restart the host to apply the logout.

`enable` / `disable` persist `channels.<id>.enabled`. Enabling means the next
`zetacode serve` start (or live config re-apply from the serve IM page) starts
this channel; a running serve keeps its current set until it restarts or
re-applies the config. Disabling never touches credentials.

## Hosting is serve-only

`zetacode serve` is the only process that loads IM channel adapters. A local
interactive or print session (`zeta`, `zetacode`, `zetacode --standalone`) is a
complete agent process but never opens an IM listener and never starts a host
in the background (ADR-0139). `serve --channels` (or any instance enabled in
`web.yml`) hosts every enabled channel in the serve process, together with the
coordinator/workspace router; `channel_send` (text and supported-platform file
attachments) is available in that hosted runtime (see the
[`channel_send` tool](./tools/channel_send.md)). There is no
CLI-session host and no standalone `--channels` launch flag.

Lifecycle:

- The runtime starts with the serve process after the coordinator session is
  prepared; the coordinator/workspace router owns inbound delivery.
- One host per bot: a second `serve` on the same config root is refused with a
  message naming the live pid (`<agent dir>/run/channels.lock`); the losing
  process keeps serving without listeners. A second config root/process with
  the same external bot credential is refused per-account by the machine-wide
  credential lease, and `channels status` exposes the holder.
- Channels that are enabled but missing credentials are skipped by the adapter
  with a warning. WeChat without a token is skipped until paired through the
  instance login control or `zetacode channels login <instance-id>`.

## `/channels` in the TUI

`/channels` opens **Settings → Runtime → IM runtime**. The same page is
discoverable in the command palette and supports mouse selection, configured
confirm/cancel keys and a visible Back action. It uses the registered local
`zetacode serve` of the same version and the existing `web.yml` authority.

The nested page lists bot instances, Agent Profiles, explicit bindings to
existing native conversations, and the runtime conversation registry. It can
save existing instances, Profiles and bindings. Creating them, instance login,
credential entry, WeChat QR/reconnect/unbind, Profile target/tool/memory editors
and bot test messages remain in the serve gateway/API for now. Secrets never
enter the transcript. For navigation, sharing rules and validation limits, see
[IM runtime](./im-runtime-ui.md). A standalone `zeta` (or `zetacode
--standalone`) session does not auto-start a serve for this page; it shows the
missing-serve error until one is running.

Explicit administrative commands remain available:

```text
/channels status
/channels instances
/channels bind [--chat <chat-id> ...]      (quick-bind; bare lists eligible conversations)
/channels login <instance-id> [--oauth]   (Slack browser OAuth; uses options.slackOAuth)
/channels enable-instance <instance-id>
/channels disable-instance <instance-id>
```

`/im bind` is the alias for `/channels bind`. It lists eligible main / direct
long-term child conversations when called without a target and writes through
the same `RuntimeSettingsClient.saveBinding` path as the settings page; an
existing binding for the same instance/chat/thread/sender is updated in place.
Bare `/im` / `/channels` still opens the full IM runtime settings page.

Status output stays redacted. Instance switches preserve saved credentials and
write `web.yml`; apply them in the running serve (IM runtime page or restart
serve). Slack browser OAuth is available from the TUI as `/channels login
<instance-id> [--oauth]` (using `options.slackOAuth` in `web.yml`); other
credential/QR login remains `zetacode channels login <instance-id>`. The
nested editor does not start another channel runtime. QQ/WeCom development is
paused.

Lock behavior: a serve process that has only an unpaired WeChat enabled starts
no host for it and takes **no** `channels.lock`, so `zetacode channels login
wechat` from another terminal still works. If serve hosts another channel, its
lock names that channel; a WeChat login is allowed because the host does not
own WeChat. A host that already owns WeChat refuses the second login instead of
racing its connection. `channels.pairing.lock` serializes QR logins
independently of `channels.lock`.

## Relationship to `serve` and the GUI

| Surface                     | What it does                                                                                                                   |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `zetacode serve --channels` | Hosts the runtime in the web server process with the coordinator/workspace router (the only host).                             |
| `zeta` / `zetacode` local   | Never hosts IM adapters or starts a serve; `channel_send` is unavailable (ADR-0139).                                           |
| `zetacode channels …`       | Inspects/pairs/configures the shared `web.yml`; never hosts.                                                                   |
| `/channels` (TUI)           | Runtime overview over the registered local serve: lists instances, Profiles, bindings and conversations and saves existing items; `/channels login <id>` runs Slack browser OAuth, while creation/credential/QR login remain in serve/CLI. No second host; standalone `zeta` does not auto-start serve. |

The gateway routes (`/api/channels/instances`, `/api/im/*`, and the per-instance
WeChat login controls) read the in-process serve runtime. They are one more
front-end, not a second state store.

## Examples

```sh
# What is enabled, and is a bot live right now?
zetacode channels status

# Pair WeChat with no browser
zetacode channels login wechat --timeout 120

# Validate a Feishu app credential, then save it
zetacode channels login feishu --app-id cli_xxx --app-secret xxx

# Validate a Telegram bot token with getMe, then save it
zetacode channels login telegram --token 123456:ABC-DEF

# Host the enabled bots in serve, even if web.yml enables nothing
zetacode serve --channels

# Validate a Discord bot token, then save it
zetacode channels login discord --token MTIz…

# Validate Slack bot + app-level tokens (Socket Mode), then save them
zetacode channels login slack-main --token xoxb-… --app-token xapp-…

# Install the Slack app through OAuth v2 in the browser (bot token), then add the app token
zetacode channels login slack-main --oauth --client-id … --client-secret … --app-token xapp-…

# Validate a retained, unsupported OneBot bridge endpoint (owner-paused)
zetacode channels login qq --endpoint ws://127.0.0.1:3001 --token abc

# Forget the WeChat pairing
zetacode channels logout wechat
```
