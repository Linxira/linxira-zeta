# Provider catalog quirks: Umans through Zhipu and additional routes

Back to [Provider quirks](./provider-quirks.md).

## Umans AI Coding Plan (`umans`)

Umans AI Coding Plan is a proxy service for AI coding models, operating via the Anthropic Messages wire format ("Anthropic Messages") with its default base URL set to `https://api.code.umans.ai`.

### Special casings

- **Auth header strategy**: Anthropic-compatible Umans requests force `X-Api-Key` header authentication (declared in `packages/catalog/src/compat/rules/auth/umans.kdl`) instead of `Authorization: Bearer` (`buildAnthropicClientOptions` in `packages/ai/src/providers/anthropic.ts`).
- **Tool name escaping**: Configured with `compat.escapeBuiltinToolNames: true` (`packages/catalog/src/compat/anthropic.ts`) to prefix client tool names with `_` on outbound requests and strip them on return, avoiding collision with gateway built-in tool names unless gateway web search is active (`packages/ai/src/providers/anthropic.ts`).
- **Gateway web search**: Routes web search requests by inspecting `X-Umans-Websearch-Provider` caller headers or the `UMANS_WEBSEARCH_PROVIDER` (`native` | `exa`) environment variable (`packages/ai/src/providers/anthropic.ts`). When enabled, `web_search` tool names pass through unescaped.
- **Thinking / reasoning effort**: Supports thinking configurations with levels mapped via `UMANS_REASONING_EFFORT_BY_LEVEL` (`packages/catalog/src/provider-models/openai-compat.ts`). GLM-5.2 on Umans uses a two-tier high/max effort scale where `max` maps to the `anthropic-budget-effort` mode (`xhigh` effort) (`packages/catalog/src/model-thinking.ts`).

### Auth & usage

- **Auth**: Uses `UMANS_AI_CODING_PLAN_API_KEY` environment variable or `/login umans` key prompt (`packages/catalog/src/compat/rules/auth/umans.kdl`, `packages/ai/src/registry/engine/api-key.ts`). Key validation executes a lightweight Anthropic messages call (`max_tokens: 1`) to `https://api.code.umans.ai`.
- **Usage endpoint**: Fetches quota and rate limit status from `GET /v1/usage` (`packages/ai/src/usage/umans.ts`) using `Authorization: Bearer <key>`.
- **Limits surfaced**: Returns a rolling 5-hour request split into a model-weighted soft cap (`umans:requests:soft`, the "effective requests" contract) and a raw burst ceiling (`umans:requests:hard`, `hard_cap`), plus an instantaneous session concurrency limit (`umans:concurrency`). The soft cap only ever warns — `exhausted` is reserved for the burst ceiling, where throttling actually starts. Payloads without a reported burst ceiling (`hard_cap`) collapse to a single weighted `umans:requests` row that can exhaust at the effective-request limit, so request exhaustion is never unreportable; legacy payloads without weighted counters fall back to a single raw `umans:requests` row. In both single-row shapes the weighted counter (when present) stays authoritative — raw burst traffic above the limit never fabricates an exhausted state. Also surfaces low-priority status notes when rate-limit bursts occur.

### Catalog model handling

- **Provider entry (`umans`)**: `packages/catalog/src/compat/rules/providers/umans.kdl` declares default model `umans-coder`. Environment keys: `UMANS_AI_CODING_PLAN_API_KEY`.
- **Discovery replacement**: Successful authoritative discovery replaces fallback provider rows rather than retaining retired seed models.
- **Vision capability filtering**: `umansSupportsVision` strictly checks for `supports_vision === true`. Sentinel string values (such as `"via-handoff"` for `umans-glm-5.1` and `umans-glm-5.2`) are mapped to text-only (`["text"]`) so image content is handled via client-side vision handoff rather than sending raw image blocks that cause HTTP 400 errors (`packages/catalog/src/provider-models/openai-compat.ts`).
- **Pricing & fallback**: Generates catalog entries with pricing fallback rules for pay-as-you-go and technical alias models like `umans-qwen3.6-35b-a3b` mapping to `umans-flash` (`packages/catalog/scripts/generate-models.ts`).

## Venice (`venice`)

Venice is a privacy-focused AI platform delivering uncensored and open-source models. It operates over the OpenAI Chat Completions transport (`api: "openai-completions"`) with default base URL `https://api.venice.ai/api/v1`.

### Special casings

Provider-specific overrides in `packages/catalog/src/compat/rules/providers/venice.kdl` (more-specific selectors override provider defaults):

- For class qwen: `thinkingFormat="openai"`.
- For class gemini; revision >=3.0.0 <3.1.0: `thinking.requiresEffort=true`.
- For class gemini; revision >=3.1.0 <3.8.0: `thinking.requiresEffort=false`, `thinking.efforts=["minimal","low","medium","high","xhigh"]`.
- For class unknown: `thinking.efforts=["minimal","low","medium","high","xhigh"]`.
- For models arcee-trinity-large-thinking: `thinking.requiresEffort=true`.
- For models deepseek-v4-flash*: `requiresReasoningContentForAllAssistantTurns=true`.
- For models gemini-3-flash-preview: `thinking.efforts=["minimal","low","medium","high"]`.
- For models gemini-3-pro-preview: `thinking.efforts=["low","high"]`.
- For models kimi-k2-thinking: `thinking.requiresEffort=true`.
- For models qwen3-235b: `thinkingFormat="qwen"`.
- Provider defaults: `reasoningDisableMode="venice-disable-thinking"`, `thinking.mode="effort"`.

- **Explicit Thinking Off**: `reasoningDisableMode: "venice-disable-thinking"` encodes an explicit off selection as `venice_parameters.disable_thinking: true`, preserving sibling Venice settings such as `include_venice_system_prompt`.

### Auth & usage

- **API Key Login & Validation**: Declared in `packages/catalog/src/compat/rules/auth/venice.kdl` as a `login "api-key"` rule (`packages/ai/src/registry/engine/api-key.ts`) to direct users to `https://venice.ai/settings/api` for API keys (`vapi_...` placeholder prefix) and validate credentials via a lightweight `chat-completions` request using validation model `qwen3-4b`. Registered in `packages/ai/src/registry/registry.ts`.
- **Usage Accounting**: Inference usage uses standard OpenAI Chat Completions accounting (`calculateOpenAIUsageAccounting` in `packages/ai/src/providers/openai-shared.ts`). `omp usage` reads USD and DIEM balances, positive bundled credits, and the DIEM epoch reset from `GET /api_keys/rate_limits`. A regular inference key is sufficient. Venice's inference access flag determines the status, not any one balance.

### Catalog model handling

- **Provider entry (`venice`)**: `packages/catalog/src/compat/rules/providers/venice.kdl` declares default model `llama-3.3-70b`. Environment keys: `VENICE_API_KEY`.
- **Model Manager Options**: `veniceModelManagerOptions` in `packages/catalog/src/provider-models/openai-compat.ts` configures model management using `createOpenAICompatibleModelManagerOptions` over `https://api.venice.ai/api/v1`.
- **Streaming Usage Compat**: In `veniceModelManagerOptions` (`packages/catalog/src/provider-models/openai-compat.ts`), mapped models explicitly disable streaming usage payloads by setting `compat: { ...model.compat, supportsUsageInStreaming: false }`.
- **Kimi K2.7 Code Max Tokens Capping**: `clampKimiK27CodeMaxTokens` in `packages/catalog/src/provider-models/openai-compat.ts` (and `applyKimiMaxTokensCap` in `packages/catalog/scripts/generate-models.ts`) caps output tokens (`maxTokens`) for Kimi K2.7 Code models (`isKimiK27CodeModelId`) to `KIMI_K27_CODE_RECOMMENDED_MAX_TOKENS`.
- **Catalog Transformation**: `openAiCompletionsDescriptor` for Venice in `packages/catalog/src/provider-models/openai-compat.ts` applies `clampKimiK27CodeMaxTokens` during model catalog build and discovery transformations.

## Vercel AI Gateway (`vercel-ai-gateway`)

Vercel AI Gateway routes LLM requests through a unified proxy (`https://ai-gateway.vercel.sh`) to underlying upstream providers (such as Anthropic, OpenAI, or Bedrock). It operates across the Anthropic Messages (`anthropic-messages`), OpenAI Chat Completions (`openai-completions`), and OpenAI Responses (`openai-responses`) transport protocols depending on model configuration.

### Special casings

