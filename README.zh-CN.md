<p align="center">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./assets/readme/hero.zh.dark.svg">
  <img src="./assets/readme/hero.zh.light.svg" width="960" alt="Zeta：终端优先的 agent 开发环境，会话是工作单元">
</picture>
</p>

<p align="center">
  <a href="https://github.com/Linxira/linxira-zeta/releases"><img src="https://img.shields.io/badge/zeta-1.5.47-8B5CF6?style=flat-square" alt="Zeta 1.5.47"></a>
  <a href="https://github.com/Linxira/linxira-zeta/actions"><img src="https://img.shields.io/github/actions/workflow/status/Linxira/linxira-zeta/ci.yml?style=flat-square" alt="CI"></a>
  <img src="https://img.shields.io/badge/runtime-Bun-black?style=flat-square&logo=bun&logoColor=white" alt="运行时：Bun">
  <img src="https://img.shields.io/badge/language-TypeScript-3178C6?style=flat-square&logo=typescript&logoColor=white" alt="语言：TypeScript">
  <img src="https://img.shields.io/badge/native-Rust-dea584?style=flat-square&logo=rust&logoColor=white" alt="原生：Rust">
  <img src="https://img.shields.io/badge/Terminal-Apache--2.0-8B5CF6?style=flat-square" alt="Zeta Terminal：Apache-2.0">
  <a href="https://discord.gg/Tt4jpEb2xF"><img src="https://img.shields.io/badge/Discord-join-5865F2?style=flat-square&logo=discord&logoColor=white" alt="社区 Discord"></a>
  <a href="https://github.com/Linxira/linxira-zeta/discussions"><img src="https://img.shields.io/badge/GitHub-Discussions-181717?style=flat-square&logo=github" alt="GitHub Discussions"></a>
</p>

<p align="center">
  <a href="./README.md">English</a> · <strong>简体中文</strong> · <a href="https://discord.gg/Tt4jpEb2xF">社区 Discord</a> · <a href="https://github.com/Linxira/linxira-zeta/discussions">GitHub Discussions</a>
</p>

Zeta 是**能跟着个人、跟着组织一起进步的 Agent 开发环境**。工作单元是**会话**：
上下文、工具、子 agent、计划与验证一起走。编辑器、终端面板、浏览器和页面是 agent
观察并改变世界的地方。

`zeta`/`zetacode` 是 agent，`zetaide` 是终端 IDE，**Zeta Terminal** 是工作区宿主。
运行时 fork 自 OMP **v19.3.0** 并在这里维护
（[ADR-0108](./document/adr/0108-omp-19-3-product-fork.md)）。

## 为什么是 Zeta

- **会话原生，不是文件原生。** 一个会话保存上下文、工具、子 agent、artifact 和验证。
  恢复、分叉、交接或附加另一个 surface 时，不需要重建工作。
- **一个会话，多个 surface。** 可选 Host 运行时，`zetacode`、Zeta Terminal 和范围
  受控的页面共享同一个活动会话。standalone `zeta` 绝不自动启动 Host、IM listener
  或 2FA listener。
- **先计划，再执行，再验证。** `/plan` 与 `/plan-ultra` 产出可审阅的计划；批准后
  进入 `/goal`。TUI、ACP 客户端和网关使用同一套工作流。
- **多个 agent，但没有假装的管理层。** `/vibe` 是 director 与持久 worker；
  `/team` 增加持久 Team catalog、房间、角色和 worktree。一级 worker 可以直接是外部
  ACP agent——Codex、Claude Code、Antigravity、OMP、Pi、DeepSeek Harness——共用同一
  任务契约、看板和 artifact。worker 是任务契约，不是军衔。
- **个人与 Work 隔离。** `work` profile 使用独立的 `~/.zeta-work` 根；个人会话、
  memory 和报告绝不回退到 Work 根。
- **页面也是产品面。** Board、Team、Factory、Resume、Rooms、IM、Models、设置、
  Stats 与 Business 概览都是同源、本地优先的范围页面，使用与 TUI 相同的会话和读模型。

## 产品 surface

浏览器页面不是第二套 agent runtime，而是同一本地会话、Team 与 board 数据的范围投影；
TUI 仍然是控制面。

<p align="center">
  <img src="./assets/readme/zeta-factory.svg" alt="Agent Factory 领导总览示意：完成数、成员活动、Token 趋势与零 Token 报告" width="960">
</p>

**Agent Factory** —— 领导战报总览:今天/本周完成了多少、谁在推进、Token 与产出趋势,
以及零 token 的日报/周报快照。一级 worker 可以是 Codex、Claude Code 或其他 ACP agent;
外部 worker 不能回传 token 时,页面明确写“未上报 / 不适用”,不伪造统计。只从 Work 上报;
personal 保持私有;领导只看聚合和有界摘要,不看原始 prompt 或 transcript。

