# Provider catalog quirks: aiand through Kilo

Back to [Provider quirks](./provider-quirks.md).

Catalog-provider sections cover the additional auth, discovery, and wire policy layered over the transports above. Newer or non-chat routes are summarized at the end; their KDL entries are authoritative for defaults, seeds, and discovery flags.

## ai& (`aiand`)

ai& (`aiand`) is an OpenAI-compatible inference API provider (aiand.com) offering open-weights and flagship LLMs with dynamic model catalog discovery, reasoning effort metadata, and token usage pricing. Transport: OpenAI Chat Completions.

### Special casings

- **Base URL Normalization**: `normalizeAiandBaseUrl` in `packages/catalog/src/provider-models/openai-compat.ts` trims base URLs, defaults to `https://api.aiand.com/v1`, strips trailing slashes, and appends `/v1` if omitted. Nothing beyond the OpenAI Chat Completions pipeline.

### Auth & usage

- **API-Key Authentication**: Supports API key authentication configured via the `AIAND_API_KEY` environment variable (resolved via `getEnvApiKey("aiand")` in `packages/ai/src/stream.ts`) or explicit `apiKey` options.
- **Console Login & Validation**: Declared in `packages/catalog/src/compat/rules/auth/aiand.kdl` as a `login "api-key"` rule (`packages/ai/src/registry/engine/api-key.ts`), prompting for an API key from `https://console.aiand.com/api-keys` and validating credentials against `https://api.aiand.com/v1/models` (`validate "models-endpoint"`). Registered in `packages/ai/src/registry/registry.ts`.

### Catalog model handling

- **Provider entry (`aiand`)**: `packages/catalog/src/compat/rules/providers/aiand.kdl` declares default model `moonshotai/kimi-k3`. Environment keys: `AIAND_API_KEY`.
- **Discovery replacement**: Successful authoritative discovery replaces fallback provider rows rather than retaining retired seed models.
- **Authored seeds**: `qwen/qwen3.6-27b`, `deepseek-ai/deepseek-v4-flash`, `google/gemma-4-31b-it`, `openai/gpt-oss-120b`, `deepseek-ai/deepseek-v4-pro`, `moonshotai/kimi-k2.7-code`, `moonshotai/kimi-k2.6`, `zai-org/glm-5.2`, `zai-org/glm-5.1`; bundle policy `fallback`. Limits, capabilities, and prices are authored alongside these rows.
- **Authoritative Discovery**: `aiandModelManagerOptions` in `packages/catalog/src/provider-models/openai-compat.ts` sets `dynamicModelsAuthoritative: true` and invalidates static IDs via `dropCachedModelIdsOnStaticMismatch: AIAND_STATIC_MODEL_IDS`. When an `apiKey` is supplied, `fetchDynamicModels` queries `/v1/models` using `fetchOpenAICompatibleModels` with `mapAiandModel`.
- **Cost Mapping (`mapAiandCost`)**: `mapAiandCost` extracts `input_per_1m` and `output_per_1m` USD token prices via `toPositiveNumber`. Non-USD org billing currencies (e.g. `currency !== "usd"`) fall back to `{ input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }` to avoid cost model corruption.
- **Model Attribute Mapping (`mapAiandModel`)**: `mapAiandModel` maps model descriptions or names (`toModelName`), checks `capabilities` for `"reasoning"` (attaching `thinking`) and `"vision"` (setting `input: ["text", "image"]`), and parses `context_window`.

## AIML API (`aimlapi`)

AIML API is an AI model aggregator platform providing access to diverse multi-vendor models through a unified OpenAI-compatible endpoint. It uses the OpenAI Chat Completions (`openai-completions`) transport pipeline.

### Special casings

- **Non-chat model filtering**: Dynamic model listings are filtered via `isLikelyAimlApiChatModelId` (`packages/catalog/src/provider-models/openai-compat.ts`), excluding audio, embedding, image, video, and TTS models matched by regex `/(?:^|[/:._-])(?:audio|embed|embedding|embeddings|i2i|i2v|image|speech|t2i|t2v|tts|video)(?:$|[/:._-])/i` or substrings (`dall-e`, `dalle`, `flux`, `imagen`, `sora`, `veo`, `whisper`).
- **Standard transport pipeline**: Uses un-customized `openai-completions` transport with no custom request transformers or error handlers (`packages/catalog/src/provider-models/openai-compat.ts`).

### Auth & usage

- **Environment authentication**: Configured to discover credentials via the `AIMLAPI_API_KEY` environment variable (`packages/catalog/src/compat/rules/providers/aimlapi.kdl`, `packages/catalog/src/compat/rules/auth/aimlapi.kdl`).
- **API authorization**: Transmits key as an HTTP `Authorization: Bearer <key>` header to target host `https://api.aimlapi.com/v1`.
- **Usage tracking**: Has no dedicated quota or usage parsing module registered in `packages/ai/src/usage/`.

### Catalog model handling

- **Provider entry (`aimlapi`)**: `packages/catalog/src/compat/rules/providers/aimlapi.kdl` declares default model `gpt-5.5-2026-04-23`. Environment keys: `AIMLAPI_API_KEY`.
- **Discovery replacement**: Successful authoritative discovery replaces fallback provider rows rather than retaining retired seed models.
- **Dynamic discovery**: Managed via `aimlApiModelManagerOptions()` in `packages/catalog/src/provider-models/openai-compat.ts`, which fetches `https://api.aimlapi.com/v1/models` and maps candidates via `filterModel` (`isLikelyAimlApiChatModelId`) and `mapWithBundledReference`.
- **Canonical resolution**: Multi-vendor namespaced models (e.g., `alibaba/qwen3-32b`, `x-ai/grok-4-3`) resolve canonical parameter defaults through `buildModelProviderPriorityRank`, where `aimlapi` participates in cross-provider identity lookup (`packages/catalog/src/identity/priority.ts`, `packages/catalog/test/canonical-limit-fallback.test.ts`).

## Alibaba Coding Plan (`alibaba-coding-plan`)

Alibaba Coding Plan provides coding-oriented model endpoints hosted on Alibaba Cloud's DashScope platform. It uses the `OpenAI Chat Completions` transport (`openai-completions`) connecting to international (`https://coding-intl.dashscope.aliyuncs.com/v1`) or mainland China (`https://coding.dashscope.aliyuncs.com/v1`) endpoints.

### Special casings

Provider-specific overrides in `packages/catalog/src/compat/rules/providers/alibaba-coding-plan.kdl` (more-specific selectors override provider defaults):

- For class glm: `thinking.efforts=["minimal","low","medium","high"]`.
- For models *.5: `thinkingFormat="qwen"`.
- For models glm-5: `thinkingFormat="qwen"`.
- Provider defaults: `thinkingFormat="qwen"`, `streamIdleTimeoutMs=600000`, `thinking.mode="effort"`.

- **Structured API key parsing**: In `packages/ai/src/providers/openai-shared.ts`, when `alibabaCodingPlanAuth` is enabled (`packages/ai/src/providers/openai-completions.ts`), JSON-formatted API keys (emitted by login/OAuth storage) are parsed to extract the bearer `token` and override `baseUrl` via `enterpriseUrl`.
- **Host classification**: Grouped under the `alibabaDashscope` host entry in `packages/catalog/src/hosts.ts` (`urlMarkers: ["dashscope", "token-plan."]`).
- **Structured credentials**: The registry formats Alibaba Coding Plan credentials as a JSON API-key envelope carrying access, refresh, expiry, and enterprise endpoint metadata before transport execution.

### Auth & usage

- **Interactive login & endpoint selection**: Declared in `packages/catalog/src/compat/rules/auth/alibaba-coding-plan.kdl` (`login "custom" hook="alibaba-coding-plan"`) and implemented in `packages/ai/src/registry/oauth/alibaba-coding-plan.ts` (`loginAlibabaCodingPlan`), prompting users to select between International (`https://coding-intl.dashscope.aliyuncs.com/v1`), Mainland China (`https://coding.dashscope.aliyuncs.com/v1`), or a custom proxy base URL.
- **API key validation**: Validates credentials via `apiKeyValidation.validateOpenAICompatibleApiKey` (`packages/ai/src/registry/api-key-validation.ts`) against model `qwen3.5-plus` for preset endpoints, or `validateApiKeyAgainstModelsEndpoint` for custom URLs (`packages/ai/src/registry/oauth/alibaba-coding-plan.ts`).
- **Environment variable**: API key is retrieved via `ALIBABA_CODING_PLAN_API_KEY` (`packages/catalog/src/compat/rules/providers/alibaba-coding-plan.kdl`).
- **Usage & quota tracking**: Unlike `alibaba-token-plan`, `alibaba-coding-plan` has no dedicated usage provider or quota tracking in `packages/ai/src/usage/`.

### Catalog model handling

- **Provider entry (`alibaba-coding-plan`)**: `packages/catalog/src/compat/rules/providers/alibaba-coding-plan.kdl` declares default model `qwen3.7-plus`. Environment keys: `ALIBABA_CODING_PLAN_API_KEY`.
- **Model manager options**: `alibabaCodingPlanModelManagerOptions` (`packages/catalog/src/provider-models/openai-compat.ts`) creates manager options via `createOpenAICompatibleModelManagerOptions` configured with `providerId: "alibaba-coding-plan"`, `defaultBaseUrl: "https://coding-intl.dashscope.aliyuncs.com/v1"`, and `mapWithBundledReference`.
- **Model source**: Model specifications are bundled in `packages/catalog/src/models.json` under `"alibaba-coding-plan"`.

