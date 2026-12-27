# Provider quirks: special casings, streams, auth, and catalog handling

Per-provider deep dive for `packages/ai` transports: what each provider special-cases beyond
the shared pipeline, how its stream differs from the plain SSE/delta model, how it
authenticates and tracks usage/quotas, and what `packages/catalog` does specially for its
models (descriptors, discovery, identity, thinking metadata, pricing).

Related references:

- [Provider compat reference](./provider-compat-reference.md) — compat flags, reasoning levels, tool handling, forced tool choice
- [Provider endpoint constraints](./provider-endpoint-constraints.md) — where new constraints should live
- [Provider streaming internals](../document/provider-streaming-internals.md) — stream event normalization
- [Providers](./providers.md) — availability, credentials, login flows

Catalog entries are authored in `packages/catalog/src/compat/rules/providers/*.kdl` and exposed by `providerEntries()` / `providerEntry()` in `packages/catalog/src/compat/providers.ts`. `packages/catalog/src/provider-models/descriptors.ts` contains runtime model-manager factories and builds `PROVIDER_DESCRIPTORS` only for providers with a factory; it is not the catalog-entry source. Auth/login/refresh policy is authored separately in `rules/auth/*.kdl`.

`classifyModel` in `packages/catalog/src/compat/taxonomy.ts` resolves class, family, and revision from compiled taxonomy rules. `resolveModelPolicy` in `packages/catalog/src/compat/resolve.ts` combines API defaults, host facts, the KDL cascade, and explicit spec overrides, then bakes compat and thinking metadata. `packages/catalog/src/model-thinking.ts` reads that metadata at runtime rather than reclassifying IDs. Reviewed effort-family collapse and aliases use `reviewedCollapseTable` in `packages/catalog/src/compat/collapse.ts`, backed by `rules/taxonomy/_collapse.kdl`.

## OpenAI Chat Completions

The OpenAI Chat Completions provider implements HTTP POST JSON body streaming over Server-Sent Events (SSE) for the standard OpenAI `/chat/completions` wire contract (`ChatCompletionCreateParamsStreaming` request schema and `ChatCompletionChunk` event payloads). It serves as the primary workhorse transport for OpenAI models as well as dozens of OpenAI-compatible gateways and third-party providers including Groq, Cerebras, Mistral, DeepSeek, Fireworks, Zhipu (Z.AI), Qwen (DashScope), Kimi (Moonshot), Synthetic, GitLab Duo, OpenRouter, Vercel AI Gateway, CoreWeave, HuggingFace, Nvidia NIM, Novita, GMI Cloud, Baseten, NanoGPT, and Sakana/Fugu. The transport is implemented across `packages/ai/src/providers/openai-completions.ts` (main streaming runner `streamOpenAICompletions`), `packages/ai/src/providers/openai-chat-wire.ts` (vendored wire types), `packages/ai/src/providers/openai-shared.ts` (shared request/policy/usage helpers), `packages/ai/src/providers/openai-reasoning-fallback.ts` (400 reasoning-effort recovery), `packages/ai/src/utils/openai-http.ts` (HTTP SSE client `postOpenAIStream`), and `packages/ai/src/utils/empty-completion-retry.ts` (`withReplaySafeStreamRetry` wrapper).

### Special casings

- **Azure Deployment Name Mapping**: `parseAzureDeploymentNameMap` in `packages/ai/src/providers/openai-shared.ts` parses the `AZURE_OPENAI_DEPLOYMENT_NAME_MAP` environment variable (comma-separated `modelId=deploymentName` pairs) in `createRequestSetup` (`packages/ai/src/providers/openai-completions.ts`) to translate model IDs into Azure deployment names, defaulting to `model.id` if unmapped.
- **Gateway Routing & Variant Transformations**: `applyOpenAIGatewayRouting` in `packages/ai/src/providers/openai-shared.ts` injects OpenRouter provider routing preferences (`params.provider`). `applyOpenRouterRoutingVariant` and `applyWireModelIdTransform` append OpenRouter model variant suffixes (`:nitro`, `:floor`, `:online`, `:extended`). `resolveSakanaRequestBaseUrl` handles Sakana/Fugu base URL overrides (`SAKANA_BASE_URL` / `FUGU_BASE_URL`), and `applyCoreWeaveProjectHeader` injects CoreWeave project headers.
- **Empty-Completion Retry**: `streamOpenAICompletions` is wrapped with `withReplaySafeStreamRetry` (`packages/ai/src/utils/empty-completion-retry.ts`), which retries a request up to `MAX_EMPTY_COMPLETION_RETRIES` (2 retries with exponential backoff `EMPTY_COMPLETION_BASE_DELAY_MS` = 500ms) if an attempt finishes cleanly with `finish_reason: "stop"` but emits no visible assistant content (`hasVisibleAssistantContent` checks for text, thinking, image, or tool calls) and <= 1 output token. The wrapper buffers pre-output events so discarded attempts are never replayed, and (with `retryProviderErrors: true`, `maxProviderErrorRetries: 1`) also retries transient provider errors before any output is committed.
- **Reasoning-Effort 400 Fallback**: `resolveOpenAIReasoningEffortFallback` and `applyOpenAIReasoningEffortFallback` (`packages/ai/src/providers/openai-reasoning-fallback.ts`) intercept 400/422 HTTP error responses caused by unsupported `reasoning_effort` values. It parses allowed levels from error messages (or resolves nearest supported level/null), remembers the fallback per-endpoint/model key (`createOpenAIReasoningEffortFallbackKey`, `rememberOpenAIReasoningEffortFallback`) in provider session state (`getOpenAICompletionsProviderSessionState`), and transparently retries the request without failing the turn.
- **Finish Reason Promotion**: In `streamOpenAICompletionsOnce` (`packages/ai/src/providers/openai-completions.ts`), if the backend reports `finish_reason: "stop"` but the turn produced structural `toolCall` blocks or healed tool calls via `StreamMarkupHealing`, `output.stopReason` is promoted from `"stop"` to `"toolUse"` so the agent execution loop correctly invokes tool handlers.
- **Mistral Tool ID Normalization**: `normalizeMistralToolId` in `packages/ai/src/providers/openai-completions.ts` restricts tool call IDs for Mistral models to exactly 9 alphanumeric characters (padding with deterministic characters `"ABCDEFGHI"` or truncating).
- **MiniMax Object Arguments Deep Merge**: `mergeStreamingArgumentObjects` in `packages/ai/src/providers/openai-completions.ts` handles MiniMax-compatible backends that stream `function.arguments` as JSON objects rather than strings, recursively merging partial object deltas across stream chunks.
- **DeepSeek Chat Template & Special Token Stripping**: `stripDeepseekSpecialTokens` and `getTrailingPartialDeepseekToken` in `packages/ai/src/providers/openai-completions.ts` buffer and strip raw `<｜...｜>` / `<|...|>` chat-template markers leaked in `delta.content` on DeepSeek endpoints (e.g. NVIDIA NIM, DeepSeek native API).
- **Dialect & Provider-Specific Quirks**: `isZaiReasoningEffortDialect` in `packages/ai/src/providers/openai-shared.ts` handles GLM-5.2 `zai` thinking formats. `dropOpenRouterKimiForcedToolReasoning`, `hasActiveNativeKimiK3Reasoning`, and `normalizeSchemaForMoonshot` manage Kimi (Moonshot) K3 tool schemas and reasoning modes. `applyOpenAIChatCompletionsPromptCachePolicy` injects prompt caching breakpoints (`cache_control: { type: "ephemeral" }` or `normalizeOpenAIPromptCacheKey` 64-char `pc_` prefix).

### Stream behavior

- **SSE Delta Decoding & Normalization**: `postOpenAIStream` (`packages/ai/src/utils/openai-http.ts`) uses `readSseJson` to decode raw SSE `data:` payloads into `ChatCompletionChunk` objects. `normalizeStreamingContentText` (`packages/ai/src/providers/openai-completions.ts`) normalizes `delta.content` whether received as a string or an array of content parts (`[{ type: "text", text: "..." }]`, e.g., Mistral Medium 3.5), preventing `[object Object]` string coercions.
- **Reasoning Fields & `reasoning_details`**: `streamOpenAICompletionsOnce` inspects `delta.reasoning_content` (llama.cpp/vLLM), `delta.reasoning`, and `delta.reasoning_text`, using the first non-empty field per chunk to prevent duplicate reasoning text. `delta.reasoning_details` entries are kept as received (streamed `reasoning.text` / `reasoning.summary` fragments of one entry concatenated) in the turn's first thinking block, whose `thinkingSignature` becomes a JSON envelope of the entries plus the reasoning field marker (`parseReasoningDetailsSignature` in `packages/ai/src/utils/reasoning-source.ts`); a turn with only encrypted entries gets an empty thinking block to hold them. OpenRouter mirrors its `reasoning` string into `reasoning.text` entries, so whichever of the two streams first in the turn renders as thinking and the other does not render again. `convertMessages` replays the entries verbatim as `reasoning_details`, except that a request which drops the model's own thinking leaves out `reasoning.text` / `reasoning.summary` entries without a `signature` or `data`. The entries cover the whole turn, so when secret obfuscation, credential redaction, or DSML cleanup rewrites any thinking block or tool call arguments of the turn, `dropReasoningDetailsEnvelopes` reduces every envelope to its field marker; share export does the same and also drops the encrypted entry kept on `toolCall.thoughtSignature`. A `reasoning.encrypted` entry with an `id` (blob in `data`, or in `signature`) is also attached to the matching `toolCall.thoughtSignature`, which replays it once the envelope is gone (or the turn predates it); a call whose arguments were rewritten loses that signature too.
- **Partial JSON Throttling**: `parseStreamingJsonThrottled` (from `@linxiraos/pi-utils`) throttles incremental JSON parsing during tool argument streaming in `streamOpenAICompletionsOnce` to avoid high CPU overhead.
- **Stream Markup Healing**: `StreamMarkupHealing` (`packages/ai/src/utils/stream-markup-healing.ts`) is activated when `policy.stream.markupHealingPattern` is configured. It inspects streamed text for XML/markdown-wrapped tool calls (e.g. DSML leaks), parses completed tool calls, emits `toolcall_start`/`toolcall_delta`/`toolcall_end` events, and promotes `stop` finish reasons to `toolUse`.
- **Demoted Thinking & Cumulative Reasoning**: `renderDemotedThinking` (`packages/ai/src/dialect/demotion.ts`) handles demoted thinking blocks (`isDemotedThinking`). `lastCumulativeReasoningBySignature` tracks cumulative reasoning streams (e.g., MiniMax-M3) across text block transitions to prevent re-emitting thinking text as duplicate blocks after visible text has started.
- **Watchdogs & Terminal Grace Window**: `iterateWithIdleTimeout` (`packages/ai/src/utils/idle-iterator.ts`) monitors stream activity using `getOpenAIStreamFirstEventTimeoutMs` and `getOpenAIStreamIdleTimeoutMs`, injecting `X-Stainless-Timeout` headers downstream. On stream finish, `iterateWithTerminalGrace` enforces a 2,500ms post-finish grace window (`OPENAI_COMPLETIONS_POST_FINISH_GRACE_MS`) allowing trailing usage-only chunks (`stream_options.include_usage`) with cache-read token details (`awaitTrailingUsageDetails`) to arrive before closing the stream.
- **Usage Chunk Parsing**: `parseChunkUsage` and `applyUsagePayload` in `packages/ai/src/providers/openai-completions.ts` process token usage from `chunk.usage` or `choice.usage`. Fields extracted include `prompt_tokens_details.cached_tokens`, `prompt_cache_hit_tokens`, `prompt_cache_miss_tokens`, `completion_tokens_details.reasoning_tokens`, `cache_write_tokens`, and provider-reported costs via `applyProviderReportedCost` (`packages/ai/src/providers/openai-shared.ts`).

### Auth & usage

- **API-Key Validation**: `validateOpenAICompatibleApiKey` in `packages/ai/src/registry/api-key-validation.ts` validates API credentials by issuing a lightweight `POST /chat/completions` request with `messages: [{ role: "user", content: "ping" }]`, `max_tokens: 1`, `temperature: 0`, and `Authorization: Bearer ${apiKey}`.
- **Credential resolution**: `getEnvApiKey` in `packages/ai/src/stream.ts` delegates to the compiled auth registry. Provider environment keys and hooks are declared in `packages/catalog/src/compat/rules/auth/*.kdl`; explicit request credentials and custom provider configuration can supply keys independently.
- **Usage Accounting & Quota Surfacing**: `calculateOpenAIUsageAccounting` (`packages/ai/src/providers/openai-shared.ts`) reconciles input, output, cache-read, and cache-write tokens into standard `Usage` records. OpenRouter and ClinePass authoritative gateway charges are populated into `output.usage.cost` via `applyProviderReportedCost`. Copilot request counts are stored in `output.usage.premiumRequests`. Transport HTTP errors (e.g. 429 Rate Limit, 408 Timeout, 5xx Server Error) are thrown as `OpenAIHttpError` (`packages/ai/src/utils/openai-http.ts`), capturing status, headers, and error envelope details for upstream error mapping in `AIError.finalize`.

### Catalog model handling

- **Provider entry (`openai`)**: `packages/catalog/src/compat/rules/providers/openai.kdl` declares default model `gpt-5.5`. Environment keys: `OPENAI_API_KEY`.
- **Authored seeds**: `daybreak-blue-latest`, `daybreak-red-latest`, `gpt-5.6-cyber`, `gpt-transcribe`, `whisper-1`, `gpt-4o-transcribe`, `gpt-4o-mini-transcribe`, `text-embedding-3-small`, `text-embedding-3-large`, `text-embedding-ada-002`, `gpt-6-luna-decisions`; bundle policy `always`. Limits, capabilities, and prices are authored alongside these rows. `gpt-6-luna-decisions` is a `judge` row on the `openai-decisions` API that requests wire id `gpt-6-luna`; until a regenerated bundle carries it, `openaiModelManagerOptions` appends it to successful discovery.
- **Model Resolvers & Managers**: `createOpenAICompatibleModelManagerOptions` in `packages/catalog/src/provider-models/openai-compat.ts` constructs model managers for `openai-completions` providers. It combines static/curated model definitions, bundled reference specs (`getBundledModels`), and live models fetched from remote catalog endpoints.
- **Catalog Discovery**: `fetchOpenAICompatibleModels` in `packages/catalog/src/discovery/openai-compatible.ts` queries provider `/models` endpoints. It safely parses envelopes (`data`, `models`, `result`, `items`), enforces request timeouts using `withOpenAICompatibleDiscoveryTimeout`, validates model record schemas (`openAICompatibleModelRecordSchema`), applies custom mappers/filters, and deduplicates models by ID.

## OpenAI Responses

The OpenAI Responses provider (`packages/ai/src/providers/openai-responses.ts`) handles OpenAI's `/v1/responses` protocol over HTTP Server-Sent Events (SSE) or eligible WebSocket connections (types in `openai-responses-wire.ts`, shared encoding/decoding in `openai-shared.ts`). Unlike chat completions, Responses operates on a structured item sequence (`ResponseInput`) containing typed input/output items (`input_text`, `input_image`, `input_file`, `message`, `function_call`, `custom_tool_call`, `computer_call`, `reasoning`), supports context chaining via `previous_response_id`, explicit prompt-cache breakpoints, and native reasoning summaries and encrypted content blocks.

### Special casings

- **Responses input-item model vs chat messages**: `buildResponsesInput` in `openai-shared.ts` converts standard conversation contexts into the `ResponseInput` array (`ResponseInputItem[]`). System instructions use top-level `instructions` by default or developer-role items (`{ role: "developer" }`) when `policy.messages.systemRole === "developer"` (required for reasoning models). Replayed history strips or retains reasoning items based on `filterReasoningHistory`, while Harmony dialect models (GPT-5+) escape reserved control token spellings in replayed transport data via `escapeReplayedControlTokens`.
- **HTTP stored `previous_response_id` chaining & stale-chain reset**: `buildOpenAIResponsesChainedParams` in `openai-responses.ts` manages HTTP stateful turns. When `statefulResponses` is active (default ON for official OpenAI endpoints via `PI_OPENAI_STATEFUL` and the baked `officialEndpoint` flag; requires a routing session ID and `providerSessionState`), requests force `store: true` and calculate a delta payload (`buildResponsesDeltaInput`) anchored to `previous_response_id`. If history mutates, options change, or prompt-cache breakpoint policy alters, the chain resets to a full replay (`resetOpenAIResponsesChainState`). If the endpoint returns a stale ID error (`isOpenAIResponsesStalePreviousResponseError`), the provider increments `staleFailures` and falls back to a full transcript replay; after `OPENAI_RESPONSES_CHAIN_STALE_FAILURE_LIMIT` (3) consecutive failures, chaining is disabled for the session. Zero Data Retention (ZDR) org errors (`markOpenAIResponsesChainZeroDataRetention`) immediately disable chaining for the session and force `store: false`. This HTTP policy and its precedence are independent of connection-local WS continuation.
- **Encrypted reasoning items & summaries**: Supports `include: ["reasoning.encrypted_content"]` via `policy.reasoning.includeEncryptedReasoning`. `ResponseReasoningItem` objects contain encrypted content payloads, reasoning text deltas (`response.reasoning_text.delta`), and summary text deltas (`response.reasoning_summary_text.delta`). Thinking signatures carrying serialized JSON are parsed via `parseResponseReasoningReplayItem` and replayed as native `reasoning` items when `filterReasoningHistory` is false.
- **Composite `callId|itemId` tool IDs**: `normalizeResponsesToolCallId` in `packages/ai/src/utils.ts` handles tool call ID normalization. Tool call identifiers in Responses are composite strings formatted as `${callId}|${itemId}`. The function splits incoming IDs on `|` into distinct `callId` (truncated to 64 chars with `call_` prefix) and `itemId` (prefixed with `fc_` or `ctc_`). When an un-synthesized ID is passed, it generates a hash-based pair (`call_<hash>` and `fc_<hash>` / `ctc_<hash>`). Transformed messages use `normalizeResponsesToolCallIdForTransform` to preserve alignment across tool calls and tool result messages.
- **Custom (freeform) tools & computer tools**: Tool conversion in `convertTools` handles function, custom, and computer tools. When `model.applyPatchToolType === "freeform"` (checked via `supportsFreeformApplyPatch`), custom format tools (like `apply_patch`) are encoded as `type: "custom"` with grammar definitions (`compactGrammarDefinition`). When `model.supportsComputerUse === true`, native computer tools (`type: "computer"`) emit `computer_call` and `computer_call_output` items using structured `ComputerAction` lists; models without native computer support fall back to regular function tools. Tool schemas are sanitized via `sanitizeSchemaForOpenAIResponses` and `adaptSchemaForStrict`, and schemas violating strict constraints are quarantined (`findStrictToolSchemaViolation`) to prevent invalid MCP schemas from failing entire requests.
- **Stable effort controls**: On `supportsConfigurationUpdate` models, `applyResponsesStableEffort` keeps request-level effort byte-stable and carries later changes in `configuration_update` input items. It requires a routing session ID and provider session state; without both, each request sends its own effort.
- **Service tier & obfuscation opt-out**: `serviceTier` option is passed down to sampling params and reported in output usage via `processResponsesStream`. When `model.compat.supportsObfuscationOptOut` is true, sampling parameters include `stream_options: { include_obfuscation: false }`.
- **Image detail handling**: Image content conversion in `convertResponsesInputContent` and `appendResponsesToolResultMessages` respects `model.compat.supportsImageDetailOriginal`. When false, `"original"` image detail values are mapped to `"auto"` to prevent upstream rejection. The [provider compatibility reference](./provider-compat-reference.md) owns the multimodal tool-result encoding contract.

