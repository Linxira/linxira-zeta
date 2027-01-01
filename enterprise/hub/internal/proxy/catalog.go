package proxy

import (
	"encoding/json"
	"fmt"
	"strconv"

	"github.com/Linxira-OS/linxira-zeta/enterprise/hub/internal/meter"
)

// filterCatalog restricts a gateway catalog response to the models the caller's
// org cap and team grant both authorize.
//
// Rows are copied through byte for byte: only the array element list changes,
// so catalog metadata the hub does not understand (limits, thinking ladders,
// pricing) reaches the client exactly as the gateway published it. A row the
// hub cannot attribute to a provider is dropped rather than shown, because the
// hub never guesses a provider.
func filterCatalog(protocol string, body []byte, allowed func(model, kind string) bool) ([]byte, error) {
	var top map[string]json.RawMessage
	if err := json.Unmarshal(body, &top); err != nil {
		return nil, fmt.Errorf("catalog is not a JSON object: %w", err)
	}
	arrayKey := "data"
	if protocol == meter.ProtocolPiNative {
		arrayKey = "models"
	}
	rawRows, ok := top[arrayKey]
	if !ok {
		return nil, fmt.Errorf("catalog has no %q array", arrayKey)
	}
	var rows []json.RawMessage
	if err := json.Unmarshal(rawRows, &rows); err != nil {
		return nil, fmt.Errorf("catalog %q is not an array: %w", arrayKey, err)
	}

	kept := make([]json.RawMessage, 0, len(rows))
	for _, row := range rows {
		model, kind := catalogRow(protocol, row)
		if model == "" {
			continue
		}
		if allowed(model, kind) {
			kept = append(kept, row)
		}
	}
	encoded, err := json.Marshal(kept)
	if err != nil {
		return nil, err
	}
	top[arrayKey] = encoded
	return json.Marshal(top)
}

// catalogRow reads the provider-qualified id and route kind of one row.
// `kind` is absent for chat rows in both catalog shapes.
func catalogRow(protocol string, row json.RawMessage) (model, kind string) {
	switch protocol {
	case meter.ProtocolPiNative:
		var spec struct {
			ID       string `json:"id"`
			Provider string `json:"provider"`
			Kind     string `json:"kind"`
		}
		if err := json.Unmarshal(row, &spec); err != nil || spec.ID == "" || spec.Provider == "" {
			return "", ""
		}
		return spec.Provider + "/" + spec.ID, defaultKind(spec.Kind)
	default:
		var entry struct {
			ID   string `json:"id"`
			Kind string `json:"kind"`
		}
		if err := json.Unmarshal(row, &entry); err != nil || entry.ID == "" {
			return "", ""
		}
		return entry.ID, defaultKind(entry.Kind)
	}
}

func defaultKind(kind string) string {
	if kind == "" {
		return "chat"
	}
	return kind
}

// parseNonNegativeFloat parses a decimal number from a header value.
func parseNonNegativeFloat(raw string) (float64, error) {
	value, err := strconv.ParseFloat(raw, 64)
	if err != nil {
		return 0, err
	}
	if value < 0 {
		return 0, fmt.Errorf("negative value")
	}
	return value, nil
}
