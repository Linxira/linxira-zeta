package proxy_test

import (
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"strconv"
	"strings"
	"testing"

	"github.com/Linxira-OS/linxira-zeta/enterprise/hub/internal/policy"
	"github.com/Linxira-OS/linxira-zeta/enterprise/hub/internal/store"
)

func mustStatus(t *testing.T, resp *http.Response, want int) {
	t.Helper()
	if resp.StatusCode != want {
		t.Fatalf("status = %d, want %d", resp.StatusCode, want)
	}
}

func mustErrorType(t *testing.T, body, want string) {
	t.Helper()
	var envelope struct {
		Error struct {
			Type    string `json:"type"`
			Message string `json:"message"`
		} `json:"error"`
	}
	if err := json.Unmarshal([]byte(body), &envelope); err != nil {
		t.Fatalf("error body %q: %v", body, err)
	}
	if envelope.Error.Type != want {
		t.Fatalf("error type = %q, want %q (body %s)", envelope.Error.Type, want, body)
	}
	if envelope.Error.Message == "" {
		t.Fatalf("error body %s has no message", body)
	}
}

func TestCredentialsAreAcceptedFromEverySupportedHeader(t *testing.T) {
	for _, header := range []string{"Authorization", "X-Api-Key", "X-Goog-Api-Key"} {
		h := newHarness(t, nil, piNativeUpstream)
		value := validToken
		if header == "Authorization" {
			value = "Bearer " + validToken
		}
		resp, _ := h.do(t, http.MethodPost, "/v1/pi/stream", piNativeBody, map[string]string{header: value})
		if resp.StatusCode != http.StatusOK {
			t.Fatalf("%s: status = %d, want 200", header, resp.StatusCode)
		}
	}
}

func TestMissingKeyIsRejectedBeforeAnyWork(t *testing.T) {
	h := newHarness(t, nil, piNativeUpstream)
	resp, body := h.do(t, http.MethodPost, "/v1/pi/stream", piNativeBody, nil)
	mustStatus(t, resp, http.StatusUnauthorized)
	mustErrorType(t, body, "invalid_api_key")
	if resp.Header.Get("Cache-Control") != "no-store" {
		t.Fatalf("pi-native error is cacheable: %q", resp.Header.Get("Cache-Control"))
	}
	if len(h.Repo.openedEntries()) != 0 || h.Gateway.count() != 0 {
		t.Fatal("an unauthenticated request reached the ledger or the gateway")
	}
}

func TestQueryStringKeyIsRejected(t *testing.T) {
	h := newHarness(t, nil, piNativeUpstream)
	resp, body := h.get(t, "/v1/models?key="+validToken, nil)
	mustStatus(t, resp, http.StatusBadRequest)
	mustErrorType(t, body, "invalid_request_error")
}

func TestConflictingKeyHeadersAreRejected(t *testing.T) {
	h := newHarness(t, nil, piNativeUpstream)
	resp, body := h.do(t, http.MethodPost, "/v1/pi/stream", piNativeBody, map[string]string{
		"Authorization": "Bearer " + validToken,
		"X-Api-Key":     "zhk_other",
	})
	mustStatus(t, resp, http.StatusBadRequest)
	mustErrorType(t, body, "invalid_request_error")
}

func TestUnknownKeyIsUnauthorized(t *testing.T) {
	h := newHarness(t, nil, piNativeUpstream)
	resp, body := h.do(t, http.MethodPost, "/v1/pi/stream", piNativeBody, map[string]string{
		"Authorization": "Bearer " + strings.Repeat("a", 90),
	})
	mustStatus(t, resp, http.StatusUnauthorized)
	mustErrorType(t, body, "invalid_api_key")
}

func TestBareModelIsRejected(t *testing.T) {
	h := newHarness(t, nil, piNativeUpstream)
	body := `{"modelId":"claude-sonnet-4-5","context":{"messages":[]}}`
	resp, raw := h.post(t, "/v1/pi/stream", body, nil)
	mustStatus(t, resp, http.StatusBadRequest)
	mustErrorType(t, raw, "invalid_request_error")
	if !strings.Contains(raw, "provider-qualified") {
		t.Fatalf("message does not explain the requirement: %s", raw)
	}
	if h.Gateway.count() != 0 {
		t.Fatal("a bare model id reached the gateway")
	}
}

