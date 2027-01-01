package proxy

import (
	"encoding/json"
	"net/http"

	"github.com/Linxira-OS/linxira-zeta/enterprise/hub/internal/meter"
)

// writeHubError is the hub's own JSON error envelope, used for paths the hub
// does not route.
func writeHubError(w http.ResponseWriter, status int, kind, message string) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(map[string]any{
		"error": map[string]string{"type": kind, "message": message},
	})
}

// writeProtocolError mirrors the pinned gateway error encoders so existing
// clients parse hub errors with the parser they already use:
//
//   - pi-native: `{error:{type,message}}` with `Cache-Control: no-store`
//     (packages/ai/src/auth-gateway/http.ts noStoreErrorResponse)
//   - OpenAI chat: `{error:{message,type}}`
//     (packages/ai/src/auth-gateway/http.ts openAIErrorResponse)
func writeProtocolError(w http.ResponseWriter, protocol string, status int, kind, message string) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	if protocol == meter.ProtocolPiNative {
		w.Header().Set("Cache-Control", "no-store")
	}
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(map[string]any{
		"error": map[string]string{"type": kind, "message": message},
	})
}

// writePlainError mirrors the gateway's transport-level errors, whose body is
// `{"error": "<message>"}` rather than an object.
func writePlainError(w http.ResponseWriter, status int, message string) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(map[string]string{"error": message})
}

// Error types. `unknown_model` and `quota_exceeded` are the two decisions the
// hub makes itself; the rest are transport or credential failures.
const (
	errInvalidRequest  = "invalid_request_error"
	errInvalidAPIKey   = "invalid_api_key"
	errUnknownModel    = "unknown_model"
	errQuotaExceeded   = "quota_exceeded"
	errUpstreamUnavail = "upstream_unavailable"
	errUpstreamAuth    = "upstream_auth_error"
)
