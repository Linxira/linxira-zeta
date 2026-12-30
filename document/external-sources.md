# 外部源（External Sources）：定义、能力矩阵与适配器清单

> 状态：2026-12-30 整理。本文是 Zeta 内部正本，统一“外部源”术语、能力分类、
> 已实现适配器、特殊个人号源和待调研服务。运行时的渠道 CLI/配置见
> [`docs/channels.md`](../docs/channels.md)；插件与外部源 ingress 契约见
> [`document/plugin-system.md`](./plugin-system.md)、
> [`document/personal-account-channels.md`](./personal-account-channels.md)、
> [ADR-0233](./adr/0233-personal-agent-source-operation-adapters-and-subagent-binding.md)、
> [ADR-0182](./adr/0182-slack-dual-entry-channel-and-hosted-mcp.md)。
>
> **术语区分**：本文的“外部源”是外部服务/账号接入；[`external-sources-and-tool-exposure.md`](./external-sources-and-tool-exposure.md)
> 讨论的是外来项目配置来源（`.claude/**`、`.codex/**` 等）与工具暴露，不是同一个概念。

## 1. 定义

**外部源（External Source）**：Zeta 连接的一个外部服务、账号或本地桥接来源。
一个外部源可以同时暴露多个**能力（capability）**，而不是按“IM / 知识库 / Issue”
互斥分类。DeepSeek Harness 等产品使用的“连接器（connector）”是外部产品的叫法；
Zeta 产品面和文档统一使用 **外部源**。

| 概念 | 含义 |
| --- | --- |
| **外部源（source）** | 一个外部服务/账号/桥，例如飞书、Slack、Notion、Linear、个人微信桥 |
| **能力（capability）** | 该源提供的行为面：消息渠道、知识/文档、日历/会议、工作项/PR、代码评审/CI、自动化事件 |
| **接口（interface）** | 信息源（inbound）与操作源（outbound/action）分离，见 ADR-0233 |
| **实现（implementation）** | 官方 API、协议桥、数据库桥、UI 自动化/computer-use、MCP server 或插件适配器 |
| **绑定（binding）** | 所有者写入的源/聊天 → agent/session 绑定；只允许主 agent 或显式长期子代理，不自动 spawn |

### 1.1 能力分类

| 能力 | 说明 | 例子 |
| --- | --- | --- |
| **消息渠道 / Channel** | 实时消息 ingress/egress，群聊/私聊/线程/@/文件等 | 飞书/Lark、Slack、微信、Telegram、Discord、QQ/OneBot |
| **知识库 / 文档源** | 搜索、读取、创建、更新文档/页面/文件 | Notion、腾讯文档、飞书文档、Slack 文件/Canvas |
| **日历 / 会议源** | 日历事件、会议创建/查询/提醒 | 腾讯会议、飞书日历 |
| **工作项 / Issue / PR 源** | 任务、issue、PR/MR、评论、状态 | Linear、GitHub、GitLab、Gitea |
| **代码评审 / CI 源** | diff、checks、review、合并状态、CI 日志 | GitHub、GitLab、Gitea |
| **自动化 / 事件源** | webhook、定时事件、通知触发、外部事件进入会话 | 外部源事件桥、GitHub webhook |
| **环境事件 / 自主动作流** | 插件流提供的外发/动作事件、游戏事件、自主代码/研究事件；默认只观察，不唤醒、不消耗五感 | 插件 stream（ADR-0241，运行时尚未实现） |

一个外部源可以同时有多个能力：例如飞书/Lark 是消息渠道 + 文档 + 日历；Slack 是
消息渠道 + 文档/搜索；Notion 是知识/文档；Linear 是工作项；腾讯会议是日历/会议。
“某服务是 IM 还是知识库”这种二选一分类不成立。

## 2. 当前已实现/暂停的适配器