- **Host Detection**: `isVercelGatewayHost` is evaluated via `modelMatchesHost({ provider, baseUrl }, "vercelAIGateway")` (`packages/catalog/src/compat/resolve.ts`, `packages/catalog/src/hosts.ts`), matching `provider === "vercel-ai-gateway"
- **Translated strict tools**: Models served from a non-Anthropic upstream still ride the Anthropic Messages route, and the gateway applies Anthropic's structured-outputs `strict: true` to the upstream function tool. OpenAI strict mode additionally requires every `properties` key in `required`, which Anthropic's strict subset does not, so an allowlisted strict tool with optional parameters (`ANTHROPIC_STRICT_TOOL_ALLOWLIST` in `packages/ai/src/providers/anthropic.ts`) is rejected only after translation with `400 Invalid schema for function '<tool>': … 'required' is required to be supplied and to be an array including every key in properties`. `matchesStrictToolsRejection` (`packages/ai/src/error/flags.ts`) classifies that phrasing as `Flag.Grammar`, so `streamAnthropic` retries once without strict tools and pins `strictToolsDisabled` on the provider session.

## vLLM (Local OpenAI-compatible) (`vllm`)

vLLM is an open-source high-throughput LLM serving engine running local or self-hosted OpenAI-compatible inference servers. It uses the OpenAI Chat Completions transport over HTTP/SSE. Entry modules include `packages/catalog/src/compat/rules/auth/vllm.kdl` for authentication and credential handling, and `packages/catalog/src/provider-models/openai-compat.ts` (`vllmModelManagerOptions`) for catalog options and dynamic model discovery.

### Special casings

Provider-specific overrides in `packages/catalog/src/compat/rules/providers/vllm.kdl` (more-specific selectors override provider defaults):

- For class qwen: `thinkingFormat="qwen-chat-template"`.

### Auth & usage

- **Credential Resolution & Defaults**: Declared in `packages/catalog/src/compat/rules/auth/vllm.kdl` as a `login "api-key"` rule (`packages/ai/src/registry/engine/api-key.ts`). Reads optional API keys from the `VLLM_API_KEY` environment variable or credentials stored via `omp auth-broker login vllm`.
- **Unauthenticated Local Mode**: Defaults to base URL `http://127.0.0.1:8000/v1` and placeholder token `"vllm-local"` (`DEFAULT_LOCAL_TOKEN`) when no key is supplied (`emptyKeyFallback: "vllm-local"`). Descriptor settings specify `catalogDiscovery: { label: "vLLM", allowUnauthenticated: true }`.
- **Documentation & Endpoint Setup**: The login helper points to `https://docs.vllm.ai/en/latest/serving/openai_compatible_server.html` for configuring local vLLM OpenAI-compatible server endpoints.

### Catalog model handling

- **Provider entry (`vllm`)**: `packages/catalog/src/compat/rules/providers/vllm.kdl` declares default model `gpt-oss-20b`. Environment keys: `VLLM_API_KEY`.
- **Dynamic Model Discovery**: `vllmModelManagerOptions` (`packages/catalog/src/provider-models/openai-compat.ts`) invokes `fetchOpenAICompatibleModels` with `api: "openai-completions"`, `provider: "vllm"`, base URL `config?.baseUrl ?? getDefaultModelDiscoveryBaseUrl("vllm")!` (`http://127.0.0.1:8000/v1`), and a 10-second timeout (`VLLM_DISCOVERY_TIMEOUT_MS = 10_000`).
- **Context Window Extraction**: Custom `mapModel` in `vllmModelManagerOptions` extracts `contextWindow` from vLLM's non-standard `/v1/models` response field `entry.max_model_len` using `toPositiveNumber(entry.max_model_len, model.contextWindow)`.
- **Cache Provider ID**: Resolved by `resolveModelCacheProviderId("vllm", { baseUrl })` in `packages/catalog/src/provider-models/cache-provider-id.ts` (using `getDefaultModelDiscoveryBaseUrl("vllm")`), generating base-URL-hashed cache keys formatted as `vllm:${Bun.hash(baseUrl).toString(36)}`.

## Wafer Serverless (`wafer-serverless`)

Wafer Serverless is a pay-as-you-go provider proxying multiple upstream models (such as Zhipu GLM, Moonshot Kimi, Alibaba Qwen, and DeepSeek) through an OpenAI-compatible API at `https://pass.wafer.ai/v1`. It relies on the OpenAI Chat Completions transport (`openai-completions`).

### Special casings

- Upstream thinking parameter selection is configured dynamically via `resolveWaferServerlessThinkingFormat` (`packages/catalog/src/provider-models/openai-compat.ts`) based on the `wafer.provider` envelope hint:
   - Upstreams matching `zai`, `zhipu`, `moonshot`, or `kimi` set `thinkingFormat: "zai"`.
   - Upstreams matching `qwen`, `alibaba`, or `dashscope` set `thinkingFormat: "qwen"`.
   - Fallback without envelope hints uses GLM/Kimi taxonomy classification for `"zai"` (`packages/catalog/src/provider-models/openai-compat.ts`).
   - Static policies in `generated-policies.ts` apply `thinkingFormat: "zai"` for bundled GLM/Kimi models (`packages/catalog/scripts/generated-policies.ts`).
- All reasoning entries configure `reasoningContentField: "reasoning_content"` and set `supportsDeveloperRole: false` (`packages/catalog/src/provider-models/openai-compat.ts`).
- `wafer-pass` has been retired in favor of `wafer-serverless` (`packages/catalog/scripts/generate-models.ts`).

### Auth & usage

- Authenticates using Bearer API keys (`wfr_…` prefix) supplied via the `WAFER_SERVERLESS_API_KEY` environment variable (`packages/catalog/src/compat/rules/providers/wafer-serverless.kdl:465`).
- Interactive login is declared in `packages/catalog/src/compat/rules/auth/wafer-serverless.kdl` as a `login "api-key"` rule (`packages/ai/src/registry/engine/api-key.ts`), pointing users to `https://app.wafer.ai/usage`.
- Key validation probes `https://pass.wafer.ai/v1/models` (`validate "models-endpoint"` in `packages/catalog/src/compat/rules/auth/wafer-serverless.kdl`).

### Catalog model handling

- **Provider entry (`wafer-serverless`)**: `packages/catalog/src/compat/rules/providers/wafer-serverless.kdl` declares default model `GLM-5.1`. Environment keys: `WAFER_SERVERLESS_API_KEY`.
- Registered in provider descriptors with `defaultModel: "GLM-5.1"` and base URL `https://pass.wafer.ai/v1` (`packages/catalog/src/compat/rules/providers/wafer-serverless.kdl:463`).
- Dynamic catalog generation uses `waferServerlessModelManagerOptions` (`packages/catalog/src/provider-models/openai-compat.ts`) and parses the `/v1/models` response via `readWaferRecord` (`packages/catalog/src/provider-models/openai-compat.ts`).
- Map model capabilities from `wafer.capabilities`: `vision` enables `["text", "image"]` input, `reasoning` enables reasoning mode, and `tools` sets `supportsTools` (`packages/catalog/src/provider-models/openai-compat.ts`).
- Context window reads `wafer.context_length` (falling back to `max_model_len`), and `maxTokens` is capped at `65536` (`WAFER_MAX_TOKENS_CAP`, `packages/catalog/src/provider-models/openai-compat.ts`).
- Pricing converts internal wholesale units from `wafer.pricing` to USD/M tokens using `cents * 125 / 10000` (`cents * 0.0125`) (`packages/catalog/src/provider-models/openai-compat.ts`).
- Model IDs are preserved verbatim on the wire without case transformation (`packages/catalog/src/provider-models/openai-compat.ts`).

## xAI API (`xai`)

xAI API (`xai`) provides access to xAI's Grok model suite using standard API key authentication. It routes inference requests through the OpenAI Chat Completions transport (`https://api.x.ai/v1`), distinct from `xai-oauth` which uses OAuth bearer tokens and the OpenAI Responses transport.

### Special casings

Provider-specific overrides in `packages/catalog/src/compat/rules/providers/xai.kdl` (more-specific selectors override provider defaults):

- For class xai; family grok: `filterReasoningHistory=false`, `includeEncryptedReasoning=true`, `reasoningEffortMap={"minimal":"low","xhigh":"high","max":"high"}`, `supportsReasoningSummary=false`, `thinking.mode="effort"`.
- For models grok-3-mini*, grok-4.20-multi-agent*, grok-4.3*, grok-4.5*, grok-4.6*, grok-4.7*: `supportsReasoningEffort=true`, `omitReasoningEffort=false`.
- For models grok-4.20-multi-agent*, grok-4.6*, grok-4.7*: `reasoningEffortMap={"minimal":"low"}`.
- For models _reasoning, grok-build_, grok-code-fast*, _composer_: `omitReasoningEffort=true`, `supportsReasoningEffort=false`.
- For models grok-4.20-0309-reasoning, grok-4.20-beta-latest-reasoning: `thinking.requiresEffort=true`.
- Provider defaults: `promptCacheSessionHeader="x-grok-conv-id"`, `rejectRootObjectUnion=true`.

### Auth & usage

- **Authentication**: Key-based auth declared in `packages/catalog/src/compat/rules/auth/xai.kdl` as a `login "api-key"` rule (`packages/ai/src/registry/engine/api-key.ts`). Directs users to `"https://console.x.ai/team/default/api-keys"` with prompt `"Paste your xAI API key"` (placeholder `"xai-..."`).
- **Validation**: Performs credentials check via `models-endpoint` against `"https://api.x.ai/v1/models"` (`validate "models-endpoint"` in `packages/catalog/src/compat/rules/auth/xai.kdl`).
- **Environment Fallback**: Configured to resolve `XAI_API_KEY` (`packages/catalog/src/compat/rules/providers/xai.kdl` symbol `descriptors`).
- **Usage Tracking**: Nothing beyond the `OpenAI Chat Completions` pipeline.

### Catalog model handling

- **Provider entry (`xai`)**: `packages/catalog/src/compat/rules/providers/xai.kdl` declares default model `grok-4.6`. Environment keys: `XAI_API_KEY`.
- **Authored seeds**: `grok-tts`; bundle policy `always`. Limits, capabilities, and prices are authored alongside these rows.
- **Manager Options**: Constructed via `createSimpleOpenAICompletionsOptions("xai", "https://api.x.ai/v1", config)` (`packages/catalog/src/provider-models/openai-compat.ts` symbol `xaiModelManagerOptions`).
- **Completions Descriptor**: Registered with `openAiCompletionsDescriptor("xai", "xai", "https://api.x.ai/v1")` (`packages/catalog/src/provider-models/openai-compat.ts` symbol `openAiCompletionsDescriptor`), serving Grok models over the `openai-completions` API.