### Stream behavior

- **Extended stream idle timeout**: Sets `streamIdleTimeoutMs` to 600,000 ms (`ALIBABA_CODING_PLAN_STREAM_IDLE_TIMEOUT_MS = 600_000` in `packages/catalog/src/compat/resolve.ts`) to prevent premature stream watchdogs aborting during long initial generation delays before the first SSE event.

## QwenCloud Token Plan (`alibaba-token-plan`)

QwenCloud Token Plan provides model subscription access to Alibaba Cloud's Qwen and DeepSeek model suites. It operates using the OpenAI Chat Completions transport (`openai-completions` API schema) over HTTP POST JSON and Server-Sent Events (SSE) streaming (`packages/ai/src/providers/openai-shared.ts`).

### Special casings

- **Explicit Credential Isolation**: `resolveOpenAIRequestSetup` (`packages/ai/src/providers/openai-shared.ts`) requires an explicit `ALIBABA_TOKEN_PLAN_API_KEY` or `BAILIAN_TOKEN_PLAN_API_KEY` credential and explicitly disables the generic `$env.OPENAI_API_KEY` fallback to prevent key leakage to QwenCloud endpoints.
- **Region Base URL Routing**: Credentials support region-locked endpoints: International Singapore (`ALIBABA_TOKEN_PLAN_BASE_URL` = `https://token-plan.ap-southeast-1.maas.aliyuncs.com/compatible-mode/v1`) and China Beijing (`ALIBABA_TOKEN_PLAN_CN_BASE_URL` = `https://token-plan.cn-beijing.maas.aliyuncs.com/compatible-mode/v1`). Region keys are non-interchangeable; stored `baseUrl` overrides catalog defaults for inference and model discovery (`packages/catalog/src/provider-models/openai-compat.ts`).
- **Stored compound credentials**: Alibaba Token Plan keys can serialize `{ token, cookie?, baseUrl? }`; `parseAlibabaTokenPlanCredential` in `packages/catalog/src/wire/alibaba-token-plan.ts` recovers the wire bearer token and optional quota cookie/endpoint.

### Auth & usage

