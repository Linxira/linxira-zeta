# 个人号（微信/QQ）接入：三条路线与保底方案

用户要求：国内用户更想要"AI 真的操纵一个微信/QQ 账号"，不是官方机器人——只有真号才能进群拿消息、
被私聊、发空间动态。本文把三条路线、各自证据、以及**保底用我们自己的 computer-use** 讲清楚。

> **2026-11-12 owner update.** QQ 与 WeCom（企业微信）通道暂停，记录在
> [ADR-0035](adr/0035-pause-qq-wecom-channels.md) 与 REQ-091。2026-10-20
> 的「微信与企业微信不做通道增强」裁定被这次 owner 决定延续并收窄为明确暂停：
> 不新增官方 QQ Bot adapter、不打包/自动安装 OneBot bridge、不做 live 验收、
> 现有 OneBot 源码保留但不承诺支持；WeCom 保持无 adapter；飞书是现有企业通道；
> 未来重开需 owner 新裁定 + 新 ADR。下面的 2026-10-20 原文仅作为历史保留。

## 1. 三条路线（按"账号风险从低到高、能力从窄到宽"排）

| # | 路线 | 能力 | 风险 | 代表项目（已核实） |
|---|---|---|---|---|
| A | 官方机器人 API | 私聊为主；群聊/空间受限 | 合规 | QQ 官方 botpy（私聊）；飞书/微信客服 |
| B | 真号协议/注入 | 群聊、私聊、成员列表；空间动态通常不在协议面内 | **封号**；协议版本与风控随时变 | QQ：社区逆向协议桥 / OneBot 11 兼容桥（用户自备）；微信：社区 Hook/UIAutomation 桥（用户自备） |
| C | **computer-use 驱动官方客户端**（保底） | 与人眼一致：看到什么就能点什么；群聊/私聊/空间都能进 | 不碰协议、不注入进程；慢；依赖窗口可后台输入 | 我们的 `computer` 工具（本仓） |

用户本地项目 `G:\CODE\MINECRAFT\clones\MaiBot`（`982e832a`）属于 **A/B 之上的"人格层"**：README:194 明说它依赖外部 QQ 协议桥，本质是"给真号协议接一个 LLM 人格"，不是真号驱动本身。它可以借鉴对话风格/记忆式人格，但不能替代路线 B 的协议层。

## 2. 保底方案：我们自己的 computer-use 到底能控制到什么程度

证据全部来自本仓实现，不是推测：

| 维度 | 事实 | 位置 |
|---|---|---|
| 后台输入（不抢鼠标） | Windows 走 `PostMessageW` 向目标 HWND 投递 `WM_LBUTTON*`/`WM_CHAR`/`WM_KEY*`，**不移动真实指针、不激活窗口** | `crates/pi-natives/src/desktop/win32/input.rs:251-252,362,435` |
| 前台输入（会抢） | 仅 `takeover: true` / 桌面级输入才用 `SendInput` + `SetCursorPos` | 同文件 `:950,1094,1133` |
| 读界面 | 窗口截图 + UIA 树（Windows `ax.rs`）；AX 树可点按元素，不靠坐标 | `crates/pi-natives/src/desktop/win32/ax.rs` |
| 焦点行为 | Windows 的 UIA `SetFocus` 会移动键盘焦点；macOS 的 AX 不会 | `tools/computer/worker.ts:808-809` |
| 抢焦点的唯一入口 | `takeover`、`raise()`、`apps.open({activate:true})`、桌面级输入、macOS 菜单；`computer.backgroundFallback: "refuse"` 时这些**全部拒绝** | `prompts/tools/computer.md:57-59`、`tools/settings.ts:669-690` |
| 用户随时能停 | 物理 Escape 停止 takeover 输入（后台输入不受用户 Escape 影响，用户可继续用自己的程序） | `prompts/tools/computer.md:21` |
| 用户介入优先 | macOS `UserIntervened`：用户来到该应用或输入即中止本次调用，且**不复跑** | `prompts/tools/computer.md:62` |

**结论**：保底路线不会默认抢鼠标——默认是后台投递；只有当某个控件不吃后台消息、且 UIA 也够不着时，
才会按设置二选一：`takeover`（短暂接管并把焦点还给用户）或 `refuse`（直接失败）。对微信/QQ 这类客户端，
"后台 PostMessage 是否被接受"必须**实测**（Chromium 系控件常忽略合成消息），这正是要在真机上先做的验证，
不能先写死在文档里。