## xAI Grok OAuth (SuperGrok) (`xai-oauth`)

xAI Grok OAuth provides subscription-backed access (SuperGrok / X Premium+) to xAI Grok models over the OpenAI Responses transport (`api: "openai-responses"`, `baseUrl: "https://api.x.ai/v1"`). Authentication uses RFC 8628 device code flow against `https://auth.x.ai`, while usage tracking probes the dedicated SuperGrok CLI billing proxy.

### Special casings

Provider-specific overrides in `packages/catalog/src/compat/rules/providers/xai-oauth.kdl` (more-specific selectors override provider defaults):

- For class xai; family grok; revision >=0.1.0 <4.3.0: `omitReasoningEffort=true`.
- For class xai; family grok; revision >=4.3.0 <4.20.0: `omitReasoningEffort=false`, `supportsReasoningEffort=true`.
- For class xai; family grok: `filterReasoningHistory=false`, `includeEncryptedReasoning=true`, `reasoningEffortMap={"minimal":"low","xhigh":"high","max":"high"}`, `supportsImageDetailOriginal=false`, `supportsReasoningSummary=false`, `thinking.mode="effort"`.
- For models *reasoning, grok-build: `omitReasoningEffort=true`, `supportsReasoningEffort=false`.
- For models grok-4.6*, grok-4.7*, grok-4.20-multi-agent*: `reasoningEffortMap={"minimal":"low"}`.
- For models grok-4.20-multi-agent-0309: `omitReasoningEffort=false`, `supportsReasoningEffort=true`.
- Provider defaults: `promptCacheSessionHeader="x-grok-conv-id"`, `rejectRootObjectUnion=true`.

### Auth & usage

- **OAuth Authentication**: Declared in `packages/catalog/src/compat/rules/auth/xai-oauth.kdl` as a `login "device-code"` rule (`packages/ai/src/registry/engine/device-code.ts`) with token hook in `packages/ai/src/registry/oauth/xai-oauth.ts`. Executes RFC 8628 device authorization against `https://auth.x.ai` (client ID `b1a00492-073a-47ea-816f-4c329264a828`, scope `openid profile email offline_access grok-cli:access api:access`). Endpoint validation and identity helpers live in `packages/ai/src/registry/oauth/xai-oauth.ts` (`validateXAIEndpoint`, `fetchXAIOAuthIdentity`). Env fallbacks: `XAI_OAUTH_TOKEN` then `XAI_API_KEY` (`descriptors.ts`).
- **Usage Tracking**: `xaiOauthUsageProvider` (`packages/ai/src/usage/xai-oauth.ts`) queries `https://cli-chat-proxy.grok.com/v1/billing` (`validateXAIBillingEndpoint` pins to HTTPS `*.grok.com`) with header `X-XAI-Token-Auth: xai-grok-cli` (`getXAICliBillingHeaders`). Only accepts valid OAuth bearer credentials. Probes legacy weekly credits (`?format=credits`, `parseWeeklyBillingConfig` for `creditUsagePercent` and `productUsage`) and unified monthly quota (`parseMonthlyBillingConfig` for `monthlyLimit` and `used`), plus positive `onDemandCap` / `onDemandUsed` limits.

### Catalog model handling

- **Provider entry (`xai-oauth`)**: `packages/catalog/src/compat/rules/providers/xai-oauth.kdl` declares default model `grok-4.6`. Environment keys: `XAI_OAUTH_TOKEN`, `XAI_API_KEY`.
- **Authored seeds**: `grok-build`, `grok-build-0.1`, `grok-4.3`, `grok-4.5`, `grok-4.6`, `grok-4.7`, `grok-4.20-multi-agent-0309`, `grok-4.20-0309-reasoning`, `grok-4.20-0309-non-reasoning`, `grok-composer-2.5-fast`, `grok-tts`, `grok-imagine-image`; bundle policy `always`. Limits, capabilities, and prices are authored alongside these rows.
- **Dynamic Curation Overlay**: `applyXAIOAuthCuration` (`openai-compat.ts`, `xaiOAuthModelManagerOptions`) filters non-chat prefixes (`grok-imagine-`, `grok-stt-`, `grok-voice-`), overlays curated context windows (up to 1M; api.x.ai rejects larger prompts on the Grok 4.20 0309 models), sets `maxTokens` equal to `contextWindow`, preserves image capabilities and reasoning flags, and injects missing curated models.

## Xiaomi MiMo (`xiaomi`)

Xiaomi MiMo delivers Xiaomi's proprietary MiMo model family (such as `mimo-v2.5` and `mimo-v2.5-pro`) over OpenAI-compatible endpoints. Requests execute over the OpenAI Chat Completions transport using standard pay-as-you-go base URLs (`https://api.xiaomimimo.com/v1`) or regional Token Plan base URLs (`https://token-plan-{sgp,ams,cn}.xiaomimimo.com/v1`).

### Special casings

Provider-specific overrides in `packages/catalog/src/compat/rules/providers/xiaomi.kdl` (more-specific selectors override provider defaults):

- For class mimo; family v2: `allowsSyntheticReasoningContentForToolCalls=false`, `reasoningContentField="reasoning_content"`, `requiresReasoningContentForToolCalls=true`, `supportsStore=false`, `thinkingFormat="zai"`, `thinking.mode="effort"`.
- For models mimo-v2.5: `allowsSyntheticReasoningContentForToolCalls=false`, `reasoningContentField="reasoning_content"`, `requiresReasoningContentForToolCalls=true`, `supportsStore=false`, `thinkingFormat="zai"`.

- **Reasoning Content Invariants**:
   - `requiresReasoningContentForToolCalls: true` (`packages/catalog/src/compat/resolve.ts`): MiMo models require exact `reasoning_content` replay on thinking-mode tool-call continuations across standard and Token Plan hosts.
   - `requiresReasoningContentForAllAssistantTurns: true` (`packages/catalog/src/compat/resolve.ts`): Enforces `reasoning_content` presence on all prior assistant turns during reasoning mode (except when routed via OpenRouter).
   - `allowsSyntheticReasoningContentForToolCalls: false` (`packages/catalog/src/compat/resolve.ts`): Rejects synthetic `reasoning_content` placeholders (e.g. `"."`) on tool-call turns.
- **Thinking Format & Effort Mapping**:
   - `thinkingFormat: "zai"` (`packages/catalog/src/compat/resolve.ts`): Formats thinking mode payloads using the z.ai binary `thinking` structure.
   - `supportsReasoningEffort: false` (`packages/catalog/src/compat/resolve.ts`): Suppresses standard `reasoning_effort` parameters.

### Stream behavior

### Auth & usage

- **Registry & Provider Definitions**: Primary provider is declared in `packages/catalog/src/compat/rules/auth/xiaomi.kdl`; regional Token Plan providers are declared in `packages/catalog/src/compat/rules/auth/xiaomi-token-plan-{ams,cn,sgp}.kdl`.
- **Interactive Key Prompts & Validation**: Standard Xiaomi login (`loginXiaomi` in `packages/ai/src/registry/oauth/xiaomi.ts`) prompts for standard (`sk-...`) or Token Plan (`tp-...`/`ttp-...`, recognized by `isXiaomiTokenPlanKey` in `packages/catalog/src/wire/xiaomi-token-plan.ts`) API keys and validates them via `validateXiaomiApiKey`, while regional Token Plan providers use declarative `login "api-key"` rules in their respective `.kdl` files. Both paths validate with `mimo-v2.6-flash`; generic Token Plan login reuses the regional auth rules' validation URLs and models, while standard `sk-` login uses the Xiaomi catalog default.
- **Token Plan Validation Fallback**: Standard `xiaomi` login with Token Plan (`tp-`/`ttp-`) keys falls back sequentially through SGP (`https://token-plan-sgp.xiaomimimo.com/v1`) → AMS (`https://token-plan-ams.xiaomimimo.com/v1`) → CN (`https://token-plan-cn.xiaomimimo.com/v1`), using fresh per-endpoint `AbortSignal.timeout(15_000)` signals so regional timeouts do not abort subsequent fallback endpoints. Only a 401 (key not valid for that cluster) or a transport failure advances to the next region; any other HTTP status is surfaced immediately so later regions' 401s cannot mask it. Regional `xiaomi-token-plan-*` logins validate against their specific cluster.
- **Environment Variables**: `XIAOMI_API_KEY` for standard `xiaomi`, and `XIAOMI_TOKEN_PLAN_AMS_API_KEY`, `XIAOMI_TOKEN_PLAN_CN_API_KEY`, `XIAOMI_TOKEN_PLAN_SGP_API_KEY` for regional Token Plan providers (`packages/catalog/src/compat/rules/providers/xiaomi.kdl`).

### Catalog model handling

- **Provider entry (`xiaomi`)**: `packages/catalog/src/compat/rules/providers/xiaomi.kdl` declares default model `mimo-v2.6-flash`. Environment keys: `XIAOMI_API_KEY`.
- **Dynamic Model Discovery**: `xiaomiModelManagerOptions` in `packages/catalog/src/provider-models/openai-compat.ts` inspects keys (Token Plan `tp-`/`ttp-` vs `sk-`) and provider IDs to query standard or regional `/models` endpoints (`XIAOMI_TOKEN_PLAN_BASE_URLS`), preserving regional provider IDs on returned models.
- **Audio Model Filtering**: Speech and audio models are excluded from discovery and catalog generation (`!model.id.includes("-tts") && !model.id.includes("-asr")`) in `xiaomiModelManagerOptions` (`packages/catalog/src/provider-models/openai-compat.ts`) and `scripts/generate-models.ts`.
- **Host Matching**: `modelMatchesHost` (`packages/catalog/src/hosts.ts`) matches `xiaomi` provider IDs, `xiaomi-token-plan-` provider prefixes, and `xiaomimimo.com` URL markers to the `xiaomi` host class.

