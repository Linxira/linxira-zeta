# Model and Provider Configuration (`models.yml` / `models.yaml`)

This document describes how the coding-agent currently loads models, applies overrides, resolves credentials, and chooses models at runtime.

## What controls model behavior

Primary implementation files:

- `packages/coding-agent/src/config/model-registry.ts` — loads built-in + custom models, provider overrides, runtime discovery, auth integration
- `packages/coding-agent/src/config/model-resolver.ts` — parses model patterns and selects initial/smol/slow models
- `packages/coding-agent/src/config/model-settings.ts` — model selection settings (`modelRoles`, `enabledModels`, `disabledProviders`, `modelProviderOrder`, `cycleOrder`)
- `packages/coding-agent/src/session/settings.ts` — provider transport preferences (`providers.*`)
- `packages/coding-agent/src/config/models-config.ts` and `models-config-schema-bundle.ts` — custom provider/model validation
- `packages/coding-agent/src/session/auth-storage.ts` — re-exports `AuthStorage` from `@linxiraos/pi-ai`; credential precedence is implemented in `packages/ai/src/auth/cascade.ts`
- `packages/catalog/src/compat/resolve.ts` and `compat/rules/` — compatibility and model policy resolution
- `packages/catalog/src/models.ts` and `packages/catalog/src/types.ts` — built-in providers/models and public model types

## Config file location and legacy behavior

Default-profile config paths, in precedence order:

- `~/.zeta/agent/models.yml`
- `~/.zeta/agent/models.yaml`

These are relative to the active agent directory returned by `getAgentDir()`. Named profiles use
`~/.zeta/profiles/<name>/agent/`; `PI_CONFIG_DIR` changes the config-root directory name, and
`PI_CODING_AGENT_DIR` can override the default-profile agent directory. A programmatic
`ModelRegistry` path overrides the directory-derived location.

Legacy behavior still present:

- If both YAML files are missing and `models.json` exists at the same location, it is migrated to `models.yml`.
- Explicit `.json` / `.jsonc` config paths are still supported when passed programmatically to `ModelRegistry`.

## `models.yml` / `models.yaml` shape

```yaml
providers:
   <provider-id>:
      # provider-level config
```

`provider-id` is the canonical provider key used across selection and auth lookup.

`providers` is the only root key the registry consumes. Unknown root keys are not rejected by the current schema, but do not configure model behavior.

## Provider-level fields

```yaml
providers:
   my-provider:
      baseUrl: https://api.example.com/v1
      apiKey: MY_PROVIDER_API_KEY
      api: openai-completions
      headers:
         X-Team: platform
      authHeader: true
      auth: apiKey
      disableStrictTools: false # set true for Anthropic-compatible endpoints that reject the strict field
      discovery:
         type: ollama
         timeoutMs: 10000 # optional per-provider HTTP probe timeout in milliseconds
      modelOverrides:
         some-model-id:
            name: Renamed model
      models:
         - id: some-model-id
           name: Some Model
           api: openai-completions
           reasoning: false
           input: [text]
           imageInputDecoder: stb # local STB decoder; OMP converts WebP before dispatch
           cost:
              input: 0
              output: 0
              cacheRead: 0
              cacheWrite: 0
           contextWindow: 128000
           maxContextWindow: 256000 # optional extended-context window
           maxTokens: 16384
           headers:
              X-Model: value
           compat:
              supportsStore: true
              supportsDeveloperRole: true
              supportsReasoningEffort: true
              maxTokensField: max_completion_tokens
              openRouterRouting:
                 only: [anthropic]
              vercelGatewayRouting:
                 order: [anthropic, openai]
              extraBody:
                 gateway: m1-01
                 controller: mlx
```

`maxContextWindow` is available on both `models` entries and `modelOverrides`.
Set `contextWindow` to the normal prompt window and `maxContextWindow` to the
larger prompt window accepted by the provider. `/extended-context on` selects
the larger window; `off` restores the normal one. An override specifying only
`contextWindow` remains fixed in both modes, as before. This changes OMP's
local context budget, not the provider's server-side limit; verify the endpoint
accepts requests of the configured size.
Configured maxima do not replace provider-advertised capacity. Models governed
by a catalog override ceiling (such as Codex Astra) still clamp to that ceiling.
Per-model overrides, including retired variant aliases, are resolved before
selecting the extended window.

Custom `models` entries can set their own `baseUrl`; otherwise they inherit the provider URL.
For built-in models, a provider `baseUrl` override is scoped to the effective APIs of custom models
that inherit it, or to the provider's `api` for an override-only configuration. Without either
scope it applies provider-wide. `transport: pi-native` always applies the gateway URL provider-wide.
An unscoped OpenRouter `baseUrl` names the `/api/v1` chat root, so OpenRouter Decisions (judge)
models use its `/api/alpha` sibling on the same host, e.g. a `.../api/v1` relay serves judges at
`.../api/alpha/decisions`.

`omitMaxOutputTokens` omits the model-derived output cap.