## 3. 落地方式（怎么接进我们已有的渠道层）

1. **协议类（B）做外部桥，不进核心**：`packages/channels` 新增 `onebot`（QQ，HTTP/WS 客户端）与
   `wechat-bridge`（本机 HTTP，桥后面是 WeChatFerry/wxauto，用户自选自装）两个适配器；
   适配器只做协议翻译，不携带注入代码、不内置凭据，默认关闭（`channels.*.enabled`）。
2. **保底类（C）做"操作员模式"**：`computer` 已经是工具，配一个 `personal-account-operator` 的技能/提示词
   包，把"打开客户端 → 进群 → 读消息 → 回消息"写成受控流程；所有动作走现有 fallback 策略，
   默认 `refuse`（用户明确允许才降级 takeover），并在每个动作前记录"为什么需要前台"。
3. **两条路线共用同一套上层**：会话路由、工作区绑定、人设、记忆都是我们已经做好的（默认工作区 +
   `remote.sessionMappings` + `persona`），所以 B 与 C 只是两个"输入通道"，上层不需要第二套模型。
4. **能力矩阵要写在渠道清单里**：群消息/私聊/@提及/空间动态 四项分别标注 A/B/C 是否支持，
   避免用户以为官方机器人也能发动态。


## 5. Linux 具体形态（2026-10-20 调查，事实）

| 目标 | 可行手段 | 状态 |
|---|---|---|
| QQ | OneBot 11 兼容桥（社区逆向协议桥，用户自备） | **可做，先做这个** |
| 微信 | 官方 Linux 客户端是 Qt 应用，无协议面、无可用 hook；`wangrongding/wechat-bot` 依赖 wechaty 的 Web/pad 协议（Web 已基本不可登录，padlocal 付费且停更） | 只有 computer-use |
| 空间/朋友圈动态 | 协议面都没有发动态接口 | 只有 computer-use |

Computer-use 在 Linux 的实测路径：X11/XWayland 走 `XSendEvent` → XI2-MPX → `uinput`；Wayland 走 `libei` + portal 授权；元素树走 AT-SPI（Qt 应用需 `QT_LINUX_ACCESSIBILITY_ALWAYS_ON=1`，否则只能力靠截图定位）。

### 微信官方 iLink bot 的真实边界（2026-10-20 核实）

- 官方标准是 `Tencent/openclaw-weixin` 的 iLink Bot 协议：**二维码登录 + 1:1 会话**，
  纯 HTTP，Linux 可跑。我们 `packages/channels` 的微信适配器走的就是这条。
- **不支持群聊**。官方协议文档自己写明"`group_id` 等字段只表示类型定义包含该字段，
  不保证插件支持对应功能"（`docs/protocol_zh_CN.md`，消息模型小节）；官方仓库有四个
  未关闭的功能请求在要这个能力：#42「能否支持微信群聊」、#152「支持将 openclaw 拉入
  微信群」、#236、#327。个人微信客户端也没有"把机器人拉进群"的入口。
- 主动消息受限：用户 24 小时无交互则 `context_token` 失效；有效会话内机器人主动消息
  上限 10 条；`sendmessage` 另有频率限制（issues #202、#270）。
- 结论：**微信"进群"只有真号一条路**（computer-use；hook 仅 Windows/macOS）。iLink bot
  只做 1:1 助理与私聊入口。

### 企业微信（WeCom）能给的（2026-10-20 核实）

| 能力 | 事实 | 来源 |
|---|---|---|
| **群聊 @ 机器人** | 官方"智能机器人"支持被拉进企业微信群，`chattype: "group"` + `chatid`；文本/图文/引用消息在群里 @ 即回调 | `企业微信服务端API · 智能机器人 · 接收消息`（群消息事件表） |
| 回复 | 被动回复（加密）或 `response_url` 主动回复 | 同上「被动回复消息」「主动回复消息」 |
| 接入形态 | 加密 URL 回调，或**长连接**（无需公网地址，适合家用 Linux） | 文档 `智能机器人长连接` |
| 并发上限 | 同一机器人与同一用户最多 **3 条**交互同时进行 | 接收消息 · 概述 |
| 单聊 | 支持文本/图片/语音/文件 | 同上 |
| 群机器人 webhook | **只能往群里推**，收不到消息 | 「消息推送（原群机器人）」 |
| 客户群（外部微信用户） | 应用可创建/改群；读全部消息需**会话内容存档**（企业开通 + 成员同意），智能机器人能否进客户群 **[待验证]** | 「会话内容存档」「客户群」 |