## Xiaomi Token Plan (Europe) (`xiaomi-token-plan-ams`)

Xiaomi Token Plan (Europe) (`xiaomi-token-plan-ams`) provides regional access to Xiaomi's MiMo model family (such as `mimo-v2.5` and `mimo-v2-omni`) via Xiaomi's European Token Plan gateway (`https://token-plan-ams.xiaomimimo.com/v1`). It uses the OpenAI Chat Completions transport (`api: "openai-completions"`). This regional provider allows CLI login (`omp login`) and dynamic model lookup to store and validate `tp-` API keys against the European cluster without falling back across regions.

### Special casings

Provider-specific overrides in `packages/catalog/src/compat/rules/providers/xiaomi-token-plan-ams.kdl` (more-specific selectors override provider defaults):

- For class mimo; family v2: `thinking.mode="effort"`.

- **TTS/ASR Model Filter**: Dynamic model manager options (`xiaomiModelManagerOptions` in `packages/catalog/src/provider-models/openai-compat.ts`) and model generation scripts (`scripts/generate-models.ts`) filter out audio models (`!model.id.includes("-tts") && !model.id.includes("-asr")`).
- **Provider ID Retention**: `xiaomiModelManagerOptions` (`packages/catalog/src/provider-models/openai-compat.ts`) explicitly sets `providerId: "xiaomi-token-plan-ams"` and maps dynamic discovery entries back to `provider: "xiaomi-token-plan-ams"` rather than collapsing them to generic `xiaomi`.

### Auth & usage

- **Registry Provider & Auth Policy**: Declared in `packages/catalog/src/compat/rules/auth/xiaomi-token-plan-ams.kdl` with ID `"xiaomi-token-plan-ams"` as a `login "api-key"` rule (`packages/ai/src/registry/engine/api-key.ts`).
- **Region Console Instructions**: Interactive CLI login declared in `packages/catalog/src/compat/rules/auth/xiaomi-token-plan-ams.kdl` prompts users for a `tp-` prefix API key and directs them to the Token Plan console URL (`https://platform.xiaomimimo.com/console/plan-manage`).
- **Single-Cluster Validation**: Validates keys directly against `https://token-plan-ams.xiaomimimo.com/v1` (using `mimo-v2.6-flash` via `validate "chat-completions"` in `packages/catalog/src/compat/rules/auth/xiaomi-token-plan-ams.kdl`), bypassing the multi-region fallback sequence used by generic `loginXiaomi`.
- **Headers & Errors**: Requests pass standard `Authorization: Bearer tp-...` headers. Authentication or network failures throw `AIError.OAuthError` or `AIError.ApiKeyRequiredError`.

### Catalog model handling

- **Provider entry (`xiaomi-token-plan-ams`)**: `packages/catalog/src/compat/rules/providers/xiaomi-token-plan-ams.kdl` declares default model `mimo-v2.6-flash`. Environment keys: `XIAOMI_TOKEN_PLAN_AMS_API_KEY`.
- **Dynamic Model Manager**: `xiaomiModelManagerOptions` (`packages/catalog/src/provider-models/openai-compat.ts`) maps `tokenPlanRegion: "ams"` to base URL `https://token-plan-ams.xiaomimimo.com/v1` for `fetchDynamicModels`, utilizing `createBundledReferenceMap("xiaomi")` for baseline specs.
- **Pre-packaged Catalog Models**: Bundled models (e.g. `mimo-v2-omni`, `mimo-v2.5`) are registered in `packages/catalog/src/models.json` under key `"xiaomi-token-plan-ams"`, setting `baseUrl: "https://token-plan-ams.xiaomimimo.com/v1"` with `api: "openai-completions"`.

## Xiaomi Token Plan (China) (`xiaomi-token-plan-cn`)

Xiaomi Token Plan (China) is the regional China endpoint for Xiaomi MiMo's Token Plan subscription service (`https://token-plan-cn.xiaomimimo.com/v1`). It provides access to MiMo AI models using regional `tp-...` API keys. It uses the "OpenAI Chat Completions" transport.

### Special casings

Provider-specific overrides in `packages/catalog/src/compat/rules/providers/xiaomi-token-plan-cn.kdl` (more-specific selectors override provider defaults):

- For class mimo; family v2: `thinking.mode="effort"`.

- **Host classification**: `KNOWN_HOSTS.xiaomi` in `packages/catalog/src/hosts.ts` matches `xiaomi-token-plan-cn` via `providerPrefixes: ["xiaomi-token-plan-"]` and `urlMarkers: ["xiaomimimo.com"]`, enabling host-level compatibility flags across all Token Plan endpoints.
- **Reasoning content replay**: `packages/catalog/src/compat/resolve.ts` marks MiMo models on Xiaomi hosts with `requiresReasoningContentForToolCalls: true` and `requiresReasoningContentForAllAssistantTurns: true`, requiring prior assistant tool-call turns to preserve exact `reasoning_content`.
- **Synthetic reasoning rejection**: `allowsSyntheticReasoningContentForToolCalls` in `packages/catalog/src/compat/resolve.ts` evaluates to `false` for MiMo models, rejecting synthetic `.` placeholders on tool-call continuations.
- **Audio SKU filtering**: `packages/catalog/scripts/generate-models.ts` filters out speech-synthesis and recognition SKUs containing `-tts` or `-asr` for `xiaomi-token-plan-` providers.

### Auth & usage

- **Environment variable & login**: Authenticates via `XIAOMI_TOKEN_PLAN_CN_API_KEY`. Declared in `packages/catalog/src/compat/rules/auth/xiaomi-token-plan-cn.kdl` as a `login "api-key"` rule (`packages/ai/src/registry/engine/api-key.ts`).
- **Regional API key validation**: Prompts for a `tp-...` key from `https://platform.xiaomimimo.com/console/plan-manage` and validates it through the declarative API-key login rule by sending a `POST /v1/chat/completions` request for `mimo-v2.6-flash` strictly against `https://token-plan-cn.xiaomimimo.com/v1` with a 15-second timeout (`VALIDATION_TIMEOUT_MS`).
- **Usage accounting**: Standard OpenAI Chat Completions usage accounting applies (`calculateOpenAIUsageAccounting`); no provider-specific usage or quota module exists.

### Catalog model handling

- **Provider entry (`xiaomi-token-plan-cn`)**: `packages/catalog/src/compat/rules/providers/xiaomi-token-plan-cn.kdl` declares default model `mimo-v2.6-flash`. Environment keys: `XIAOMI_TOKEN_PLAN_CN_API_KEY`.
- **Authored seeds**: `mimo-v2.6-pro`, `mimo-v2.6-flash`, `mimo-v2.6-pro-ultraspeed`; bundle policy `always`. Limits, capabilities, and prices are authored alongside these rows.
- **Regional discovery & model manager**: `xiaomiModelManagerOptions` in `packages/catalog/src/provider-models/openai-compat.ts` pins discovery to `XIAOMI_TOKEN_PLAN_BASE_URLS.cn` (`https://token-plan-cn.xiaomimimo.com/v1`). Dynamic model discovery preserves `providerId: "xiaomi-token-plan-cn"`, filters `-tts` and `-asr` models, and merges metadata from bundled `xiaomi` reference specs using `createBundledReferenceMap("xiaomi")`.

## Xiaomi Token Plan (Singapore) (`xiaomi-token-plan-sgp`)

The Xiaomi Token Plan (Singapore) provider (`xiaomi-token-plan-sgp`) routes requests to Xiaomi's Singapore Token Plan cluster using the OpenAI Chat Completions transport (`openai-completions`). It provides dedicated access to Xiaomi MiMo models (`mimo-v2.5`, `mimo-v2-omni`) using region-bound `tp-...` API keys targeted at `https://token-plan-sgp.xiaomimimo.com/v1`. This regional entry allows login and model storage isolated from standard Xiaomi MiMo (`xiaomi`) and other regional token plan endpoints (`xiaomi-token-plan-ams`, `xiaomi-token-plan-cn`).

### Special casings

Provider-specific overrides in `packages/catalog/src/compat/rules/providers/xiaomi-token-plan-sgp.kdl` (more-specific selectors override provider defaults):

- For class mimo; family v2: `thinking.mode="effort"`.

- **Regional Base URL Binding**: `xiaomiModelManagerOptions` (`packages/catalog/src/provider-models/openai-compat.ts`) explicitly sets `baseUrl` to `https://token-plan-sgp.xiaomimimo.com/v1` (`XIAOMI_TOKEN_PLAN_BASE_URLS.sgp`) when configured with `tokenPlanRegion: "sgp"`, preventing token-plan keys from reverting to the standard Xiaomi endpoint `https://api.xiaomimimo.com/v1` (`XIAOMI_STANDARD_BASE_URL`).

### Auth & usage

