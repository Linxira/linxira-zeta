# Getting started

Zeta is a local, terminal-first coding agent with optional hosted services,
IM channels, and a native Terminal workspace UI.

## Products and entry points

- `zetacode` — the main CLI/TUI. It can run standalone, attach to a backend, print a one-shot answer, or expose RPC/ACP protocol modes.
- `zeta` — the standalone single-process agent. It never discovers, starts, or attaches to a backend or IM host.
- `zetaide` — the terminal IDE (TermIDE); the agent can hand off files and Markdown to it.
- **Zeta Terminal** — the native workspace UI under `terminal/` with tabs, panes, blocks, terminal sessions, and built-in help (`F1`).
- `zetacode serve` — optional headless backend/API for shared sessions, IM channel adapters, scoped pages, 2FA, and remote clients. A bare local launch does not require it.

## First run

1. Install Zeta (`npm install -g @linxiraos/zeta` or a desktop/release build) and check `zetacode --version`.
2. Enter a project directory and run `zetacode` to start an interactive session.
3. Run `zetacode -p "explain this repo"` for a one-shot answer, or `zetacode --mode json` for structured output.
4. Start `zetacode serve` only when you need the backend, IM channels, or scoped browser pages.
5. Use `zetacode --help` and `zetacode <command> --help` for flags and subcommands.

## A first session

- Type a prompt; prefix files or images with `@` (`@prompt.md @image.png "..."`) to attach them.
- Start a slash command with `/`. Every command is listed in the composer menu; `/hotkeys` shows shortcuts and `/settings` opens settings.
- Useful commands include `/model`, `/plan`, `/goal`, `/resume`, `/history`, `/compact`, `/usage`, `/skills`, `/mcp`, and `/channels`.
- Press `Esc` or `Ctrl+C` to interrupt a running turn; use `/quit` or `/exit` to leave the TUI.
- Sessions are saved under `~/.zeta/agent/sessions` unless `--no-session` is used. `--continue` resumes the previous session and `--resume` opens the picker.

## Backend and remote modes

```sh
zetacode                         # interactive TUI; backend mode follows backend.enabled
zetacode --standalone            # pure local process; never touches a backend
zetacode --attach                # attach to this workspace/branch backend session
zetacode attach --list           # list sessions across repositories
zetacode --attach-session <id>   # full TUI on one backend session
zetacode --backend-url <url>     # pin a backend gateway
zetacode --backend-own           # isolated backend owned by this launch
zetacode acp                     # Agent Client Protocol server over stdio
```

`--standalone` cannot be combined with explicit backend/attach flags. Missing or ambiguous backends fail closed instead of silently falling back to a local session.

## Documentation and help

- In Zeta Terminal press `F1` for the user guide and short topic pages.
- In a session, ask the agent for `zeta://feature-index.md` for a curated overview of Zeta features and IM commands.
- Detailed pages live in `docs/` and are served through `zeta://` (`zeta://docs` lists them in a source checkout). Start with `docs/cli-reference.md`, `docs/user-guide.md`, and `docs/zeta-features.md`.
- Report bugs at <https://github.com/Linxira-OS/linxira-zeta/issues> or with the agent's `report_issue` tool.
