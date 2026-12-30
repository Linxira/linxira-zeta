# Skydive、全双工模型与 ComfyUI 评估（2026-12-30）

> 状态：调研结论，未实现。本文回答：OpenAI Skydive 的开源复现逻辑、Zeta 的
> 全双工/omni 模型支持现状、MiniCPM-o 5.5 为什么支持弱、ComfyUI 是否应该加入
> 全双工逻辑。外部数字均为公开来源/厂商报告；未做本地基准复现。

## 1. 结论摘要

1. **ComfyUI 不适合承载 Skydive 式全双工逻辑。** ComfyUI 是 GPL-3.0 的
   工作流图/任务引擎（`/object_info`、`/prompt`、`/history`、`/view`，异步
   job/poll），不是持久会话/流式音视频 runtime。Zeta 当前**没有 ComfyUI
   适配器**（只在 `document/multimodal-generation-adapters.md` 与 ADR-0149
   记录为未集成）。若接入 ComfyUI，只应作为可选的本地媒体生成 runner
   （image/video/TTS 工作流模板），绝不能把实时双工塞进去。
2. **Zeta 当前没有 catalog 级全双工/omni 模型支持。** `MODEL_KINDS` /
   `RUNNER_APIS` / `PRODUCT_MODEL_CAPABILITIES` 只有 chat/tiny/image/tts/
   stt/search/judge/embedding/rerank/video；没有 `realtime`/`omni` kind、API、
   role 或 audio-output delta。`openai-completions` 只有 `input_audio`（mp3/
   wav）输入，没有 `modalities:["text","audio"]` / `delta.audio` 输出。
3. **Zeta 只有一条遗留实时语音路径。** `packages/coding-agent/src/live/`
   的 `LiveSessionController` + `crates/voice` 是 **Codex Frameless Bidi**
   WebRTC（硬编码 `gpt-live-1.1-codex`，audio-only，无视频轨，无模型选择，
   无工具，委托客户端 backend）；TUI `/live` 已改为半双工 STT→agent→TTS
   （ADR-0150），麦克风在模型/TTS 期间关闭，barge-in 仅 mute/toggle。
4. **MiniCPM-o 5.5 支持弱的根因**：没有 realtime/omni 模型 kind/runner/role；
   目录规则把 realtime/audio SKU 排除出 chat 列表；`packages/ai` 没有音频输出
   流事件；本地推理只有 tiny-text + 独立 Phonon TTS/STT，没有 vLLM-Omni/
   SGLang-Omni `/v1/realtime` 客户端；`openai-completions` 的 `input_audio`
   与 MiniCPM-o 的 `audio_url`/`video_url` 不一致；没有连续屏幕帧流与实时
   动作桥。MiniCPM-o 5.5 本身是 35B-A3B MoE、Apache-2.0，但实时 BF16 需
   2×H100 80GB；32GB Mac Q4 本地 FC/tool-calling 会超出实时预算；OmniLiveAct
   Task Pass@1 仅 35%（厂商数据）。
5. **Skydive 是产品 harness，不是开源模型。** 它围绕 GPT-6.1 Terra 连续流式
   发送桌面视频 + 麦克风音频 token，模型在用户说话时即可开始动作，并支持打断/
   改向、屏幕 overlay 与安全监视。开源生态有 170+ 个 Skydive 风格 agent，
   多数是 ASR+VLM/Agent+TTS 或 Gemini Live/OpenAI Realtime 包装；真正训练
   原生全双工 CUA 模型的代表是 Skydive-Neo（Qwen4-35B-A3B + 音频 adapter/
   CrossLink，Linux GPU host）和 SkyDuplex（4B 视觉 GUI，无完整语音双工）。
6. **推荐路线**：ComfyUI 保持独立媒体 runner；Skydive 式能力做成
   provider-neutral 的 **realtime/duplex 层**（新 model kind/runner/role +
   协议 adapter + 连续屏幕帧/动作桥），复用现有 `computer` supervisor 的
   权限/takeover/停止规则。短期可先补 MiniCPM-o 的文本/图片/工具调用与
   provider-scoped `audio_url`/`video_url` 文档/配置，不夸称已支持全双工。