- **Pinned Regional Validation**: Validates keys strictly against the Singapore endpoint `https://token-plan-sgp.xiaomimimo.com/v1` (via `validate "chat-completions"` in `packages/catalog/src/compat/rules/auth/xiaomi-token-plan-sgp.kdl`). Unlike generic `loginXiaomi` (which performs SGP -> AMS -> CN fallback for `tp-` keys), `xiaomi-token-plan-sgp` disables cross-region fallback during auth validation.
- **Plan Management Auth URL**: Declared in `packages/catalog/src/compat/rules/auth/xiaomi-token-plan-sgp.kdl`, prompting users with instructions pointing to `https://platform.xiaomimimo.com/console/plan-manage` for acquiring regional `tp-` keys (`placeholder="tp-..."`), contrasting with standard `https://platform.xiaomimimo.com/#/console/api-keys`.
- **Validation Handshake**: Validation tests credentials via `POST /chat/completions` using model `mimo-v2.6-flash` (`validate "chat-completions"` in `packages/catalog/src/compat/rules/auth/xiaomi-token-plan-sgp.kdl`), `max_tokens: 1`, and `messages: [{ role: "user", content: "ping" }]`, enforcing a 15-second timeout.
- **Usage Accounting**: Token consumption and cache metrics are calculated using standard OpenAI Chat Completions accounting via `calculateOpenAIUsageAccounting` (`packages/ai/src/providers/openai-shared.ts`).

### Catalog model handling

- **Provider entry (`xiaomi-token-plan-sgp`)**: `packages/catalog/src/compat/rules/providers/xiaomi-token-plan-sgp.kdl` declares default model `mimo-v2.6-flash`. Environment keys: `XIAOMI_TOKEN_PLAN_SGP_API_KEY`.
- **Bundled Spec Mapping**: Dynamic model mapping uses `createBundledReferenceMap` (`packages/catalog/src/provider-models/openai-compat.ts`) to merge dynamic models with static reference specs defined under `"xiaomi"` in `packages/catalog/src/models.json`.

## Z.AI (GLM Coding Plan) (`zai`)

Z.AI provides GLM family models (such as `glm-5.2`) via Zhipu AI's coding plan infrastructure using the Anthropic Messages transport (`https://api.z.ai/api/anthropic`). Authentication supports both direct API keys and an OAuth browser sign-in flow that mints a durable API key.

### Special casings

Provider-specific overrides in `packages/catalog/src/compat/rules/providers/zai.kdl` (more-specific selectors override provider defaults):

- For class glm; family flash: `thinking.efforts=["minimal","low","medium","high","xhigh"]`, `thinking.mode="budget"`.
- For class glm; family turbo: `thinking.efforts=["minimal","low","medium","high","xhigh"]`, `thinking.mode="budget"`.
- For models *5, *v, glm-4.5-air, glm-4.6, glm-4.7, glm-5.1: `thinking.efforts=["minimal","low","medium","high","xhigh"]`, `thinking.mode="budget"`.
- For models glm-5.2: `thinking.efforts=["high","max"]`, `thinking.mode="anthropic-budget-effort"`.
- For models glm-5.3-flash: `clampOutputToModelMax=true`, `thinking.mode="anthropic-budget-effort"`.
- Provider defaults: `requiresToolResultId=true`.

