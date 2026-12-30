# 快速上手

Zeta 是一个本地优先、终端优先的编码 Agent，可选提供后端服务、IM 渠道和原生终端工作区界面。

## 产品与入口

- `zetacode` — 主 CLI/TUI，可独立运行、附着到后端、单次打印回答，或提供 RPC/ACP 协议模式。
- `zeta` — 纯单进程独立 Agent，不会发现、启动或附着后端与 IM 宿主。
- `zetaide` — 终端 IDE（TermIDE）；Agent 可把文件和 Markdown 交给它打开。
- **Zeta Terminal** — `terminal/` 下的原生工作区界面，提供标签页、窗格、区块、终端会话和内置帮助（`F1`）。
- `zetacode serve` — 可选的无界面后端/API，用于共享会话、IM 渠道适配器、范围受控页面、2FA 和远程客户端。普通本地启动不需要它。

## 首次运行

1. 安装 Zeta（`npm install -g @linxiraos/zeta` 或桌面/发行包），运行 `zetacode --version` 检查版本。
2. 进入项目目录运行 `zetacode` 开始交互会话。
3. 需要单次回答时运行 `zetacode -p "解释这个仓库"`；需要 JSON 输出时使用 `zetacode --mode json`。
4. 只有需要后端、IM 渠道或范围受控网页时才启动 `zetacode serve`。
5. 用 `zetacode --help` 和 `zetacode <命令> --help` 查看参数和子命令。

## 第一次会话

- 直接输入任务；文件或图片前加 `@`（`@prompt.md @image.png "..."`）即可附加。
- 在输入框输入 `/` 打开斜杠命令菜单；`/hotkeys` 查看快捷键，`/settings` 打开设置。
- 常用命令：`/model`、`/plan`、`/goal`、`/resume`、`/history`、`/compact`、`/usage`、`/skills`、`/mcp`、`/channels`。
- 按 `Esc` 或 `Ctrl+C` 中断正在运行的回合；用 `/quit` 或 `/exit` 退出 TUI。
- 未使用 `--no-session` 时会话保存在 `~/.zeta/agent/sessions`；`--continue` 继续上一个会话，`--resume` 打开会话选择器。

## 后端与远程模式

```sh
zetacode                         # 交互式 TUI；是否使用后端由 backend.enabled 决定
zetacode --standalone            # 纯本地进程，不接触任何后端
zetacode --attach                # 附着到当前工作区/分支的后端会话
zetacode attach --list           # 跨仓库列出会话
zetacode --attach-session <id>   # 在指定后端会话上运行完整 TUI
zetacode --backend-url <url>     # 固定某个后端网关
zetacode --backend-own           # 本次启动独占的隔离后端
zetacode acp                     # 通过 stdio 提供 Agent Client Protocol 服务
```

`--standalone` 不能与显式后端/attach 参数同时使用。后端缺失或存在多个候选时会直接报错，不会静默退回本地会话。

## 文档与帮助

- 在 Zeta Terminal 中按 `F1` 打开用户指南和简短主题页。
- 在会话中可让 Agent 读取 `zeta://feature-index.md`，获得 Zeta 功能与 IM 命令的精选索引。
- 详细页面位于 `docs/`，通过 `zeta://` 提供（源码检出中 `zeta://docs` 会列出全部页面）。建议从 `docs/cli-reference.md`、`docs/user-guide.md`、`docs/zeta-features.md` 开始。
- 问题反馈：<https://github.com/Linxira-OS/linxira-zeta/issues>，或使用 Agent 的 `report_issue` 工具。
