# Provider catalog quirks: Kimi through Together

Back to [Provider quirks](./provider-quirks.md).

## Kimi Code (`kimi-code`, `kimi-code-global`)

Kimi Code provides subscription-backed access to Kimi models (`kimi-for-coding`, `k3`) via Moonshot AI's `/coding/v1` API endpoints. Moonshot runs two independent regional deployments with region-scoped accounts and tokens, so each is its own provider: `kimi-code` is mainland China (`auth.kimi.com`, `api.kimi.com`) and `kimi-code-global` is global (`auth.kimi.ai`, `api.kimi.ai`). Region endpoints are declared as compiled provider-catalog `base-url` facts in `packages/catalog/src/compat/rules/providers/kimi-code.kdl` and `kimi-code-global.kdl` and consumed via `providerBaseUrl(...)` (`packages/catalog/src/compat/providers.ts`); both providers share every transport, compat, and usage path below. It rides the [Kimi Code](#kimi-code) transport pipeline, delegating request execution to `streamKimi` (`packages/ai/src/providers/kimi.ts`) and `streamOpenAIAnthropicShim` (`packages/ai/src/providers/openai-anthropic-shim.ts`).

### Special casings

Provider-specific overrides in `packages/catalog/src/compat/rules/providers/kimi-code.kdl` and `kimi-code-global.kdl` (identical; more-specific selectors override provider defaults):

- For class kimi; family k3: `thinkingFormat="openai"`.
- For class kimi: `thinkingFormat="zai"`.
- For class unknown: `reasoningContentField="reasoning_content"`, `supportsDeveloperRole=false`, `thinkingFormat="kimi"`, `thinking.efforts=["minimal","low","medium","high"]`.
- For models kimi-for*: `reasoningContentField="reasoning_content"`, `supportsDeveloperRole=false`, `thinkingFormat="zai"`, `thinking.efforts=["minimal","low","medium","high"]`.
- Provider defaults: `kimiApiFormat="anthropic"`, `supportsPromptCacheKey=true`, `thinking.mode="effort"`, `streamMarkupHealingPattern="kimi"`, `kimiCodeEndpoint=true` (catalog axis `kimi-code-endpoint`).

- **Prompt Cache Key Sharing**: `isKimiCodeEndpoint` (`packages/catalog/src/compat/kimi-code.ts`, backed by the provider-root `kimi-code-endpoint #true` rule in both Kimi Code KDL files) gates prompt caching; Anthropic-compatible (`packages/ai/src/providers/anthropic.ts`) and OpenAI-compatible (`packages/ai/src/providers/openai-completions.ts`) requests both attach `prompt_cache_key` derived via `getOpenAIPromptCacheKey` to share affinity identity across transport switches.
- **Common Header Prepending**: `prependHeaders` in `packages/ai/src/providers/openai-completions.ts` injects `getKimiCommonHeaders()` (`packages/ai/src/registry/oauth/kimi.ts`) into all requests whose model resolves the `kimi-code-endpoint` capability.
- **Reasoning Guard**: `stream.ts` checks `isKimiCodeEndpoint` before execution, disabling unsupported reasoning configurations on K3 (`packages/ai/src/providers/openai-completions.ts`).

### Auth & usage

- **Device OAuth Flow**: Declared in `packages/catalog/src/compat/rules/auth/kimi-code.kdl` and `kimi-code-global.kdl` as `login "device-code"` rules (`packages/ai/src/registry/engine/device-code.ts`) with headers hook in `packages/ai/src/registry/oauth/kimi.ts`. Uses OAuth 2.0 Device Code Authorization (shared `client-id` `17e5f671-d194-4dfb-9706-5516cb48c098`) against `https://auth.kimi.com` for `kimi-code` (overrideable via `KIMI_CODE_OAUTH_HOST` or `KIMI_OAUTH_HOST`) and `https://auth.kimi.ai` for `kimi-code-global` (overrideable via `KIMI_GLOBAL_OAUTH_HOST` or `KIMI_GLOBAL_AUTH_HOST`, then the shared `KIMI_CODE_OAUTH_HOST` / `KIMI_OAUTH_HOST`).
- **API-Key Authentication**: `kimi-code` declares provider-level `env "KIMI_API_KEY"` and `kimi-code-global` declares provider-level `env "KIMI_CODE_GLOBAL_API_KEY"`, so a region-scoped Kimi Code Console key authenticates its regional deployment at runtime (no `/login` needed) without weakening OAuth; each key serves exactly one region. Neither provider consumes `MOONSHOT_API_KEY`.
- **Fingerprinting & Device Persistence**: `getKimiCommonHeaders()` injects tracking headers (`User-Agent: KimiCLI/<ver>`, `X-Msh-Platform`, `X-Msh-Version`, `X-Msh-Device-Name`, `X-Msh-Device-Model`, `X-Msh-Os-Version`, `X-Msh-Device-Id`). `getDeviceId` persists a random hex UUID to `path.join(getAgentDir(), "kimi-device-id")` (mode `0600`), falling back to an in-memory ephemeral UUID if file writing fails.
- **Usage & Quota Tracker**: `kimiUsageProvider` / `kimiGlobalUsageProvider` (`packages/ai/src/usage/kimi.ts`) fetch `GET /coding/v1/usages` on the provider's regional host (`https://api.kimi.com/coding/v1/usages`, configurable via `KIMI_CODE_BASE_URL`; `https://api.kimi.ai/coding/v1/usages` for `kimi-code-global`). OAuth access tokens and API-key credentials are both accepted as bearer tokens; expired OAuth tokens short-circuit (`credential.expiresAt <= nowMs`) rather than probing. Parses `usage` and `limits` into `UsageLimit` entries, carrying row-level reset timestamps (`reset_at`, `resetTime`, `ttl`) to the window object when window reset time is absent. No Moonshot key is ever used as a fallback.

### Catalog model handling

- **Provider entries (`kimi-code`, `kimi-code-global`)**: `packages/catalog/src/compat/rules/providers/kimi-code.kdl` and `kimi-code-global.kdl` declare default model `kimi-for-coding` and environment keys `KIMI_API_KEY` (`kimi-code`) / `KIMI_CODE_GLOBAL_API_KEY` (`kimi-code-global`); discovery builds via `kimiCodeModelManagerOptions(config, provider)`. When the global provider is not discovered live during generation, the generator mirrors `kimi-code` rows onto `kimi-code-global` (`projectKimiCodeGlobalModels`).
- **Dynamic Model Discovery**: `kimiCodeModelManagerOptions` (`packages/catalog/src/provider-models/openai-compat.ts`) queries `/coding/v1/models` using `fetchOpenAICompatibleModels` with `KimiCLI/1.0` headers. Maps models via `kimiSupportsReasoning`, `mapKimiThinking`, and `mapKimiApiFormat` (setting `compat.kimiApiFormat` to `"anthropic"` or `"openai"`).

## LiteLLM (`litellm`)

LiteLLM is an open-source AI proxy and gateway that unifies access to multiple LLM providers behind an OpenAI-compatible API host. In `pi`, it operates using the OpenAI Chat Completions (`openai-completions`) transport pipeline.

### Special casings

- **Anthropic & Bedrock tool compatibility (`packages/ai/src/providers/openai-completions.ts`)**:
   - When `context.tools` is `undefined` but conversation history contains tool calls, `params.tools` is set to `[]` for Anthropic-via-LiteLLM compatibility.
   - When `context.tools` is explicitly empty (`[]`, e.g., `/btw` or background turns), `params.tools` and `tool_choice: "none"` are omitted so LiteLLM → Bedrock routes do not generate invalid, empty `toolConfig` blocks.
- **Telemetry & gateway header detection (`packages/agent/src/telemetry.ts`, `packages/ai/src/auth-gateway/http.ts`)**: `detectGatewayFromHeaders` inspects `x-litellm-call-id` (falling back to `x-litellm-model-id` or `x-litellm-model-group`) to populate `omp.gen_ai.gateway.*` span attributes. Auth gateway HTTP endpoints expose `x-litellm-model-id`, `x-litellm-model-api-base`, `x-litellm-response-cost`, and `x-litellm-response-duration-ms`.

### Auth & usage

- **Credentials & env (`packages/catalog/src/compat/rules/providers/litellm.kdl`, `packages/catalog/src/compat/rules/auth/litellm.kdl`)**: Authenticates via `LITELLM_API_KEY`.
- **Login onboarding (`packages/catalog/src/compat/rules/auth/litellm.kdl`)**: Declared as a `login "api-key"` rule (`packages/ai/src/registry/engine/api-key.ts`), directing users to setup docs (`https://docs.litellm.ai/docs/proxy/deploy`), prompting for master/virtual keys (`sk-...`), and noting `LITELLM_BASE_URL` for custom proxy endpoints. CLI `login` delegates to `SqliteAuthCredentialStore.login()`.
- **Default base URL (`packages/catalog/src/provider-models/cache-provider-id.ts`)**: Resolves to `Bun.env.LITELLM_BASE_URL` or `http://localhost:4000/v1`.
- **Usage reporting (`packages/ai/src/usage/litellm.ts`)**: reads `GET /key/info` (`sk-` keys only) and `GET /v2/user/info` from the management base (base URL minus a trailing `/v1`) and reports each as a USD budget (spend, `max_budget`, `budget_duration` window, reset), probing with the one key inference would send (`usesRequestKey`). `ModelRegistry` registers it through `usage.replaceConfiguredProviders` for `litellm` and every `discovery.type: litellm` provider not in `disabledProviders`. A 401 drops that scope; a 401 on every scope tried discards the cached report.

### Catalog model handling

- **Provider entry (`litellm`)**: `packages/catalog/src/compat/rules/providers/litellm.kdl` declares default model `claude-opus-5-5`. Environment keys: `LITELLM_API_KEY`.
- **Rich management endpoint discovery (`packages/catalog/src/provider-models/openai-compat.ts`)**: `fetchLiteLLMRichModels` probes `/model_group/info`, `/v2/model/info`, `/model/info`, and `/v1/model/info`. It filters sentinel placeholder IDs (`all-team-models`, `all-proxy-models`, `no-default-models`) and known task-specific modes (`audio_speech`, `audio_transcription`, `batch`, `embedding`, `guardrail`, `image_edit`, `image_generation`, `moderation`, `ocr`, `rerank`, `search`, `vector_store`, `video_generation`), while retaining null, missing, malformed, and unknown modes. It parses context limits (`max_input_tokens`), output limits (`max_output_tokens`), `supports_vision`, `supports_reasoning`, `supported_openai_params` (mapping `reasoning_effort`), and per-token pricing (`input_cost_per_token`, `output_cost_per_token`, cache read/write costs mapped to $/million tokens).
- **Fallback discovery & display names (`packages/catalog/src/provider-models/openai-compat.ts`)**: If rich endpoints fail, discovery falls back to `/v1/models` (`fetchOpenAICompatibleModels`), applies the same mode filtering, and resolves specs against `models.dev` references. Strips reseller multiplier suffixes (e.g., `(1.5x usage)`) from display names.
- **Compatibility overrides (`packages/catalog/src/provider-models/openai-compat.ts`)**: Hardcodes `compat.supportsStore: false` and `compat.supportsDeveloperRole: false` for all resolved models.

## LM Studio (`lm-studio`)