Speech (`openai-speech`/`xai-tts`/`minimax-speech`) models take `voice`, sent when the `tts` tool or the vocalizer names none (some OpenAI-compatible gateways, such as Bifrost, answer a voiceless speech request with 400 `voice is required`; MiniMax falls back to `English_expressive_narrator`), and `speechFormats`, the only containers the endpoint returns (`mp3`, `wav`, `pcm`, `opus`, `aac`, `flac`; absent means any). A WAV-only model asked for MP3 is asked for WAV instead and the `tts` tool writes the sibling `.wav`:

```yaml
providers:
  my-gateway:
    baseUrl: https://gateway.example.com/v1
    api: openai-completions
    apiKey: GATEWAY_API_KEY
    models:
      - id: gemini/gemini-2.5-flash-preview-tts
        api: openai-speech
        voice: kore
        speechFormats: [wav]
```

`compat.base64SkipThoughtSignature` (Google APIs, default `false`): sends the unsigned-tool-call bypass sentinel base64-encoded. Set it on a `google-generative-ai` model behind a gateway that decodes `thoughtSignature` as base64 and answers the raw `skip_thought_signature_validator` literal with a 400, for example when Gemini replays another model's tool-call history:

```yaml
providers:
   my-gemini-gateway:
      baseUrl: https://gateway.example.com/gemini/v1beta
      api: google-generative-ai
      models:
         - id: gemini-3.8-flash
           compat:
              base64SkipThoughtSignature: true
```

### Standard Responses WebSockets

Standard Responses uses HTTP/SSE by default, including at the official OpenAI
endpoint. To opt in from OMP, set this in `config.yml`:

```yaml
providers:
  openaiResponsesWebsockets: true
```

The catalog's `supports-websockets` KDL rule marks capability, not enablement.
It covers OpenAI `openai-responses`, including custom providers that inherit that
provider type. Copilot, OpenRouter and other unmarked provider/API combinations
remain on HTTP/SSE. The independent `providers.openaiWebsockets: auto|off|on` setting
and `PI_CODEX_WEBSOCKET` continue to govern Codex only.

Model and request `preferWebsockets` can only narrow OMP's setting: **either explicit
`false` disables WS**, even if the other is `true`. Turning the setting off cannot
be overridden. Standalone pi-ai SDK callers have no OMP settings dependency: they
must explicitly opt in with a request or model `true`; either `false` still vetoes it.

For a gateway with uneven support, keep the existing provider entry in `models.yml`
and disable WS for the affected model:

```yaml
providers:
  openai:
    api: openai-responses
    baseUrl: https://gateway.example.com/v1
    modelOverrides:
      gpt-5:
        preferWebsockets: false
```

Custom `models` entries accept the same boolean. WS uses the existing `/responses`
endpoint and authentication; the gateway must implement `response.create`.
SDK `fetch` overrides affect HTTP/SSE, not sockets. Explicit WS opt-in bypasses that
HTTP override for the socket; an HTTP fallback still uses it.

Payload construction and `onPayload` precede connecting, including for cancelled
requests. A pre-send handshake network failure, connect timeout, or upgrade
404/405/426/501 rebuilds the full HTTP candidate with its normal storage/chaining
rules and calls `onPayload` again. The hook may replace each candidate; it does not
see the final socket-local delta. Other upgrade statuses retain normal error
classification. Diagnostics preserve status and available headers, not a buffered
rejected-upgrade body.

When handshake headers are available, `onResponse` reports the physical WS
handshake once, marked with `metadata.transport="websocket"` and
`metadata.phase="handshake"`. Reusing the socket does not emit another handshake.
These are not per-generation headers; no generation request ID is invented.
`omp bench --json` includes the transport when response metadata makes it
observable. Standard WS cache benchmarks still measure generation usage, but
cannot claim per-generation request IDs or HTTP response-cache headers.

A healthy retained socket can send incremental `previous_response_id` turns,
including with `store: false`. Changed history/options, credentials, concurrent
temporary sockets, or a replacement after the **30-second idle limit** require
full input without an old socket's anchor. Continuation follows the same opt-outs
as HTTP chaining: `statefulResponses: false`, `PI_OPENAI_STATEFUL=0`, or a model's
`compat.statefulResponses: false` sends full history on every WS turn, so set the
compat flag for gateways that ignore `previous_response_id`. Three consecutive
stale-anchor rejections stop sending anchors for the logical session. Official HTTP
can already use stored stateful chaining independently of that socket lifetime; WS
is not guaranteed to save traffic or latency there.

Injected `previous_response_id` and `background: true` are rejected. A definite
first-frame stale-anchor rejection permits one full-history resend on the same
healthy socket before generation evidence. WS does not inherit HTTP transient,
resume, or empty-completion retries; a successful empty WS response submits once.

After an uncertain send, a transport failure or stream timeout fails the call
without hidden HTTP replay. Partial output remains available; existing Agent
recovery may start an SSE continuation under its own rules, retaining completed
tool results and never executing incomplete arguments. Caller abort and protocol/
queue errors do not mark transport incompatibility.

