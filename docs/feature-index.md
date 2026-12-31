# Zeta feature index

A curated map of what Zeta can do and where to read more. This is not the full
wiki: every entry links to the owning page, and `zeta://` lists the complete
embedded corpus. Start here when asked "what can Zeta do?".

## Products and entry points

- **`zetacode`** — the CLI/TUI agent; runs locally, attaches to a backend, prints one-shot answers, or serves RPC/ACP.
- **`zeta`** — the standalone single-process agent; never discovers or starts a host, backend, or IM listener.
- **`zetaide`** — the terminal IDE (TermIDE) for editing, git, board, ports, JSON, and TODO scanning.
- **Zeta Terminal** — native workspace UI (`terminal/`) with tabs, panes, terminals, previews, browser, notes, and built-in Help (`F1`).
- **`zetacode serve`** — optional headless backend/API for shared sessions, IM channels, scoped pages, 2FA, and remote clients.
- **`zeta-d`** — desktop launcher (`zeta-d -d` opens the desktop shell).

See `docs/cli-reference.md`, `docs/user-guide.md`, `docs/zeta-features.md`.

## Daily agent use

- Interactive TUI with slash commands, sidebar, turn footer, and keyboard shortcuts (`docs/user-guide.md`, `docs/keybindings.md`).
- Teaching cards — `/learn` opens 12 short cards covering the composer, tools, edits, shell/Python, plan, todo, board, sessions, subagents, and usage; demos are synthetic (`docs/teaching-cards.md`).
- Start screen with working-directory picker (`/cd`, path menu), update checks, and what's-new card.
- Models/providers in `~/.zeta/agent/models.yml`; OAuth/API-key login (`/login`, `/logout`), `/model`, `/modelpreset`, `/effort`, `zetacode models`, `zetacode usage`.
- Approval modes (`tools.approvalMode`, YOLO default), allowed tools, and `--safe-mode` for isolating startup conflicts.
- Sessions: `--continue`, `--resume`, `--restore`, `--fork`, `--export`, `--from-claude`, `--from-codex`; `/history` with Sessions/Tree/Context/Trajectory/Rewind; `/export`, `/share`, `/handoff`, `/relay`, `/compact`, `/shake`, `/btw`, `/queue`.
- `/usage` quota and local activity overlay; `zetacode stats` local stats dashboard (usage, cost, requests, tools, frustration).
- Settings in `.zeta/` and `~/.zeta/`; profiles, env overrides, project layers; `/settings` and `zetacode config`.
- Skills, rules, `AGENTS.md`/`PERSONA.md` context, hooks, custom tools, extensions, and plugins (`docs/skills.md`, `docs/hooks.md`, `docs/custom-tools.md`, `docs/extensions.md`).
- MCP servers (stdio/HTTP/SSE), OAuth reauth, built-in StyleKit/Sculta presets, on-demand tool exposure (`docs/mcp-config.md`).
- Local models for titles/memory/completion, speech/dictation (`/live`), and Phonon TTS (`docs/local-models.md`, `docs/tools/tts.md`).

## Agent modes and orchestration

- **Plan** (`/plan`), **Ultra Plan** (`/plan-ultra`), and `/plan-review`; approving a plan enters **Goal** (`/goal`, `/guided-goal`) (`docs/plan-approval.md`).
- **Vibe** (`/vibe`): director with persistent workers and `vibe_*` tools (`docs/vibe-mode.md`).
- **Team** (`/team`, `/team hub`, `/team spawn`, `/team teacher`): main + Vibe workers with rooms and roles; partial (`docs/team-hub.md`, `docs/rooms.md`).
- **Personal Harness** in `~/.zeta/workspace`: `/chat`, `/roleplay`, `/role`, `/bind`, persona/memory surfaces (`docs/agent-modes.md`, `docs/default-workspace.md`).
- Subagents via `task`; **Agent Hub** (`Alt+A`, `Ctrl+S`), `agent://` messaging, agent mesh across processes (`docs/agent-hub.md`, `docs/agent-mesh.md`).
- **Advisor** (`/advisor`), `/strategy`, `/plan-review`, and `/loop` modes.
- Specialized workflows: `/design` OpenDesign bridge, `/cleanse`, `/tan`, `/omfg`, `/commit`, and `worktree` (`docs/design.md`, `docs/cli-reference.md`).
- Computer use (`computer.enabled`, `/computer`) and browser automation (`docs/computer-use.md`, `docs/tools/browser.md`).
- External ACP agents and `zetacode acp` server host mode (`docs/acp.md`, `docs/agent-hub.md`).