| 外部源 | 能力 | 状态 | 实现与边界 |
| --- | --- | --- | --- |
| **飞书 / Lark** | 消息渠道 | **已实现** | `packages/channels/src/feishu.ts`；appId/appSecret，`domain: feishu \| lark`；国际版 Lark 已支持；群/DM/线程/成员事件等见 `docs/channels.md` |
| **Slack** | 消息渠道（已实现）+ 知识/搜索（托管 MCP，已可用） | **双绑定，独立认证** | 消息：`packages/channels/src/slack.ts`，Socket Mode + Web API（`xoxb-` + `xapp-`）；知识：`https://mcp.slack.com/mcp` 托管 MCP（OAuth user token），不是入站通道；详见 §2.1 与 ADR-0182 |
| **Telegram** | 消息渠道 | **已实现** | `packages/channels/src/telegram.ts`；Bot API |
| **Discord** | 消息渠道 | **已实现** | `packages/channels/src/discord.ts`；Bot API |
| **微信** | 消息渠道（1:1） | **已实现（iLink）** | `packages/channels/src/wechat.ts`；官方 iLink 1:1，不支持个人微信群；个人号群/朋友圈不走核心 |
| **QQ / OneBot v11** | 通用 Bot 渠道 | **保留代码 / owner-paused** | `packages/channels/src/onebot.ts`；OneBot v11 是通用 bot 协议客户端，**不是官方 QQ Bot**；需用户自备 bridge，Zeta 不打包/不自动安装、不做 live 验收；ADR-0035 |
| **企业微信 WeCom** | 消息渠道 / 办公 | **不做（owner-paused）** | 无 adapter；2026-12-30 明确企业微信暂时不做；重开需 owner 新裁定 + 新 ADR |
| **TIM** | 消息渠道 | **PLANNED / 无代码** | 仅规划 |
| **个人微信号（真号）** | 特殊外部源 | **用户自备桥/computer-use** | Zeta 不发布数据库解密器、不自动安装桥；见 `document/personal-account-channels.md` |
| **个人 QQ 号（真号）** | 特殊外部源 | **用户自备桥/computer-use** | OneBot/协议桥/UI 自动化由用户自备；不作为官方 QQ Bot；见下节 |

> QQ/WeCom 暂停规则仍按 [ADR-0035](./adr/0035-pause-qq-wecom-channels.md)：
> 不新增官方 QQ Bot API adapter，不打包/自动安装 OneBot bridge，不做 live 验收；
> 现有 OneBot v11 源码保留但不承诺支持。企业微信没有 adapter，当前明确不做。

### 2.1 Slack 双绑定现状（2026-12-30 调研）

Slack 在 Zeta 里是**两个独立绑定、独立认证**，不是同一个 adapter：

| 绑定 | 形态 | 认证与运行归属 | 提供能力 | 边界 |
| --- | --- | --- | --- | --- |
| **Socket Mode IM 通道** | `channels.instances[]` 的 `platform: slack`；`packages/channels/src/slack.ts` | `xoxb-` bot token + `xapp-` app-level token；`zetacode serve` 唯一托管；有 allowlist、account lease、binding、agent turn | 收发消息、DM/群/线程/附件、`conversations.history/replies` 上下文、发现、bot 成员事件 | 仅 `xoxb-`（不接受 `xoxp-` user token；不支持 `xoxe.xoxb-` 轮换 token 刷新）；OAuth v2 只能拿 bot token，`xapp-` 需手工补；无全局搜索/Canvas/Lists/用户/团队详情/工作流执行；无 HTTP Events API；bot 需被邀请进频道；Socket Mode app 不能在公共 Slack Marketplace 发布 |
| **Slack 托管 MCP** | `https://mcp.slack.com/mcp`，经现有 MCP 配置 / `mcp_manage` / `/mcp reauth slack` | 注册 Slack app 的 `client_id`/`client_secret` + OAuth **user token**；按 profile 存储；无 DCR；若 workspace 开启 app approval 需管理员批准；仅 internal/Marketplace app | 搜索、读频道/线程、Canvas、文件、用户/团队信息、Lists/待办（以 Slack 当前 MCP 工具列表为准） | JSON-RPC 2.0 / Streamable HTTP，不支持 SSE；**不监听 Slack 事件、不创建 `channels.instances[]`、不参与 allowlist/lease/binding、不会自动启动 turn** |

- 现有实现与文档：`docs/channels.md#slack`、`docs/mcp-config.md`、ADR-0182；托管 MCP 已在
  `docs/mcp-config.md` 记录显式 OAuth 配置（`authorizationUrl`、`tokenUrl`、`scope`、`resource`）。
- 搜索注意：`search.messages` 是 legacy，要求 user token `search:read`；新推荐
  `assistant.search.context` / Real-time Search API，bot token 调 RTS 需要事件里的
  `action_token`。不要误用 bot token 调 `search.messages`。