func TestMissingModelAndNonObjectBodyAreRejected(t *testing.T) {
	h := newHarness(t, nil, piNativeUpstream)
	cases := []struct {
		name string
		path string
		body string
		want string
	}{
		{"pi-native missing modelId", "/v1/pi/stream", `{"context":{"messages":[]}}`, "modelId"},
		{"pi-native non-object", "/v1/pi/stream", `[1,2,3]`, "JSON object"},
		{"chat missing model", "/v1/chat/completions", `{"messages":[]}`, "model"},
	}
	for _, tc := range cases {
		resp, raw := h.post(t, tc.path, tc.body, nil)
		if resp.StatusCode != http.StatusBadRequest {
			t.Fatalf("%s: status = %d, want 400", tc.name, resp.StatusCode)
		}
		if !strings.Contains(raw, tc.want) {
			t.Fatalf("%s: body %s does not mention %q", tc.name, raw, tc.want)
		}
	}
}

func TestModelObjectFormIsAccepted(t *testing.T) {
	h := newHarness(t, nil, piNativeUpstream)
	body := `{"model":{"id":"anthropic/claude-sonnet-4-5"},"context":{"messages":[]}}`
	resp, _ := h.post(t, "/v1/pi/stream", body, nil)
	mustStatus(t, resp, http.StatusOK)
	if got := h.Repo.openedEntries()[0].Model; got != "claude-sonnet-4-5" {
		t.Fatalf("recorded model = %q", got)
	}
}

func TestEntitlementDenialIsAnUnknownModelAndTouchesNothing(t *testing.T) {
	repo := defaultRepo()
	repo.teamGrants = nil // the org cap alone is not enough
	h := newHarness(t, repo, piNativeUpstream)

	resp, body := h.post(t, "/v1/pi/stream", piNativeBody, nil)
	mustStatus(t, resp, http.StatusNotFound)
	mustErrorType(t, body, "unknown_model")
	if !strings.Contains(body, "anthropic/claude-sonnet-4-5") {
		t.Fatalf("message does not name the model: %s", body)
	}
	if h.Gateway.count() != 0 || len(h.Repo.openedEntries()) != 0 || h.Repo.settledCount() != 0 {
		t.Fatal("a denied model produced upstream work or a ledger row")
	}
}

func TestQuotaDenialReturnsRetryAfterAndScope(t *testing.T) {
	repo := defaultRepo()
	repo.periods = []store.PeriodUsage{{
		Period:   policy.PeriodMonth,
		OrgLimit: policy.Limit{RequestLimit: new(int64(10))},
		OrgUsed:  policy.UsageTotal{Requests: 10},
	}}
	h := newHarness(t, repo, piNativeUpstream)

	resp, body := h.post(t, "/v1/pi/stream", piNativeBody, nil)
	mustStatus(t, resp, http.StatusTooManyRequests)
	mustErrorType(t, body, "quota_exceeded")
	if resp.Header.Get("x-zeta-quota-scope") != "org" {
		t.Fatalf("quota scope = %q", resp.Header.Get("x-zeta-quota-scope"))
	}
	retryAfter, err := strconv.Atoi(resp.Header.Get("Retry-After"))
	if err != nil || retryAfter < 1 {
		t.Fatalf("Retry-After = %q", resp.Header.Get("Retry-After"))
	}
	if resp.Header.Get("x-zeta-quota-reset") == "" {
		t.Fatal("no x-zeta-quota-reset header")
	}
	if h.Gateway.count() != 0 || len(h.Repo.openedEntries()) != 0 {
		t.Fatal("a quota-denied request reached the gateway or the ledger")
	}
}

func TestTeamQuotaDenialNamesTheTeamScope(t *testing.T) {
	repo := defaultRepo()
	repo.periods = []store.PeriodUsage{{
		Period:    policy.PeriodDay,
		TeamLimit: policy.Limit{TokenLimit: new(int64(100))},
		TeamUsed:  policy.UsageTotal{InputTokens: 100},
	}}
	h := newHarness(t, repo, piNativeUpstream)
	resp, body := h.post(t, "/v1/pi/stream", piNativeBody, nil)
	mustStatus(t, resp, http.StatusTooManyRequests)
	mustErrorType(t, body, "quota_exceeded")
	if resp.Header.Get("x-zeta-quota-scope") != "team" {
		t.Fatalf("quota scope = %q", resp.Header.Get("x-zeta-quota-scope"))
	}
}

