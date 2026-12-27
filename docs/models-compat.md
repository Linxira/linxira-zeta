# Model Compatibility, Routing, and Examples

Back to [models](./models.md).

## Compatibility and routing fields

The `compat` block supplies sparse overrides to `packages/catalog/src/compat/resolve.ts`, after
endpoint detection and the KDL provider/model rules in `packages/catalog/src/compat/rules/`.
The YAML schema is constructed in `packages/coding-agent/src/config/models-config-schema-bundle.ts`.
The resolved shape depends on the model's API: `OpenAICompat` is the sparse OpenAI input type, while
chat-completions and Responses transports consume their corresponding resolved records from
`packages/catalog/src/types.ts`.

Endpoint-specific exceptions that interact with these fields are cataloged in [Provider endpoint constraints](./provider-endpoint-constraints.md).

`models.yml` supports the following keys (all optional; unset uses catalog rules and endpoint defaults).
Fields only affect APIs whose resolved compatibility record declares them:

Request shaping:

- `supportsStore` — emit `store: false` on requests. Default: auto (off for non-standard endpoints).
- `supportsDeveloperRole` — use the `developer` system role for reasoning models instead of `system`. Default: auto.
- `supportsMultipleSystemMessages` — preserve separate leading system/developer messages instead of coalescing them. Default: auto (known OpenAI-compatible hosted APIs preserve; strict-template/local hosts coalesce).
- `supportsUsageInStreaming` — send `stream_options: { include_usage: true }` to receive token usage on streaming responses. Default: auto (normally on, off for Cerebras hosts).
- `maxTokensField` — `"max_completion_tokens"` or `"max_tokens"`. Default: auto.
- `supportsToolChoice` — allow the `tool_choice` parameter. Default: auto. Set `false` for endpoints that 400 on `tool_choice` (e.g. DeepSeek when reasoning is on).
- `supportsForcedToolChoice` — accept a forced `tool_choice` that requires a specific tool. Default: auto. When `false`, a forced selector is downgraded to `auto` so the tool stays available for endpoints that reject forced tool calls (e.g. some thinking-required OpenAI-compatible models).
- `disableReasoningOnForcedToolChoice` — drop `reasoning_effort` / OpenRouter `reasoning` whenever `tool_choice` forces a call. Default: auto (Kimi/Anthropic-fronted endpoints).
- `disableReasoningOnToolChoice` — drop reasoning fields whenever any `tool_choice` is sent. Default: auto (DeepSeek reasoning models).
- `disableReasoningWithTools` — suppress reasoning when tools are present even without forced tool choice. Default: `false` unless catalog policy overrides it.
- `alwaysSendMaxTokens` — always send a max-token field when the caller did not provide one. Default: auto (Kimi-family models derive TPM limits from `max_tokens`).
- `strictResponsesPairing` — Responses-API tool-call/result history must be strictly paired. Default: auto (Azure OpenAI, GitHub Copilot).
- `statefulResponses` — enable or disable stored `previous_response_id` chaining for `openai-responses`. Enabling it sends `store: true` and delta input on later turns; disabling it replays full context with `store: false`. Precedence: call option > `PI_OPENAI_STATEFUL` > `compat.statefulResponses` > `compat.officialEndpoint` (on for official OpenAI, off elsewhere). This key does not enable `officialEndpoint` or official-only fields such as `text.verbosity`; it does not change Codex or Azure Responses behavior.
- `streamIdleTimeoutMs` — stream-watchdog idle-timeout floor in ms for slow reasoning hosts. Default: auto (GLM coding-plan hosts, direct DeepSeek reasoning).
- `streamMarkupHealingPattern` — recover leaked stream control markup with the `kimi`, `dsml`, `qwen`, or `thinking` grammar. Default: endpoint/model policy.
- `cacheControlFormat` — `"anthropic"` to include Anthropic-style prompt-cache markers in chat-completions payloads. Default: auto (OpenRouter `anthropic/*` models).
- `supportsLongPromptCacheRetention` — host honors `prompt_cache_retention: "24h"` on the Responses API. Default: auto (api.openai.com).
- `supportsImageDetailOriginal` — allow the Responses API's nonstandard `detail: "original"` image
  mode where the endpoint supports it. Default: `true` for OpenAI, Azure OpenAI, and Codex;
  `false` for other hosts, including custom/local endpoints, xAI, and Copilot. Custom hosts receive
  `auto` for snapcompact frames and computer screenshots unless they opt in with
  `compat.supportsImageDetailOriginal: true`. An explicit `false` also overrides the known-host default.