An upgrade rejection (404/405/426/501) or a post-send transport failure makes the
SSE downgrade sticky for the logical session, endpoint and model until
`releaseSession`/provider-state `close` or a new scope. A pre-send network failure or
connect timeout falls back for that request only; a second consecutive one becomes
sticky, and a completed WS exchange resets the count. Embedders retaining provider
state must release finished sessions. Calls without a logical session ID do not
share sticky state; without `providerSessionState`, it lasts only for that call.
Normal idle retirement is not a downgrade. Codex's protocol and recovery remain
independent.

### Bedrock request options

Provider-level `guardrailIdentifier`, `guardrailVersion`, and `guardrailTrace` attach a guardrail to
Converse requests. The version defaults to `"DRAFT"` when an identifier is set; trace accepts
`enabled`, `disabled`, or `enabled_full`. `requestMetadata` supplies invocation-log tags. Invalid
entries and entries beyond Bedrock's 16-entry limit are dropped before dispatch; per-request tags
override matching model tags. These fields do not configure the Anthropic Messages route.

### Compaction options

- `compactionModel` (per model, including `modelOverrides`) — preferred compaction model, tried before the active model, chat-role candidates, and a largest-context fallback. It does not switch the active conversation model.
- `remoteCompaction` (provider level or per model) — opts eligible models into provider-native compaction. Supported keys: `enabled`, `api`, `endpoint`, `model`, `v2StreamingEnabled`, `v2Endpoint`, `streamingEndpoint`. Provider-level settings are the baseline; per-model keys override them.

### Allowed provider/model `api` values

- `openai-completions`
- `openai-responses`
- `openai-codex-responses`
- `azure-openai-responses`
- `anthropic-messages`
- `bedrock-converse-stream`
- `google-generative-ai`
- `google-vertex`
- `typesafe`
- `openrouter-decisions`
- `openai-decisions`
- `google-decisions`
- `workers-ai-systemone`

`typesafe`, `openrouter-decisions`, `openai-decisions`, `google-decisions`, and `workers-ai-systemone` are judgment APIs, not chat transports: a model declared with one answers judgment requests and is selected by the `judge` model role. `typesafe` posts TypeSafe's System One body to `{baseUrl}/v1/systemone` (any System One server: TypeSafe, OpenJEV, Kev, self-hosted Clef); `openrouter-decisions` posts the same body to `{baseUrl}/decisions`; `openai-decisions` translates questions and answers to OpenAI's Decisions API at `{baseUrl}/decisions` (the bundled `openai/gpt-6-luna-decisions` row sends the wire model `gpt-6-luna`); `google-decisions` translates them to Google's Gemini Decisions API at `{baseUrl}/decisions` with the key in `x-goog-api-key` (the bundled `google/gemini-decision-1` row); `workers-ai-systemone` posts the System One body to Cloudflare Workers AI at `{baseUrl}/{model id}`, where `<account>` in the base URL is filled from the stored credential's account id or `CLOUDFLARE_ACCOUNT_ID`. Its `headers` carry gateway routing or custom authentication headers for that traffic.
Judgment requests can share image attachments with vision-chat requests. Native OpenAI Decisions, Gemini Decisions, TypeSafe Jev, OpenRouter Jev, and Workers AI judges, plus prompted vision-chat models, support images; text-only candidates are skipped for image requests. `Judge.supportsImages` identifies compatible candidates, and a judge chain with no image-capable model fails explicitly rather than dropping images. Prompted judgments normalize images for the selected candidate, including upscaling undersized rasters and converting WebP for models with STB-backed decoders; native judges continue to receive the original image bytes. When constructing a `NativeJudge` directly for System One, set `supportsImages: true`; `createNativeJudge` derives this flag from the catalog.

Catalog-backed native judges apply the selected model's image bounds. Direct `NativeJudge` constructors can supply `imageInput` bounds explicitly; opting into images does not inherit Jev's size limits for unrelated System One models.

