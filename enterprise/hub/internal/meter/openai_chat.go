package meter

import (
	"bytes"
	"encoding/json"
)

// OpenAI Chat Completions wire (packages/ai/src/providers/openai-chat-server.ts):
//
//	200 JSON: {"usage": {"prompt_tokens", "completion_tokens", "total_tokens",
//	                     "prompt_tokens_details": {"cached_tokens"}}}
//	200 SSE:  chunks; a final `usage` object is only present when the caller
//	          sent `stream_options.include_usage`, otherwise usage is unknown.
//
// Normalization follows the gateway's own accounting: cached prompt tokens are
// split out of `prompt_tokens`, and the chat wire has no cache-write class.
// Cost is never in the body; `x-litellm-response-cost` is the only signal, and
// the gateway omits it on streaming responses because headers are sent before
// usage is known.

var openAIUsageMarker = []byte(`"usage":{`)

type openAIUsage struct {
	PromptTokens        int64 `json:"prompt_tokens"`
	CompletionTokens    int64 `json:"completion_tokens"`
	PromptTokensDetails *struct {
		CachedTokens int64 `json:"cached_tokens"`
	} `json:"prompt_tokens_details"`
}

type openAIUsageEnvelope struct {
	Usage *openAIUsage `json:"usage"`
}

func (o *observer) consumeOpenAIChatEvent(data []byte) {
	if !bytes.HasPrefix(data, []byte("{")) || !bytes.Contains(data, openAIUsageMarker) {
		return
	}
	var envelope openAIUsageEnvelope
	if err := json.Unmarshal(data, &envelope); err != nil {
		return
	}
	o.recordOpenAIUsage(envelope.Usage)
}

func (o *observer) consumeOpenAIChatBody(body []byte) {
	var envelope openAIUsageEnvelope
	if err := json.Unmarshal(body, &envelope); err != nil {
		return
	}
	o.recordOpenAIUsage(envelope.Usage)
}

func (o *observer) recordOpenAIUsage(usage *openAIUsage) {
	if usage == nil {
		return
	}
	cached := int64(0)
	if usage.PromptTokensDetails != nil {
		cached = clampNegative(usage.PromptTokensDetails.CachedTokens)
	}
	prompt := clampNegative(usage.PromptTokens)
	if cached > prompt {
		cached = prompt
	}
	totals := tokenTotals{
		input:      prompt - cached,
		output:     clampNegative(usage.CompletionTokens),
		cacheRead:  cached,
		cacheWrite: 0,
	}
	if cost, source, ok := o.headerCost(); ok {
		o.record(totals, cost, source)
		return
	}
	o.record(totals, 0, CostSourceUnknown)
}