- `supportsConfigurationUpdate` — let the Responses API change `reasoning.effort` mid-session through a `configuration_update` input item while the request-level effort stays pinned for prompt caching (GPT-6 Astra). Default: auto (`true` for `gpt-6-astra` on every host, `false` otherwise). Set `false` for custom `openai-responses` / `openai-codex-responses` endpoints that reject the item type with HTTP 400; effort changes are then sent as the top-level `reasoning.effort` and no update items are emitted.
- `supportsSteering` — let the Codex WebSocket transport send `response.steer`, so a message typed while the model responds joins that response instead of waiting for the next request. Default: auto (`true` for the GPT-6 family). Set `false` for proxies that reject the event.
- `extraBody` — extra top-level fields merged into every request body (gateway hints, controller selectors, etc.).

Image handling:

- `stripImageInput` — drop image parts before an `openai-completions` request is encoded (including the OpenRouter chat fallback, `PI_OPENROUTER_RESPONSES=0`). The catalog's
  class rules set it for model lines that endpoints commonly serve as text-only (e.g. the DeepSeek class),
  independently of the provider's own `input` declaration, so a model can declare `input: [text, image]`
  and still send no image. Per-model `compat` is deep-merged over those rules and wins: set
  `stripImageInput: false` for an id whose endpoint really accepts `image_url` — a vision-augmenting
  proxy, for example. Default: auto (catalog class and provider rules). The Responses and Anthropic/Google
  encoders ship the modalities the model declares, as does the `pi-native` transport (it forwards the
  original context to the gateway, so the guard never runs client-side and the `images` column reports
  the declared `input`).

Reasoning / thinking:

Custom models and overrides may define `thinking` with required `mode` and `efforts`, plus
`defaultLevel`, `effortMap`, `supportsDisplay`, and `requiresEffort`. Modes are `effort`, `budget`,
`google-level`, `anthropic-adaptive`, and `anthropic-budget-effort`. Efforts are ordered
`minimal|low|medium|high|xhigh|max`. Legacy `levels` or `minLevel`/`maxLevel` shapes are normalized to
`efforts`; explicit `efforts` wins over either.
`requiresEffort` defaults to auto-detection; set it to `false` only when the
configured backend has been verified to accept an explicit reasoning-off
request. This keeps the `:off` selector from being clamped to the lowest effort.

For a custom model with the default `thinkingFormat: openai`, `--thinking off`
has no explicit off payload on `openai-completions`: when `reasoning_effort` is
sent, it requests the first effort listed in `efforts`, even with
`requiresEffort: false` (for example, `efforts: [low, medium, high]` sends
`reasoning_effort: low`), so list efforts lowest-first. Turning reasoning off
requires a request shape the server treats as off; for example,
`thinkingFormat: qwen-chat-template` sends
`chat_template_kwargs: { enable_thinking: false }`.

