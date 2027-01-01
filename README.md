<p align="center">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./assets/readme/hero.en.dark.svg">
  <img src="./assets/readme/hero.en.light.svg" width="960" alt="Zeta: a terminal-first agent development environment where the session is the unit of work">
</picture>
</p>

<p align="center">
  <a href="https://github.com/Linxira/linxira-zeta/releases"><img src="https://img.shields.io/badge/zeta-1.5.49-8B5CF6?style=flat-square" alt="Zeta 1.5.47"></a>
  <a href="https://github.com/Linxira/linxira-zeta/actions"><img src="https://img.shields.io/github/actions/workflow/status/Linxira/linxira-zeta/ci.yml?style=flat-square" alt="CI"></a>
  <img src="https://img.shields.io/badge/runtime-Bun-black?style=flat-square&logo=bun&logoColor=white" alt="Runtime: Bun">
  <img src="https://img.shields.io/badge/language-TypeScript-3178C6?style=flat-square&logo=typescript&logoColor=white" alt="Language: TypeScript">
  <img src="https://img.shields.io/badge/native-Rust-dea584?style=flat-square&logo=rust&logoColor=white" alt="Native: Rust">
  <img src="https://img.shields.io/badge/Terminal-Apache--2.0-8B5CF6?style=flat-square" alt="Zeta Terminal: Apache-2.0">
  <a href="https://discord.gg/Tt4jpEb2xF"><img src="https://img.shields.io/badge/Discord-join-5865F2?style=flat-square&logo=discord&logoColor=white" alt="Community Discord"></a>
  <a href="https://github.com/Linxira/linxira-zeta/discussions"><img src="https://img.shields.io/badge/GitHub-Discussions-181717?style=flat-square&logo=github" alt="GitHub Discussions"></a>
</p>

<p align="center">
  <strong>English</strong> · <a href="./README.zh-CN.md">简体中文</a> · <a href="https://discord.gg/Tt4jpEb2xF">Community Discord</a> · <a href="https://github.com/Linxira/linxira-zeta/discussions">GitHub Discussions</a>
</p>

Zeta is an **agent development environment that grows with the person and the
organization**. The **session** is the unit of work: its context, tools,
subagents, plans and verification travel together. The editor, terminal panes,
browser and page surfaces are where the agent observes and changes the world.

`zeta`/`zetacode` is the agent, `zetaide` is the terminal IDE, and **Zeta
Terminal** is the workspace host. The runtime is forked at OMP **v19.3.0** and
maintained here ([ADR-0108](./document/adr/0108-omp-19-3-product-fork.md)).

## Why Zeta

- **Session-native, not file-native.** A session keeps its context, tools,
  subagents, artifacts and verification together. Resume it, fork it, hand it
  off, or attach another surface to it without rebuilding the work.
- **One session, several surfaces.** `zetacode`, Zeta Terminal and scoped web
  pages can share the same live session when the optional host is running. A
  standalone `zeta` session never starts a host, IM listener or 2FA listener.
- **Plan, execute, verify.** `/plan` and `/plan-ultra` produce reviewable plans;
  approving one enters `/goal`. The same workflow is available from the TUI,
  ACP clients and the gateway.
- **Multiple agents without a fake management layer.** `/vibe` gives a director
  persistent workers; `/team` adds a durable Team catalog, rooms, roles and
  worktrees. First-level workers can be external ACP agents — Codex, Claude
  Code, Antigravity, OMP, Pi or DeepSeek Harness — under the same task contract,
  board and artifacts. Workers are task contracts, not ranks.
- **Personal and Work stay separate.** The `work` profile uses its own
  `~/.zeta-work` root. Personal sessions, memory and reports never fall back
  into the Work root.
- **The page surface is part of the product.** Board, Team, Factory, Resume,
  Rooms, IM, Models, settings, Stats and the Business overview are scoped,
  local-first pages with the same session and read model as the TUI.

## Product surfaces

The browser pages are not a second agent runtime. They are scoped projections of
the same local session, Team and board data; the TUI remains the control surface.

<p align="center">
  <img src="./assets/readme/zeta-factory.svg" alt="Illustrative Agent Factory leadership view with completed work, member activity, token trend and zero-token reports" width="960">
</p>

**Agent Factory** — the leadership view: what shipped today and this week, who
is moving, token/output trends and zero-token daily/weekly report snapshots.
First-level workers can be Codex, Claude Code or other ACP agents; if an
external worker cannot report tokens, the view says so instead of inventing
accounting. Work is the only source; personal stays private; leaders see
aggregates and bounded summaries, never raw prompts or transcripts.

