package proxy

import (
	"net/http"
	"strings"
)

// The hub is a proxy, not a header pipe. It forwards exactly the headers the
// pinned TypeScript gateway reads, so caller attribution and prompt-cache
// identity survive without handing the gateway (or an upstream provider) any
// header the client did not have to send.
//
// Sources: packages/ai/src/auth-gateway/http.ts
// (`PASSTHROUGH_HEADER_NAMES`, `CACHE_KEY_HEADERS`, `resolveClientIdentity`)
// and `captureRequestHeaders` (`x-stainless-` prefix).
var forwardableHeaders = map[string]bool{
	"content-type": true,
	"accept":       true,

	// Attribution: the gateway records usage under these; they never reach a
	// provider.
	"x-zeta-install-id": true,
	"x-zeta-app":        true,
	"x-zeta-hostname":   true,

	// Provider-shaping headers the gateway passes upstream for SDK clients.
	"anthropic-beta":            true,
	"anthropic-version":         true,
	"anthropic-user-profile-id": true,
	"openai-organization":       true,
	"openai-project":            true,
	"openai-beta":               true,
	"chatgpt-account-id":        true,
	"originator":                true,
	"session-id":                true,
	"thread-id":                 true,
	"session_id":                true,
	"conversation_id":           true,
	"x-prompt-cache-key":        true,
	"x-session-id":              true,
	"x-conversation-id":         true,
	"x-claude-code-session-id":  true,
	"x-session-affinity":        true,
}

// neverForwarded guards the allowlist: a name that lands in a client
// credential, a tenant id, or the connection framing must stay out even if a
// future edit adds it above.
var neverForwarded = map[string]bool{
	"authorization":       true,
	"x-api-key":           true,
	"x-goog-api-key":      true,
	"cookie":              true,
	"proxy-authorization": true,
	"content-length":      true,
	"host":                true,
}

// hopByHopResponseHeaders must not be relayed; the connection to the client
// has its own framing.
var hopByHopResponseHeaders = map[string]bool{
	"connection":          true,
	"keep-alive":          true,
	"proxy-authenticate":  true,
	"proxy-authorization": true,
	"te":                  true,
	"trailer":             true,
	"transfer-encoding":   true,
	"upgrade":             true,
}

// neverRelayedResponseHeaders would leak provider routing or set state the hub
// does not own.
var neverRelayedResponseHeaders = map[string]bool{
	"set-cookie":               true,
	"x-litellm-model-api-base": true, // provider base URL; plan §8.3
}

// inboundHeaders builds the header set for one gateway call.
//
// `Accept-Encoding: identity` is deliberate: the hub must observe the response
// bytes to meter usage, and a compressed SSE stream would leave every request
// `not_reported`. Response bytes are relayed unchanged, so the client never
// sees a re-compressed body either.
func inboundHeaders(src http.Header) http.Header {
	out := http.Header{}
	for name, values := range src {
		lower := strings.ToLower(name)
		if neverForwarded[lower] {
			continue
		}
		if !forwardableHeaders[lower] && !strings.HasPrefix(lower, "x-stainless-") {
			continue
		}
		copied := make([]string, len(values))
		copy(copied, values)
		out[lower] = copied
	}
	out.Set("Accept-Encoding", "identity")
	return out
}

// relayableHeaders copies the upstream response headers the client may see.
func relayableHeaders(dst, src http.Header) {
	for name, values := range src {
		lower := strings.ToLower(name)
		if hopByHopResponseHeaders[lower] || neverRelayedResponseHeaders[lower] {
			continue
		}
		for _, value := range values {
			dst.Add(name, value)
		}
	}
}

// catalogResponseHeaders copies headers for a response the hub re-encoded:
// the body is now plain JSON of a different length, so framing and content
// coding from upstream no longer apply.
func catalogResponseHeaders(dst, src http.Header) {
	for name, values := range src {
		lower := strings.ToLower(name)
		if hopByHopResponseHeaders[lower] || neverRelayedResponseHeaders[lower] {
			continue
		}
		if lower == "content-length" || lower == "content-encoding" || lower == "etag" {
			continue
		}
		for _, value := range values {
			dst.Add(name, value)
		}
	}
}

// clientAttribution reads the caller identity the gateway would have recorded.
//
// Values are reduced to printable ASCII and capped at 200 bytes. That keeps a
// hostile header out of the database (PostgreSQL rejects invalid UTF-8 in a
// text column, which would fail settlement) and keeps the metadata readable.
func clientAttribution(src http.Header, storeInstallID, storeHostname bool) (installID, app, hostname string) {
	app = sanitizeHeaderValue(src.Get("x-zeta-app"))
	if storeInstallID {
		installID = sanitizeHeaderValue(src.Get("x-zeta-install-id"))
	}
	if storeHostname {
		hostname = sanitizeHeaderValue(src.Get("x-zeta-hostname"))
	}
	return installID, app, hostname
}

// maxAttributionLength bounds one attribution value.
const maxAttributionLength = 200

func sanitizeHeaderValue(raw string) string {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return ""
	}
	out := make([]byte, 0, min(len(raw), maxAttributionLength))
	for i := range len(raw) {
		c := raw[i]
		if c < 0x20 || c > 0x7e {
			continue
		}
		out = append(out, c)
		if len(out) == maxAttributionLength {
			break
		}
	}
	return strings.TrimSpace(string(out))
}

// headerCost parses `x-litellm-response-cost`, the only cost signal the
// OpenAI chat wire carries.
func headerCost(src http.Header) *float64 {
	raw := strings.TrimSpace(src.Get("x-litellm-response-cost"))
	if raw == "" {
		return nil
	}
	value, err := parseNonNegativeFloat(raw)
	if err != nil {
		return nil
	}
	return &value
}