`openrouter-decisions` judges honor the model's `compat.openRouterRouting` and `compat.extraBody` as OpenRouter chat models do, under any base URL: routing (including an `@provider` selector pin) becomes the request's `provider` field, then `extraBody` is merged over the body. `openRouterRouting` accepts only `only` and `order`; for other [provider preferences](https://openrouter.ai/docs/provider-routing) such as `allow_fallbacks` or `data_collection`, set the whole `provider` object in `extraBody`, which replaces the routing block. Other judgment APIs ignore both keys.

```yaml
providers:
   openrouter:
      modelOverrides:
         typesafe/jev-1.14:
            compat:
               extraBody:
                  provider: { only: [typesafe], allow_fallbacks: false, data_collection: deny }
```

OpenAI Decisions forwards embedded `ImageContent.detail`, and different explicit fidelity settings retain separate native image-judgment cache entries. TypeSafe Jev has no image-detail equivalent: detail is ignored on the wire and in cache identity, so requests that differ only by detail can reuse an answer. Omitted detail and explicit `auto` share the default setting.

Image inputs are validated before any candidate runs; malformed images fail as caller errors rather than exhausting the chain. Providers may enforce additional limits. Workers AI Clef accepts at most 4 PNG, JPEG, or WebP images of up to 4 MiB and 16 MP each, 8 MiB in total. Valid padded and unpadded base64, and MIME case variants, share one cache identity.

After image filtering, the same native-only tail policy used for text judgments applies: a failed native judge may fall through to another compatible native, never to a prompted chat model. Filtering removes natives without image support and natives whose image-count cap the request exceeds, so when no compatible native remains, eligible prompted candidates and a vision-capable session-model fallback can still answer. Size bounds never filter a native: each image is fitted into them first (see below).

#### Jev images (experimental)

Native image judgments for Jev are experimental. Direct TypeSafe Jev supports `jev-latest`, `jev-preview`, `jev-1.13.0`, and `jev-1.14.0` (the default `judge` role uses `typesafe/jev-1.14.0`; `jev-latest` is TypeSafe's stable alias and has served `jev-1.14.0` since 2026-10-22). OpenRouter supports `typesafe/jev-1.13`, `typesafe/jev-1.14`, and `~typesafe/jev-latest`.

Images join `state` without replacing it: an object root keeps its fields and gains them under a collision-safe `__omp_judgment_images` key (with a numeric suffix if the key is taken), an array root gains them at the end, and a string root becomes `[original, ...images]`. Direct TypeSafe requests add each image as a referenced `assets` entry and put its reference in `state`, setting `TypeSafe-Danger-Zone-Images: true` only when images are attached; caller-supplied assets (auth gateway) must each be referenced in `state`, `instructions`, or `criteria`, and each split request carries only the assets it references. OpenRouter encodes each image as an `image_url` data URL part and uses neither the TypeSafe header nor a top-level `images` field.

Text-only requests retain their original request shape and bytes. Image support is limited to the listed TypeSafe Jev and OpenRouter Jev models; it does not imply support for other System One-compatible servers or OpenRouter Decisions models.

Both paths accept PNG and JPEG of 280–1568 pixels per side and 78,400–2,458,624 pixels in total, and reject anything else rather than resizing it. The judge chain therefore fits every image into a native judge's bounds before sending: an image already inside them keeps its original bytes; any other is scaled down past a maximum, or up toward a minimum as far as the maximums allow, without distortion, then padded with its top-left pixel when an extreme aspect ratio still leaves a side short (a 401×41 toolbar crop becomes 1568×160 centered on 1568×280), and re-encoded as PNG, or JPEG when the PNG exceeds the byte cap. TypeSafe Jev has no image-detail equivalent, so `ImageContent.detail` is ignored on direct TypeSafe requests.

[Box questions](https://docs.typesafe.ai/primitives/box) (`{ type: "box", instructions, image }`) need Jev 1.14 and go only to TypeSafe and OpenRouter Decisions judges; the chain skips every other candidate for a request that has one, with no prompted or session-model fallback. `image` indexes the request's `images` and never reaches the wire, so `instructions` must still name the image to search among several. Jev answers with edges as fractions of the image it was sent; when fitting padded that image, the chain maps the edges back onto the image you passed and clamps any edge that lands in the padding.

See TypeSafe's [image documentation](https://docs.typesafe.ai/images) and OpenRouter's [multimodal Decisions guide](https://openrouter.ai/docs/guides/community/multimodal-decisions) for their image constraints.

OpenRouter's guide lists a 256 px minimum side, but a [report of a live Jev 1.14 request](https://github.com/can1357/oh-my-pi/pull/15887#issuecomment-6218295982) says a 270×300 PNG received HTTP 400; the 280 px minimum side is intentional and remains in effect.

For example, configure TypeSafe Jev as the judge and attach an image in JavaScript or Python:

```yaml
modelRoles:
   judge: typesafe/jev-1.14.0
```

```js
await judge(state, question, { images: ["./chart.png"] });
```

```python
await judge(state, question, images=["./chart.png"])
```

A model or `modelOverrides` entry may also use a runner API, which serves one model `kind`; `RUNNER_API_KINDS` in `packages/catalog/src/types.ts` lists them (for example `openai-images` serves `image`, `openai-embeddings` serves `embedding`, `openai-speech` and `minimax-speech` serve `tts`, `openai-transcriptions`/`openai-chat-audio`/`tencent-asr`/`volcengine-asr`/`xai-stt` serve `stt`, and `openrouter-video`/`minimax-video` serve `video`). `web-search` is built in and cannot be named here, so neither can `kind: search`. `kind` defaults to the api's kind (`chat` for chat transports), and an explicit `kind` must be one its api serves. Chat transports serve `chat` and `tiny` (small models for the `tiny`, `memory`, and `judge` roles); those that `generate_image` runs (`openai-responses`, `openai-codex-responses`, `google-generative-ai`) also serve `image`: on `openai-responses`, the image is generated through the Responses `image_generation` tool, carried by a GPT-5+ chat model on the same provider, instead of `/images/generations`. This moves discovered gateway models to the image role:

```yaml
providers:
   my-gateway:
      api: openai-responses
      discovery:
         type: openai-models-list
      modelOverrides:
         gpt-image-2:
            api: openai-images # kind: image, generated via /images/generations
         gpt-image-1.5:
            kind: image # stays on openai-responses, generated via the hosted image tool
```

A configured `kind`, explicit or implied by a runner API, outranks the bundled catalog's classification of the same id and survives `modelOverrides` and refreshes.

Loading models.yml checks a `modelOverrides` `kind` only against an api the file names: the override's own `api`, or that of a `models` entry with the same id. A built-in or discovered model gets its api later, so its override `kind` is checked against that api when the override applies; a kind the api does not serve is ignored and logged. An `api` override without `kind` takes a runner API's kind, keeps a kind the new api still serves, and otherwise makes the model `chat`. A `models` entry that redefines a built-in id on a different api follows the same rule, so redefining an image row on `openai-completions` makes it `chat`.

### Allowed auth/discovery values

- `auth`: `apiKey` (default), `none`, or `oauth`. `none` and `oauth` waive the custom-provider `apiKey` requirement, but `oauth` does not create credentials or register a login flow. It forces OAuth-style request shaping; a usable credential must come from stored auth, environment, or a configured key. Custom `anthropic-messages` models also use OAuth-style shaping when `auth` is omitted; set `auth: apiKey` for plain API-key shaping.
- `discovery.type`: `ollama`, `llama.cpp`, `lm-studio`, `openai-models-list`, `proxy`, `litellm`, `openrouter`, or `apple-foundation-models`. Apple's transport is registered implicitly on supported Macs; `apple-foundation-models` is not an allowed `api` value in this YAML schema.
- `discovery.injectV1`: optional boolean, default `true`, for `openai-models-list`. Set `false` to fetch the model list from `{baseUrl}/models` without injecting `/v1` — for gateways that root their OpenAI-compatible surface at a versioned path (e.g. `https://api.opper.ai/v3/compat`) where the forced `/v1/models` returns a different, smaller model list. Query strings in `baseUrl` are ignored, matching the default mode.
- `discovery.advertisedReasoning`: optional boolean, default `true`, for `openai-models-list`, `lm-studio`, and `proxy`. Discovery reads what a `/v1/models` row states about its own reasoning surface (`supported_reasoning_levels` / `default_reasoning_level`, or the OpenRouter-style `reasoning: { supported_efforts, default_effort, mandatory }` object, plus a boolean `reasoning`, top-level or under `metadata`; a row sending both ladder shapes keeps the flat ladder and its default) and lets it outrank the bundled-reference guess, so a gateway that dispatches with its own catalog offers exactly the tiers its route accepts. A row that lists `none` gets `reasoningDisableMode: none-effort`, so a thinking-off request sends the off-switch instead of being clamped to the lowest tier. An advertised ladder also pins `defaultLevel` inside itself, so catalog policy cannot inject a tier the row omits. A row reporting `reasoning: false` overrides a reasoning-enabled reference for that id. Set the flag to `false` when an endpoint advertises levels its route rejects: discovery then builds each model's thinking surface from the bundled reference alone. A row that says nothing about reasoning is unaffected either way. Explicit `modelOverrides.<id>.thinking` and `compat.supportsReasoningEffort` still win over both. `litellm` does not accept the flag: its authoritative reasoning metadata comes from `/model_group/info`, so the setting would only apply to its `/v1/models` fallback.
- `transport`: `pi-native` only. When set, every model under that provider is sent to an `omp auth-gateway` compatible `baseUrl` via `POST /v1/pi/stream`; `apiKey` is the gateway bearer. The provider's model list is the gateway's: omp reads it from `GET /v1/pi/models`, so models the gateway discovered at runtime are selectable and models it cannot route disappear. A gateway without that route leaves the provider on the bundled list.
- `imageInputDecoder`: `stb` only. Set this on a custom model or `modelOverrides` entry when the serving backend uses an STB-compatible image decoder that cannot accept WebP; OMP converts attached and historical WebP images before provider dispatch.
- `imageCountBudget`: positive integer. Set this on a custom model or `modelOverrides` entry to state how many images one request to its host may carry. It replaces the catalog budget, which is 5 for a provider no catalog rule names. A gateway in front of a vendor with a higher limit needs it: once a session holds more images than the budget, OMP drops the oldest ones, which changes the cached prompt prefix.
- `snapcompactShape`: `{ variant, frameSize? }`. Set this on a custom model or `modelOverrides` entry to choose the snapcompact frame shape its archive pages use, in place of the shape OMP picks for the model line. `variant` is a `snapcompact.shape` value other than `auto` (for example `11on16-bw`); `frameSize` is the frame edge in px, an integer from 64 to 2576, and defaults to the variant's own. The `snapcompact.shape` setting, when not `auto`, still wins, the frame is still shrunk to the host's `image-max-edge`, and billing estimates still follow the model.
- `tokenizer`: opt into a specific embedded local tokenizer when a proxy's model id is ambiguous or noncanonical. Allowed values: `claude-v3`, `claude-v47`, `claude-v5`, `claude-v5-sonnet`, `qwen3`, `deepseek-v3`, `kimi-k2`, `glm5`, `cl100k` (OpenAI GPT-3.5 and GPT-4) and `o200k` (OpenAI GPT-5 and later). Omit it to use catalog identity policy; models without one count in o200k. DeepSeek V3, V3.1, V3.2, R1 and V4 share one 128,000-piece base BPE, so every DeepSeek model resolves to `deepseek-v3` and counts exactly; `countTokens(text, "deepseek-v4")` from the SDK accepts the generation alias and uses that same table.

## Validation rules (current)

### Full custom provider (`models` is non-empty)

Required:

- `baseUrl`
- `apiKey` unless `auth: none` or `auth: oauth`
- `api` at provider level or each model

### Override-only provider (`models` missing or empty)

Must define at least one of:

- `baseUrl`
- `apiKey`
- `auth: none`
- `headers`
- `compat`
- `disableStrictTools: true`
- `guardrailIdentifier`
- `requestMetadata`
- non-empty `modelOverrides`
- `discovery`
- `remoteCompaction`

### Discovery

- `discovery.timeoutMs` overrides that provider's runtime HTTP probe timeout in milliseconds. It must be a positive finite number.
- Without an override, Ollama and llama.cpp loopback probes use short endpoint-specific budgets (150–250 ms); remote/LAN probes use 10 s. Generic model-list and proxy probes default to 10 s.
- `discovery` requires provider-level `api`, except `discovery.type: proxy` (per-model wire auto-detected).

### Remote compaction

`remoteCompaction` is independently sufficient for an override-only provider.
It supports `enabled`, `api`, `endpoint`, `model`, `v2StreamingEnabled`,
`v2Endpoint`, and `streamingEndpoint`.

`openai-responses` models on Amazon Bedrock's OpenAI routes (`/openai/…` on
`bedrock-runtime.<region>.amazonaws.com` or `bedrock-mantle.<region>.api.aws`,
Mantle's `/v1` base, the runtime FIPS host, and PrivateLink hosts of both endpoints)
use native OpenAI compaction without an opt-in, for any provider id. Set
`enabled: false` to turn it off, or `v2StreamingEnabled: false` to keep only
the V1 `/responses/compact` request. See [compaction](./compaction.md).

Bedrock Converse Claude models compact natively through a Bedrock Runtime side request on AWS endpoints;
a custom non-AWS `baseUrl` needs `remoteCompaction.enabled: true`, and `enabled: false` opts out. See
[compaction](./compaction.md#summary-generation). The separate Anthropic Messages `/anthropic` route has
its own [setup](./models-compat.md#claude-on-bedrocks-anthropic-messages-api-anthropic).

### Model value checks

- `id` is required and non-empty; optional `name`, model `baseUrl`, `contextPromotionTarget`, and `compactionModel` must also be non-empty
- custom `models` entries require positive `contextWindow` and `maxTokens` when provided; the current auxiliary positivity check does not cover `modelOverrides`
- on both custom models and overrides, `maxContextWindow` must be a positive safe integer no smaller than `contextWindow` when both are set

### Unknown compatibility keys

Unknown keys in provider, model, and `modelOverrides` `compat` blocks produce non-fatal warnings: a notification at interactive startup, and a stderr line in print and RPC modes and when listing models (including JSON output; stdout is unchanged). Each warning names the config file and the dotted key path; model array entries use zero-based indices, as schema errors do. The configuration still loads and unknown keys are preserved for forward compatibility. A registry reports each unknown key path only once, even after forced refreshes or re-reading an unchanged file.

Known record-level keys, at the top level of `compat` and inside its `whenThinking` override, come from both the models.yml compatibility schemas and the runtime compatibility vocabulary (wire axes). The schemas validate only a curated subset, so a runtime-recognized key such as `streamFirstEventTimeoutMs` does not warn merely because the file schema omits it. A nested `whenThinking.whenThinking` still warns: a thinking override cannot contain another thinking override. Thinking and catalog axes belong outside `compat` and are not included. Other nested checking follows only schema-declared fixed-field objects, including routing blocks and `reasoningEffortMap`; open maps such as `extraBody` accept arbitrary keys and nested payloads. Runtime extension provider registrations are not checked against the file schema: they can register custom APIs with their own compatibility fields.

The runtime vocabulary is not filtered by the provider's `api`: a wire key that only another API family reads (for example an Anthropic-only key in an `openai-completions` provider) does not warn, even though it has no effect there.

### Command-resolved secrets

Provider `apiKey` values and provider/model `headers` values may start with `!` to read a secret from command stdout. Commands run asynchronously with a 10 s timeout; stdout is trimmed, and empty/failing commands are omitted. Loading or inspecting the catalog does not execute them: credentials resolve when a request or online credential probe needs them.

```yaml
providers:
   openai:
      apiKey: "!op read op://dev/openai/api-key"
      headers:
         X-Team-Key: "!bw get password omp-team-key"
```

Successful command outputs are cached for the process lifetime, and concurrent requests share an in-flight execution. Failures back off for 30 seconds. Refresh callers that request `refreshCommandCredentials` (including the model hub's explicit refresh) and 401 credential recovery invalidate the relevant cached API keys and headers; an ordinary catalog refresh does not. Runtime API-key overrides, including `--api-key`, take precedence over configured credentials.

## Merge and override order

ModelRegistry composition order:

1. Load `models.yml` / `models.yaml` to establish provider overrides, custom models, model overrides, and discovery configuration.
2. Load built-in models from `@linxiraos/pi-catalog` (`getBundledProviders` / `getBundledModels`), applying provider overrides and context policies.
3. Merge cached and runtime-discovered rows. Authoritative provider catalogs can replace their bundled chat roster.
4. Merge configured custom `models`, then extension-registered models:
   - a matching `provider + id` replaces transport metadata and patches defined model fields
   - otherwise append a model, filling omitted metadata from a bundled reference or local defaults
5. Collapse effort-tier variants, apply `modelOverrides`, and select configured extended windows.
6. Apply provider Bedrock fields, runtime provider overrides, discovery wire policies, and extension OAuth catalog projections.

Background discovery repeats the merge with custom definitions and model overrides applied after
the discovered rows, so explicit user configuration remains effective.

### Provider-model cache and static fingerprint

Cached per-provider model lists are persisted in `models.db` (schema version 13) as materialized
models. A materialization-policy stamp includes the application version, builder version, and
compiled-rule hash; incompatible rows are invalidated. Request-header values are never persisted
and must be restored from trusted local metadata or configuration.

`static_fingerprint` hashes the current static slice and merge policy. It is recomputed from the
array's current contents, not stored on the array. When a fresh authoritative cache matches and no
headers remain unresolved, `resolveProviderModels` can skip the full merge. Additive shared-catalog
caches still reapply static rows, and returned models pass through variant collapsing.
The model-manager default cache TTL is two hours (individual providers can override it);
non-authoritative snapshots use a five-minute retry interval.

### Shared catalog refresh

The bundled catalog remains the startup and offline baseline. Startup loads configuration and cached rows, materializing provider slices lazily; a local-only credential-scoped hydration pass precedes selector validation. Background refresh fetches the shared models.dev catalog through `https://catalog.stencil.so/models.json.zstd` for supported providers. New model IDs are merged additively into each provider's bundled slice, normalized through that provider's catalog descriptor, and persisted in the model-cache database. This allows newly published models to appear without waiting for a new OMP binary.

Remote rows can supply current limits, pricing, modalities, and capability flags for newly added IDs, but they cannot introduce code, arbitrary headers, or an unregistered provider. Providers whose descriptors declare endpoint discovery authoritative use that result for their available chat roster. The shared catalog is not authoritative: it does not remove bundled models when a remote row disappears.

Fresh cached snapshots avoid a network request. If refresh fails, OMP keeps the last usable cached snapshot and marks it stale; without a cache, it falls back to the bundled catalog. Provider discovery state records `source` (`bundled`, `models.dev`, `provider`, or `cache`) and `fetchedAt` so callers can distinguish current remote data from an offline fallback.

## Provider and model identity

The registry retains concrete `provider` + `id` identities. Use an exact
`provider/modelId` selector when the same model id exists under multiple providers. Session state
and transcripts record the concrete provider/model that executed the turn.

Provider defaults vs per-model overrides:

- Provider `headers`, `compat`, and `remoteCompaction` are baselines.
- Model `headers` override provider header keys.
- `modelOverrides` can override model metadata (`name`, `api`, `kind`, `reasoning`, `thinking`, `input`,
  `imageInputDecoder`, `imageCountBudget`, `snapcompactShape`, `tokenizer`, `supportsTools`, `cost`, `promptCache`, `premiumMultiplier`, `voice`, `speechFormats`, `contextWindow`,
  `maxContextWindow`, `maxTokens`, `omitMaxOutputTokens`, `preferWebsockets`, `headers`, `compat`,
  `contextPromotionTarget`, `compactionModel`, and `remoteCompaction`).
- `compat` is deep-merged for nested routing blocks (`openRouterRouting`, `vercelGatewayRouting`,
  `extraBody`, and `whenThinking`).

## Prompt cache lifetimes

`promptCache` states how long the provider keeps a prompt cache entry alive for each retention tier
OMP can request (`short` is normally the default; Anthropic OAuth subscriber requests default to
`long` where supported, unless an explicit retention setting or `PI_CACHE_RETENTION` overrides it). Values are seconds and are
estimates: providers publish ranges, so pick the conservative end.

```yaml
providers:
   anthropic:
      modelOverrides:
         claude-sonnet-5:
            promptCache: { short: 300, long: 3600 }
```

An explicit `promptCache` replaces the model's catalog lifetimes rather than
merging with them: `promptCache: {}` disables warming for that model, and a
`short`-only value does not inherit a catalog `long` lifetime. For a matching
model, `modelOverrides.promptCache` has highest priority. A runtime-registered
model definition replaces the matching YAML `models` definition for lifetime
selection, even when the runtime `promptCache` is omitted: the actual effective
model's catalog defaults apply instead of the YAML lifetime. Without a runtime
replacement, the matching YAML lifetime applies, or catalog defaults if absent.

The ordinary `bun run gen:models` command recomputes bundled prompt-cache
lifetimes from current catalog policy; there is no separate cache-regeneration
command.

Direct Anthropic keeps its existing 5 min / 1 h lifetimes (`short: 300`, `long: 3600`),
defaulting to 5 min for API keys and 1 h for OAuth subscriber sessions; API keys can
explicitly select `long`. Factory Droid's Claude models have the same 5 min / 1 h lifetimes and
default to 5 min; `long` writes 1 h entries on the Anthropic, Vertex, Bedrock and Azure upstreams
and stays 5 min elsewhere. Claude on native Amazon Bedrock Converse has a 5 min TTL; 1 h is
available only where both catalog metadata and the request wire support it. Claude on
Bedrock Runtime or Mantle's Anthropic Messages route has a 5 min lifetime under existing
request support; an explicit `long` request falls back to `short` when unsupported. Other Amazon Bedrock models,
including Nova and GPT, are not enabled for warming. A model without a lifetime for the
retention tier actually used is never warmed; custom models and `modelOverrides` can opt in
with `promptCache` once the backing cache behavior is known. See `providers.cacheWarming` in
[Settings](./settings.md).

## Usage costs and time-based pricing

OMP estimates token costs from the selected provider/model's catalog pricing, preferring server-reported monetary costs when available. Completed messages retain their recorded costs: crossing a pricing boundary, switching models, or reopening a session does not reprice accumulated usage.

For the first-party `deepseek` provider, the catalog follows [DeepSeek's official pricing](https://api-docs.deepseek.com/quick_start/pricing):

- Peak hours are **Monday–Friday, 01:00–04:00 and 06:00–10:00 UTC** (start inclusive, end exclusive). All other times, including weekends, cost **50% of peak rates**.
- Flash pricing covers `deepseek-flash` and the retired-but-still-accepted `deepseek-v4-flash` and `deepseek-v4-flash-vision-exp` ids, all billed at the Flash card. Peak rates per million tokens are $0.30 uncached input, $0.006 cached input, and $1.20 output.
- `deepseek-v4-pro` initially uses peak rates of $1.32 uncached input, $0.044 cached input, and $3.96 output per million tokens. From **2026-09-14 04:00 UTC**, its estimates use the Flash rate card, with the same peak/off-peak schedule.

Some catalog prices change on a date without a peak/off-peak tariff. Gemini 4 Argon on `google`, `google-vertex`, and `cursor` is estimated at $2 input / $0.10 cached input / $10 output per million tokens through 2026-11-30, and at Google's $4 / $0.20 / $20 list price from **2026-12-01 08:00 UTC** (midnight US Pacific). The request's timestamp picks the price, so a model loaded before the change prices later requests at the new rate without a catalog update, and the model browser and `omp models --json` show the price in force.

Local estimates use the assistant message's **request-start timestamp** to choose both the rate card and tariff for the whole request. This is OMP's estimation convention: DeepSeek's pricing page does not specify how its server bills a request spanning a boundary. When importing historical usage without recorded cost, the stats importer leaves scheduled pricing unpriced if no request timestamp can be recovered, rather than choosing a wall-clock tariff.

The status line's `cost` segment appends **↑** for peak or **↓** for off-peak pricing on the **currently active provider/model**, using the current wall clock. It refreshes at tariff boundaries even while idle; the arrow is not a label for the accumulated session total. Models without a peak/off-peak tariff, including dated price changes and explicit flat-price overrides, show no arrow.

An explicit model `cost` in `models.yml`, including `modelOverrides`, is a flat-price override and disables inherited time-based pricing for that model. Omitting `cost` preserves catalog pricing. `models.yml` does **not** configure a `timeBased` schedule; that metadata belongs to the catalog's [KDL pricing rules](../packages/catalog/src/compat/rules/README.md#time-based-pricing).

A new custom model in `models.yml` that omits `cost` inherits its bundled reference row's card,
schedule included. References are matched by model id and prefer larger context/output limits,
then complete cache pricing and first-party OpenAI rows. A same-provider, same-id custom entry
instead preserves the existing model's pricing when `cost` is omitted. Generic proxy and
OpenAI-model-list discovery keeps pricing local-unknown (zero) rather than borrowing upstream
prices; rich provider discovery such as LiteLLM can supply its own prices. Stats marks a
zero-priced request with no rate card as **unpriced** — excluded from cost estimates instead of
counted as free — so a custom-provider model shows `N/A` until its `models.yml` entry sets
`cost` or its id resolves to a bundled reference row.

## Runtime discovery, resolution, compatibility, and examples

- [Runtime discovery, auth and model resolution](./models-runtime.md)
- [Compatibility, routing fields and examples](./models-compat.md)