- 工作项/PR/代码评审不应硬塞进 Slack；由 GitHub/Linear 等独立外部源承担，Slack 只做
  消息/知识/通知面。
- **分阶段计划**：
  1. **P0 术语/现状统一**：产品面用“外部源”，Slack 明确“IM 通道 = 消息入口，MCP = 知识工具”。
  2. **P1 只读外部源视图**：把现有 `channels.instances[]`、MCP server、未来插件 source 汇总为外部源卡片；不新建存储/调度器，不泄露 secret。
  3. **P2 Slack 知识能力优先走现有托管 MCP**：复用 OAuth 配置，不自动创建 preset；提示需要 Slack app + 管理员批准。
  4. **P3 原生 Slack Web API 能力插件（按需）**：仅当 MCP 受组织策略阻塞或需要 host 后台确定性调用时，补 `canvases.*`、`files.*`、`users.info`、`team.info` 等独立能力模块，不膨胀 `slack.ts` 通道。
  5. **P4 工作项/PR/代码评审**：由 GitHub/Linear 等独立外部源提供。
  6. **P5 OneBot/WeCom**：维持 owner-paused，不改 OneBot 行为、不自动安装 bridge。

## 3. 计划中的外部源（调研完成，尚未实现）

以下条目**尚未实现**；调研结论见 §2.1、§3.1、§3.2，排期由 owner 决定。

| 外部源 | 主要能力 | 状态/建议 | 约束 |
| --- | --- | --- | --- |
| **Notion** | 知识库/文档 | **调研完成；候选 P1 MCP 外部源插件（只读优先），未实现** | 官方托管 MCP `https://mcp.notion.com/mcp`（Streamable HTTP）；OAuth 2.0 + PKCE（必需）+ DCR/CIMD 元数据；connection capabilities + OAuth 页面选择器决定范围；不是 IM；REST API `2026-12-01`、MCP Beta、legacy `/sse` 2027-02-23 退役；写操作/事件后置 |
| **Linear** | 工作项/Issue/PR | **调研完成；候选 P1 首选 MCP 外部源插件（默认只读），未实现** | 官方托管 MCP `https://mcp.linear.app/mcp`（Streamable HTTP）与只读 `/mcp/readonly`；OAuth 2.1 + DCR，支持 API key Bearer 兜底；`read`/`write`/`issues:create`/`comments:create`/`admin` scopes；不是 IM；GraphQL/webhooks 后续；DCR 长期需关注 CIMD |
| **钉钉 DingTalk** | 消息渠道（IM）+ 文档/日历/待办（后续 MCP） | **调研完成；候选首批 IM adapter（Stream Mode），未实现** | 企业自建应用 `ClientId/ClientSecret`；需企业管理员/开发者权限、权限点与发布审批；标准版 QPS/月 API 额度；Stream Mode 出站 WebSocket 无需公网；首版不做 HTTP callback、外部群、自定义机器人、MCP；新增平台需 owner 决定 + 新 ADR |
| **腾讯会议** | 日历/会议（MCP/API 外部源） | **调研完成；不做 IM** | 企业自建应用 AK/SK 或 OAuth2；Webhook 需公网 URL；官方 MCP 是云端 MCP + 本地 Python proxy + 个人 Token（18 tools，仅操作本人账号会议）；后续再评估 |
| **腾讯文档** | 知识库/文档（MCP/API 外部源） | **调研完成；不做 IM；靠后** | OpenAPI v2/v3 + OAuth2 三方应用；官方 MCP 用个人/空间 Token，需超级会员/Plus 且有限额；文档/表格写风险高；后续再评估 |
| **Slack 扩展能力** | 文档/搜索/Canvas/文件 | **调研完成；IM 保留；知识能力优先现有托管 MCP** | 现有 Socket Mode IM 通道不变；MCP 需 Slack app client id/secret + OAuth user token + 管理员批准；原生 Web API 仅在 MCP 受限时按需补；见 §2.1 |
| **飞书/Lark 扩展能力** | 文档/知识库/日历 | 现有 IM（含 `domain: lark`）已实现；扩展能力后续评估 | Lark 国际版 IM 不是缺口；后续是 Lark CLI/Channel SDK/业务 MCP 能力层；与现有飞书渠道共用外部源记录，不重复建源 |
| **GitHub / GitLab / Gitea** | 工作项/PR/代码评审/CI | 已有 GitHub/GitLab/Tea 工具；官方 `code-review` 插件候选 | 复用现有工具/认证与 worktree；不新建 Git 引擎 |
| **企业微信 WeCom** | — | **暂不做** | 2026-12-30 owner 明确；不作为外部源首批；官方长连接新能力不绕过 ADR-0035 |

