# IM channels, connectors and bang commands

IM channels let Telegram, Feishu, WeChat, Discord, and Slack conversations reach the agent through `zetacode serve`; QQ/OneBot and WeCom are paused and TIM is not implemented. `zetacode serve` is the only process that hosts channel adapters; `zeta` and standalone `zetacode` never open an IM listener.

## Connecting a channel

- Enable channels in `zetacode serve` via settings/web.yml or `serve --channels`. `zetacode channels` manages `web.yml` without starting a second host.
- `zetacode channels status [--json]` shows enabled/running/configured/bound state and credential ownership.
- `zetacode channels login <channel|instance-id>` validates and saves credentials: Feishu (`--app-id`, `--app-secret`, optional `--domain lark`), Telegram (`--token`), Slack (`--token xoxb-… --app-token xapp-…` or `--oauth`), Discord (`--token`), WeChat (terminal QR, `--timeout`), and the retained QQ/OneBot bridge (`--endpoint`, optional `--token`, `--mode forward|reverse`, `--port`).
- `zetacode channels logout|enable|disable <channel> [--json]` clears credentials or toggles `channels.<id>.enabled`. Apply instance switches in serve (IM page or restart).
- In the TUI, `/channels` (alias `/im`) opens IM runtime settings; `/channels status|instances|login <instance-id>|enable-instance|disable-instance` work against the registered serve. Credentials are entered only in serve/settings or CLI login, never printed in status.
- Discord and QQ are deny-by-default: set `allowedChannels`/`allowedUsers` or `allowedGroups` in `web.yml` before they start. Feishu supports `allow.mode: allowlist|all` and group mention policy. Secrets stay plaintext in `web.yml`; protect that file and rotate tokens after disclosure.

## Connectors and external sources

- Zeta calls these **external sources (外部源)**; each source can expose capabilities beyond chat (documents/search via hosted MCP, Slack MCP knowledge, LKB knowledge base, Board/Calendar APIs).
- Connector-like sources currently available include the IM channels above, hosted Slack MCP (`https://mcp.slack.com/mcp` via `/mcp` OAuth, a tool source rather than a listener), the read-only Linxira Knowledge Base view (`LKB_URL`, optional `LKB_TOKEN`/`LKB_API_TOKEN`), and project GitHub/GitLab integrations (`github`, `gitlab`, `issue://`/`pr://`/`mr://` URLs).
- Notion, Linear, DingTalk, Tencent Meeting, Tencent Docs, personal WeChat/QQ bridges, WeCom, and TIM are researched but not implemented; use existing MCP/plugin/computer-use paths at your own risk.

## Chat routing

- Unbound chats reach the **relay coordinator** in the default workspace (`~/.zeta/workspace`). A confirmed binding, active bot session, or runtime override sends a chat **direct** to its target.
- `!workspace use <alias>`, `!workspace bind <alias>`, `!workspace relay` and `!agent use` preview a change; apply with `!workspace confirm` within 10 minutes or discard with `!workspace cancel`. Pending previews are scoped to instance + chat + thread + sender.
- A bot session created with `project:<alias>` runs in that repository; `!session use` switches to it. Unresolvable bindings fail explicitly rather than falling back to the default workspace.
- Natural language also works: the coordinator's `im_control` tool manages workspaces, sessions, language, and models without `!` syntax.

## System commands (no model tokens)

```text
!hello / !helo          verify the bot; replies with the platform
!help                   full command reference
!status                 channels / routing / workspaces / language / model
!lang <zh|en>           set this chat's reply language
!model                  list models with stable {p-m} numbers
!model {p-m}            switch this chat's model (e.g. !model {1-1})
!session list           default-space sessions, last 3 days, NN-00001 selectors
!session new <name> [project:<alias>]  create a session
!session use <selector> switch this chat/thread to a session
!session project <alias|main>  rebind the active session to a repo
!session rename <selector> <name>
!session delete <selector>     delete (relay is protected)
!agent list             visible agents and this chat's target
!agent use <id>         route this chat to an agent (owner; no id clears)
!agent use              clear the override
```

## Workspace commands

```text
!workspace help                 usage
!workspace list                 workspaces and sessions ({n} [alias])
!workspace open <path> [alias]  register a directory
!workspace create <path> [alias]  mkdir -p + register
!workspace close <alias>        unregister + stop session
!workspace rename <old> <new>   rename an alias
!workspace use <alias>          preview direct mode (confirm)
!workspace relay                preview switch to relay (confirm)
!workspace bind <alias>         preview persisted binding (confirm)
!workspace unbind               preview removal (confirm)
!workspace bindings             list this platform's bindings
*<alias>                        shorthand for !workspace use
*relay / *back / *main          shorthand for !workspace relay
```

## AI and owner commands

```text
!work workspace:<alias> <task>  run a task in that workspace
!work <task>                    run in the bound workspace or relay
!plan <task>                    plan; reply 1 execute, 2 compact+execute, 3 fresh, 4 cancel
!plan-ultra <task>              start Ultra Plan mode
!draft <task>                   one-off task in a fresh draft session
!正文!                           owner-only direct relay to the main agent
```

- Full-width punctuation (`！`/`＠`/`＊`/`：`/全角空格) is normalized automatically. On Feishu use `!workspace`; `@workspace` is a legacy alias.
- Telegram/Feishu/Slack/WeChat/GitHub-style connectors are configured in IM settings or CLI; see `docs/channels.md`, `docs/remote-workspaces.md`, and `docs/channels-operations.md` for full detail.