<p align="center">
  <img src="./assets/readme/zeta-board.svg" alt="Zeta Board 页面示意：Todo、Doing、Done 三列" width="960">
</p>

**Board** —— 卡片、assignee、列和当前工作，带页面 URL 与 workspace 范围。TUI 里用
`/pages board` 打开。

<p align="center">
  <img src="./assets/readme/zeta-team.svg" alt="Zeta Team hub 示意：main、workers、房间与活动" width="960">
</p>

**Team hub** —— main 会话、持久 worker、房间与任务边。worker 有明确的 scope、lease
和契约；页面是投影，不是管理壳。

<p align="center">
  <img src="./assets/readme/zeta-agent.svg" alt="Zeta Team agent 页面示意：任务契约、工具、artifact 与验证" width="960">
</p>

**Team agent detail** —— 任务契约、工具时间线、artifact 和验证证据在同一页。完成的
worker 仍然可检查，不会消失在日志里。

## 后端模式：共享会话，但不是第二套运行时

Zeta 有两种执行姿态，而不是两套产品栈。

| 姿态 | 入口 | 实际运行 | 适用 |
| --- | --- | --- | --- |
| **Standalone Zeta** | `zeta` | 单进程：会话、工具、Team | 不启动 Host、无 IM listener、无 2FA listener 的本地 agent |
| **Zeta Code** | `zetacode` | CLI/TUI agent，本地或 attach | 普通编码 TUI、one-shot、ACP 或 attach |
| **共享 Host** | `zetacode serve` | 可选集成 Host | 共享/常驻会话、IM、Pages/Stats、远程客户端或 2FA |

后端是**集成面**，不是第二调度器：

- 会话和 agent 执行仍在 agent runtime；
- Host 拥有 channel、页面托管、远程访问和 2FA；
- standalone `zeta` 不会静默发现或启动 Host；
- profile 隔离的 Host 不能读取另一个 profile 的会话或页面。

<p align="center">
  <img src="./assets/readme/architecture.zh.dark.svg" alt="Zeta 架构：standalone zeta/zetacode、可选 serve Host、Zeta Terminal 与 zetaide" width="960">
</p>

## TUI 里能做什么

| 命令 | 解锁的能力 |
| --- | --- |
| `/plan`, `/plan-ultra`, `/goal` | 可审阅计划与 Goal 执行 |
| `/vibe`, `/team`, `/team hub` | 持久 worker、Team 角色、房间与 worktree |
| `/chat`, `/roleplay`, `/role`, `/bind` | Personal Harness 对话、扮演与显式仓库绑定 |
| `/history`, `/compact`, `/handoff`, `/fork`, `/rewind` | 会话历史、压缩、交接、分叉与回退 |
| `/pages`, `/usage`, `/settings`, `/model`, `/effort` | 范围页面、成本/用量、设置与模型控制 |
| `/channels` / `/im`, `/live`, `/computer`, `/ambient`, `/loop`, `/macro` | IM 路由、语音、电脑控制、环境输入、循环与录制工作流 |
| `/agents`, `/hotkeys`, `/help` | 活动 agent roster、快捷键与内置功能指南 |

这些是产品命令，不是隐藏调试菜单。会话里输入 `/help` 查看当前列表；
`docs/feature-index.md` 是整理后的功能地图。

## 安装

### 1. Agent

```sh
npm i -g @linxiraos/zeta
zeta --version
zetacode --version
```

这个包同时安装两个入口：

- **`zeta`** —— standalone 单进程 agent。绝不发现/启动 Host，不打开 IM listener，
  也不绑定 2FA。
- **`zetacode`** —— CLI/TUI agent。可本地运行、attach 到已有 Host，或在需要共享会话、
  IM、Pages/Stats、远程访问或 2FA 时用 `zetacode serve` 启动
  （[ADR-0139](./document/adr/0139-standalone-first-serve-optional.md)）。

预编译 CLI 二进制也随 GitHub Release 发布；日常安装和更新优先用 npm 包。

### 2. 终端 IDE

```sh
npm i -g @linxiraos/ide
zetaide --version
```

`@linxiraos/editor` 是暂停的旧 payload，不在当前安装路径中。

### 3. Zeta Terminal