### 3.1 中国区外部源调研结论（2026-12-30）

- **钉钉**：官方机器人支持 Stream Mode（`POST /v1.0/gateway/connections/open` 获取 endpoint/ticket → WebSocket，topic `/v1.0/im/bot/messages/get`），不需要公网 IP/域名/证书，形态接近飞书长连接；企业自建应用用 `ClientId/ClientSecret` + access token。需管理员/开发者权限、权限点与发布审批，标准版有 QPS 20/60、每月 10000 次付费 API 额度等限制；企业自建机器人仅本组织成员/内部群，外部群需自定义机器人（首版不做）。官方也有 MCP 广场（日程/待办/AI 表格/文档/通讯录，可按 `ACTIVE_PROFILES` 裁剪），但**先做 Stream Mode IM channel，不做 MCP**。
- **腾讯会议**：REST API 支持企业自建应用 AK/SK（TC3-HMAC-SHA256）或三方应用 OAuth2；事件订阅 Webhook 需公网 URL + Token/EncodingAESKey。官方 MCP（2026-12-28 文档）是云端 `mcp.meeting.tencent.com` + 本地 Python proxy/Skills，注入 `X-Tencent-Meeting-Token`，18 tools，绑定个人账号、只能操作自己账号会议。它是**日历/会议 外部源（MCP/API），不是 IM**；后续评估是否接受本地 Python proxy 形态，或改走企业 REST API。
- **腾讯文档**：OpenAPI v2/v3 + OAuth2 三方应用（Access Token 30 天 / Refresh Token 1 年），权限分免审/需审；官方 MCP 使用空间 MCP Token（1 年有效，可重置），文档称需超级会员/Plus，免费/会员/Plus 有每日限额；文档/表格写操作风险高。它是**知识/文档 外部源（MCP/API），不是 IM**，优先级低于 Notion/Linear/腾讯会议。
- **飞书/Lark**：Feishu 与 Lark 国际版 IM 都已实现（`domain: feishu | lark`、`open.larksuite.com`、SDK `Lark.Domain.Lark`）；Lark 自建应用同样需租户管理员审核。Lark CLI / Channel SDK / 业务 MCP 属于后续外部源/技能层扩展，不是补 IM。
- **企业微信**：官方 2026-09 已有智能机器人长连接（`wss://openws.work.weixin.qq.com`，BotID/Secret），但 ADR-0035 的 owner-paused 仍有效；当前 no-sync，不绕过暂停决定，重启需新 owner 裁定 + 新 ADR。
- **QQ / TIM**：QQ 仅保留 OneBot v11 通用 bot 协议源码，保持 paused；TIM 仍 PLANNED，不排期。

### 3.2 Notion / Linear 调研结论（2026-12-30）