### Stream behavior

- **Stream event protocol (`response.*` lifecycle)**: `processResponsesStream` in `openai-shared.ts` processes the same Responses events from SSE and WS. Lifecycle events include `response.created`, `response.output_item.added`, `response.output_text.delta`, `response.reasoning_text.delta`, `response.reasoning_summary_text.delta`, `response.function_call_arguments.delta`, `response.custom_tool_call_input.delta`, `response.output_item.done`, `response.completed`, and `response.done`. Interleaved parallel tool calls are tracked across `output_index`, `item_id`, and prefixed call ID lookup maps (`openItemsByOutputIndex`, `openItemsByItemId`, `openItemsByPrefixedCallId`).
- **HTTP watchdogs & transient retries**: `streamOpenAIResponsesOnce` uses `iterateWithIdleTimeout` with two timeout thresholds: `streamFirstEventTimeoutMs` (with `X-Stainless-Timeout` request header) for initial response headers/events and `streamIdleTimeoutMs` for inter-event stalls. If an HTTP stream terminates prematurely before emitting replay-unsafe output (`isOpenAIResponsesReplayUnsafeEvent`), the single-attempt streamer performs a transient retry (`OPENAI_RESPONSES_MAX_TRANSIENT_STREAM_RETRIES = 1`) after a delay (`OPENAI_RESPONSES_TRANSIENT_STREAM_RETRY_DELAY_MS = 500ms`). The public HTTP path wraps execution with `withReplaySafeStreamRetry` to retry empty completions; these generation retries do not apply to standard WS.
- **Opt-in standard Responses WS**: Transport settings, capability gating, hook metadata, socket-local chaining and recovery boundaries are documented once in [Standard Responses WebSockets](./models.md#standard-responses-websockets). Component ownership is described in [streaming internals](../document/provider-streaming-internals.md#standard-responses-transport-ownership); Codex keeps its separate protocol policy.

### Auth & usage

- Standard OpenAI auth relies on `OPENAI_API_KEY` (or provider-specific environment variables) resolved via `getEnvApiKey` and `resolveOpenAIRequestSetup` in `openai-shared.ts`. Requests pass standard Bearer token authorization headers (`Authorization: Bearer <key>`) alongside optional Stainless/Copilot headers. _(Note: `openai-codex` / ChatGPT subscription plan OAuth auth is handled separately)._

### Catalog model handling

- **Provider entry (`openai`)**: `packages/catalog/src/compat/rules/providers/openai.kdl` declares default model `gpt-5.5`. Environment keys: `OPENAI_API_KEY`.
- **Authored seeds**: `daybreak-blue-latest`, `daybreak-red-latest`, `gpt-5.6-cyber`, `gpt-transcribe`, `whisper-1`, `gpt-4o-transcribe`, `gpt-4o-mini-transcribe`, `text-embedding-3-small`, `text-embedding-3-large`, `text-embedding-ada-002`, `gpt-6-luna-decisions`; bundle policy `always`. Limits, capabilities, and prices are authored alongside these rows. `gpt-6-luna-decisions` is a `judge` row on the `openai-decisions` API that requests wire id `gpt-6-luna`; until a regenerated bundle carries it, `openaiModelManagerOptions` appends it to successful discovery.

## OpenAI Codex

The OpenAI Codex provider integrates ChatGPT Plus/Pro subscription models using the OpenAI Responses API surface over SSE or WebSocket transport. Requests target the ChatGPT backend (`https://chatgpt.com/backend-api/codex/responses` or custom base URL) using ChatGPT OAuth tokens with account-level isolation. Entry modules include streaming in `packages/ai/src/providers/openai-codex-responses.ts`, request transformation in `packages/ai/src/providers/openai-codex/request-transformer.ts`, error and rate-limit parsing in `packages/ai/src/providers/openai-codex/response-handler.ts`, quota and usage tracking in `packages/ai/src/usage/openai-codex.ts`, reset management in `packages/ai/src/usage/openai-codex-reset.ts`, base URL normalization in `packages/ai/src/usage/openai-codex-base-url.ts`, auth policy in `packages/catalog/src/compat/rules/auth/openai-codex.kdl`, and OAuth handling in `packages/ai/src/registry/oauth/openai-codex.ts`.

### Special casings

Provider-specific overrides in `packages/catalog/src/compat/rules/providers/openai-codex.kdl` (more-specific selectors override provider defaults):

- For class openai; revision >=5.3.0 <5.7.0: `thinking.mode="effort"`.
- For class openai; revision >=5.4.0: `supportsAllTurnsReasoningContext=true`.
- For class openai; revision <5.4.0: `supportsReasoningSummary=false`.
- For class unknown; revision >=5.4.0: `supportsAllTurnsReasoningContext=true`.
- For class unknown; revision >=5.6.0: `requiresReasoningOffJuiceInstruction=true`.
- Provider defaults: `harmonyLeakMitigation=true`.

- **WebSocket vs SSE dual transport**: Supports WebSocket streaming (`v2StreamingEnabled: true`, header `OpenAI-Beta: responses_websockets=2026-02-06`, `preferWebsockets` option) through `CodexWebSocketConnection` in `openai-codex-responses.ts`, which composes the shared `ResponsesWebSocketConnection` physical channel. Codex retains its 30-second idle reuse cap, 10-second ping interval, 60-second pong timeout and 4096-item queue, plus its own steering/successor attach and legacy error translation. Its existing `CODEX_WEBSOCKET_FATAL_PATTERNS`, `CodexWebSocketTransportError` and retry policy own SSE fallback; standard Responses sticky downgrade rules are not applied to Codex.
- **Prewarm routing**: SDK startup prewarm uses the final resolved session model and its family-scoped eligible service tier, so the WebSocket routing hint matches the first turn. Omitted and `auto` tiers remain omitted, explicit `default` remains explicit, and unsupported advertised tiers are not sent. If a pooled socket is not chaining (`canAppend === false`, including after entering or leaving `ultrafast`) and the request's `x-codex-routing-hint` differs from the handshake header, the socket reconnects (`routing-change`). A turn reserves its selected socket until it starts streaming; late prewarm skips reserved sockets and sockets with pending accepted steering, and joins an in-flight handshake without replacing it. Concurrent turns still race: the first to start streaming owns the socket and the other falls back to SSE. Reconnects (`closed`, `stale-reuse`, `token-refresh`, `routing-change`) fall back to the full transformed transcript instead of sending a delta; an `onPayload` hook that deletes `previous_response_id` gets the server-held prefix prepended to its (possibly rewritten) input.
- **Sampling parameter stripping**: Sampling parameters (`temperature`, `top_p`, `top_k`, `min_p`, `presence_penalty`, `repetition_penalty`, `frequency_penalty`, `stop`) are stripped in `packages/ai/src/providers/openai-codex/request-transformer.ts` `transformRequestBody`; the Codex backend returns HTTP 400 `Unsupported parameter` if any sampling parameters are sent (#3117).
- **Responses Lite transport**: Normal inference uses full Responses by default; callers opt into Lite with the `responsesLite` request option or `PI_CODEX_RESPONSES_LITE=1`, while provider-native compaction explicitly follows the catalog's `useResponsesLite` flag. Function `applyCodexResponsesLiteShape` embeds declared tools into a leading `additional_tools` developer item, system instructions into a developer message, strips image `detail`, turns off parallel tool calls, forces `reasoning.context: "all_turns"`, and appends `x-openai-internal-codex-responses-lite: true` header (or `ws_request_header_x_openai_internal_codex_responses_lite` in WS `client_metadata`). Hosted tool choices (`tool_choice`) fall back to `"auto"` if no matching declared tool is present (#5771).
- **Tool call/output pair repair**: `repairToolCallPairs` in `request-transformer.ts` rewrites orphaned `function_call_output`/`custom_tool_call_output` lacking prior calls into assistant messages (`[Previous tool result; call_id=...]`), and injects synthetic outputs (`[No tool output recorded...]`) for orphaned calls missing outputs, preventing backend HTTP 400 validation failures.
- **Session affinity & headers**: Emits session headers including `session-id`, `thread-id`, `x-codex-installation-id`, `x-codex-window-id`, `x-codex-turn-metadata` (JSON containing `turn_id`, `installation_id`, `parent_turn_id`, `request_kind`), `x-codex-parent-thread-id`, and `x-openai-subagent` defined in `packages/catalog/src/wire/codex.ts` and `openai-codex-responses.ts`.
- **Attestation & compression**: Consults process-wide DeviceCheck attestation hook `setCodexAttestationProvider` for `x-oai-attestation` header (`getCodexAttestationHeader`). Request bodies to `chatgpt.com` are zstd-compressed by the shared `wrapFetchForRequestCompression` (`packages/ai/src/utils/request-compression.ts`), driven by the `request-encodings` axis in `packages/catalog/src/compat/rules/providers/openai-codex.kdl` and gated on the provider's own endpoint (`isCatalogEndpointUrl`), unless `PI_REQUEST_COMPRESSION=0`.
- **Region-pinned workspace residency**: Enterprise ChatGPT workspaces can be pinned to a data-residency region, and reject any Codex request whose egress region differs — HTTP 401 `Workspace is not authorized in this region.` — unless the client declares the workspace residency itself. Codex request builders read it from the OAuth access token (`getCodexResidency` in `packages/catalog/src/wire/codex.ts`, claim `chatgpt_data_residency` with `chatgpt_compute_residency` as fallback) and send `x-openai-internal-codex-residency` on chat SSE and WebSocket transports, web search, remote compaction, and `generate_image`. Accounts without the claim (personal ChatGPT, opaque proxy keys that are not JWTs) send no header, and a caller-supplied header of the same name is never overwritten.
- **Harmony control token escaping**: Sanitizes replayed input text with `escapeHarmonyControlTokens` for models operating on the Harmony dialect (`isHarmonyDialectModel`).

### Stream behavior

- **Event protocol**: Parses SSE JSON payloads or WebSocket frames (`response`, `sequence_number`, `type`). Fires progress events (`isOpenAIResponsesProgressEvent`, `CODEX_ADDITIONAL_PROGRESS_EVENT_TYPES` such as `response.done` and `response.incomplete`).
- **Timeout watchdogs**: Enforces `CODEX_WEBSOCKET_FIRST_EVENT_TIMEOUT_MS` (300s) for first event, `CODEX_WEBSOCKET_IDLE_TIMEOUT_MS` (300s) for steady-state stream idle cap, and `iterateWithIdleTimeout` for SSE streams.
- **Stale history recovery**: Re-streams/replays on stale `previous_response_id` errors (`CODEX_STALE_PREVIOUS_RESPONSE_CODES`) by clearing the invalid chained response pointer and retrying.
- **Retry budget & rate limits**: Up to `CODEX_MAX_RETRIES` (5) retries on transient errors (`model_error`, `server_error`, `internal_error`, or `CODEX_RETRYABLE_EVENT_MESSAGE`). Handles HTTP 429 backoff with server retry delays within a 5-minute budget (`CODEX_RATE_LIMIT_BUDGET_MS`).
- **Whitespace loop defense**: Detects infinite whitespace tool call argument deltas (`CODEX_WHITESPACE_TOOL_CALL_ARGUMENT_DELTA_EVENT_LIMIT` = 256, 16KB limit), interrupting execution with `CodexWhitespaceToolCallLoopError` and attempting up to 2 retries (`CODEX_WHITESPACE_LOOP_RETRY_LIMIT`).

### Auth & usage

- **OAuth login flows**: Implements ChatGPT OAuth declared in `packages/catalog/src/compat/rules/auth/openai-codex.kdl` (`login "oauth-code"`, engine `packages/ai/src/registry/engine/oauth-code.ts`) and `openai-codex-device.kdl` with hooks in `packages/ai/src/registry/oauth/openai-codex.ts`. Browser flow uses PKCE S256 (`createOpenAICodexAuthorizationUrl`) with fixed local port 1455 (`http://localhost:1455/auth/callback`), client ID `app_EMoamEEZ73f0CkXaXp7hrann`, and simplified CLI flow flags. Headless device-code flow (`loginOpenAICodexDevice`) uses `https://auth.openai.com/api/accounts/deviceauth/usercode` and polls `deviceauth/token`.
- **Token refresh & claims**: The `refresh` request in `packages/catalog/src/compat/rules/auth/openai-codex.kdl` posts a refresh-token grant to `https://auth.openai.com/oauth/token`; the generic registry refresh engine executes it. `getTokenProfile` and `openAICodexProfileHook` in `packages/ai/src/registry/oauth/openai-codex.ts` extract account and profile claims and preserve stored organization identity on refresh.
- **Account rotation & rate-limit ranking**: Account identity is set via `ChatGPT-Account-Id` header (`getCodexAccountId`). `codexRankingStrategy` in `packages/ai/src/usage/openai-codex.ts` isolates standard chat limits (5h primary, 7d secondary) from Spark meter limits (`-spark` model suffix spends `spark` scope), preventing Spark exhaustion from blocking normal chat requests.
- **Usage tracking**: `openaiCodexUsageProvider` queries `/wham/usage` on canonical ChatGPT origins. Parses `primary_window` (5h) and `secondary_window` (7d), plus `additional_rate_limits` (Spark/extra meters). Ingests response headers (`x-codex-primary-used-percent`, `x-codex-primary-window-minutes`, `x-codex-primary-reset-at`, `x-codex-secondary-*`) in `parseCodexRateLimitHeaders` (`response-handler.ts` `parseCodexError`).
- **Saved rate limit reset credits**: Reads `rate_limit_reset_credits` from `/wham/usage`. Lists available credits with `listCodexResetCredits` (`GET /wham/rate-limit-reset-credits`), selects soonest-expiring credit with `pickSoonestExpiringCredit`, and redeems via `consumeCodexResetCredit` (`POST /wham/rate-limit-reset-credits/consume` with client UUID `redeem_request_id`).
- **Base URL normalization**: `normalizeCodexBaseUrl` in `packages/ai/src/usage/openai-codex-base-url.ts` forces account API requests (`wham/usage`, reset credits) to canonical `chatgpt.com` or `chat.openai.com` origins (`/backend-api`), ignoring custom proxy overrides (`providers.openai-codex.baseUrl`) that would 404. Stream URLs resolve via `resolveCodexResponsesUrl` in `openai-codex-responses.ts`.

### Catalog model handling

- **Provider entry (`openai-codex`)**: `packages/catalog/src/compat/rules/providers/openai-codex.kdl` declares default model `gpt-5.5`. Environment keys: `OPENAI_CODEX_OAUTH_TOKEN`.
- **Authored seeds**: `gpt-image-2`; bundle policy `always`. Limits, capabilities, and prices are authored alongside these rows.
- **Dynamic discovery**: `fetchCodexModels` in `packages/catalog/src/discovery/codex.ts` queries `/codex/models` or `/models` with `v2StreamingEnabled: true`, parsing `reasoning_presets` (`effort`, `summary`) into `ModelSpec<"openai-codex-responses">`.
- **Pricing fallback**: `applyCodexPricingFallback` in `packages/catalog/scripts/generate-models.ts` copies billable costs from `openai` provider entries with matching model IDs when Codex discovery models lack explicit cost metadata.

## Azure OpenAI

Azure OpenAI Responses provider (`azure-openai-responses`) handles transport, endpoint resolution, and compatibility wrapping for OpenAI-family models (GPT-4/4.1/4o, GPT-5 series, o-series, Codex) served over Azure OpenAI's Responses API. It uses the internal `postOpenAIStream` transport (`packages/ai/src/utils/openai-http.ts`) to make JSON-POST / SSE requests. Stream generation is initialized in `streamAzureOpenAIResponses` (`packages/ai/src/providers/azure-openai-responses.ts`), while shared Responses input/output processing logic lives in `packages/ai/src/providers/openai-shared.ts`.

### Special casings

Provider-specific overrides in `packages/catalog/src/compat/rules/providers/azure.kdl` (more-specific selectors override provider defaults):

- For class openai: `thinking.mode="effort"`.
- For models codex-mini, gpt-chat-latest: `thinking.efforts=["minimal","low","medium","high","xhigh"]`.
- For models gpt-5.1-codex, gpt-5.1-codex-max: `thinking.efforts=["minimal","low","medium","high"]`.
- For models gpt-5.1-codex-mini: `thinking.efforts=["medium","high"]`.
- For models gpt-6-astra*: `disableReasoningWithTools=true`, `reasoningDisableMode="none-effort"`.

- **Deployment-name mapping**: Azure OpenAI requires deployment names in request payloads. `resolveDeploymentName` (`packages/ai/src/providers/azure-openai-responses.ts`) checks `options.azureDeploymentName`, then checks the `AZURE_OPENAI_DEPLOYMENT_NAME_MAP` environment variable (parsed by `parseAzureDeploymentNameMap` in `openai-shared.ts` into a map of `modelId=deploymentName` pairs, e.g. `gpt-5-mini=my-mini-dep,o3=my-o3-dep`), and defaults to `model.id`.
- **Base-URL / resource resolution**: `resolveAzureConfig` (`packages/ai/src/providers/azure-openai-responses.ts`) checks `options.azureBaseUrl` or `$env.AZURE_OPENAI_BASE_URL`. If missing, it constructs `https://${resourceName}.openai.azure.com/openai/v1` from `options.azureResourceName` or `$env.AZURE_OPENAI_RESOURCE_NAME`. If still missing, it falls back to `model.baseUrl`, throwing `AIError.ConfigurationError` if no endpoint is found. Trailing slashes are stripped.
- **API-version handling**: `resolveAzureConfig` resolves the API version from `options.azureApiVersion`, `$env.AZURE_OPENAI_API_VERSION`, or defaults to `"v1"`. It is passed as the `api-version` URL query parameter on the request (`${baseUrl}/responses?api-version=${apiVersion}`), not as an HTTP header.
- **Image detail clamps**: In `appendResponsesToolResultMessages` / `convertResponsesInputContent`, `clampResponsesImageDetail` clamps `detail: "original"` to `"auto"` if `supportsImageDetailOriginal` is `false`. For Azure OpenAI, `supportsImageDetailOriginal` is `true` (unlike GitHub Copilot and xAI OAuth), preserving original image resolution.
- **Computer-tool fallback mapping**: `modelForAzureEndpoint` (`packages/ai/src/providers/azure-openai-responses.ts`) verifies that the resolved endpoint host ends with `.openai.azure.com` or `models.inference.ai.azure.com`. If routed through an unrecognized proxy, `supportsComputerUse` is disabled. In `buildParams`, if a tool has `native.type === "computer"` and `model.supportsComputerUse` is `true`, it is serialized as `{ type: "computer" }`. If `supportsComputerUse` is `false`, it falls back to serializing the computer tool as a standard `{ type: "function", name: tool.name, ... }` tool. `tool_choice` is automatically translated between `computer` and `function` targets.
- **Differences from plain Responses (`openai-responses`)**: Uses the `api-key` header (never `Authorization: Bearer`), uses a fixed endpoint path `${baseUrl}/responses?api-version=...` (the `/responses` path is non-deployment-scoped, unlike Chat Completions `/deployments/{dep}/chat/completions`), passes the deployment name inside the request body as `model`, performs dynamic runtime endpoint construction from env/options, and defaults `strictResponsesPairing` to `true`.

### Stream behavior

- **Event processing**: Uses `processResponsesStream` in `packages/ai/src/providers/openai-shared.ts` to consume SSE stream events (`response.created`, `response.output_item.added`, `response.content_part.added`, `response.output_text.delta`, `response.completed`, `response.incomplete`). Terminal `response.incomplete` events (output-token truncation) update usage counters and set `stopReason: "length"`.
- **Idle & first-event watchdogs**: Wrapped with `iterateWithIdleTimeout`. If the first SSE event does not arrive within `streamFirstEventTimeoutMs`, aborts with `"Azure OpenAI responses stream timed out while waiting for the first event"`.
- **Untyped SSE payload resolution**: `onSseEvent` inspects untyped JSON event data (`type` or `object` properties) to attach the event type tag when missing from standard SSE header lines.
- **Reasoning effort fallback**: Catches `OpenAIHttpError` during stream initiation. If the endpoint rejects the requested reasoning effort (e.g. `xhigh`), `resolveOpenAIReasoningEffortFallback` determines a lower effort level, steps down `params.reasoning`, and retries the request using `createOpenAIReasoningEffortFallbackKey("azure-responses", url, model)`.

### Auth & usage

- **Credential source**: Sourced from `options.apiKey` or `$env.AZURE_OPENAI_API_KEY` (retrieved via `getEnvApiKey(model.provider)` in `packages/ai/src/stream.ts` or `buildAzureResponsesRequest`). Sent as the `api-key` header.
- **Usage tracking**: Extracted directly from terminal `response.completed` / `response.incomplete` stream events (`input_tokens`, `output_tokens`, `reasoning_tokens`, `cached_tokens`) by `processResponsesStream`. No separate usage tracker exists under `packages/ai/src/usage/`.
- **Prompt caching controls**: `prompt_cache_key` is generated via `getOpenAIPromptCacheKey(options)`. Explicit prompt caching mode is rejected (`AIError.ConfigurationError`) because Azure Responses does not support explicit cache control headers or retention directives.

### Catalog model handling

- **Provider entry (`azure`)**: `packages/catalog/src/compat/rules/providers/azure.kdl` declares default model `gpt-5.5`. Environment keys: `AZURE_OPENAI_API_KEY`.
- **Why bundled models carry no `baseUrl`**: Azure OpenAI endpoints are resource-specific and unknown during catalog generation (`models.json` stores `baseUrl: ""`). Runtime resolution resolves endpoints from `AZURE_OPENAI_BASE_URL` or `AZURE_OPENAI_RESOURCE_NAME`. Compat detection (`isAzure` in `packages/catalog/src/compat/resolve.ts`) matches `provider === "azure"`, ensuring bundled models with empty `baseUrl` still receive Azure compat flags (`strictResponsesPairing`, `supportsDeveloperRole`, `supportsStrictMode`).

## Anthropic Messages

The Anthropic provider (`packages/ai/src/providers/anthropic.ts`) implements the Anthropic Messages API protocol over HTTPS POST to `/v1/messages` (or `/v1/messages?beta=true`) using Server-Sent Events (SSE) for streaming. Custom HTTP client transport is provided by `AnthropicMessagesClient` (`packages/ai/src/providers/anthropic-client.ts`), replacing `@anthropic-ai/sdk` with built-in retry and timeout logic. Wire structures and SSE payloads are typed in `packages/ai/src/providers/anthropic-wire.ts`. Client fingerprinting constants (version, user agent, tool prefix) live in `packages/ai/src/providers/claude-code-fingerprint.ts`, while `packages/ai/src/providers/anthropic-http-options.ts` owns endpoint resolution and the shared certificate cache used by connection prewarming and streaming.

### Special casings

- **OAuth vs API-key paths**: `buildAnthropicHeaders` in `packages/ai/src/providers/anthropic-headers.ts` detects OAuth through `options.isOAuth ?? isAnthropicOAuthToken(apiKey)`. OAuth enforces Bearer authorization and defaults to `Accept: application/json`; API-key requests to the official endpoint use `X-Api-Key`. Non-official endpoints ordinarily use Bearer authorization. Caller authorization is honored outside OAuth and Cloudflare branches; Cloudflare uses `cf-aig-authorization`. Controlled OAuth fingerprint overrides are permitted only on non-official, non-Cloudflare endpoints.
- **Claude Code fingerprint**: OAuth uses `getClaudeCodeUserAgent()` from `packages/ai/src/providers/claude-code-fingerprint.ts`: `claude-cli/<version> (external, cli)`, with fallback version `2.1.280`. `PI_AI_CLAUDE_CODE_VERSION` overrides it; a newer version required by a server rejection can be adopted. `buildClaudeCodeBetas` in `anthropic-headers.ts` distinguishes agent and utility calls; agent calls include the OAuth, Claude Code, interleaved-thinking, token-count, context-management, prompt-cache-scope, and mid-conversation-system betas, adding effort for thinking and fallback-credit support. The 1M-context beta is intentionally omitted for subscription credentials. Billing attestation and metadata use `generateClaudeCloakingUserId`, `deriveClaudeDeviceId`, and `resolveAnthropicMetadataUserId`.
- **System-Prompt Injection**: `buildAnthropicSystemBlocks` (`packages/ai/src/providers/anthropic.ts`) automatically prepends `claudeCodeSystemInstruction` ("You are Claude Code, Anthropic's official CLI for Claude.") as `system[0]` for OAuth credentials. Mid-conversation system messages in turn history are enabled for Opus 4.8+ / Sonnet 5+ via `mid-conversation-system-2026-04-07`.
- **Thinking Signatures & Redacted Thinking**: Replaying modified or unsigned thinking blocks causes Anthropic API errors (`invalid signature in thinking block`). `convertAnthropicMessages` converts `ThinkingContent` and `RedactedThinkingContent` (`type: "redacted_thinking"`, `data`). `maybeAddReplayUnsignedThinkingHint` attaches recovery hints on signature errors, while `unwrapAnthropicThinkingEnvelope` strips legacy `<thinking>` XML wrappers.
- **Tool Use Replay & Prefixes**: `encodeAnthropicToolName` / `decodeAnthropicToolName` (`packages/ai/src/providers/anthropic.ts`) prefixes custom tool names with `_` (`claudeToolPrefix`) when using OAuth to prevent collisions with built-in tools (`web_search`, `code_execution`, `text_editor`, `computer`). Server-executed web searches and tool searches (`AnthropicServerToolHistoryBlockParam` in `anthropic-wire.ts`) are detected via `isAnthropicServerToolHistoryBlock` for turn replay. Empty tool errors are filled by `ensureErrorToolResultWireContent`.
- **Strict-Tool Schema Normalization & Fallback**: `normalizeAnthropicToolSchema` and `normalizeAnthropicStrictSchema` strip unsupported JSON schema keywords (e.g. `minItems`/`maxItems` on objects) for the `structured-outputs-2025-12-15` beta. If a strict tool schema causes HTTP 400, `streamAnthropicOnce` calls `dropAnthropicStrictTools` and automatically retries without strict mode.
- **Adaptive vs Budget Thinking**: `ThinkingConfigParam` (`anthropic-wire.ts`) supports budget thinking (`{ type: "enabled", budget_tokens: N }` enforced by `ensureMaxTokensForThinking`) and adaptive thinking (`{ type: "adaptive" }` paired with `output_config: { effort: level }` via `effort-2025-11-24` beta). Forced tool choices (`disableThinkingIfToolChoiceForced`) automatically disable thinking. Thinking and visible output share `max_tokens`, so `streamSimple` treats a caller's `maxTokens` as the output it wants and adds the effort's thinking budget on top on every `anthropic-messages` thinking path and for adaptive Claude on Bedrock (capped at the model ceiling); without it, adaptive thinking can spend the whole cap and return nothing — an on-demand compaction then ends at `max_tokens` with no `compaction` block.
- **Message threads**: `AnthropicThreadTurn` (`packages/ai/src/providers/anthropic-threads.ts`) shapes each request of a session (`sessionId` + `providerSessionState`) against the full body built as usual. A turn continues (`thread: {type: "continue", previous_message_id}` with only the appended messages) when the previous response is under 4.5 minutes old, the fixed fields and beta set are unchanged, and the full messages extend the stored conversation ignoring `cache_control`; otherwise it creates. API-key continues omit `system`/`tools`; OAuth continues resend them as Claude Code does. Refused continues (`thread_not_found`, fingerprint, already continued, in flight) replay as a create in the same turn; `thread_unsupported_request`, a refused create, or a second refused continue after a replay stops threading the session; an unexplained 400 on a thread request resends once without `thread` and disables the chain only if that succeeds. Compaction, non-`clear_thinking` context edits, `clear_at` messages, per-call context messages and fallback-credit redemptions go without a thread. Chains are account-scoped (`resetAnthropicThreads`). Prompt caching inside a thread (measured against the API): only the create's system, tools and non-last message breakpoints keep working on later turns; a continue's breakpoints act on that request alone with the usual ~20-block lookback, so `continueBreakpoints` marks the first appended block (it reaches the previous request's cache entry past the stored response) plus the newest block, and drops the rest to stay within four.
- **Prompt cache breakpoints**: `applyPromptCaching` in `packages/ai/src/providers/anthropic.ts` shares a four-breakpoint budget with system/tool markers. It selects eligible rolling-tail messages and stable historical checkpoints every 15 conversational user turns; turn-scoped/per-call messages and tool-control messages are excluded from tail anchors. A trailing synthetic `Continue.` pad is skipped. Thinking, redacted-thinking, and fallback content are not cache anchors. Long retention uses `ttl: "1h"` only when supported.

### Stream behavior

- **Event Protocol**: SSE streams in `streamAnthropicOnce` (`packages/ai/src/providers/anthropic.ts`) emit standard framing events: `message_start` (delivering initial input and cache usage), `content_block_start` (initializing block types: text, thinking, tool_use, redacted_thinking, fallback), `content_block_delta` (streaming `text_delta`, `thinking_delta`, `signature_delta`, `input_json_delta`), `message_delta` (delivering `stop_reason` and final `output_tokens`), `content_block_stop`, `message_stop`, and `ping`.
- **Fine-Grained Tool Streaming**: Enabled via `fine-grained-tool-streaming-2025-05-14` beta. Incoming `input_json_delta` chunks accumulate in `kStreamingPartialJson`, parsed continuously by `parseStreamingJsonThrottled` to surface streaming tool arguments.
- **Server-side fallback handoff**: a model that declines mid-response hands it to the fallback model at a `fallback` content block. The finished turn (`done` or `error`) drops the declining model's thinking, redacted thinking and tool calls before the last marker and keeps its text (`withoutDeclinedFallbackOutput`). Requests that carry `fallbacks` hold `toolcall_*` events until the stream ends and release only the retained calls, with the stream's own content indices; the live `partial` message keeps every streamed block.
- **Stream Watchdogs & Healing**: Streams are monitored for stall timeouts using `getStreamFirstEventTimeoutMs` and `getStreamIdleTimeoutMs` inside `iterateWithIdleTimeout`. `ping` events (`ANTHROPIC_PING_EVENT`) reset idle timeout multipliers. Empty completion responses (0 tokens) trigger automatic retry via `withReplaySafeStreamRetry`. Fast mode (`speed: "fast"`) failures clear session fast mode state (`clearAnthropicFastModeFallback`, `dropAnthropicFastMode`) to fallback to standard execution.

### Auth & usage

- **OAuth authentication**: `packages/catalog/src/compat/rules/auth/anthropic.kdl` declares PKCE authorization and token exchange, executed by the generic OAuth-code engine. Identity is resolved by `anthropicIdentityHook` and `fetchAnthropicBootstrapIdentity` in `packages/ai/src/registry/oauth/anthropic.ts`. The grant TTL is 30 days (`ANTHROPIC_OAUTH_GRANT_TTL_MS` in `anthropic-constants.ts`), independent of refresh-token rotation.
- **1-year login**: `packages/catalog/src/compat/rules/auth/anthropic-long-lived.kdl` runs the same PKCE flow with scopes `user:inference user:profile` and `expires_in: 31536000` in the token request; the server grants 365 days with account/organization identity, and `/api/oauth/profile`, `/usage` and `/api/claude_cli/bootstrap` answer it. The full Claude Code scope set with `expires_in` is refused (`400 invalid_request`). The row stores no refresh token (`refresh literal=""`), and the `anthropic` refresh rule's `require "refresh"` fails it locally, so it never refreshes. Both logins record the granted `scope`; `resolveProviderFileCredential` (`packages/coding-agent/src/blob-broker/provider-files.ts`) keeps a grant without `user:file_upload` off the Files API, while regular OAuth tokens upload with a Bearer header. Rows are stored as `anthropic` (`store-as`), so either login replaces the other's row for the same account and org. `omp usage` dates the re-login warning by whichever lasts longer, the ~30d grant or the access token.
- **Quota Tracking & Account Rotation**: `packages/ai/src/usage/claude.ts` polls `https://api.anthropic.com/api/oauth/usage` to track rolling `five_hour`, `seven_day`, `limits[]` (`weekly_scoped`), and `anthropic-ratelimit-unified-*` headers. Errors matching `isUsageLimitOutcome` (`packages/ai/src/error/rate-limit.ts`) and `parseRateLimitReason` (`QUOTA_EXHAUSTED`) trigger automatic credential rotation.
- **Error Classification**: HTTP errors are categorized by `parseRateLimitReason` (`packages/ai/src/error/rate-limit.ts`) into `QUOTA_EXHAUSTED` (30m backoff / rotation), `RATE_LIMIT_EXCEEDED` (30s backoff), `CONCURRENT_LIMIT` (5s backoff), and `MODEL_CAPACITY_EXHAUSTED` (45s ± 15s backoff). Transient HTTP 408/409/429/5xx errors are retried by `AnthropicMessagesClient` (`packages/ai/src/providers/anthropic-client.ts`), respecting `retry-after-ms` / `retry-after` headers.

### Catalog model handling

- **Provider entry (`anthropic`)**: `packages/catalog/src/compat/rules/providers/anthropic.kdl` declares default model `claude-opus-5-5`. Environment keys: `ANTHROPIC_API_KEY`.
- **Authored seeds**: `claude-sonnet-5`, `claude-sonnet-5-5`, `claude-fable-5`, `claude-mythos-5`, `claude-fable-5-1`, `claude-mythos-5-1`; bundle policy `always`. Limits, capabilities, and prices are authored alongside these rows.
- **Pricing & Multipliers**: `COPILOT_PREMIUM_MULTIPLIERS` in `packages/catalog/scripts/generate-models.ts` assigns premium multipliers for GitHub Copilot Anthropic models (e.g. `claude-opus-4.6`: 3x, `claude-haiku-4.5`: 0.33x) during model catalog generation.

## Google Gemini

Google Gemini integrations use REST/SSE over HTTP (`POST https://generativelanguage.googleapis.com/v1beta/models/{model}:streamGenerateContent?alt=sse`). Core provider entry points are `packages/ai/src/providers/google.ts` (`streamGoogle`), `packages/ai/src/providers/google-shared.ts` (`streamGoogleGenAI`, `buildGoogleGenerateContentParams`, `convertMessages`, `consumeGoogleStream`), and `packages/ai/src/providers/google-types.ts`.

### Special casings

Provider-specific overrides in `packages/catalog/src/compat/rules/providers/google.kdl` (more-specific selectors override provider defaults):

- For class unknown: `thinking.efforts=["minimal","low","medium","high"]`, `thinking.mode="budget"`.
- For models *latest: `thinking.efforts=["minimal","low","medium","high"]`, `thinking.mode="budget"`.
- For models gemini-2.5-computer-use-preview-10-2025, gemini-robotics-er-1.6-preview: `thinking.efforts=["minimal","low","medium","high"]`.

- **`generateContent` protocol**: System prompts are lifted into `{ systemInstruction: { parts: [{ text }] } }` in `buildGoogleGenerateContentParams`. Tools are formatted into `tools[].functionDeclarations` using `parametersJsonSchema` (sanitized via `normalizeSchemaForGoogle` in `packages/ai/src/utils/schema/normalize.ts`).
- **`thinkingConfig` mapping**: `buildGoogleGenerateContentParams` sets `includeThoughts: !options.hideThinkingSummary`. Gemini 3 models map `options.thinking.level` to `thinkingLevel` (`THINKING_LEVEL_UNSPECIFIED`, `MINIMAL`, `LOW`, `MEDIUM`, `HIGH`). Gemini 2.x models map `options.thinking.budgetTokens` to `thinkingBudget`.
- **Contiguous `functionResponse` rule**: Gemini requires parallel tool call results to reside in a single contiguous `user` role message. `convertMessages` in `google-shared.ts` inspects `lastContent` and merges `functionResponse` parts into existing `user` turns (`lastContent.parts.push(functionResponsePart)`). Gemini pairs id-less responses with calls by position, so `FunctionCallOrder` sorts each merged turn's responses (and Gemini < 3's buffered tool-result images) into call order. The agent loop already stores results in call order; this guards histories that arrive out of order (sessions saved before 18.4.2, SDK-built contexts). The Factory Droid Gemini wire does the same.
- **Safety settings & Prompt feedback**: Safety blocks in `PromptFeedback` (`blockReason`, `blockReasonMessage`) throw `AIError.ProviderResponseError` with `kind: "content-blocked"`. `FinishReason` values (`SAFETY`, `BLOCKLIST`, `PROHIBITED_CONTENT`, `SPII`, `IMAGE_SAFETY`, `RECITATION`, `MALFORMED_FUNCTION_CALL`, `UNEXPECTED_TOOL_CALL`, `NO_IMAGE`, `OTHER`) map to `stopReason: "error"` in `mapStopReason`.

### Stream behavior

- **`streamGenerateContent` SSE protocol**: Streams are consumed via `readSseJson<GenerateContentResponse>` in `streamGoogleGenAI`.
- **Thought parts & signature retention**: `isThinkingPart` identifies reasoning text when `part.thought === true`. `GoogleTextBlocks` folds streamed text and thought parts into blocks and keeps each `part.thoughtSignature` on the block whose part carried it, including the empty text part Gemini sends after a text reply's last chunk to sign the reply. In `convertMessages`, thought signatures are retained only when message provider/model match the target (`msg.provider === model.provider && msg.model === model.id`) and pass `isValidThoughtSignature` (base64 check); that model's own thinking replays as a `thought: true` part, signed or not, while other models' thinking arrives already demoted to text by `transformMessages`. For Gemini 3 tool calls lacking a valid signature, the public Gemini API emits the `skip_thought_signature_validator` bypass sentinel on every unsigned call. Vertex AI emits it only when the first call of a turn is unsigned; signed-first parallel turns omit it from unsigned secondary calls (#9638, #10602).
- **Empty response retry loop**: `streamGoogleGenAI` guards against Gemini returning `finishReason: STOP` with blank content without calling tools. `hasMeaningfulGoogleContent` validates output; if empty, `streamGoogleGenAI` retries up to `MAX_EMPTY_STREAM_RETRIES` (2 retries, 3 total attempts) with exponential backoff (`EMPTY_STREAM_BASE_DELAY_MS * 2^attempt`) after resetting stream output via `resetGoogleStreamOutputForRetry`.
- **Thinking loop guard**: Implemented in `packages/ai/src/utils/thinking-loop.ts` (`ThinkingLoopDetector`). The `thinking-loop-guard` catalog axis sets the level per model line (`loopGuardLevel`): Gemini, DeepSeek, and Grok are `semantic` (all shapes below), Claude is `off`, and every other model gets shape 1 only:
   1. _Verbatim tail repetition_ (`EXACT_TAIL_WINDOW = 4096`, >= 180 repeated chars; >= 1024 when the cycle is long or spans a line break, since summarizers repeat status lines).
   2. _Near-duplicate segments_ (trigram Jaccard similarity >= 0.8 across last 16 segments).
   3. _Progress-lexicon stall_ (novelty <= 0.2 without new concrete reference anchors over 8 consecutive segments).
   4. Gemini's `GEMINI_HEADER_RUNAWAY_THRESHOLD = 24` halts streams emitting excessive titled reasoning summaries without acting. Triggers emit a synthetic retryable `error` tagged with `AIError.Flag.ThinkingLoop`.
- **Finish reason mapping & incomplete streams**: `candidate.finishReason` is mapped via `mapStopReason`; `stop`/`length` reasons upgrade to `toolUse` if output contains tool calls. Drops without `finishReason` throw `ProviderResponseError` with `kind: "incomplete-stream"`.
- **UsageMetadata accounting**: Attached to trailing chunks in `consumeGoogleStream`. `input` is calculated as `promptTokenCount - (cachedContentTokenCount || 0)`; `output` as `candidatesTokenCount + (thoughtsTokenCount || 0)`; `cacheRead` as `cachedContentTokenCount || 0`; and `reasoningTokens` as `thoughtsTokenCount`. Token costs are computed via `calculateCost(model, output.usage)`.

### Auth & usage

- **Credential source**: Directly authenticates via `x-goog-api-key: apiKey` header (or `GEMINI_API_KEY` environment variable retrieved via `getEnvApiKey(model.provider)` in `packages/ai/src/providers/google.ts`).

### Catalog model handling

- **Provider entry (`google`)**: `packages/catalog/src/compat/rules/providers/google.kdl` declares default model `gemini-3.1-pro-preview`. Environment keys: `GEMINI_API_KEY`.
- **Authored seeds**: `gemini-decision-1`; bundle policy `always`. Limits, capabilities, and prices are authored alongside these rows. `gemini-decision-1` is a `judge` row on the `google-decisions` API (`POST /v1beta/decisions`, key in `x-goog-api-key`).

## Google Vertex AI

The Google Vertex AI provider enables streaming generation for Gemini models hosted on Google Cloud Vertex AI as well as third-party models (such as Anthropic Claude) served via Vertex endpoints. Entry points include `streamGoogleVertex` in `packages/ai/src/providers/google-vertex.ts` for Gemini models (API type `"google-vertex"`), `streamAnthropic` via `createVertexAuthenticatedFetch` in `packages/ai/src/stream.ts` for Claude models (API type `"anthropic-messages"`), and ADC authentication in `packages/ai/src/providers/google-auth.ts`. Transport uses HTTPS REST / SSE with either Application Default Credentials (ADC OAuth Bearer tokens) or Vertex Express Mode API key (`x-goog-api-key`).

### Special casings

- **Endpoint & Project/Location Resolution**: In ADC mode (`packages/ai/src/providers/google-vertex.ts`), request URLs follow `https://${host}/v1/projects/${project}/locations/${location}/publishers/google/models/${model.id}:streamGenerateContent?alt=sse`. `project` is resolved from `options.project`, `$env.GOOGLE_CLOUD_PROJECT`, `$env.GCP_PROJECT`, or `$env.GCLOUD_PROJECT` (throws `ConfigurationError` if missing). `location` is resolved from `options.location`, `$env.GOOGLE_VERTEX_LOCATION`, `$env.GOOGLE_CLOUD_LOCATION`, or `$env.VERTEX_LOCATION` (throws `ConfigurationError` if missing). In Express Mode (API Key mode via `options.apiKey` or `$env.GOOGLE_CLOUD_API_KEY`), URL follows `https://${host}/v1/publishers/google/models/${model.id}:streamGenerateContent?alt=sse` with `x-goog-api-key` header and defaults `location` to `"global"` with global endpoint fallback if an ambient region host fails.
- **Endpoint Host Resolution**: `resolveVertexEndpointHost(location)` in `packages/catalog/src/hosts.ts` maps locations to hostnames: `"global"` → `aiplatform.googleapis.com`; multi-regions `"eu"` / `"us"` → `aiplatform.{location}.rep.googleapis.com` (preventing 404s from standard interpolation); regional (e.g. `"us-central1"`, `"europe-west4"`) → `${location}-aiplatform.googleapis.com`.
- **Function Call & Response ID Stripping**: `supportsFunctionPartId(model)` in `packages/ai/src/providers/google-shared.ts` returns `false` for `google-vertex`. `convertMessages` explicitly deletes `part.functionCall.id` and `functionResponsePart.functionResponse.id` before wire serialisation because Vertex AI returns `400 INVALID_ARGUMENT` when function parts contain an `id` field.
- **Safety Settings Defaults**: `streamGoogleVertex` in `packages/ai/src/providers/google-vertex.ts` automatically injects safety settings disabling all harm categories (`HARM_CATEGORY_HATE_SPEECH`, `HARM_CATEGORY_DANGEROUS_CONTENT`, `HARM_CATEGORY_SEXUALLY_EXPLICIT`, `HARM_CATEGORY_HARASSMENT` set to `threshold: "OFF"`) into `params.config.safetySettings` if unconfigured.
- **Service Tier Priority Header**: Direct `serviceTier` request-body fields are ignored by Vertex; `options.serviceTier === "priority"` is transmitted as the request header `X-Vertex-AI-LLM-Shared-Request-Type: priority` (`google-vertex.ts`). `flex` has no documented control and is a no-op.
- **Cached Content Passthrough**: Passes caller-supplied `cachedContent` resource names opaquely into `params.config.cachedContent` (`google-shared.ts`), bypassing creation/refresh lifecycle.

### Stream behavior

- **Gemini Streaming Execution**: Delegated to `streamGoogleGenAI` and `consumeGoogleStream` in `packages/ai/src/providers/google-shared.ts`. Handles SSE chunk parsing, text/thinking block aggregation (`thoughtSignature`), tool-call ID synthesis (generating IDs when Vertex omits them), and finish reasons.
- **Anthropic-on-Vertex RawPredict Handling**: `isGoogleVertexAuthenticatedModel` in `packages/ai/src/stream.ts` matches `model.provider === "google-vertex"` with `anthropic-messages` API and `:streamRawPredict` baseUrl. Requests route through `streamAnthropic` using `apiKey: "vertex-adc"` and `createVertexAuthenticatedFetch`.
- **Anthropic Request Rewriting**: `createVertexAuthenticatedFetch` in `packages/ai/src/stream.ts` invokes `resolveVertexRequest` to substitute `{project}` and `{location}` placeholders in URL, normalizes `:streamRawPredict/v1/messages` path to `:streamRawPredict`, and applies `transformVertexAnthropicBody` to strip `payload.model` (encoded in URL path) and inject `payload.anthropic_version = "vertex-2023-10-16"` into the JSON body.
- **Anthropic Effort Beta Gating**: Vertex `rawPredict` rejects `anthropic-beta` HTTP headers with a 400 error. In `packages/ai/src/providers/anthropic.ts`, `effortBeta` (`effort-2025-11-24`), `contextManagementBeta`, and `output_config.effort` fields are gated off for `model.provider === "google-vertex"`. Fallback payloads in `anthropic.ts` also scrub `output_config.effort` on Vertex requests (#5614).

### Auth & usage

- **ADC Resolution Ladder**: `packages/ai/src/providers/google-auth.ts` resolves credentials in priority order:
   1. `GOOGLE_APPLICATION_CREDENTIALS` env pointing to JSON credentials file. Supports `type: "service_account"` (RS256 JWT assertion signed via WebCrypto `crypto.subtle` exchanged at `https://oauth2.googleapis.com/token`), `type: "authorized_user"` (refresh-token exchange), or `type: "impersonated_service_account"` (exchanges source credentials then calls GCP IAM `generateAccessToken`).
   2. User ADC file `~/.config/gcloud/application_default_credentials.json` (`authorized_user` flow).
   3. GCE / Cloud Run metadata server (`http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token`).
- **Explicit Access Token Override**: `GOOGLE_CLOUD_ACCESS_TOKEN` or `CLOUDSDK_AUTH_ACCESS_TOKEN` environment variables bypass file/metadata lookup and caching entirely.
- **Token Caching & In-flight Deduplication**: Access tokens are stored in `tokenCache` (Map) keyed by resolved source and refreshed `GOOGLE_VERTEX_REFRESH_SKEW_MS` before expiry (default 60s). Concurrent resolution requests share a single in-flight promise in `inflight` Map, bounded by `SHARED_TOKEN_RESOLVE_TIMEOUT_MS` (30s). Individual callers race their abort signals against the shared promise via `raceWithSignal` so one caller's abort does not cancel batch resolution. OAuth scope requested: `https://www.googleapis.com/auth/cloud-platform`.
- **Usage & Token Normalization**: `consumeGoogleStream` in `packages/ai/src/providers/google-shared.ts` extracts `usageMetadata` from responses: `input` is calculated as `promptTokenCount - cachedContentTokenCount`, `output` as `candidatesTokenCount + thoughtsTokenCount`, `cacheRead` as `cachedContentTokenCount`, and `reasoningTokens` as `thoughtsTokenCount`. Passes normalized usage to `calculateCost(model, output.usage)`.

### Catalog model handling

- **Provider entry (`google-vertex`)**: `packages/catalog/src/compat/rules/providers/google-vertex.kdl` declares default model `gemini-3.1-pro-preview`. Model management permits unauthenticated access.

* **Catalog API Resolution**: `resolveGoogleVertexApi` in `packages/catalog/src/provider-models/openai-compat.ts` routes `@ai-sdk/google-vertex/anthropic` npm package models to `api: "anthropic-messages"` with `GOOGLE_VERTEX_ANTHROPIC_BASE_URL` (`https://{location}-aiplatform.googleapis.com/v1/projects/{project}/locations/{location}/publishers/anthropic/models/{model}:streamRawPredict`). Models with slash IDs or `@ai-sdk/openai-compatible` route to `api: "openai-completions"`. All other models route to `api: "google-vertex"` with `GOOGLE_VERTEX_BASE_URL` (`https://{location}-aiplatform.googleapis.com`).
* **Registry Credentials Guard**: Declared in `packages/catalog/src/compat/rules/auth/google-vertex.kdl` via `env hook="google-vertex-adc"` (`packages/ai/src/registry/hooks/env.ts`). Returns `$env.GOOGLE_CLOUD_API_KEY` if set, or `AUTHENTICATED_SENTINEL` (`"<authenticated>"`) if ADC credentials exist (`hasVertexAdcCredentials()`) AND project env (`GOOGLE_CLOUD_PROJECT`/`GCP_PROJECT`/`GCLOUD_PROJECT`) AND location env (`GOOGLE_VERTEX_LOCATION`/`GOOGLE_CLOUD_LOCATION`/`VERTEX_LOCATION`) are present. Returns `undefined` otherwise, preventing models from appearing in catalog listings without proper auth.

## Amazon Bedrock

Amazon Bedrock (`amazon-bedrock` provider, `bedrock-converse-stream` API) communicates directly with `bedrock-runtime.{region}.amazonaws.com/model/{modelId}/converse-stream` via HTTPS POST requests using AWS SigV4 signatures or explicit bearer tokens, decoding binary `application/vnd.amazon.eventstream` responses. The implementation bypasses heavy AWS SDK dependencies (`@aws-sdk/*`, `@smithy/*`), executing native fetches signed with WebCrypto and decoded via a lightweight eventstream parser. Entry modules comprise `packages/ai/src/providers/amazon-bedrock.ts` (`streamBedrock`), `packages/ai/src/registry/amazon-bedrock.ts` (`amazonBedrockTransport`), auth policy in `packages/catalog/src/compat/rules/auth/amazon-bedrock.kdl`, `packages/ai/src/registry/aws.ts`, `packages/ai/src/providers/aws-credentials.ts` (`resolveAwsCredentials`), `packages/ai/src/providers/aws-eventstream.ts` (`decodeEventStream`), and `packages/ai/src/providers/aws-sigv4.ts` (`signRequest`).

### Special casings

Provider-specific overrides in `packages/catalog/src/compat/rules/providers/amazon-bedrock.kdl` (more-specific selectors override provider defaults):

- For class anthropic; family opus; revision >=4.6.0 <4.7.0: `thinking.mode="anthropic-adaptive"`.
- For class anthropic; revision >=4.7.0 <5.1.0: `streamIdleTimeoutMs=900000`, `thinking.efforts=["low","medium","high","max"]`.
- For class anthropic; revision >=5.1.0: `thinking.efforts=["low","medium","high","xhigh","max"]`.
- For class xai; family grok; revision >=4.6.0: `thinking.mode="effort"`, `thinking.efforts=["low","medium","high","xhigh"]`.
- For class openai: `thinking.mode="effort"`.
- For class deepseek: `requiresReasoningContentForAllAssistantTurns=true`, `thinking.efforts=["minimal","low","medium","high"]`.
- For class minimax; family m2: `thinking.mode="budget"`.
- For class unknown: `thinking.efforts=["minimal","low","medium","high"]`, `thinking.mode="budget"`.
- For models moonshot.kimi-k2-thinking: `thinking.requiresEffort=true`.
- Provider defaults: `streamRevision="possible"`.

- **Converse API Payload & Message Mapping**: Requests build a `ConverseStreamRequest` with `messages`, `system`, `inferenceConfig` (`maxTokens`, `temperature`, `topP`), `toolConfig`, and `additionalModelRequestFields`. System prompts normalize to `SystemContent[]` with text blocks and `CachePoint` markers (`{ cachePoint: { type: "default", ttl?: "1h" } }`). User content maps to `text`, `image` (`jpeg`/`png`/`gif`/`webp` base64 via `createImageBlock`), `toolResult`, or `cachePoint`. Bedrock requires consecutive tool result blocks to be consolidated into a single `user` role `WireMessage` (`convertMessages` loops to merge adjacent `toolResult` turns). Empty text blocks and empty content arrays are filtered to avoid HTTP 400 validation failures.
- **Anthropic Messages route (`/anthropic`)**: `anthropic-messages` models under this provider send to `https://bedrock-runtime.{region}.amazonaws.com/anthropic` through the Anthropic transport instead of Converse. That route rejects the tool `strict` field and any `metadata.user_id` outside Bedrock's request-metadata pattern. `compat.bedrockMessagesApi` (detected from the `baseUrl`, overridable in `models.yml`) makes the Anthropic transport drop `strict` and fit the metadata to that pattern (`fitBedrockAnthropicPayload`, `packages/ai/src/providers/bedrock-anthropic.ts`) after any `onPayload` hook. It supports on-demand compaction. See [Models](./models-compat.md#claude-on-bedrocks-anthropic-messages-api-anthropic).
- **Converse compaction**: Bedrock's compaction-only streaming Runtime route and opt-out are described in [Compaction](./compaction.md#summary-generation).
- **NO_TOOLS_SENTINEL (`__no_tools__`)**: Bedrock validates that any request containing prior `toolUse` or `toolResult` blocks must supply a `toolConfig`. When tools are disabled (`toolChoice: "none"`) or empty on a turn with tool history, `planToolConfig` injects a placeholder tool `NO_TOOLS_SENTINEL` (`name: "__no_tools__"`, dummy schema). Per-request flag `sentinelInjected` tracks injection (so caller tools named `__no_tools__` work normally). When `sentinelInjected` is true, `handleContentBlockStart` ignores synthetic tool-use start events, and `messageStop` demotes `stopReason: "tool_use"` to `"stop"`.
- **Thinking & Reasoning (`additionalModelRequestFields`)**:
   - `anthropic-adaptive` models (Claude Opus 4.7+, Sonnet/Opus 5, Fable/Mythos 5): mapped to `{ thinking: { type: "adaptive", display? }, output_config: { effort } }` via `mapEffortToAnthropicAdaptiveEffort`. `thinkingDisplay` defaults to `"summarized"` on display-supporting models so silent reasoning streams under Anthropic's `"omitted"` default are avoided (issue #1373).
   - Budget-mode models (e.g. Claude 3.7 / 4.6): mapped to `{ thinking: { type: "enabled", budget_tokens, display }, anthropic_beta? }`. Sets `anthropic_beta: ["interleaved-thinking-2025-05-14"]` when `interleavedThinking` is true.
   - Forced Tool Choice Conflict: Bedrock rejects thinking when `toolChoice` forces tool execution (`any` or named `{ tool: { name } }`). `streamBedrock` clears `additionalModelRequestFields` when forced tool choice is active.
   - Thinking Signatures & Demotion: Assistant thinking blocks without `thinkingSignature` on Claude models (signature-capable wire models) are demoted to text via `renderDemotedThinking`. Non-Claude models (Nova, Titan, Llama, Mistral) reject thinking signatures and receive unsigned `reasoningContent`.
- **Region & Inference-Profile Resolution**: `resolveBedrockRegion` resolves runtime regions in order: explicit `options.region` -> ARN-embedded region (`inferRegionFromBedrockArn`) -> ambient environment/profile region (`resolveAwsAmbientRegion`). For geo-prefixed cross-region inference profiles (`us.`, `us-gov.`, `eu.`, `apac.`, `au.`, `jp.`), `regionServesGeo` verifies ambient region compatibility; mismatched or missing ambient regions fallback to geo-default endpoints (`INFERENCE_PROFILE_GEO_DEFAULT_REGION`: `us` -> `us-east-1`, `us-gov` -> `us-gov-west-1`, `eu` -> `eu-west-1`, `apac` -> `ap-southeast-1`, `au` -> `ap-southeast-2`, `jp` -> `ap-northeast-1`). `global.` profiles use ambient region or `us-east-1`.

### Stream behavior

- **AWS Eventstream Binary Decoding**: Framed as big-endian integers (`[total len u32][headers len u32][prelude CRC u32][headers][payload][message CRC u32]`). `decodeMessage` in `packages/ai/src/providers/aws-eventstream.ts` checks total length (minimum 16 bytes), computes IEEE 802.3 CRC32 via `Bun.hash.crc32(bytes) >>> 0` (`crc32`), and verifies both prelude (first 8 bytes) and message CRCs (entire frame minus 4 bytes). Header parser (`parseHeaders`) reads typed headers (bool, byte, short, int, long, byte-array, string, timestamp, uuid). `decodeEventStream` yields messages from a `ReadableStream<Uint8Array>` using a growable Uint8Array buffer and cancels reader lock on abort.
- **Event Dispatch & Error Handling**: Stream messages carrying `:message-type = "event"` dispatch:
   - `messageStart`: verifies `role === "assistant"` and pushes stream `start`.
   - `contentBlockStart`: pushes `toolcall_start` (skipping sentinel).
   - `contentBlockDelta`: pushes `text_delta` (creates text block if absent), `toolcall_delta` (accumulates JSON input delta in `kStreamingPartialJson`, throttled via `parseStreamingJsonThrottled`), or `thinking_delta` (accumulates reasoning text and signature).
   - `contentBlockStop`: parses tool JSON via `parseStreamingJson` and pushes `text_end`/`thinking_end`/`toolcall_end`.
   - `messageStop`: maps `stopReason` (`end_turn`/`stop_sequence` -> `stop`, `max_tokens`/`model_context_window_exceeded` -> `length`, `tool_use` -> `toolUse`).
   - `metadata`: extracts usage (`inputTokens`, `outputTokens`, `cacheReadInputTokens`, `cacheWriteInputTokens`) and invokes `calculateCost`.
   - `:message-type = "exception"` extracts `:exception-type` and error payload to throw `BedrockApiError` (400). `:message-type = "error"` extracts `:error-code` and `:error-message`.

### Auth & usage

- **Dual Auth Modes**:
   - Bearer Token: If `options.bearerToken`, `options.apiKey`, or `$env.AWS_BEARER_TOKEN_BEDROCK` is present (`resolveAwsBearerToken`), sets `Authorization: Bearer <token>` and bypasses SigV4 signing.
   - AWS SigV4 Signing: `signRequest` (`packages/ai/src/providers/aws-sigv4.ts`) signs headers using WebCrypto (`crypto.subtle`). Computes SHA-256 payload digest (`x-amz-content-sha256`), date (`x-amz-date`), host, and security token (`x-amz-security-token`). Derives HMAC-SHA256 signing key chain (`AWS4` + `secretAccessKey` -> `kDate` -> `kRegion` -> `kService` ("bedrock") -> `kSigning`).
- **5-Tier Credential Resolution Chain**: `resolveAwsCredentials` (`packages/ai/src/providers/aws-credentials.ts`) caches resolved credentials per `profile\0region\0config` key with a 60s refresh skew (`REFRESH_SKEW_MS`) and single-flight inflight deduplication bounded by 30s timeout (`SHARED_RESOLVE_TIMEOUT_MS`). Chain precedence:
   1. Environment Variables: `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, optional `AWS_SESSION_TOKEN`.
   2. Web Identity / OIDC: `AWS_WEB_IDENTITY_TOKEN_FILE`, `AWS_ROLE_ARN`, `AWS_ROLE_SESSION_NAME`. Calls STS `AssumeRoleWithWebIdentity` on `sts.{region}.amazonaws.com`.
   3. Shared Config / Profile (`~/.aws/credentials`, `~/.aws/config` parsed via `parseAwsIni`): Static keys (file session tokens capped at 5 min TTL via `FILE_SESSION_CREDS_TTL_MS`), AWS SSO (`sso_account_id`, `sso_role_name`, legacy `sso_start_url`/`sso_region` or `sso-session` block; reads cached token from `~/.aws/sso/cache/*.json` and calls `portal.sso.{ssoRegion}.amazonaws.com/federation/credentials`), or `credential_process` (spawns external process using POSIX tokenization `tokenizeCredentialProcessCommand`; Windows `.cmd`/`.bat` routed through `cmd.exe /c`; expects Version 1 JSON envelope).
   4. ECS / Container: `AWS_CONTAINER_CREDENTIALS_RELATIVE_URI` (on `http://169.254.170.2/`) or `AWS_CONTAINER_CREDENTIALS_FULL_URI` with optional auth token/file.
   5. EC2 IMDSv2: `169.254.169.254` (or IPv6 `[fd00:ec2::254]`), requests PUT token from `latest/api/token` with 1s timeout (`IMDS_TIMEOUT_MS`).
- **Cache Invalidation & Registry Status**: On 401/403 HTTP response, `streamBedrock` calls `invalidateAwsCredentialCache({ profile, region })` to drop cached credentials so subsequent turns re-resolve fresh credentials. Auth resolution in `packages/catalog/src/compat/rules/auth/amazon-bedrock.kdl` (`env hook="aws-bedrock"`) evaluates `hasAwsCredentialSource()` (`packages/ai/src/registry/aws.ts`) to return `AUTHENTICATED_SENTINEL` when valid credentials or environment tokens exist.

### Catalog model handling

- **Provider entry (`amazon-bedrock`)**: `packages/catalog/src/compat/rules/providers/amazon-bedrock.kdl` declares default model `us.anthropic.claude-opus-5-5`.
- **models.dev Mapping & Cross-Region Profiles**: `MODELS_DEV_PROVIDER_DESCRIPTORS` (`packages/catalog/src/provider-models/openai-compat.ts`) maps `modelsDevKey: "amazon-bedrock"` to API `bedrock-converse-stream`. `bedrockCrossRegionId` prefixes `global.` or `us.` for matching models. For `anthropic.claude-*` models, `transformModel` automatically emits EU (`eu.`) and AWS GovCloud (`us-gov.`) cross-region inference-profile spec variants. Non-tool and legacy models (`ai21.jamba`, `titan-text-express`, `mistral-7b`) are filtered out.

## Amazon Bedrock Mantle

Amazon Bedrock Mantle is AWS's gateway endpoint serving OpenAI-compatible models (such as `openai.gpt-5.4`, `openai.gpt-5.5`, and `openai.gpt-5.6` Luna/Sol/Terra variants) over the OpenAI Responses API (`openai-responses`) protocol rather than Bedrock's native Converse JSON transport (`amazon-bedrock`). Requests target region-interpolated endpoints (`https://bedrock-mantle.{region}.api.aws/openai/v1`) with OpenAI Responses API payloads (`/responses`). Entry modules are `packages/ai/src/providers/bedrock-mantle.ts`, `packages/ai/src/registry/bedrock-mantle.ts`, and catalog setup in `packages/catalog/src/provider-models/openai-compat.ts`.

### Special casings

Provider-specific overrides in `packages/catalog/src/compat/rules/providers/bedrock-mantle.kdl` (more-specific selectors override provider defaults):

- For class unknown: `thinking.mode="effort"`.
- For models openai.gpt-5.4, openai.gpt-5.5: `thinking.efforts=["low","medium","high","xhigh"]`.
- For models openai.gpt-5.6*: `thinking.efforts=["low","medium","high","xhigh","max"]`.

- **Endpoint Structure**: Unlike standard Bedrock Converse endpoints (`bedrock-runtime.{region}.amazonaws.com`), Mantle requests target `https://bedrock-mantle.{region}.api.aws/openai/v1`. The `{region}` template placeholder in `model.baseUrl` is dynamically replaced at request preparation time in `prepareBedrockMantleRequest` (`packages/ai/src/providers/bedrock-mantle.ts`).
- **Anthropic Messages route**: Mantle also serves Claude over the Anthropic Messages API at `https://bedrock-mantle.{region}.api.aws/anthropic` (model ids like `anthropic.claude-opus-5-5`). `anthropic-messages` models configured there use the Anthropic transport. The route rejects the tool `strict` field (dropped under `compat.bedrockMessagesApi`, as on bedrock-runtime), verifies thinking signatures, and supports on-demand compaction. See [Models](./models-compat.md#claude-on-bedrocks-anthropic-messages-api-anthropic).
- **Native Compaction**: `openai-responses` models on this route use OpenAI's native compaction (V2 streamed `compaction_trigger`, then V1 `/responses/compact`) by default, detected by `isBedrockOpenAIUrl` (`packages/catalog/src/hosts.ts`). Only for these Bedrock URLs, the compaction requests first run `prepareBedrockCompactionRequest` (`packages/agent/src/compaction/bedrock.ts`), which applies the provider's hooks, so `{region}` and bearer/SigV4 auth match normal turns; other providers' compaction requests keep their own transport. `enabled: false` disables both methods; `v2StreamingEnabled: false` disables only V2. See [compaction](./compaction.md).
- **Region Resolution Hierarchy**: Region substitution in `resolveAwsRegion` (`packages/ai/src/utils/aws-profile.ts`) evaluates in order: explicit `providerOptions.region` -> `AWS_REGION` -> `AWS_DEFAULT_REGION` -> region from active AWS shared-config profile in `~/.aws/config` (`resolveAwsProfileRegion`) -> fallback default `"us-east-1"`.
- **401/403 Credential Invalidation**: When using SigV4 signed requests in `createSignedFetch` (`packages/ai/src/providers/bedrock-mantle.ts`), an HTTP 401 or 403 response triggers `invalidateAwsCredentialCache({ profile, region })` (`packages/ai/src/providers/aws-credentials.ts`) so subsequent attempts re-resolve fresh credentials from profile, environment, or STS roles.
- **Registry Sentinel & Auth Flag**: `packages/catalog/src/compat/rules/auth/bedrock-mantle.kdl` sets `allows-missing-api-key #true` and `env hook="aws-bedrock-mantle"` (with transport in `packages/ai/src/registry/bedrock-mantle.ts`). When ambient AWS credentials exist (`hasAwsCredentialSource` in `packages/ai/src/registry/aws.ts`), `resolveAwsRegistryApiKey` returns `AUTHENTICATED_SENTINEL`. `resolveAwsBearerToken` strips this sentinel value so SigV4 authentication is selected unless an actual bearer token is present.

### Stream behavior

- **Transport**: Delegated to the `openai-responses` provider pipeline (`packages/ai/src/providers/openai-responses.ts`), consuming SSE stream events like `response.created`, `response.text.delta`, `response.output_item.added`, and `response.completed`.
- **Error Handling**: Non-2xx SSE streams pass error status codes back to the stream result handler; 401/403 status codes invalidate the cached AWS credential state in `createSignedFetch`.

### Auth & usage

- **Dual Authentication Modes**:
   - **Bearer Token**: Evaluated by `resolveBearerToken` (`packages/ai/src/providers/bedrock-mantle.ts`). Active when `AWS_BEARER_TOKEN_BEDROCK`, `providerOptions.bearerToken`, or an explicit non-sentinel `apiKey` is provided. `createBedrockMantleAuthenticatedFetch` injects `Authorization: Bearer <token>`.
   - **AWS SigV4 Signing**: Active when no bearer token exists but ambient credentials pass `hasAwsCredentialSource`. Request headers are signed by `signRequest` (`packages/ai/src/providers/aws-sigv4.ts`) using service name `"bedrock-mantle"`, setting `Authorization: AWS4-HMAC-SHA256 ...` and `x-amz-security-token` (when using session credentials).
- **Authentication Precedence**: Bearer token takes precedence over SigV4 signing when both are available.
- **Usage Tracking**: Input, output, cached, and reasoning token usages are parsed directly from the standard OpenAI Responses wire payload (`usage.input_tokens`, `usage.output_tokens`, `usage.input_tokens_details.cached_tokens`, `usage.output_token_details.reasoning_tokens`) by `openai-responses`.

### Catalog model handling

- **Provider entry (`bedrock-mantle`)**: `packages/catalog/src/compat/rules/providers/bedrock-mantle.kdl` declares default model `openai.gpt-5.6-terra`. Environment keys: `AWS_BEARER_TOKEN_BEDROCK`.
- **Discovery replacement**: Successful authoritative discovery replaces fallback provider rows rather than retaining retired seed models.
- **Authored seeds**: `openai.gpt-5.4`, `openai.gpt-5.5`, `openai.gpt-5.6-luna`, `openai.gpt-5.6-sol`, `openai.gpt-5.6-terra`; bundle policy `always`. Limits, capabilities, and prices are authored alongside these rows.
- **Authenticated Model Discovery**:
   - `prepareModelDiscovery` in `packages/ai/src/registry/bedrock-mantle.ts` requires a valid bearer token (`resolveAwsBearerToken`). If unauthenticated or SigV4-only, `authenticated: false` is returned and discovery is bypassed.
   - When authenticated, discovery strips `/openai/v1` to call `https://bedrock-mantle.{region}.api.aws/v1/models` via `fetchOpenAICompatibleModels`.
- **Authoritative Dynamic Model Replacement**: `dynamicModelsAuthoritative: true` in `bedrockMantleModelManagerOptions` causes successful dynamic discovery responses to **replace** static seeds entirely, pruning models not enabled for the AWS account/token.
- **Reference Attribute Merging**: `mapWithBundledReference` merges statically defined costs, thinking configs, and context windows onto dynamically discovered model definitions matching `BEDROCK_MANTLE_MODEL_BY_ID`.

## Kimi Code

Kimi Code (`kimi-code` for mainland China, `kimi-code-global` for the global kimi.ai deployment) and Moonshot (`moonshot`) provide access to Moonshot AI's model family through dual-transport execution—wrapping OpenAI-compatible chat completions (`/coding/v1/chat/completions`) and Anthropic-compatible messages (`/coding/v1/messages`). Entry points are `packages/ai/src/providers/kimi.ts` (`streamKimi`) and `packages/ai/src/providers/openai-anthropic-shim.ts` (`streamOpenAIAnthropicShim`), with model discovery and catalog descriptors configured in `packages/catalog/src/provider-models/descriptors.ts` and `packages/catalog/src/provider-models/openai-compat.ts`.

### Special casings

Provider-specific overrides in `packages/catalog/src/compat/rules/providers/kimi-code.kdl` and `kimi-code-global.kdl` (identical; more-specific selectors override provider defaults):

- For class kimi; family k3: `thinkingFormat="openai"`.
- For class kimi: `thinkingFormat="zai"`.
- For class unknown: `reasoningContentField="reasoning_content"`, `supportsDeveloperRole=false`, `thinkingFormat="kimi"`, `thinking.efforts=["minimal","low","medium","high"]`.
- For models kimi-for*: `reasoningContentField="reasoning_content"`, `supportsDeveloperRole=false`, `thinkingFormat="zai"`, `thinking.efforts=["minimal","low","medium","high"]`.
- Provider defaults: `kimiApiFormat="anthropic"`, `supportsPromptCacheKey=true`, `thinking.mode="effort"`, `streamMarkupHealingPattern="kimi"`.

Provider-specific overrides in `packages/catalog/src/compat/rules/providers/moonshot.kdl` (more-specific selectors override provider defaults):

- For class kimi; family k3: `thinkingFormat="openai"`.
- For class kimi: `thinkingFormat="zai"`, `thinking.mode="effort"`.

- **Dual Transport Routing**: `streamKimi` delegates to `streamOpenAIAnthropicShim` in `packages/ai/src/providers/openai-anthropic-shim.ts`, selecting format from `model.compat.kimiApiFormat` or explicit `options.format` in `KimiOptions`.
   - `anthropic`: Reconstructs model spec with `api: "anthropic-messages"`, adjusts base URL via `model.baseUrl.replace(/\/v1\/?$/, "")` (`https://api.kimi.com/coding`; `https://api.kimi.ai/coding` for `kimi-code-global`), injects `getKimiCommonHeaders()`, maps thinking format to `anthropic-adaptive`, computes token budgets via `ANTHROPIC_THINKING`, and streams via `streamAnthropic`.
   - `openai`: Retains `model.baseUrl` (`https://api.kimi.com/coding/v1`; `https://api.kimi.ai/coding/v1` for `kimi-code-global`), injects `getKimiCommonHeaders()`, passes `reasoning` effort, and streams via `streamOpenAICompletions`.
- **Turn & Token Invariants**:
   - `alwaysSendMaxTokens: isKimiModel` in `packages/catalog/src/compat/resolve.ts`: Kimi calculates rate limits (TPM) based on `max_tokens` rather than emitted tokens, requiring explicit max tokens on every request.
   - `requiresReasoningContentForToolCalls`: True for Kimi models on non-OpenCode providers (`packages/catalog/src/compat/resolve.ts`). Prior assistant tool-call turns must carry `reasoning_content` on thinking follow-ups, with synthetic placeholder `"."` allowed when raw reasoning is missing (`allowsSyntheticReasoningContentForToolCalls`).
   - `requiresAssistantContentForToolCalls`: Forces non-empty text content in assistant tool-calling turns.

### Stream behavior

- **Inband Control Tag & Thinking Scanning**: `KimiInbandScanner` in `packages/ai/src/dialect/kimi.ts` processes raw output streams for XML-like tool control tags (`<|tool_calls_section_begin|>`, `<|tool_call_begin|>`, `<|tool_call_argument_begin|>`, `<|tool_call_end|>`, `<|tool_calls_section_end|>`) and `<think>...</think>` thinking blocks, emitting structured `InbandScanEvent` events (`text`, `thinkingStart`, `thinkingDelta`, `thinkingEnd`, `toolStart`, `toolEnd`).
- **Idle Watchdog Timeout**: `streamIdleTimeoutMs` floor is extended to 300s for native K2.7 Code models (`packages/catalog/src/compat/resolve.ts`) to prevent premature stream aborts during long initial reasoning generation.

### Auth & usage

- **Device OAuth Flow**: Declared in `packages/catalog/src/compat/rules/auth/kimi-code.kdl` and `kimi-code-global.kdl` as `login "device-code"` rules (`packages/ai/src/registry/engine/device-code.ts`) with headers hook in `packages/ai/src/registry/oauth/kimi.ts`. Uses OAuth 2.0 Device Authorization Grant (`urn:ietf:params:oauth:grant-type:device_code`) with client ID `17e5f671-d194-4dfb-9706-5516cb48c098` against host `${resolveOAuthHost()}` (mainland `https://auth.kimi.com`, configurable via `KIMI_CODE_OAUTH_HOST` or `KIMI_OAUTH_HOST`; global `https://auth.kimi.ai`, which honors `KIMI_GLOBAL_OAUTH_HOST` / `KIMI_GLOBAL_AUTH_HOST` first, then the shared overrides).
   - Initiates via `POST /api/oauth/device_authorization`, prompts user with `userCode` and `verificationUriComplete`, and polls `POST /api/oauth/token` with backoff on `authorization_pending` and `slow_down`. Token refresh uses `grant_type: "refresh_token"`.
- **Fingerprinting Headers & Device ID**: `getKimiCommonHeaders()` in `packages/ai/src/registry/oauth/kimi.ts` injects device tracking headers: `User-Agent: KimiCLI/<ver>`, `X-Msh-Platform: kimi_cli`, `X-Msh-Version`, `X-Msh-Device-Name`, `X-Msh-Device-Model`, `X-Msh-Os-Version`, and `X-Msh-Device-Id`. `getDeviceId` persists a random hex UUID to `path.join(getAgentDir(), "kimi-device-id")` (mode 0600) or falls back to an ephemeral process UUID.
- **Usage & Quota Tracker**: `kimiUsageProvider` / `kimiGlobalUsageProvider` in `packages/ai/src/usage/kimi.ts` target `GET /coding/v1/usages` on the provider's regional host (`https://api.kimi.com/coding/v1/usages`, configurable via `KIMI_CODE_BASE_URL`; `https://api.kimi.ai/coding/v1/usages` for `kimi-code-global`) with an OAuth access token or an API-key credential as bearer token, plus `getKimiCommonHeaders()`.
   - Short-circuits when OAuth credentials are expired (`credential.expiresAt <= nowMs`). Parses `KimiUsagePayload`: maps `usage` object to a `Total quota` summary row and `limits` array (extracting `detail` and `window` duration/timeUnit) into `UsageLimit` entries, resolving reset timestamps via `parseResetTime` (`reset_at`, `resetTime`, `ttl`).

### Catalog model handling

- **Provider entries (`kimi-code`, `kimi-code-global`)**: `packages/catalog/src/compat/rules/providers/kimi-code.kdl` and `kimi-code-global.kdl` declare default model `kimi-for-coding`. Environment keys: `KIMI_API_KEY` (provider-level on `kimi-code`) and `KIMI_CODE_GLOBAL_API_KEY` (provider-level on `kimi-code-global`); neither is consumed by Moonshot.
- **Provider entry (`moonshot`)**: `packages/catalog/src/compat/rules/providers/moonshot.kdl` declares default model `kimi-k2.7-code`. Environment keys: `MOONSHOT_API_KEY`.
- **K2.x vs K3 Reasoning Differences**:
   - **K2.x**: Native Moonshot K2.x models use binary thinking (`thinking: { type: "enabled" | "disabled" }`) via `thinkingFormat: "zai"` in `packages/catalog/src/compat/resolve.ts`. Configured with 4-tier effort range `[Minimal, Low, Medium, High]` in `moonshotModelManagerOptions`. K2.6 retains full thinking context (`thinkingKeep: "all"`).
   - **K3**: K3 models use OpenAI-style `reasoning_effort` (`thinkingFormat: "openai"`). Configured with 3-tier wire scale `[low, high, max]`, `defaultLevel: Effort.Max`, and mandatory reasoning (`thinking.requiresEffort: true`). `moonshotModelManagerOptions` stamps 1M context window, 131,072 maxTokens, and vision input (`["text", "image"]`).

## Ollama

The Ollama integration consists of two distinct provider definitions in `packages/ai`: `ollama` for local Ollama instances (using `openai-responses` or `openai-completions` API via `baseUrl` pointing to local endpoint `/v1`, defaulting to `http://127.0.0.1:11434/v1`), and `ollama-cloud` for Ollama Cloud (using native `ollama-chat` API transport at `https://ollama.com/api/chat`). Entry modules are `packages/ai/src/providers/ollama.ts` for native streaming, `packages/catalog/src/provider-models/openai-compat.ts` for local Ollama catalog options (`ollamaModelManagerOptions`), and `packages/catalog/src/provider-models/ollama.ts` for Ollama Cloud catalog options (`ollamaCloudModelManagerOptions`).

### Special casings

Provider-specific overrides in `packages/catalog/src/compat/rules/providers/ollama.kdl` (more-specific selectors override provider defaults):

- Provider defaults: `emptyLengthFinishIsContextError=true`, `thinking.efforts=["low","medium","high","max"]`.

Provider-specific overrides in `packages/catalog/src/compat/rules/providers/ollama-cloud.kdl` (more-specific selectors override provider defaults):

- For class unknown: `thinking.efforts=["minimal","low","medium","high"]`.
- For models deepseek-v4-pro:preview: `thinking.efforts=["low","high","max"]`.
- For models glm-4*, glm-5, glm-5.1: `thinking.efforts=["minimal","low","medium","high"]`.
- For models glm-5.2: `thinking.efforts=["high","max"]`.
- Provider defaults: `thinking.mode="effort"`.

- **Transport Routing**: Local `ollama` defaults to OpenAI-compatible paths (`openai-responses` / `openai-completions`), while `ollama-cloud` uses the native `ollama-chat` protocol.
- **Tool Choice Emulation**: `selectToolsForToolChoice` in `packages/ai/src/providers/ollama.ts` manually filters `context.tools` down to the target tool when a specific named tool choice is requested (`{ type: "function", function: { name } }` or `{ name }`). Map `toolChoice` maps `"none"` to `"none"`, `"required"`/`"any"`/named object to `"required"`, and `"auto"` to `undefined`.
- **Developer Role & History Sanitization**: Developer system prompts stay on Ollama's `system` role if they are initial system prompts or agent-attributed, but user-attributed developer turns demote to `user` for stable prefix caching. If no `user` role exists, `convertMessages` demotes the last system turn to `user` to prevent Ollama from emitting `done_reason: "load"` without generating output. For `ollama-cloud`, `thinking` fields are stripped from assistant history messages (`convertMessages`) because Ollama Cloud rejects incoming history carrying `thinking` with HTTP 400.
- **Schema Sanitization**: Tool schemas pass through `sanitizeSchemaForOllama(toolWireSchema(tool))` to ensure compatibility.
- **Model Loading / `keep_alive` & Error Rewriting**: When a request contains no user turn or Ollama generates zero tokens, Ollama returns `done_reason: "load"`, mapped to stopReason `"error"` with `EMPTY_OLLAMA_LOAD_COMPLETION_MESSAGE`. Malformed tool-call JSON errors from local llama.cpp backend (HTTP 500) are rewritten by `rewriteOllamaToolCallJsonError` in `packages/ai/src/error/format.ts`. `shouldRetryOllamaResponse` retries 5xx errors unless matched by `LLAMA_CPP_TOOL_CALL_PARSE_PATTERN`.

### Stream behavior

- **NDJSON / JSONL Event Protocol**: Native `ollama-chat` streams NDJSON chunks parsed via `readJsonl<OllamaChatChunk>`.
- **Reasoning vs Content Handling**: Reasoning chunks arrive as `chunk.message.thinking` (yielding `thinking_start`, `thinking_delta`, `thinking_end`). Content text arrives as `chunk.message.content`. Structured tool calls arrive as `chunk.message.tool_calls`.
- **Stream Markup Healing**: Stream markup healing (`StreamMarkupHealing` using `getStreamMarkupHealingPattern`) is engaged for text-channel tool call and reasoning recovery. When native `chunk.message.thinking` is present, `suppressHealedThinking` is set to `true` to avoid double-counting reasoning blocks.
- **Finish Reason Mapping**: `mapDoneReason` maps `done_reason`: `"length"` -> `"length"`, `"tool_calls"` -> `"toolUse"`, `"load"` -> `"error"`, and `undefined` with tool calls -> `"toolUse"`. Natural `stop` with produced tool calls is promoted to `"toolUse"`.
- **Watchdogs & Local Prefill**: Pre-response timeout is armed via `armPreResponseTimeout` with `firstEventTimeoutMs` (derived from `PI_STREAM_FIRST_EVENT_TIMEOUT_MS` or `idleTimeoutMs`) while `timeout: false` is passed to `fetchWithRetry` to avoid premature Bun fetch timeout aborts during heavy local prefill. Retries use delays `[2000, 5000, 10000]`.
- **Empty Completion Retry**: `streamOllama` is wrapped with `withReplaySafeStreamRetry` to transparently retry EOS-only empty completions.

### Auth & usage

- **Credential Source**: Declared in `packages/catalog/src/compat/rules/auth/ollama.kdl` as a `login "api-key"` rule (`packages/ai/src/registry/engine/api-key.ts`) prompting for an optional API key (`allowEmpty: true`), defaulting to no-auth local usage with `envVars: ["OLLAMA_API_KEY"]`. `packages/catalog/src/compat/rules/auth/ollama-cloud.kdl` mandates an API key created at `https://ollama.com/settings/keys` with `envVars: ["OLLAMA_CLOUD_API_KEY"]`.
- **Authentication Headers**: Local requests attach `Authorization: Bearer ${apiKey}` if provided; `ollama-cloud` requires `Authorization: Bearer ${apiKey}`.
- **Usage & Quota**: Quota tracking is registered via `ollamaUsageProvider` and `ollamaCloudUsageProvider` in `packages/ai/src/usage/ollama.ts`. Neither provider exposes a standalone usage/quota API (`validatesCredentials: false`, empty `limits`), relying on per-response `prompt_eval_count` (input) and `eval_count` (output) returned in stream completion chunks.

### Catalog model handling

- **Provider entry (`ollama`)**: `packages/catalog/src/compat/rules/providers/ollama.kdl` declares default model `gpt-oss:20b`. Environment keys: `OLLAMA_API_KEY`. Model management permits unauthenticated access.
- **Provider entry (`ollama-cloud`)**: `packages/catalog/src/compat/rules/providers/ollama-cloud.kdl` declares default model `gpt-oss:120b`. Environment keys: `OLLAMA_CLOUD_API_KEY`.
- **Local Catalog Discovery**: `ollamaModelManagerOptions` in `packages/catalog/src/provider-models/openai-compat.ts` attempts `fetchOpenAICompatibleModels` at `/v1/models` first. If unavailable, it falls back to native `fetchOllamaNativeModels` querying `/api/tags`.
- **Cloud Catalog Discovery**: `ollamaCloudModelManagerOptions` in `packages/catalog/src/provider-models/ollama.ts` queries `/api/tags` on `https://ollama.com` using `OLLAMA_CLOUD_API_KEY`.
- **Context-Length & Capability Detection via `/api/show`**: Both local and cloud discovery query Ollama's `/api/show` for each model to inspect `model_info` and `capabilities`.
   - Context length is extracted from `model_info` keys ending in `.context_length`, `.num_ctx`, or `.context_window`. Fallback context window is `128_000` (`OLLAMA_FALLBACK_CONTEXT_WINDOW`).
   - Capability stamping: `capabilities.includes("thinking")` sets `reasoning: true` and configures `thinking` effort config (`[minimal, low, medium, high]`). `capabilities.includes("vision")` stamps `input: ["text", "image"]`.
- **Output Token Ceiling Capping**: Ollama Cloud enforces `OLLAMA_CLOUD_MAX_OUTPUT_TOKENS = 65_536` for DeepSeek V4 Pro/Flash models (`isOllamaCloudOutputCapped`). `ollamaCloudModelManagerOptions` caps `maxTokens` at `min(contextWindow, 65536)` and sets `omitMaxOutputTokens: true`. `createChatBody` in `packages/ai/src/providers/ollama.ts` further clamps `num_predict` on wire payloads to `65_536`.
- **Cache Provider ID**: Resolved by `resolveModelCacheProviderId` in `packages/catalog/src/provider-models/cache-provider-id.ts` using `http://127.0.0.1:11434` for `ollama` or endpoint hash.

## Cursor

Cursor's integration in `packages/ai` operates over an HTTP/2 Connect RPC transport (`/agent.v1.AgentService/Run`) sending length-prefixed binary Protobuf messages (`AgentClientMessage` and `AgentServerMessage`). Key implementation entry points include `packages/ai/src/providers/cursor.ts` for connection lifecycle, Connect message streaming, and frame dispatching; `packages/ai/src/providers/cursor-pi-args.ts` for pure argument and path transformations; `packages/ai/src/providers/cursor/exec-modern.ts` for local tool result frame builders; auth policy in `packages/catalog/src/compat/rules/auth/cursor.kdl` (`login "custom" hook="cursor"`) and `packages/ai/src/registry/oauth/cursor.ts` for PKCE browser authentication and token refresh; `packages/ai/src/usage/cursor.ts` for multi-endpoint quota tracking; and `packages/catalog/src/discovery/cursor.ts` for Connect RPC model discovery.

### Special casings

- **Pure Argument Translation (`cursor-pi-args.ts`)**: Path and argument formatting functions (`piReadPath`, `piReadPathHasRange`, `piReadDisplayPath`, `piGrepSkip`, `piJoinPath`, `piLsPath`, `piEscapeRegexLiteral`, `piLimit`, `piTimeout`) are kept strictly independent of Protobuf imports so legacy shims can share them without bundling protobuf schemas into virtual registries.
- **Empty Grep Pattern Rejection**: `grepArgs` frames with an empty `pattern` and non-empty `glob` are rejected up front (`emptyGrepPatternRejection`) with a descriptive error, forcing the model to retry or switch tools rather than triggering local tool failure after block persistence.
- **Native Tools & `SoftToolRequirement` Interplay**:
   - Native tools (`CURSOR_NATIVE_TOOL_NAMES`: `bash`, `read`, `write`, `delete`, `ls`, `grep`, `todo`) are omitted when building `requestContext` MCP tool definitions.
   - **External executor (auth-gateway)**: every context tool, native names included, is advertised as MCP, and the run is sent `x-cursor-agent-allowed-tools: mcp_tool_call,get_mcp_tools_tool_call`. Cursor's built-in tools (file, shell, edit, todo, web fetch, SCM) are therefore unavailable through the gateway; the client's own tools stand in for them.
   - **Exception**: `bash` is explicitly re-included in `buildMcpToolDefinitions` whenever pi-agent tools are advertised, although it is a native Cursor tool name. Staged previews (e.g. `ast_edit`) are finalized by the `resolve` or `reject` command run through `bash`; Cursor's native catalog may expose no shell path, so without the re-included `bash` a staged preview can never be resolved and the `SoftToolRequirement('bash')` escalation aborts the turn.
- **`rootPromptMessagesJson` & Blob Store**:
   - `buildGrpcRequest` passes conversation history as SHA-256 binary blob IDs (`blobStore`) in `rootPromptMessagesJson` and `turns`.
   - System prompts are stored as individual JSON blobs (`buildCursorSystemPromptJsons`), allowing independent server-side prefix blob caching hits when only downstream prompts change.
- **Thinking Replay**:
   - A completed turn keeps the records Cursor's server wrote for it after the run's own user message (assistant and tool records with their reasoning, signatures and redacted reasoning) as a `cursorHistory` `providerPayload` (`captureCursorHistoryPayload`), provided the turn's last checkpoint came after all of its output and tool results, and at capture the opening user message and every stored tool result still match the fingerprints taken when the turn started and before each host callback ran (so host edits, in place or after the callback, count); the digest is taken once the host has stored every result, server-owned tools included. Later requests to the same provider and model on the same wire route send those records back byte for byte (`resolveCursorRecordReplays`) while the turn's opening user message, content and paired tool results still match that digest; another model's or route's turns, and turns whose user message, content or results were since rewritten (pruning, snapcompact, edits, secret redaction, a truncated result on resume), rebuild from content.
   - The wire route (`cursorWireRoute`) is the requested model id, model-details id, max mode and parameters of the Run request as sent, after `onPayload`: a normalized request never reuses a discovered fallback's records, and a turn whose retries went out on different routes is not captured. When the hook changes the route of a request that replays records, each history field it left as built (`rootPromptMessagesJson`, `turns`, compared by a byte fingerprint taken before the hook) is rebuilt for the sent route; a field the hook edited goes out as the hook left it.
   - Rebuilt turns carry no reasoning, except same-model Kimi K3 turns without usable records (`canReplayCursorThinking`, `assertCursorKimiK3HistoryReplayable`). Foreign or hidden reasoning is omitted to prevent leaking non-Cursor thinking blocks into native conversation turns.

### Stream behavior

- **Length-Prefixed Connect Framing**:
   - Connect HTTP/2 streams use 5-byte headers (1-byte flag + 4-byte big-endian uint32 payload length).
   - `CONNECT_END_STREAM_FLAG` (`0b00000010`) flags terminal frames carrying JSON error objects (`parseConnectEndStream`).
- **Trailer & Transport Error Handling**:
   - Monitors HTTP/2 trailers (`grpc-status`, `grpc-message`) and maps socket or TLS disconnects using `mapH2TransportError`.
- **Bi-Directional RPC Dispatch**:
   - Server streams `AgentServerMessage` (`interactionUpdate`, `execServerMessage`, `kvServerMessage`, `interactionQuery`).
   - Client writes `AgentClientMessage` (`runRequest`, periodic `clientHeartbeat` every 5 seconds, interaction-query responses) and `ExecClientMessage` tool responses (read, write, error, and request-context results).
- **Interaction Query Handshake**:
   - Hosted web search / Exa / unnamed field-9 WebFetch send `interactionQuery` and block the turn until the client writes the interaction-query response.
   - Heartbeats keep HTTP/2 alive but are not semantic progress; an unanswered query sits silent until the 300s idle watchdog (`Provider stream stalled while waiting for the next event`).
   - `handleInteractionQuery` approves network permission gates and rejects interactive ask / switch-mode / create-plan. VM setup is left unanswered because its result oneof is success-only.
- **Async Execution Drain & Turn Completion**:
   - `handleServerMessage` processes frames asynchronously so the socket continues draining. Dispatches are tracked in `inFlightDispatches` and bounded by `options.signal` abort handling before finalizing stream completion.
   - Stream completion verifies `turnEnded` (`sawTurnEnded`) or throws `incomplete-stream`.
- **Tool Call Synthesis**:
   - `synthesizeCursorExecToolCall` generates display `toolCall` blocks on assistant output messages to mirror local tool execution in the UI and transcript.
   - An MCP frame with no local handler on a stream flagged `externalToolExecutor` (auth-gateway) synthesizes the block **without** `kCursorExecResolved` and pairs no result: the gateway client is the executor, and `isClientToolUse` only reports a handoff for an unresolved call.
- **External-Executor Relay (`CursorParkedRun`)**:
   - With a `providerSessionState` to park in (the auth-gateway always passes one) and an HTTP/2 transport, such an MCP frame is held unanswered instead of being handed off. Cursor sends a call's `toolCallStarted` and `mcpArgs` exec frame as the model emits it, then `InteractionUpdate.tool_requests_listed` (field 27, `ToolRequestsListedUpdate { call_count }`) once the step's calls are listed. When every listed call is held (calls Cursor serves itself, which have no exec frame, count as listed), the response ends with `toolUse` and the run parks, stream and heartbeats open, under `providerSessionState["cursor-agent-relay"]`. Cursor can also run a step's calls one at a time, sending the next call's exec frame and the listing only once the previous call is answered (seen with Grok), so held calls are handed off as well when Cursor sends nothing else for 1 s (`CURSOR_RELAY_QUIET_MS`); calls answered that way count toward the step's listing.
   - The client's next request resumes it when the model, wire model id and conversation id are unchanged and its history ends on an assistant message followed by exactly one `toolResult` per held call (Cursor's call ids are unique to the run; the system prompt and tools are not compared, since a client may re-render them between requests and the run keeps the catalog it started with, as a direct run does). Those results are written in-band as `mcpResult` (the shape a local MCP handler's result takes) and the run streams on into the new response; no Run request is sent. Frames that arrived while parked (other than KV and heartbeats) are replayed into that response.
   - Anything else falls back to rebuilding the turn from history: a request that does not continue the run cancels it, and so do 30 minutes without one (`CURSOR_RELAY_IDLE_TIMEOUT_MS`), the session's eviction or shutdown (`close()`), and the transport ending while parked. The resuming request's abort signal cancels the run; the request that parked it no longer does.
   - The parked run keeps the credential that opened it. A resuming request whose gateway picked another account (round-robin, auth retry) is still served on the original one, so that turn's usage lands on the original account.
   - A relayed turn's records span several assistant messages, so none carries a replay `providerPayload`. Its `TurnEndedUpdate` output count covers every response, so the last one reports it minus the earlier responses' output.
   - A relayed response streams an MCP call only once its exec frame is held. Until then the call's `toolCallStarted` and `partialToolCall` argument text stay off the stream and out of the message (`BlockState.unheldExternalCalls`): the gateway's streaming routes (Anthropic Messages, Chat Completions) pass each call to their client as it streams, the client runs every call it receives, and a streamed call cannot be withdrawn. A held call then goes out whole: its start, its arguments as one delta (the exec frame's, merged over what streamed), and its end. A call announced but not yet held when the step is handed off goes out in the response that holds it.

### Auth & usage

- **Credentials & Headers**:
   - Authenticates via `CURSOR_ACCESS_TOKEN` sent in `Authorization: Bearer <token>`.
   - Client headers: `x-ghost-mode: true`, `x-cursor-client-version: cli-2026.07.23-e383d2b`, `x-cursor-client-type: cli`, `x-request-id`.
- **PKCE OAuth & Polling**:
   - Deep-link PKCE login generates verifier/challenge and redirects to `https://cursor.com/loginDeepControl`.
   - Polls `https://api2.cursor.sh/auth/poll?uuid=...&verifier=...` with exponential backoff (1s to 10s delay, up to 150 attempts).
   - Refresh renews the login session the way the Cursor IDE does: POST `https://api2.cursor.sh/oauth/token` with a `refresh_token` grant for the IDE's client id. The renewed session token is both access and refresh credential; `shouldLogout: true` means the session ended and the row is disabled.
   - Login, and any refresh of a credential still missing one, records the account email from `https://cursor.com/api/auth/me` (`fetchCursorAccountEmail`), so account policies and `/session pin` can name the account; a failed lookup leaves the credential usable without it.
- **Usage & Quota Tracking (`packages/ai/src/usage/cursor.ts`)**:
   - Standard quota fetched from `https://api2.cursor.sh/auth/usage` (`parseCursorUsage`).
   - For OAuth credentials with WorkOS user sessions (`WorkosCursorSessionToken=${userId}::${accessToken}`), fetches personal usage from `https://cursor.com/api/usage-summary` (`parseCursorIndividualUsage`) and user profile email from `https://cursor.com/api/auth/me`.
- **Turn Usage Accounting (`packages/ai/src/providers/cursor.ts`)**:
   - `tokenDelta` frames accumulate a running output estimate; `TurnEndedUpdate` then reports the turn's final `input`/`output`/`cache_read`/`cache_write`/`reasoning` counters and every reported bucket replaces that estimate. A frame with no counters leaves the estimate in place.
   - `conversationCheckpointUpdate.tokenDetails.usedTokens` is whole-conversation occupancy and lands on `usage.contextTokens`, independent of the output estimate — compaction, handoff, and overflow detection size the context from it.

### Catalog model handling

- **Provider entry (`cursor`)**: `packages/catalog/src/compat/rules/providers/cursor.kdl` declares default model `claude-opus-5-high`. Environment keys: `CURSOR_ACCESS_TOKEN`.
- **Cache Provider ID (`packages/catalog/src/provider-models/cache-provider-id.ts`)**:
   - Returns `"cursor:max-mode-v3"` to ensure context window cache invalidation.
- **Model Discovery (`packages/catalog/src/discovery/cursor.ts`)**:
   - `fetchCursorUsableModels` calls `GetUsableModels` (`/agent.v1.AgentService/GetUsableModels`) over Connect RPC.
   - Sets `cursorMaxMode` from `details.maxMode`, assigns `api: "cursor-agent"`, maps 1M max-mode vs 200k default context windows, and defaults `maxTokens` to 64,000.
   - Dynamic discovery merges with bundled reference models from `models.json`.

## Devin

The Devin integration (`devin-agent` API) communicates with Codeium Cascade backend services over HTTP/1.1 using the Connect protocol and gRPC/Protobuf messages. Its implementation spans provider stream logic in `packages/ai/src/providers/devin.ts` (`streamDevin`, `DEVIN_API_URL`), auth policy in `packages/catalog/src/compat/rules/auth/devin.kdl` (`login "oauth-code"` rule, `packages/ai/src/registry/engine/oauth-code.ts`), and Connect protobuf schemas located in `packages/catalog/src/discovery/devin-gen/exa/*`.

### Special casings

- **Connect Binary Protocol & Frame Wrapping:** Transport uses Connect protocol over HTTP/1.1 targeting `https://server.codeium.com`. Request payloads are serialized Protobuf (`GetChatMessageRequestSchema`), compressed with gzip, and wrapped in 5-byte Connect streaming binary frame headers (`CONNECT_COMPRESSED_FLAG = 0x01`, 4-byte big-endian payload length). End-of-stream frames carry `CONNECT_END_STREAM_FLAG = 0x02` with JSON error trailers (`readConnectTrailerError`).
- **Frame Size Safeguards:** Reader enforces a 16MB frame payload cap (`MAX_CONNECT_FRAME_PAYLOAD`) in `streamDevin` to reject corrupt frame length headers prior to buffering.
- **Message Format Mapping:** System prompts are normalized (`normalizeSystemPrompts`) into the top-level `prompt` field. Messages are formatted in `buildChatMessagePrompts`:
   - User/developer messages map to `ChatMessageSource.USER` with deterministic message IDs (`cascadeId\0index\0role`).
   - Assistant messages map to `ChatMessageSource.SYSTEM` with text, `thinking`, `signature`, and `toolCalls`. Native Devin assistant turns preserve `responseId` or fall back to `bot-<uuid>`.
   - Tool results map to `ChatMessageSource.TOOL` with `toolCallId` and `toolResultIsError`.
- **Session Threading & Stop Patterns:** Session threading passes `options.conversationId` or `options.sessionId` as `cascadeId`. Default stop patterns include `<|user|>`, `<|bot|>`, `<|context_request|>`, `<|endoftext|>`, and `<|end_of_turn|>` (`DEVIN_DEFAULT_STOP_PATTERNS`). Tool selection specifies `auto` choice and ephemeral system prompt caching (`CacheControlType.EPHEMERAL`); `disableParallelToolCalls` is the inverse of the catalog's `compat.supportsParallelToolCalls`, so configs that natively allow parallel tools can use them.
- **Router Assignment:** Catalog configs with `compat.modelRouter` (currently `adaptive`) are server-side dispatchers, not valid `chatModelUid`s. Before chatting, `assignDevinModel` calls `AssignModel` with the current user/developer prompt and the turn's `cascadeId`, then sends the returned `modelUid` plus `modelAssignmentJwt` on the matching `GetChatMessage` request. A missing assignment fails the turn; the response's `actualModelUid` is surfaced as `AssistantMessage.upstreamModel`.

### Stream behavior

- **Protobuf Frame Streaming:** `streamDevin` reads chunked response bytes, parsing 5-byte Connect headers. Decompressed binary payloads are decoded into `GetChatMessageResponseSchema`.
- **Opaque Error Recovery (`invalid_argument`):** End-of-stream trailers with `invalid_argument` error codes (e.g. "internal error occurred") trigger history recovery in `streamDevin`. When eligible history request size exceeds 512KB (`LARGE_HISTORY_RECOVERY_BYTES`), the error is reclassified as `AIError.Flag.ContextOverflow` to invoke automated context pruning rather than failing as an invalid request.
- **Event Stream Translation:**
   - `deltaThinking` -> `thinking_start` / `thinking_delta` (signature populated from `deltaSignature`).
   - `deltaText` -> `text_start` / `text_delta`.
   - `deltaToolCalls` -> `toolcall_start` / `toolcall_delta`.
- **Throttled Streaming Tool Args:** Mid-stream argument parsing uses `parseStreamingJsonThrottled` (`toolLastParseLen`) to maintain O(N) performance on streaming JSON deltas before executing an authoritative `parseStreamingJson` upon `toolcall_end`.
- **Stop Reason Resolution:** Maps `StopReason.MAX_TOKENS` to `length`, active tool calls to `toolUse`, and defaults to `stop`.

### Auth & usage

- **Dual Auth Lifecycle:**
   - **Credential Encoding:** `devinCliMetadata`/`devinDiscoveryMetadata` (`packages/catalog/src/wire/devin.ts`) encode the stored credential by its shape, regardless of storage kind: a `devin-session-token$...` key is kept, a bare JWT-shaped session token gets the prefix, and every other key (legacy Windsurf Enterprise `sk-ws-...`, rejected when prefixed) goes out unchanged. Every RPC uses this one encoding, with no retries.
   - **JWT Exchange:** `fetchDevinAuthMetadata` sends an initial Connect request (`GetUserJwtRequestSchema`) to `/exa.auth_pb.AuthService/GetUserJwt` using `apiKey` inside `MetadataSchema`. The server returns a `userJwt` (and optional server base URL override) which is included in subsequent chat request metadata.
- **CLI OAuth Flow:** Declared in `packages/catalog/src/compat/rules/auth/devin.kdl` as a `login "oauth-code"` rule (`packages/ai/src/registry/engine/oauth-code.ts`) executing a PKCE OAuth flow using `https://app.devin.ai/auth/cli/continue`. Tokens are exchanged at `https://api.devin.ai/auth/cli/token` with expiration derived from JWT payload or a 1-year default fallback.
- **Usage Surface:** Streaming response frames include token counts (`msg.usage`: `inputTokens`, `outputTokens`, `cacheReadTokens`, `cacheWriteTokens`), which feed directly into `calculateCost(model, output.usage)`, plus credit metering (`creditCost`, `committedCreditCost`, `committedAcuCost`) surfaced on `usage.credits`. Account plan and balance reporting uses `devinUsageProvider` (`packages/ai/src/usage/devin.ts`), which calls `SeatManagementService/GetUserStatus` with the native CLI identity and maps prompt/flow/flex credit buckets, dated daily/weekly quota windows, plan tier, overage balance, and account/org identity into `/usage`. Credit-billed plans omit undated percent windows so they do not render as exhausted quotas.

### Catalog model handling

- **Provider entry (`devin`)**: `packages/catalog/src/compat/rules/providers/devin.kdl` declares default model `swe-1-6`, the boot-time fallback. Once discovery lands, the account default it reports (`defaultOverrideModelConfig`, marked `isProviderDefault`) is the provider default instead. When an effort routes to that lane (server family metadata or the static collapse table), its family starts at that wire id and effort; any other lane, such as a no-thinking `off` lane, starts the family on its own default. Environment keys: `DEVIN_API_KEY`.
- **Discovery replacement**: Successful authoritative discovery replaces fallback provider rows rather than retaining retired seed models.
- **Authored seeds**: `swe-1-6`; bundle policy `always`. Limits, capabilities, and prices are authored alongside this row.
- **Fusion pairings dropped**: `fusion-<lead>-sidekick-<sidekick>` uids are skipped (`isDevinFusionPairing`). The native client pairs the sidekick locally; omp runs only the lead, so each pairing would duplicate its lead at one fixed effort.
- **Fast lanes under `/fast`**: after collapse, `foldDevinFastLanes` folds each `<id>-fast` row (Claude `-fast`, GPT `-priority`, SWE `-lightning` uids) into `<id>` as `priorityLane`: standard wire uid → fast wire uid per effort, plus the lane's price card, which `buildModel` prices under the lane id's rules. These rows form the `devin` service-tier family; the `priority` tier (`/fast`) makes `streamDevin` send the routed uid, bill the lane card, and report `serviceTier: "priority"`.

* **Dynamic Discovery:** `fetchDevinModels` in `packages/catalog/src/discovery/devin.ts` invokes the unary Connect RPC `GetCliModelConfigs` (`/exa.api_server_pb.ApiServerService/GetCliModelConfigs`) with the native `chisel` discovery metadata from `packages/catalog/src/wire/devin.ts` and every supported display slot. `normalizeDevinModels` drops disabled/internal configs, converts `ClientModelConfig` into `ModelSpec<"devin-agent">` entries (context window from `ClientModelConfig.maxTokens`, else `ModelInfo.maxTokens`, where current catalogs carry it, else 200k; 64k max tokens by default), and preserves server-supplied output caps, pricing dimensions, tool/parallel-tool/image support, description, and `new`/`beta`/`recommended` badges. Exception: `DEVIN_IMAGE_BLIND_UIDS` strips the image modality from `swe-1-6`/`swe-1-6-fast`, whose configs advertise `supports_images` while the backend silently drops the `ChatMessagePrompt.images` field (verified live; every other model reads it). An empty-but-200 catalog response logs a stale-identity-pin warning. Router configs (`displayOption MODEL_ROUTER` or `isModelRouter`) stay standalone with `compat.modelRouter`.

## Kiro

The native Kiro provider (`kiro-api`) streams AWS event-stream frames from the Kiro API. The stream and request mapping live in `packages/ai/src/providers/kiro/` (`stream.ts`, `transform.ts`), login in `packages/ai/src/registry/oauth/kiro.ts`, usage in `packages/ai/src/usage/kiro.ts`, discovery in `packages/catalog/src/discovery/kiro.ts`, and routing plus the credential codec in `packages/catalog/src/wire/kiro.ts`. User-facing setup is in [Kiro](./kiro.md).

### Special casings

- **Request identity**: Every request (chat, model and profile discovery, AWS sign-in, Google/GitHub sign-in) uses the same headers and service targets as the official Kiro CLI 3.2.0. The one intentional difference is `x-amzn-codewhisperer-optout: true`: OMP opts out of content sharing, where the CLI opts in by default.
- **Tool-result byte budgets**: Each tool result is capped at 800,000 UTF-8 bytes (Kiro's service limit) and ends with a marker stating how much was omitted. The request budget is 850,000 bytes per 200,000 tokens of context window. Over budget, historical tool results are shrunk to 25,000 bytes oldest first, then current-turn results (never below 25,000 bytes). A request still over budget is reported as a context overflow so OMP compacts.
- **Thinking off**: Kiro applies a model's schema default effort when `additionalModelRequestFields` is omitted, so thinking off (including `disableReasoning` and `forceReasoningOff`) sends the advertised off value: `thinking.type: "disabled"` for adaptive Claude schemas, `reasoning.effort: "none"` for GPT schemas. Discovery marks such models `suppressWhenOff`; a schema without an off value is `requiresEffort`, so thinking off runs at its lowest effort.

### Stream behavior

- **Transient retry**: A request is retried at most once, with an identical body and a fresh request id, and only before any output, for a `ThrottlingError` with reason `INSUFFICIENT_MODEL_CAPACITY` (over HTTP or as an in-stream exception) and for HTTP 400 `ValidationException: Invalid tool use format.`. A billed request is never replayed; every other failure is terminal.
- **Stop reasons**: `MAX_TOKENS` maps to `length` and a tool call whose arguments were cut off is dropped. `CONTENT_FILTERED` is reported as a refusal with the service's category and explanation and is not retried.
- **Context size**: `contextUsageEvent` percentages are reported as context size, scaled to the model's context window.
- **Context overflow**: HTTP 413, Kiro's `CONTENT_LENGTH_EXCEEDS_THRESHOLD` error reason, and any error body containing `Input is too long.` (including HTTP 429) are reported as context overflow so OMP can compact the conversation.

### Auth & usage

- **Token usage**: Usage comes only from `metadataEvent.tokenUsage`; when none arrives, usage is zero, never estimated.

### Catalog model handling

- **Per-credential discovery**: The roster is discovered per credential and never bundled; default model `auto`. The model cache is scoped per OAuth login (login id, profile, region), or per API key and region.

## GitLab Duo

GitLab Duo is integrated via two distinct providers in OMP: **GitLab Duo Non-Agentic** (`gitlab-duo`), which proxies LLM requests through GitLab AI Gateway using standard HTTP/SSE sub-providers, and **GitLab Duo Agent** (`gitlab-duo-agent`), which connects to the GitLab Duo Workflow Service (DWS) over a WebSocket-based agent execution protocol. Entry modules for `gitlab-duo` are `packages/ai/src/providers/gitlab-duo.ts` and `packages/catalog/src/compat/rules/auth/gitlab-duo.kdl` (OAuth hooks in `packages/ai/src/registry/oauth/gitlab-duo.ts`), while `gitlab-duo-agent` is implemented in `packages/ai/src/providers/gitlab-duo-workflow.ts`, `packages/catalog/src/compat/rules/auth/gitlab-duo-agent.kdl`, and catalog discovery in `packages/catalog/src/discovery/gitlab-duo-workflow.ts`.

### Special casings

- **`gitlab-duo` Model Routing & Proxying**: Maps Duo model identifiers (`duo-chat-opus-4-6`, `duo-chat-sonnet-4-6`, `duo-chat-gpt-5-1`, `duo-chat-gpt-5-codex`, etc.) in `MODEL_MAPPINGS` (`packages/ai/src/providers/gitlab-duo.ts`) to underlying provider types (`anthropic` or `openai`) and API flavors (`anthropic-messages`, `openai-completions`, `openai-responses`). Requests are proxied to GitLab AI Gateway endpoints (`https://cloud.gitlab.com/ai/v1/proxy/anthropic/` or `https://cloud.gitlab.com/ai/v1/proxy/openai/v1`) using direct access tokens exchanged via `getDirectAccessToken`.
- **`gitlab-duo-agent` ChatML Goal Generation**: Translates OMP conversation history (`context.messages`) into a single flattened rendered ChatML prompt string (`buildGitLabDuoWorkflowGoal`, `renderGitLabDuoWorkflowChatMl`, `buildGitLabDuoWorkflowInlineFlowConfig` in `packages/ai/src/providers/gitlab-duo-workflow.ts`). Guided by system prompt instructions in `gitlab-duo-workflow-chatml-note.md`.
- **`gitlab-duo-agent` Inline Flow Spec**: Sends an ambient inline workflow definition (`buildGitLabDuoWorkflowInlineFlowConfig`) with an `AgentComponent` named `"omp_agent"`, carrying OMP's system prompt in its template and user template `{{goal}}`, with UI log events (`on_agent_reasoning`, `on_agent_final_answer`, `on_tool_execution_success`, `on_tool_execution_failed`).
- **`gitlab-duo-agent` Byte Budget & Overflow**: Enforces goal byte limits (`GITLAB_DUO_WORKFLOW_GOAL_SOFT_OVERFLOW_BYTES` = 1MB, `GITLAB_DUO_WORKFLOW_GOAL_HARD_OVERFLOW_BYTES` = 2MB). Goals exceeding limits trigger an overflow error message (`buildGitLabDuoWorkflowGoalOverflowMessage`), driving automatic context compaction in the session loop.
- **`gitlab-duo-agent` Tool Execution Protocol**: Maps OMP tools into MCP tool definitions (`buildGitLabDuoWorkflowMcpTools`, `GitLabMcpToolDefinition`) sent in `startRequest.mcpTools`. Tool invocation requests (`runMCPTool`, `run_mcp_tool`) received over WebSocket are extracted (`extractGitLabDuoWorkflowAction`), dispatched to OMP tool execution (`mapGitLabDuoWorkflowActionToOmpTool`, `emitGitLabDuoWorkflowActionToolCall`), and returned via `buildGitLabDuoWorkflowActionResponse`.
- **`gitlab-duo-agent` Namespace Settings Auto-Enable**: REST setup routinely invokes `ensureGitLabDuoWorkflowSettings` posting `buildGitLabDuoWorkflowSettingsBody` to `/api/v4/ai/duo_workflows/settings` to enable required namespace flags (`duo_workflow`, `duo_workflow_service`, `duo_agent_platform`).

### Stream behavior

- **`gitlab-duo` Delegate Streaming**: Calls `streamAnthropic`, `streamOpenAICompletions`, or `streamOpenAIResponses` directly inside `streamGitLabDuo` (`packages/ai/src/providers/gitlab-duo.ts`), piping underlying SSE events verbatim after injecting Direct Access headers (`Authorization: Bearer <direct_access_token>`).
- **`gitlab-duo-agent` WebSocket Agent Loop**: Connects via WebSocket (`wss://<instance>/api/v4/ai/duo_workflows/ws` or DWS runway host `buildGitLabDuoWorkflowWebSocketUrl`). Receives raw JSON events parsed by `parseGitLabDuoWorkflowSocketData` and handled in `runGitLabDuoWorkflowSocket` (`packages/ai/src/providers/gitlab-duo-workflow.ts`).
- **`gitlab-duo-agent` Event Processing & Reasoning**: Extracts workflow checkpoints (`extractGitLabDuoWorkflowCheckpoint`), emitting incremental text (`emitGitLabDuoWorkflowText`) and chain-of-thought reasoning (`emitGitLabDuoWorkflowThinking`) derived from `on_agent_reasoning` UI log events.
- **`gitlab-duo-agent` Approval & Completion Signals**: Monitors workflow approval states (`isGitLabWorkflowApprovalStatus`: `PLAN_APPROVAL_REQUIRED`, `TOOL_CALL_APPROVAL_REQUIRED`) and completion states (`isGitLabWorkflowCompletionStatus`: `INPUT_REQUIRED`, `FINISHED`).
- **`gitlab-duo-agent` Timeouts & Health Deadlines**: Implements a 90-second idle deadline on the WebSocket (`GITLAB_DUO_WORKFLOW_IDLE_TIMEOUT_MS`). Socket inactivity triggers an abort and resume on the existing `workflowID`. REST setup calls are bounded by a 30-second timeout (`GITLAB_DUO_WORKFLOW_REST_TIMEOUT_MS`).
- **`gitlab-duo-agent` Bounded Restarts**:
   - Step limit overruns: Up to 4 restarts (`GITLAB_DUO_WORKFLOW_MAX_STEP_LIMIT_RESTARTS`) on fresh workflows when server reports max step limits (`isGitLabDuoWorkflowStepLimitMessage`).
   - Generic errors: Up to 1 retry (`GITLAB_DUO_WORKFLOW_MAX_GENERIC_ERROR_RETRIES`) for transient processing faults (`isGitLabDuoWorkflowGenericProcessingError`).
   - Stall detection: Up to 2 restarts (`GITLAB_DUO_WORKFLOW_MAX_STALL_RESTARTS`) when `detectGitLabDuoWorkflowStall` detects consecutive unchanged checkpoint content lengths at tool boundaries (`lastToolBoundaryContentLength`).

### Auth & usage

- **`gitlab-duo` Authentication**: Supports PAT via `GITLAB_TOKEN` or OAuth declared in `packages/catalog/src/compat/rules/auth/gitlab-duo.kdl` (`login "oauth-code"`, engine `packages/ai/src/registry/engine/oauth-code.ts`) with cache-clearing hook in `packages/ai/src/registry/oauth/gitlab-duo.ts`. Direct Access tokens are fetched via `POST /api/v4/ai/third_party_agents/direct_access` with `DuoAgentPlatformNext: true` (`getDirectAccessToken` in `packages/ai/src/providers/gitlab-duo.ts`) and cached for 25 minutes (`DIRECT_ACCESS_TTL_MS`). OAuth uses PKCE with the KDL client ID (overrideable via `GITLAB_CLIENT_ID` / `GITLAB_REDIRECT_URI`) and callback port 8080.
- **`gitlab-duo-agent` Authentication**: Accepts PAT via `GITLAB_TOKEN` or OAuth declared in `packages/catalog/src/compat/rules/auth/gitlab-duo-agent.kdl` as a `login "oauth-code"` rule (`packages/ai/src/registry/engine/oauth-code.ts`). Direct Access workflow tokens are obtained via `POST /api/v4/ai/duo_workflows/direct_access` (`requestGitLabDuoWorkflowDirectAccess`). OAuth relies on the official GitLab VS Code client ID (`GITLAB_DUO_WORKFLOW_OAUTH_CLIENT_ID = "36f2a70cddeb5a0889d4fd8295c241b7e9848e89cf9e599d0eed2d8e5350fbf5"`), redirecting to `vscode://gitlab.gitlab-workflow/authentication` (`pasteCodeFlow: true`).
- **`gitlab-duo-agent` Protocol Headers**: Requests include `x-gitlab-client-type: node-websocket`, `x-gitlab-language-server-version: 8.104.0`, and resource scope headers (`x-gitlab-project-id`, `x-gitlab-namespace-id`, `x-gitlab-root-namespace-id`) constructed by `buildGitLabDuoWorkflowWebSocketHeaders`.
- **Usage Tracking**: Neither provider uses a module under `packages/ai/src/usage/`. For `gitlab-duo-agent`, context occupancy is extracted from server checkpoint telemetry (`extractGitLabDuoWorkflowContextUsage` reading `agent_context_usage`), prioritizing `"Chat Agent"` and `"context_builder"` entries, and applied to prompt token estimates in `applyGitLabDuoWorkflowContextUsage`.

### Catalog model handling

- **Provider entry (`gitlab-duo`)**: `packages/catalog/src/compat/rules/providers/gitlab-duo.kdl` declares default model `duo-chat-opus-4-6`. Environment keys: `GITLAB_TOKEN`.
- **Provider entry (`gitlab-duo-agent`)**: `packages/catalog/src/compat/rules/providers/gitlab-duo-agent.kdl` declares default model `claude_sonnet_4_6_vertex`. Environment keys: `GITLAB_TOKEN`.
- **Discovery replacement**: Successful authoritative discovery replaces fallback provider rows rather than retaining retired seed models.
- **Authored seeds**: `claude_sonnet_4_6_vertex`; bundle policy `fallback`. Limits, capabilities, and prices are authored alongside these rows.
- **Namespace Auto-Discovery**: `discoverGitLabDuoWorkflowNamespace` (`packages/catalog/src/discovery/gitlab-duo-workflow.ts`) locates the root namespace from explicit overrides, configuration, or workspace Git remotes (`discoverGitLabDuoWorkflowProject`). Models are discovered via GraphQL query `aiChatAvailableModels(rootNamespaceId:)` (`fetchGitLabDuoWorkflowModels`).
- **Context Window Resolution**: `resolveGitLabDuoWorkflowContextWindow` in `packages/catalog/src/discovery/gitlab-duo-workflow.ts` infers context window sizes from model refs (Claude Opus/Sonnet: 1,000,000; Haiku: 200,000; GPT-5: 400,000; default: 200,000).
- **Cache Partitioning**: `gitLabDuoWorkflowModelCacheProviderId` (`packages/catalog/src/provider-models/special.ts`) partitions dynamic catalog cache keys by hashing `apiKey`, `baseUrl`, `namespaceId`, `projectId`, and workspace `cwd`.
- **Catalog Generation Rules**: `scripts/generate-models.ts` excludes `gitlab-duo-agent` from static generation discovery to prevent bundling single-account namespace models into static catalogs, bundling only `buildGitLabDuoWorkflowFallbackModel` as a generic fallback seed.

## Pi Native

Pi Native is a lossless internal server/client transport protocol used when a pi-ai client (such as containerized `omp` or a sidecar agent slot) delegates request execution to an `omp auth-gateway` holding real provider credentials. Activated when a `Model` sets `transport: "pi-native"`, `streamSimple` in `packages/ai/src/stream.ts` short-circuits local provider resolution and POSTs the canonical `Context` directly to `/v1/pi/stream`. Primary entry modules are `packages/ai/src/providers/pi-native-client.ts` (`streamPiNative`) on the client side, `packages/ai/src/providers/pi-native-server.ts` (`parseRequest`, `encodeStream`, `formatError`) on the wire framing side, and `packages/ai/src/auth-gateway/server.ts` (`POST /v1/pi/stream` route handler) on the server side.

### Special casings

- **Lossless Pass-through & Dialect Absence**: Unlike OpenAI/Anthropic routes, `pi-native` is not a textual tool-call dialect (`docs/toolconv/pi-native.md`). Tool calls remain canonical pi-ai `ToolCall` content blocks inside `Context` and `AssistantMessageEvent`. It preserves first-class pi-ai fields (service tier, cache markers, thinking budgets, tool-choice variants, image blocks, tool-call IDs) without foreign-wire quantization.
- **Wire Request & Minimal Boundary Validation**: Client POSTs `{ modelId: "${provider}/${id}", context, options, stream: true }` to `${model.baseUrl}/v1/pi/stream` (`packages/ai/src/providers/pi-native-client.ts` `resolveStreamUrl`). `packages/ai/src/providers/pi-native-server.ts` `parseRequest` accepts `modelId`, `model.id`, or string `model` (supporting `streamProxy` target swaps). Validation checks only object shapes and arrays (`context.messages`, optional `context.systemPrompt`, `context.tools`), leaving message/tool internals unvalidated until downstream provider execution.
- **Option Allow-list & Non-Wire Key Stripping**: Server filters `options` against `WIRE_OPTION_KEYS` (the `client` and `gateway` tiers of `OPTION_TIERS` in `packages/ai/src/auth-gateway/caller-options.ts`) in `packages/ai/src/providers/pi-native-server.ts` `parseRequest`, silently dropping server-owned and unknown keys for cross-version compatibility. Client strips runtime-only and function-valued fields (`signal`, `apiKey`, `fetch`, `onPayload`, `onResponse`, `onSseEvent`, `execHandlers`, `cursorExecHandlers`, `cursorOnToolResult`, `providerSessionState`) via `NON_WIRE_KEYS` in `packages/ai/src/providers/pi-native-client.ts` `buildWireOptions`.
- **Gateway Options Modification**: On the auth-gateway (`packages/ai/src/auth-gateway/server.ts`), sampling controls (`temperature`, `topP`, `topK`, `minP`, `stopSequences`, penalties) are stripped for `openai-codex-responses` models to prevent 400 errors. `applyCallerTrust` (`packages/ai/src/auth-gateway/caller-options.ts`) then merges the captured passthrough request headers (`captureRequestHeaders`) under the gateway token's own headers, while a scoped client token (`serve --clients`) loses every `gateway`-tier option, headers included.
- **Dispatch Precedence & Cache Bypass**: In `packages/ai/src/stream.ts` `streamSimple`, `model.transport === "pi-native"` takes precedence over extension-registered custom APIs (`getCustomApi`). `packages/ai/src/stream.ts` `assertExplicitOpenAIResponsesPromptCacheSupport` explicitly bypasses prompt cache assertions for `pi-native` transports because validation is deferred to the gateway-resolved model.

### Stream behavior

- **Verbatim SSE Framing**: Server's `encodeStream` (`packages/ai/src/providers/pi-native-server.ts`) streams each canonical `AssistantMessageEvent` verbatim as JSON-serialized SSE frames (`data: ${JSON.stringify(event)}\n\n`) terminated by `data: [DONE]\n\n`. Client (`packages/ai/src/providers/pi-native-client.ts` `streamPiNative`) uses `readSseJson` and pushes events directly into `AssistantMessageEventStream`.
- **Quadratic Partial Framing**: Delta events include rolling `partial: AssistantMessage` snapshots, making wire bandwidth O(N²) in turn length. This overhead is accepted for loopback / sidecar topologies where provider latency dominates.
- **Idle & First-Event Watchdogs**: Client wraps SSE streams with `iterateWithIdleTimeout` using `PI_STREAM_FIRST_EVENT_TIMEOUT_MS` and `PI_STREAM_IDLE_TIMEOUT_MS`. `isPiNativeProgressEvent` in `packages/ai/src/providers/pi-native-client.ts` ignores `type: "start"` events so initial setup does not reset the idle timeout.
- **Missing terminal event**: If pi-native SSE closes without `done` or `error`, a caller abort produces a synthetic aborted error. Otherwise `streamPiNative` fails with `AIError.ProviderResponseError`, `kind: "incomplete-stream"`, rather than inventing a successful completion.
- **Server Iterator Exception Fallback**: If the server's `encodeStream` event iterator throws, it enqueues `data: {"type":"error","reason":"error","errorMessage":"..."}\n\n` followed by `data: [DONE]\n\n` so client iterators resolve instead of hanging.
- **Thinking loop guard**: `packages/ai/src/stream.ts` `streamSimple` wraps `streamPiNative` with `withThinkingLoopGuard` and `withProviderInFlightLimit`, ensuring Gemini, DeepSeek, and Grok runaway thinking streams abort with empty-content retryable errors.

### Auth & usage

- **Bearer Token Authorization**: Client (`packages/ai/src/providers/pi-native-client.ts` `buildHeaders`) passes `options.apiKey` (the gateway bearer token) in `Authorization: Bearer <apiKey>`, unless `model.headers.Authorization` is explicitly provided.
- **Gateway Credential Resolution**: Server route handler (`packages/ai/src/auth-gateway/server.ts`) validates the gateway bearer first. Missing/invalid tokens return `401` via `packages/ai/src/providers/pi-native-server.ts` `formatError`. Valid requests instantiate `buildGatewayApiKeyResolver` to fetch target provider credentials from `AuthStorage` using `sessionId`/`promptCacheKey` and format `"pi-native"`.
- **Error Envelope & Gateway Mapping**: Server emits errors via `formatError` as `{ error: { type, message } }` with HTTP status, `application/json`, and `Cache-Control: no-store`. Client's `decodeGatewayError` converts non-2xx responses into `AIError.AuthGatewayError`, preserving HTTP status, headers, and error `type`.
- **Usage & Header Tracking**: Token usage (`input`, `output`, `cacheRead`, `cacheWrite`, `cost`) is carried directly inside canonical `AssistantMessage` events. Client notifies response metadata (`x-request-id`, headers) via `notifyProviderResponse`.

### Catalog model handling

- **Transport Override Property**: Defined solely as `transport?: "pi-native"` on the `Model` interface in `packages/catalog/src/types.ts`.
- **Local Catalog Resolution**: Metadata (pricing, context windows, max tokens, thinking configurations in `ThinkingConfig`, capability flags, provider priority) resolves locally from the catalog model definition (e.g. `anthropic/claude-3-5-sonnet`), while execution dispatch is routed to the gateway `baseUrl`.

---

## Catalog providers

Catalog-provider sections are split into three reference pages:

- [aiand through Kilo](./provider-catalog-quirks-a.md)
- [Kimi through Together](./provider-catalog-quirks-b.md)
- [Umans through Zhipu and additional routes](./provider-catalog-quirks-c.md)
