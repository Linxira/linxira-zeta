package proxy

import (
	"bytes"
	"encoding/json"
	"errors"

	"github.com/Linxira-OS/linxira-zeta/enterprise/hub/internal/meter"
)

// Body parsing is deliberately minimal and matches what the pinned gateway
// itself reads. Everything else in the body is forwarded untouched and
// validated (or rejected) upstream; duplicating the full pi-ai or OpenAI
// schema here would drift from the contract it is supposed to preserve.

var (
	errBodyNotObject   = errors.New("request body must be a JSON object")
	errMissingModelID  = errors.New("missing `modelId` (or `model.id`) field")
	errMissingModelKey = errors.New("missing `model` field")
)

// envelope is the subset of both request bodies the hub itself needs. The
// exact bytes the client sent are what the gateway receives, so prompt-cache
// identity and provider shaping survive the hop unchanged.
type envelope struct {
	model  string
	stream bool
}

func parseEnvelope(protocol string, body []byte) (envelope, error) {
	if !looksLikeObject(body) {
		return envelope{}, errBodyNotObject
	}
	if protocol == meter.ProtocolPiNative {
		return piNativeEnvelope(body)
	}
	return openAIEnvelope(body)
}

func looksLikeObject(body []byte) bool {
	trimmed := bytes.TrimLeft(body, " \t\r\n")
	return len(trimmed) > 0 && trimmed[0] == '{'
}

// piNativeEnvelope accepts `{modelId}`, `{model: "..."}`, and
// `{model: {id: "..."}}`. `stream` defaults to true, as the pinned parser does.
func piNativeEnvelope(body []byte) (envelope, error) {
	var raw struct {
		ModelID string          `json:"modelId"`
		Model   json.RawMessage `json:"model"`
		Stream  *bool           `json:"stream"`
	}
	if err := json.Unmarshal(body, &raw); err != nil {
		return envelope{}, errBodyNotObject
	}
	model := raw.ModelID
	if model == "" && len(raw.Model) > 0 {
		var asString string
		if err := json.Unmarshal(raw.Model, &asString); err == nil {
			model = asString
		} else {
			var asObject struct {
				ID string `json:"id"`
			}
			if err := json.Unmarshal(raw.Model, &asObject); err == nil {
				model = asObject.ID
			}
		}
	}
	if model == "" {
		return envelope{}, errMissingModelID
	}
	stream := true
	if raw.Stream != nil {
		stream = *raw.Stream
	}
	return envelope{model: model, stream: stream}, nil
}

// openAIEnvelope reads the top-level chat-completions model. `stream` defaults
// to false on that wire.
func openAIEnvelope(body []byte) (envelope, error) {
	var raw struct {
		Model  string `json:"model"`
		Stream *bool  `json:"stream"`
	}
	if err := json.Unmarshal(body, &raw); err != nil {
		return envelope{}, errBodyNotObject
	}
	if raw.Model == "" {
		return envelope{}, errMissingModelKey
	}
	stream := false
	if raw.Stream != nil {
		stream = *raw.Stream
	}
	return envelope{model: raw.Model, stream: stream}, nil
}