- **形态**：两者都走**外部源插件（MCP 工具型）**，不是 `packages/channels` 的 IM adapter；不新增 `ChannelPlatform`，不新建 OAuth/凭据存储，不新增第二事件总线/调度器。
- **复用现有 MCP**：Zeta 现有 MCP 已支持 Streamable HTTP、OAuth 自动发现、PKCE、DCR、token refresh、profile 凭据存储与 `mcp_manage` / `/mcp reauth`；Notion/Linear 首版只需配置/插件封装，不需要新协议代码。
- **缺口**：ADR-0206/0233 规划的 `zeta.sources[]` / `registerSource` / `ingress.yml` / 外部源事件接入尚未实现；`personal-agent/ingress-db.ts` 目前只有去重/游标存储，没有源适配器运行时或 webhook 入口。因此首版是 **MCP 工具型外部源插件**；webhook/自动事件后置到 ingress 运行时落地之后。
- **Linear（P1 先做）**：官方 MCP `https://mcp.linear.app/mcp`（只读 `/mcp/readonly`），OAuth 2.1 + DCR，也支持 API key Bearer；scope 含 `read`/`write`/`issues:create`/`comments:create`/`admin`；GraphQL API 与 webhook 完整（webhook 需公网 HTTPS 非 localhost、`Linear-Signature` HMAC + `webhookTimestamp`，创建通常需 admin）。速率限制 API key 2,500 req/h/user、OAuth app 5,000 req/h/user/app；官方不建议 polling。首版默认只读，写操作按 scope/现有 approval 门控。
- **Notion（P1 同批，只读优先）**：官方 MCP `https://mcp.notion.com/mcp`，Streamable HTTP；OAuth 2.0 + PKCE（必需）+ DCR/CIMD 元数据；实际权限由 connection capabilities + OAuth 页面选择器决定；MCP 仍是 Beta，工具名/参数会变（如 2026-12-04 弃用 `notion-query-multiple-data-sources`），REST API 最新 `2026-12-01` 有 breaking changes，legacy `/sse` 2027-02-23 退役；速率限制按 connection 600 req/min（Business/Enterprise）或 180 req/min，`query data source` 约 3 req/s，429/529 需 `Retry-After`。首版搜索/读取/评论，写入可选；页面内容视为不可信文本（prompt injection）。
- **Webhook/事件（later）**：两者 webhook 都要求公网 HTTPS 非 localhost URL，需要 serve-only transport + HMAC 验签 + 重放保护 + 持久游标/去重；首版不接事件，按需调用 MCP 工具。
- **实现边界**：插件放外部 `Linxira/zeta-plugins` 或用户插件，不新增 `plugins/official/`；插件只声明设置/工具/可选 `.mcp.json`，复用 MCP manager 与 `/mcp reauth`，不内嵌 client secret/token；工具默认 `toolExposure: "on-demand"`、只读优先；正式 `sources`/`capabilities` manifest 字段需按 ADR-0206/0233 落地，当前不发明私有字段冒充外部源运行时。

## 4. 外部源架构

### 4.1 接口与所有权（ADR-0233）

- **信息源接口（inbound）**：适配器拥有连接、重连/退避、游标和规范化，向 host 提交
  有界、带 provenance 的事件；host 拥有准入、去重、生命周期和投递。
- **操作源接口（outbound/action）**：适配器声明可执行操作（text/image/file/link、
  主动发送、channel actions、workspace/computer actions），不支持的操作明确拒绝。
- **共用注册表**：IM 和外部源使用同一 registry/contract；插件可以实现其一或两者。
- **适配器惰性加载**：不能自己授权工具、不能读取原始凭据、不能选择绑定目标。
- **所有者边界**：凭据、绑定和 consent 由所有者写入；IM 仍在 `web.yml`，
  外部源绑定/凭据在 `ingress.yml`（ADR-0206/0233）；模型/插件/persona 不能写绑定文件。
- **无第二调度器/存储**：适配器自己拥有 I/O loop；host 负责准入、去重、投递；
  个人外部源去重/游标在 `personal_agent.db`，Team ingress 在 `rooms.db`。
- **绑定目标**：只允许主 agent 或显式 `longTerm` 的直接子代理；普通子代理隐藏并服务端拒绝；
  绑定不自动 spawn。

### 4.2 实现类型

| 类型 | 用途 | 规则 |
| --- | --- | --- |
| **官方 API** | 飞书/Lark、Slack、GitHub、Notion/Linear（计划） | 首选有稳定认证/权限模型的官方 API；凭据走 AuthStorage/secretstore |
| **MCP server** | 有官方/社区 MCP 的外部服务 | 作为能力后端之一，不等同外部源定义；逐服务器同意/allowlist，禁止自动安装 |
| **协议桥（protocol bridge）** | OneBot/QQ 等 | 用户自备 bridge；Zeta 不打包、不自动安装、不做 live 承诺；owner-paused 规则优先 |
| **数据库桥（db-bridge）** | 个人号本地 DB（如 Linux 微信 SQLCipher） | 用户自备 adapter/插件；只读、显式同意、版本固定、不写客户端 DB；见 `personal-account-channels.md` |
| **UI 自动化 / computer-use** | 个人号/无 API 客户端 | 复用现有 `computer` 工具与 scope/approval；默认后台、必要时 takeover/refuse；不注入进程 |
| **插件适配器** | 通用外部源、自定义服务 | 通过现有 Zeta 插件系统安装/启停；声明能力、工具、权限、凭据引用；不新增第二插件运行时 |