- `supportsReasoningEffort` — accept `reasoning_effort`. Default: endpoint/model policy; supported dialects can vary within a provider.
- `supportsReasoningParams` — whether request shaping may send reasoning params at all. Default: auto (off for GitHub Copilot chat-completions).
- `supportsReasoningSummary` — allow Responses reasoning summaries. Default: endpoint/model policy; set `false` for endpoints that reject `reasoning.summary`.
- `reasoningEffortMap` — partial map from internal effort levels (`minimal|low|medium|high|xhigh|max`) to provider-specific strings (e.g. Fireworks GLM maps `minimal -> "none"`).
- `thinkingFormat` — request shape for thinking: `"openai"` (`reasoning_effort`), `"openrouter"` (`reasoning: { effort }`), `"zai"` (`thinking: { type: "enabled" }`), `"qwen"` (top-level `enable_thinking`), or `"qwen-chat-template"` (`chat_template_kwargs.enable_thinking`). Default: endpoint/model policy, normally `"openai"`.
- `qwenTemplateReasoningEffort` — route the selected effort onto the Qwen 3.8+ chat template's `reasoning_effort` kwarg (`chat_template_kwargs.reasoning_effort`, plus the top-level field on the `qwen` dialect). Default: catalog policy (enabled for Qwen 3.8+ on LM Studio, llama.cpp discovery, and vLLM). Set `false` for strict servers that reject unknown `chat_template_kwargs`; effort selections are then not sent for the Qwen dialects and the template runs at its own default.
- `reasoningContentField` — assistant field carrying chain-of-thought: `"reasoning_content"`, `"reasoning"`, or `"reasoning_text"`. Default: auto.
- `requiresReasoningContentForToolCalls` — assistant tool-call turns must round-trip the reasoning field. Default: endpoint/model policy (including DeepSeek, Kimi, and reasoning-enabled OpenRouter).
- `allowsSyntheticReasoningContentForToolCalls` — allow a placeholder reasoning field when a prior assistant tool-call turn lacks provider reasoning content. Default: endpoint/model policy; set `false` for providers that validate the exact reasoning value.
- `requiresAssistantContentForToolCalls` — assistant tool-call turns must include non-empty text content. Default: endpoint/model policy (including Kimi and direct DeepSeek reasoning).
- `whenThinking` — partial compat overrides applied only when a request actually engages thinking mode (deep-merged over the baseline compat).

Tool / message normalization:

- `requiresToolResultName` — tool-result messages need a `name` field (Mistral). Default: auto.
- `requiresAssistantAfterToolResult` — a user message after a tool result needs an assistant turn in between. Default: auto.
- `requiresThinkingAsText` — convert thinking blocks to text wrapped in `<thinking>` delimiters (Mistral). Default: auto.
- `requiresMistralToolIds` — normalize tool-call ids to exactly 9 alphanumeric chars. Default: auto.
- `supportsStrictMode` — accept the per-tool `strict` field on tool schemas. Default: conservative auto-detect per provider/baseUrl.
- `toolStrictMode` — `"all_strict"` forces strict on every tool, `"none"` forces it off; unset uses endpoint/model policy (normally mixed, all-strict on Cerebras hosts).

Gateway routing (only applied when `baseUrl` matches the gateway):

