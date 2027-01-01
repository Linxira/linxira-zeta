package meter

import (
	"fmt"
	"io"
	"math"
)

// Observer consumes a response body as it is relayed to the client and reports
// the usage it observed. It must never change or delay the bytes it is given:
// the response is proxied unchanged, and metering is a side channel.
type Observer interface {
	io.Writer
	// Result returns the observed usage. Requests and Billable are decided by
	// the caller, which knows whether the request was served.
	Result() Usage
}

// Options configures an Observer for one response.
type Options struct {
	// Protocol is ProtocolPiNative or ProtocolOpenAIChat.
	Protocol string
	// Streaming selects SSE framing instead of a single JSON body.
	Streaming bool
	// ScanLimit caps how many bytes may be buffered for parsing. Consumption
	// beyond the cap is not metered; the result is then not_reported.
	ScanLimit int64
	// HeaderCostUSD is the cost the gateway reported in
	// `x-litellm-response-cost`, when present. It is the only cost signal for
	// OpenAI chat responses, whose wire format carries no cost.
	HeaderCostUSD *float64
}

// New builds the observer for one protocol.
func New(opts Options) (Observer, error) {
	if opts.ScanLimit <= 0 {
		opts.ScanLimit = 8 << 20
	}
	o := &observer{opts: opts}
	switch opts.Protocol {
	case ProtocolPiNative, ProtocolOpenAIChat:
	default:
		return nil, fmt.Errorf("meter: unknown protocol %q", opts.Protocol)
	}
	if opts.Streaming {
		o.scanner = newSSEScanner(int(min64(opts.ScanLimit, math.MaxInt32)), func(data []byte) {
			o.consumeEvent(data)
		})
	}
	return o, nil
}

type observer struct {
	opts    Options
	scanner *sseScanner
	body    []byte
	bodyCut bool

	sawUsage bool
	tokens   tokenTotals
	costUSD  float64
	costSrc  CostSource
}

// Write implements io.Writer.
func (o *observer) Write(p []byte) (int, error) {
	if o.scanner != nil {
		return o.scanner.Write(p)
	}
	if !o.bodyCut {
		if int64(len(o.body))+int64(len(p)) > o.opts.ScanLimit {
			o.bodyCut = true
			o.body = nil
		} else {
			o.body = append(o.body, p...)
		}
	}
	return len(p), nil
}

// Result implements Observer.
func (o *observer) Result() Usage {
	if o.scanner != nil {
		o.scanner.flush()
	} else if !o.bodyCut {
		o.consumeBody()
	}

	usage := Usage{CostSource: CostSourceUnknown, UsageStatus: UsageNotReported}
	if !o.sawUsage {
		return usage
	}
	usage.UsageStatus = UsageReported
	usage.InputTokens = o.tokens.input
	usage.OutputTokens = o.tokens.output
	usage.CacheReadTokens = o.tokens.cacheRead
	usage.CacheWriteTokens = o.tokens.cacheWrite
	usage.CostUsd = o.costUSD
	usage.CostSource = o.costSrc
	if o.costSrc == "" {
		usage.CostSource = CostSourceUnknown
	}
	return usage
}

type tokenTotals struct {
	input      int64
	output     int64
	cacheRead  int64
	cacheWrite int64
}

// record stores one observed usage sample. The terminal sample wins: a stream
// reports its totals last, and a non-stream body has exactly one.
func (o *observer) record(t tokenTotals, costUSD float64, source CostSource) {
	o.sawUsage = true
	o.tokens = t
	o.costUSD = costUSD
	o.costSrc = source
}

func (o *observer) consumeEvent(data []byte) {
	switch o.opts.Protocol {
	case ProtocolPiNative:
		o.consumePiNativeEvent(data)
	case ProtocolOpenAIChat:
		o.consumeOpenAIChatEvent(data)
	}
}

func (o *observer) consumeBody() {
	switch o.opts.Protocol {
	case ProtocolPiNative:
		o.consumePiNativeBody(o.body)
	case ProtocolOpenAIChat:
		o.consumeOpenAIChatBody(o.body)
	}
}

// headerCost returns the gateway-reported cost when the meter has no better
// signal.
func (o *observer) headerCost() (float64, CostSource, bool) {
	if o.opts.HeaderCostUSD == nil {
		return 0, CostSourceUnknown, false
	}
	if *o.opts.HeaderCostUSD < 0 {
		return 0, CostSourceUnknown, false
	}
	return *o.opts.HeaderCostUSD, CostSourceResponseHeader, true
}

func microUSD(costUSD float64) int64 {
	if costUSD <= 0 {
		return 0
	}
	return int64(math.Round(costUSD * 1e6))
}

func min64(a, b int64) int64 {
	if a < b {
		return a
	}
	return b
}

func clampNegative(v int64) int64 {
	if v < 0 {
		return 0
	}
	return v
}