## Learning, memory, and context

- Optional memory backends (`off`, `local`, `hindsight`, `mnemopi`, `sharpshooter`) with `memory://` URLs (`docs/memory.md`, `docs/mnemosyne-memory-backend.md`).
- Taste layer and window learning; project tracking (`tracking.enabled`, `tracking_update`, `.zeta/tracking/`) (`docs/memory.md`, `docs/zeta-tracking.md`).
- Compaction (summary, handoff, SnapCompact, shake, pruning) and branch summarization (`docs/compaction.md`).
- Rich Markdown replies, multimodal attachments, and `present` HTML reports (`docs/rich-markdown.md`, `docs/tools/present.md`).

## Knowledge, sources, and automation

- IM channels: Feishu/Lark, Slack (Socket Mode + OAuth), Telegram, Discord, WeChat iLink, retained QQ/OneBot; WeCom/QQ paused, TIM planned (`docs/channels.md`, `docs/channels-operations.md`).
- IM routing: relay coordinator, bot sessions, workspace bindings, agent overrides, `im_control`; full `!` command grammar below (`docs/remote-workspaces.md`).
- External sources / connectors: hosted Slack MCP knowledge, GitHub/GitLab issues/PRs/MRs, LKB read-only knowledge base, board and calendar (`docs/board.md`, `docs/tools/github.md`, `docs/tools/gitlab.md`).
- Plugins, marketplaces, and self-evolution (`docs/plugins.md`, `docs/marketplace.md`, `docs/writing-a-plugin.md`).
- Plan/Goal/Vibe/Team automation, macros, ambient feed (`/ambient`), and `/loop`.
- Pages: `/pages <home|factory|resume|team|rooms|im|models|board|plugins|settings|remote|help|business|stats>` and `zetacode pages open <name>`; `business` is the read-only Work/cooperation overview and `factory` is the read-only Agent Factory projection (board progress, first-level heterogeneous worker status, zero-token snapshots, honest `reported`/`not reported`/`not applicable` usage fields) (`docs/zeta-serve-web.md`, `docs/zeta-features.md#business--cooperation-overview`).

## Platforms and remote access

- Zeta Terminal native shell: Windows/Linux/macOS chrome, layouts (Tiled/Sidebar/Studio), tray, close-to-tray, start-at-login, tear-out windows (`terminal/README.md`, `docs/zeta-features.md`).
- Terminal blocks: local PTYs, direct SSH profiles, Remote SSH managed tunnel, resource limits, Files tree, previews (Markdown/diff/CSV/image/PDF/HTML), browser blocks.
- Native document blocks: Notes, Notebook, Kanban, Canvas, read-only SQLite Database, System Info, Resource Manager, Board, Calendar, Knowledge Base, Help/Tips.
- Remote SSH hosts (`zetacode remote add|list|attach`) with remote `zetacode serve` owning sessions (`docs/remote-workspaces.md`).
- Serve remote access: loopback/LAN/WAN bind, TLS, device pairing, per-device tokens, 2FA, rate limiting, reverse proxy (`docs/remote-workspaces.md`, `docs/auth-broker-gateway.md`).
- Daemon/backend lifecycle (`zetacode daemon status|start|stop|restart|logs|install-autostart`), backend attach modes, isolated `--backend-own` (`docs/daemon.md`).
- RPC control plane over WebSocket (`docs/rpc.md`, `docs/rpc-subprotocols.md`) and ACP server (`docs/acp.md`).
- SDK/package surfaces: `@linxiraos/zeta`, browser relay, metrics/stats, SnapCompact, local memory CLI (`docs/sdk.md`, `docs/user-facing-packages.md`).

## IM `!` command reference (quick)

Full grammar, routing, and permission levels live in `docs/remote-workspaces.md` and `docs/channels.md`. `@workspace` remains a legacy alias; Feishu should use `!workspace`.

**System**

- `!hello` / `!helo` — verify the bot connection.
- `!help` — full categorized reference.
- `!status` — channels, routing, workspaces, language, model.
- `!lang <zh|en>` — set this chat's reply language.
- `!model` / `!model {p-m}` — list/switch the chat's model.
- `!session list` / `new <name> [project:<alias>]` / `use <selector>` / `project <alias|main>` / `rename <selector> <name>` / `delete <selector>` — default-space bot sessions.
- `!agent list` / `!agent use <id>` (owner) / `!agent use` (clear).

**Workspace management**