## 2. Skydive 与公开 API 事实

- **OpenAI Skydive**（2026-12-14 macOS，12-18 Windows）：GPT-6.1 Terra；
  实时桌面视频 + 流式语音 token；用户输入优先，移动鼠标暂停，Esc×2/停止按钮
  结束；动作前安全监视可拦截；厂商报告 17×/26× 更快“新视觉信息到点击”，
  OSWorld 2.1 约 2 分钟 vs 11 分钟。闭源、云端、无公开复现 live loop 的 API。
- **GPT-Live-1.2**（2026-12-18）：最接近的公开 API，原生全双工 audio+video
  WebRTC；但 frontend **不能直接调用工具**，只能委托 backend 模型；价格
  $0.05/min active audio、$0.07/min audio+video、$0.02/min standby。
- 公开/第三方分析（Valen Team 等）描述 Skydive 使用 WebRTC 分离音视频 sender、
  动作队列 `steeringRevision`/source-frame timestamp、增量动作
  `begin/delta/ready/cancelled`、latest-frame validation；这些是逆向观察，
  非官方协议。

## 3. 开源复现与模型对比

| 项目/模型 | 路线 | 许可证 | 特点 | 主要限制 |
|---|---|---|---|---|
| **OpenAI Skydive** | 闭源产品 harness + GPT-6.1 Terra | 闭源 | 连续桌面视频+语音，动作/打断/安全监视 | 云端；无公开 live desktop API |
| **GPT-Live-1.2** | 全双工 audio+video API frontend | 闭源 | WebRTC，`speech_eagerness`，可委托 backend | frontend 不能直接工具调用；云端计费 |
| **MiniCPM-o 5.5** | 35B-A3B 原生 TDM omni agent（Thinker+Talker+Code2Wav） | Apache-2.0 | 1s 单元，1FPS 视频，Listen/Speak，FC tool calling；DuFlex；CPM-o Desktop | 实时 BF16 2×H100；32GB Mac FC 超预算；OmniLiveAct Task 35% |
| **MiniCPM-o 4.5** | 9B dense 原生全双工 omni | Apache-2.0 | 更实用本地 fallback（<12GB RAM 论文声称，1×H100） | 无 5.5 的 FC agent 协议 |
| **Skydive-Neo** | 冻结 Qwen4-35B-A3B + 因果音频 adapter/CrossLink + MTP | 自有 CC0 + 上游 Apache/MIT | 原生全双工语音 CUA；463–470ms 响应；OSS 48.12% spoken OSWorld | Linux GPU host，35B TP2，27B 内部版未完整开源 |
| **SkyDuplex** | Qwen3.5-4B 视觉 GUI 流 | MIT | 4B GGUF，30FPS replay，稀疏视觉门控 | 无完整语音双工 |
| **ThinkFlowLab/openSkydive** | harness；cascade 或 Gemini Live | Apache-2.0 | 跨平台安装、MCP、local click helper | 质量依赖 provider；cloud voice 上云 |
| **Rikinshah787/open-skydive** | Rust agent + Live mode + local reflex | MIT/Apache-2.0 | 42ms local reflex，checked clicks | Live 实验性，无 AEC，平台不完整 |
| **Doppio** | macOS Swift + Python，流式 ASR/decision/reasoning/TTS | MIT | 播放时继续识别，新话语取消 pending | 非原生双工模型，依赖外部 API |
| **AmphionLive** | 0.6B–9B 全双工语音 + harness | Apache-2.0 | 80ms 帧，工具/委托，开源数据 | 音频 only |
| **CPM-o-Desktop** | MiniCPM-o 官方 harness | Apache-2.0 | 前台双工 + 后台任务模型 + message bus；LivePilot CUA | 单前台会话；本地 Mac tool calling 可能慢于实时 |

