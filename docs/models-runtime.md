# Model Runtime: Discovery, Auth, and Resolution

Back to [models](./models.md).

## Runtime discovery integration

### Implicit Ollama discovery

If `ollama` is not explicitly configured, registry adds an implicit discoverable provider:

- provider: `ollama`
- api: `openai-responses`
- base URL: `OLLAMA_BASE_URL`, or `OLLAMA_HOST`, or `http://127.0.0.1:11434`
- context window: `OLLAMA_CONTEXT_LENGTH` if set, otherwise Ollama `/api/show` metadata, otherwise `128000`
- auth mode: keyless (`auth: none` behavior)

Runtime discovery calls Ollama endpoints and normalizes discovered OpenAI-compatible models to `openai-responses`.

`OLLAMA_CONTEXT_LENGTH` does not configure Ollama's runtime `num_ctx`; set that in Ollama/model configuration separately.

### Implicit llama.cpp discovery

If `llama.cpp` is not explicitly configured, registry adds an implicit discoverable provider:

- provider: `llama.cpp`
- api: `openai-responses`
- base URL: `LLAMA_CPP_BASE_URL` or `http://127.0.0.1:8080`
- auth mode: keyless (`auth: none` behavior)

Runtime discovery calls llama.cpp model endpoints and synthesizes model entries with local defaults.

The provider `api` is the default for discovered models; catalog rules can override it per model class. Qwen-class models on any `discovery.type: llama.cpp` provider (implicit or explicit) are discovered as `openai-completions`, because the Responses API cannot carry the chat template's thinking controls (`enable_thinking` / `chat_template_kwargs`). The override lives in `packages/catalog/src/compat/rules/providers/llama.cpp.kdl` (`discovery-api`).

After a first response loads a lazy llama.cpp model, OMP re-probes its runtime context and input
metadata. Explicit custom-model and `modelOverrides` limits take precedence over that probe.
The implicit provider is keyless only when no credential source is configured.

### Implicit LM Studio discovery

If `lm-studio` is not explicitly configured, registry adds an implicit discoverable provider:

- provider: `lm-studio`
- api: `openai-completions`
- base URL: `LM_STUDIO_BASE_URL` or `http://127.0.0.1:1234/v1`
- auth mode: keyless (`auth: none` behavior)

Runtime discovery fetches the OpenAI-compatible model list and native LM Studio metadata when
available. Native `loaded_context_length` takes precedence over the training window; after a first
response JIT-loads a model, OMP refreshes that runtime metadata. Explicit custom-model and
`modelOverrides` limits remain authoritative. Discovered LM Studio models use `imageInputDecoder: stb`.