Zeta Terminal 是 [`terminal/`](./terminal) 里的原生工作区宿主，作为独立 Release
资产发布，不是 npm bin。从
[Terminal releases](https://github.com/Linxira/linxira-zeta/releases?q=zeta-terminal-v)
下载 Linux 或 Windows x64 构建。

## 首次运行与操作流程

### Standalone：单进程，无 Host

```sh
zeta
```

适合不需要常驻服务的本地编码、聊天或 Personal Harness 会话。以项目目录为工作目录启动，
或在 Personal Harness 会话里用 `/bind <repo>` 绑定仓库。

### 连接模式：TUI 加可选 Host

```sh
zetacode
```

先启动本地 TUI 会话。如果需要共享/常驻会话、IM channel、范围页面、Stats、远程客户端
或 2FA：

```sh
zetacode serve
```

`serve` 是可选的集成面，不是第二套 agent runtime。

### 常用操作

```sh
zetacode --continue          # 继续最近会话
zetacode --resume            # 选择会话恢复
zetacode pages open team     # 打开范围页面
zetacode stats               # 本地用量/成本/工具面板
zetacode update              # 校验并安装更新
```

恢复、分叉、交接和回退都是**会话操作**，不是文件操作。TUI 对应命令是
`/resume`、`/fork`、`/handoff` 和 `/rewind`。

### Work 与 Personal profile

```sh
zetacode personal            # ~/.zeta
zetacode work                # ~/.zeta-work
zetacode --profile work      # 显式写法
```

两个根完全隔离：设置、auth、会话、memory、serve discovery 和页面都属于选中的 profile。
personal 不会回退到 Work。

### 恢复

```sh
zetacode safe-mode status
zetacode safe-mode backup
zetacode safe-mode bundle
```

Safe Mode 以最小工具面启动，跳过不可信扩展、prompt 和插件状态。恢复点与脱敏诊断包
面向用户自行启动的修复流程，绝不复制 auth store 或原始密钥。

## 接着读

- **产品矩阵、支持与发布线：** [`rep-docs/product.zh-CN.md`](./rep-docs/product.zh-CN.md)
- **运行时文档**（随产品打包，`zeta://docs`）：[`docs/`](./docs/)
- **功能地图：** [`docs/feature-index.md`](./docs/feature-index.md)
- **架构与决策：** [`document/`](./document/) 与 [`document/adr/README.md`](./document/adr/README.md)
- **Terminal：** [`terminal/`](./terminal) 及其 Release 资产
- **社区：** [Discord](https://discord.gg/Tt4jpEb2xF) 与 [GitHub Discussions](https://github.com/Linxira/linxira-zeta/discussions)

<details>
<summary><strong>开发、架构与发布工程</strong></summary>

### 仓库结构

- `packages/` —— TypeScript runtime、CLI/TUI、server/gateway、工具与 SDK
- `crates/` 与 `packages/natives/` —— Rust 原生 addon
- `termide/` —— vendored TermIDE 源码与 `@linxiraos/ide` payload
- `terminal/` —— Zeta Terminal（Wave fork、MyGo host 与 TSP host）
- `docs/` —— 随产品打包的运行时文档
- `document/` —— 内部架构、ADR、roadmap 与发布流程
- `scripts/` —— release、packaging、brand 与 CI 工具

### 本地开发

```sh
bun install
bun check          # format、lint、typecheck 与仓库门禁
bun run check:ts   # 仅 TypeScript typecheck
bun run test:rs    # Rust nextest + doctest
bun run build:pages
```

使用仓库脚本，不要直接调 `tsc`。临时 worktree 和一次性产物放 `temp/`（已 gitignore），
永不提交。完整工程规则、shell/tool 约定、发布门禁和上游政策见
[`AGENTS.md`](./AGENTS.md) 与 [`document/agents/`](./document/agents/)。

### 发布与贡献

- 产品线：**1.5.x**；1.6.0 的 enterprise Hub/Go gateway 由 owner 决定。
- Release 受 CI、release scope 和 changelog 门禁保护；见
  [`document/release.md`](./document/release.md) 与
  [`document/agents/workflow/release-publish.md`](./document/agents/workflow/release-publish.md)。
- 贡献规则：[`CONTRIBUTING.md`](./CONTRIBUTING.md)。
- 安全报告：[`.github/SECURITY.md`](./.github/SECURITY.md)，绝不为漏洞开 public issue。
- 覆盖率会测量和审查，但不设阈值门禁：见
  [`rep-docs/development.zh-CN.md`](./rep-docs/development.zh-CN.md#覆盖率)。

</details>

## 许可证

`retired/zetawork/` —— 历史 Rust 工作台 —— 是 **AGPL-3.0-only**
（[全文](./retired/zetawork/LICENSE)）。它之外全部是 **MIT**，包括 `packages/`、
`crates/`、`sdk/`、`docs/`、`document/`、`scripts/` 和 `rep-docs/`；`termide/`
与 `editor/` 是 **MIT**（[全文](./termide/LICENSE)）。根 [`LICENSE`](./LICENSE)
说明许可分界；派生和 vendored 项目保留自己的许可证，列在
[`THIRD-PARTY-NOTICES.txt`](./THIRD-PARTY-NOTICES.txt)。许可证文本不作翻译。

**简体中文** · [English](./README.md)
