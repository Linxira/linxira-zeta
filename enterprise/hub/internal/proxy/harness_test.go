package proxy_test

import (
	"context"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"

	"github.com/Linxira-OS/linxira-zeta/enterprise/hub/internal/gateway"
	"github.com/Linxira-OS/linxira-zeta/enterprise/hub/internal/keys"
	"github.com/Linxira-OS/linxira-zeta/enterprise/hub/internal/policy"
	"github.com/Linxira-OS/linxira-zeta/enterprise/hub/internal/proxy"
	"github.com/Linxira-OS/linxira-zeta/enterprise/hub/internal/store"
)

// The proxy is exercised against a fake gateway (an httptest server) and an
// in-memory repository. No provider is contacted and no credential exists.

const gatewayToken = "gw-private-token"

var fixedRequestID = uuid.MustParse("018f4b7c-0000-7000-8000-0000000000aa")

var validToken = mustGenerateToken()

func mustGenerateToken() string {
	token, err := keys.Generate()
	if err != nil {
		panic(err)
	}
	return token.Full
}

type fakeRepo struct {
	auth         *store.AuthContext
	authErr      error
	orgGrants    []policy.Grant
	teamGrants   []policy.Grant
	grantsErr    error
	periods      []store.PeriodUsage
	admissionErr error
	openErr      error
	settleErr    error

	mu      sync.Mutex
	opened  []store.LedgerEntry
	settled []store.SettleRecord
}

// openedEntries returns a copy so a test never races the handler goroutine.
func (f *fakeRepo) openedEntries() []store.LedgerEntry {
	f.mu.Lock()
	defer f.mu.Unlock()
	return append([]store.LedgerEntry(nil), f.opened...)
}

// waitSettled waits for want settle records. Settlement runs after the last
// response byte, so a test cannot assume it is done when the body ends.
func (f *fakeRepo) waitSettled(t *testing.T, want int) []store.SettleRecord {
	t.Helper()
	deadline := time.Now().Add(5 * time.Second)
	for time.Now().Before(deadline) {
		f.mu.Lock()
		records := append([]store.SettleRecord(nil), f.settled...)
		f.mu.Unlock()
		if len(records) >= want {
			return records
		}
		time.Sleep(5 * time.Millisecond)
	}
	f.mu.Lock()
	got := len(f.settled)
	f.mu.Unlock()
	t.Fatalf("settled %d records, want %d", got, want)
	return nil
}

func (f *fakeRepo) settledCount() int {
	f.mu.Lock()
	defer f.mu.Unlock()
	return len(f.settled)
}

func (f *fakeRepo) AuthenticateKey(_ context.Context, token string) (*store.AuthContext, error) {
	if f.authErr != nil {
		return nil, f.authErr
	}
	if token != validToken {
		return nil, fmt.Errorf("%w: unknown key", store.ErrUnauthorized)
	}
	return f.auth, nil
}

func (f *fakeRepo) Grants(_ context.Context, _, _ uuid.UUID, kind string) ([]policy.Grant, []policy.Grant, error) {
	if f.grantsErr != nil {
		return nil, nil, f.grantsErr
	}
	return filterKind(f.orgGrants, kind), filterKind(f.teamGrants, kind), nil
}

// filterKind mirrors the SQL predicate; an empty kind means every kind.
func filterKind(grants []policy.Grant, kind string) []policy.Grant {
	if kind == "" {
		return grants
	}
	out := make([]policy.Grant, 0, len(grants))
	for _, grant := range grants {
		if grant.ModelKind == kind {
			out = append(out, grant)
		}
	}
	return out
}

func (f *fakeRepo) AdmissionState(_ context.Context, _, _ uuid.UUID, _ time.Time) ([]store.PeriodUsage, error) {
	if f.admissionErr != nil {
		return nil, f.admissionErr
	}
	return f.periods, nil
}

func (f *fakeRepo) OpenRequest(_ context.Context, entry store.LedgerEntry) error {
	if f.openErr != nil {
		return f.openErr
	}
	f.mu.Lock()
	defer f.mu.Unlock()
	f.opened = append(f.opened, entry)
	return nil
}

func (f *fakeRepo) SettleRequest(_ context.Context, rec store.SettleRecord) error {
	if f.settleErr != nil {
		return f.settleErr
	}
	f.mu.Lock()
	defer f.mu.Unlock()
	f.settled = append(f.settled, rec)
	return nil
}

// recordedRequest is one call the fake gateway received.
type recordedRequest struct {
	Method string
	Path   string
	Query  string
	Header http.Header
	Body   []byte
}

type fakeGateway struct {
	server   *httptest.Server
	upstream http.HandlerFunc
	mu       sync.Mutex
	calls    []recordedRequest
}

func (g *fakeGateway) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	body, _ := io.ReadAll(r.Body)
	g.mu.Lock()
	g.calls = append(g.calls, recordedRequest{
		Method: r.Method,
		Path:   r.URL.Path,
		Query:  r.URL.RawQuery,
		Header: r.Header.Clone(),
		Body:   body,
	})
	g.mu.Unlock()
	g.upstream(w, r)
}

func (g *fakeGateway) last(t *testing.T) recordedRequest {
	t.Helper()
	g.mu.Lock()
	defer g.mu.Unlock()
	if len(g.calls) == 0 {
		t.Fatal("the gateway received no request")
	}
	return g.calls[len(g.calls)-1]
}

func (g *fakeGateway) count() int {
	g.mu.Lock()
	defer g.mu.Unlock()
	return len(g.calls)
}