### 企业微信官方 AI 开放能力（`work.weixin.qq.com/nl/index/aici`，2026-10-20 核实）

官方路子是 **CLI + Skill**，不是自建协议：

- 安装：`npm install -g @wecom/cli`，再 `npx skills add WecomTeam/wecom-cli -y -g`（或整套 `WecomTeam/wecom-unified`，MIT，Linux/macOS/Windows）。
- 授权：`wecom-cli auth init` 默认**扫码**，配置在 `~/.config/wecom`；也可 `--manual` 填 Bot ID/Secret。
- 命令模型由服务端 discovery 下发：`wecom-cli <service> [resource] <method>`，service 覆盖
  `message`/`mail`/`doc`/`sheet`/`smartsheet`/`smartpage`/`calendar`/`meeting`/`todo`/`disk`/`contact`/`media`/`identity`。
- 消息能力：向**机器人最近对话过的单聊/群聊**主动推送（`message aibot sessions list` 列会话），支持 Markdown/图片/文件/语音/视频。
- **它只负责"发/办公操作"，不负责收**。收消息仍要智能机器人的回调 URL 或长连接。

所以我们的分工：**入站**由我们自己的适配器实现智能机器人回调/长连接（群 @ → 会话路由）；
**出站与办公能力**直接把 `wecom-cli` 作为可选 skill/工具给 agent，不重复实现邮件/文档/日程。

结论：**企业微信群是唯一有官方"AI 进群"通道的地方**，且只覆盖 @ 触发；个人微信群没有。
个人微信 1:1 用 iLink bot，进群与朋友圈只能真号（computer-use，企业微信 Linux 客户端同样可驱动）。

取舍：QQ 走协议桥（快、全，封号风险由用户自担）；微信走 computer-use（慢、需前台或授权，但不注入进程）。两者都只是输入通道，上层复用会话路由、默认工作区、人设、记忆。

## 4. 未决（需要用户拍板，不擅自实现）

- 是否在仓内维护 `onebot` / `wechat-bridge` 适配器，还是只发布"桥的协议规格 + 示例脚本"（后者零封号责任）。
- 保底模式默认 `refuse` 还是 `takeover`（现状全局默认 `takeover`；个人号场景建议更保守）。
- 是否把"空间动态"列入首期——A 类不支持，B 类需额外协议，C 类靠界面。

## 6. 裁定（2026-10-20，用户）

**微信与企业微信不做通道增强。**

- 企业微信智能机器人只能被拉进**企业微信群**，进不了普通微信群；在普通微信群里也无法记录上下文。
- 个人微信没有官方群通道，唯一形态是真号，由 computer-use 用自己的视觉读"谁说了什么"，不新增协议/注入实现。
- 这条线到此为止，不再投入主线工时；本文档仅保留事实与边界，后续如重启需重新裁定。

> **2026-11-12 update.** 上述 2026-10-20 裁定由 owner 新决定延续并明确为
> **QQ 与 WeCom 通道暂停**：不新增官方 QQ adapter、不打包/自动安装 OneBot
> bridge、不做 live 验收；现有 OneBot 源码保留但不承诺支持；WeCom 保持无
> adapter；飞书为现有企业通道。重开需 owner 新裁定 + 新 ADR；详见
> [ADR-0035](adr/0035-pause-qq-wecom-channels.md)。历史原文不改写。

## 7. 2026-12-30 研究同步：个人号接入路线与边界