func TestPiNativeStreamIsRelayedAndSettled(t *testing.T) {
	h := newHarness(t, nil, piNativeUpstream)
	resp, body := h.post(t, "/v1/pi/stream", piNativeBody, map[string]string{
		"Authorization":     "Bearer " + validToken,
		"x-zeta-install-id": "install-1",
		"x-zeta-app":        "zeta",
		"x-zeta-hostname":   "laptop-1",
	})
	mustStatus(t, resp, http.StatusOK)
	if body != piNativeSSE {
		t.Fatalf("stream was altered:\n got %q\nwant %q", body, piNativeSSE)
	}
	if got := resp.Header.Get("Content-Type"); !strings.HasPrefix(got, "text/event-stream") {
		t.Fatalf("content type = %q", got)
	}
	if resp.Header.Get("x-litellm-model-api-base") != "" {
		t.Fatal("the provider base URL leaked to the client")
	}
	if resp.Header.Get("x-litellm-response-duration-ms") != "42" {
		t.Fatal("benign gateway metadata was dropped")
	}

	upstream := h.Gateway.last(t)
	if upstream.Method != http.MethodPost || upstream.Path != "/v1/pi/stream" {
		t.Fatalf("upstream call = %s %s", upstream.Method, upstream.Path)
	}
	if got := upstream.Header.Get("Authorization"); got != "Bearer "+gatewayToken {
		t.Fatalf("upstream authorization = %q, want the gateway token", got)
	}
	if got := upstream.Header.Get("Accept-Encoding"); got != "identity" {
		t.Fatalf("upstream accept-encoding = %q, want identity for metering", got)
	}
	if upstream.Header.Get("x-zeta-install-id") != "install-1" {
		t.Fatal("client attribution was not forwarded")
	}
	if string(upstream.Body) != piNativeBody {
		t.Fatalf("request body was re-encoded:\n got %q\nwant %q", upstream.Body, piNativeBody)
	}

	if len(h.Repo.openedEntries()) != 1 {
		t.Fatalf("ledger inserts = %d", len(h.Repo.openedEntries()))
	}
	entry := h.Repo.openedEntries()[0]
	if entry.RequestID != fixedRequestID {
		t.Fatalf("ledger request id = %s, want the server trace id %s", entry.RequestID, fixedRequestID)
	}
	if entry.Provider != "anthropic" || entry.Model != "claude-sonnet-4-5" || entry.Kind != "chat" ||
		entry.Protocol != "pi-native" || !entry.Stream {
		t.Fatalf("ledger entry = %+v", entry)
	}
	if entry.PrincipalID == nil || *entry.PrincipalID != h.Repo.auth.Principal.ID {
		t.Fatalf("ledger principal = %v", entry.PrincipalID)
	}
	if entry.Client.InstallID != "install-1" || entry.Client.App != "zeta" || entry.Client.Hostname != "laptop-1" {
		t.Fatalf("client attribution = %+v", entry.Client)
	}

	rec := h.Repo.waitSettled(t, 1)[0]
	if rec.Status != store.LedgerSettled || !rec.Billable {
		t.Fatalf("settle = status %q billable %t", rec.Status, rec.Billable)
	}
	if rec.Usage.UsageStatus != "reported" {
		t.Fatalf("usage status = %q", rec.Usage.UsageStatus)
	}
	if rec.Usage.InputTokens != 12 || rec.Usage.OutputTokens != 34 ||
		rec.Usage.CacheReadTokens != 5 || rec.Usage.CacheWriteTokens != 2 {
		t.Fatalf("tokens = %+v", rec.Usage)
	}
	if rec.Usage.CostMicrousd != 330_000 || rec.Usage.CostSource != "gateway" {
		t.Fatalf("cost = %d %q", rec.Usage.CostMicrousd, rec.Usage.CostSource)
	}
	if rec.Usage.Requests != 1 || rec.StatusCode != 200 || rec.OwnerType != "principal" {
		t.Fatalf("settle record = %+v", rec)
	}
}

func chatUpstream(w http.ResponseWriter, _ *http.Request) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("x-litellm-response-cost", "0.0123")
	w.WriteHeader(http.StatusOK)
	_, _ = io.WriteString(w, `{"id":"chatcmpl-1","object":"chat.completion","choices":[{"index":0,"message":{"role":"assistant","content":"hi"}}],"usage":{"prompt_tokens":20,"completion_tokens":10,"total_tokens":30,"prompt_tokens_details":{"cached_tokens":4}}}`)
}