// harness wires a fake gateway, a fake repository, the hub handler, and an
// httptest server in front of it.
type harness struct {
	Repo    *fakeRepo
	Gateway *fakeGateway
	Hub     *httptest.Server
}

func newHarness(t *testing.T, repo *fakeRepo, upstream http.HandlerFunc) *harness {
	t.Helper()
	if repo == nil {
		repo = defaultRepo()
	}
	gw := &fakeGateway{upstream: upstream}
	gw.server = httptest.NewServer(gw)
	t.Cleanup(gw.server.Close)

	upstreamClient, err := gateway.NewProxy(gw.server.URL, gatewayToken, gateway.ProxyOptions{
		ResponseHeaderTimeout: 5 * time.Second,
		IdleConnTimeout:       10 * time.Second,
		MaxIdleConnsPerHost:   4,
	})
	if err != nil {
		t.Fatalf("gateway.NewProxy: %v", err)
	}
	handler := proxy.New(proxy.Options{
		MaxBodyBytes:         1 << 20,
		MaxResponseScanBytes: 1 << 20,
		StoreClientInstallID: true,
		StoreHostname:        true,
		SettleTimeout:        5 * time.Second,
	}, repo, upstreamClient, slog.New(slog.NewTextHandler(io.Discard, nil)))

	hub := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		handler.ServeInference(w, r, fixedRequestID.String())
	}))
	t.Cleanup(hub.Close)

	return &harness{Repo: repo, Gateway: gw, Hub: hub}
}

// defaultRepo authorizes anthropic/claude-sonnet-4-5 for one org and team and
// configures no quotas, so admission passes.
func defaultRepo() *fakeRepo {
	orgID := uuid.MustParse("018f4b7c-0000-7000-8000-000000000001")
	teamID := uuid.MustParse("018f4b7c-0000-7000-8000-000000000002")
	principalID := uuid.MustParse("018f4b7c-0000-7000-8000-000000000003")
	return &fakeRepo{
		auth: &store.AuthContext{
			Org:  store.Org{ID: orgID, Slug: "acme", Name: "Acme", Status: "active"},
			Team: store.Team{ID: teamID, OrgID: orgID, Slug: "platform", Name: "Platform", Status: "active"},
			Principal: &store.Principal{
				ID: principalID, OrgID: orgID, TeamID: teamID,
				Slug: "alice", Name: "Alice", Kind: "person", Status: "active",
			},
			Key: store.Key{
				ID:    uuid.MustParse("018f4b7c-0000-7000-8000-000000000004"),
				OrgID: orgID, TeamID: teamID, PrincipalID: &principalID,
				OwnerType: "principal", PublicID: "01ARZ3NDEKTSV4RRFFQ69G5FAV", Label: "laptop",
			},
		},
		orgGrants:  []policy.Grant{{ModelPattern: "anthropic/*", ModelKind: "chat"}},
		teamGrants: []policy.Grant{{ModelPattern: "anthropic/claude-sonnet-4-5", ModelKind: "chat"}},
	}
}

func (h *harness) do(t *testing.T, method, path, body string, headers map[string]string) (*http.Response, string) {
	t.Helper()
	var reader io.Reader
	if body != "" {
		reader = strings.NewReader(body)
	}
	req, err := http.NewRequestWithContext(t.Context(), method, h.Hub.URL+path, reader)
	if err != nil {
		t.Fatalf("new request: %v", err)
	}
	if body != "" {
		req.Header.Set("Content-Type", "application/json")
	}
	for name, value := range headers {
		req.Header.Set(name, value)
	}
	resp, err := h.Hub.Client().Do(req)
	if err != nil {
		t.Fatalf("%s %s: %v", method, path, err)
	}
	defer resp.Body.Close()
	raw, err := io.ReadAll(resp.Body)
	if err != nil {
		t.Fatalf("read body: %v", err)
	}
	return resp, string(raw)
}

func (h *harness) bearer() map[string]string {
	return map[string]string{"Authorization": "Bearer " + validToken}
}

func (h *harness) post(t *testing.T, path, body string, extra map[string]string) (*http.Response, string) {
	t.Helper()
	headers := h.bearer()
	for name, value := range extra {
		headers[name] = value
	}
	return h.do(t, http.MethodPost, path, body, headers)
}

func (h *harness) get(t *testing.T, path string, extra map[string]string) (*http.Response, string) {
	t.Helper()
	headers := h.bearer()
	for name, value := range extra {
		headers[name] = value
	}
	return h.do(t, http.MethodGet, path, "", headers)
}

const piNativeBody = `{"modelId":"anthropic/claude-sonnet-4-5","context":{"messages":[{"role":"user","content":[{"type":"text","text":"hi"}]}]}}`

const piNativeSSE = ": keepalive\n\n" +
	`data: {"type":"text_delta","contentIndex":0,"delta":"hi","partial":{"role":"assistant","content":[]}}` + "\n\n" +
	`data: {"type":"done","reason":"stop","message":{"role":"assistant","content":[],"usage":{"input":12,"output":34,"cacheRead":5,"cacheWrite":2,"cost":{"total":0.33}}}}` + "\n\n" +
	"data: [DONE]\n\n"

// piNativeUpstream is the default fake gateway answer.
func piNativeUpstream(w http.ResponseWriter, _ *http.Request) {
	w.Header().Set("Content-Type", "text/event-stream; charset=utf-8")
	w.Header().Set("Cache-Control", "no-cache")
	w.Header().Set("x-litellm-model-api-base", "https://provider.example/v1")
	w.Header().Set("x-litellm-response-duration-ms", "42")
	w.WriteHeader(http.StatusOK)
	_, _ = io.WriteString(w, piNativeSSE)
}
