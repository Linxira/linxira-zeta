# 编码 Agent 基础

`zetacode` 是编码 Agent 的 CLI/TUI；`zeta` 是它的纯单进程独立形态，两者都不监听 IM。

## 会话与输入

- 在仓库中运行 `zetacode` 即在该目录开始会话。直接输入任务，或用 `@<路径>` 附加文件/图片。
- 会话默认保存在 `~/.zeta/agent/sessions`（profile 与 `--session-dir` 可改变位置）。`--no-session` 创建临时会话。
- `--continue` 继续上一个会话；`--resume [id]` 打开选择器或按 id 前缀恢复；`--fork <session>` 分叉；`--restore [id]` 恢复并继续未完成回合。
- `Ctrl+C` 或 `Esc` 中断正在运行的回合。`/retry` 重试，`/btw` 在不离开主线的情况下提侧边问题，`/queue` 或 `->`/`=>` 排队后续消息。
- `/compact` 压缩上下文；`/shake` 从较早上下文移除工具结果/图片/思考；`/handoff` 生成交接摘要；`/relay [focus]` 在 `.zeta/relay/` 写入十段式交接文档。

## 工具与审批

- 内置工具包括 `read`、`write`、`edit`、`bash`、`grep`、`glob`、`find`、`web_search`、`task`、`todo`、`ask`、`wait`，以及 MCP/自定义工具。
- `tools.approvalMode` 默认是 `yolo`（不询问）；其他模式会按等级要求审批。可在 `/settings` 修改审批模式和允许的工具。
- 另外提供 `ast_grep`、`ast_edit`、`lsp` 和 `eval`（JavaScript/Python 持久会话、浏览器和可选电脑控制）。
- `read` 可解析 `zeta://`、`skill://`、`memory://`、`git://`、`session://`、`history://`、`local://`、`proc://` 等内部 URL。
- `task` 启动子代理。可用 Agent Hub（`Alt+A` 或 `Ctrl+S`）、`agent://<id>` 消息或 `/agents` 查看和协调子代理。

## 提供商与模型

- 模型定义和凭据位于 `~/.zeta/agent/models.yml`（或 `ZETA_CODING_AGENT_DIR`）。用 `/login`、`/logout` 管理登录，`/model` 选择模型，`/modelpreset` 使用角色预设，`/effort` 调整思考强度。
- `zetacode models` 列出/搜索模型；`zetacode usage` 查看提供商限额。
- `/language` 改变界面语言；`/settings` 打开设置；`/hotkeys` 查看快捷键。
- `--safe-mode` 启动仅核心工具的会话（默认 `read`、`write`、`edit`、`bash`），跳过插件、MCP、技能、规则、上下文文件和记忆，便于排查启动冲突。

## 上下文与配置

- 配置位于 `.zeta/`（项目）和 `~/.zeta/`（用户）。优先级依次为运行时覆盖、`--config` 覆盖层、项目文件、用户文件、模式默认值。
- `AGENTS.md`、`PERSONA.md`、规则、技能和上下文文件会进入提示词；可用设置或参数收窄。
- `/usage` 显示提供商额度和本地活动；`/stats` 或 `zetacode stats` 打开本地统计面板。
- `/export` 导出 HTML；`/share` 生成加密分享链接；`/dump` 输出原始会话数据。

## 建议先试的命令

`/settings`、`/model`、`/plan <任务>`、`/goal set <目标>`、`/history`、`/resume`、`/compact`、`/memory`、`/mcp`、`/skills`、`/plugins`、`/ide`、`/markdown`、`/channels`、`/pages`、`/quit`。
