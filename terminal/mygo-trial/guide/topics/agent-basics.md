# Coding agent basics

`zetacode` is the coding-agent CLI/TUI. `zeta` is its standalone single-process form; neither opens an IM listener.

## Sessions and prompts

- Run `zetacode` inside a repository to start a session in that directory. Type a prompt, or attach files/images with `@<path>`.
- Sessions are stored under `~/.zeta/agent/sessions` (profiles and `--session-dir` change that). `--no-session` makes a launch ephemeral.
- `--continue` resumes the previous session; `--resume [id]` opens the picker or resumes by id prefix; `--fork <session>` forks; `--restore [id]` resumes and resumes unfinished turn work.
- `Ctrl+C` or `Esc` interrupts a running turn. `/retry` retries, `/btw` asks a side question without leaving the main task, and `/queue` or `->`/`=>` queues follow-ups.
- `/compact` compacts context; `/shake` strips tool results/images/thinking from older context; `/handoff` writes a handoff summary; `/relay [focus]` writes a ten-section handoff document under `.zeta/relay/`.

## Tools and approvals

- Built-in tools include `read`, `write`, `edit`, `bash`, `grep`, `glob`, `find`, `web_search`, `task`, `todo`, `ask`, `wait`, and MCP/custom tools.
- `tools.approvalMode` defaults to `yolo` (no prompts). Other modes add approval prompts for the configured tiers. Use `/settings` to change approval mode and allowed tools.
- `ast_grep`, `ast_edit`, `lsp`, and `eval` (JavaScript/Python with persistent sessions, browser, and optional computer control) are available alongside ordinary shell work.
- `read` resolves internal URLs such as `zeta://`, `skill://`, `memory://`, `git://`, `session://`, `history://`, `local://`, and `proc://`.
- `task` spawns subagents. Inspect and steer them with Agent Hub (`Alt+A` or `Ctrl+S`), `agent://<id>` messages, or `/agents`.

## Providers and models

- Model definitions and credentials live in `~/.zeta/agent/models.yml` (or `ZETA_CODING_AGENT_DIR`). Use `/login` and `/logout` for provider auth, `/model` to pick a model, `/modelpreset` for saved role presets, and `/effort` for thinking intensity.
- `zetacode models` lists/search models from the CLI. `zetacode usage` shows provider limits.
- `/language` changes UI language; `/settings` opens the settings editor; `/hotkeys` lists shortcuts.
- `--safe-mode` launches a core-only session (`read`, `write`, `edit`, `bash` by default) without plugins, MCP, skills, rules, context files, or memory — useful to isolate startup conflicts.

## Context and configuration

- Configuration lives under `.zeta/` (project) and `~/.zeta/` (user). Settings resolve as runtime overrides, `--config` overlays, project files, user files, then schema defaults.
- `AGENTS.md`, `PERSONA.md`, rules, skills, and context files feed the prompt; `--no-context-files` or project settings can narrow them.
- `/usage` shows provider quota and local activity; `/stats` or `zetacode stats` opens the local stats dashboard.
- `/export` exports a session to HTML; `/share` creates an encrypted share link; `/dump` dumps raw session data.

## Helpful commands to start with

`/settings`, `/model`, `/plan <task>`, `/goal set <objective>`, `/history`, `/resume`, `/compact`, `/memory`, `/mcp`, `/skills`, `/plugins`, `/ide`, `/markdown`, `/channels`, `/pages`, `/quit`.