### 4.3 外部源记录（建议 schema）

后续在插件 manifest / 外部源注册表里统一描述（不替代 ADR-0233 的接口）：

```jsonc
{
  "id": "feishu",
  "name": "Feishu / Lark",
  "capabilities": ["channel", "docs", "calendar"],
  "implementation": "official-api",
  "auth": { "type": "app-credentials", "secretRefs": ["feishu.appId", "feishu.appSecret"] },
  "tools": ["feishu_chat_send", "feishu_doc_read"],
  "events": ["message", "doc_comment"],
  "consent": { "read": true, "write": false, "proactive": false }
}
```

- `capabilities` 是该源**声明**的能力；owner config 只能收窄，不能扩宽。
- `implementation` 说明传输实现；同一能力可以由不同实现提供，但 UI 以能力为主。
- ADR-0233 里的内部字段 `connectorType` 是内部兼容名；产品面与后续 schema 使用
  `adapterKind` / `sourceKind`，不把 “connector/连接器” 当产品术语。
- `secretRefs` 只引用凭据，不内嵌 secret；状态/日志/DB 不落密钥。
- `events` 进入现有会话/Team/通知，不新建第二事件总线或调度器。

### 4.4 外部源页面 / 插件宿主

- Zeta/Zeta Terminal 共用现有插件系统（`document/plugin-system.md`、`docs/plugins.md`）；
  Terminal 补原生插件/外部源管理页，复用 `zetacode` 插件生命周期和 pages host API。
- 页面按外部源卡片展示：连接状态、账号、能力 badges、已授权 scopes、工具列表、
  权限/审批、登录/退出、撤销；自定义索引与官方目录 `zeta-official` 分开。
- 官方插件源码放外部 `Linxira/zeta-plugins`，主仓不新增 `plugins/official/`。
- 代码评审（GitHub/GitLab/Gitea）作为可选官方插件/面板，复用现有工具和 worktree；
  不把 Code Review 塞进核心 Git 引擎。

## 5. 个人号特殊外部源

个人号（微信/QQ）不是官方机器人渠道，而是**特殊外部源**：用户自备桥、数据库读取器
或 computer-use 适配器，Zeta 不发布解码器、不自动安装 bridge、不取 root、不把桥代码
复制进核心。详细路线、证据和限制见
[`document/personal-account-channels.md`](./personal-account-channels.md)。