- **Environment & Wire Credential**: Resolves `ALIBABA_TOKEN_PLAN_API_KEY` then `BAILIAN_TOKEN_PLAN_API_KEY`. Supports plain bearer keys (`sk-sp-...`) or serialized JSON strings (`{ token, cookie?, baseUrl? }`) parsed via `parseAlibabaTokenPlanCredential` and formatted via `serializeAlibabaTokenPlanCredential` (`packages/catalog/src/wire/alibaba-token-plan.ts`).
- **Interactive Login**: Declared in `packages/catalog/src/compat/rules/auth/alibaba-token-plan.kdl` (`login "custom" hook="alibaba-token-plan"`) and implemented in `packages/ai/src/registry/oauth/alibaba-token-plan.ts` (`loginAlibabaTokenPlan`), prompting for region (1=International, 2=China Beijing, 3=Custom URL), validating the API key via `${baseUrl}/models` (`validateApiKeyAgainstModelsEndpoint`), and accepting an optional `cs-data.qwencloud.com` browser `Cookie` header for quota reporting.
- **Console Quota Scraping**: `alibabaTokenPlanUsageProvider` (`packages/ai/src/usage/alibaba-token-plan.ts`) uses the stored `Cookie` header to fetch `secToken` from `https://home.qwencloud.com/tool/user/info.json` and issues a POST to `https://cs-data.qwencloud.com/data/api.json?product=sfm_bailian&action=IntlBroadScopeAspnGateway&api=zeldaHttp.apikeyMgr./tokenplan/personal/api/v2/usage` with URL-encoded parameters.
- **Quota Windows & Ranking**: Parses `per5HourPercentage`/`per5HourResetTime` (5-hour window, `credits:5h`), `per1WeekPercentage`/`per1WeekResetTime` (7-day window, `credits:7d`), and `per1MonthPercentage`/`per1MonthResetTime` (`credits:monthly`, reset deadline only — the console never states the month's span). Monthly-only plans therefore still produce a report, and the status-line usage segment promotes their monthly window (`MONTHLY_SUBSCRIPTION_PROVIDERS` in `packages/coding-agent/src/modes/interactive/status-quota.ts`). `alibabaTokenPlanRankingStrategy` configures `credits:5h` as primary limit (5h window) and `credits:7d` as secondary limit (7d window); `credits:monthly` is display-only.

### Catalog model handling

- **Provider entry (`alibaba-token-plan`)**: `packages/catalog/src/compat/rules/providers/alibaba-token-plan.kdl` declares default model `qwen3.7-plus`. Environment keys: `ALIBABA_TOKEN_PLAN_API_KEY`, `BAILIAN_TOKEN_PLAN_API_KEY`.
- **Discovery replacement**: Successful authoritative discovery replaces fallback provider rows rather than retaining retired seed models.
- **Authored seeds**: `qwen3.8-max-preview`, `qwen3.8-max`, `qwen3.8-flash`, `qwen3.7-max`, `qwen3.7-plus`, `qwen3.6-flash`, `glm-5.2`, `deepseek-v4-pro`; bundle policy `fallback`. Limits, capabilities, and prices are authored alongside these rows.
- **Authoritative Discovery**: Configured with `dynamicModelsAuthoritative: true` (`packages/catalog/src/compat/rules/providers/alibaba-token-plan.kdl`). `/models` discovery is subscription-scoped; a successful endpoint response is authoritative and overrides static fallback catalogs even if empty (`packages/catalog/scripts/generate-models.ts`).
- **Discovery Filtering & Overrides**: `isAlibabaTokenPlanChatModelId` (`packages/catalog/src/provider-models/openai-compat.ts`) filters non-chat prefixes (`qwen-audio-`, `qwen-image-`, `text-embedding-`, `wan2.7-`). Discovered `deepseek-v4*` models are mapped with `reasoning: true` and effort thinking (`[Effort.High, Effort.Max]`).

## Baseten (`baseten`)

Baseten provides high-performance infrastructure for hosting open-weight LLMs (including Moonshot Kimi, DeepSeek, Zhipu GLM, and gpt-oss series). Requests execute over the OpenAI Chat Completions transport (`openai-completions` API) targeting default base URL `https://inference.baseten.co/v1`.

### Special casings

- Nothing beyond the `openai-completions` pipeline.

### Auth & usage

- **API Key Authentication**: Authenticates via `BASETEN_API_KEY` (`packages/catalog/src/compat/rules/providers/baseten.kdl`). Login flow declared in `packages/catalog/src/compat/rules/auth/baseten.kdl` as a `login "api-key"` rule (`packages/ai/src/registry/engine/api-key.ts`) pointing to dashboard `https://app.baseten.co/settings/api_keys` with placeholder `bt_...`.
- **Endpoint Validation**: API key validation in `packages/catalog/src/compat/rules/auth/baseten.kdl` verifies credentials via `GET https://inference.baseten.co/v1/models` (`models-endpoint` validation kind).
- **Usage Accounting**: Reconciles token usage and pricing through standard OpenAI Chat Completions usage handling (`calculateOpenAIUsageAccounting` in `packages/ai/src/providers/openai-shared.ts`).

### Catalog model handling

- **Provider entry (`baseten`)**: `packages/catalog/src/compat/rules/providers/baseten.kdl` declares default model `moonshotai/Kimi-K2.7-Code`. Environment keys: `BASETEN_API_KEY`.
- **Discovery replacement**: Successful authoritative discovery replaces fallback provider rows rather than retaining retired seed models.
- **Model Manager Options**: `basetenModelManagerOptions` in `packages/catalog/src/provider-models/openai-compat.ts` configures model resolution with `defaultBaseUrl: "https://inference.baseten.co/v1"` and `requireApiKey: true`.
- **Dynamic Model Discovery & Pricing**: `fetchDynamicModels` queries `https://inference.baseten.co/v1/models`. `mapModel` parses raw record metadata including `supported_features`, `input_modalities` (`image` for vision capability), context and completion token bounds (`context_length`, `max_completion_tokens`), and per-million token pricing (`prompt`, `completion`, `input_cache_read`).
- **Native Reasoning Identification**: Flags `reasoning: true` for `openai/gpt-oss-120b`, `deepseek-ai/DeepSeek-V4-Pro`, and `zai-org/GLM-5.2` when dynamic features list `reasoning` or `reasoning_effort`.

## Bifrost (`bifrost`)

Bifrost is a self-hosted open-source AI gateway that serves every configured upstream provider behind one OpenAI-compatible API (default `http://localhost:8080/v1`). Chat models use the OpenAI Chat Completions transport (`openai-completions`); decision models use the gateway's OpenAI Decisions route (`openai-decisions`, `POST {baseUrl}/decisions`).

### Special casings

- **Gateway roster**: model ids are `<bifrost-provider>/<model>` (`anthropic/claude-opus-5-5`, `openrouter/google/gemini-decision-1`, or a custom provider name such as `custom/drex-max-v1.1`). Nothing is bundled: `bifrost` is in `DISCOVERY_ONLY_PROVIDERS` (`packages/catalog/scripts/generate-models.ts`), and runtime discovery is authoritative (`dynamic-models-authoritative`).
- **Row mapping (`bifrostModelManagerOptions` in `packages/catalog/src/provider-models/openai-compat.ts`)**: Bifrost rows are OpenRouter-shaped where its model datasheet knows the model: `context_length` / `top_provider.context_length` / `max_input_tokens`, `max_output_tokens` / `top_provider.max_completion_tokens`, `architecture.input_modalities`, `supported_parameters` (`tools`, `reasoning`), a `reasoning` capability object, and per-token USD `pricing` (`prompt`, `completion`, `input_cache_read`, `input_cache_write`). A row that sets `pricing.prompt` or `pricing.completion` is authoritative, so an explicit `"0"` stays free. Fields a row omits fall back to the bundled model of the upstream provider named by the id prefix, then to a bundled model with the same bare `<model>` id, then with the same full id; the reference's transport compat is not carried over.
- **Decision usage**: Bifrost's `/decisions` responses report chat-style `usage.prompt_tokens` / `completion_tokens`; the `openai-decisions` decoder reads them when the Responses-style `input_tokens` / `output_tokens` are absent.
- **Decision models**: Bifrost answers every upstream's decision models on `/decisions`, but its `/models` rows declare `decisions` output only for OpenRouter's. A row is an `openai-decisions` judge by the most specific evidence: its `architecture.output_modalities` when present; otherwise the upstream provider's bundled row for the same model (so `nanogpt/cloudflare/clef` stays chat); otherwise whether the full id or its `<model>` part is a bundled judge id anywhere (`cloudflare/clef`, `custom/drex-max-v1.1`). Decision ids omp does not bundle (self-hosted `ollama/nimble`, aliased `azure/Microsoft-Decision-1`) are listed as chat models.
- **Judge retries and fallbacks**: omp sends no `fallbacks` to `/decisions`, but Bifrost can still retry (provider `network_config.max_retries`) and fall back (routing-rule `fallbacks`) on its side. Each native judge candidate also gets up to 3 HTTP attempts within `judgment.attemptTimeoutMs`, then the next `retry.fallbackChains.judge` entry, so the two layers multiply upstream calls during an outage, and omp can give up at its deadline while Bifrost keeps retrying. Keep one fallback layer: either omp's judge chain (Bifrost judge routes with `max_retries` 0 and no rule fallbacks), or Bifrost's (one omp judge candidate with `judgment.attemptTimeoutMs` above the gateway's worst case, and `judgment.hedgeAfterMs` off).
- **Non-chat rows**: rows whose `architecture.output_modalities` contain neither `text` nor `decisions` are dropped in the mapper; metadata-less embedding, speech, transcription, image, and moderation ids are dropped by `exclude-models provider="bifrost"` in `runtime/behavior.kdl`.
- **Proxy, not local server**: `bifrost` is in `PROXY_OPENAI_COMPAT_PROVIDERS` (`packages/catalog/src/compat/resolve.ts`), so a loopback base URL does not turn on the local-runtime request shaping (grammar tool schemas, reasoning-content replay, output clamping) meant for llama.cpp, vLLM, and similar servers.
- **Gemini reasoning**: Bifrost streams Gemini thinking only as `delta.reasoning_details`, with no `reasoning` string: `reasoning.text` entries, and a `reasoning.encrypted` entry whose blob is in `signature` rather than OpenRouter's `data` (Gemini 3 adds an `id` such as `tool_call_call_1`). The entries render as thinking; Bifrost drops the model's own thinking, so only the encrypted entry replays on the next turn (see [Stream behavior](#stream-behavior)).

### Auth & usage

- Login kind `api-key` is declared in `packages/catalog/src/compat/rules/auth/bifrost.kdl` and asks for a Bifrost virtual key (`sk-bf-...`). Environment key: `BIFROST_API_KEY`. A gateway without governance accepts any value.
- `BIFROST_BASE_URL` sets the gateway's OpenAI-compatible root (`getDefaultModelDiscoveryBaseUrl` in `packages/catalog/src/provider-models/cache-provider-id.ts`); a `models.yml` provider `baseUrl` override wins. Discovery, chat, and judge requests all use it.
- Discovery does not run without a credential: the default port `8080` is also llama.cpp's default, whose models must not appear as Bifrost models.
- **Cache scope**: the model cache namespace hashes the API key and base URL (`bifrost` is in `CREDENTIAL_SCOPED_MODEL_CACHE_PROVIDERS`), since virtual keys can restrict the roster.

## Cerebras (`cerebras`)

Cerebras provides ultra-fast inference on wafer-scale engine hardware for open-weights models such as `zai-glm-4.7`, `gpt-oss-120b`, `qwen-3-235b-a22b-instruct-2507`, and `gemma-4-31b`. It communicates via the OpenAI Chat Completions (`openai-completions`) transport.

### Special casings

Provider-specific overrides in `packages/catalog/src/compat/rules/providers/cerebras.kdl` (more-specific selectors override provider defaults):

- For class qwen: `thinkingFormat="openai"`.
- For models qwen-3.8-27b: `reasoningDisableMode="none-effort"`, `thinking.efforts=["low","medium","high"]`.
- For models zai-glm-4.7: `thinking.efforts=["minimal","low","medium","high","xhigh"]`.
- Provider defaults: `supportsStrictMode=true`, `supportsUsageInStreaming=false`, `toolStrictMode="all_strict"`, `thinking.mode="effort"`.

- **`supportsUsageInStreaming: false`**: Configured via `supportsUsageInStreaming: !isCerebras` in `packages/catalog/src/compat/resolve.ts` to suppress `stream_options: { include_usage: true }` in `openai-completions.ts`, preventing API rejections when streaming responses.
- **Empty 400/413 Context-Overflow Detection**: Cerebras context and payload overflow errors return empty HTTP 400 or 413 response bodies. Recognized in `packages/ai/src/error/flags.ts` by `OVERFLOW_NO_BODY_PATTERN` (`/\b4(00|13)\s*(status code)?\s*\(no body\)/i`), allowing `isContextOverflow` to set `Flag.ContextOverflow` so agent sessions auto-compact context rather than failing terminally.
- **Gemma Image Input Serialization**: Models matching `gemma-4-31b` serialize attached image blocks into Chat Completions `image_url` data URIs (`data:image/png;base64,...`) when processed by `convertMessages` in `packages/ai/src/providers/openai-completions.ts`.

### Auth & usage

- **API Key Login**: Declared in `packages/catalog/src/compat/rules/auth/cerebras.kdl` as a `login "api-key"` rule (`packages/ai/src/registry/engine/api-key.ts`) with default validation model `gpt-oss-120b` and base URL `https://api.cerebras.ai/v1`.
- **Environment Resolution**: Registered in catalog descriptor `descriptors.ts` and `packages/catalog/src/compat/rules/auth/cerebras.kdl` using environment variable `CEREBRAS_API_KEY`.

### Catalog model handling

- **Provider entry (`cerebras`)**: `packages/catalog/src/compat/rules/providers/cerebras.kdl` declares default model `zai-glm-4.7`. Environment keys: `CEREBRAS_API_KEY`.
- **Manager Options & Discovery**: `cerebrasModelManagerOptions` in `packages/catalog/src/provider-models/openai-compat.ts` uses `createOpenAICompatibleModelManagerOptions` with `providerId: "cerebras"` and default base URL `https://api.cerebras.ai/v1`.

## Cloudflare AI Gateway (`cloudflare-ai-gateway`)

Cloudflare AI Gateway proxies requests through Cloudflare's edge infrastructure to model providers, utilizing the Anthropic Messages transport. Base URLs require substituting `<account>` and `<gateway>` path placeholders with the user's specific Cloudflare account ID and gateway slug in model configurations.

### Special casings

Provider-specific overrides in `packages/catalog/src/compat/rules/providers/cloudflare-ai-gateway.kdl` (more-specific selectors override provider defaults):

- For models deepseek/*: `thinking.efforts=["minimal","low","medium","high","xhigh"]`.
- For class anthropic; revision >=4.0.0 <4.6.0: `thinking.efforts=["minimal","low","medium","high","xhigh"]`.
- For models openai/gpt-5.1-codex: `thinking.efforts=["minimal","low","medium","high"]`.
- For models workers-ai/@cf/nvidia/nemotron-3-120b-a12b: `thinking.efforts=["minimal","low","medium","high","xhigh"]`.
- For models xai/grok-4.20-0309-reasoning: `thinking.requiresEffort=true`.

- **Custom Authorization Header**: Uses `cf-aig-authorization: Bearer <key>` instead of standard `x-api-key` or `Authorization` headers (`packages/ai/src/providers/anthropic-headers.ts:buildAnthropicHeaders`).
- **Suppressed Client Credentials**: `apiKey` and `authToken` are set to `null` on the Anthropic client options object so credentials travel exclusively via pre-built default headers (`packages/ai/src/providers/anthropic.ts`).
- **OAuth Session Protection**: Excluded from receiving Claude OAuth `account_uuid` headers to prevent identity leakage to third-party proxies (`packages/coding-agent/src/session/session-metadata.ts`).

### Auth & usage

- **Authentication Prompt**: Declared in `packages/catalog/src/compat/rules/auth/cloudflare-ai-gateway.kdl` (`login "custom" hook="cloudflare-ai-gateway"`), implemented in `packages/ai/src/registry/oauth/cloudflare-ai-gateway.ts` (with transport in `packages/ai/src/registry/cloudflare-ai-gateway.ts`), prompting for a Cloudflare AI Gateway token/API key (`cf-aig-...`) and directing users to Cloudflare's authentication documentation.
- **Environment Variable**: Reads API key credentials from `CLOUDFLARE_AI_GATEWAY_API_KEY` (`packages/catalog/src/compat/rules/providers/cloudflare-ai-gateway.kdl`).
- **Account & Gateway Resolution**: Uses `https://gateway.ai.cloudflare.com/v1/<account>/<gateway>/anthropic` as the base URL template where `<account>` and `<gateway>` placeholders are replaced with the user's Cloudflare account ID and gateway slug (`packages/catalog/src/provider-models/openai-compat.ts:cloudflareAiGatewayModelManagerOptions`).

### Catalog model handling

- **Provider entry (`cloudflare-ai-gateway`)**: `packages/catalog/src/compat/rules/providers/cloudflare-ai-gateway.kdl` declares default model `anthropic/claude-opus-5`. Environment keys: `CLOUDFLARE_AI_GATEWAY_API_KEY`.
- **Authored seeds**: `claude-sonnet-4-5`; bundle policy `empty`. Limits, capabilities, and prices are authored alongside these rows.
- **Priority Wiring**: Assigned catalog priority level 39 in `providerPriority` (`packages/catalog/src/identity/priority.ts`).

## CoreWeave Serverless Inference (`coreweave`)

CoreWeave Serverless Inference provides hosted AI model inference powered by Weights & Biases (W&B) infrastructure at `https://api.inference.wandb.ai/v1`. It operates using the "OpenAI Chat Completions" transport.

### Special casings

- **Project Header Injection**: `applyCoreWeaveProjectHeader` in `packages/ai/src/providers/openai-shared.ts` intercepts requests for `coreweave` models in `resolveOpenAIRequestSetup` and injects the required `OpenAI-Project` HTTP header. Header resolution is handled by `resolveCoreWeaveProject` and `coreWeaveProjectHeaders` in `packages/catalog/src/wire/coreweave.ts`, checking `COREWEAVE_PROJECT`, `WANDB_INFERENCE_PROJECT`, or `WANDB_ENTITY`/`WANDB_PROJECT`. `removeBlankCoreWeaveProjectHeaders` removes empty project headers to allow fallback to environment variables.
- **GPT-OSS Reasoning Transformation**: In `openAiCompletionsDescriptor` (`packages/catalog/src/provider-models/openai-compat.ts`), models starting with `openai/gpt-oss-` are transformed to set `reasoning: true` and configured with effort-based thinking (`Effort.Low`, `Effort.Medium`, `Effort.High`).

### Auth & usage

- **API Key & Environment Resolution**: Authenticates via `COREWEAVE_API_KEY`, falling back to `WANDB_API_KEY` (`descriptors.ts`, `getEnvApiKey` in `packages/ai/src/stream.ts`).
- **Login Flow & Project Validation**: Interactive login is declared in `packages/catalog/src/compat/rules/auth/coreweave.kdl` as a `login "api-key"` rule (`packages/ai/src/registry/engine/api-key.ts`), referencing settings at `https://wandb.ai/settings`. `requireCoreWeaveProjectHeaders` (`packages/ai/src/registry/oauth/coreweave.ts`) enforces that a valid `OpenAI-Project` header can be constructed from environment variables before validating credentials against `https://api.inference.wandb.ai/v1/models`.

### Catalog model handling

- **Provider entry (`coreweave`)**: `packages/catalog/src/compat/rules/providers/coreweave.kdl` declares default model `openai/gpt-oss-120b`. Environment keys: `COREWEAVE_API_KEY`, `WANDB_API_KEY`.
- **Discovery replacement**: Successful authoritative discovery replaces fallback provider rows rather than retaining retired seed models.
- **Model Manager & Dynamic Discovery**: `coreWeaveModelManagerOptions` in `packages/catalog/src/provider-models/openai-compat.ts` constructs provider options for `https://api.inference.wandb.ai/v1` via `createSimpleOpenAICompletionsOptions`, dynamically supplying `coreWeaveProjectHeaders(Bun.env)` on catalog model fetches.

## DeepSeek (`deepseek`)

The DeepSeek provider interfaces directly with DeepSeek's API (`https://api.deepseek.com/v1`) using the OpenAI Chat Completions transport (`openai-completions`). It powers official DeepSeek models like `deepseek-v4-pro` and `deepseek-v4-flash`, implementing provider-specific reasoning flags, token-stripping stream filters, custom prompt-cache usage accounting, and Bearer-sanitized API key storage.

### Special casings

Provider-specific overrides in `packages/catalog/src/compat/rules/providers/deepseek.kdl` (more-specific selectors override provider defaults):

- For class deepseek: `thinking.mode="effort"`.
- For models deepseek-flash, deepseek-v4-flash, deepseek-v4-flash-vision-exp: `clampOutputToModelMax=true`.
- For models deepseek-flash, deepseek-v4-flash, deepseek-v4.1-flash-expires-on-0910: `maxTokensField="max_tokens"`, `reasoningContentField="reasoning_content"`, `requiresAssistantContentForToolCalls=true`, `requiresReasoningContentForToolCalls=true`, `allowsSyntheticReasoningContentForToolCalls=false`, `supportsToolChoice=false`, `thinking.upgradeNeutral=true`, `thinking.efforts=["low","high","max"]`.
- Provider defaults: `extraBody={"thinking":{"type":"enabled"}}`, `supportsReasoningEffort=true`.

- **Reasoning Content Invariants**: Replays exact prior `reasoning_content` on follow-up turns (`requiresReasoningContentForToolCalls` and `requiresReasoningContentForAllAssistantTurns`), rejecting synthetic `"."` placeholders (`allowsSyntheticReasoningContentForToolCalls: false`). Empty assistant content on tool turns is promoted to `"."` (`requiresAssistantContentForToolCalls: true`).
- **Chat Template Token Stripping & Healing**: `stripDeepseekSpecialTokens` in `packages/ai/src/providers/openai-completions.ts` buffers and strips raw streamed chat-template tokens (`<｜User｜>`, `<｜Assistant｜>`, etc.). In-band DSML tool blocks (`<｜DSML｜tool_calls>`) are healed via `StreamMarkupHealing` with pattern `"dsml"` for every DeepSeek-class model on any host. This includes local backends and custom providers; the rule is the class-level `stream-markup-healing-pattern` in `classes/deepseek.kdl`. A malformed envelope (e.g. missing `<｜DSML｜tool_calls>`/`<｜DSML｜invoke>` openers) is not healed; once a bare opener is visible, the healer keeps that call's closers instead of stripping them as orphans, so the call's end stays findable. When such a turn stops with no tool call on a DSML model (DeepSeek class, or `streamMarkupHealingPattern: "dsml"`; see `isDsmlLeakRecoveryTarget`), the agent loop removes the broken markup before committing the message (`removeDsmlToolMarkupLeak` in `packages/ai/src/utils/dsml-leak.ts`), so it never reaches history. That includes the tool-name line written in place of the invoke tag. The loop then sends a "Tool call failed" developer message that shows the correct envelope, and samples the model again, at most `MAX_DSML_LEAK_NUDGES` (2) times in a row. DSML inside code fences or inline code is left untouched.

### Auth & usage

- **API Key Normalization & Login**: Declared in `packages/catalog/src/compat/rules/auth/deepseek.kdl` as a `login "api-key"` rule with `normalize "strip-bearer"` (`packages/ai/src/registry/engine/api-key.ts`), trimming inputs and stripping any leading `Bearer ` prefix (case-insensitive) and validating against `/v1/models`. Runtime credential relies on `DEEPSEEK_API_KEY`.
- **Prompt-Cache Usage Accounting**: DeepSeek returns top-level usage fields `prompt_cache_hit_tokens` and `prompt_cache_miss_tokens`. `calculateOpenAIUsageAccounting` (`packages/ai/src/providers/openai-shared.ts`) detects `isDeepSeekUsage`, mapping net input tokens to `Math.max(0, promptTokens - cachedTokens)` (the miss count) and setting `cacheWrite` to `0` to avoid double-charging uncached prompt tokens as explicit cache writes.

### Catalog model handling

- **Provider entry (`deepseek`)**: `packages/catalog/src/compat/rules/providers/deepseek.kdl` declares default model `deepseek-v4-pro`. Environment keys: `DEEPSEEK_API_KEY`.

## Fire Pass (`firepass`)

Fire Pass is a Fireworks AI subscription tier providing high-throughput router access, with authored GLM-5.2 Fast and Kimi K3 Fast fallback rows. It uses the OpenAI Chat Completions transport (`https://api.fireworks.ai/inference/v1`) with Fireworks router endpoint translation.

### Special casings

Provider-specific overrides in `packages/catalog/src/compat/rules/providers/firepass.kdl` (more-specific selectors override provider defaults):

- For class glm: `thinking.mode="effort"`, `thinking.efforts=["minimal","low","medium","high","max"]`.
- For class kimi: `thinking.mode="effort"`, `thinking.efforts=["low","high","max"]`.
- Provider defaults: `wireModelIdMode="firepass"`, `thinking.effortMap={"minimal":"none"}`.

- **Max Output Token Cap**: Output tokens are capped at 32,768 (`FIREWORKS_KIMI_MAX_TOKENS`) via `clampFireworksKimiMaxTokens` (`packages/catalog/src/provider-models/openai-compat.ts`) and `applyKimiMaxTokensCap` (`packages/catalog/scripts/generate-models.ts`) to prevent runaway reasoning traces on Kimi K2 models.

### Auth & usage

- **Authentication**: Defined in `packages/catalog/src/compat/rules/auth/firepass.kdl` as a `login "api-key"` rule (`packages/ai/src/registry/engine/api-key.ts`) using environment variable `FIREPASS_API_KEY` (`fpk_...`).
- **Validation**: Dedicated `fpk_...` keys only authorize the router endpoint and fail on `/v1/models`. Validation in `packages/catalog/src/compat/rules/auth/firepass.kdl` uses `validate "chat-completions"` targeting `accounts/fireworks/routers/kimi-k2p6-turbo` directly.

### Catalog model handling

- **Provider entry (`firepass`)**: `packages/catalog/src/compat/rules/providers/firepass.kdl` declares default model `glm-5.2-fast`. Environment keys: `FIREPASS_API_KEY`.
- **Authored seeds**: `glm-5.2-fast`, `kimi-k3-fast`; bundle policy `fallback`. Limits, capabilities, and prices are authored alongside these rows.
- **Manager Options**: `firepassModelManagerOptions` (`packages/catalog/src/provider-models/openai-compat.ts`) returns a static configuration without dynamic discovery, relying on the canonical bundled catalog in `models.json`.

## Fireworks (`fireworks`)

Fireworks (`packages/catalog/src/compat/rules/auth/fireworks.kdl`) is a high-throughput AI inference provider serving serverless and dedicated models via an OpenAI-compatible HTTP REST API (`https://api.fireworks.ai/inference/v1`). It uses the OpenAI Chat Completions transport (`streamOpenAICompletions` in `packages/ai/src/providers/openai-completions.ts`) with custom model ID wire translation, thinking parameter conflict resolution, and priority tier handling.

### Special casings

Provider-specific overrides in `packages/catalog/src/compat/rules/providers/fireworks.kdl` (more-specific selectors override provider defaults):

- For models *-fast: `wireModelIdMode="firepass"`.
- For class qwen: `thinkingFormat="openai"`.
- For class unknown: `thinking.efforts=["minimal","low","medium","high","xhigh"]`.
- For models deepseek-v4-flash: `requiresReasoningContentForAllAssistantTurns=true`.
- For models glm-5.1*, glm-5: `thinking.efforts=["minimal","low","medium","high","xhigh"]`.
- For models glm-5.2*: `thinking.efforts=["minimal","low","medium","high","max"]`.
- For models qwen3-coder-480b-a35b-instruct: `thinkingFormat="openai"`.
- For models qwen3.6-plus: `supportsDeveloperRole=false`.
- Provider defaults: `wireModelIdMode="fireworks"`, `dropThinkingWhenReasoningEffort=true`, `thinking.effortMap={"minimal":"none"}`, `thinking.mode="effort"`.

- **`wireModelIdMode: "fireworks"` & Wire Model ID Transformation**: `applyWireModelIdTransform` (`packages/ai/src/providers/openai-shared.ts`), enabled by `wireModelIdMode: "fireworks"` resolved in `packages/catalog/src/compat/resolve.ts`, invokes `toFireworksWireModelId` (`packages/catalog/src/fireworks-model-id.ts`) to prefix public catalog model IDs with `accounts/fireworks/models/` and convert version dots to `p` (e.g., `glm-5.1` maps to `accounts/fireworks/models/glm-5p1`). Public catalog normalization uses `toFireworksPublicModelId`.
- **`dropThinkingWhenReasoningEffort` Conflict Resolution**: `compat.dropThinkingWhenReasoningEffort` is set to `true` for Fireworks in `packages/catalog/src/compat/resolve.ts`. When `reasoning_effort` is present in request parameters, `applyOpenAIExtraBody` (`packages/ai/src/providers/openai-shared.ts`) deletes top-level `thinking` toggle objects to prevent HTTP 400 errors from Fireworks rejecting both parameters simultaneously.
- **Service Tier / Priority Control**: `excludesInferredOpenAIServiceTier` and `shouldSendServiceTier` (`packages/ai/src/types.ts`) allow `fireworks` requests to send `service_tier: "priority"` when `providers.fireworksTier: priority` (or `/fast` mode) is enabled, suppressing unneeded tier defaults.

### Auth & usage

- **API Key Authentication**: Authenticates with HTTP Bearer tokens (`Authorization: Bearer ${apiKey}`) configured via `FIREWORKS_API_KEY` (resolved via `getEnvApiKey` in `packages/ai/src/stream.ts`).
- **Control-Plane Login Validation**: `/login fireworks` (declared in `packages/catalog/src/compat/rules/auth/fireworks.kdl` as a `login "api-key"` rule, `packages/ai/src/registry/engine/api-key.ts`) validates credentials against the static control-plane catalog `GET /v1/accounts/fireworks/models?filter=supports_serverless%3Dtrue&pageSize=1` rather than `/v1/models` (the inference endpoint serves per-account deployments and returns 500 for accounts without active deployments).
- **Usage Accounting**: Token usage is processed via standard `openai-completions` accounting in `calculateOpenAIUsageAccounting` (`packages/ai/src/providers/openai-shared.ts`), extracting `prompt_tokens`, `completion_tokens`, `prompt_tokens_details.cached_tokens`, and `completion_tokens_details.reasoning_tokens`.

### Catalog model handling

- **Provider entry (`fireworks`)**: `packages/catalog/src/compat/rules/providers/fireworks.kdl` declares default model `kimi-k3`. Environment keys: `FIREWORKS_API_KEY`.
- **Control-Plane Discovery**: `fireworksModelManagerOptions` (`packages/catalog/src/provider-models/openai-compat.ts`) enumerates models via control-plane catalog `GET /v1/accounts/fireworks/models?filter=supports_serverless=true` instead of `/v1/models`, converting resource names (`accounts/fireworks/models/<id>`) to public catalog IDs using `toFireworksPublicModelId`. Internal account resource IDs are pruned during catalog generation in `scripts/generate-models.ts`. Discovered models take their price from Fireworks' own models.dev rows (`fireworks-ai`, keyed by wire id) and fall back to the bare-id reference's price only when Fireworks publishes none.
- **Fast Variant Seeding**: `buildFireworksFastSeed` (`packages/catalog/src/provider-models/openai-compat.ts`) programmatically generates `-fast` catalog seeds (e.g., `kimi-k3-fast`, `glm-5.3-fast`) paired to curated base models, overriding only the cost with Fast pricing while targeting high-speed router wire paths.
- **Kimi Family Output Token Caps**: `clampFireworksKimiMaxTokens` (`packages/catalog/src/provider-models/openai-compat.ts`) clamps output budget `maxTokens` to `FIREWORKS_KIMI_MAX_TOKENS = 32_768` for Kimi K2.5/K2.6 models (`isFireworksKimiK2ModelId`) to prevent runaway reasoning traces caused by Fireworks' reported `max_completion_tokens: 65536`. `kimi-k2.7-code` is explicitly excluded from this cap and allowed up to its full output budget (`FIREWORKS_KIMI_K27_CODE_MAX_TOKENS = 65_536`).

## GitHub Copilot (`github-copilot`)

GitHub Copilot routes multi-vendor model execution (OpenAI GPT, Anthropic Claude, xAI Grok, Google Gemini) through GitHub's unified proxy endpoints (`https://api.githubcopilot.com` or Enterprise `copilot-api.<domain>`). The provider dynamically dispatches across three wire transports: OpenAI Chat Completions, OpenAI Responses, and Anthropic Messages.

### Special casings

Provider-specific overrides in `packages/catalog/src/compat/rules/providers/github-copilot.kdl` (more-specific selectors override provider defaults):

- For class anthropic; revision >=4.0.0 <4.6.0: `thinking.efforts=["minimal","low","medium","high","xhigh"]`.
- For class gemini; family flash: `supportsDeveloperRole=false`.
- For class gemini; revision >=2.5.0 <3.7.0: `thinking.mode="effort"`.
- For class kimi: `thinking.mode="effort"`.
- For class openai; revision >=5.0.0 <5.7.0: `thinking.mode="effort"`.
- For class unknown: `thinking.mode="effort"`.
- For class xai; family grok: `thinking.mode="effort"`.
- For models gemini-2.5-pro, gemini-3.1-pro-preview, gpt-4.1: `supportsDeveloperRole=false`.
- For models gpt-5.1-codex, gpt-5.1-codex-max: `thinking.efforts=["minimal","low","medium","high"]`.
- For models gpt-5.1-codex-mini: `thinking.efforts=["medium","high"]`.
- For models grok-4.5, mai-code-1-flash-picker: `thinking.efforts=["minimal","low","medium","high","xhigh"]`.
- For models grok-4.6, grok-4.6-1m: `thinking.efforts=["minimal","low","medium","high","xhigh"]`.
- Provider defaults: `supportsStrictMode=true`, `disableStrictTools=true`, `supportsContextManagement=false`.

- **Copilot wire identity**: `packages/catalog/src/wire/github-copilot.ts` uses `User-Agent: copilot/1.0.82`, matching `Editor-Version`, `Copilot-Integration-Id: copilot-developer-cli`, `Copilot-Harness-Id: copilot-sdk`, and Copilot API version `2026-08-01`. Chat defaults to `copilot-chat`, allows a `COPILOT_INTEGRATION_ID` pin, and can retry once with the CLI integration on policy denial. Discovery keeps the CLI identity; GitHub REST requests do not receive the Copilot API-version header.
- **Responses transport**: Copilot standard Responses uses HTTP/SSE; its catalog policy does not enable WS, even with request/model `preferWebsockets: true`. HTTP identity negotiation and credential-scoped success caching remain part of the existing HTTP path, not WS upgrade negotiation.
- **Dynamic Copilot Headers & Initiator**: `buildCopilotDynamicHeaders` (`packages/ai/src/providers/github-copilot-headers.ts`) injects per-request headers `X-Initiator` (`"user"` vs `"agent"` inferred from message history via `inferCopilotInitiator` or overridden via `getCopilotInitiatorOverride`), `Openai-Intent: conversation-edits`, and `Copilot-Vision-Request: true` when `hasCopilotVisionInput` detects image payloads in user or tool result blocks.
- **Base URL & Endpoint Resolution**: `resolveGitHubCopilotBaseUrl` (`packages/ai/src/providers/github-copilot-headers.ts`) and `parseGitHubCopilotApiKey` (`packages/catalog/src/wire/github-copilot.ts`) parse custom `enterpriseUrl` and `apiEndpoint` properties embedded in API keys or credentials, defaulting to `https://api.githubcopilot.com` (`PERSONAL_GITHUB_COPILOT_BASE_URL`).
- **OpenAI & Responses Compat Flags**:
   - `supportsReasoningParams`: Disabled (`supportsReasoningParams: provider !== "github-copilot"`) in `packages/catalog/src/compat/resolve.ts` because Copilot Chat Completions endpoints reject `reasoning_effort` and reasoning fields with HTTP 400.
   - `supportsDeveloperRole`: Disabled for Chat Completions specs (`openai-compat.ts`) but enabled on OpenAI Responses specs.
   - `strictResponsesPairing`: Enabled (`spec.provider === "github-copilot"`) in `packages/catalog/src/compat/resolve.ts`, forcing strict pairing between tool calls and tool result messages on Responses endpoints.
   - `supportsImageDetailOriginal`: Disabled (`supportsImageDetailOriginal: false`), clamping image detail from `"original"` to `"auto"` to avoid proxy 400/422 rejection.
- **Anthropic Wire & Signing Compat**:
   - `supportsEagerToolInputStreaming`: Disabled (`supportsEagerToolInputStreaming: false`) in `packages/catalog/src/compat/anthropic.ts` and fine-grained tool streaming beta headers are omitted because the Copilot Anthropic proxy rejects `eager_input_streaming` (#2558).
   - Recognized as a signing host (resolved signing-endpoint policy), suppressing unsigned thinking replay for Claude models (#2851).

### Auth & usage

- **Device-Flow OAuth (`opencode` OAuth app)**:
   - Declared in `packages/catalog/src/compat/rules/auth/github-copilot.kdl` (`login "custom" hook="github-copilot"`), `loginGitHubCopilotHook` in `packages/ai/src/registry/oauth/github-copilot.ts` executes the GitHub Device Authorization Flow using client ID `Ov23li8tweQw6odWQebz` (`CLIENT_ID`) and scope `read:user`.
   - `startDeviceFlow` posts to `https://<domain>/login/device/code` with the shared GitHub OAuth headers. `pollForGitHubAccessToken` polls `https://<domain>/login/oauth/access_token`, automatically handling `authorization_pending` and `slow_down` rate-limit backoffs.
   - Post-login, `discoverGitHubCopilotApiEndpoint` queries `https://api.github.com/copilot_internal/user`, and `enableAllGitHubCopilotModels` issues model enablement requests (`POST /models/{modelId}/policy` with `{ state: "enabled" }` and `openai-intent: chat-policy`).
- **Token Exchange & Refresh**:
   - `refreshGitHubCopilotToken` (`packages/ai/src/registry/oauth/github-copilot.ts`) uses long-lived GitHub OAuth tokens directly without secondary JWT exchange cycles, setting expiry to `FAR_FUTURE_MS` (10 years).
- **Usage & Quota Accounting**:
   - `fetchInternalUsage` in `packages/ai/src/usage/github-copilot.ts` queries `GET /copilot_internal/user` on `resolveGitHubApiBaseUrl` with the shared GitHub OAuth headers.
   - `normalizeQuotaSnapshots` and `buildLimitFromQuota` convert `quota_snapshots` (`chat`, `completions`, `premium_interactions`) and `quota_reset_date` into monthly `UsageLimit` structures (`copilot:premium`, `copilot:chat`, `copilot:completions`). `fetchBillingUsage` provides supplementary user billing details (`/settings/billing/premium_request/usage`).
   - `getCopilotPremiumRequests` (`packages/ai/src/providers/github-copilot-headers.ts`) calculates model premium request cost: `0` for agent turns (`initiator === "agent"`), or `getCopilotPremiumMultiplier(premiumMultiplier, planTier)` for user turns.

### Catalog model handling

- **Provider entry (`github-copilot`)**: `packages/catalog/src/compat/rules/providers/github-copilot.kdl` declares default model `gpt-5.5`. Environment keys: `COPILOT_GITHUB_TOKEN`.
- **Dynamic Model Discovery**: `fetchDynamicModels` in `packages/catalog/src/provider-models/openai-compat.ts` fetches `/models` using `COPILOT_API_HEADERS`. Parses window/token limits from `entry.capabilities.limits` (`maxContextWindowTokens`, `maxPromptTokens`, `maxOutputTokens`), infers wire API (`inferCopilotApi`), and configures vision support (`extractCopilotSupportsVision`).
- **Long-Context Variant Synthesis**: Models advertising long-context pricing in `billing.token_prices.long_context` trigger `createCopilotLongContextVariant` to synthesize opt-in `-1m` catalog models (e.g., `claude-opus-4.7-1m` with `requestModelId: "claude-opus-4.7"`). The base model receives a `contextPromotionTarget` pointing to its long-context sibling.
- **Premium Request Multipliers**: Model-specific request multipliers are mapped in `COPILOT_PREMIUM_MULTIPLIERS` (`packages/catalog/scripts/generate-models.ts`), assigning values such as `gpt-4o: 0`, `grok-code-fast-1: 0.25`, `claude-haiku-4.5: 0.33`, `gpt-5.4-mini: 0.33`, and `claude-opus-4.6: 3`.

## GitLab Duo Non-Agentic (`gitlab-duo`)

`GitLab Duo Non-Agentic` (`gitlab-duo`) proxies Duo Chat LLM completion requests to GitLab AI Gateway proxy endpoints. Depending on the target model mapping, it dynamically delegates execution to the [Anthropic Messages](#anthropic-messages), [OpenAI Chat Completions](#openai-chat-completions), or [OpenAI Responses](#openai-responses) wire transports. It rides the shared [GitLab Duo](#gitlab-duo) transport section.

### Special casings

- **Model ID Mapping & Routing:** `MODEL_MAPPINGS` in `packages/ai/src/providers/gitlab-duo.ts` maps Duo model identifiers (`duo-chat-opus-4-6`, `duo-chat-sonnet-4-6`, `duo-chat-opus-4-5`, `duo-chat-sonnet-4-5`, `duo-chat-haiku-4-5`, `duo-chat-gpt-5-1`, `duo-chat-gpt-5-2`, `duo-chat-gpt-5-mini`, `duo-chat-gpt-5-codex`, `duo-chat-gpt-5-2-codex`) to backend providers (`anthropic` or `openai`), underlying model IDs, API schemas (`anthropic-messages`, `openai-completions`, `openai-responses`), and proxy target URLs (`ANTHROPIC_PROXY_URL` = `https://cloud.gitlab.com/ai/v1/proxy/anthropic/` or `OPENAI_PROXY_URL` = `https://cloud.gitlab.com/ai/v1/proxy/openai/v1`).
- **Canonical model aliases**: The GitLab Duo transport maps catalog Duo IDs to underlying model IDs and wire APIs before dispatch; the mappings are authored in its catalog provider policy and consumed by the transport.
- **Direct Access Token Exchange & Caching:** `getDirectAccessToken` in `packages/ai/src/providers/gitlab-duo.ts` exchanges a user's GitLab access token for a short-lived direct access token via `POST https://gitlab.com/api/v4/ai/third_party_agents/direct_access` with `{ feature_flags: { DuoAgentPlatformNext: true } }`. The resulting token and headers are cached in `directAccessCache` for 25 minutes (`DIRECT_ACCESS_TTL_MS`).
- **Delegated Stream Dispatch:** `streamGitLabDuo` in `packages/ai/src/providers/gitlab-duo.ts` validates the user token (`MissingApiKeyError`), fetches direct access headers, translates Anthropic tool choice via `mapAnthropicToolChoice` (`packages/ai/src/stream.ts`), and dispatches to `streamAnthropic`, `streamOpenAICompletions`, or `streamOpenAIResponses` (`packages/ai/src/providers/register-builtins.ts`) using synthesized model specs (`buildModel`).

### Auth & usage

- **PAT & OAuth Support:** Declared in `packages/catalog/src/compat/rules/auth/gitlab-duo.kdl` (`login "oauth-code"`, engine `packages/ai/src/registry/engine/oauth-code.ts`) with cache-clearing hook in `packages/ai/src/registry/oauth/gitlab-duo.ts`, supporting Personal Access Tokens via `GITLAB_TOKEN` or PKCE browser OAuth.
- **OAuth Authorization & Client ID:** Declared in `packages/catalog/src/compat/rules/auth/gitlab-duo.kdl`, executing PKCE OAuth against `https://gitlab.com/oauth/authorize` (`scope: "api"`, `callbackPort: 8080`, `pasteCodeFlow: true`). Uses `client-id` (`"da4edff2e6ebd2bc3208611e2768bc1c1dd7be791dc5ff26ca34ca9ee44f7d4b"`), overrideable via `GITLAB_CLIENT_ID` (`env="GITLAB_CLIENT_ID"`) and `GITLAB_REDIRECT_URI` (`redirect-uri-env="GITLAB_REDIRECT_URI"`).
- **Token Refresh & Cache Invalidation:** Token refresh in `packages/catalog/src/compat/rules/auth/gitlab-duo.kdl` exchanges refresh tokens at `https://gitlab.com/oauth/token`. Both exchange and refresh clear cached direct access tokens via `gitLabDuoClearCacheHook` (`packages/ai/src/registry/oauth/gitlab-duo.ts`, calling `clearGitLabDuoDirectAccessCache` in `packages/ai/src/providers/gitlab-duo.ts`).
- **Usage Surface:** Nothing beyond the [GitLab Duo](#gitlab-duo) pipeline.

### Catalog model handling

- **Provider entry (`gitlab-duo`)**: `packages/catalog/src/compat/rules/providers/gitlab-duo.kdl` declares default model `duo-chat-opus-4-6`. Environment keys: `GITLAB_TOKEN`.

## GitLab Duo Agent (`gitlab-duo-agent`)

The `gitlab-duo-agent` provider connects OMP to the GitLab Duo Workflow Service (DWS) for agentic execution over a WebSocket action-bridge protocol. It rides the `GitLab Duo` transport section.

### Special casings

- **Stream Direct Bypass & Thinking Healing**: In `packages/ai/src/stream.ts`, `gitlab-duo-agent` bypasses `withProviderInFlightLimit` and standard `iterateWithIdleTimeout` wrappers. `streamGitLabDuoWorkflow` (`packages/ai/src/providers/gitlab-duo-workflow.ts`) is invoked directly wrapped in `healLeakedThinking`.
- **Runtime Namespace Resolution & Auto-Enablement**: Stream initialization invokes `resolveGitLabDuoWorkflowNamespaceSelection` (`packages/ai/src/providers/gitlab-duo-workflow.ts`) to resolve the root namespace from options, `GITLAB_DUO_NAMESPACE_ID`/`GITLAB_DUO_PROJECT_ID` env vars, or workspace git remotes. `ensureGitLabDuoWorkflowSettings` posts to `/api/v4/ai/duo_workflows/settings` (30s timeout via `GITLAB_DUO_WORKFLOW_REST_TIMEOUT_MS`) to auto-enable required namespace settings (`duo_workflow`, `duo_workflow_service`, `duo_agent_platform`).
- **ChatML Goal & Inline Spec Generation**: Renders conversation history into a ChatML goal string (`buildGitLabDuoWorkflowGoal`, `renderGitLabDuoWorkflowChatMl`), subject to 1MB soft (`GITLAB_DUO_WORKFLOW_GOAL_SOFT_OVERFLOW_BYTES`) and 2MB hard (`GITLAB_DUO_WORKFLOW_GOAL_HARD_OVERFLOW_BYTES`) limits. Emits an ambient inline workflow definition (`buildGitLabDuoWorkflowInlineFlowConfig`) targeting `omp_agent`.
- **WebSocket Action Bridge**: Tool definitions are converted into MCP format (`buildGitLabDuoWorkflowMcpTools`) in `startRequest.mcpTools`. Incoming `runMCPTool`/`run_mcp_tool` actions over the WebSocket are extracted (`extractGitLabDuoWorkflowAction`), executed locally, and returned via `buildGitLabDuoWorkflowActionResponse`.

### Auth & usage

- **Registry & Credential Resolution**: Declared in `packages/catalog/src/compat/rules/auth/gitlab-duo-agent.kdl`, requiring `GITLAB_TOKEN` (PAT or OAuth token via `env "GITLAB_TOKEN"`).
- **OAuth PKCE & Official Client ID**: Browser authentication declared in `packages/catalog/src/compat/rules/auth/gitlab-duo-agent.kdl` (`login "oauth-code"`, engine `packages/ai/src/registry/engine/oauth-code.ts`) uses S256 PKCE with `manual-only=#true` on `vscode://gitlab.gitlab-workflow/authentication`. It uses official GitLab VS Code client ID (`36f2a70cddeb5a0889d4fd8295c241b7e9848e89cf9e599d0eed2d8e5350fbf5`), supporting manual callback URL pasting if VS Code intercepts the redirect. Token refresh is declared under `refresh` in the KDL rule (`packages/ai/src/registry/engine/refresh.ts`).
- **Direct Access Tokens**: Requests ephemeral credentials via `POST /api/v4/ai/duo_workflows/direct_access` (`requestGitLabDuoWorkflowDirectAccess` in `packages/ai/src/providers/gitlab-duo-workflow.ts`). No dedicated usage module exists under `packages/ai/src/usage/`.
- **Context Telemetry Usage**: `extractGitLabDuoWorkflowContextUsage` extracts checkpoint telemetry (`agent_context_usage`), prioritizing `"Chat Agent"` and `"context_builder"` entries, and updates token estimates via `applyGitLabDuoWorkflowContextUsage`.

### Catalog model handling

- **Provider entry (`gitlab-duo-agent`)**: `packages/catalog/src/compat/rules/providers/gitlab-duo-agent.kdl` declares default model `claude_sonnet_4_6_vertex`. Environment keys: `GITLAB_TOKEN`.
- **Discovery replacement**: Successful authoritative discovery replaces fallback provider rows rather than retaining retired seed models.
- **Authored seeds**: `claude_sonnet_4_6_vertex`; bundle policy `fallback`. Limits, capabilities, and prices are authored alongside these rows.
- **Fingerprinted Scope Cache**: `gitLabDuoWorkflowModelManagerOptions` in `packages/catalog/src/provider-models/special.ts` configures dynamic model management. `gitLabDuoWorkflowModelCacheProviderId` partitions dynamic catalog caches using `Bun.hash` on `apiKey` and a scope string of `baseUrl`, `namespaceId`, `projectId`, and workspace `cwd`.
- **GraphQL Discovery**: `fetchGitLabDuoWorkflowModels` (`packages/catalog/src/discovery/gitlab-duo-workflow.ts`) calls `discoverGitLabDuoWorkflowNamespace` to locate the root namespace (via explicit config, env, or git remote matching `discoverGitLabRemoteProjectPath`) and executes GraphQL query `aiChatAvailableModels(rootNamespaceId:)` to query `defaultModel`, `selectableModels`, and `pinnedModel`.
- **Model Specs & Context Windows**: `buildGitLabDuoWorkflowModelSpec` constructs model specs with `reasoning: false` (disabling thinking UI controls because Duo Agent Platform manages Anthropic reasoning parameters server-side). `resolveGitLabDuoWorkflowContextWindow` maps model refs to context window sizes (Claude Opus/Sonnet: 1,000,000; Haiku: 200,000; Gemini: 1,000,000; GPT-5: 400,000; default: 200,000).
- **Fallback Model Seeding**: `scripts/generate-models.ts` seeds `buildGitLabDuoWorkflowFallbackModel()` (`claude_sonnet_4_6_vertex`) so unauthenticated/fresh installations contain a default model entry.

## GMI Cloud (`gmi-cloud`)

GMI Cloud is an AI GPU infrastructure and cloud model inference provider hosting open-weight and proprietary model endpoints. It operates over the OpenAI Chat Completions transport using the standard `/v1` wire protocol hosted at `https://api.gmi-serving.com/v1`.

### Special casings

- Nothing beyond the OpenAI Chat Completions pipeline.

### Auth & usage

- **API Key Login & Validation**: Declared in `packages/catalog/src/compat/rules/auth/gmi-cloud.kdl` as a `login "api-key"` rule (`packages/ai/src/registry/engine/api-key.ts`), pointing users to `https://console.gmicloud.ai`. Key validation uses `kind: "models-endpoint"` hitting `https://api.gmi-serving.com/v1/models`.
- **Environment Variables**: Primary credential resolution inspects `GMI_API_KEY` (`envVars` in `packages/catalog/src/compat/rules/providers/gmi-cloud.kdl`).
- **Provider Registry**: Compiled into `packages/ai/src/registry/registry.ts` from `packages/catalog/src/compat/rules/auth/gmi-cloud.kdl` via `packages/ai/src/registry/build.ts`.

### Catalog model handling

- **Provider entry (`gmi-cloud`)**: `packages/catalog/src/compat/rules/providers/gmi-cloud.kdl` declares default model `deepseek-ai/DeepSeek-V4-Flash`. Environment keys: `GMI_API_KEY`.
- **Discovery replacement**: Successful authoritative discovery replaces fallback provider rows rather than retaining retired seed models.
- **Authored seeds**: `deepseek-ai/DeepSeek-V4-Flash`; bundle policy `fallback`. Limits, capabilities, and prices are authored alongside these rows.
- **Dynamic Model Discovery**: Configured with `catalogDiscovery: { label: "GMI Cloud" }` (`packages/catalog/src/compat/rules/providers/gmi-cloud.kdl`) to dynamically query `/v1/models` via `fetchOpenAICompatibleModels` (`packages/catalog/src/discovery/openai-compatible.ts`). When API credentials are available, live discovery results marked as authoritative overwrite cached or static entries.

## Groq (`groq`)

Groq provides high-speed LLM inference powered by custom LPU hardware for open-weights models using the OpenAI Chat Completions transport (`https://api.groq.com/openai/v1`).

### Special casings

Provider-specific overrides in `packages/catalog/src/compat/rules/providers/groq.kdl` (more-specific selectors override provider defaults):

- For class unknown: `thinking.efforts=["minimal","low","medium","high","xhigh"]`.
- Provider defaults: `thinking.mode="effort"`.

- **Context Overflow**: Detected when error messages match `/reduce the length of the messages/i` in `OVERFLOW_PATTERNS` (`packages/ai/src/error/flags.ts`).

### Auth & usage

- **Auth**: Authenticates via `GROQ_API_KEY` environment variable (`packages/catalog/src/compat/rules/providers/groq.kdl`).
- **Provider Registry**: Declared in `packages/catalog/src/compat/rules/auth/groq.kdl` and compiled into `packages/ai/src/registry/registry.ts`.
- **Priority**: Listed 19th in provider priority ordering (`packages/catalog/src/identity/priority.ts`).

### Catalog model handling

- **Provider entry (`groq`)**: `packages/catalog/src/compat/rules/providers/groq.kdl` declares default model `openai/gpt-oss-120b`. Environment keys: `GROQ_API_KEY`.
- **Host Matching**: Matched by URL marker `api.groq.com` or provider `groq` in host definitions (`packages/catalog/src/hosts.ts`).
- **Manager Options**: Configured via `groqModelManagerOptions` targeting `https://api.groq.com/openai/v1` (`packages/catalog/src/provider-models/openai-compat.ts`).

## Hugging Face Inference (`huggingface`)

Hugging Face Inference provides access to open-source model serverless endpoints hosted on the Hugging Face Hub using the OpenAI Chat Completions transport (`openai-completions`) pointing to `https://router.huggingface.co/v1`. The provider enables serverless LLM generation across models including DeepSeek-R1.

### Special casings

Provider-specific overrides in `packages/catalog/src/compat/rules/providers/huggingface.kdl` (more-specific selectors override provider defaults):

- For class unknown: `thinking.efforts=["minimal","low","medium","high","xhigh"]`.
- For models Qwen/Qwen3-235B-A22B-Thinking-2507: `thinking.requiresEffort=true`.
- For models deepseek-ai/deepseek-v3.*: `requiresReasoningContentForAllAssistantTurns=true`.
- For models zai-org/glm-4*, zai-org/GLM-5, zai-org/GLM-5.1: `thinking.efforts=["minimal","low","medium","high","xhigh"]`.
- For models zai-org/GLM-5.2: `thinking.efforts=["minimal","low","medium","high","max"]`.
- Provider defaults: `thinking.mode="effort"`.

- **Standard Transport Pipeline**: Nothing beyond the OpenAI Chat Completions pipeline (`packages/ai/src/providers/openai-completions.ts`).

### Auth & usage

- **Interactive CLI Login**: Declared in `packages/catalog/src/compat/rules/auth/huggingface.kdl` as a `login "api-key"` rule (`packages/ai/src/registry/engine/api-key.ts`) to prompt for fine-grained user access tokens (placeholder `hf_...`).
- **Fine-Grained Token Permission**: Auth setup directs users to `https://huggingface.co/settings/tokens/new?ownUserPermissions=inference.serverless.write&tokenType=fineGrained` (`AUTH_URL` in `packages/catalog/src/compat/rules/auth/huggingface.kdl`), which automatically selects fine-grained tokens with the required "Make calls to Inference Providers" permission (`inference.serverless.write`).
- **Credential Validation**: Declared in `packages/catalog/src/compat/rules/auth/huggingface.kdl`, validating API keys using lightweight chat completion requests (`validate "chat-completions"`) to base URL `https://router.huggingface.co/v1` against validation model `openai/gpt-oss-120b`.

### Catalog model handling

- **Provider entry (`huggingface`)**: `packages/catalog/src/compat/rules/providers/huggingface.kdl` declares default model `deepseek-ai/DeepSeek-R1`. Environment keys: `HUGGINGFACE_HUB_TOKEN`, `HF_TOKEN`.
- **Model Manager Options**: `huggingfaceModelManagerOptions` in `packages/catalog/src/provider-models/openai-compat.ts` constructs manager options via `createSimpleOpenAICompletionsOptions`, binding default base URL `https://router.huggingface.co/v1` and mapping static models with bundled reference specs (`mapWithBundledReference`).
- **Catalog Descriptor**: `openAiCompletionsDescriptor` in `packages/catalog/src/provider-models/openai-compat.ts` registers `huggingface` in `PROVIDER_DESCRIPTORS` targeting `https://router.huggingface.co/v1`.
- **Catalog Discovery**: Participating in catalog generation via `catalogDiscovery`, `generate-models.ts` (`packages/catalog/scripts/generate-models.ts`) resolves API tokens via `resolveProviderApiKey` and calls `fetchOpenAICompatibleModels` (`packages/catalog/src/discovery/openai-compatible.ts`) against `https://router.huggingface.co/v1/models` to discover available Hub inference endpoints.

## Kilo Gateway (`kilo`)

Kilo Gateway (`kilo`) is an AI model aggregator and proxy service (`https://api.kilo.ai/api/gateway`) using the OpenAI Chat Completions transport (`api: "openai-completions"`). It supports authentication via `KILO_API_KEY` or device-code OAuth flow (`/login kilo`), and allows unauthenticated dynamic model discovery from its OpenAI-compatible `/models` catalog endpoint.

### Special casings

Provider-specific overrides in `packages/catalog/src/compat/rules/providers/kilo.kdl` (more-specific selectors override provider defaults):

- For models moonshotai/kimi-k2.6: `streamIdleTimeoutMs=300000`.
- For class glm; family turbo: `thinking.efforts=["minimal","low","medium","high","xhigh"]`.
- For class unknown: `thinking.efforts=["minimal","low","medium","high","xhigh"]`.
- For models *thinking-2507, arcee-ai/trinity-large-thinking, nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free: `thinking.requiresEffort=true`.
- For models deepseek/deepseek-chat-v3.1: `requiresReasoningContentForAllAssistantTurns=true`, `thinking.efforts=["high","max"]`.
- For models deepseek/deepseek-r1, deepseek/deepseek-r1-0528, deepseek/deepseek-v3.1-terminus, deepseek/deepseek-v3.2, deepseek/deepseek-v3.2-exp, deepseek/deepseek-v4-flash, deepseek/deepseek-v4-flash-0731, deepseek/deepseek-v4-flash:discounted, ~deepseek/deepseek-v4-flash-latest: `requiresReasoningContentForAllAssistantTurns=true`.
- For models openai/gpt-5.1-codex, openai/gpt-5.1-codex-max: `thinking.efforts=["minimal","low","medium","high"]`.
- For models openai/gpt-5.1-codex-mini: `thinking.efforts=["medium","high"]`.
- For models z-ai/glm-4.5*, z-ai/glm-4.7*, ~google*, ~openai*, z-ai/glm-4.6, z-ai/glm-4.6v, z-ai/glm-5, z-ai/glm-5.1, ~moonshotai/kimi-latest: `thinking.efforts=["minimal","low","medium","high","xhigh"]`.
- For models z-ai/glm-5.2: `thinking.efforts=["minimal","low","medium","high","max"]`.
- Provider defaults: `thinking.mode="effort"`.

- **Device-Code OAuth Authentication**: Declared in `packages/catalog/src/compat/rules/auth/kilo.kdl` (`login "custom" hook="kilo"`) and implemented in `packages/ai/src/registry/oauth/kilo.ts` (`loginKilo`), initiating device authorization via `POST https://api.kilo.ai/api/device-auth/codes`, returning a user `code`, `verificationUrl`, and `expiresIn` seconds. It displays instructions via `callbacks.onAuth` and polls `GET https://api.kilo.ai/api/device-auth/codes/<userCode>` every 5,000ms until expiration. Handles HTTP 202 (pending), 403/410 (denied/expired), and rate limiting (HTTP 429), returning access tokens with 1-year expiration upon approval (`pollData.status === "approved"`). Supports cancellation via `callbacks.signal`.
- **Host URL Matching**: Host mapping in `packages/catalog/src/hosts.ts` associates URL marker `api.kilo.ai` with provider `"kilo"`.
- **Provider Priority**: Included in `packages/catalog/src/identity/priority.ts` provider priority sequence (`"opencode-go"`, `"kilo"`, `"vercel-ai-gateway"`).

### Auth & usage

- **API Key & OAuth Tokens**: Authenticates via static environment variable `KILO_API_KEY` or OAuth access tokens issued through the device-code flow (`/login kilo`).
- **Bearer Token Headers**: Requests pass credentials as standard Bearer tokens (`Authorization: Bearer <key>`) against base URL `https://api.kilo.ai/api/gateway`.

### Catalog model handling

- **Provider entry (`kilo`)**: `packages/catalog/src/compat/rules/providers/kilo.kdl` declares default model `anthropic/claude-opus-5`. Environment keys: `KILO_API_KEY`.
- **Model Manager & Wire Descriptor**: `kiloModelManagerOptions` in `packages/catalog/src/provider-models/openai-compat.ts` maps `providerId: "kilo"` to base URL `https://api.kilo.ai/api/gateway` and delegates dynamic model discovery to `fetchOpenAICompatibleModels`. Associated with `openAiCompletionsDescriptor("kilo", "kilo", "https://api.kilo.ai/api/gateway")`.
