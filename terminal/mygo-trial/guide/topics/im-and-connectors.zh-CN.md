# IM 渠道、连接器与感叹号命令

IM 渠道让 Telegram、飞书、微信、Discord、Slack 中的会话通过 `zetacode serve` 与 Agent 对话；QQ/OneBot 与企业微信暂停，TIM 尚未实现。只有 `zetacode serve` 承载渠道适配器，`zeta` 与独立 `zetacode` 绝不监听 IM。

## 连接渠道

- 在 `zetacode serve` 中通过设置/web.yml 或 `serve --channels` 启用渠道。`zetacode channels` 只管理 `web.yml`，不会启动第二个宿主。
- `zetacode channels status [--json]` 显示启用/运行/已配置/绑定状态及凭据持有者。
- `zetacode channels login <渠道|实例 ID>` 校验并保存凭据：飞书（`--app-id`、`--app-secret`，可选 `--domain lark`）、Telegram（`--token`）、Slack（`--token xoxb-… --app-token xapp-…` 或 `--oauth`）、Discord（`--token`）、微信（终端二维码，`--timeout`），以及保留的 QQ/OneBot 桥（`--endpoint`、可选 `--token`、`--mode forward|reverse`、`--port`）。
- `zetacode channels logout|enable|disable <渠道> [--json]` 清除凭据或切换 `channels.<id>.enabled`；实例开关需在 serve（IM 页面或重启）中应用。
- TUI 中 `/channels`（别名 `/im`）打开 IM 运行时设置；`/channels status|instances|login <实例 ID>|enable-instance|disable-instance` 操作已注册的 serve。凭据只能在 serve/设置或 CLI 登录时输入，状态输出不会打印。
- Discord 与 QQ 默认拒绝所有入口：启动前在 `web.yml` 配置 `allowedChannels`/`allowedUsers` 或 `allowedGroups`。飞书支持 `allow.mode: allowlist|all` 和群聊提及策略。密钥明文保存在 `web.yml`，请保护该文件，泄露后立即轮换。

## 连接器与外部源

- Zeta 统一使用 **外部源（external source）** 一词；一个外部源可以同时提供聊天之外的文档/搜索等能力（Slack 托管 MCP、LKB 知识库、Board/Calendar API 等）。
- 当前可用的连接器类入口包括上述 IM 渠道、Slack 托管 MCP（`https://mcp.slack.com/mcp`，经 `/mcp` OAuth，是工具源而不是监听器）、只读 Linxira Knowledge Base 视图（`LKB_URL`，可选 `LKB_TOKEN`/`LKB_API_TOKEN`）以及项目级 GitHub/GitLab 集成（`github`、`gitlab`、`issue://`/`pr://`/`mr://`）。
- Notion、Linear、钉钉、腾讯会议、腾讯文档、个人微信/QQ 桥、企业微信与 TIM 仅完成调研尚未实现；请谨慎使用现有 MCP/插件/computer-use 方案。

## 会话路由

- 未绑定聊天进入默认工作区的 **relay 协调者**（`~/.zeta/workspace`）。已确认绑定、活动 bot 会话或运行时覆盖会把聊天 **直达** 某个目标。
- `!workspace use <别名>`、`!workspace bind <别名>`、`!workspace relay` 和 `!agent use` 先预览；10 分钟内用 `!workspace confirm` 应用，或用 `!workspace cancel` 丢弃。待确认状态按实例 + 聊天 + 线程 + 发送者隔离。
- 用 `project:<别名>` 创建的 bot 会话运行在对应仓库中；`!session use` 可切换过去。无法打开的绑定会明确报错，不会回退到默认工作区。
- 自然语言同样可用：协调者的 `im_control` 工具无需 `!` 语法即可管理会话、工作区、语言和模型。

## 系统命令（不消耗模型 token）

```text
!hello / !helo          验证机器人连接，回复平台名
!help                   完整命令参考
!status                 渠道 / 路由 / 工作区 / 语言 / 模型概览
!lang <zh|en>           设置本聊天的回复语言
!model                  按稳定编号 {p-m} 列出模型
!model {p-m}            切换本聊天模型（如 !model {1-1}）
!session list           最近 3 天的默认空间会话，编号 NN-00001
!session new <名称> [project:<别名>]  新建会话
!session use <selector> 切换本聊天/线程到某个会话
!session project <别名|main>  把当前会话绑定到仓库
!session rename <selector> <名称>
!session delete <selector>     删除（relay 会话受保护）
!agent list             可见 Agent 与本聊天目标
!agent use <id>         把本聊天路由到指定 Agent（仅服主；不带 id 清除）
!agent use              清除覆盖
```

## 工作区命令

```text
!workspace help                 用法
!workspace list                 工作区与会话（{n} [别名]）
!workspace open <路径> [别名]    注册目录
!workspace create <路径> [别名]  mkdir -p 并注册
!workspace close <别名>         注销并停止会话
!workspace rename <旧> <新>     重命名别名
!workspace use <别名>           预览直达模式（需 confirm）
!workspace relay                预览切回 relay（需 confirm）
!workspace bind <别名>          预览持久绑定（需 confirm）
!workspace unbind               预览解除绑定（需 confirm）
!workspace bindings             列出本平台绑定
*<别名>                         !workspace use 的简写
*relay / *back / *main          !workspace relay 的简写
```

## AI 与服主命令

```text
!work workspace:<别名> <任务>   在指定工作区执行任务
!work <任务>                    在当前绑定工作区或 relay 执行
!plan <任务>                    制定计划；回复 1 执行、2 压缩后执行、3 新会话、4 取消
!plan-ultra <任务>              启动 Ultra Plan 模式
!draft <任务>                   在新的草稿会话中一次性执行
!正文!                           仅服主可用的直达主 Agent 中继
```

- 全角标点（`！`/`＠`/`＊`/`：`/全角空格）会自动归一化。飞书请使用 `!workspace`；`@workspace` 是旧别名。
- 各平台连接器的完整说明见 `docs/channels.md`、`docs/remote-workspaces.md`、`docs/channels-operations.md`。