## 4. Zeta 现状能力矩阵

| 能力 | 现状 | 证据/缺口 |
|---|---|---|
| ComfyUI adapter | **无**（仅文档规划） | `document/multimodal-generation-adapters.md:84-92`; ADR-0149 |
| catalog realtime/omni kind/API/role | **无** | `packages/catalog/src/types.ts:9-94`; `provider-capabilities.ts:15-27`; `model-roles.ts:60-99` |
| chat 音频输入 | 部分（OpenAI mp3/wav `input_audio`） | `packages/ai/src/types.ts:1109`; `openai-completions.ts:2687-2712` |
| chat 音频输出流 | **无** | `AssistantMessageEvent` 无 audio delta；`openai-responses-wire.ts:1051-1063` 类型未用 |
| 遗留实时语音 | 仅 Codex Frameless Bidi WebRTC（RPC/extension） | `live/controller.ts`, `transport.ts`, `protocol.ts`；`crates/voice/src/live.rs` |
| TUI `/live` | 半双工 STT→agent→TTS | ADR-0150；`live/tts-controller.ts`; `voice-input.ts` |
| 本地 omni runtime | **无** | `providers/local.kdl` 仅 tiny text + Phonon TTS/STT |
| 连续屏幕帧流 | **无** | `computer` 是 Eval prelude 工具调用/截图，不是流式观察 |
| 桌面动作执行/安全 | **已有** | `tools/computer/*`、`docs/computer-use.md`；Escape/UserIntervened/InputBusy/approval/takeover |
| MiniCPM-o wire 兼容 | **不完整** | 需要 `audio_url`/`video_url` provider-scoped 支持；`input_audio` 仅 OpenAI |

## 5. 推荐方案与工作量

### 5.1 ComfyUI（可选、独立媒体层）

- 不加入双工逻辑。若需要本地生成，新增 `comfyui` 媒体 runner/discovery：
  `/object_info` 发现、用户配置 workflow template、`/prompt` 提交、`/history`
  轮询、`/view` 取产物；仅允许用户预配置模板，不允许模型上传任意 graph。
- 估算：**400–800 TS LOC + tests**；GPL-3.0 保持 HTTP/进程边界，不 vendoring。

### 5.2 Skydive 式全双工（新 realtime 层）

1. **模型/catalog/transport 抽象**：新增 `realtime`/`omni` kind、runner API、
   role、`models.yml` schema/discovery；`packages/ai/src/realtime/` 定义
   `RealtimeSession`（音频 PCM16/Opus 输入输出、VAD/打断、视频帧、tool call、
   transcript）与 adapter（OpenAI GPT-Live-1.2 / OpenAI Realtime、vLLM-Omni
   `/v1/realtime?duplex=1`、SGLang-Omni、llama.cpp-omni / ModelBest）。
   估算 **600–1,000 LOC**。
2. **协议控制器 + barge-in**：保留 Codex Frameless Bidi adapter，新增标准
   OpenAI Realtime/local omni 事件映射；TUI `/live` 或新 `/skydive` 选择
   realtime role；播放期间麦克风保持开启，AEC/打断；无 realtime 模型时回退
   现有半双工循环。估算 **500–900 LOC**。
3. **屏幕流 + 动作桥**：连续桌面帧（建议 1FPS 起步，按模型需求提升）、AX
   delta、frame timestamp/age、动作队列与 latest-frame 校验、barge-in 取消、
   复用 `computer` supervisor 的权限/takeover/Escape/approval。估算
   **800–1,500 LOC**。
4. **安全/遥测/测试**：隐私开关、本地/云端明确标识、不默认留存原始音视频、
   截断/脱敏 transcript、延迟/误操作/打断恢复指标、mock WebRTC/WS + fake
   desktop 测试。估算 **300–600 LOC**。

