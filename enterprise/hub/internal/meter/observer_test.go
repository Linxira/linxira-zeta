package meter

import "testing"

// Wire fixtures are credential-free captures of the shapes the pinned gateway
// encodes (packages/ai/src/providers/pi-native-server.ts and
// packages/ai/src/providers/openai-chat-server.ts).

const piNativeStream = ": keepalive\n\n" +
	`data: {"type":"start","partial":{"role":"assistant","content":[]}}` + "\n\n" +
	`data: {"type":"text_delta","contentIndex":0,"delta":"hi","partial":{"role":"assistant","content":[{"type":"text","text":"hi"}]}}` + "\n\n" +
	`data: {"type":"done","reason":"stop","message":{"role":"assistant","content":[],"usage":{"input":12,"output":34,"cacheRead":5,"cacheWrite":2,"cost":{"input":0.1,"output":0.2,"cacheRead":0.01,"cacheWrite":0.02,"total":0.33}}}}` + "\n\n" +
	"data: [DONE]\n\n"

const piNativeStreamNoUsage = `data: {"type":"done","reason":"stop","message":{"role":"assistant","content":[]}}` + "\n\n" + "data: [DONE]\n\n"

const piNativeStreamError = `data: {"type":"error","reason":"aborted","error":{"role":"assistant","content":[],"usage":{"input":7,"output":1,"cacheRead":0,"cacheWrite":0,"cost":{"total":0.01}}}}` + "\n\n" + "data: [DONE]\n\n"

const openAIChatBody = `{"id":"chatcmpl-1","choices":[{"index":0,"message":{"role":"assistant","content":"hi"}}],"usage":{"prompt_tokens":20,"completion_tokens":10,"total_tokens":30,"prompt_tokens_details":{"cached_tokens":4}}}`

const openAIChatStream = `data: {"id":"c1","object":"chat.completion.chunk","choices":[{"index":0,"delta":{"content":"hi"},"finish_reason":null}],"usage":null}` + "\n\n" +
	`data: {"id":"c1","object":"chat.completion.chunk","choices":[],"usage":{"prompt_tokens":20,"completion_tokens":10,"total_tokens":30,"prompt_tokens_details":{"cached_tokens":4}}}` + "\n\n" +
	"data: [DONE]\n\n"

const openAIChatStreamNoUsage = `data: {"id":"c1","object":"chat.completion.chunk","choices":[{"index":0,"delta":{"content":"hi"},"finish_reason":"stop"}]}` + "\n\n" +
	"data: [DONE]\n\n"

func feed(t *testing.T, opts Options, payload string, chunk int) Usage {
	t.Helper()
	observer, err := New(opts)
	if err != nil {
		t.Fatalf("New: %v", err)
	}
	for start := 0; start < len(payload); start += chunk {
		end := min(start+chunk, len(payload))
		if _, err := observer.Write([]byte(payload[start:end])); err != nil {
			t.Fatalf("Write: %v", err)
		}
	}
	return observer.Result()
}

func assertUsage(t *testing.T, got Usage, in, out, cacheRead, cacheWrite int64, status UsageStatus) {
	t.Helper()
	if got.InputTokens != in || got.OutputTokens != out ||
		got.CacheReadTokens != cacheRead || got.CacheWriteTokens != cacheWrite {
		t.Fatalf("tokens = in:%d out:%d read:%d write:%d, want in:%d out:%d read:%d write:%d",
			got.InputTokens, got.OutputTokens, got.CacheReadTokens, got.CacheWriteTokens,
			in, out, cacheRead, cacheWrite)
	}
	if got.UsageStatus != status {
		t.Fatalf("usage status = %q, want %q", got.UsageStatus, status)
	}
}

func TestPiNativeStreamReportsTerminalUsage(t *testing.T) {
	for _, chunk := range []int{1, 13, 512} {
		usage := feed(t, Options{Protocol: ProtocolPiNative, Streaming: true, ScanLimit: 1 << 20}, piNativeStream, chunk)
		assertUsage(t, usage, 12, 34, 5, 2, UsageReported)
		if usage.CostSource != CostSourceGateway {
			t.Fatalf("chunk %d: cost source = %q, want gateway", chunk, usage.CostSource)
		}
		if usage.CostMicroUSD() != 330_000 {
			t.Fatalf("chunk %d: cost micro usd = %d, want 330000", chunk, usage.CostMicroUSD())
		}
	}
}