LM Studio is a local OpenAI-compatible model server running on user hardware (defaulting to `http://127.0.0.1:1234/v1`). It uses the [OpenAI Chat Completions](#openai-chat-completions) transport (`api: "openai-completions"`) to stream chat completions and tool calls.

### Special casings

Provider-specific overrides in `packages/catalog/src/compat/rules/providers/lm-studio.kdl` (more-specific selectors override provider defaults):

- Provider defaults: `supportsNamedToolChoice=false`.

- **Grammar Schema Normalization**: Configures `toolSchemaFlavor: "grammar"` in catalog compat (`packages/catalog/src/compat/resolve.ts`). Tool JSON schemas are sanitized via `sanitizeSchemaForGrammar` (`packages/ai/src/utils/schema/normalize.ts`), widening bare boolean `true` or `{}` subschemas in property positions into primitive unions to avoid GBNF grammar parser failures (`Unrecognized schema: true`, issue #5914).

### Stream behavior

- **Watchdog Timeout Floors**: Configures `streamFirstEventTimeoutMs: 0` (`packages/catalog/src/compat/resolve.ts`) to disable the pre-response first-event watchdog during long local model cold-loads or prompt prefills, and sets `streamIdleTimeoutMs: 300_000` (300s inter-event floor; see [Provider compat reference](./provider-compat-reference.md)) to prevent stream cancellation during slow token generation.

### Auth & usage

- **Keyless Local Auth**: Defined as a keyless provider in `packages/catalog/src/compat/rules/auth/lm-studio.kdl` (`empty-fallback "lm-studio-local"`, `allowUnauthenticated: true` in `packages/catalog/src/compat/rules/providers/lm-studio.kdl`). Uses placeholder `"lm-studio-local"` when `LM_STUDIO_API_KEY` is not provided.
- **Endpoint & Credentials**: Base URL defaults to `http://127.0.0.1:1234/v1` or `LM_STUDIO_BASE_URL`. Interactive CLI login is declared in `packages/catalog/src/compat/rules/auth/lm-studio.kdl` as a `login "api-key"` rule (`packages/ai/src/registry/engine/api-key.ts`).
- **Usage Accounting**: Employs standard OpenAI Chat Completions usage accounting (`calculateOpenAIUsageAccounting` in `packages/ai/src/providers/openai-shared.ts`).

### Catalog model handling

- **Provider entry (`lm-studio`)**: `packages/catalog/src/compat/rules/providers/lm-studio.kdl` declares default model `llama-3-8b`. Environment keys: `LM_STUDIO_API_KEY`. Model management permits unauthenticated access.
- **Native Metadata Probe**: Probes LM Studio's native endpoint `/api/v0/models` via `fetchLmStudioNativeModelMetadata` (with `LM_STUDIO_NATIVE_METADATA_TIMEOUT_MS = 250`). Sets `input: ["text", "image"]` when `type === "vlm"` or capabilities include `vision`/`image` (setting `imageInputDecoder: "stb"` during discovery).
- **Loaded Context Length**: `getLmStudioNativeContextWindow` prefers `loaded_context_length` for active models over architectural ceilings (`max_context_length`, `context_length`, `max_model_len`), ensuring context window limits accurately reflect current VRAM/RAM allocations.

## Meta Model API (`meta`)

Meta Model API is Meta's commercial API platform hosting first-party models such as `muse-spark-1.1`. It interacts with the model service via the OpenAI Responses transport targeting `https://api.meta.ai/v1`.

### Special casings

- **Output Token Clamp Bypass**: `resolveOpenAIResponsesOutputClamp` (`packages/ai/src/providers/openai-shared.ts`) checks `model.provider === "meta"` to allow Meta requests to output up to `model.maxTokens` (131,072 tokens) rather than being restricted by the default 64,000 token ceiling (`OPENAI_MAX_OUTPUT_TOKENS`).

### Auth & usage

- **API Key Login**: Declared in `packages/catalog/src/compat/rules/auth/meta.kdl` as a `login "api-key"` rule (`packages/ai/src/registry/engine/api-key.ts`) with dashboard URL `https://developer.meta.com/ai/`. Validation issues a GET request to `https://api.meta.ai/v1/models` (`validate "models-endpoint"`).
- **Environment Variables**: Key resolution checks `MODEL_API_KEY` first, falling back to `META_API_KEY` (`packages/catalog/src/compat/rules/providers/meta.kdl`).

### Catalog model handling

- **Provider entry (`meta`)**: `packages/catalog/src/compat/rules/providers/meta.kdl` declares default model `muse-spark-1.1`. Environment keys: `MODEL_API_KEY`, `META_API_KEY`.
- **Authored seeds**: `muse-spark-1.1`, `muse-spark-1.2`, `muse-spark-1.2-contributor`, `muse-spark-1.3`, `muse-spark-1.3-contributor`; bundle policy `always`. Limits, capabilities, and prices are authored alongside these rows.

## MiniMax (`minimax`)

MiniMax provides foundation models (including MiniMax-M3 and M2 generation) accessible via regional international (`api.minimax.io`) and mainland China (`api.minimaxi.com`) endpoints. Standard `minimax` / `minimax-cn` and MiniMax Token Plan `minimax-code` / `minimax-code-cn` all use "Anthropic Messages" (`/anthropic`), the protocol MiniMax recommends; only the Token Plan's legacy `*-lightning` rows stay on "OpenAI Chat Completions" (`/v1`).

### Special casings

Provider-specific overrides in `packages/catalog/src/compat/rules/providers/minimax.kdl` (more-specific selectors override provider defaults):

- Provider defaults: `reasoningDeltasMayBeCumulative=true`.

- **Object tool args**: `streamOpenAICompletions` in `packages/ai/src/providers/openai-completions.ts` intercepts MiniMax-compatible hosts that stream `function.arguments` as raw JSON objects rather than standard JSON strings, deep-merging object deltas into `block.partialArgs` and serializing a single concat-safe string delta at `finishToolCallBlock` before `toolcall_end`.
- **Inband XML dialect**: `packages/ai/src/dialect/minimax.ts` registers the `minimax` dialect (`<minimax:tool_call>`) for fallback XML tool invocation parsing.
- **Gateway API overrides**: `OPENCODE_ZEN_API_RESOLUTION` and `OPENCODE_GO_API_RESOLUTION` in `packages/catalog/src/provider-models/openai-compat.ts` force `minimax-m3` / `minimax-m3-free` / `minimax-m2.7` on OpenCode gateways to route over `openai-completions` at `/v1/chat/completions` instead of Anthropic `/v1/messages`.

### Auth & usage

- **Auth keys**: Uses `MINIMAX_API_KEY` (`minimax`), `MINIMAX_CODE_API_KEY` (`minimax-code`), and `MINIMAX_CODE_CN_API_KEY` (`minimax-code-cn`) declared in `packages/catalog/src/compat/rules/providers/minimax.kdl`.
- **Token Plan login**: Declared in `packages/catalog/src/compat/rules/auth/minimax-code.kdl` and `minimax-code-cn.kdl` as `login "api-key"` rules (`packages/ai/src/registry/engine/api-key.ts`), driving prompts linking to `https://platform.minimax.io/subscribe/token-plan` (international) and `https://platform.minimaxi.com/subscribe/token-plan` (China) and validating the key with a `MiniMax-M3` Anthropic Messages request (`validate "anthropic-messages"`).
- **Usage quota**: `minimaxCodeUsageProvider` in `packages/ai/src/usage/minimax-code.ts` polls `GET /v1/token_plan/remains` at the host root of the configured `minimax-code` base URL (default `https://api.minimax.io`; trailing `/v1`, `/anthropic`, and `/anthropic/v1` suffixes are stripped), parsing rolling interval and weekly usage windows per plan bucket into remaining percentages for `omp usage`. Only the international provider is registered; `minimax-code-cn` has no usage provider.

### Catalog model handling

- **Provider entry (`minimax`)**: `packages/catalog/src/compat/rules/providers/minimax.kdl` declares default model `MiniMax-M3`. Environment keys: `MINIMAX_API_KEY`.
- **Context window policy**: `scripts/generated-policies.ts` overrides `MiniMax-M3` context limits to 1,000,000 tokens for `minimax`, `minimax-code`, and `minimax-code-cn`, matching the documented 1M long-context tier over upstream pricing boundaries.
- **OpenAI-route flags**: For Token Plan rows still on `openai-completions` (legacy `*-lightning`), `classes/minimax.kdl` sets `supports-store #false`, `supports-developer-role #false`, `supports-reasoning-effort #false`, and `reasoning-content-field "reasoning_content"`.

## MiniMax Token Plan (`minimax-code`)

The MiniMax Token Plan provider (`minimax-code`, alongside its mainland China regional variant `minimax-code-cn`) provides access to MiniMax subscription models such as `MiniMax-M3.1-Flash`, `MiniMax-M3`, and `MiniMax-M2.5` over the Anthropic Messages transport (`https://api.minimax.io/anthropic` for international, `https://api.minimaxi.com/anthropic` for China), the same transport as plain `minimax`. Unlike plain `minimax` (static pay-as-you-go API key), `minimax-code` uses an interactive subscription login flow and features token plan quota monitoring via `omp usage`.

### Special casings

- **Shared transport with plain `minimax`**: All four MiniMax providers route over `anthropic-messages`, so the `class "minimax"` rules in `packages/catalog/src/compat/rules/classes/minimax.kdl` give them the same adaptive thinking. `MiniMax-M3.1-Flash` sends `low`..`max` as `output_config.effort`. The model always thinks (`thinking.type: "disabled"` and effort `none` return error 2013), so like the M2 family it is marked `thinking-requires-effort`: thinking-off, forced-off, and effort-less requests clamp to `low` in `normalizeMandatoryReasoningOptions` (`packages/ai/src/stream.ts`) before reaching the transport (`test/anthropic-fable-request-shaping.test.ts`).
- **Legacy lightning rows**: `MiniMax-M2.1-lightning` and `MiniMax-M2.5-lightning` are absent from models.dev, both live model lists, and the Anthropic endpoint's supported-model list, so they survive only as previous-snapshot rows on `openai-completions` (`https://api.minimax.io/v1`). A `models` residue rule in `providers/minimax-code.kdl` / `minimax-code-cn.kdl` keeps their effort-mode thinking.
- **OpenAI-route handling (lightning rows, custom overrides)**: `classes/minimax.kdl` sets `supports-store #false`, `supports-developer-role #false`, `supports-reasoning-effort #false`, and `reasoning-content-field "reasoning_content"` for `minimax-code` / `minimax-code-cn`. `mergeStreamingArgumentObjects` in `packages/ai/src/providers/openai-completions.ts` deep-merges `function.arguments` streamed as partial JSON objects, and the stream parser turns inline `<think>`...`</think>` tags into thinking blocks while deduplicating MiniMax-M3 cumulative reasoning snapshots after visible answer content has started.

### Auth & usage

- **Interactive Subscription Login Flow**: Declared in `packages/catalog/src/compat/rules/auth/minimax-code.kdl` as a `login "api-key"` rule (`packages/ai/src/registry/engine/api-key.ts`). This is an interactive API key prompt: it directs to the subscription portal (`https://platform.minimax.io/subscribe/token-plan`), prompts for key entry (`sk-...`), and validates the key via a `POST /anthropic/v1/messages` request (`validate "anthropic-messages"`) using `MiniMax-M3`.
- **Environment Variables**: Resolves credentials from `MINIMAX_CODE_API_KEY` for international `minimax-code` and `MINIMAX_CODE_CN_API_KEY` for China `minimax-code-cn` (plain `minimax` resolves `MINIMAX_API_KEY`).
- **Token Plan Quota Tracking**: `minimaxCodeUsageProvider` in `packages/ai/src/usage/minimax-code.ts` queries `GET /v1/token_plan/remains` with `Authorization: Bearer ${apiKey}` at the host root, so the bundled Anthropic-route base URL (`https://api.minimax.io/anthropic`) still resolves to `https://api.minimax.io/v1/token_plan/remains` (`test/minimax-token-plan-usage.test.ts`).
- **Quota Metric Parsing & Normalization**: Parses `model_remains[]` entries into rolling interval windows (`current_interval_*`) and 7-day windows (`current_weekly_*`). The shared plan quota `general` is scoped as `{ shared: true }`. Calculates `usedFraction` via `(100 - remainingPercent) / 100` and overrides status if `current_*_status === 2` (`STATUS_EXHAUSTED`). Out-of-plan models (status 3 `STATUS_UNLIMITED` with zero totals) are filtered out into `metadata.unavailableModels`. Validates success via `base_resp.status_code === 0` to catch API errors returned under HTTP 200 responses.

### Catalog model handling

- **Provider entry (`minimax-code`)**: `packages/catalog/src/compat/rules/providers/minimax-code.kdl` declares default model `MiniMax-M3`. Environment keys: `MINIMAX_CODE_API_KEY`.
- **Catalog Wiring**: `anthropicMessagesDescriptor` in `packages/catalog/src/provider-models/openai-compat.ts` registers descriptors `"minimax-coding-plan"` and `"minimax-cn-coding-plan"` bound to base URLs `https://api.minimax.io/anthropic` and `https://api.minimaxi.com/anthropic`.
- **1M Context Tier Override**: Policy generation (`packages/catalog/scripts/generated-policies.ts`) explicitly overrides `MiniMax-M3` context windows for `minimax-code` and `minimax-code-cn` to report the documented 1,000,000-token tier instead of the upstream 512,000-token pricing boundary.
- **Pay-as-you-go equivalent pricing**: Upstream reports $0 for every Token Plan model. The `minimax-code` / `minimax-code-cn` `pricing-peer` rules in `runtime/behavior.kdl` price rows at their `minimax` / `minimax-cn` list prices at build time (Credits overflow is billed at the PAYG list price), so usage and `omp stats` show PAYG-equivalent cost. The bundled `MiniMax-M3.1-Flash-Preview` has no published price and borrows the `MiniMax-M3` rate as an estimate; `MiniMax-M3.1-Flash` takes its own `minimax` list price. `applyPricingPeerFallback` (`packages/catalog/scripts/generated-policies.ts`) fills only zero-cost rows and tries a rule's alias `peer-id` before the row's own id, across peers in declared order.
- **Host Matching**: Provider host mapping in `packages/catalog/src/hosts.ts` associates `urlMarkers` `api.minimax.io` and `api.minimaxi.com` with `minimax`, `minimax-code`, and `minimax-code-cn`.

## MiniMax Token Plan (China) (`minimax-code-cn`)

MiniMax Token Plan (China) provides access to MiniMax models for mainland China subscribers using the Anthropic Messages transport (`anthropic-messages`, `https://api.minimaxi.com/anthropic`); only the legacy `*-lightning` rows use OpenAI Chat Completions (`https://api.minimaxi.com/v1`). It connects to China regional endpoints for subscription onboarding, API key validation, and model execution.

### Special casings

- **OpenAI-route stream handling (lightning rows, custom overrides)**: `mergeStreamingArgumentObjects` in `packages/ai/src/providers/openai-completions.ts` handles MiniMax backends streaming `function.arguments` as raw JSON objects instead of standard OpenAI JSON strings (`test/openai-completions-object-tool-arguments.test.ts`). `<think>` tags delivered in content streams are normalized into thinking blocks (`test/stream-markup-healing.test.ts`), while `lastCumulativeReasoningBySignature` in `packages/ai/src/dialect/demotion.ts` and `streamOpenAICompletionsOnce` deduplicate cumulative reasoning snapshots for `MiniMax-M3` across text block transitions. These tests build an explicit OpenAI-route Token Plan model (`minimaxTokenPlanOpenAIModel` in `packages/ai/test/helpers`) because the bundled rows ride the Anthropic route.
- **Unsupported Feature Stripping**: On the OpenAI route, requests omit unsupported thinking options (`test/openai-completions-compat.test.ts` "MiniMax Token Plan request payload", which runs an OpenAI-route Token Plan model); `classes/minimax.kdl` applies `supports-store #false`, `supports-developer-role #false`, `supports-reasoning-effort #false`, and `reasoning-content-field "reasoning_content"`.

### Auth & usage

- **API Key & Interactive Login**: Authenticates via `MINIMAX_CODE_CN_API_KEY` (`packages/catalog/src/compat/rules/providers/minimax-code-cn.kdl`). Interactive login declared in `packages/catalog/src/compat/rules/auth/minimax-code-cn.kdl` as a `login "api-key"` rule (`packages/ai/src/registry/engine/api-key.ts`) points to `https://platform.minimaxi.com/subscribe/token-plan` and validates the pasted key with a `MiniMax-M3` Anthropic Messages request against `https://api.minimaxi.com/anthropic`.
- **Endpoints & Host Detection**: API requests target `https://api.minimaxi.com/anthropic` (lightning rows: `https://api.minimaxi.com/v1`) (`packages/catalog/src/models.json`). `urlMarkers` includes `api.minimaxi.com` under the `minimax` host classification in `packages/catalog/src/hosts.ts`.
- **Usage Telemetry Availability**: Unlike `minimax-code` (which fetches quota remaining percentages from `https://api.minimax.io/v1/token_plan/remains` via `minimaxCodeUsageProvider` in `packages/ai/src/usage/minimax-code.ts`), `minimax-code-cn` has no usage provider registered (`storage.usageProviderFor("minimax-code-cn")` returns `undefined` in `packages/ai/src/auth-storage.ts` and `test/minimax-token-plan-usage.test.ts`), so usage telemetry is disabled for China regional accounts.

### Catalog model handling

- **Provider entry (`minimax-code-cn`)**: `packages/catalog/src/compat/rules/providers/minimax-code-cn.kdl` declares default model `MiniMax-M3`. Environment keys: `MINIMAX_CODE_CN_API_KEY`.
- **1M Context Window Override**: `packages/catalog/scripts/generated-policies.ts` overrides `MiniMax-M3` context window from the upstream 512K pricing boundary to 1,000,000 (1M) tokens (`model.contextWindow = 1_000_000`) for `minimax-code-cn` (alongside `minimax-code`, `minimax`).
- **Catalog Policy Overrides**: OpenAI-route rows take `reasoning-content-field "reasoning_content"`, `supports-store #false`, `supports-developer-role #false`, and `supports-reasoning-effort #false` from `classes/minimax.kdl`; Anthropic-route rows share plain `minimax-cn`'s adaptive thinking rules.

## Mistral (`mistral`)

Mistral AI provides access to Mistral, Codestral, Devstral, Ministral, and Pixtral models via `api.mistral.ai/v1`. Requests use the OpenAI Chat Completions transport (`openai-completions`).

### Special casings

- **Compat Cluster (`packages/catalog/src/compat/resolve.ts`: `isMistral`)**:
   - `requiresMistralToolIds` / `toolCallIdKind: "mistral-9-alnum"` (`packages/ai/src/providers/openai-shared.ts`): Restricts tool call IDs to 9-character alphanumeric strings (`[a-zA-Z0-9]{9}`).
   - `requiresAssistantAfterToolResult`: Synthesizes an assistant message bridge following tool result messages prior to subsequent content (`packages/ai/src/providers/openai-completions.ts`).
   - `requiresToolResultName`: Mandates the tool function `name` property on tool result messages (`packages/ai/src/providers/openai-completions.ts`).
   - `requiresThinkingAsText`: Formats reasoning and thinking content as plain text blocks instead of native reasoning fields (`packages/catalog/src/compat/resolve.ts`).
   - `maxTokensField: "max_tokens"`: Emits `max_tokens` instead of `max_completion_tokens` in request payloads (`packages/catalog/src/compat/resolve.ts`).
- **Array `delta.content` Streaming Normalization (`packages/ai/src/providers/openai-completions.ts`: `normalizeStreamingContentText`)**: Unpacks streaming response chunks where models (e.g. `mistral-medium-2604`) deliver `delta.content` as typed arrays (`[{ type: "text", text: "..." }]`), preventing `[object Object]` string coercion bugs.

### Auth & usage

- **Authentication**: Authenticates using bearer tokens from the `MISTRAL_API_KEY` environment variable (`packages/catalog/src/compat/rules/providers/mistral.kdl`: `mistral`).
- **Usage Tracking**: Standard OpenAI chat completions usage parsing (`packages/ai/src/providers/openai-completions.ts`).

### Catalog model handling

- **Provider entry (`mistral`)**: `packages/catalog/src/compat/rules/providers/mistral.kdl` declares default model `devstral-medium-latest`. Environment keys: `MISTRAL_API_KEY`.
- **Host Matching**: Host URL marker matching checks for `mistral.ai` (`packages/catalog/src/hosts.ts`: `mistral`).

## Modular (`modular`)

Modular Cloud serves open models on an OpenAI-compatible API at `https://api.modular.com/v1`. Requests use the OpenAI Chat Completions transport (`openai-completions`).

### Special casings

- **Thinking wire format**: `packages/catalog/src/compat/rules/providers/modular.kdl` uses OpenRouter's `reasoning` object for the whole provider (`thinking-format "openrouter"`), which the API accepts for every model, so a model models.dev adds later needs no rule of its own: on sends `reasoning.effort`, off sends `reasoning.enabled: false`. Two per-model overrides, as measured against the API: MiniMax M3.1 Flash takes a nested `reasoning.effort` (low through max) and always thinks, so it uses `thinking-requires-effort`. MiniMax M3 and Gemma 4 31B switch reasoning with `reasoning.enabled` and ignore effort, so they are toggle-only, with `enabled: true` sent through `when-thinking` extra-body.

### Auth & usage

- **API Key Login**: `packages/catalog/src/compat/rules/auth/modular.kdl` declares a `login "api-key"` rule pointing at the Modular Console and validates the key against `https://api.modular.com/v1/models`. Environment key: `MODULAR_API_KEY`.

### Catalog model handling

- **Catalog-only**: the models.dev `modular` entry (`openAiCompletionsDescriptor` in `packages/catalog/src/provider-models/openai-compat.ts`) supplies models, prices, and limits, and receives additive models.dev updates at runtime. There is no `/v1/models` discovery: that endpoint returns only ids, and it also lists models that are not sold on the shared endpoint yet.

## Moonshot (`moonshot`)

Moonshot is the pay-as-you-go open platform provider for Moonshot AI endpoints (`https://api.moonshot.ai/v1` or mainland China `https://api.moonshot.cn/v1`). It rides the `OpenAI Chat Completions` transport engine (`openai-completions` API surface) and shares Kimi-family dialect and thinking mechanics (Kimi taxonomy in `packages/catalog/src/compat/taxonomy.ts`). It is distinct from `kimi-code` / `kimi-code-global`, which use subscription device OAuth and subscription endpoints (`api.kimi.com` / `api.kimi.ai`, `/coding/v1/*`).

### Special casings

Provider-specific overrides in `packages/catalog/src/compat/rules/providers/moonshot.kdl` (more-specific selectors override provider defaults):

- For class kimi; family k3: `thinkingFormat="openai"`.
- For class kimi: `thinkingFormat="zai"`, `thinking.mode="effort"`.

- **`MOONSHOT_BASE_URL` Override**: `resolveOpenAIRequestSetup` (`packages/ai/src/providers/openai-shared.ts`) overrides default catalog base URLs (`api.moonshot.ai/v1`) with `$env.MOONSHOT_BASE_URL` (e.g. `https://api.moonshot.cn/v1` for mainland China platform users whose keys are rejected by the international endpoint; issue #2883).
- **Reasoning Content Replay Requirement**: `requiresReasoningContentForToolCalls` (`packages/catalog/src/compat/resolve.ts`) forces tool-call continuation turns to replay prior `reasoning_content` (or a synthetic placeholder `.`), preventing Moonshot from aborting or re-deriving reasoning from scratch.

### Auth & usage

- **API-Key Authentication**: Declared in `packages/catalog/src/compat/rules/auth/moonshot.kdl` as a `login "api-key"` rule (`packages/ai/src/registry/engine/api-key.ts`) pointing users to dashboard `https://platform.moonshot.ai/console/api-keys`.
- **Endpoint Validation**: Validates keys via `GET ${MOONSHOT_BASE_URL || "https://api.moonshot.ai/v1"}/models` (`validate "models-endpoint"` in `packages/catalog/src/compat/rules/auth/moonshot.kdl` with `base-url-env="MOONSHOT_BASE_URL"`).
- **Environment Variable Resolution**: `envVars: ["MOONSHOT_API_KEY"]` in `packages/catalog/src/compat/rules/providers/moonshot.kdl` accepts `MOONSHOT_API_KEY` only. The legacy `KIMI_API_KEY` fallback alias (issue #2883) was removed because it silently authenticated Moonshot — exposing Moonshot models — whenever a Kimi Code key was set; `KIMI_API_KEY` now belongs to the mainland `kimi-code` provider, and the global `kimi-code-global` provider uses `KIMI_CODE_GLOBAL_API_KEY`.
- **No Dedicated Usage Tracker**: Token usage is returned directly in OpenAI stream chunk `usage` objects in `openai-completions`; no separate usage API or file exists in `packages/ai/src/usage/`.

### Catalog model handling

- **Provider entry (`moonshot`)**: `packages/catalog/src/compat/rules/providers/moonshot.kdl` declares default model `kimi-k2.7-code`. Environment keys: `MOONSHOT_API_KEY`.
- **Dynamic Model Discovery**: `moonshotModelManagerOptions` (`packages/catalog/src/provider-models/openai-compat.ts`) uses `createOpenAICompatibleModelManagerOptions` with `defaultBaseUrl: Bun.env.MOONSHOT_BASE_URL ?? "https://api.moonshot.ai/v1"`.
- **Dynamic K3 & K2.x Model Mapping**: In `moonshotModelManagerOptions` (`packages/catalog/src/provider-models/openai-compat.ts`):
   - Unreferenced `kimi-k3` entries are stamped with `reasoning: true`, input `["text", "image"]`, `MOONSHOT_KIMI_K3_COST`, `contextWindow: 1_000_000`, `maxTokens: 131_072`, and effort-based `thinking` config (issue #5756).
   - `kimi-k2.x` entries (e.g. `kimi-k2.5`, `kimi-k2.6`) are marked with `reasoning: true`, vision `["text", "image"]`, and multi-tier effort (`[Minimal, Low, Medium, High]`), ensuring `thinking` payloads are generated so models do not stall (issue #2113).
- **Host & Priority Token Classification**: Host marker `moonshotNative` (`urlMarkers: ["api.moonshot.ai", "api.kimi.com", "api.kimi.ai"]`) in `packages/catalog/src/hosts.ts` maps native Moonshot endpoints. Family priority token in `packages/catalog/src/identity/priority.ts` ranks `"moonshot"` right after `"kimi-code"`.

## NanoGPT (`nanogpt`)

NanoGPT is a pay-per-token API gateway exposing diverse open-weights and commercial language models via an OpenAI-compatible interface. It executes requests using the OpenAI Chat Completions transport (`openai-completions`) with a default base URL of `https://nano-gpt.com/api/v1`.

### Special casings

Provider-specific overrides in `packages/catalog/src/compat/rules/providers/nanogpt.kdl` (more-specific selectors override provider defaults):

- For models moonshotai/kimi-k2.6:thinking: `streamIdleTimeoutMs=300000`.
- For class anthropic; revision >=4.0.0 <4.5.0: `thinking.requiresEffort=true`.
- For class glm; family flash: `thinking.efforts=["minimal","low","medium","high","xhigh"]`.
- For class glm; family turbo: `thinking.efforts=["minimal","low","medium","high","xhigh"]`.
- For class openai; family o-series; revision >=4.0.0 <4.1.0: `thinking.efforts=["minimal","low","medium","high","xhigh"]`.
- For models *5.2:thinking, *glm-5.2: `thinking.efforts=["minimal","low","medium","high","max"]`.
- For models _glm-5.1, aion-labs/aion-3_, google*latest, holo*, inclusionai*thinking, meta/*, nanogpt*, nex-agi/nex*, nousresearch/hermes-4*, nvidia*b, nvidia*thinking, poolside*, sakana*, sarvam*, tencent/hy*, thinkingmachines*thinking, z-ai/glm-4*, zai-org/glm-4*thinking, zai-org/glm-5-original*, TEE/glm-5-1, aion-labs/aion-2.0, arcee-ai/trinity-large, arcee-ai/trinity-mini, bytedance-seed/seed-2.0-lite, inclusionai/ring-2.6-1t, longcat-2.0:thinking, mercury-2, minimax/minimax-latest, mistralai/devstral-2-123b-instruct-2512, moonshotai/kimi-latest, nvidia/nvidia-nemotron-nano-9b-v2, openai/gpt-chat-latest, openai/gpt-latest, openai/o1, openai/o3, openai/o3-deep-research, openai/o3-pro-2025-06-10, pokee-isaac, sonar-pro, tngtech/tng-r1t-chimera, upstage/solar-pro-3, zai-org/glm-4.7, zai-org/glm-4.7-original, zai-org/glm-5, zai-org/glm-5.1:thinking, zai-org/glm-5:thinking, zai-org/glm-latest: `thinking.efforts=["minimal","low","medium","high","xhigh"]`.
- For models Qwen/Qwen3-235B-A22B-Thinking-2507: `thinking.requiresEffort=true`.
- For models claw, hermes: `thinking.efforts=["low","medium","high"]`.
- For models deepseek/deepseek-latest: `requiresReasoningContentForAllAssistantTurns=true`, `thinking.efforts=["high","max"]`.
- For models deepseek/deepseek-v4-flash*, deepseek-ai/DeepSeek-R1-0528, deepseek/deepseek-v3.2:thinking: `requiresReasoningContentForAllAssistantTurns=true`.
- For models linkup-research: `thinking.defaultLevel="high"`, `thinking.efforts=["low","medium","high","xhigh"]`, `thinking.requiresEffort=true`.
- For models nvidia/nemotron-3-nano-omni-30b-a3b-reasoning: `thinking.efforts=["minimal","low","medium","high","xhigh"]`, `thinking.requiresEffort=true`.
- For models openai/gpt-5.1-codex, openai/gpt-5.1-codex-max: `thinking.efforts=["minimal","low","medium","high"]`.
- For models openai/gpt-5.1-codex-mini: `thinking.efforts=["medium","high"]`.
- For models Qwen3.5-27B-Claude-4.6-Opus-Reasoning-Distilled-Derestricted, Qwen3.5-27B-Claude-4.6-Opus-Reasoning-Distilled-Derestricted-Lite: `disableReasoningOnForcedToolChoice=false`, `supportsStore=false`, `thinkingFormat="qwen"`.
- For models Gemma-4-31B-Claude-4.6-Opus-Reasoning-Distilled: `disableReasoningOnForcedToolChoice=false`, `thinking.requiresEffort=true`.
- For models _deepseek-r1-distill_: `streamMarkupHealingPattern="dsml"`.
- Provider defaults: `thinking.mode="effort"`.

- **Direct Route Execution**: NanoGPT avoids appending `:tools` model route suffixes on DeepSeek requests, preventing `502` errors with `code: "malformed_tool_call"` triggered by NanoGPT's server-side tool parser on complex schemas.
- **Indexed Tool Delta Preservation**: Relies on `tool_calls[].index` tracking in `streamOpenAICompletionsOnce` (`packages/ai/src/providers/openai-completions.ts`) to ensure parallel streaming tool calls from NanoGPT do not merge or drop arguments across deltas.

### Auth & usage

- **API Key & Environment Variables**: Authenticates via `NANO_GPT_API_KEY` (resolved via `getEnvApiKey` in `packages/ai/src/stream.ts` and configured in catalog descriptors `packages/catalog/src/compat/rules/providers/nanogpt.kdl`).
- **Interactive Login**: Declared in `packages/catalog/src/compat/rules/auth/nanogpt.kdl` as a `login "api-key"` rule (`packages/ai/src/registry/engine/api-key.ts`), prompting for an API key linked from `https://nano-gpt.com/api` and validating credentials via `validate "models-endpoint"` against `https://nano-gpt.com/api/v1/models`.

### Catalog model handling

- **Provider entry (`nanogpt`)**: `packages/catalog/src/compat/rules/providers/nanogpt.kdl` declares default model `openai/gpt-5.5`. Environment keys: `NANO_GPT_API_KEY`.

## Novita (`novita`)

Novita AI is an AI cloud platform offering serverless OpenAI-compatible LLM inference for open models. It uses the OpenAI Chat Completions transport over `https://api.novita.ai/openai/v1`.

### Special casings

- Nothing beyond the OpenAI Chat Completions pipeline.

### Auth & usage

- **Authentication**: Declared in `packages/catalog/src/compat/rules/auth/novita.kdl` as a `login "api-key"` rule (`packages/ai/src/registry/engine/api-key.ts`) using standard API key prompt (`sk_...`) linking to `https://novita.ai/settings/key-management`. Environment variable `NOVITA_API_KEY` is checked via catalog descriptors (`packages/catalog/src/compat/rules/providers/novita.kdl`).
- **Inference-based key validation**: Validates keys in `packages/catalog/src/compat/rules/auth/novita.kdl` by sending a request to `/chat/completions` using `moonshotai/kimi-k2.7-code` (`validate "chat-completions"`). Novita's Developer and Basic team roles lack permission for `/openapi/v1/billing/balance/detail`, so inference validation avoids rejecting valid developer keys.

### Catalog model handling

- **Provider entry (`novita`)**: `packages/catalog/src/compat/rules/providers/novita.kdl` declares default model `moonshotai/kimi-k2.7-code`. Environment keys: `NOVITA_API_KEY`.
- **Discovery replacement**: Successful authoritative discovery replaces fallback provider rows rather than retaining retired seed models.
- **Model discovery**: Configured via `novitaModelManagerOptions` (`packages/catalog/src/provider-models/openai-compat.ts`) with `defaultBaseUrl: "https://api.novita.ai/openai/v1"` and `dynamicModelsAuthoritative: true`.
- **Unauthenticated discovery**: Descriptor sets `catalogDiscovery.allowUnauthenticated: true` (`packages/catalog/src/compat/rules/providers/novita.kdl`), allowing public catalog retrieval from `/openai/v1/models` without an API key.
- **Model filtering**: `filterModel` verifies active status (`status === 1` or non-number), requires `endpoints` to include `"chat/completions"`, checks positive `max_output_tokens`, and excludes internal test model IDs using `isPublicNovitaModelId` (excluding prefixes starting with `ai_infer_test`).
- **Cost scaling**: `toNovitaCostPerMillion` converts price fields (`input_token_price_per_m`, `output_token_price_per_m`, `pricing.input_cache_read.price_per_m`) by dividing by 10,000, scaling Novita's 1/10,000-USD per million rate to standard USD per million tokens.
- **Capabilities & metadata**: `mapNovitaModel` inspects `features` via `novitaArrayIncludes` for `"reasoning"` and `"function-calling"`, parses input modalities with `toInputCapabilities`, and extracts context/output window bounds.

## NVIDIA (`nvidia`)

NVIDIA NIM (Inference Microservice) provides access to hosted open and proprietary foundation models via the OpenAI Chat Completions transport (`openai-completions` API). Base endpoints default to `https://integrate.api.nvidia.com/v1`.

### Special casings

Provider-specific overrides in `packages/catalog/src/compat/rules/providers/nvidia.kdl` (more-specific selectors override provider defaults):

- For class qwen: `thinkingFormat="qwen-chat-template"`.
- For class unknown: `thinking.efforts=["minimal","low","medium","high","xhigh"]`.
- For models nvidia/nemotron-3-nano-omni-30b-a3b-reasoning: `thinking.requiresEffort=true`.
- For models qwen/qwen3-next-80b-a3b-thinking: `thinkingFormat="qwen-chat-template"`.
- For models z-ai/glm-5.1, z-ai/glm4.7, z-ai/glm5: `thinking.efforts=["minimal","low","medium","high","xhigh"]`.
- For models z-ai/glm-5.2: `thinking.efforts=["minimal","low","medium","high","max"]`.
- Provider defaults: `thinking.mode="effort"`.

- **Tool Choice & Reasoning**: DeepSeek reasoning models disable reasoning when tool choice is active (`disableReasoningOnToolChoice`, `packages/catalog/src/compat/resolve.ts`), while standard models support forced tool choice (`supportsForcedToolChoice: true`, `packages/ai/test/openai-completions-compat.test.ts`).

### Auth & usage

- **Authentication**: Key-based auth using NVIDIA NGC Personal Keys (`auth-url "https://org.ngc.nvidia.com/setup/personal-keys"` in `packages/catalog/src/compat/rules/auth/nvidia.kdl`), stored in `NVIDIA_API_KEY` (`packages/catalog/src/compat/rules/providers/nvidia.kdl:316`). Base URL is `https://integrate.api.nvidia.com/v1`.
- **Login & Validation**: Declared in `packages/catalog/src/compat/rules/auth/nvidia.kdl` as a `login "api-key"` rule (`packages/ai/src/registry/engine/api-key.ts`), validating keys against `nvidia/llama-3.1-nemotron-70b-instruct` (`validate "chat-completions"` with `optional=#true`). Fatal auth errors (`401`/`403`, `AIError.Flag.AuthFailed`) abort login; non-fatal validation errors are caught to allow custom or newly deployed models.
- **Provider Registration**: Compiled into `packages/ai/src/registry/registry.ts` from `packages/catalog/src/compat/rules/auth/nvidia.kdl` via `packages/ai/src/registry/build.ts`. Credential storage and deduplication are tested in `packages/ai/test/auth-storage-email-dedupe.test.ts`.
- **Usage**: Standard OpenAI Chat Completions usage metrics; no custom usage handler or quota endpoint.

### Catalog model handling

- **Provider entry (`nvidia`)**: `packages/catalog/src/compat/rules/providers/nvidia.kdl` declares default model `nvidia/llama-3.1-nemotron-70b-instruct`. Environment keys: `NVIDIA_API_KEY`.
- **Catalog Discovery**: Registered in catalog descriptors with `catalogDiscovery: { label: "NVIDIA" }` (`packages/catalog/src/compat/rules/providers/nvidia.kdl:318`).

## Ollama (`ollama`)

Local OpenAI-compatible provider integration running on local or self-hosted Ollama instances (defaulting to base URL `http://127.0.0.1:11434/v1`). Discovered models ride the shared Ollama and OpenAI Responses transport engines.

### Special casings

Provider-specific overrides in `packages/catalog/src/compat/rules/providers/ollama.kdl` (more-specific selectors override provider defaults):

- Provider defaults: `emptyLengthFinishIsContextError=true`, `thinking.efforts=["low","medium","high","max"]`.

- **Tool-Call Error Rewriting**: `rewriteOllamaToolCallJsonError` in `packages/ai/src/error/format.ts` intercepts HTTP 500 tool-call JSON parse failures from the local `llama.cpp` backend matching `LLAMA_CPP_TOOL_CALL_PARSE_PATTERN` and rewrites them to explain deterministic model-output degradation during context overflow.

### Auth & usage

- **Interactive Login & Optional Key**: Declared in `packages/catalog/src/compat/rules/auth/ollama.kdl` as a `login "api-key"` rule (`packages/ai/src/registry/engine/api-key.ts`), prompting for an optional API key/token (`empty-fallback ""`, placeholder `"ollama-local"`) pointing to `auth-url`; returning `""` signals local keyless mode.
- **Usage Provider & Quota Surfacing**: `ollamaUsageProvider` in `packages/ai/src/usage/ollama.ts` (`id: "ollama"`) implements `fetchUsage`, returning a `UsageReport` with empty `limits` and a note that standalone quota endpoints are not exposed; `validatesCredentials` is set to `false`.

### Catalog model handling

- **Provider entry (`ollama`)**: `packages/catalog/src/compat/rules/providers/ollama.kdl` declares default model `gpt-oss:20b`. Environment keys: `OLLAMA_API_KEY`. Model management permits unauthenticated access.
- **Dynamic Model Discovery**: `ollamaModelManagerOptions` in `packages/catalog/src/provider-models/openai-compat.ts` normalizes the endpoint via `normalizeOllamaBaseUrl` (defaulting to `http://127.0.0.1:11434/v1`) and queries `/v1/models` using `fetchOpenAICompatibleModels` (`packages/catalog/src/discovery/openai-compatible.ts`). If `/v1/models` is unavailable or empty, it falls back to native `fetchOllamaNativeModels` querying `/api/tags` on `toOllamaNativeBaseUrl` (`http://127.0.0.1:11434`).
- **Capability Probing & Context-Length Stamping**: `fetchOllamaShowMetadata` in `packages/catalog/src/provider-models/openai-compat.ts` posts `{ model: modelId }` to `/api/show` via `createOllamaMetadataResolver`. It extracts context length from `model_info` keys matching `.context_length`, `.num_ctx`, or `.context_window` (falling back to `OLLAMA_FALLBACK_CONTEXT_WINDOW` = 128,000 and `OLLAMA_DEFAULT_MAX_TOKENS` = 8,192). `capabilities.includes("thinking")` sets `reasoning: true` and configures `thinking` efforts (`[minimal, low, medium, high]`), while `capabilities.includes("vision")` stamps `input: ["text", "image"]`.
- **Model Cache Partitioning**: `cacheProviderId` in `ollamaModelManagerOptions` invokes `resolveModelCacheProviderId` (`packages/catalog/src/provider-models/cache-provider-id.ts`), partitioning local model cache keys by `ollama:ollama-models-v1:<hash>` derived from `baseUrl`.

## Ollama Cloud (`ollama-cloud`)

Ollama Cloud provides managed cloud access to open-weight LLMs via native `ollama-chat` protocol endpoints at `https://ollama.com`. It rides the [Ollama](#ollama) transport section, distinguishing itself from local Ollama by requiring explicit API key authentication and enforcing cloud-specific history sanitization and output token caps.

### Special casings

Provider-specific overrides in `packages/catalog/src/compat/rules/providers/ollama-cloud.kdl` (more-specific selectors override provider defaults):

- For class unknown: `thinking.efforts=["minimal","low","medium","high"]`.
- For models deepseek-v4-pro:preview: `thinking.efforts=["low","high","max"]`.
- For models glm-4*, glm-5, glm-5.1: `thinking.efforts=["minimal","low","medium","high"]`.
- For models glm-5.2: `thinking.efforts=["high","max"]`.
- Provider defaults: `thinking.mode="effort"`.

- **Assistant History Thinking Stripping**: `convertMessages` (`packages/ai/src/providers/ollama.ts`) strips `thinking` fields from assistant history messages when `model.provider === "ollama-cloud"`. Ollama Cloud endpoints reject incoming history containing `thinking` with HTTP 400 errors, whereas local `ollama` retains them.
- **Wire-Level Output Token Clamping**: `createChatBody` (`packages/ai/src/providers/ollama.ts`) clamps `options.num_predict` to `OLLAMA_CLOUD_NUM_PREDICT_CAP` (65,536) for `ollama-cloud` models, acting as a safety net against HTTP 400 errors when `maxTokens` or overrides are passed (#3392). Local `ollama` endpoints do not clamp `num_predict`.

### Auth & usage

- **Interactive Key Authentication**: Declared in `packages/catalog/src/compat/rules/auth/ollama-cloud.kdl` as a `login "api-key"` rule (`packages/ai/src/registry/engine/api-key.ts`), prompting for an API key generated at `https://ollama.com/settings/keys`, rejecting empty input with `ApiKeyRequiredError`.
- **Environment Variable Resolution**: `descriptors.ts` (`packages/catalog/src/compat/rules/providers/ollama-cloud.kdl`) and `getEnvApiKey` (`packages/ai/src/stream.ts`) resolve credentials via `OLLAMA_CLOUD_API_KEY`.
- **Usage Accounting**: `ollamaCloudUsageProvider` (`packages/ai/src/usage/ollama.ts`) handles usage for `ollama-cloud` using `fetchOllamaUsage`. Because Ollama Cloud has no standalone quota API (`validatesCredentials: false`), usage is tracked per-response via `prompt_eval_count` and `eval_count` stream metrics.

### Catalog model handling

- **Provider entry (`ollama-cloud`)**: `packages/catalog/src/compat/rules/providers/ollama-cloud.kdl` declares default model `gpt-oss:120b`. Environment keys: `OLLAMA_CLOUD_API_KEY`.
- **Dynamic Model Discovery & `/api/show` Metadata**: `ollamaCloudModelManagerOptions` (`packages/catalog/src/provider-models/ollama.ts`) fetches models via `GET /api/tags` on `https://ollama.com` using Bearer token auth, then queries `POST /api/show` (`fetchShowMetadata`) per model to inspect capabilities (`thinking`, `vision`) and `model_info` context window size (defaulting to 128,000). Returns an empty list when unauthenticated.
- **Output Token Ceiling & Token Parameter Omission**: `isOllamaCloudOutputCapped` (`packages/catalog/src/provider-models/ollama.ts`) identifies DeepSeek V4 Pro/Flash models, pinning `maxTokens` to `Math.min(contextWindow, OLLAMA_CLOUD_MAX_OUTPUT_TOKENS)` (65,536) to prevent backend rejected requests (ollama/ollama#16890, #7266). All discovered cloud models set `omitMaxOutputTokens: true` (also enforced via `applyGeneratedModelPolicy` in `packages/catalog/scripts/generated-policies.ts`).

## OpenCode Go (`opencode-go`)

OpenCode Go serves subscription models (including Kimi, DeepSeek, GLM, Qwen, MiniMax, and Gemini) at `https://opencode.ai/inference/go/v1`. Models use Chat Completions, Responses, Anthropic Messages, or native Google Generative AI according to `api-routes`; account usage remains on the separate `/zen/go/v1/usage` route.

### Special casings

Provider-specific overrides in `packages/catalog/src/compat/rules/providers/opencode-go.kdl` (more-specific selectors override provider defaults):

- For models deepseek-flash, deepseek-v4.1-flash: `stripImageInput=false`.
- For class deepseek; family flash: `supportsToolChoice=false`.
- For class deepseek: `thinking.mode="effort"`.
- For models deepseek-v4-flash-vision-exp: `supportsToolChoice=true`.
- For models deepseek-v4-flash, deepseek-v4-pro: `supportsToolChoice=false`, `maxTokensField="max_tokens"`, `reasoningContentField="reasoning_content"`, `requiresReasoningContentForToolCalls=true`.
- For class glm: `thinking.mode="effort"`.
- For class kimi: `thinking.mode="effort"`.
- For class meta; family muse-spark: `includeEncryptedReasoning=false`, `filterReasoningHistory=true`.
- For class mimo; family v2: `thinking.mode="effort"`.
- For class mimo: `supportsToolChoice=false`.
- For class qwen; revision >=3.5.0 <3.7.0: `thinking.efforts=["minimal","low","medium","high"]`, `thinking.mode="effort"`.
- For class qwen; revision >=3.7.0 <3.9.0: `thinking.efforts=["minimal","low","medium","high"]`, `thinking.mode="effort"`.
- For models glm-5, glm-5.1: `thinking.efforts=["minimal","low","medium","high","xhigh"]`.
- For models ox-alpha*: `thinking.efforts=["low","high","max"]`, `thinking.requiresEffort=true`.
- For models qwen3.8-flash: `thinking.efforts=["minimal","low","medium","high","xhigh"]`, `thinking.mode="budget"`.
- For models glm-5.2: `thinking.efforts=["minimal","low","medium","high","max"]`.
- For models gpt-5.6-luna, grok-4.5, minimax-m2.7, minimax-m3: `thinking.mode="effort"`.
- For models hy3: `thinking.efforts=["minimal","low","medium","high","xhigh"]`, `thinking.mode="effort"`.
- For models kimi-k2.7-code: `supportsForcedToolChoice=false`.
- For models minimax-m2.5: `thinking.effortMap={"low":"adaptive","medium":"adaptive","high":"adaptive"}`, `thinking.mode="anthropic-adaptive"`.
- Provider defaults: `whenThinking={"requiresReasoningContentForToolCalls":true,"allowsSyntheticReasoningContentForToolCalls":false,"reasoningContentField":"reasoning_content"}`.

- **API Resolution & Model ID Overrides**: `createOpenCodeApiResolution` (`packages/catalog/src/provider-models/openai-compat.ts`) resolves the model endpoint under `https://opencode.ai/inference/go`. Route pins override npm hints; `gemini-4-argon-contributor` uses `google-generative-ai` at `/v1/models/{id}:streamGenerateContent`, while MiniMax M3 and selected Qwen IDs use `openai-completions` at `/v1/chat/completions`.
- **`X-Api-Key` Auth Normalization**: In `packages/ai/src/providers/anthropic.ts`, when `model.provider === "opencode-go"`, the transport deletes auto-generated `Authorization` Bearer headers so `AnthropicMessagesClient` emits `X-Api-Key`. Bearer-only requests to OpenCode Anthropic endpoints fail with HTTP `401 Missing API key` (#6510).

### Auth & usage

- **API Key Login Flow**: Declared in `packages/catalog/src/compat/rules/auth/opencode-go.kdl` as a `login "api-key"` rule (`packages/ai/src/registry/engine/api-key.ts`). It directs the user to `https://opencode.ai/auth`, prompts for the API key, and returns the trimmed key stored under `OPENCODE_API_KEY`.
- **Spend Windows**: `opencodeGoUsageProvider` (`packages/ai/src/usage/opencode-go.ts`) polls the account endpoint `GET https://opencode.ai/zen/go/v1/usage` per stored key (Bearer + `User-Agent` + `x-opencode-session`). Bundled `/inference/go[/v1]` model URLs map back to this route; user-configured proxy URLs retain their own prefixes. The response's `rolling`, `weekly`, and `monthly` windows (`{status, percent, resetsAt}`) become percent limits with reset deadlines. Ranking uses rolling/weekly headroom; monthly is display-only because the console's "Use balance" fallback can still serve on an exhausted monthly window.
- **Account funds 402**: Go can return `402 Upstream request failed: Insufficient account funds (type=server_error)` when an account cannot fund a request. OMP treats this as an account-local usage cap and retries a stored sibling API key instead of backing off on the exhausted key (#13019).

### Catalog model handling

- **Provider entry (`opencode-go`)**: `packages/catalog/src/compat/rules/providers/opencode-go.kdl` declares default model `kimi-k2.7-code`. Environment keys: `OPENCODE_API_KEY`.
- **Discovery replacement**: Successful authoritative discovery replaces fallback provider rows rather than retaining retired seed models.
- **Authoritative Dynamic Models**: `opencodeGoModelManagerOptions` (`packages/catalog/src/provider-models/openai-compat.ts`) uses `dynamicModelsAuthoritative: true`. Successful discovery from `https://opencode.ai/inference/go/v1/models` replaces bundled provider rows rather than merging retired IDs (`model-manager.ts`); the bundled Go rows use the same inference endpoint for startup fallback.

## OpenCode Zen (`opencode-zen`)

OpenCode Zen (`opencode-zen`) is a subscription service providing access to multi-vendor AI models (Anthropic Claude, DeepSeek, MiniMax, Gemini, etc.) routed through unified proxy endpoints at `https://opencode.ai/zen`. Requests are dispatched dynamically across multiple underlying transport APIs—primarily "Anthropic Messages" (`/zen`), "OpenAI Chat Completions" (`/zen/v1`), "OpenAI Responses" (`/zen/v1`), and "Google Generative AI" (`/zen/v1`)—based on catalog resolution rules, with `claude-opus-5` designated as its default model.

### Special casings

Provider-specific overrides in `packages/catalog/src/compat/rules/providers/opencode-zen.kdl` (more-specific selectors override provider defaults):

- For class anthropic; revision >=4.0.0 <4.6.0: `thinking.efforts=["minimal","low","medium","high","xhigh"]`.
- For class deepseek: `thinking.mode="effort"`.
- For class glm: `thinking.mode="effort"`.
- For class kimi: `thinking.mode="effort"`.
- For class meta; family muse-spark: `includeEncryptedReasoning=false`, `filterReasoningHistory=true`.
- For class mimo; family v2: `thinking.mode="effort"`.
- For class minimax; family m3: `thinking.mode="effort"`.
- For class openai; revision >=5.0.0 <5.7.0: `thinking.mode="effort"`.
- For class unknown: `thinking.mode="effort"`.
- For class xai; family grok: `thinking.mode="effort"`.
- For models *plus: `thinking.efforts=["minimal","low","medium","high","xhigh"]`, `thinking.mode="budget"`.
- For models big-pickle: `thinking.efforts=["high","max"]`.
- For models glm-4*, hy*, ling-3*, nemotron*, glm-5, glm-5.1, laguna-s-2.1-free, longcat-2.0-free, north-mini-code-free, ring-2.6-1t-free: `thinking.efforts=["minimal","low","medium","high","xhigh"]`.
- For models glm-5.2: `thinking.efforts=["minimal","low","medium","high","max"]`.
- For models gpt-5.1-codex, gpt-5.1-codex-max: `thinking.efforts=["minimal","low","medium","high"]`.
- For models gpt-5.1-codex-mini: `thinking.efforts=["medium","high"]`.
- For models minimax-m2.1, minimax-m2.5, minimax-m2.7: `thinking.mode="effort"`.
- For models ox-alpha*, x-preview-f-free: `thinking.efforts=["low","high","max"]`, `thinking.requiresEffort=true`.
- For models minimax-m2.5-free: `thinking.effortMap={"low":"adaptive","medium":"adaptive","high":"adaptive"}`, `thinking.mode="anthropic-adaptive"`.
- For models qwen3.6-plus-free: `thinking.efforts=["minimal","low","medium","high"]`, `thinking.mode="effort"`.
- Provider defaults: `whenThinking={"requiresReasoningContentForToolCalls":true,"allowsSyntheticReasoningContentForToolCalls":false,"reasoningContentField":"reasoning_content"}`, `supportsContextManagement=false`.

- **Multi-API Resolution & Endpoint Wiring**: `createOpenCodeApiResolution` in `packages/catalog/src/provider-models/openai-compat.ts` resolves model transport targets via `@ai-sdk/*` npm metadata. `OPENCODE_ZEN_API_RESOLUTION` defines per-id overrides mapping `"minimax-m3"` and `"minimax-m3-free"` to `"openai-completions"` at `https://opencode.ai/zen/v1`, overriding upstream `@ai-sdk/anthropic` tags that lead to HTTP 400 errors or raw `<invoke>`/`<|minimax|>`/`<tool_call>` markup leaks (#1617).
- **Anthropic Proxy Header & Beta Handling**: In `packages/ai/src/providers/anthropic.ts`, `opencode-zen` deletes default `Authorization` headers (`delete defaultHeaders.Authorization`) and supplies `apiKey` to emit `X-Api-Key` headers. Thinking requests on `opencode-zen` suppress the `context_management_20251015` beta header and body field (`context_management`) because the Zen Anthropic proxy rejects unrecognized fields with `400 Extra inputs are not permitted` (#6510).

### Auth & usage

- **Interactive CLI Login Flow**: Declared in `packages/catalog/src/compat/rules/auth/opencode-zen.kdl` as a `login "api-key"` rule (`packages/ai/src/registry/engine/api-key.ts`): it opens `https://opencode.ai/auth` in the browser and prompts the user to paste their API key.
- **Wire Authentication**: Credentials across both Anthropic and OpenAI-compatible protocol endpoints are passed via `X-Api-Key` headers rather than standard Bearer tokens.
- **Free tier is OpenCode-app-only**: Zen answers free models (`big-pickle`, `*-free`, `*-contributor-free`) from any other client with `403 FreeTierError` ("OpenCode's free tier can only be used from within OpenCode"). `AIError.isOpenCodeFreeTierGateMessage` keeps that refusal out of credential refresh and rotation, so it never blocks a key that still serves paid Zen models, and `formatMessage` prefixes an explanation pointing at `/model` (#12306).

### Catalog model handling

- **Provider entry (`opencode-zen`)**: `packages/catalog/src/compat/rules/providers/opencode-zen.kdl` declares default model `claude-opus-5`. Environment keys: `OPENCODE_API_KEY`.
- **Discovery replacement**: Successful authoritative discovery replaces fallback provider rows rather than retaining retired seed models.
- **Dynamic Discovery & Base URL Normalization**: `opencodeZenModelManagerOptions` invokes `openCodeModelManagerOptions("opencode-zen", config)`, fetching dynamic OpenAI-compatible models from `https://opencode.ai/zen/v1/models` (`discoveryBaseUrl`). Models are mapped to positive `contextWindow` (`context_length`) and `maxTokens` (`max_completion_tokens`), with base URLs normalized per API type (`openCodeBaseUrlForApi` / `normalizeOpenCodeBasePath`).
- **Zen vs Go Differences**:
   - **Base URL Root**: Zen uses base path `https://opencode.ai/zen` (completions at `/zen/v1`), whereas OpenCode Go (`opencode-go`) targets `https://opencode.ai/zen/go` (completions at `/zen/go/v1`).
   - **Default Models**: Zen defaults to `claude-opus-5`; Go defaults to `kimi-k2.7-code`.
   - **API Resolution Overrides**: Zen (`OPENCODE_ZEN_API_RESOLUTION`) overrides `"minimax-m3"` and `"minimax-m3-free"` to `"openai-completions"`. Go (`OPENCODE_GO_API_RESOLUTION`) overrides `"minimax-m2.7"`, `"minimax-m3"`, `"minimax-m3-free"`, `"qwen3.5-plus"`, and `"qwen3.6-plus"` to `"openai-completions"` to prevent gateway 404s or XML markup leaks (#887, #1617).
   - **Model Aliasing**: Zen includes the `big-pickle` alias (DeepSeek reasoning), which is uniquely detected through the reviewed taxonomy override for DeepSeek compat policy application.

## OpenRouter (`openrouter`)

OpenRouter is a unified multi-provider routing gateway serving hundreds of third-party models over OpenAI-compatible interfaces. Requests execute using the pseudo-API `openrouter`, dispatching by default to the OpenAI Responses transport or falling back to OpenAI Chat Completions based on environment configuration.

### Special casings

Provider-specific overrides in `packages/catalog/src/compat/rules/providers/openrouter.kdl` (more-specific selectors override provider defaults):

- For class anthropic: `retryWithoutStrictOnGrammarError=true`.
- For class meta; family muse-spark: `filterReasoningHistory=true`, `allowsSyntheticReasoningContentForToolCalls=false`.
- For class minimax; family m3: `thinking.efforts=["minimal","low","medium","high"]`.
- For class openai; family o-series: `thinking.efforts=["minimal","low","medium","high"]`.
- For class stepfun; family step: `thinking.efforts=["minimal","low","medium","high"]`.
- For class unknown: `thinking.efforts=["minimal","low","medium","high"]`.
- For models *thinking-2507, *thinking:free, arcee-ai/trinity-large-thinking, nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free: `thinking.requiresEffort=true`.
- For models deepseek/deepseek-chat-v3.1, deepseek/deepseek-v4-pro: `thinking.efforts=["high"]`.
- For models openai/gpt-5.1-codex-mini: `thinking.efforts=["medium","high"]`.
- For models openai/o1:batch, openai/o3:batch: `thinking.efforts=["minimal","low","medium","high"]`, `thinking.requiresEffort=true`.
- For models qwen/qwen3-coder: `thinkingFormat="openrouter"`.
- For models z*5, z-ai/glm-4.6*, z-ai/glm-4.7*, amazon/nova-2-lite-v1, baidu/ernie-4.5-vl-28b-a3b, cohere/north-mini-code:free, minimax/minimax-m1, nvidia/llama-3.3-nemotron-super-49b-v1.5, openai/gpt-5.1-codex, openai/gpt-5.1-codex-max, openai/gpt-chat-latest, z-ai/glm-4.5v, z-ai/glm-5.1: `thinking.efforts=["minimal","low","medium","high"]`.
- For models z-ai/glm-5.2*: `thinking.efforts=["minimal","low","medium","high","xhigh"]`.
- Provider defaults: `wireModelIdMode="openrouter"`, `supportsStrictMode=true`, `thinkingFormat="openrouter"`, `thinking.mode="effort"`.

- **Routing Variant Transformation (`:nitro` / `:floor`)**: Options specifying `openrouterVariant` (`"nitro"`, `"floor"`, `"online"`, `"exacto"`, `"extended"`) map through `applyOpenRouterRoutingVariant` (`packages/ai/src/providers/openai-shared.ts`). The variant suffix (`:<variant>`) is appended to `model.id` at request time unless a colon already exists after the final slash (`lastColon > lastSlash`), preserving explicit user or catalog variant overrides.
- **Provider Order & Exclusion Preferences**: `applyOpenAIGatewayRouting` in `packages/ai/src/providers/openai-shared.ts` injects catalog `openRouterRouting` preferences (`OpenRouterRouting` interface with `only?: string[]` and `order?: string[]`) into the top-level `provider` request parameter when `compat.isOpenRouterHost` is true.
- **Anthropic `cache_control` Breakpoints**: The resolved compat field `cacheControlFormat === "anthropic"` (baseline: OpenRouter host + Anthropic model class) selects the Anthropic cache-marker dialect. On the Chat Completions wire, `applyOpenAIChatCompletionsPromptCachePolicy` (`openai-completions.ts`) attaches `cache_control: { type: "ephemeral" }` to the last non-empty text part of the latest message. On the Responses wire, `applyOpenAIResponsesPromptCachePolicy` (`openai-responses.ts`) sets `params.cache_control = cacheRetention === "long" ? { type: "ephemeral", ttl: "1h" } : { type: "ephemeral" }`.
- **Catalog Default Max-Tokens Omission**: `resolveOpenAIOutputTokenParam` in `packages/ai/src/providers/openai-shared.ts` omits default output token limits (`max_tokens`, `max_completion_tokens`, `max_output_tokens`) when `isOpenRouterHost` is true and `maxTokensExplicit` is false. This prevents OpenRouter from filtering out upstreams whose advertised output ceiling is below catalog maximums when executing `provider.order` / `only` fallbacks; explicitly specified caller `maxTokens` are retained.
- **Custom Request Headers**: `getOpenRouterHeaders` in `packages/ai/src/utils/openrouter-headers.ts` attaches `User-Agent: omp/<ver>`, `HTTP-Referer: https://linxira-os.github.io/zeta/`, `X-OpenRouter-Title: omp`, `X-OpenRouter-Categories: cli-agent`, `X-OpenRouter-Cache: true`, and `X-OpenRouter-Cache-TTL: 3600` to all requests for edge response caching.

### Auth & usage

- **Auth Key Validation via `/api/v1/auth/key`**: Declared in `packages/catalog/src/compat/rules/auth/openrouter.kdl` as a `login "oauth-code"` rule (`packages/ai/src/registry/engine/oauth-code.ts`) with `paste-key` validation targeted at `https://openrouter.ai/api/v1/auth/key`. Public `/api/v1/models` returns HTTP 200 for unauthenticated requests, so `/api/v1/auth/key` is used as the canonical identity check (returning 200 for valid keys, 401 otherwise). Key resolution checks `OPENROUTER_API_KEY` via `getEnvApiKey` in `packages/ai/src/stream.ts`.
- **Authoritative Reported Cost Reconciling**: `applyProviderReportedCost` in `packages/ai/src/providers/openai-shared.ts` extracts `rawUsage.cost` echoed by OpenRouter and ClinePass. If estimated token cost is finite and positive, input, output, cache-read, and cache-write costs are scaled by `reportedCost / estimatedCost` to match the exact billable total; otherwise, `usage.cost.input` is assigned the reported cost directly.

### Catalog model handling

- **Provider entry (`openrouter`)**: `packages/catalog/src/compat/rules/providers/openrouter.kdl` declares default model `openai/gpt-5.5`. Environment keys: `OPENROUTER_API_KEY`.
- **Authored seeds**: `~typesafe/jev-latest`, `typesafe/jev-1.14`, `openai/whisper-1`, `openai/whisper-large-v3`, `openai/gpt-4o-transcribe`, `microsoft/mai-transcribe-1.5`, `microsoft/mai-transcribe-2`, `openai/gpt-transcribe`, `openai/whisper-large-v3-turbo`, `nvidia/nemotron-3.5-transcribe`, `elevenlabs/scribe-v2`, `assemblyai/universal-3-6-pro`, `deepgram/nova-3`, `qwen/qwen3-asr-1.7b`, `x-ai/grok-stt-2.0`, `cohere/rerank-v3.5`, `openai/text-embedding-3-small`, `qwen/qwen3-embedding-8b`, `google/veo-3.1`, `minimax/hailuo-3`, `alibaba/wan-2.7`; bundle policy `always`. Limits, capabilities, and prices are authored alongside these rows.
- **Dynamic Discovery & Filter**: `openrouterModelManagerOptions` in `packages/catalog/src/provider-models/openai-compat.ts` queries `https://openrouter.ai/api/v1/models` using `fetchOpenAICompatibleModels` with `api: "openrouter"`. Cache entries are partitioned under `resolveModelCacheProviderId("openrouter", { apiKey, baseUrl })`, which hashes the key and base URL (`openrouter` is in `CREDENTIAL_SCOPED_MODEL_CACHE_PROVIDERS`), so a keyless or wider-key roster is never served to a guardrailed key. Discovered models are filtered to entries specifying `supported_parameters.includes("tools")`.
- **Guardrail-scoped roster**: with a key, `/models` returns only the models the key's workspace guardrails allow (model and provider allow-lists); without one it returns the public roster. Chat discovery is therefore authoritative (`dynamic-models-authoritative`): a successful fetch replaces bundled chat rows, so `/model` never lists models the workspace blocks. A failed chat listing returns no discovery result, so a media-only success cannot prune the chat roster. The `/images/models`, `/videos/models`, and `/embeddings/models` listings ignore guardrails (verified 2026-11-12), so blocked non-chat models can still appear.
- **Speech rosters are seeded, not discovered**: `/models` lists transcription (`audio->transcription`) and TTS (`text->speech`) rows only under `?output_modalities=all`, so the bundled STT rows come from the authored seed. OpenRouter's `/audio/speech` speaks the `openai-speech` wire, but every TTS upstream rejects a request without an explicit model-specific `voice` (400 "An explicit voice is required for this TTS provider.") and each accepts only some formats (e.g. Gemini TTS: `pcm`/`wav`; ElevenLabs, Kokoro, Grok, MAI-Voice: `mp3`/`pcm`). The `tts` tool omits `voice` by default, so no OpenRouter TTS rows are seeded.
- **Spec Mapping**: `openrouterModelManagerOptions` maps `modality` (`text`/`image`), pricing per million tokens (`prompt`, `completion`, `input_cache_read`, `input_cache_write`), `context_length`, `top_provider.max_completion_tokens`, and reasoning effort ladders via `mapOpenRouterThinking`.

## Qianfan (`qianfan`)

Qianfan (Baidu Cloud) provides access to Baidu's hosted model family via an OpenAI-compatible v2 API using the OpenAI Chat Completions transport. Entry points include `packages/catalog/src/compat/rules/auth/qianfan.kdl` for auth policy and API key authentication, `packages/catalog/src/compat/rules/providers/qianfan.kdl` (compiled provider entry) for catalog registration, and `packages/catalog/src/provider-models/openai-compat.ts` (`qianfanModelManagerOptions`) for model manager options.

### Special casings

- Nothing beyond the OpenAI Chat Completions pipeline.

### Auth & usage

- **API Key Authentication & Validation**: Authenticates via `QIANFAN_API_KEY` or stored credentials using API keys with format `bce-v3/ALTAK-...` obtained from `https://console.bce.baidu.com/qianfan/ais/console/apiKey`. The CLI login flow is declared in `packages/catalog/src/compat/rules/auth/qianfan.kdl` as a `login "api-key"` rule (`packages/ai/src/registry/engine/api-key.ts`), validating credentials by issuing a chat completion request (`validate "chat-completions"`) to `https://qianfan.baidubce.com/v2` with `deepseek-v3.2`.
- **Usage & Quotas**: Standard OpenAI Chat Completions token usage tracking (`input`, `output`, `reasoning`) and HTTP status code error handling apply.

### Catalog model handling

- **Provider entry (`qianfan`)**: `packages/catalog/src/compat/rules/providers/qianfan.kdl` declares default model `deepseek-v3.2`. Environment keys: `QIANFAN_API_KEY`.
- **Model Options**: `qianfanModelManagerOptions` (`packages/catalog/src/provider-models/openai-compat.ts`) constructs `openai-completions` options bound to `https://qianfan.baidubce.com/v2` via `createSimpleOpenAICompletionsOptions`.
- **Bundled Models**: Static model specifications in `packages/catalog/src/models.json` define Qianfan models (e.g. `deepseek-v3.2` with `reasoning: true` and `baseUrl: "https://qianfan.baidubce.com/v2"`).

## Otari (`otari`)

Otari is an AI gateway and control plane that routes requests to upstream model providers on a workspace's behalf over an OpenAI-compatible Chat Completions interface at `https://api.otari.ai/api/v1`.

### Special casings

- **Workspace-scoped roster**: a workspace enables upstream providers and models in Otari, so the catalog is per-credential and dynamic. Nothing is bundled — the provider is registered in `CREDENTIAL_SCOPED_PROVIDERS` (`packages/catalog/scripts/generate-models.ts`), so catalog generation never fetches or commits one workspace's roster. Runtime discovery is authoritative (`dynamic-models-authoritative`): a successful key-scoped `/models` fetch is the whole catalog and prunes whatever the workspace has since disabled.
- **Live row ownership**: `/models` rows are OpenRouter-style: `supported_parameters` (contains `reasoning` for reasoning models), `architecture.input_modalities` / `output_modalities`, context and output caps, and per-million USD pricing (`input_price_per_million`, `output_price_per_million`, optional `cache_read_price_per_million` / `cache_write_price_per_million`). With no bundled reference to merge from, the live row owns every capability field (`otariModelManagerOptions` in `packages/catalog/src/provider-models/openai-compat.ts`). Rows the gateway has no models.dev metadata for omit `supported_parameters` and `architecture` and map as text-only, non-reasoning, with unknown limits.
- **Non-chat rows**: the roster lists every model a workspace enables, including embedding, rerank, speech, image, and realtime models. Rows whose `architecture.output_modalities` contain no `text` are dropped in the mapper; metadata-less non-chat rows are dropped by `exclude-models provider="otari"` in `runtime/behavior.kdl`.
- **No `developer` role**: Otari forwards through any-llm to the upstream, and some upstreams reject the `developer` role (`anthropic/` rows answer 400), so `supports-developer-role #false` sends instructions as `system`. `store`, `max_completion_tokens`, tool calls, and `reasoning_effort` (`minimal`..`xhigh`) pass through; the gateway maps effort to each upstream's own control.
- **No stable default**: because the roster depends on the workspace, no model id is guaranteed to be enabled for every token, and `/models` marks no workspace default. `default-model` (`deepseek/deepseek-v4.1-flash`, the example selector in Otari's `/models` API docs) is a placeholder that only ranks already-available models and never fabricates a row; when the workspace does not enable it, the resolver falls back to the first available model.

### Auth & usage

- **Interactive login**: declared in `packages/catalog/src/compat/rules/auth/otari.kdl` (`login "custom" hook="otari"`) and implemented in `packages/ai/src/registry/oauth/otari.ts` (`loginOtari`). Hosted workspaces are region-local and a key only authenticates in its own region, so login first prompts for the region (1=US `https://api.otari.ai/api/v1`, default; 2=EU `https://eu.api.otari.ai/api/v1`; 3=Custom API root), then validates the pasted key against that endpoint's `/models`, which answers 401 both without a key and with a rejected one (verified 2026-11-02), so the probe bills nothing. When `OTARI_BASE_URL` is set, login validates against it, skips the region prompt, and stores a plain key, so the env keeps driving discovery and requests.
- **Stored compound credentials**: a US login stores the plain key; any other endpoint stores `{ token, baseUrl }` (`serializeOtariCredential` / `parseOtariCredential` in `packages/catalog/src/wire/otari.ts`). The stored `baseUrl` wins over a `models.yml` `baseUrl` override and `OTARI_BASE_URL` for discovery (`otariModelManagerOptions`) and requests (`resolveOpenAIRequestSetup`), so a key is never sent to a region that would reject it. Environment key: `OTARI_API_KEY` (plain key).
- Self-hosted deployments either pick Custom at login or set `OTARI_BASE_URL` to the deployment's API root (`https://host.example.com/api/v1`), which redirects login, discovery, and requests for credentials that store no `baseUrl`.
- **Cache scope**: the model cache namespace hashes the API key and base URL (`resolveModelCacheProviderId`, `otari` is in `CREDENTIAL_SCOPED_MODEL_CACHE_PROVIDERS`), so a second workspace or deployment never reads another's cached roster.

## Qwen Portal (`qwen-portal`)

Qwen Portal provides access to Qwen hosted models via an OpenAI-compatible endpoint at `https://portal.qwen.ai/v1`. It uses the OpenAI Chat Completions transport for model execution and tool calling.

### Special casings

- **System message restriction**: Host matching (`qwenPortal` in `packages/catalog/src/hosts.ts`, matching `portal.qwen.ai`) sets `supportsMultipleSystemMessagesDefault = false` (`packages/catalog/src/compat/resolve.ts`). This forces multi-system message blocks to be coalesced into a single block to prevent 500 internal server errors triggered by the default Qwen chat template.

### Auth & usage

- **Environment variables**: Automatically resolves credentials from `QWEN_OAUTH_TOKEN` or `QWEN_PORTAL_API_KEY` (`packages/catalog/src/compat/rules/providers/qwen-portal.kdl:385`).
- **Interactive login**: Declared in `packages/catalog/src/compat/rules/auth/qwen-portal.kdl` as a `login "api-key"` rule (`packages/ai/src/registry/engine/api-key.ts`), guiding users to copy a token or API key from `https://chat.qwen.ai` and prompting for input.
- **Credential validation**: Validates input tokens against `https://portal.qwen.ai/v1` using `validate "chat-completions"` in `packages/catalog/src/compat/rules/auth/qwen-portal.kdl` targeting the `coder-model`.
- **Usage tracking**: No dedicated usage reporting module exists under `packages/ai/src/usage/`.

### Catalog model handling

- **Provider entry (`qwen-portal`)**: `packages/catalog/src/compat/rules/providers/qwen-portal.kdl` declares default model `coder-model`. Environment keys: `QWEN_OAUTH_TOKEN`, `QWEN_PORTAL_API_KEY`.
- **Catalog configuration**: Registered in `descriptors.ts` with default model `coder-model`, discovery label `"Qwen Portal"`, and `oauthProvider: "qwen-portal"`.

## Sakana AI (`sakana`)

Sakana AI provides reasoning models from the Fugu model family hosted via `api.sakana.ai`.
Requests are routed through the stateful OpenAI Responses transport (`api: "openai-responses"`).

### Special casings

- **Base URL Normalization & Overrides**: `resolveSakanaRequestBaseUrl` in `packages/ai/src/providers/openai-shared.ts`
  and `normalizeSakanaBaseUrl` in `packages/catalog/src/provider-models/openai-compat.ts` resolve base URL overrides
  from `SAKANA_BASE_URL` or fallback `FUGU_BASE_URL`. Base URLs are normalized to remove trailing slashes and ensure
  a `/v1` path suffix, falling back to `https://api.sakana.ai/v1`.

### Auth & usage

- **API Key Resolution**: Environment variable discovery checks `SAKANA_API_KEY` first, then falls back to `FUGU_API_KEY`
  (configured in descriptor `packages/catalog/src/compat/rules/providers/sakana.kdl`).
- **Interactive Login**: Declared in `packages/catalog/src/compat/rules/auth/sakana.kdl` as a `login "api-key"` rule (`packages/ai/src/registry/engine/api-key.ts`), directing users
  to the Sakana AI console (`https://console.sakana.ai/api-keys`), validating credentials against `https://api.sakana.ai/v1/models`.

### Catalog model handling

- **Provider entry (`sakana`)**: `packages/catalog/src/compat/rules/providers/sakana.kdl` declares default model `fugu`. Environment keys: `SAKANA_API_KEY`, `FUGU_API_KEY`.
- **Discovery replacement**: Successful authoritative discovery replaces fallback provider rows rather than retaining retired seed models.
- **Authored seeds**: `fugu`, `fugu-ultra`, `fugu-ultra-20260615`; bundle policy `fallback`. Limits, capabilities, and prices are authored alongside these rows.
- **Dynamic Model Manager**: `sakanaModelManagerOptions` marks live `/models` discovery as authoritative
  (`dynamicModelsAuthoritative: true`) and purges stale cached model rows on seed changes via `dropCachedModelIdsOnStaticMismatch`.

## SambaNova (`sambanova`)

SambaNova Cloud serves open-weight models through the OpenAI Chat Completions transport at `https://api.sambanova.ai/v1`.

### Special casings

- **Thinking wire format**: `packages/catalog/src/compat/rules/providers/sambanova.kdl` sends `reasoning_effort` (low/medium/high) for gpt-oss and MiniMax M3. DeepSeek V3.1+ and Gemma 4 think only when `chat_template_kwargs.enable_thinking` is set, so they use the `qwen-chat-template` format with a single on-rung.
- **Gemma 4 image input**: the same rule file declares `text` + `image` input for Gemma 4 and newer; `/v1/models` reports no modalities.

### Auth & usage

- **API Key Login**: `packages/catalog/src/compat/rules/auth/sambanova.kdl` declares a `login "api-key"` rule pointing at `https://cloud.sambanova.ai/apis` and validates the key against `https://api.sambanova.ai/v1/models`. Environment key: `SAMBANOVA_API_KEY`.

### Catalog model handling

- **Discovery**: `sambanovaModelManagerOptions` (`packages/catalog/src/provider-models/openai-compat.ts`) fetches `/v1/models` when a key is configured. The live roster is authoritative for models and prices (`dynamicModelsAuthoritative`, `dynamicCostAuthoritative`). Per-token USD price strings become per-million rates; an unreadable card is marked `unknown` instead of free.
- **Roster exclusions**: embedding, Whisper/audio, and CLIP SKUs are dropped through the `exclude-models provider="sambanova"` rule in `runtime/behavior.kdl`.
- **Authored seed**: `gpt-oss-120b` with its published $0.22 / $0.59 per 1M rate card; bundle policy `fallback`. It keeps the provider visible in `/model` before login and is replaced by the first live roster. SambaNova is credential-scoped in `generate-models.ts`, so the bundle never carries a generator account's roster.

## SiliconFlow (`siliconflow`)

SiliconFlow is a high-performance AI inference platform providing access to open-source models (such as DeepSeek and GLM). It uses the OpenAI Chat Completions transport (`https://api.siliconflow.com/v1` for global, `https://api.siliconflow.cn/v1` for China region).

### Special casings

- **Runtime Metadata Hydration & Fallbacks**: `loadSiliconFlowModelsDevReferences` queries models.dev with a 5,000ms timeout (`SILICONFLOW_MODELS_DEV_REFERENCE_TIMEOUT_MS`). Missing models fall back to canonical bundled specs (`resolveModelReference`) to infer context window, max tokens, and reasoning capabilities while excluding pricing.

### Auth & usage

- **API Key Login**: Authenticates via API key stored in `SILICONFLOW_API_KEY` (or `SILICONFLOW_CN_API_KEY` for `siliconflow-cn`). Interactively declared in `packages/catalog/src/compat/rules/auth/siliconflow.kdl` and `siliconflow-cn.kdl` as `login "api-key"` rules (`packages/ai/src/registry/engine/api-key.ts`).
- **Endpoint Validation**: Credentials are validated during login via a `models-endpoint` request to `https://api.siliconflow.com/v1/models` (`https://api.siliconflow.cn/v1/models`).
- **Console URLs**: Key creation instructions point to `https://cloud.siliconflow.com/account/ak` (`https://cloud.siliconflow.cn/account/ak` for China region).

### Catalog model handling

- **Provider entry (`siliconflow`)**: `packages/catalog/src/compat/rules/providers/siliconflow.kdl` declares default model `zai-org/GLM-5.1`. Environment keys: `SILICONFLOW_API_KEY`.
- **Discovery replacement**: Successful authoritative discovery replaces fallback provider rows rather than retaining retired seed models.
- **Manager Construction**: `siliconflowModelManagerOptions` and `siliconflowCnModelManagerOptions` in `packages/catalog/src/provider-models/openai-compat.ts` construct dynamic OpenAI-compatible model managers via `createSiliconFlowModelManagerOptions`.
- **Dynamic Model Discovery**: When an API key is available, `fetchDynamicModels` calls `fetchOpenAICompatibleModels` to fetch live models from `/v1/models`, joining models.dev pricing/limits (`mapWithBundledReference`) or canonical fallback references.

## SiliconFlow (China) (`siliconflow-cn`)

SiliconFlow (China) is the domestic China deployment of SiliconFlow's AI model platform, offering OpenAI-compatible LLM inference for open-weight models tailored for regional availability. It uses the OpenAI Chat Completions transport (`openai-completions`) with base URL `https://api.siliconflow.cn/v1`.

### Special casings

- **Endpoint Differences**: Uses `https://api.siliconflow.cn/v1` for model endpoints in `siliconflowCnModelManagerOptions` (`packages/catalog/src/provider-models/openai-compat.ts`), distinct from global `siliconflow` (`https://api.siliconflow.com/v1`).
- **Non-Chat Model Filtering**: Model discovery excludes non-chat model IDs (embedding, reranker, image, TTS, audio, and video models containing tokens such as `bge-`, `bce-`, `stable-diffusion`, `flux`, `kolors`, `sensevoice`, `cosyvoice`, `fish-speech`, `wan2`, etc.) via `isLikelySiliconFlowChatModelId` in `packages/catalog/src/provider-models/openai-compat.ts`.
- **Bundled Upstream Reference Fallback**: Models absent from models.dev recover intrinsic capabilities (`reasoning`, `input`), context window, and max output tokens from bundled upstream model reference definitions (`getBundledModelReferenceIndex`), while provider-specific pricing is omitted.

### Auth & usage

- **Environment Variable**: Authenticates via `SILICONFLOW_CN_API_KEY` configured in descriptor `envVars` (`packages/catalog/src/compat/rules/providers/siliconflow-cn.kdl`), separate from global `SILICONFLOW_API_KEY`.
- **API Key Login**: Declared in `packages/catalog/src/compat/rules/auth/siliconflow-cn.kdl` as a `login "api-key"` rule (`packages/ai/src/registry/engine/api-key.ts`) with management console URL `https://cloud.siliconflow.cn/account/ak` and validation endpoint `https://api.siliconflow.cn/v1/models`.
- **No Usage Tracking**: No dedicated quota or usage resolution module is present under `packages/ai/src/usage/`.

### Catalog model handling

- **Provider entry (`siliconflow-cn`)**: `packages/catalog/src/compat/rules/providers/siliconflow-cn.kdl` declares default model `deepseek-ai/DeepSeek-V4-Pro`. Environment keys: `SILICONFLOW_CN_API_KEY`.
- **Discovery replacement**: Successful authoritative discovery replaces fallback provider rows rather than retaining retired seed models.
- **Dynamic-Only Model Discovery**: Deliberately omitted from `MODELS_DEV_PROVIDER_DESCRIPTORS` and static catalog generation (`scripts/generate-models.ts`), fetching available chat models live from `https://api.siliconflow.cn/v1/models`.
- **Runtime Reference Hydration**: Live discovered models are cross-referenced with models.dev catalog entries (`SILICONFLOW_MODELS_DEV_DESCRIPTORS`) with a 5-second timeout (`SILICONFLOW_MODELS_DEV_REFERENCE_TIMEOUT_MS`) in `loadSiliconFlowModelsDevReferences` (`packages/catalog/src/provider-models/openai-compat.ts`) to hydrate pricing and limit metadata.

## StepFun (`stepfun`)

StepFun is the OpenAI-compatible Open Platform endpoint at `https://api.stepfun.ai/v1` serving StepFun's own chat models (`step-5` (GA default), legacy `step-5-preview`, `step-3.7-flash`, `step-3.5-flash`, `step-3.5-flash-2603`). These are text-output chat LLMs; the multimodal rows accept video as an input modality and are not `kind: video` video-generation runners. It uses the OpenAI Chat Completions transport (`openai-completions`). StepFun's China deployment (`api.stepfun.com`) and Step Plan subscription endpoints (`/step_plan/v1`) are separate deployments whose API keys are not interchangeable with `.ai` keys.

### Special casings

- **`max_tokens` Only**: The provider rule sets `max-tokens-field "max_tokens"` in `packages/catalog/src/compat/rules/providers/stepfun.kdl`. StepFun documents `max_tokens` (default `INF`) and never the `max_completion_tokens` spelling the OpenAI baseline assumes, which the endpoint silently ignores — output budgets would go unlimited.
- **Provider-Owned Effort Ladder**: The same rule file assigns a three-tier `thinking-efforts "low" "medium" "high"` fallback for the `stepfun` class/`step` family; the authored `step-5` row declares its own five-tier ladder (`low`/`medium`/`high`/`xhigh`/`max`) from the Step 5 model card, and discovery maps an advertised `reasoning_effort_support_list` verbatim. The census ladder for this class spans `minimal`…`xhigh` because relay hosts (OpenRouter, NanoGPT, NVIDIA, ZenMux) advertise those tiers; StepFun's own API rejects `minimal`, so the provider scope overrides the relay default.
- **`reasoning_content` Reasoning Field**: Reasoning streams arrive as `reasoning_content` deltas (StepFun's `reasoning_format: "general"` default returns a `reasoning` field, and both are parsed), handled by the generic dispatch in `packages/ai/src/providers/openai-completions.ts`.
- **Non-Chat Roster Filtering**: `/v1/models` interleaves StepAudio (ASR/TTS/realtime/gen), image-generation, and web search (`dr-search-api`) SKUs with the chat models. `isStepfunChatModelId` in `packages/catalog/src/provider-models/openai-compat.ts` drops them using the `exclude-models provider="stepfun"` policy in `packages/catalog/src/compat/rules/runtime/behavior.kdl`.
- **No Cross-Host Limit Backfill**: The provider entry sets `skip-cross-provider-reference-fills #true` so the generator never copies relay-host output ceilings (e.g. the 256K figures on NanoGPT/Hugging Face rows) onto first-party rows where StepFun publishes no cap.

### Auth & usage

- **Environment Variable**: Authenticates via `STEPFUN_API_KEY` (provider entry in `packages/catalog/src/compat/rules/providers/stepfun.kdl`). Keys are region-scoped: `.ai` keys work against `api.stepfun.ai`, `.com` keys against `api.stepfun.com`.
- **API Key Login**: Declared in `packages/catalog/src/compat/rules/auth/stepfun.kdl` as a `login "api-key"` rule (`packages/ai/src/registry/engine/api-key.ts`) with console URL `https://platform.stepfun.ai/interface-key` and chat-completions validation model `step-5`.
- **No Usage Tracking**: No dedicated quota or usage resolution module is present under `packages/ai/src/usage/`; prompt caching is billed by StepFun as the cache-miss input rate, so rows carry `cacheWrite: 0`.

### Catalog model handling

- **Provider entry (`stepfun`)**: `packages/catalog/src/compat/rules/providers/stepfun.kdl` declares default model `step-5`. Environment keys: `STEPFUN_API_KEY`.
- **Discovery replacement**: Successful authoritative discovery replaces fallback provider rows rather than retaining retired seed models.
- **Authored seeds**: `step-5`, `step-5-preview` (legacy), `step-3.7-flash`, `step-3.5-flash`, `step-3.5-flash-2603`; bundle policy `always`. Limits, capabilities, and prices are authored alongside these rows: Step 5/preview use 1M context, 64K maximum output, and StepFun's published `$1.00` input / `$0.10` cache-hit / `$2.70` output prices.
- **Live Discovery**: `stepfunModelManagerOptions` in `packages/catalog/src/provider-models/openai-compat.ts` treats a successful `/v1/models` snapshot as authoritative (`dynamicModelsAuthoritative`): it replaces the seed rows, hydrated by `mapWithBundledReference`, so retired models leave the picker and models StepFun ships later become selectable without an omp release.

## Synthetic (`synthetic`)

Synthetic is an AI platform offering dual API format support for its models, exposing both OpenAI-compatible (`https://api.synthetic.new/openai/v1/chat/completions`) and Anthropic-compatible (`https://api.synthetic.new/anthropic/v1/messages`) endpoints. Calls default to the `OpenAI Chat Completions` transport, but can switch dynamically to the `Anthropic Messages` transport when configured.

### Special casings

- **Dual API Surface**: `streamSynthetic` (`packages/ai/src/providers/synthetic.ts`) utilizes `streamOpenAIAnthropicShim` (`packages/ai/src/providers/openai-anthropic-shim.ts`) to wrap both OpenAI completions and Anthropic messages endpoints. The API format is selectable via the request's `syntheticApiFormat` option (`"openai"` | `"anthropic"`), defaulting to `"openai"`.
- **Dispatch**: `streamSimple` routes Synthetic through `streamSynthetic`, which delegates API-format conversion to `streamOpenAIAnthropicShim`.
- **Dynamic Reasoning & Features**: In `packages/catalog/src/provider-models/openai-compat.ts`, `syntheticModelManagerOptions` maps dynamic model entries from `GET /openai/v1/models`. It checks `supported_features` for `"reasoning"` and parses wire effort tiers (e.g. `reasoning_parameters.efforts`) to construct `thinking` options and set the `reasoning` flag appropriately.

### Auth & usage

- **Authentication**: Key-based auth using `SYNTHETIC_API_KEY` (`packages/catalog/src/compat/rules/auth/synthetic.kdl`). Validated via a `login "api-key"` rule (`packages/ai/src/registry/engine/api-key.ts`) against `GET https://api.synthetic.new/openai/v1/models`.
- **Usage & Quota Polling**: `syntheticUsageProvider` (`packages/ai/src/usage/synthetic.ts`) polls `GET https://api.synthetic.new/v2/quotas` with the bearer API key. It reports only `planWeeklyLimit`: weekly credit usage derived from the authoritative `percentRemaining`, plus incremental regeneration metadata (`nextRegenAt`, `nextRegenPercent`). The limit keeps the stable `synthetic:usd:7d` id so usage history survives parser changes. Payloads without a usable `planWeeklyLimit` produce no report.

### Catalog model handling

- **Provider entry (`synthetic`)**: `packages/catalog/src/compat/rules/providers/synthetic.kdl` declares default model `hf:zai-org/GLM-5.3-Flash`. Environment keys: `SYNTHETIC_API_KEY`.
- **Discovery replacement**: Successful authoritative discovery replaces fallback provider rows rather than retaining retired seed models.
- Default model: `hf:zai-org/GLM-5.3-Flash` (`packages/catalog/src/compat/rules/providers/synthetic.kdl`).
- `dynamicModelsAuthoritative: true`: Models are fetched dynamically via `syntheticModelManagerOptions` (`packages/catalog/src/provider-models/openai-compat.ts`).
- Modalities and Vision: `input` modalities (`"text"`, `"image"`) are dynamically resolved from `input_modalities`, `supports_vision`, or fallback reference specs.
- Capabilities Filter: `supported_features` strictly bounds tool support; if present without `"tools"`, tool calling is disabled for that model.

## Together (`together`)

Together is a cloud inference provider offering access to various open-source and proprietary foundation models via an OpenAI Chat Completions-compatible API.

### Special casings

Provider-specific overrides in `packages/catalog/src/compat/rules/providers/together.kdl` (more-specific selectors override provider defaults):

- For class unknown: `thinking.efforts=["minimal","low","medium","high","xhigh"]`.
- For models deepseek-ai/DeepSeek-V3-1: `requiresReasoningContentForAllAssistantTurns=true`.
- For models zai-org/GLM-4.7, zai-org/GLM-5, zai-org/GLM-5.1: `thinking.efforts=["minimal","low","medium","high","xhigh"]`.
- For models zai-org/GLM-5.2: `thinking.efforts=["minimal","low","medium","high","max"]`.
- Provider defaults: `supportsStrictMode=true`, `thinking.mode="effort"`.

### Auth & usage

- **API Key Auth**: Authenticates using the `TOGETHER_API_KEY` environment variable or API key input during `pi-ai login together`.
- **Validation**: Validates keys in `packages/catalog/src/compat/rules/auth/together.kdl` as a `login "api-key"` rule (`packages/ai/src/registry/engine/api-key.ts`) against `https://api.together.xyz/v1/models`.
- **API Base URL**: `https://api.together.xyz/v1`.

### Catalog model handling

- **Provider entry (`together`)**: `packages/catalog/src/compat/rules/providers/together.kdl` declares default model `moonshotai/Kimi-K2.7-Code`. Environment keys: `TOGETHER_API_KEY`.
- **Catalog Source**: Models generated via `models.dev` descriptor using key `togetherai` mapping to provider `together` at `https://api.together.xyz/v1` (`packages/catalog/src/provider-models/openai-compat.ts`).
- **Host Matching**: Listed in `packages/catalog/src/hosts.ts` matching host URL markers `api.together.xyz` and registered in `priority.ts` identity mapping.
