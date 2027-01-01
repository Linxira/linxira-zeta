package meter

import (
	"bytes"
	"encoding/json"
)

// pi-native wire (packages/ai/src/providers/pi-native-server.ts):
//
//	200 SSE: `data: <AssistantMessageEvent>` per event, `data: [DONE]` last
//	200 JSON (stream=false): {"message": AssistantMessage}
//
// The terminal `done` event carries `message.usage`; a terminal `error` event
// may carry `error.usage` when the provider billed a partial turn. Every other
// event carries a rolling `partial` message and is irrelevant to metering.
//
// Token fields are the pi-ai names (`input`, `output`, `cacheRead`,
// `cacheWrite`). `cost.total` is USD and only present when the gateway priced
// the turn.

var piTerminalMarkers = [][]byte{
	[]byte(`"type":"done"`),
	[]byte(`"type":"error"`),
}

type piNativeUsage struct {
	Input      int64 `json:"input"`
	Output     int64 `json:"output"`
	CacheRead  int64 `json:"cacheRead"`
	CacheWrite int64 `json:"cacheWrite"`
	Cost       *struct {
		Total float64 `json:"total"`
	} `json:"cost"`
}

type piNativeMessage struct {
	Usage *piNativeUsage `json:"usage"`
}

type piNativeEvent struct {
	Message *piNativeMessage `json:"message"`
	Error   *piNativeMessage `json:"error"`
}

type piNativeBody struct {
	Message *piNativeMessage `json:"message"`
}

func (o *observer) consumePiNativeEvent(data []byte) {
	if !bytes.HasPrefix(data, []byte("{")) {
		return // `data: [DONE]`
	}
	terminal := false
	for _, marker := range piTerminalMarkers {
		if bytes.Contains(data, marker) {
			terminal = true
			break
		}
	}
	if !terminal {
		return
	}
	var event piNativeEvent
	if err := json.Unmarshal(data, &event); err != nil {
		return
	}
	if event.Message != nil {
		o.recordPiNativeUsage(event.Message.Usage)
		return
	}
	if event.Error != nil {
		o.recordPiNativeUsage(event.Error.Usage)
	}
}

func (o *observer) consumePiNativeBody(body []byte) {
	var doc piNativeBody
	if err := json.Unmarshal(body, &doc); err != nil || doc.Message == nil {
		return
	}
	o.recordPiNativeUsage(doc.Message.Usage)
}

func (o *observer) recordPiNativeUsage(usage *piNativeUsage) {
	if usage == nil {
		return
	}
	totals := tokenTotals{
		input:      clampNegative(usage.Input),
		output:     clampNegative(usage.Output),
		cacheRead:  clampNegative(usage.CacheRead),
		cacheWrite: clampNegative(usage.CacheWrite),
	}
	if usage.Cost != nil && usage.Cost.Total >= 0 {
		o.record(totals, usage.Cost.Total, CostSourceGateway)
		return
	}
	if cost, source, ok := o.headerCost(); ok {
		o.record(totals, cost, source)
		return
	}
	o.record(totals, 0, CostSourceUnknown)
}