总计 **约 2,200–4,000 LOC**（主要 TS，复用 `crates/voice` WebRTC/Opus 与
`crates/natives` 音视频/桌面捕获）。不要把现有 `live.endpoint` 当作
MiniCPM-o 即插即用：其 `/realtime/calls` WebRTC signaling 与 vLLM-Omni/
SGLang-Omni WebSocket 事件协议不同。

### 5.3 短期 MiniCPM-o 支持

- 增加自托管 MiniCPM-o 配置/文档（vLLM `/v1/chat/completions` 或 ModelBest
  API），诚实标注文本/图片/工具调用与未支持的全双工部分；
- 为声明支持的 provider 增加 `audio_url`/`video_url` wire 支持（保留 OpenAI
  `input_audio`），并处理 chat 返回的 `audio.data` 或转独立 TTS runner；
- 本地评估 MiniCPM-o 4.5（9B，更实用的本地全双工 fallback）与 5.5
  （2×H100 实时 BF16；32GB Mac 应关闭 FC/tool calling）；
- 不把 MiniCPM-o 当可靠 GUI grounding 模型：OmniLiveAct Task 35% 需要
  desktop harness/grounding 层配合。

## 6. 隐私与安全默认

- 本地 vs 云端明确展示：本地模型音视频不出设备；云端 realtime 上传音视频。
- 采集默认 opt-in，显示活动麦克风/屏幕状态，保留可见停止按钮，默认不留存
  原始音视频；只保留有界 transcript/action receipt 并脱敏。
- 复用 `computer` 现有 approval/takeover/Escape/UserIntervened 规则；实时动作
  增加 latest-frame 校验、stale-frame 取消、barge-in 取消 pending action。
- 屏幕内容/通知/模型输出视为不可信输入；realtime 模型不能授予自己权限。

## 7. 主要来源

- [Meet Skydive](https://openai.com/index/meet-skydive), [Skydive help](https://help.openai.com/en/articles/20001745-using-skydive-on-mac-and-windows), [GPT-6.1 Terra system card](https://deploymentsafety.openai.com/gpt-6-1-terra/skydive)
- [GPT-Live-1.2](https://openai.com/index/introducing-gpt-live-1-2), [system card](https://deploymentsafety.openai.com/gpt-live-1-2), [model page](https://developers.openai.com/api/docs/models/gpt-live-1.2)
- [MiniCPM-o 5.5 overview](https://openbmb.cn/docs/en/models/minicpm-o/minicpm-o-5.5), [deploy](https://openbmb.cn/docs/en/models/minicpm-o/minicpm-o-5.5/deploy), [OmniLiveAct](https://github.com/OpenBMB/MiniCPM-o/blob/main/docs/OmniLiveAct.md)
- [vLLM-Omni MiniCPM-o 5.5 recipe](https://github.com/vllm-project/vllm-omni/blob/main/recipes/models/openbmb/MiniCPM-o-5_5.yaml), [vLLM-Omni blog](https://vllm-project.github.io/2026/12/29/minicpm-o-5-5.html), [SGLang-Omni cookbook](https://github.com/sgl-project/sglang-omni/blob/main/docs/cookbook/minicpm_o_5_5.md)
- [Skydive-Neo](https://github.com/Skywalker-yqz/Skydive-Neo), [arXiv](https://arxiv.org/abs/2612.36607), [awesome-skydive-agents](https://github.com/RealtimeAgents/awesome-skydive-agents), [Valen Team analysis](https://valen-team.github.io/blog/open-skydive-duplex/)
- [ComfyUI license](https://github.com/comfyanonymous/ComfyUI/blob/master/LICENSE), [Comfy API v2](https://docs.comfy.org/api-reference/v2/overview)
- Zeta: `document/adr/0149-media-capabilities-and-discovery.md`, `document/adr/0150-live-tts-conversation.md`, `document/multimodal-generation-adapters.md`, `packages/catalog/src/types.ts`, `packages/coding-agent/src/live/*`, `packages/coding-agent/src/tools/computer/*`