Decision models (`type: "decision"` in LM Studio's native `GET /api/v1/models`) are discovered as
`judge` models on the `openai-decisions` API: judgments post to `{baseUrl}/decisions`, LM Studio's
OpenAI-compatible Decisions endpoint, instead of chat completions. They accept images when LM Studio
reports `has_vision_adapter: true`. Select one with `modelRoles.judge: lm-studio/<model>`.

This path also works for local OpenAI-compatible servers that are not LM Studio. For example, if oMLX is bound to Ollama's usual port, set `LM_STUDIO_BASE_URL=http://127.0.0.1:11434/v1` to discover it through the existing `/v1/models` flow. Running oMLX and Ollama side by side requires assigning a different port to one of them. Do not configure oMLX as `ollama`: Ollama discovery uses native `/api/tags` and `/api/show` endpoints, not OpenAI `/v1/models`.

### Implicit Apple Foundation Models discovery

On Apple Silicon macOS, an unconfigured, non-disabled `apple` provider is probed through the
in-process Foundation Models bridge. When the bridge reports it usable, `apple/on-device` is
available without credentials, with context size, reasoning, image input, and tool support derived
from bridge metadata. It is not selected automatically: its on-device context window may be
smaller than the default coding-agent prompt and project instructions. Select it deliberately with
`--model apple/on-device` or `/model`; otherwise use `/login` or configure another local model.
Ineligible devices, disabled Apple Intelligence, and builds without the bridge yield no models.
Its internal API is `apple-foundation-models`; no HTTP endpoint is used.

### LiteLLM provider discovery

When `litellm` is active (for example through `LITELLM_API_KEY` or stored auth), runtime discovery uses the LiteLLM proxy:

- provider: `litellm`
- api: `openai-decisions` (kind `judge`) for model groups with `mode: decisions`; `openai-responses` for OpenAI-backed models; `openai-completions` for other models
- base URL: explicit provider `baseUrl` / `models.yml` config, otherwise `LITELLM_BASE_URL`, otherwise `http://localhost:4000/v1`
- auth mode: `LITELLM_API_KEY` or stored LiteLLM auth when the proxy requires a key

Runtime discovery probes LiteLLM management metadata in order: `GET /model_group/info`, `GET /v2/model/info`, `GET /model/info`, and `GET /v1/model/info`. The configured key must be authorized to read at least one of these routes; on deployments that restrict management endpoints, grant the route through LiteLLM's `allowed_routes` access controls or use a master/admin key for discovery.

If every metadata route is unavailable, discovery falls back to the OpenAI-compatible `GET /models` list. A forbidden or failed metadata request is logged once with its endpoint and status; `404` is treated as an absent route. Both paths exclude models explicitly marked with known task-specific LiteLLM modes: `audio_speech`, `audio_transcription`, `batch`, `embedding`, `guardrail`, `image_edit`, `image_generation`, `moderation`, `ocr`, `rerank`, `search`, `vector_store`, and `video_generation`. Missing, null, and unrecognized modes remain selectable so router aliases continue to work. Rich metadata maps per-model context, capability, and upstream-provider fields. OpenAI-backed models use LiteLLM's Responses route so reasoning summaries remain available; mixed-provider groups stay on Chat Completions. Bare fallback ids use the known OpenAI model families for routing and bundled reference metadata when available. Fallback pricing remains unknown (represented by zero); configured generic discovery uses a 128,000-token context default when neither the endpoint nor a bundled reference supplies a limit. Rich management metadata can supply provider-specific prices. Later probes fill or override reported metadata for models in the first usable roster rather than unioning every endpoint's roster.

### Bifrost provider discovery

When `bifrost` has a credential (`BIFROST_API_KEY` or stored `/login bifrost` auth), runtime discovery reads the gateway's `GET /models` roster from the provider `baseUrl` / `models.yml` config, otherwise `BIFROST_BASE_URL`, otherwise `http://localhost:8080/v1`. Model ids keep Bifrost's `<bifrost-provider>/<model>` form. Chat models use `openai-completions`; decision models become `openai-decisions` judges on `POST {baseUrl}/decisions`. The roster is authoritative and cached per key and base URL. Row mapping, decision-model detection, and judge retry guidance are in [Bifrost](./provider-catalog-quirks-a.md#bifrost-bifrost).

### OpenRouter-fronting discovery

`discovery.type: openrouter` is for endpoints that serve OpenRouter's API under their own URL and
auth. Discovery reads OpenRouter's public
`https://openrouter.ai/api/v1/models` roster without credentials: the provider's `apiKey` and
`headers` never reach openrouter.ai. Tool-capable rows keep OpenRouter's context and output limits,
input modalities, reasoning ladders, and prices; the prices are OpenRouter's list prices, not the
fronting host's billing. Requests go to the provider's `baseUrl` (OpenRouter itself when omitted)
with its `api` and credentials, under OpenRouter's provider rules, so thinking is sent as
`reasoning: { effort }`.

```yaml
providers:
   my-gateway:
      baseUrl: https://gateway.example.com/openrouter/v1
      api: openai-completions
      apiKey: GATEWAY_API_KEY
      discovery:
         type: openrouter
```

### Generic OpenAI-compatible discovery

`openai-models-list` reads `{baseUrl}/v1/models` by default (without adding a second `/v1`).
`discovery.injectV1: false` treats the configured URL as the complete API root. Reported
`max_model_len` wins over `context_length`. If both are absent, nested
`limits.max_input_tokens` and `limits.max_output_tokens` supply their sum as context only when both
are positive safe integers and the sum is safe. A valid `limits.max_output_tokens` independently sets the
chat output cap, clamped to the resolved context; an incomplete or invalid context pair does not
discard a valid output limit. Without it, a valid top-level `max_output_tokens`, then
`max_completion_tokens`, then `top_provider.max_completion_tokens`, then the generic `max_tokens`
sets the cap, ahead of any bundled-reference limit. Each spelling is validated on its own, so an
unusable value on one never suppresses a usable sibling. Otherwise, context and output follow the
existing native/reference/default fallback.
Silent endpoints can inherit bundled-reference limits, reasoning, and input modalities; unknown models
use 128,000 context and 32,768 output as generic chat defaults. Output caps are bounded by the resolved context;
Anthropic-routed models use an 8,192-token fallback output cap.

When neither configuration, discovery nor the catalog establishes reasoning support, thinking is
**unverified**, not disabled. The first request with a thinking level (including the session default)
runs small, separate capability probes before sending your turn. The requested level is tried first;
all six levels are tested in parallel. If that format fails, alternate effort, toggle or token-budget
formats are tried for the API. Probes contain only a fixed arithmetic question, never your conversation
or tools. They add requests and latency on the first use of an unknown model.

Accepted levels, request format and observed reasoning are saved in `models.db`, scoped to provider,
API, endpoint and wire model ID. Later turns reuse the result and clamp unsupported levels. Positive
results expire after 30 days; results with no reasoning controls expire after one day. Auth failures,
rate limits, outages and timeouts are inconclusive and are not saved as lack of support. Parameter
acceptance counts even if the provider returns no visible reasoning. Explicit capability settings,
including `reasoning: false`, take precedence over probing.

### Model kind and input modalities are separate

`Model.kind` (absent means `chat`) names what a row produces or which runner handles it; `Model.input`
lists what it accepts. The two are independent: a text-output chat LLM can accept video input without
being a video-generation model.

- **Chat LLM (`kind: chat` / omitted)** — output text. `input` may contain `video` for video
  understanding; this is a video-input chat model, not a video model. Examples:
  `openai/gpt-6.3-astra` (client-executed `video_read`), the Moonshot K3 family (`kimi-k3`,
  `kimi-k3.1-pro`, `kimi-k3.1-pro-highspeed`), StepFun `step-5` / legacy `step-5-preview` /
  `step-3.7-flash`, and the multimodal Gemini chat rows below.
- **Video-generation model (`kind: video`)** — output video through a runner API
  (`openrouter-video` or `minimax-video`); `input` is text/image, not video. Examples:
  `minimax/MiniMax-H3`, `minimax/MiniMax-H3-Highspeed`, and OpenRouter rows such as Veo, Wan,
  Seedance, Hailuo, Kling, and Sora. These are not chat models: they do not appear in the default
  chat picker (`omp models --kind all` lists them) and Pages media jobs run them by model id.
- **Video output is a file, not a terminal surface** — media jobs write `.mp4`/`.webm` files.
  Zeta Terminal/TSP does not play video inline; open the saved file with the OS player or a browser.

A row advertising only image output becomes an image-generation runner; embedding-only output
becomes an embedding runner. `speech` as the only output becomes a `tts` runner on the provider's
`kind-apis.tts` API (or `openai-speech`), `transcription` an `stt` runner on `kind-apis.stt` (or
`openai-transcriptions`), and a `video`-only row becomes a `video` runner when the provider declares
`kind-apis.video`. Outputs come from the row's modality arrays or OpenRouter's
`architecture.modality` summary (`text->speech`). Mixed outputs, a bare `audio` output (Poe lists TTS
voices and music generators alike as `text->audio`), and rows that declare no modalities remain chat
models. These runners are visible with `omp models --kind all`, not the default chat listing.

### Native audio and video input

A model row's `input` list may contain `text`, `image`, `audio`, and `video`. The list is the
effective Zeta capability for that provider route, not a copy of the upstream model card: rules and
discovery add `audio` or `video` only where the provider adapter encodes them. Every row in this
section is a chat LLM (text output) — `video` in `input` never changes `kind` to `video`.

- **OpenAI Responses (`gpt-6.3-astra`)** advertises `text`, `image`, `audio`, and `video`. Audio
  reaches the wire as a Responses `input_audio` part; `mp3` and `wav` are accepted, and other
  formats are replaced with a text notice instead of failing the request. Tool-result audio is
  hoisted into a following user message because Responses accepts `input_audio` only in user
  content. Video uses OpenAI's client-executed `video_read` flow by default: local video bytes
  are represented by a deterministic `input_video_reference` (`execution: "client"`,
  `video_id`), the provider runs a stateless multi-round loop with
  `parallel_tool_calls: false`, fulfills `video_metadata_call` / `video_read_call` locally with
  ffmpeg, and replays output items plus call outputs in order. This works alongside ordinary
  function tools; read failures return diagnostic outputs, mixed video/tool calls fail clearly,
  and usage from all rounds is summed. Server execution is honored only for pre-uploaded
  `providerFile` references on tool-free requests to the official OpenAI endpoint; inline
  videos are never auto-uploaded. Tool-result video is hoisted into a following user message.
- **Moonshot/Kimi (`kimi-k3`, `kimi-k3.1-pro`, `kimi-k3.1-pro-highspeed`)** advertises `text`,
  `image`, and `video` on the Moonshot provider. Video reaches Chat Completions as a `video_url`
  part using a base64 data URL for small clips or `ms://<file-id>` after the model's `Files` API
  upload for larger ones (`purpose="video"`). Supported containers follow Moonshot's list; one
  request may carry at most 500 seconds of video, counting repeated history. Other Kimi rows stay
  text/image without changing the shared adapter.
- **StepFun (`step-5`, `step-5-preview`, `step-3.7-flash`)** advertises `text`, `image`, and
  `video`. `step-5` is the GA default (1M context, 64K maximum output, efforts `low` through `max`);
  `step-5-preview` is kept as a legacy id. Chat Completions sends `video_url` with an http(s) URL,
  a `stepfile://` reference, or an inline base64 data URL (MP4, QuickTime, or Matroska, at most
  128 MB and recommended under 5 minutes). Local clips above 4 MiB upload through the Files API
  with `purpose="storage"` (cached per content block); upload failure falls back inline up to
  8 MiB.
- **Gemini (multimodal chat rows on Google and Vertex)** advertises `text`, `image`, and
  `video`. GenerateContent maps video blocks to `inlineData` or `fileData`, and the Google
  Interactions API maps them to `{ type: "video", mime_type, data | uri }`. Tool-result video
  is hoisted into a sibling user turn. Image-only SKUs, Gemma, live variants, and decision
  models keep their existing modalities. `read` keeps Google inline video at 12 MiB or less
  until Files API upload support lands, falling back to the contact sheet above that.
- **Other providers** keep their image behavior and replace audio/video blocks with explicit
  `[audio omitted: ...]` / `[video omitted: ...]` text placeholders. Models without native video
  continue to receive the ffmpeg contact-sheet preview from `read`; models without native audio
  continue to use dictation/STT (vision-capable models also receive an audio spectrogram image
  for audio files and videos with audio; see [`read`](tools/read.md)).

Native `read` support (audio/video up to the tool's 25 MiB cap) is described in
[`read`](tools/read.md).

### Multimodal runners and custom providers

Built-in image generation is wired for OpenAI (`gpt-image-2` through `openai-responses` or
`openai-images`), Google Gemini image models (`google-generative-ai`), and xAI
(`grok-imagine-image` through `openai-images`). OpenAI/Google/xAI expose their image models through
the provider's existing discovery/catalog rows; `generate_image` selects them through `modelRoles.image`,
its fallback chain, or the request's optional `model` field. OpenAI also ships built-in speech rows
(`gpt-4o-mini-tts`, `tts-1`, `tts-1-hd`; default voice `alloy`) and transcription rows
(`gpt-transcribe`, `whisper-1`, `gpt-4o-transcribe`, `gpt-4o-mini-transcribe`); it has no video
generation rows. OpenAI's dedicated Audio API models are deprecated in favor of Realtime on
2027-01-06.

Cloud transcription runners and MiniMax media runners can be configured on any OpenAI-compatible
provider entry. `apiKey` formats: Tencent accepts `secretId:secretKey` (or JSON
`{secretId, secretKey}`); Volcengine accepts its single API key or `appId:accessToken`:

```yaml
providers:
  qwen-asr:
    baseUrl: https://dashscope-intl.aliyuncs.com/compatible-mode/v1
    apiKey: DASHSCOPE_API_KEY
    models:
      - id: qwen3-asr-flash
        api: openai-chat-audio
        kind: stt
  tencent-asr:
    baseUrl: https://asr.tencentcloudapi.com
    apiKey: TENCENT_ASR_CREDENTIALS
    models:
      - id: 16k_zh
        api: tencent-asr
        kind: stt
  volcengine-asr:
    baseUrl: https://openspeech.bytedance.com/api/v3/auc/bigmodel/recognize/flash
    apiKey: VOLCENGINE_ASR_KEY
    models:
      - id: volc.bigasr.auc_turbo
        api: volcengine-asr
        kind: stt
  minimax-media:
    baseUrl: https://api.minimax.io
    apiKey: MINIMAX_API_KEY
    models:
      - id: speech-2.8-hd
        api: minimax-speech
        kind: tts
      - id: MiniMax-H3
        api: minimax-video
        kind: video
```

Built-in MiniMax rows (`minimax/speech-2.8-hd`, `minimax/speech-2.8-turbo`, `minimax/MiniMax-H3`,
`minimax/MiniMax-H3-Highspeed`) are seeded in the catalog because MiniMax's `GET /v1/models` returns
only chat models; its runtime manager still discovers chat models dynamically. OpenRouter's video
seed rows (Veo, Wan, Seedance, Hailuo, Kling, Sora, …) are `kind: video` runners on
`openrouter-video` as well; they accept text/image input and generate video. Set `modelRoles.speech`
for TTS and run `video` models by id in Pages media jobs. Their output is saved as `.mp4`/`.webm`
files; the terminal/TSP does not play them — use the OS player or a browser. MiniMax's paid music
API is not part of this build; see the provider's current terms before relying on it.

### Explicit provider discovery

You can configure discovery yourself:

```yaml
providers:
   ollama:
      baseUrl: http://127.0.0.1:11434
      api: openai-responses
      auth: none
      discovery:
         type: ollama

   llama.cpp:
      baseUrl: http://127.0.0.1:8080
      api: openai-responses
      auth: none
      discovery:
         type: llama.cpp
```

Custom LiteLLM gateways can use the same rich discovery path:

```yaml
providers:
   litellm-gateway:
      baseUrl: http://gateway.example:4000/v1
      apiKey: LITELLM_API_KEY
      api: openai-completions
      discovery:
         type: litellm
```

LiteLLM metadata endpoints use the configured base URL with a trailing `/v1` stripped for discovery only, preserving any preceding proxy path. Runtime model calls keep the configured OpenAI-compatible `/v1` base URL.

### Proxy discovery (`discovery.type: proxy`)

For Anthropic+OpenAI-compatible proxies (new-api / one-api / similar)
that expose both `/v1/messages` and `/v1/chat/completions` behind the same
host. Discovery hits `GET /v1/models` (10s timeout, OpenAI-style payload) and
derives each model's `api` from the entry's `supported_endpoint_types`:

- contains `"anthropic"` -> `api: anthropic-messages` (routes via `/v1/messages`)
- contains `"openai"` -> `api: openai-completions` (routes via `/v1/chat/completions`)
- otherwise -> falls back to provider-level `api`, or `openai-completions` when it is omitted

Provider-level `api` is **optional** with `discovery.type: proxy` because the
per-model wire is auto-detected. The Anthropic SDK strips a trailing `/v1`
from `baseUrl` before appending `/v1/messages`, so a single discovery `baseUrl`
(ending in `/v1`) round-trips correctly to both wires.

```yaml
providers:
   newapi-reseller:
      baseUrl: https://api.example.com/v1
      apiKey: xxxx
      authHeader: true # injects Authorization: Bearer for openai models
      disableStrictTools: true # most anthropic-fronted proxies reject `strict`
      discovery:
         type: proxy
```

### Extension provider registration

Extensions can register providers at runtime (`pi.registerProvider(...)`), including:

- model replacement/append for a provider
- custom stream handler registration for new API IDs
- custom OAuth provider registration
- `fetchDynamicModels` for a credential-aware live roster (cached with a default 24-hour TTL)
- custom usage reporting and OAuth `modifyModels` projections reapplied after catalog rebuilds

## Auth and API key resolution order

When requesting a key for a provider, effective order is:

1. Runtime override (CLI `--api-key`)
2. Config override (`models.yml` `providers.<name>.apiKey`)
3. Stored OAuth credential (with refresh)
4. Login-sourced stored API key
5. Extension-registered config fallback (`keys.setConfig(..., { fallback: true })`)
6. Environment variable mapping (`OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, etc.)
7. Other stored API key, such as a broker-migrated copy

The fallback tier is for registered providers with their own login flow. Keys explicitly supplied
in `models.yml` belong to tier 2, not this fallback tier.

`models.yml` `apiKey` behavior:

- Value is first treated as an environment variable name.
- If the env var is unset or empty, the literal string is used as the token.

If `authHeader: true` and provider `apiKey` is set, models get:

- `Authorization: Bearer <resolved-key>` header injected.

Resolution does not fail for a missing variable: with `apiKey: MY_PROVIDER_API_KEY`
and `authHeader: true`, an unset or empty `MY_PROVIDER_API_KEY` produces
`Authorization: Bearer MY_PROVIDER_API_KEY`. Launchers using env-backed keys must
check that the variable is set and non-empty before starting OMP.

[Command-resolved secrets](#command-resolved-secrets) do not use this literal
fallback: a failing command or empty trimmed stdout resolves to no value, so it
does not add a derived bearer header.

Keyless providers:

- Providers marked `auth: none`, implicit local providers, and optional-key logins stored in keyless mode can be available without credentials.
- `ModelRegistry.getApiKey*` returns `kNoAuth` when a provider is keyless and no real credential source is configured; configured credentials still take precedence.

### Broker mode

When `ZETA_AUTH_BROKER_URL` (or `auth.broker.url`) is set, the local SQLite credential store is replaced by `RemoteAuthCredentialStore`. Layers 3, 4, and 7 above (stored OAuth and API-key credentials) are served from a broker-supplied snapshot whose `refresh` tokens are redacted; expiry triggers `POST /v1/credential/:id/refresh` on the broker rather than a local refresh.

`AuthStorage.keys.setConfig` lets a `models.yml` `apiKey` win over a broker-resolved OAuth token without overriding a runtime `--api-key`. See [`auth-broker-gateway.md`](./auth-broker-gateway.md) for the full broker / gateway design and env surface (`ZETA_AUTH_BROKER_URL`, `ZETA_AUTH_BROKER_TOKEN`, `auth.broker.url`, `auth.broker.token`).

## Model availability vs all models

- `getAll()` returns chat models by default; `getAll("all")` includes every catalog kind.
- `getAvailable()` is also chat-only by default; a kind or `"all"` includes the corresponding runners.
- Availability excludes `disabledProviders` and requires a keyless provider or configured credential source. It does not execute secret commands or refresh OAuth tokens.

A model can exist in the registry without being available, and a configured credential can still
fail when resolved for a request.

## Runtime model resolution

### CLI and pattern parsing

`model-resolver.ts` supports:

- exact `provider/modelId`
- exact model id (provider inferred)
- fuzzy/substring matching for bare ids (`opus`, `gpt-5.2`); a `provider/modelId` selector must match exactly
- glob scope patterns in `--models` (e.g. `openai/*`, `*sonnet*`)
- optional `:thinkingLevel` suffix (`off|minimal|low|medium|high|xhigh|max|auto|inherit`)
- `@upstream` routing suffix on OpenRouter and Vercel Gateway selectors (for example, `openrouter/anthropic/claude-sonnet-5@anthropic:high`); an exact literal model id still wins

`--provider` is legacy; `--model` is preferred. An exact `provider/modelId` is unambiguous; bare ids
and fuzzy patterns are resolved against the available concrete models.

Resolution precedence for exact selectors:

1. exact `provider/modelId` reference
2. exact bare id (case-insensitive); when several providers carry the same id, a preference ranking picks the winner (see below)
3. retired effort-tier variant alias (collapsed catalog entries, e.g. `X`/`X-thinking` twins)
4. substring matching with an alias-vs-dated pick (bare ids only)

A `provider/modelId` selector whose provider is known stops after the exact phases: it never runs a similarly named sibling. A miss fails with `Model "…" not found`, which suggests up to three close ids from that provider. A configured default model that misses produces a warning naming it and the model that runs instead, unless a configured `retry.fallbackChains` entry takes over; a configured dictation model that misses warns the same way.

Glob scope patterns (used by `enabledModels` and CLI `--models`) run separately over concrete models after exact matching.

When a bare id matches models from multiple providers, preference order is:

1. recently used model variants
2. provider priority (`modelProviderOrder` setting, then built-in catalog provider priority)
3. recently used providers
4. registry order

### Initial model selection priority

At startup, the session model is chosen in this order:

1. explicit CLI `--model`
2. when a model scope is active (`--models` or `enabledModels`) and the session is not being resumed:
   - if the scope resolves at startup: the configured `default` role when it resolves within the scope; otherwise the first scoped model, except under `enabledModels` with a configured `default` (see the last case)
   - if a `--models` scope resolves to nothing at startup (its selectors name only models that extension or discovery providers register later): once those providers register, the `--models` selectors are tried in order; the `default` role is not consulted
   - if an `enabledModels` scope is empty at startup, or the configured `default` does not resolve in it yet: once extensions register, the `default` role is retried within `enabledModels`; when it still does not resolve, the choice falls through to the provider defaults below, restricted to `enabledModels`, which need not be the first listed model
3. saved default provider/model
4. known provider defaults (e.g. OpenAI/Anthropic/etc.) among available models; a provider whose discovery marks the account's default model (`isProviderDefault`, e.g. Devin) uses it in place of its bundled `default-model`
5. first available model

The automatic fallback first restricts the pool to providers with concrete credentials (including
keyless locals) when any exist. Ambient AWS/Vertex credential sentinels remain usable, but do not
displace providers with explicit credentials. Session restoration is handled separately and checks
that the saved model still exists and resolves a usable credential.

### Role aliases and settings

Model roles assign model selectors to workloads. Configure them under `modelRoles` in `config.yml`, not in `models.yml`; `models.yml` defines providers and model metadata.

Built-in roles are grouped in the model picker:

- **Chat roles:** `default`, `smol`, `slow`, `vision`, `plan`, `commit`, `tiny`, `memory`, `task`, and `advisor`. The `tiny` and `memory` roles accept both ordinary chat models and `tiny` catalog models.
- **Model-kind roles:** `image`, `web`, `speech`, `dictation`, and `judge`. These select image generation, search/grounded chat, text-to-speech, speech-to-text, and judgment runners respectively. The `judge` role also accepts tiny and chat models.

`vision` and `image` are different workloads: `vision` selects a chat model for image analysis, such as `read screenshot.png?q=...`; `image` selects a model with catalog kind `image` for `generate_image`. Assigning a model to `vision` does not give it image-input support: image questions additionally check that the model can send image input to its provider.

The `tiny` role selects lightweight models for background work such as session titles; when unset, it resolves through `@smol`. The `memory` role resolves through `@tiny` when unset. See [model settings](./settings-catalog.md#models) for configuration and fallback-chain examples.

Assigning a non-default role in `/models` normally saves its selector without switching the active conversation model. A workload uses the role when invoked; assigning `plan` does not itself enter plan mode, and calling `todo` does not itself select the plan model. While plan mode is active, changing the `plan` role reapplies its model. Assigning `default` normally also switches the active model, unless a higher-priority settings layer overrides the edited assignment. The session-only model picker changes the active model without rewriting role assignments.

Role aliases like `@smol` expand through `settings.modelRoles`; `*` selects `@default`. Quote `@` aliases in YAML values (`plan: "@slow"`). Chat-role values can append a thinking selector such as `:minimal`, `:low`, `:medium`, or `:high`; model-kind roles do not use chat thinking suffixes.

Role values can contain comma-separated selectors; selection uses the first available match,
not a per-request retry chain. Request-failure fallbacks are configured separately under
`retry.fallbackChains` (role, exact model, or provider-wildcard keys; see [Settings](./settings.md)).
Custom role names
can be introduced through `modelRoles`, `modelTags`, or `cycleOrder`; they use chat models.
Unset `smol` and `slow` inherit an explicitly configured `default` before their built-in priority
lists. The advisor uses an explicitly configured `slow`, otherwise its own strong-model priority
chain rather than inheriting the active conversation model.

If a role points at another role, the target model still inherits normally and any explicit suffix on the referring role wins for that role-specific use.

### Model presets

A model preset is a named snapshot of every role assignment plus `defaultThinkingLevel`, so you can swap a whole setup at once:

```text
/modelpreset save cheap      # save the current roles and thinking level
/modelpreset switch deep     # apply a saved preset
/modelpreset                 # pick one from a list (interactive)
/modelpreset list | delete <name>
```

Start a session on a preset without switching scopes with `omp --preset <name>`. The preset's roles and `defaultThinkingLevel` apply as runtime overrides for that run, nothing is written to config, and `--model`, `--smol`, `--slow` and `--plan` still win for the roles they name. An explicit `--thinking` or selector level outranks the preset's `defaultThinkingLevel`; so does the saved model and effort of a resumed session, which `--preset` does not re-apply. On a fresh session the preset's `defaultThinkingLevel` outranks the model's own default, matching `/modelpreset switch`. A preset defined by a project config routes the run but never widens the per-call model grants only the operator can grant. `--preset` is a reserved built-in flag name, so an extension flag of the same name no longer takes effect. A missing or malformed preset stops the launch with an error, and a bare `--preset` is a usage error.

In `/models`, press `s` in the Roles view to save the current setup under a name. Presets live under `modelPresets` in `config.yml`:

```yaml
modelPresets:
   deep:
      modelRoles:
         default: anthropic/claude-opus-4-5:high
         smol: anthropic/claude-sonnet-4-5
      defaultThinkingLevel: high
```

Switching writes roles the way the model picker does: into the scope chosen by `modelRoleStorage`, clearing roles the preset leaves out and replacing `--model`/`--smol` session overrides. The preset's `defaultThinkingLevel` is written to the global config. It then switches the active model to the resulting `default` (an automatic provider-default selection when the preset has none) and sets the session's thinking level from the `:level` suffix on that selector, or else the preset's `defaultThinkingLevel`; a `:inherit` suffix leaves the level the model switch set. When a preset's `default` model is unavailable, nothing is changed. Roles that another layer still decides — a `--config` file, a project config in `global` storage, or the global config in `project` storage — are listed in the switch message with the layer that wins, instead of being reported as switched. The same goes for a `defaultThinkingLevel` set by a project config or `--config` file: the session still switches to the preset's level, but the message names that layer, whose level returns on the next start.

When several config layers define a preset of the same name, the highest layer (command line, then `--config` file, then project config, then global config) wins whole: entries are never merged across layers, so a project `deep` that only sets `default` applies without the global `deep`'s other roles. A `null` entry in a `--config` file (or a command-line override) hides the preset from lists and switches; a `null` entry in a project config is ignored, so the global preset of that name still applies. Saving always writes the named entry to the global config and reports when a higher layer still takes precedence for that name.

Saving captures the effective assignments — including any `--model` session override — and the configured `defaultThinkingLevel`, not the session's live thinking level.

Related settings:

- `modelRoles` (record)
- `enabledModels` (scoped pattern list)
- `modelProviderOrder` (provider precedence when equivalent concrete choices share an id)
- `providers.kimiApiFormat` (`auto|openai|anthropic`; `auto` follows server-declared model metadata)
- `providers.openaiWebsockets` (`auto|off|on` websocket preference for OpenAI Codex transport)
- `providers.openaiResponsesWebsockets` (opt-in standard Responses transport; see [Standard Responses WebSockets](#standard-responses-websockets))
- `providers.openaiLiveSteering` (deliver mid-response user messages into GPT-6 responses over the Codex WebSocket)

`modelRoles` stores model selectors such as `provider/modelId`; `enabledModels` and CLI `--models`
accept exact selectors, globs, and fuzzy matches. The resulting scope restricts chat models only
(Ctrl+P cycling, the startup model, chat roles in `/model`); judge, search, image, and speech
models stay available for their roles, so entries naming them are accepted but have no effect.

`enabledModels` and `disabledProviders` entries may also be scoped to a path prefix:

```yaml
enabledModels:
   - claude-sonnet-4-5
   - path: ~/work
     models:
        - anthropic/claude-opus-4-5
disabledProviders:
   - ollama
   - path: ~/private
     providers:
        - anthropic
```

String entries apply everywhere. Scoped entries apply when the current working directory is the configured path or one of its subdirectories. Use `path`, `paths`, `pathPrefix`, or `pathPrefixes`; use `models` for `enabledModels`, `providers` for either provider setting, or `values` for any of them.

## `/model` and `omp models`

Both surfaces keep provider-prefixed concrete models visible and selectable.

- `/model` / `/models` opens the model hub with role assignments, fallbacks, and provider catalogs; the session-only picker changes the active model without saving a role assignment.
- `/switch` opens the same session-only picker as `Alt+P`.
- `omp models` (default `ls` action) prints provider-grouped tables of available **chat** models; `--kind <kind>` selects another catalog kind and `--kind all` includes every kind.
- `omp models find <substring>` filters by provider, id, or name; `omp models refresh` forces an online catalog re-fetch ignoring the model cache TTL; a provider name doubles as an `ls` filter (e.g. `omp models openai-codex`).
- Other flags: `--json`, `-e <path>` / `--extension <path>` (repeatable), `--no-extensions` (skip ambient discovery; explicit `-e` still loads), and `--config <overlay>` (repeatable).

JSON includes `provider`, `kind`, `id`, `selector`, `name`, limits, reasoning/thinking metadata,
declared `input`, and `cost`; it does not expose the model's transport `api`.

Selecting a provider row stores its explicit `provider/modelId`.

The table's `images` column reports what the transport will actually send, so a model whose images are
stripped (`compat.stripImageInput`, see [Image handling](#compatibility-and-routing-fields)) shows `no`
even when its spec declares `input: [text, image]`; `--json` keeps the declared `input`.

## Context promotion

Context promotion switches to an explicitly configured larger-context model before compaction.
It is attempted on context overflow errors and at pre-prompt or post-turn compaction thresholds.

Context promotion and [retry model fallback](./non-compaction-retry-policy.md) are independent.
Turning off **Auto-Promote Context** (`contextPromotion.enabled`) does not disable
`retry.fallbackChains`: provider errors still switch the active model while `retry.modelFallback`
is on, even when the fallback model happens to have a larger context window. To stop those
switches, set `retry.modelFallback: false`; same-model retries (`retry.enabled`) and automatic
compaction (`compaction.enabled`) are unaffected.

### Trigger and order

When a turn fails with a context overflow error (e.g. `context_length_exceeded`), `AgentSession` attempts promotion **before** falling back to compaction:

1. If `contextPromotion.enabled` is true, resolve a promotion target (see below).
2. If a target is found, switch to it and retry the request — no compaction needed.
3. If no target is available, fall through to auto-compaction on the current model.

### Target selection

Selection is explicit and model-driven:

1. `currentModel.contextPromotionTarget` (if configured)

Only the configured target is considered; context promotion does not automatically choose a larger same-provider/API sibling. The target must be available, differ from the current model, have a strictly larger known context window, and resolve a usable credential (`ModelRegistry.getApiKey(...)`).

### OpenAI Codex websocket handoff

If switching from/to `openai-codex-responses`, session provider state key `openai-codex-responses` is closed before model switch. This drops websocket transport state so the next turn starts clean on the promoted model.

### Persistence behavior

Promotion uses temporary switching (`setModelTemporary`):

- recorded as a `model_change` with the ephemeral role `"fallback"` (not a durable user model selection)
- does not rewrite saved role mapping

### Configuring promotion targets

Configure the target directly in model metadata via `contextPromotionTarget`.

`contextPromotionTarget` accepts either:

- `provider/model-id` (explicit)
- `model-id` (resolved within current provider)

Example (`models.yml`) for an explicit OpenAI promotion target:

```yaml
providers:
   openai-codex:
      modelOverrides:
         gpt-5.5:
            contextPromotionTarget: openai-codex/gpt-5.4
```

Do not rely on a model-name-derived chain: configure the target explicitly or use a target supplied
by the provider's discovered metadata.