- `openRouterRouting.only` / `openRouterRouting.order` — provider routing on `openrouter.ai` (see <https://openrouter.ai/docs/provider-routing>).
- `vercelGatewayRouting.only` / `vercelGatewayRouting.order` — provider routing on `ai-gateway.vercel.sh` (see <https://vercel.com/docs/ai-gateway/models-and-providers/provider-options>).

Provider-level `compat` is the baseline; per-model `compat` is deep-merged on top, with
`openRouterRouting`, `vercelGatewayRouting`, `extraBody`, and `whenThinking` merged as nested objects.

### Anthropic compatibility (`anthropic-messages`)

For `anthropic-messages` models the runtime uses a separate `AnthropicCompat` shape
(`packages/catalog/src/types.ts`). The `models.yml` schema exposes the strict-tools opt-out as a
top-level provider field; inside `compat` it honors every shared key that also names an
`AnthropicCompat` field: `supportsContextManagement`, `supportsEagerToolInputStreaming`,
`supportsForcedToolChoice`, `allowAnthropicHeaderOverrides`, `requiresToolResultId`,
`replayUnsignedThinking`, `bedrockMessagesApi`, `stripImageInput`, and `streamIdleTimeoutMs`. Other Anthropic-side knobs
are supplied by built-in catalog metadata and are not configurable here — `applyCompatOverrides`
drops override keys the resolved shape does not declare.

### Bedrock compatibility (`bedrock-converse-stream`)

The same `compat` slot accepts `promptCacheMode` (`none`, `automatic`, or `explicit`),
`supportsLongPromptCacheRetention`, `promptCacheMinimumTokens`,
`promptCacheMaximumCheckpoints`, `supportsForcedToolChoice` (forced `any`/`tool` choices
fall back to `auto` when `false`; built in for Claude Opus/Sonnet 5.5), and
`supportsThinkingBindingControls` for Bedrock models. Prefix-bound Claude models (Fable 5.1+,
Opus/Sonnet/Haiku 5.5) send `thinking.block_binding`, the `thinking-binding-controls-2026-08-01`
beta and the `/input_transformations` response path by default; set
`supportsThinkingBindingControls: false` for a gateway or region that rejects them. Local
prefix-binding safeguards stay on, and a prefix-mismatch rejection is retried once with
bound thinking stripped.

By default `bedrock-converse-stream` requests go to `bedrock-runtime.{region}.amazonaws.com`.
An explicit per-request region or a model ARN's region wins. Otherwise an ambient region from
`AWS_REGION`/`AWS_DEFAULT_REGION`/the AWS profile is used when compatible with the inference
profile's geo prefix; a compatible guardrail ARN region or the geo's default region is the
fallback. Models without a recognized geo prefix use the ambient region, then the guardrail ARN
region, then a regional `baseUrl` region, then `us-east-1`. Set `baseUrl` on `providers.amazon-bedrock`
(or on a custom provider using
`api: bedrock-converse-stream`) to send requests somewhere else instead — a VPC/PrivateLink
endpoint, a FIPS host, or a gateway. Any path or query string on the `baseUrl` is kept — the path
as a prefix, the query appended to the final URL (and included in SigV4's canonical request when
signing) — so `{baseUrl}/model/{id}/converse-stream[?query]` is the final URL. That covers gateways
that authenticate via a query parameter instead of a header:

```yaml
providers:
   amazon-bedrock:
      baseUrl: https://vpce-0123456789abcdef0.bedrock-runtime.us-east-1.vpce.amazonaws.com
```

One host shape is not taken literally: a `baseUrl` of exactly
`bedrock-runtime.{region}.amazonaws.com` is AWS's own endpoint, and its region segment is replaced
with the resolved region — signing has to match the region it sends to, and every bundled Bedrock
model already carries such a `baseUrl`. Use a distinct host (VPC endpoint, `-fips`, gateway) to
pin an origin exactly.

For models without a recognized geo prefix, a regional `baseUrl` sets the region when the ambient
and guardrail ARN regions are unset. SigV4 signs with that region instead of the `us-east-1` default.
An ambient region or region-scoped model id/ARN overrides it. A gateway that accepts a bearer token
instead of SigV4 needs no AWS signing credentials: set the
provider's `apiKey` (or `AWS_BEARER_TOKEN_BEDROCK`) and signing is skipped. Region resolution still
controls AWS's default host.

### Claude on Bedrock's Anthropic Messages API (`/anthropic`)

Amazon Bedrock also serves Claude through the Anthropic Messages API, under `/anthropic` on both of
its endpoints. AWS recommends `bedrock-runtime` for new applications
([Inference using Anthropic Messages API](https://docs.aws.amazon.com/bedrock/latest/userguide/inference-messages-api.html)).
Claude Opus 4.7 and later are served here; Opus 4.6 and earlier stay on Converse
([Claude in Amazon Bedrock](https://platform.claude.com/docs/en/build-with-claude/claude-in-amazon-bedrock)).

| Route           | Base URL                                                   | Provider         | Model id                                               |
| --------------- | ---------------------------------------------------------- | ---------------- | ------------------------------------------------------ |
| bedrock-runtime | `https://bedrock-runtime.<region>.amazonaws.com/anthropic` | `amazon-bedrock` | inference profile, e.g. `us.anthropic.claude-opus-5-5` |
| bedrock-mantle  | `https://bedrock-mantle.<region>.api.aws/anthropic`        | `bedrock-mantle` | `anthropic.claude-opus-5-5`                            |

The FIPS host (`bedrock-runtime-fips.<region>.amazonaws.com`) and AWS PrivateLink endpoint-specific
hosts (`<vpce-id>[-<az>].bedrock-runtime.<region>.vpce.amazonaws.com`, likewise for
`bedrock-runtime-fips` and `bedrock-mantle`) are recognized as the same routes. A VPC endpoint with
private DNS enabled needs no change: it answers on the public hostnames
([Bedrock VPC endpoints](https://docs.aws.amazon.com/bedrock/latest/userguide/vpc-interface-endpoints.html)).

Define the model under the provider shown in the table, with `api: anthropic-messages`. Those two
provider ids carry the catalog rule that enables Claude's on-demand compaction
([Compaction](./compaction.md)). Set `auth: apiKey` so OMP sends plain API-key requests; without
it, custom `anthropic-messages` models get Claude Code request shaping. The examples authenticate
with an [Amazon Bedrock API key](https://docs.aws.amazon.com/bedrock/latest/userguide/api-keys.html);
OMP does not sign runtime-route requests with SigV4. Write the region into the runtime URL. Mantle
URLs may keep `{region}`, which OMP fills in from your AWS region settings.

```yaml
providers:
   amazon-bedrock:
      baseUrl: https://bedrock-runtime.us-east-1.amazonaws.com
      apiKey: AWS_BEARER_TOKEN_BEDROCK
      auth: apiKey
      models:
         - id: us.anthropic.claude-opus-5-5
           api: anthropic-messages
           baseUrl: https://bedrock-runtime.us-east-1.amazonaws.com/anthropic
           reasoning: true
           input: [text, image]
   bedrock-mantle:
      baseUrl: https://bedrock-mantle.{region}.api.aws/openai/v1
      apiKey: AWS_BEARER_TOKEN_BEDROCK
      auth: apiKey
      models:
         - id: anthropic.claude-opus-5-5
           api: anthropic-messages
           baseUrl: https://bedrock-mantle.{region}.api.aws/anthropic
           reasoning: true
           input: [text, image]
```

Requests on these routes are shaped by `compat.bedrockMessagesApi`, which OMP detects from a Bedrock
`/anthropic` `baseUrl` under any provider id. Both routes reject the tool `strict` field, so OMP drops
it. OMP also fits `metadata.user_id` to
Bedrock's [request-metadata pattern](https://docs.aws.amazon.com/bedrock/latest/APIReference/API_runtime_Converse.html),
which the runtime route enforces: a value that fits is kept, otherwise its session id is sent,
otherwise it is left out. Both run after any `onPayload` hook. Both routes verify thinking
signatures, so by default OMP does not replay unsigned thinking to them.

The URL check cannot see a Bedrock route behind a proxy or an `ANTHROPIC_BASE_URL` reroute of the
first-party `anthropic` provider; those keep plain Anthropic requests unless you opt in. Set the flag
in `compat` (provider-wide or under `modelOverrides`) to opt in, or to `false` to opt a Bedrock URL
out:

```yaml
providers:
   anthropic:
      compat:
         bedrockMessagesApi: true # ANTHROPIC_BASE_URL points at bedrock-runtime /anthropic
```

On-demand compaction still needs a model line the catalog grants it to (`amazon-bedrock`,
`bedrock-mantle`, `anthropic`, or `google-vertex` provider ids); an arbitrary proxy provider id does
not acquire that capability just from `bedrockMessagesApi`.

### Strict tool schemas (`disableStrictTools`)

Anthropic's API supports a `strict` field on tool definitions that forces the model to always follow the provided schema exactly. OMP enables it by default for a small allowlist of high-frequency built-in `anthropic-messages` tools (`python`, `edit`, and `find`) whose schemas fit Anthropic's strict grammar limits; other tools still send normalized schemas but omit `strict`. `bash` is left out: strict decoding fixes property order, so once a call has written `async`, the `timeout` declared before it can no longer be emitted.

Third-party providers that front the Anthropic API (AWS Bedrock, Azure, self-hosted proxies) do not always implement this field and will reject requests that include it. Set `disableStrictTools: true` at the provider level to opt out of strict mode for the allowlisted tools:

```yaml
providers:
   bedrock-anthropic:
      baseUrl: https://bedrock-runtime.us-east-1.amazonaws.com/anthropic
      apiKey: AWS_BEARER_TOKEN
      api: anthropic-messages
      disableStrictTools: true
      models:
         - id: claude-sonnet-4-20250514
           name: Claude Sonnet 4 (Bedrock)
           input: [text, image]
           contextWindow: 200000
           maxTokens: 16384
           cost:
              input: 3.00
              output: 15.00
              cacheRead: 0.30
              cacheWrite: 3.75
```

`disableStrictTools` is a provider-level flag that applies to all models in the provider. It disables the Anthropic `strict` marker only for tools that OMP would otherwise mark strict; it does not change runtime tool argument validation. OMP can automatically retry without strict tools after Anthropic reports a strict-grammar-too-large error before the first streamed token, but proxies that reject the `strict` field for other reasons should set this flag explicitly. Claude on `google-vertex` can also reject strict tools when the GCP organization policy `vertexai.allowedPartnerModelFeatures` disallows `structured_outputs`; OMP retries once without `strict` and pins `strictToolsDisabled` for the session. Set `disableStrictTools: true` for `google-vertex` to skip that failed first request.

Tool schemas going on the wire are normalized by the unified flow in
`packages/ai/src/utils/schema/normalize.ts` (Google/MCP dispatchers
plus the OpenAI strict-mode sanitize+enforce pipeline). See
[`ai-schema-normalize.md`](../document/ai-schema-normalize.md) for the strict-mode
edge cases (local `$ref` inlining, single-item `allOf` collapse,
`anyOf`-wrapper description hoist, enum/const primitive-type inference)
and the per-provider dispatcher mapping.

## Practical examples

### Local OpenAI-compatible endpoint (no auth)

```yaml
providers:
   local-openai:
      baseUrl: http://127.0.0.1:8000/v1
      auth: none
      api: openai-completions
      models:
         - id: Qwen/Qwen2.5-Coder-32B-Instruct
           name: Qwen 2.5 Coder 32B (local)
```

For oMLX or another local OpenAI-compatible server with a discoverable `/v1/models` endpoint, prefer discovery instead of listing models by hand. Set `api` to the endpoint family your server actually exposes: `openai-completions` uses `/v1/chat/completions`; servers that expose `/v1/responses` need `openai-responses` instead.

```yaml
providers:
   omlx:
      baseUrl: http://127.0.0.1:11434/v1
      auth: none
      api: openai-completions
      discovery:
         type: openai-models-list
```

The built-in vLLM provider can be pointed at a non-default endpoint without declaring a custom discovery type. OMP uses vLLM's `/v1/models` metadata and preserves vLLM's `max_model_len` field as the discovered context window.

```yaml
providers:
   vllm:
      baseUrl: http://192.168.5.3:8085/v1
      auth: none
```

For multiple vLLM endpoints, use arbitrary provider IDs with the generic OpenAI-compatible discovery path. Set `auth: none` for local no-auth servers or `apiKey` for authenticated ones. Generic discovery reads `max_model_len` first and then `context_length` as a generic OpenAI-compatible fallback.

```yaml
providers:
   vllm-fast:
      baseUrl: http://host-a:8000/v1
      auth: none
      api: openai-completions
      discovery:
         type: openai-models-list
   vllm-long:
      baseUrl: http://host-b:8000/v1
      auth: none
      api: openai-completions
      discovery:
         type: openai-models-list
```

### Hosted proxy with env-based key

```yaml
providers:
   anthropic-proxy:
      baseUrl: https://proxy.example.com/anthropic
      apiKey: ANTHROPIC_PROXY_API_KEY
      api: anthropic-messages
      auth: apiKey
      authHeader: true
      disableStrictTools: true # if the proxy doesn't support strict tool schemas
      models:
         - id: claude-sonnet-4-20250514
           name: Claude Sonnet 4 (Proxy)
           reasoning: true
           input: [text, image]
```

### Override built-in provider route + model metadata

```yaml
providers:
   openrouter:
      baseUrl: https://my-proxy.example.com/v1
      headers:
         X-Team: platform
      modelOverrides:
         anthropic/claude-sonnet-4:
            name: Sonnet 4 (Corp)
            compat:
               openRouterRouting:
                  only: [anthropic]
```

## Legacy consumer caveat

Most model configuration now flows through `models.yml` / `models.yaml` via `ModelRegistry`.
Explicit `.json` / `.jsonc` paths remain supported when passed programmatically; the active agent
directory's `models.yml` takes precedence over `models.yaml`.

## Failure mode

If `models.yml` / `models.yaml` fails schema or validation checks:

- registry keeps operating with built-in models
- error is exposed via `ModelRegistry.getError()` and surfaced in UI/notifications