- `!workspace help` / `list` / `bindings`.
- `!workspace open <path> [alias]` / `create <path> [alias]` / `close <alias>` / `rename <old> <new>`.
- `!workspace use <alias>` / `relay` / `bind <alias>` / `unbind` — preview only; apply with `!workspace confirm` (10-minute window) or `!workspace cancel`.
- `*<alias>` shorthand for `!workspace use <alias>`; `*relay` / `*back` / `*main` for relay.

**AI and owner**

- `!work workspace:<alias> <task>` or `!work <task>` — run a task in a workspace or bound target.
- `!plan <task>` — plan delivered to the phone; reply `1` execute, `2` compact+execute, `3` fresh, `4` cancel.
- `!plan-ultra <task>` — Ultra Plan mode.
- `!draft <task>` — one-off draft session task.
- `!正文!` — owner-only direct relay to the main agent, bypassing routing.

**Connectors/CLI**

- `zetacode channels status|login|logout|enable|disable` and `/channels` (alias `/im`), `/channels status|instances|login <instance-id>|enable-instance|disable-instance`.
- Channel platforms: Feishu/Lark, Slack, Telegram, Discord, WeChat; QQ/OneBot retained but owner-paused; WeCom/QQ not supported; TIM planned.

## What to read next

- New users: `docs/user-guide.md`, `docs/cli-reference.md`.
- Architecture and product boundaries: `docs/zeta-features.md`, `docs/agent-modes.md`.
- Terminal users: `terminal/README.md` and the bundled Help topics (`F1`).
- Troubleshooting: `docs/config-usage.md`, `docs/environment-variables.md`, `docs/models-compat.md`, `docs/provider-catalog-quirks-a.md`…`c.md`.

## Configuration and troubleshooting quick map

- Settings and layers: `docs/settings.md`, `docs/config-usage.md`, `docs/settings-catalog.md`.
- Environment variables: `docs/environment-variables.md`.
- Providers and compatibility: `docs/providers.md`, `docs/models.md`, `docs/models-compat.md`, `docs/provider-quirks.md`.
- Tool reference: `docs/tools/` (`read`, `write`, `edit`, `bash`, `grep`, `glob`, `find`, `task`, `todo`, `present`, `mcp_manage`, `manage_agent`, …).
- Rich replies and attachments: `docs/rich-markdown.md`, `docs/tools/present.md`.
- Extension authoring: `docs/extensions.md`, `docs/extensions-events.md`, `docs/extensions-tools.md`, `docs/extensions-ui.md`, `docs/writing-a-plugin.md`.
- SDK, RPC, and gateway: `docs/sdk.md`, `docs/rpc.md`, `docs/rpc-subprotocols.md`, `docs/rpc-event-schema.md`, `docs/rpc-response-schema.md`, `docs/web-ui/api.md`.
- Operations: `docs/daemon.md`, `docs/zeta-serve-web.md`, `docs/install-id.md`, `docs/secrets.md`.

## Deeper capabilities worth knowing

- **Tool approval modes** — `tools.approvalMode` (YOLO default) plus per-tool `read`/`write`/`exec` tiers and bash allow/deny patterns (`docs/approval-mode.md`, `docs/settings.md`).
- **LSP integration** — configure language servers for diagnostics, symbols, and edits; `lsp` tool plus `/lsp` (`docs/lsp-config.md`).
- **Context files and rules** — `AGENTS.md`, `CLAUDE.md`, `.zeta/rules`, and path-scoped rule buckets are discovered automatically (`docs/context-files.md`, `docs/skills.md`).
- **Magic keywords** — special prompt words that inject hidden per-turn instructions and editor highlights (`docs/magic-keywords.md`).
- **Prewalk** — optional one-shot handoff from the starting model to a cheaper/faster goal after planning (`docs/prewalk.md`).
- **Autoresearch** — built-in `/autoresearch` extension for autonomous benchmark-measure-change loops (`docs/autoresearch.md`).
- **Strategy mode** — prompt-only `/strategy review|qa|…` instructions without adding tools or permissions (`docs/strategy-mode.md`).
- **Agent pages** — local agent-authored HTML pages and workflow DAGs with deny-by-default permissions (`docs/agent-pages.md`).
- **Compaction service** — shared progress/commit/fidelity pipeline across `/compact`, threshold/overflow, SnapCompact, handoff, shake, and soft compaction (`docs/compaction-service.md`).
- **Python notebook and REPL** — `.ipynb` files are editable cell text (not kernels); Eval's Python backend provides a persistent REPL (`docs/notebook-tool-runtime.md`, `docs/python-repl.md`).
- **File links** — clicking `path:line`, `local://`, or `artifact://` references opens the file beside the current pane (`docs/linked-files.md`).
- **Context manager** — optional dual state-machine monitoring to prevent token overflow (`docs/zeta-context-manager.md`).
- **Board and calendar** — user task board in `.zeta/board/` plus project calendar tools and native Terminal views (`docs/board.md`, `docs/tools/board.md`, `docs/tools/calendar.md`).
- **External sources** — GitHub/GitLab issue, PR, and MR tools; hosted Slack MCP knowledge; LKB knowledge base (`docs/tools/github.md`, `docs/tools/gitlab.md`, `docs/mcp-config.md`, `docs/channels.md`).
- **Documentation internals** — `zeta://` embeds the docs corpus in release binaries and serves the source `docs/` tree in a checkout; `PI_DOCS_EMBED` carries the build-time index (`docs/zeta-features.md`).