func TestPiNativeStreamWithoutUsageIsNotReported(t *testing.T) {
	usage := feed(t, Options{Protocol: ProtocolPiNative, Streaming: true}, piNativeStreamNoUsage, 17)
	assertUsage(t, usage, 0, 0, 0, 0, UsageNotReported)
	if usage.CostSource != CostSourceUnknown {
		t.Fatalf("cost source = %q, want unknown", usage.CostSource)
	}
}

func TestPiNativeErrorEventKeepsReportedUsage(t *testing.T) {
	usage := feed(t, Options{Protocol: ProtocolPiNative, Streaming: true}, piNativeStreamError, 11)
	assertUsage(t, usage, 7, 1, 0, 0, UsageReported)
}

func TestPiNativeNonStreamBody(t *testing.T) {
	body := `{"message":{"role":"assistant","content":[],"usage":{"input":3,"output":4,"cacheRead":0,"cacheWrite":0,"cost":{"total":0.5}}}}`
	usage := feed(t, Options{Protocol: ProtocolPiNative}, body, 9)
	assertUsage(t, usage, 3, 4, 0, 0, UsageReported)
	if usage.CostMicroUSD() != 500_000 {
		t.Fatalf("cost = %d micro usd", usage.CostMicroUSD())
	}
}

func TestOpenAIChatBodyNormalizesCachedTokens(t *testing.T) {
	usage := feed(t, Options{Protocol: ProtocolOpenAIChat}, openAIChatBody, 7)
	// prompt 20 with 4 cached -> input 16 + cacheRead 4.
	assertUsage(t, usage, 16, 10, 4, 0, UsageReported)
	if usage.CostSource != CostSourceUnknown {
		t.Fatalf("cost source = %q, want unknown without a header", usage.CostSource)
	}
}

func TestOpenAIChatStreamUsageOnlyWhenIncluded(t *testing.T) {
	usage := feed(t, Options{Protocol: ProtocolOpenAIChat, Streaming: true}, openAIChatStream, 5)
	assertUsage(t, usage, 16, 10, 4, 0, UsageReported)

	without := feed(t, Options{Protocol: ProtocolOpenAIChat, Streaming: true}, openAIChatStreamNoUsage, 5)
	assertUsage(t, without, 0, 0, 0, 0, UsageNotReported)
}

func TestHeaderCostIsUsedWhenTheBodyHasNone(t *testing.T) {
	cost := 0.0123
	usage := feed(t, Options{Protocol: ProtocolOpenAIChat, HeaderCostUSD: &cost}, openAIChatBody, 31)
	if usage.CostSource != CostSourceResponseHeader {
		t.Fatalf("cost source = %q, want response_header", usage.CostSource)
	}
	if usage.CostMicroUSD() != 12_300 {
		t.Fatalf("cost micro usd = %d, want 12300", usage.CostMicroUSD())
	}

	// A pi-native body cost wins over the header.
	body := `{"message":{"usage":{"input":1,"output":1,"cost":{"total":0.25}}}}`
	pi := feed(t, Options{Protocol: ProtocolPiNative, HeaderCostUSD: &cost}, body, 64)
	if pi.CostSource != CostSourceGateway || pi.CostMicroUSD() != 250_000 {
		t.Fatalf("pi-native cost = %q %d", pi.CostSource, pi.CostMicroUSD())
	}
}

func TestScanLimitLeavesUsageUnreported(t *testing.T) {
	usage := feed(t, Options{Protocol: ProtocolPiNative, Streaming: true, ScanLimit: 32}, piNativeStream, 16)
	assertUsage(t, usage, 0, 0, 0, 0, UsageNotReported)
}

func TestUnknownProtocolIsRejected(t *testing.T) {
	if _, err := New(Options{Protocol: "anthropic-messages"}); err == nil {
		t.Fatal("New accepted an unproxied protocol")
	}
}

func TestNegativeTokenAndCostValuesAreClamped(t *testing.T) {
	body := `{"message":{"usage":{"input":-5,"output":3,"cacheRead":-1,"cacheWrite":0,"cost":{"total":-2}}}}`
	usage := feed(t, Options{Protocol: ProtocolPiNative}, body, 12)
	assertUsage(t, usage, 0, 3, 0, 0, UsageReported)
	if usage.CostMicroUSD() != 0 {
		t.Fatalf("negative cost leaked: %d", usage.CostMicroUSD())
	}
}