- **Reasoning content continuation replay**: In `streamOpenAICompletionsOnce` (`packages/ai/src/providers/openai-completions.ts`), when `compat.thinkingFormat === "zai"` and `model.reasoning` is true, preserved thinking blocks are re-serialized into `assistantMsg.reasoning_content` on cross-API provider switches (e.g. Anthropic → OpenAI) to preserve structured reasoning history without text demotion (#3434).
- **Foreign thinking preservation**: `targetReadsForeignThinking` in `packages/ai/src/providers/transform-messages.ts` returns true for reasoning models with `compat.thinkingFormat === "zai"`, preserving non-native thinking blocks across message transforms.
- **Max output token clamping**: `resolveOpenAICompletionsOutputClamp` in `packages/ai/src/providers/openai-shared.ts` clamps output for `isZaiReasoningEffortDialect` models (`glm-5.2`) to `model.maxTokens` rather than the default 64k ceiling.
- **Host URL matching**: `hostMatchesUrl` in `packages/catalog/src/hosts.ts` matches Z.AI endpoints against the `api.z.ai` URL marker.

### Auth & usage

- **API Key Login**: Declared in `packages/catalog/src/compat/rules/auth/zai.kdl` as a `login "api-key"` rule (`packages/ai/src/registry/engine/api-key.ts`), prompting for `ZAI_API_KEY` (dashboard `https://z.ai/manage-apikey/apikey-list`) and validating via a chat completions probe against `https://api.z.ai/api/coding/paas/v4` with model `glm-5.2`.
- **OAuth flow & browser sign-in**: Declared in `packages/catalog/src/compat/rules/auth/zai-coding-plan.kdl` as a `login "oauth-code"` rule (`packages/ai/src/registry/engine/oauth-code.ts`) with key minting hook in `packages/ai/src/registry/oauth/zai.ts`. It initiates authorization at `https://chat.z.ai/api/oauth/authorize` with the ZCode-registered CLI redirect `http://127.0.0.1:9999/callback` (paste-code fallback) and exchanges authorization codes at `https://zcode.z.ai/api/v1/oauth/token`.
- **Durable key minting**: `mintZaiApiKey` (`packages/ai/src/registry/oauth/zai.ts`) exchanges the short-lived OAuth token for a business token via `businessLogin` (`https://api.z.ai/api/auth/z/login`), resolves default org/project via `getCustomerInfo` (`BIZ_BASE` = `https://api.z.ai`), creates or reuses key `"oh-my-pi"` (`KEY_NAME`), and copies the secret via `/copy/${apiKey}` to output a durable 49-char `${apiKey}.${secretKey}` token saved as `storeCredentialsAs: "zai"`.
- **Usage & quota fetcher**: `fetchZaiUsage` / `zaiUsageProvider` (`packages/ai/src/usage/zai.ts`) queries `QUOTA_PATH` (`/api/monitor/usage/quota/limit`) on `DEFAULT_ENDPOINT` (`https://api.z.ai`) with direct key authorization. `parseLimitItem` parses `TOKENS_LIMIT` into token quotas (`zai:tokens:<window>`), `TIME_LIMIT` into request quotas (`zai:requests:<window>` or `zai:features:zread:<window>` when `isZaiFeatureRequestLimit` matches), and `CREDIT_LIMIT` into credit quotas (`zai:credits:<window>`, unit `credits`) for the credit-based GLM Coding Plan (e.g. 12k credits / 5h + 60k credits / week; `usage` is the allotment, `currentValue` the spend). The payload's `data.level` (e.g. `"lite"`, `"pro"`, `"max"`) is surfaced as `metadata.planType`. `buildZaiWindow` maps time units to 1h, 1d, 1mo, or 1w windows, and optionally fetches `MODEL_USAGE_PATH` (`/api/monitor/usage/model-usage`).
- **Credential ranking**: `zaiRankingStrategy` (`packages/ai/src/usage/zai.ts`, registered in `packages/ai/src/auth-storage.ts`) ranks request limits via `rankZaiRequestLimits` (falling back to the full credential limit set — tokens/requests/credits — when no request quotas exist), selecting primary 5-hour and secondary weekly quota windows.

### Catalog model handling

- **Provider entry (`zai`)**: `packages/catalog/src/compat/rules/providers/zai.kdl` declares default model `glm-5.3`. Environment keys: `ZAI_API_KEY`.
- **Authored seeds**: `glm-5.3`, `glm-5.3-flash`; bundle policy `always`. Limits, capabilities, and prices are authored alongside these rows.

## ZenMux (`zenmux`)

ZenMux is a multi-provider gateway using dual transport routing based on model ownership. Models owned by Anthropic (identified by `owned_by: "anthropic"` or an `anthropic/` prefix) route through Anthropic Messages (`https://zenmux.ai/api/anthropic`), while all other models route through OpenAI Chat Completions (`https://zenmux.ai/api/v1`).

### Special casings

Provider-specific overrides in `packages/catalog/src/compat/rules/providers/zenmux.kdl` (more-specific selectors override provider defaults):

- For class anthropic; revision >=3.7.0 <4.6.0: `thinking.efforts=["minimal","low","medium","high","xhigh"]`.
- For class baidu; family ernie: `thinking.mode="effort"`.
- For class bytedance; family doubao: `thinking.mode="effort"`.
- For class deepseek: `thinking.mode="effort"`.
- For class gemini; revision >=2.5.0 <3.7.0: `thinking.mode="effort"`.
- For class glm; family flash: `thinking.efforts=["minimal","low","medium","high","xhigh"]`.
- For class glm; family turbo: `thinking.efforts=["minimal","low","medium","high","xhigh"]`.
- For class glm: `thinking.mode="effort"`.
- For class kimi: `thinking.mode="effort"`.
- For class mimo; family v2: `thinking.mode="effort"`.
- For class minimax: `thinking.mode="effort"`.
- For class openai; revision >=4.0.0 <5.7.0: `thinking.mode="effort"`.
- For class qwen; revision >=3.0.0 <3.236.0: `thinking.mode="effort"`.
- For class stepfun; family step: `thinking.mode="effort"`.
- For class unknown: `thinking.efforts=["minimal","low","medium","high","xhigh"]`, `thinking.mode="effort"`.
- For class xai; family grok: `thinking.mode="effort"`.
- For models baidu/ernie-5.0-thinking-preview, tencent/hunyuan-2.0-thinking: `thinking.requiresEffort=true`.
- For models deepseek/deepseek-chat-v3.1: `requiresReasoningContentForAllAssistantTurns=true`, `thinking.efforts=["high","max"]`.
- For models deepseek/deepseek-reasoner: `requiresReasoningContentForAllAssistantTurns=true`, `thinking.efforts=["high","max"]`, `thinking.requiresEffort=true`.
- For models google/gemma-4-26b-a4b-it: `thinking.mode="effort"`.
- For models openai/gpt-5.1-codex: `thinking.efforts=["minimal","low","medium","high"]`.
- For models openai/gpt-5.1-codex-mini: `thinking.efforts=["medium","high"]`.
- For models z*5, z-ai/glm-4.5-air, z-ai/glm-4.6, z-ai/glm-4.6v, z-ai/glm-4.7, z-ai/glm-5.1: `thinking.efforts=["minimal","low","medium","high","xhigh"]`.
- For models z-ai/glm-5.2*: `thinking.efforts=["minimal","low","medium","high","max"]`.
- Provider defaults: `supportsStrictMode=true`.

- **Dual Transport Base URL Normalization**: `normalizeZenMuxOpenAiBaseUrl` and `toZenMuxAnthropicBaseUrl` (`packages/catalog/src/provider-models/openai-compat.ts`) translate between endpoint URLs. OpenAI endpoints default to `https://zenmux.ai/api/v1` and Anthropic routes to `https://zenmux.ai/api/anthropic`, automatically converting paths when custom base URLs are specified.

### Auth & usage

- **API Key Resolution**: `ZENMUX_API_KEY` is registered in `descriptors.ts` (`packages/catalog/src/compat/rules/providers/zenmux.kdl`) and resolved via `getEnvApiKey("zenmux")` in `packages/ai/src/stream.ts`.
- **Key Validation & Login**: Declared in `packages/catalog/src/compat/rules/auth/zenmux.kdl` as a `login "api-key"` rule (`packages/ai/src/registry/engine/api-key.ts`), directing users to `https://zenmux.ai/settings/keys` and validating credentials via `validate "models-endpoint"` against `https://zenmux.ai/api/v1/models`.
- **Unauthenticated Discovery**: `allowUnauthenticated: true` in `descriptors.ts` enables model catalog discovery without requiring an API key.

### Catalog model handling

- **Provider entry (`zenmux`)**: `packages/catalog/src/compat/rules/providers/zenmux.kdl` declares default model `anthropic/claude-opus-5`. Environment keys: `ZENMUX_API_KEY`. Model management permits unauthenticated access.
- **Dynamic Model Discovery**: `zenmuxModelManagerOptions` in `packages/catalog/src/provider-models/openai-compat.ts` queries `https://zenmux.ai/api/v1/models` using `fetchOpenAICompatibleModels`. `isZenMuxAnthropicModel` inspects `entry.owned_by === "anthropic"` or ID prefix `anthropic/` to set `api: "anthropic-messages"` or `api: "openai-completions"`.
- **Pricing Extraction**: `getZenMuxPricingValue` and `getZenMuxCacheWritePrice` (`packages/catalog/src/provider-models/openai-compat.ts`) extract token costs from `entry.pricings`: `prompt` for input cost, `completion` for output cost, `input_cache_read` for cache read cost, and hierarchical lookup of `input_cache_write_1_h`, `input_cache_write_5_min`, or `input_cache_write` for cache write cost.
- **Capabilities & Limits**: Maps `entry.display_name`, `entry.context_length` (`contextWindow`), `entry.max_completion_tokens` (`maxTokens`), `entry.input_modalities` (`input`), and `capabilities.reasoning` (`reasoning`).

## Zhipu Coding Plan (智谱) (`zhipu-coding-plan`)

Zhipu (智谱) BigModel's domestic coding-plan provider using the OpenAI Chat Completions transport (`openai-completions` API). It routes requests to Zhipu's dedicated Coding Plan endpoint (`https://open.bigmodel.cn/api/coding/paas/v4`) rather than the general BigModel endpoint to ensure API calls consume coding-plan quota instead of account balance.

### Special casings

Provider-specific overrides in `packages/catalog/src/compat/rules/providers/zhipu-coding-plan.kdl` (more-specific selectors override provider defaults):

- For class glm; family turbo: `reasoningContentField="reasoning_content"`, `supportsDeveloperRole=false`, `thinkingFormat="zai"`, `thinking.efforts=["minimal","low","medium","high"]`.
- For class glm: `thinking.mode="effort"`.
- For models *5, glm-4.6: `thinking.efforts=["minimal","low","medium","high"]`.
- For models glm-4.5-air: `reasoningContentField="reasoning_content"`, `supportsDeveloperRole=false`, `thinkingFormat="zai"`.
- For models glm-4.6v, glm-4.7, glm-5.1: `reasoningContentField="reasoning_content"`, `supportsDeveloperRole=false`, `thinkingFormat="zai"`, `thinking.efforts=["minimal","low","medium","high"]`.
- For models glm-5.2*: `reasoningContentField="reasoning_content"`, `supportsDeveloperRole=false`, `thinkingFormat="zai"`, `thinking.efforts=["high","max"]`.
- Provider defaults: `thinkingFormat="zai"`.

### Auth & usage

- **Credentials & API Base**: Authenticates via `ZHIPU_API_KEY` (`packages/catalog/src/compat/rules/providers/zhipu-coding-plan.kdl` line 541) with API base URL `https://open.bigmodel.cn/api/coding/paas/v4` and dashboard URL `https://bigmodel.cn/coding-plan/personal/overview` (`packages/catalog/src/compat/rules/auth/zhipu-coding-plan.kdl`).
- **API Key Login & Validation**: Declared in `packages/catalog/src/compat/rules/auth/zhipu-coding-plan.kdl` as a `login "api-key"` rule (`packages/ai/src/registry/engine/api-key.ts`) with key format `<id>.<secret>`, validating against `glm-5.1` at `https://open.bigmodel.cn/api/coding/paas/v4`. Host detection is wired via `hosts.ts` (`zhipu`, urlMarker `open.bigmodel.cn`, `packages/catalog/src/hosts.ts`).
- **Chinese-Language 429 Quota Classification**: `CN_QUOTA_EXHAUSTED_PATTERN` in `packages/ai/src/error/rate-limit.ts` (`/使用.{0,30}?上限|(?:额度|配额)已?(?:用|耗)(?:完|尽)|限额.{0,30}重置|余额不足/`) classifies Zhipu's 429 quota exhaustion responses (`"429 已达到 5 小时的使用上限。您的限额将在 ... 重置。"`) as `QUOTA_EXHAUSTED`, triggering credential rotation instead of transient backoff.

### Catalog model handling

- **Provider entry (`zhipu-coding-plan`)**: `packages/catalog/src/compat/rules/providers/zhipu-coding-plan.kdl` declares default model `glm-5.1`. Environment keys: `ZHIPU_API_KEY`.
- **Discovery replacement**: Successful authoritative discovery replaces fallback provider rows rather than retaining retired seed models.

## Additional catalog routes

## Abliteration (`abliteration`)

### Special casings

- Uses `openai-responses`; credentialed `/models` discovery is authoritative and joins bundled/curated references.

### Auth & usage

- Login kind `api-key` is declared in `packages/catalog/src/compat/rules/auth/abliteration.kdl`. Environment keys: `ABLITERATION_API_KEY`, `ABLIT_KEY`. Validation uses `models-endpoint`.

### Catalog model handling

- **Provider entry (`abliteration`)**: `packages/catalog/src/compat/rules/providers/abliteration.kdl` declares default model `abliterated-model`. Environment keys: `ABLITERATION_API_KEY`, `ABLIT_KEY`.
- **Discovery replacement**: Successful authoritative discovery replaces fallback provider rows rather than retaining retired seed models.
- **Authored seeds**: `abliterated-model`, `abliterated-model-large-v2`, `abliterated-model-large`; bundle policy `fallback`. Limits, capabilities, and prices are authored alongside these rows.
- Runtime manager: `abliterationModelManagerOptions` in `packages/catalog/src/provider-models/openai-compat.ts`.

## Apple Foundation Models (on-device) (`apple`)

### Special casings

- Apple Foundation Models is an in-process omp-natives bridge for macOS 27+ on Apple silicon. Availability is discovered at runtime; no models are bundled.

### Auth & usage

- No interactive login is declared for this route.

### Catalog model handling

- **Provider entry (`apple`)**: `packages/catalog/src/compat/rules/providers/apple.kdl` declares default model `on-device`. Model management permits unauthenticated access.

## Charm Hyper (`charm-hyper`)

### Special casings

- Uses `openai-completions`; endpoint-normalized discovery has a base-URL-scoped cache and maps advertised reasoning tiers.

### Auth & usage

- Login kind `api-key` is declared in `packages/catalog/src/compat/rules/auth/charm-hyper.kdl`. Environment keys: `CHARM_HYPER_API_KEY`, `HYPER_API_KEY`. Validation uses `models-endpoint`.

### Catalog model handling

- **Provider entry (`charm-hyper`)**: `packages/catalog/src/compat/rules/providers/charm-hyper.kdl` declares default model `glm-5.3`. Environment keys: `CHARM_HYPER_API_KEY`, `HYPER_API_KEY`. Model management permits unauthenticated access.
- **Discovery replacement**: Successful authoritative discovery replaces fallback provider rows rather than retaining retired seed models.
- Runtime manager: `charmHyperModelManagerOptions` in `packages/catalog/src/provider-models/openai-compat.ts`.

## ClinePass (`cline-pass`)

### Special casings

- Uses `openai-completions`; its dedicated catalog fetch maps live rows against bundled references. Gateway-reported cost is authoritative through `applyProviderReportedCost` in `openai-shared.ts`.

### Auth & usage

- Login kind `api-key` is declared in `packages/catalog/src/compat/rules/auth/cline-pass.kdl`. Environment keys: `CLINE_API_KEY`. Validation uses `models-endpoint`.

### Catalog model handling

- **Provider entry (`cline-pass`)**: `packages/catalog/src/compat/rules/providers/cline-pass.kdl` declares default model `kimi-k3`. Environment keys: `CLINE_API_KEY`.
- **Discovery replacement**: Successful authoritative discovery replaces fallback provider rows rather than retaining retired seed models.
- Runtime manager: `clinePassModelManagerOptions` in `packages/catalog/src/provider-models/openai-compat.ts`.

## Command Code (`commandcode`)

### Special casings

- Its public `/v1/models` discovery begins with OpenAI-compatible rows and resolves per-model API routes; the authored fallback seed uses `typesafe`. Cache identity includes credential and endpoint.

### Auth & usage

- Login kind `api-key` is declared in `packages/catalog/src/compat/rules/auth/commandcode.kdl`. Environment keys: `COMMAND_CODE_API_KEY`, `COMMANDCODE_API_KEY`. Validation uses `models-endpoint`.

### Catalog model handling

- **Provider entry (`commandcode`)**: `packages/catalog/src/compat/rules/providers/commandcode.kdl` declares default model `claude-sonnet-5`. Environment keys: `COMMAND_CODE_API_KEY`, `COMMANDCODE_API_KEY`. Model management permits unauthenticated access.
- **Discovery replacement**: Successful authoritative discovery replaces fallback provider rows rather than retaining retired seed models.
- **Authored seeds**: `typesafe/jev`; bundle policy `always`. Limits, capabilities, and prices are authored alongside these rows.
- Runtime manager: `commandCodeModelManagerOptions` in `packages/catalog/src/provider-models/openai-compat.ts`.

## CoralBricks (`coralbricks`)

### Special casings

- Chat discovery uses `openai-completions` with CoralBricks' own `/v1/models` row fields (per-million `pricing`, `context_length`, `supports_image_input`, `supports_tools`). The endpoint publishes no output cap, so that still follows the bundled reference.
- Live modality and prices are authoritative (`dynamicInputAuthoritative`, `dynamicCostAuthoritative`): a text-only row drops bundled image support, and an explicit `0` price replaces the bundled rate. A missing price field keeps the bundled rate.
- Live `supports_reasoning` and `reasoning.supported_efforts` supply reasoning capability and the effort ladder, including for new model IDs and aliases. Explicit non-reasoning and empty effort vocabularies override stale bundled controls through refresh and cache reload; missing legacy metadata keeps the reviewed fallback.
- `reasoning.mandatory` controls whether thinking can be switched off. `reasoning.disable: {"reasoning_effort":"none"}` maps off to `none`; mandatory models clamp an explicit off request to the lowest supported effort. Named `default_effort` values set the model default when supported. `none` is the server's off default, not an effort tier: an unrequested effort is omitted, while OMP's existing session/user thinking selection still applies. Coral models do not expose a thinking-token budget.

### Auth & usage

- Login kind `api-key` is declared in `packages/catalog/src/compat/rules/auth/coralbricks.kdl`. Environment keys: `CORAL_API_KEY`, then `CORALBRICKS_API_KEY`. Validation uses `models-endpoint` — Coral's `/v1/models` is key-protected, so the probe rejects bad keys and bills nothing.
- Cached input reads are free on every model (`cache-read 0`); cache writes bill at the per-model cache-write rate via `prompt_tokens_details.cache_write_tokens`, which the shared OpenAI-completions usage parser already reads.

### Catalog model handling

- **Provider entry (`coralbricks`)**: `packages/catalog/src/compat/rules/providers/coralbricks.kdl` declares default model `glm-5.3-fast`. Environment keys: `CORAL_API_KEY`, then `CORALBRICKS_API_KEY`.
- **Discovery replacement**: Successful authoritative discovery replaces bundled provider rows rather than retaining retired seed models.
- **Authored seeds**: `glm-5.3-fast`, `deepseek-v4.1-flash-fast`; bundle policy `always`. Limits, capabilities, and prices are authored alongside these rows. GLM 5.3 Flash retired on 2026-10-07.
- Runtime manager: `coralbricksModelManagerOptions` in `packages/catalog/src/provider-models/openai-compat.ts`.

## DeepInfra (`deepinfra`)

### Special casings

- Chat discovery uses `openai-completions` and dedicated DeepInfra metadata mapping. The provider also authors `openai-images` seeds, so not every catalog row is a chat model.

### Auth & usage

- Login kind `api-key` is declared in `packages/catalog/src/compat/rules/auth/deepinfra.kdl`. Environment keys: `DEEPINFRA_API_KEY`. Validation uses `chat-completions` with model `deepseek-ai/DeepSeek-V4-Flash-0731`.

### Catalog model handling

- **Provider entry (`deepinfra`)**: `packages/catalog/src/compat/rules/providers/deepinfra.kdl` declares default model `deepseek-ai/DeepSeek-V4-Flash-0731`. Environment keys: `DEEPINFRA_API_KEY`.
- **Discovery replacement**: Successful authoritative discovery replaces fallback provider rows rather than retaining retired seed models.
- **Authored seeds**: `black-forest-labs/FLUX-2-pro`, `hexgrad/Kokoro-82M`, `Qwen/Qwen3-TTS`, `sesame/csm-1b`; bundle policy `always`. Limits, capabilities, and prices are authored alongside these rows.
- Runtime manager: `deepinfraModelManagerOptions` in `packages/catalog/src/provider-models/openai-compat.ts`.

## Helmcode (`helmcode`)

### Special casings

- Uses `openai-completions` at `https://api.helmcode.com/v1`; credentialed discovery filters excluded IDs and joins HelmCode or upstream vendor reference metadata.

### Auth & usage

- Login kind `api-key` is declared in `packages/catalog/src/compat/rules/auth/helmcode.kdl`. Environment keys: `HELMCODE_API_KEY`. Validation uses `models-endpoint`.

### Catalog model handling

- **Provider entry (`helmcode`)**: `packages/catalog/src/compat/rules/providers/helmcode.kdl` declares default model `deepseek-v4-flash`. Environment keys: `HELMCODE_API_KEY`.
- **Discovery replacement**: Successful authoritative discovery replaces fallback provider rows rather than retaining retired seed models.
- **Authored seeds**: `deepseek-v4-flash`, `qwen3.6`, `gemma4`, `glm5.3`; bundle policy `fallback`. Limits, capabilities, and prices are authored alongside these rows.
- Runtime manager: `helmcodeModelManagerOptions` in `packages/catalog/src/provider-models/openai-compat.ts`.

## Local models (`local`)

### Special casings

- Uses `local-inference`. `localModelManagerOptions` supplies authored local model seeds and a local cache namespace rather than remote API discovery.

### Auth & usage

- No interactive login is declared for this route.

### Catalog model handling

- **Provider entry (`local`)**: `packages/catalog/src/compat/rules/providers/local.kdl` declares default model `lfm2.5-230m`. Model management permits unauthenticated access.
- **Authored seeds**: `phonon-31m`, `fluid-speech-pro`, `parakeet-tdt-0.6b-v2`, `nemotron-streaming-en-0.6b`, `whisper-base`, `whisper-small`, `whisper-large-v3-turbo`, `lfm2.5-230m`, `lfm2.5-350m`, `falcon-h1-90m`, `qwen3-1.7b`, `llama3.2:3b`, `gemma-3-1b`, `qwen2.5-1.5b`, `lfm2-1.2b`; bundle policy `always`. Limits, capabilities, and prices are authored alongside these rows.
- Runtime manager: `localModelManagerOptions` in `packages/catalog/src/provider-models/special.ts`.

## Muse Code (Subscription) (`muse-code`)

### Special casings

- Uses `openai-responses` on the Meta Model API with `x-api-version: 1.0.0`. Credentialed authoritative discovery joins authored Muse lineage references and partitions the cache by credential/endpoint.

### Auth & usage

- Login kind `device-code` is declared in `packages/catalog/src/compat/rules/auth/muse-code.kdl`.

### Catalog model handling

- **Provider entry (`muse-code`)**: `packages/catalog/src/compat/rules/providers/muse-code.kdl` declares default model `muse-spark-1.3`.
- **Discovery replacement**: Successful authoritative discovery replaces fallback provider rows rather than retaining retired seed models.
- **Authored seeds**: `muse-spark-1.1`, `muse-spark-1.2`, `muse-spark-1.2-contributor`, `muse-spark-1.3`, `muse-spark-1.3-contributor`; bundle policy `always`. Limits, capabilities, and prices are authored alongside these rows.
- Runtime manager: `museCodeModelManagerOptions` in `packages/catalog/src/provider-models/openai-compat.ts`.

## Scaleway (`scaleway`)

### Special casings

- Chat discovery uses `openai-completions` at `https://api.scaleway.ai/v1` (fr-par serverless Generative APIs). `/v1/models` returns bare ids with no capability metadata, so the documented catalog is an authored seed in `packages/catalog/src/compat/rules/providers/scaleway.kdl` (`bundle="always" precedence="seed"`): it is the bundle in every regeneration and the reference live rows merge names, modalities, prices, and limits from. Discovery is authoritative (`dynamic-models-authoritative`), so a successful fetch prunes retired rows (`glm-5.2` routes to `glm-5.3` after 2026-11-16), and `skip-cross-provider-reference-fills` keeps same-id rows on other hosts (zai serves `glm-5.3` at 1M/131k) out of the bundle.
- The roster interleaves non-chat SKUs (transcription `whisper-`, embeddings `qwen3-embedding-`/`bge-`, OCR `lightonocr-`); exclusion prefixes in `runtime/behavior.kdl` keep them out of the chat model list. `gpt-oss-120b` is excluded too: Scaleway's Chat Completions route does not support its tool calling (Scaleway recommends the Responses API for it).
- Reasoning traces stream back on the message `reasoning` field; the shared OpenAI-completions transport already parses both shapes. Verified wire quirk: `glm-5.3` at effort `low` genuinely emits no reasoning trace on Scaleway — a serving behavior, not a parsing gap.
- `reasoning_effort` accepts `max` and `xhigh` on the wire even though the request-schema enum is stale; `none` fully disables reasoning (`reasoning_tokens: 0`).
- Prices are EUR/Mtok list rates converted at the 2026-10-21 ECB reference rate (1 EUR = 1.1234 USD); cache rates Scaleway does not publish surface as `0`. Context and output caps read the documented "k" as 1,000 tokens so a serverless cap is never overstated (`glm-5.3`: 256,000 / 16,000).

### Auth & usage

- Login kind `api-key` is declared in `packages/catalog/src/compat/rules/auth/scaleway.kdl`. Environment keys: `SCW_SECRET_KEY`, then legacy `SCW_API_KEY`. Validation uses `models-endpoint`: `/v1/models` answers 401 without a bearer key and 403 to a rejected one (verified 2026-10-21), so the probe rejects bad keys and bills nothing.

### Catalog model handling

- **Provider entry (`scaleway`)**: `packages/catalog/src/compat/rules/providers/scaleway.kdl` declares default model `glm-5.3`. Environment keys: `SCW_SECRET_KEY`, then `SCW_API_KEY`.
- **Thinking controls**: every reasoning card documents `none` as its off value, so thinking-off sends `reasoning_effort: "none"`; omitting the field falls back to the server default (`medium`) and keeps reasoning on. GLM 5.3/5.2 diverge from the lineage glob in `classes/glm.kdl` (thinking cannot be disabled): exact-id `priority=20` residues outrank it so the Scaleway cards keep their `none` tier. Qwen 3.8 keeps its native `xhigh` tier; Mistral Medium 3.5 documents `high` only (its server default `medium` is not a valid tier, so the omp default pins `high`). Ladders are cascade rules, not seed thinking, so bare discovered rows without a bundled reference still get them.
- **Modalities**: image input follows Scaleway's model table: DeepSeek V4.1 Flash, Qwen 3.8/3.6/3.5, Gemma 4, Mistral Medium 3.5, and Mistral Small 3.2 take images; GLM, DeepSeek V4 Flash 0731, Qwen3 235B Instruct, and Llama 3.3 are text-only.
- Runtime manager: `scalewayModelManagerOptions` in `packages/catalog/src/provider-models/openai-compat.ts`.

## SingularityAPI (`singularityapi-dev`)

### Special casings

- Uses the shared SingularityAPI manager with metadata mapping for the `.dev` deployment.

### Auth & usage

- Login kind `api-key` is declared in `packages/catalog/src/compat/rules/auth/singularityapi-dev.kdl`. Environment keys: `SINGULARITYAPI_DEV_API_KEY`. Validation uses `models-endpoint`.

### Catalog model handling

- **Provider entry (`singularityapi-dev`)**: `packages/catalog/src/compat/rules/providers/singularityapi-dev.kdl` declares default model `deepseek-v4-flash`. Environment keys: `SINGULARITYAPI_DEV_API_KEY`.
- **Discovery replacement**: Successful authoritative discovery replaces fallback provider rows rather than retaining retired seed models.
- Runtime manager: `singularityApiDevModelManagerOptions` in `packages/catalog/src/provider-models/openai-compat.ts`.

## SingularityAPI Reserved Lanes (`singularityapi-tech`)

### Special casings

- Uses the shared SingularityAPI manager for slot-reserved `.tech` DeepSeek lanes. Its sparse `{id}` discovery rows rely on reviewed KDL policy for wire shape, limits, and effort ladders.

### Auth & usage

- Login kind `api-key` is declared in `packages/catalog/src/compat/rules/auth/singularityapi-tech.kdl`. Environment keys: `SINGULARITYAPI_TECH_API_KEY`. Validation uses `models-endpoint`.

### Catalog model handling

- **Provider entry (`singularityapi-tech`)**: `packages/catalog/src/compat/rules/providers/singularityapi-tech.kdl` declares default model `deepseek-ai/DeepSeek-V4.1-Flash`. Environment keys: `SINGULARITYAPI_TECH_API_KEY`.
- **Discovery replacement**: Successful authoritative discovery replaces fallback provider rows rather than retaining retired seed models.
- Runtime manager: `singularityApiTechModelManagerOptions` in `packages/catalog/src/provider-models/openai-compat.ts`.

## TypeSafe (`typesafe`)

### Special casings

- Uses `typesafe`. `typesafeModelManagerOptions` keeps an offline seed, honors `TYPESAFE_BASE_URL`, and enables authoritative account-visible discovery when a key is supplied.

### Auth & usage

- Login kind `api-key` is declared in `packages/catalog/src/compat/rules/auth/typesafe.kdl`. Environment keys: `TYPESAFE_API_KEY`. Validation uses `models-endpoint`.

### Catalog model handling

- **Provider entry (`typesafe`)**: `packages/catalog/src/compat/rules/providers/typesafe.kdl` declares default model `jev-1.14.0`. Environment keys: `TYPESAFE_API_KEY`.
- **Authored seeds**: `jev-1.14.0`, `jev-latest`; bundle policy `always`. Limits, capabilities, and prices are authored alongside these rows. Live discovery lists only aliases, so seeded ids it omits are kept beside the discovered rows.
- Runtime manager: `typesafeModelManagerOptions` in `packages/catalog/src/provider-models/special.ts`.

## Cloudflare Workers AI (`cloudflare-workers-ai`)

### Special casings

- Uses `workers-ai-systemone`: Cloudflare's Clef decision models take the System One body at `POST https://api.cloudflare.com/client/v4/accounts/<account>/ai/run/@cf/cloudflare/<model>`. `<account>` resolves per request from the stored credential's account ID, else `CLOUDFLARE_ACCOUNT_ID`. `judgment-questions-max` caps a request at 64 questions (`providers/judgment-questions.kdl`).

### Auth & usage

- Login kind `custom` (`hook="cloudflare-workers-ai"`) is declared in `packages/catalog/src/compat/rules/auth/cloudflare-workers-ai.kdl` and implemented in `packages/ai/src/registry/oauth/cloudflare-workers-ai.ts`; it stores the API token and account ID through `serializeCloudflareCredential` (`packages/catalog/src/wire/cloudflare.ts`). Environment keys: `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_AUTH_TOKEN`.

### Catalog model handling

- **Provider entry (`cloudflare-workers-ai`)**: `packages/catalog/src/compat/rules/providers/cloudflare-workers-ai.kdl` declares default model `@cf/cloudflare/clef`. Environment keys: `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_AUTH_TOKEN`.
- **Authored seeds**: `@cf/cloudflare/clef`, `@cf/cloudflare/clef-flash`; bundle policy `always`. Limits, capabilities, and prices are authored alongside these rows.
- Runtime manager: `cloudflareWorkersAiModelManagerOptions` in `packages/catalog/src/provider-models/special.ts`.

## Web search engines (`web`)

### Special casings

- Uses `web-search`. `webModelManagerOptions` supplies authored web-search models in a dedicated cache namespace, not chat-completion discovery.

### Auth & usage

- No interactive login is declared for this route.

### Catalog model handling

- **Provider entry (`web`)**: `packages/catalog/src/compat/rules/providers/web.kdl` declares default model `public`. Model management permits unauthenticated access.
- **Authored seeds**: `hosted`, `parallel`, `perplexity`, `zai`, `exa`, `tinyfish`, `jina`, `kagi`, `tavily`, `firecrawl`, `brave`, `kimi`, `synthetic`, `ollama`, `searxng`, `startpage`, `duckduckgo`, `ecosia`, `google`, `mojeek`, `public`, `hackernews`; bundle policy `always`. Limits, capabilities, and prices are authored alongside these rows.
- Runtime manager: `webModelManagerOptions` in `packages/catalog/src/provider-models/special.ts`.

## Yolo-Auto (`yolo-auto`)

### Special casings

- Uses `openai-completions`; curated seed metadata takes precedence over older bundled reference metadata during dynamic discovery.

### Auth & usage

- Login kind `api-key` is declared in `packages/catalog/src/compat/rules/auth/yolo-auto.kdl`. Environment keys: `YOLO_AUTO_API_KEY`. Validation uses `models-endpoint`.

### Catalog model handling

- **Provider entry (`yolo-auto`)**: `packages/catalog/src/compat/rules/providers/yolo-auto.kdl` declares default model `qwen3.8-flash`. Environment keys: `YOLO_AUTO_API_KEY`.
- **Discovery replacement**: Successful authoritative discovery replaces fallback provider rows rather than retaining retired seed models.
- **Authored seeds**: `deepseek-flash-v4`, `qwen3.8-flash`, `yolo`; bundle policy `fallback`. Limits, capabilities, and prices are authored alongside these rows.
- Runtime manager: `yoloAutoModelManagerOptions` in `packages/catalog/src/provider-models/openai-compat.ts`.