func TestChatCompletionUsageIsNormalizedAndCostComesFromTheHeader(t *testing.T) {
	h := newHarness(t, nil, chatUpstream)
	resp, body := h.post(t, "/v1/chat/completions", `{"model":"anthropic/claude-sonnet-4-5","messages":[]}`, nil)
	mustStatus(t, resp, http.StatusOK)
	if !strings.Contains(body, "chat.completion") {
		t.Fatalf("body = %s", body)
	}
	rec := h.Repo.waitSettled(t, 1)[0]
	if rec.Usage.InputTokens != 16 || rec.Usage.CacheReadTokens != 4 || rec.Usage.OutputTokens != 10 {
		t.Fatalf("tokens = %+v", rec.Usage)
	}
	if rec.Usage.CostSource != "response_header" || rec.Usage.CostMicrousd != 12_300 {
		t.Fatalf("cost = %d %q", rec.Usage.CostMicrousd, rec.Usage.CostSource)
	}
	if rec.Protocol != "openai-chat" || rec.Stream {
		t.Fatalf("settle = %+v", rec)
	}
}

func chatStreamUpstream(w http.ResponseWriter, _ *http.Request) {
	w.Header().Set("Content-Type", "text/event-stream; charset=utf-8")
	w.WriteHeader(http.StatusOK)
	_, _ = io.WriteString(w, `data: {"id":"c1","object":"chat.completion.chunk","choices":[{"index":0,"delta":{"content":"hi"},"finish_reason":"stop"}]}`+"\n\n")
	_, _ = io.WriteString(w, "data: [DONE]\n\n")
}

func TestChatStreamWithoutUsageIsHonestlyNotReported(t *testing.T) {
	h := newHarness(t, nil, chatStreamUpstream)
	resp, _ := h.post(t, "/v1/chat/completions", `{"model":"anthropic/claude-sonnet-4-5","stream":true,"messages":[]}`, nil)
	mustStatus(t, resp, http.StatusOK)
	rec := h.Repo.waitSettled(t, 1)[0]
	if rec.Usage.UsageStatus != "not_reported" {
		t.Fatalf("usage status = %q, want not_reported", rec.Usage.UsageStatus)
	}
	if rec.Usage.InputTokens != 0 || rec.Usage.OutputTokens != 0 ||
		rec.Usage.CostMicrousd != 0 || rec.Usage.CostSource != "unknown" {
		t.Fatalf("unreported usage carried numbers: %+v", rec.Usage)
	}
	if !rec.Billable || rec.Usage.Requests != 1 {
		t.Fatalf("a served request must still count: %+v", rec)
	}
	if !rec.Stream {
		t.Fatal("stream flag was not recorded")
	}
}

func TestGatewayTokenRejectionBecomesAServerSideError(t *testing.T) {
	h := newHarness(t, nil, func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusUnauthorized)
		_, _ = io.WriteString(w, `{"error":"unauthorized"}`)
	})
	resp, body := h.post(t, "/v1/pi/stream", piNativeBody, nil)
	mustStatus(t, resp, http.StatusBadGateway)
	mustErrorType(t, body, "upstream_auth_error")
	rec := h.Repo.waitSettled(t, 1)[0]
	if rec.Status != store.LedgerUpstreamError || rec.Billable {
		t.Fatalf("settle = %+v", rec)
	}
	if rec.Usage.UsageStatus != "not_applicable" {
		t.Fatalf("usage status = %q", rec.Usage.UsageStatus)
	}
	if rec.ErrorClass != "upstream_auth" {
		t.Fatalf("error class = %q", rec.ErrorClass)
	}
}

func TestGatewayTransportFailureIsUnavailable(t *testing.T) {
	h := newHarness(t, nil, piNativeUpstream)
	h.Gateway.server.Close()

	resp, body := h.post(t, "/v1/pi/stream", piNativeBody, nil)
	mustStatus(t, resp, http.StatusServiceUnavailable)
	mustErrorType(t, body, "upstream_unavailable")
	rec := h.Repo.waitSettled(t, 1)[0]
	if rec.Status != store.LedgerUpstreamError || rec.ErrorClass != "upstream_transport" || rec.Billable {
		t.Fatalf("settle = %+v", rec)
	}
	if rec.StatusCode != 0 {
		t.Fatalf("status code = %d, want 0 for a transport failure", rec.StatusCode)
	}
}

func TestUpstreamClientErrorIsRelayedAndRecorded(t *testing.T) {
	h := newHarness(t, nil, func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusBadRequest)
		_, _ = io.WriteString(w, `{"error":{"type":"invalid_request_error","message":"bad context"}}`)
	})
	resp, body := h.post(t, "/v1/pi/stream", piNativeBody, nil)
	mustStatus(t, resp, http.StatusBadRequest)
	if !strings.Contains(body, "bad context") {
		t.Fatalf("upstream error body was not relayed: %s", body)
	}
	rec := h.Repo.waitSettled(t, 1)[0]
	if rec.Status != store.LedgerUpstreamError || rec.ErrorClass != "upstream_status_400" {
		t.Fatalf("settle = %+v", rec)
	}
	if rec.Billable || rec.Usage.UsageStatus != "not_applicable" {
		t.Fatalf("a refused request was billed: %+v", rec)
	}
}