<p align="center">
  <img src="./assets/readme/zeta-board.svg" alt="Illustrative Zeta Board page with Todo, Doing and Done columns" width="960">
</p>

**Board** — cards, assignees, columns and current work, with a live page URL and
workspace scope. `/pages board` opens it from the TUI.

<p align="center">
  <img src="./assets/readme/zeta-team.svg" alt="Illustrative Zeta Team hub with workers, rooms and live activity" width="960">
</p>

**Team hub** — the main session, durable workers, rooms and task edges. Workers
have explicit scopes, leases and contracts; the page is a projection, not a
management shell.

<p align="center">
  <img src="./assets/readme/zeta-agent.svg" alt="Illustrative live Team agent page with task contract, tools, artifacts and verification" width="960">
</p>

**Team agent detail** — the task contract, tool timeline, artifacts and
verification evidence in one place. A finished worker stays inspectable instead
of disappearing into a log.

## Backend mode: shared sessions, no second runtime

Zeta has two execution postures, not a second product stack.

| Posture | Entry | What runs | Use it when |
| --- | --- | --- | --- |
| **Standalone Zeta** | `zeta` | One process: sessions, tools and Team | You want a local agent with no host, no IM listener and no 2FA listener |
| **Zeta Code** | `zetacode` | The CLI/TUI agent, local or attached | You want the normal coding TUI, one-shot commands, ACP or attach |
| **Shared host** | `zetacode serve` | The optional integration host | Shared/resident sessions, IM, pages/Stats, remote clients or 2FA |

The backend is deliberately an **integration surface**, not a second scheduler:

- sessions and agent execution stay in the agent runtime;
- the host owns channels, page hosting, remote access and 2FA;
- a standalone `zeta` process never silently discovers or starts a host;
- a profile-scoped host cannot read another profile's sessions or pages.

<p align="center">
  <img src="./assets/readme/architecture.en.dark.svg" alt="Zeta architecture: standalone zeta/zetacode, an optional serve host, Zeta Terminal and zetaide" width="960">
</p>

## What you can do from the TUI

| Command | What it unlocks |
| --- | --- |
| `/plan`, `/plan-ultra`, `/goal` | Reviewable plans and goal execution |
| `/vibe`, `/team`, `/team hub` | Persistent workers, Team roles, rooms and worktrees |
| `/chat`, `/roleplay`, `/role`, `/bind` | Personal Harness chat, roleplay and explicit repository binding |
| `/history`, `/compact`, `/handoff`, `/fork`, `/rewind` | Session history, compaction, transfer, branching and rewind |
| `/pages`, `/usage`, `/settings`, `/model`, `/effort` | Scoped pages, cost/usage, settings and model control |
| `/channels` or `/im`, `/live`, `/computer`, `/ambient`, `/loop`, `/macro` | IM routing, voice, computer use, ambient input, loops and recorded workflows |
| `/agents`, `/hotkeys`, `/help` | Live agent roster, keys and the built-in feature guide |

These are product commands, not a hidden debug menu. Type `/help` inside a
session for the current list; `docs/feature-index.md` is the curated map.

## Install

### 1. The agent

```sh
npm i -g @linxiraos/zeta
zeta --version
zetacode --version
```

The package installs both entry points:

- **`zeta`** — the standalone single-process agent. It never discovers or starts
  a host, never opens an IM listener and never binds 2FA.
- **`zetacode`** — the CLI/TUI agent. Run it locally, attach it to an existing
  host, or start one with `zetacode serve` when a surface needs shared sessions,
  IM, pages/Stats, remote access or 2FA
  ([ADR-0139](./document/adr/0139-standalone-first-serve-optional.md)).

Prebuilt CLI binaries are also published as GitHub release assets. Use the
npm package for the normal install and update path.

### 2. The terminal IDE

```sh
npm i -g @linxiraos/ide
zetaide --version
```

`@linxiraos/editor` is a paused legacy payload and is not part of the current
install path.

### 3. Zeta Terminal