同步公开研究仓库
[`BoHuYeShan/personal-channel-research`](https://github.com/BoHuYeShan/personal-channel-research)
（docs-only，MITNC-1.1；不提供可执行安装器，不含密钥/账号/聊天内容/数据库）。
它补充并修正了上面的早期判断；Zeta 仍不发布解码器、不打包/自动安装 bridge、
不取 root、不把桥代码复制进核心，个人号源仍走**用户自备 adapter/插件**或现有
computer-use（ADR-0233）。

### 7.1 路线矩阵

| 路线 | 微信 | QQ | 注入/改客户端 | DB key | 主要风险 |
| --- | --- | --- | --- | --- | --- |
| 官方客户端 + DB 解密 | Linux 官方微信 SQLCipher + passphrase/key 提取 + UI 发送 | QQ NT DB key 依赖 OIDB/hook，不作主路线 | 否（需 ptrace/内存读取） | 微信是；QQ 部分研究 | 版本/权限/更新 |
| 纯协议实现 | Agent WeChat | Lagrange.Core / Waylay protocol | 否 | 否 | 服务端指纹/风控 |
| 无头客户端内核 | — | Waylay standalone/desktop、New-QQbot | 否（不注入外部客户端） | 否 | 内核版本/被踢 |
| UI 无障碍树 | Qt AT-SPI / Windows UIA | Electron UIA/AT-SPI | 否 | 否 | 只读当前视口；历史/发送者受限 |
| 截图 OCR | X11/XWayland、Wayland portal/KWin | 同理 | 否 | 否 | 只有像素，无结构，不能回补 |
| 进程内 native hook | — | NeroNet / NapCat | 是 | 否 | 版本/检测/下架风险 |
| DB 事件 + UI 动作 | 官方 DB 只读 + UI 发送 | NekoBot（脚手架） | 否（但需 DB/UI） | 微信是；QQ 依赖外部 | 两套系统都要稳定 |

### 7.2 平台与版本策略

- **Linux 微信**：推荐主路线为官方 Linux 微信 + SQLCipher 只读解密（passphrase/raw key
  提取，`PBKDF2-HMAC-SHA512` 按 DB salt 派生 per-DB key，page-1 HMAC 校验）+ UI 发送/回补；
  研究基线 `4.1.13`。只读打开 DB，不写客户端 DB；密钥绑定 DB salt，不跨客户端复用。
- **Windows QQ**：用于新版本适配研究；UIA 只读当前/最近消息，基线 `9.9.31.49738`，
  测试群约 76 条带发送者消息（窗口高度到 16,000 px 后不再增加），无 `ScrollPattern`；
  不注入、不解密 DB；需要白名单群/成员私聊映射，不能当作完整历史源。
- **Linux QQ**：优先 AT-SPI/Electron；需要完整消息流时再评估 Waylay 等协议端；不注入。
- **Windows/macOS 微信**：无障碍树少暴露/零暴露趋势，不作为长期 UI 路线；Windows 与
  Linux 的 per-DB key 20/20 不匹配，Linux ELF/ptrace 方案不能直接用于 Windows。
- **QQ DB key**：SQLCipher + `key_meta`，登录后通过 OIDB `0xcde`/hook 取 key，偏移随
  版本变化；不作为稳定主路线，QQ 优先 OneBot/协议 history。
- 固定客户端版本/安装包哈希，关闭自动更新；自动更新后重新验证。

### 7.3 标准事件与发送边界

```text
实时源（DB / 协议 / OneBot）
  → 历史回补（DB history / OneBot history / UI 滚动）
  → 去重合并（messageId/seq；UI 用 sender+time+text hash）
  → 持久化标准事件库
  → Agent / 发送适配器（官方 UI 或协议发送）
```

事件字段至少包含：`channel`、`accountId`、`chatType`（group/private）、`roomId`、
`messageId`、`senderId`、`timestamp`、`parts`（text/image/voice/sticker）、`mentions`、
`replyTo`、`source`（db/protocol/ui）。发送后应回读确认；UI 操作需串行队列，避免焦点竞争。

### 7.4 合规与脱敏

- 只使用测试账号、离线副本或合成数据；不把注入/内存写入/未知协议实验用于主力账号；
- 不向仓库/日志/DB 写入密钥、wxid、QQ 号、群号、成员名单、聊天正文、token、cookie、
  登录态或真实配置；
- 不绕过模型/平台安全策略；非官方客户端/协议/注入可能违反服务条款并导致风控/封禁；
- 研究仓库只作 docs-only 参考；部署需用户明确授权、固定版本、备份、回滚并验证。