2026-12-30 同步的公开研究仓库
[`BoHuYeShan/personal-channel-research`](https://github.com/BoHuYeShan/personal-channel-research)
（docs-only，MITNC-1.1）补充了以下边界：

- **微信**：Linux 官方客户端 + SQLCipher 只读解密（passphrase/key 提取需 ptrace/版本固定），
  UI 只做发送/回补；Windows/macOS 无障碍树不适合长期 UI 路线；跨平台 key 不可复用。
- **QQ**：Windows UIA 只读当前/最近消息（测试基线 `9.9.31.49738`，约 76 条带发送者消息），
  不注入/不解密 DB；Linux QQ 优先 AT-SPI/Electron；纯协议/无头客户端有风控；QQ DB key
  依赖 OIDB/hook，不作为稳定主路线。
- **通用边界**：只使用测试账号/离线副本/合成数据；固定客户端版本并关闭自动更新；
  不向仓库/日志写入密钥、账号、群号、聊天内容、token、cookie；非官方客户端/协议/注入
  可能违反 ToS 并导致风控；不绕过平台安全策略。
- **事件模型**：实时源（DB/协议/OneBot）→ 历史回补 → 去重合并 → 标准事件库 →
  Agent/发送适配器；统一事件带 `channel/accountId/chatType/roomId/messageId/senderId/
  timestamp/parts/mentions/replyTo/source`。

## 6. 审批与合规约束

- **钉钉**：企业应用通常需要企业管理员/开发者权限、应用权限点、可见范围和发布审批；标准版有 QPS/月 API 额度限制。调研结论是先做 Stream Mode IM adapter（新增平台需 owner 决定 + 新 ADR），MCP/文档/日历后续；首版不做 HTTP callback、外部群、自定义机器人。
- **企业微信 WeCom**：无 adapter，owner-paused；2026-12-30 明确暂不做；官方长连接新能力不改变暂停决定。
- **QQ Bot**：官方 QQ Bot API 需要平台/开发者审批；OneBot v11 是通用 bot 协议，
  不是官方 QQ Bot，需要用户自备 bridge；当前保留代码但 paused，不自动安装。
- **腾讯会议 / 腾讯文档**：企业自建应用/三方应用需要管理员权限、权限点/应用审核；腾讯文档官方 MCP 还有超级会员/空间 Token 门槛；都按 MCP/API 外部源评估，不做 IM。
- **Slack**：Socket Mode IM 通道用 bot/app token；托管 MCP 用注册 Slack app 的 client id/secret + OAuth user token，无 DCR，受管理员审批/workspace 策略限制；两者独立认证、可同时启用、互不等同。
- **Notion / Linear / 飞书/Lark**：OAuth/API token 的 scopes 与管理员同意；
  凭据只存 AuthStorage/secretstore；逐能力授权、可撤销、审计；不向子进程传全量环境。
- **个人号**：见上节；用户明确授权、测试账号、版本固定、只读 DB、UI 发送/回补。

## 7. 当前状态与下一步

- **已实现**：飞书/Lark（含 `domain: lark`）、Slack（Socket Mode IM + 托管 MCP 知识面）、Telegram、Discord、微信（iLink 1:1）消息渠道；OneBot v11 源码保留但 owner-paused；WeCom 不做。
- **调研完成**：Slack 双绑定/托管 MCP（§2.1）、钉钉 Stream Mode、腾讯会议/腾讯文档 MCP 边界、飞书/Lark 国际版现状、WeCom/QQ/TIM 边界（§3.1）、Notion/Linear 官方 MCP/认证/审批与实现边界（§3.2）。
- **建议优先级**：
  1. 术语/外部源只读视图统一（不新建存储/调度器）；
  2. Slack 知识能力优先复用现有托管 MCP；
  3. Linear/Notion 作为最低风险的 MCP 外部源插件首批候选（Linear 先做，Notion 同批只读优先；共享同一插件骨架，不做事件型 ingress）；
  4. 若本轮做新 IM 平台：钉钉 Stream Mode IM adapter（先写新 ADR，明确新增平台范围；不做 MCP/HTTP callback/外部群）；
  5. 腾讯会议 MCP 后续评估；腾讯文档更靠后；
  6. WeCom/QQ/TIM 保持 no-sync/paused。
- **后续**：外部源 schema/注册表与插件宿主、Terminal 原生插件/外部源管理页、官方 `code-review` 插件、个人号用户自备桥规范/示例。

## 8. Links

- [Channels runtime docs](../docs/channels.md) / [MCP configuration](../docs/mcp-config.md)
- [Plugin system](./plugin-system.md) / [Plugins runtime docs](../docs/plugins.md)
- [Personal account channels](./personal-account-channels.md)
- [ADR-0233 personal-agent source/operation adapters](./adr/0233-personal-agent-source-operation-adapters-and-subagent-binding.md)
- [ADR-0232 personal-agent modes/operational DB](./adr/0232-personal-agent-modes-senses-autonomy-and-operational-db.md)
- [ADR-0206 external-source ingress via plugin adapters](./adr/0206-external-source-ingress-via-plugin-adapters.md)
- [ADR-0182 Slack dual-entry channel and hosted MCP](./adr/0182-slack-dual-entry-channel-and-hosted-mcp.md)
- [ADR-0035 pause QQ/WeCom channels](./adr/0035-pause-qq-wecom-channels.md)
- [Personal channel research (public, docs-only)](https://github.com/BoHuYeShan/personal-channel-research)
- Official MCP/platform references: [Slack MCP](https://docs.slack.dev/ai/slack-mcp-server/), [Notion MCP](https://developers.notion.com/guides/mcp/get-started-with-mcp), [Linear MCP](https://linear.app/docs/mcp), [DingTalk Stream Mode](https://open.dingtalk.com/document/direction/stream-mode-protocol-access-description), [Tencent Meeting MCP](https://cloud.tencent.com/document/product/1095/133826), [Tencent Docs MCP](https://docs.qq.com/open/document/mcp)