func TestSettlementFailureDoesNotCorruptTheResponse(t *testing.T) {
	repo := defaultRepo()
	repo.settleErr = errors.New("database went away")
	h := newHarness(t, repo, piNativeUpstream)

	resp, body := h.post(t, "/v1/pi/stream", piNativeBody, nil)
	mustStatus(t, resp, http.StatusOK)
	if body != piNativeSSE {
		t.Fatalf("response changed after a settle failure: %q", body)
	}
}

func TestLedgerFailureRefusesToServe(t *testing.T) {
	repo := defaultRepo()
	repo.openErr = errors.New("database went away")
	h := newHarness(t, repo, piNativeUpstream)

	resp, body := h.post(t, "/v1/pi/stream", piNativeBody, nil)
	mustStatus(t, resp, http.StatusServiceUnavailable)
	mustErrorType(t, body, "upstream_unavailable")
	if h.Gateway.count() != 0 {
		t.Fatal("the hub called the gateway without a ledger row")
	}
}

func TestOversizedBodyIsRejected(t *testing.T) {
	h := newHarness(t, nil, piNativeUpstream)
	huge := strings.Repeat("x", (1<<20)+16)
	resp, body := h.post(t, "/v1/pi/stream", huge, nil)
	mustStatus(t, resp, http.StatusRequestEntityTooLarge)
	mustErrorType(t, body, "invalid_request_error")
	if h.Gateway.count() != 0 {
		t.Fatal("an oversized body reached the gateway")
	}
}

func TestMethodAndRouteMismatch(t *testing.T) {
	h := newHarness(t, nil, piNativeUpstream)

	resp, body := h.get(t, "/v1/pi/stream", nil)
	mustStatus(t, resp, http.StatusMethodNotAllowed)
	mustErrorType(t, body, "invalid_request_error")
	if resp.Header.Get("Allow") != http.MethodPost {
		t.Fatalf("Allow = %q", resp.Header.Get("Allow"))
	}

	resp, body = h.post(t, "/v1/messages", `{}`, nil)
	mustStatus(t, resp, http.StatusNotFound)
	mustErrorType(t, body, "not_found")
}

func TestUnmeteredStorageFailureOnAuthIsUnavailable(t *testing.T) {
	repo := defaultRepo()
	repo.authErr = errors.New("database went away")
	h := newHarness(t, repo, piNativeUpstream)
	resp, body := h.post(t, "/v1/pi/stream", piNativeBody, nil)
	mustStatus(t, resp, http.StatusServiceUnavailable)
	mustErrorType(t, body, "upstream_unavailable")
}

// TestGatewayWideReadsStayForbidden keeps the pinned scoped-client contract:
// a hub key never reaches provider-wide usage or credential health.
func TestGatewayWideReadsStayForbidden(t *testing.T) {
	h := newHarness(t, nil, piNativeUpstream)
	for _, path := range []string{"/v1/usage", "/v1/credentials/check"} {
		resp, body := h.get(t, path, nil)
		mustStatus(t, resp, http.StatusForbidden)
		if !strings.Contains(body, "gateway-wide usage or credential health") {
			t.Fatalf("%s body = %s", path, body)
		}
		// Without a key the gateway answers 401 rather than 403.
		anon, _ := h.do(t, http.MethodGet, path, "", nil)
		mustStatus(t, anon, http.StatusUnauthorized)
	}
	if h.Gateway.count() != 0 {
		t.Fatal("a gateway-wide route was proxied")
	}
}

func TestClientAttributionIsBoundedAndSanitized(t *testing.T) {
	h := newHarness(t, nil, piNativeUpstream)
	// A multi-byte value longer than the cap: HTTP permits obs-text, and the
	// hub must not hand PostgreSQL a truncated UTF-8 sequence.
	hostile := "café" + strings.Repeat("z", 400)
	resp, _ := h.post(t, "/v1/pi/stream", piNativeBody, map[string]string{
		"x-zeta-install-id": hostile,
		"x-zeta-app":        "zeta",
	})
	mustStatus(t, resp, http.StatusOK)
	entry := h.Repo.openedEntries()[0]
	if len(entry.Client.InstallID) > 200 {
		t.Fatalf("install id length = %d", len(entry.Client.InstallID))
	}
	for _, r := range entry.Client.InstallID {
		if r < 0x20 || r > 0x7e {
			t.Fatalf("install id kept a non-printable byte: %q", entry.Client.InstallID)
		}
	}
}