Zeta Terminal is the native workspace host in [`terminal/`](./terminal). It is
shipped as its own release asset, not as an npm bin. Download the Linux or
Windows x64 build from the
[Terminal releases](https://github.com/Linxira/linxira-zeta/releases?q=zeta-terminal-v).

## First run and operating model

### Standalone: one process, no host

```sh
zeta
```

Use this when you want a local coding, chat or Personal Harness session without
running an always-on service. Start with the project directory as the working
directory, or use `/bind <repo>` from a Personal Harness chat.

### Connected: TUI plus an optional host

```sh
zetacode
```

Run a local TUI session. If you want shared/resident sessions, IM channels,
scoped pages, Stats, remote clients or 2FA:

```sh
zetacode serve
```

`serve` is optional. It owns integration surfaces, not a second agent runtime.

### Common operations

```sh
zetacode --continue          # continue the latest session
zetacode --resume            # pick a session to resume
zetacode pages open team     # open a scoped page
zetacode stats               # local usage/cost/tool dashboard
zetacode update              # verify and install an update
```

Resume, fork, handoff and rewind are session operations, not file operations.
The TUI equivalents are `/resume`, `/fork`, `/handoff` and `/rewind`.

### Work and Personal profiles

```sh
zetacode personal            # ~/.zeta
zetacode work                # ~/.zeta-work
zetacode --profile work      # explicit form
```

The two roots are isolated: settings, auth, sessions, memory, serve discovery
and pages belong to the selected profile. There is no fallback from personal to
Work.

### Recovery

```sh
zetacode safe-mode status
zetacode safe-mode backup
zetacode safe-mode bundle
```

Safe Mode starts with a minimal tool surface and avoids untrusted extensions,
prompts and plugin state. Recovery points and redacted diagnostics are designed
for a user-launched repair path; they never copy auth stores or raw keys.

## Where to go next

- **Product matrix, support and release lines:** [`rep-docs/product.md`](./rep-docs/product.md)
- **Runtime documentation** (shipped, served as `zeta://docs`): [`docs/`](./docs/)
- **Feature map:** [`docs/feature-index.md`](./docs/feature-index.md)
- **Architecture and decisions:** [`document/`](./document/) and [`document/adr/README.md`](./document/adr/README.md)
- **Terminal:** [`terminal/`](./terminal) and its release assets
- **Community:** [Discord](https://discord.gg/Tt4jpEb2xF) and [GitHub Discussions](https://github.com/Linxira/linxira-zeta/discussions)

<details>
<summary><strong>Development, architecture and release engineering</strong></summary>

### Repository shape

- `packages/` — TypeScript runtime, CLI/TUI, server/gateway, tools and SDKs
- `crates/` and `packages/natives/` — Rust native addons
- `termide/` — vendored TermIDE source and `@linxiraos/ide` payloads
- `terminal/` — Zeta Terminal (Wave fork, MyGo host and TSP host)
- `docs/` — runtime documentation shipped with the product
- `document/` — internal architecture, ADRs, roadmap and release procedure
- `scripts/` — release, packaging, brand and CI tooling

### Local development

```sh
bun install
bun check          # format, lint, typecheck and repository gates
bun run check:ts   # TypeScript typecheck only
bun run test:rs    # Rust nextest + doctest
bun run build:pages
```

Use the repository's scripts rather than invoking `tsc` directly. Scratch
worktrees and one-off artifacts belong in `temp/` (gitignored); never commit
them. The full engineering rules, shell/tool conventions, release gates and
upstream policy are in [`AGENTS.md`](./AGENTS.md) and
[`document/agents/`](./document/agents/).

### Release and contribution notes

- Product line: **1.5.x**; 1.6.0 enterprise Hub/Go gateway is owner-gated.
- Releases are gated by CI, release scope and changelog checks; see
  [`document/release.md`](./document/release.md) and
  [`document/agents/workflow/release-publish.md`](./document/agents/workflow/release-publish.md).
- Contribution rules: [`CONTRIBUTING.md`](./CONTRIBUTING.md).
- Security reports: [`.github/SECURITY.md`](./.github/SECURITY.md); never open
  a public issue for a vulnerability.
- Coverage is measured and reviewed, not threshold-gated: see
  [`rep-docs/development.md`](./rep-docs/development.md#coverage).

</details>

## License

`retired/zetawork/` — the historical Rust workbench — is **AGPL-3.0-only**
([text](./retired/zetawork/LICENSE)). Everything outside it is **MIT**,
including `packages/`, `crates/`, `sdk/`, `docs/`, `document/`, `scripts/` and
`rep-docs/`; `termide/` and `editor/` are **MIT**
([text](./termide/LICENSE)). The root [`LICENSE`](./LICENSE) states the split;
derived and vendored projects keep their own licences, listed in
[`THIRD-PARTY-NOTICES.txt`](./THIRD-PARTY-NOTICES.txt). The licence text is not
translated.

**English** · [简体中文](./README.zh-CN.md)