## Terminal Help topics (`F1`)

The native Help dialog (and its topic list) offers an Overview plus short bilingual topics: **Getting started**, **Agent basics**, and **IM and connectors** (with the `!` command reference and permission levels). The guide language switch updates the overview and topics together, and the full Terminal user guide is always reachable in the same dialog.

## Where state lives

- **Configuration**: `.zeta/` (project) and `~/.zeta/` (user); profiles under `~/.zeta/profiles/<name>/` when `--profile` is used.
- **Sessions and transcripts**: `~/.zeta/agent/sessions/`; exports and forks are files on disk, shares are encrypted links.
- **Agent files**: `~/.zeta/agent/models.yml` (providers/models), `~/.zeta/agent/mcp.json` (MCP), `~/.zeta/agent/web.yml` (channels, bindings, bot sessions), `~/.zeta/agent/settings.json` / `config.yml` (settings).
- **Plugins**: `~/.zeta/plugins/` and `<project>/.zeta/plugins/` with `zeta-plugins.lock.json` and `installed_plugins.json`; marketplaces keep catalogs under the plugin cache.
- **Memory**: project-scoped rows under the agent memory root (`memory://root` for the `local` backend; `mnemopi` SQLite in its data dir).
- **Tracking**: `<project>/.zeta/tracking/` (`INDEX.md`, `status.json`, `actions.*.jsonl`, `sessions/`, `summaries/`, `plans/`).
- **Board**: `<project>/.zeta/board/` (one Markdown file per card in three columns).
- **Team and rooms**: `.zeta/team.json`, `.zeta/rooms/`, per-worker worktrees under `.zeta/worktrees/`.
- **Default workspace**: `~/.zeta/workspace/` (`AGENTS.md`, `PERSONA.md`, `.zeta/settings.json`, Git history).
- **Zeta Terminal profile**: workspaces, tabs, layout and block metadata persist in the Terminal profile; terminal limits are block metadata (`term:cpuquota`, `term:memlimitmb`).
- **Stats**: `~/.zeta/stats.db` (usage, cost, requests, tools, frustration, sync state).

## Common task recipes

- **Start a feature**: `/plan <task>` → review → approve into Goal. Use `/plan-ultra` for deep scouting.
- **Parallel work**: `/vibe` + `vibe_spawn role good|fast` → `vibe_wait` / `vibe_send`; inspect via `vibe_list` or Agent Hub.
- **Long-running goal**: `/goal set <objective>` (optionally `--budget`), check with `/goal show`, pause/resume/drop as needed.
- **Add a capability**: `zetacode plugin install <source>`, `/marketplace discover`, or `/mcp add` for an MCP server; verify with `/extensions`.
- **Debug a broken startup**: `zetacode --safe-mode` (core tools only) then re-enable extensions/settings selectively. Run `zetacode safe-mode backup` before changes, `zetacode safe-mode quarantine <plugin>` for a crashing plugin, and `zetacode safe-mode bundle` for redacted diagnostics to hand to an external assistant you start yourself.
- **Share or hand off work**: `/export` (HTML), `/share` (encrypted link), `/handoff` (summary), `/relay [focus]` (relay document).
- **Use from chat**: enable a channel in `zetacode serve`, send `!hello`/`!help`, bind a workspace with `!workspace use` + `!workspace confirm`, then `!work <task>`.
- **Remote execution**: `zetacode remote add <host>` then `zetacode remote attach <host>`; or use Zeta Terminal's Remote SSH dialog.
- **Understand cost**: `/usage` in session, `zetacode usage` in the shell, or the `zetacode stats` dashboard.
