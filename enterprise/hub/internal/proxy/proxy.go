// Package proxy serves the hub's public inference surface for the 1.6.0 first
// slice: pi-native (`POST /v1/pi/stream`, `GET /v1/pi/models`) and OpenAI Chat
// Completions (`POST /v1/chat/completions`, `GET /v1/models`).
//
// One request goes through the same fixed pipeline:
//
//  1. hub key authentication (zhk_...), including the team-membership recheck
//  2. provider-qualified model extraction and org-cap ∩ team-grant entitlement
//  3. UTC quota admission against settled counters
//  4. durable `request_ledger` intent, written before the gateway is contacted
//  5. byte-for-byte forwarding to the private TypeScript auth-gateway
//  6. unchanged streaming back to the client, with a metering side channel
//  7. idempotent usage settlement: event, counters, ledger status, key last use
//
// The hub never stores a provider credential, never retries after the upstream
// accepted a request, and never fabricates usage. A response whose usage cannot
// be observed is recorded as `not_reported` with zero tokens.
package proxy

import (
	"context"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/prometheus/client_golang/prometheus"

	"github.com/Linxira-OS/linxira-zeta/enterprise/hub/internal/meter"
	"github.com/Linxira-OS/linxira-zeta/enterprise/hub/internal/policy"
	"github.com/Linxira-OS/linxira-zeta/enterprise/hub/internal/store"
)

const (
	pathPiStream = "/v1/pi/stream"
	pathPiModels = "/v1/pi/models"
	pathChat     = "/v1/chat/completions"
	pathModels   = "/v1/models"
)

// routeSpec is one entry of the pinned public surface.
type routeSpec struct {
	method   string
	protocol string
	kind     string // grant kind required for inference; "" for a catalog
	catalog  bool
}

// gatewayWideRoutes are gateway-wide reads the hub never proxies. A hub key is
// a scoped credential, so it gets the same 403 the pinned gateway answers a
// scoped client token; forwarding these would leak every account the gateway
// holds.
var gatewayWideRoutes = map[string]bool{
	"/v1/usage":             true,
	"/v1/credentials/check": true,
}

// gatewayWideForbidden is the pinned gateway message (see
// packages/ai/src/auth-gateway/server.ts GATEWAY_WIDE_ROUTE).
const gatewayWideForbidden = "client tokens cannot read gateway-wide usage or credential health"

var routes = map[string]routeSpec{
	pathPiStream: {method: http.MethodPost, protocol: meter.ProtocolPiNative, kind: "chat"},
	pathChat:     {method: http.MethodPost, protocol: meter.ProtocolOpenAIChat, kind: "chat"},
	pathPiModels: {method: http.MethodGet, protocol: meter.ProtocolPiNative, catalog: true},
	pathModels:   {method: http.MethodGet, protocol: meter.ProtocolOpenAIChat, catalog: true},
}

// Repository is the serving-path persistence the handler needs. It is an
// interface so the proxy can be exercised against an in-memory recorder
// without a PostgreSQL instance; the concrete implementation is store.Store.
type Repository interface {
	AuthenticateKey(ctx context.Context, token string) (*store.AuthContext, error)
	Grants(ctx context.Context, orgID, teamID uuid.UUID, kind string) (orgGrants, teamGrants []policy.Grant, err error)
	AdmissionState(ctx context.Context, orgID, teamID uuid.UUID, now time.Time) ([]store.PeriodUsage, error)
	OpenRequest(ctx context.Context, entry store.LedgerEntry) error
	SettleRequest(ctx context.Context, rec store.SettleRecord) error
}

// Upstream is the private auth-gateway. gateway.Proxy implements it.
type Upstream interface {
	Do(ctx context.Context, method, path, rawQuery string, header http.Header, body []byte) (*http.Response, error)
}

// Options is the handler configuration taken from the validated hub config.
type Options struct {
	MaxBodyBytes         int64
	MaxResponseScanBytes int64
	StoreClientInstallID bool
	StoreHostname        bool
	SettleTimeout        time.Duration
	Now                  func() time.Time
}

// Handler serves the public inference plane.
type Handler struct {
	repo     Repository
	upstream Upstream
	opts     Options
	log      *slog.Logger

	requests       *prometheus.CounterVec
	notReported    *prometheus.CounterVec
	settleFailures prometheus.Counter
}

// New builds the handler.
func New(opts Options, repo Repository, upstream Upstream, log *slog.Logger) *Handler {
	if opts.MaxBodyBytes <= 0 {
		opts.MaxBodyBytes = 16 << 20
	}
	if opts.MaxResponseScanBytes <= 0 {
		opts.MaxResponseScanBytes = 8 << 20
	}
	if opts.SettleTimeout <= 0 {
		opts.SettleTimeout = 10 * time.Second
	}
	if opts.Now == nil {
		opts.Now = time.Now
	}
	if log == nil {
		log = slog.Default()
	}
	requests := prometheus.NewCounterVec(prometheus.CounterOpts{
		Name: "zeta_hub_inference_requests_total",
		Help: "Inference requests by wire protocol and terminal outcome.",
	}, []string{"protocol", "outcome"})
	notReported := prometheus.NewCounterVec(prometheus.CounterOpts{
		Name: "zeta_hub_usage_not_reported_total",
		Help: "Served requests whose usage the upstream did not report.",
	}, []string{"protocol"})
	settleFailures := prometheus.NewCounter(prometheus.CounterOpts{
		Name: "zeta_hub_usage_settle_failures_total",
		Help: "Settlements that failed and left an open request_ledger row.",
	})
	return &Handler{
		repo:           repo,
		upstream:       upstream,
		opts:           opts,
		log:            log,
		requests:       requests,
		notReported:    notReported,
		settleFailures: settleFailures,
	}
}

// Collectors exposes the handler metrics for the admin listener.
func (h *Handler) Collectors() []prometheus.Collector {
	return []prometheus.Collector{h.requests, h.notReported, h.settleFailures}
}

// call carries one request through the pipeline.
type call struct {
	ctx      context.Context
	id       uuid.UUID
	spec     routeSpec
	started  time.Time
	auth     *store.AuthContext
	client   store.ClientAttribution
	body     []byte
	provider string
	model    string
	full     string // provider/model as the client sent it
	stream   bool
}

// ServeInference answers one public request. requestID is the server's trace
// id; it becomes the ledger id so a log line and a ledger row name the same
// request.
func (h *Handler) ServeInference(w http.ResponseWriter, r *http.Request, requestID string) {
	spec, ok := routes[r.URL.Path]
	if !ok {
		if gatewayWideRoutes[r.URL.Path] {
			h.rejectGatewayWide(w, r)
			return
		}
		writeHubError(w, http.StatusNotFound, "not_found", "not found")
		return
	}
	if r.Method != spec.method {
		w.Header().Set("Allow", spec.method)
		h.fail(w, spec.protocol, "bad_request", http.StatusMethodNotAllowed, errInvalidRequest, "method not allowed")
		return
	}

	call := &call{ctx: r.Context(), id: requestIDOf(requestID), spec: spec, started: h.opts.Now().UTC()}

	token, err := extractKey(r)
	if err != nil {
		if errors.Is(err, errMissingKey) {
			h.fail(w, spec.protocol, "auth_failed", http.StatusUnauthorized, errInvalidAPIKey, err.Error())
			return
		}
		h.fail(w, spec.protocol, "bad_request", http.StatusBadRequest, errInvalidRequest, err.Error())
		return
	}
	auth, err := h.repo.AuthenticateKey(call.ctx, token)
	if err != nil {
		if errors.Is(err, store.ErrUnauthorized) {
			// Never distinguish unknown, revoked, expired, or mismatched: any
			// difference here is an enumeration oracle.
			h.log.Info("inference request rejected", "request_id", call.id, "reason", "invalid_key")
			h.fail(w, spec.protocol, "auth_failed", http.StatusUnauthorized, errInvalidAPIKey, "invalid API key")
			return
		}
		h.log.Error("key authentication failed", "request_id", call.id, "error", err)
		h.fail(w, spec.protocol, "unavailable", http.StatusServiceUnavailable, errUpstreamUnavail, "hub storage is unavailable")
		return
	}
	call.auth = auth
	call.client = h.attribution(r.Header)

	if spec.catalog {
		h.serveCatalog(w, r, call)
		return
	}
	h.serveInference(w, r, call)
}

// rejectGatewayWide authenticates and then refuses a gateway-wide read.
func (h *Handler) rejectGatewayWide(w http.ResponseWriter, r *http.Request) {
	token, err := extractKey(r)
	if err != nil {
		if errors.Is(err, errMissingKey) {
			writePlainError(w, http.StatusUnauthorized, "unauthorized")
			return
		}
		writePlainError(w, http.StatusBadRequest, err.Error())
		return
	}
	if _, err := h.repo.AuthenticateKey(r.Context(), token); err != nil {
		if !errors.Is(err, store.ErrUnauthorized) {
			h.log.Error("key authentication failed", "path", r.URL.Path, "error", err)
			writePlainError(w, http.StatusServiceUnavailable, "hub storage is unavailable")
			return
		}
		writePlainError(w, http.StatusUnauthorized, "unauthorized")
		return
	}
	h.requests.WithLabelValues("gateway-wide", "forbidden").Inc()
	writePlainError(w, http.StatusForbidden, gatewayWideForbidden)
}

// serveInference runs the metered pipeline for the two POST routes.
func (h *Handler) serveInference(w http.ResponseWriter, r *http.Request, call *call) {
	body, err := readBody(r.Body, h.opts.MaxBodyBytes)
	if err != nil {
		if errors.Is(err, errBodyTooLarge) {
			h.fail(w, call.spec.protocol, "bad_request", http.StatusRequestEntityTooLarge, errInvalidRequest,
				fmt.Sprintf("request body exceeds %d bytes", h.opts.MaxBodyBytes))
			return
		}
		h.fail(w, call.spec.protocol, "bad_request", http.StatusBadRequest, errInvalidRequest, "request body could not be read")
		return
	}
	call.body = body

	env, err := parseEnvelope(call.spec.protocol, body)
	if err != nil {
		h.fail(w, call.spec.protocol, "bad_request", http.StatusBadRequest, errInvalidRequest, err.Error())
		return
	}
	provider, modelID, err := policy.SplitModel(env.model)
	if err != nil {
		// The hub enforces entitlement per provider, so it must never guess
		// one. This matches the pinned contract: bare ids are ambiguous when
		// several credentialed providers serve the same model id.
		h.fail(w, call.spec.protocol, "bad_request", http.StatusBadRequest, errInvalidRequest,
			"model must be provider-qualified as provider/model")
		return
	}
	call.full, call.provider, call.model, call.stream = env.model, provider, modelID, env.stream

	if !h.authorize(w, call) {
		return
	}
	if !h.admit(w, call) {
		return
	}
	if !h.openLedger(w, call) {
		return
	}
	h.forward(w, r, call)
}

// authorize applies the org-cap ∩ team-grant rule. A denial is the gateway's
// own `Unknown model` 404, which keeps the catalog opaque.
func (h *Handler) authorize(w http.ResponseWriter, call *call) bool {
	orgGrants, teamGrants, err := h.repo.Grants(call.ctx, call.auth.Org.ID, call.auth.Team.ID, call.spec.kind)
	if err != nil {
		h.log.Error("entitlement lookup failed", "request_id", call.id, "error", err)
		h.fail(w, call.spec.protocol, "unavailable", http.StatusServiceUnavailable, errUpstreamUnavail, "hub storage is unavailable")
		return false
	}
	if !policy.Allowed(orgGrants, teamGrants, call.full, call.spec.kind) {
		h.log.Info("inference request rejected", "request_id", call.id, "reason", "not_entitled",
			"org", call.auth.Org.Slug, "team", call.auth.Team.Slug)
		h.fail(w, call.spec.protocol, "entitlement_denied", http.StatusNotFound, errUnknownModel, "Unknown model: "+call.full)
		return false
	}
	return true
}

// admit checks every configured quota period. Admission reads settled counters
// only and does not reserve tokens, so concurrent in-flight requests can
// overshoot by at most max_inflight_per_key x max_tokens per key.
func (h *Handler) admit(w http.ResponseWriter, call *call) bool {
	state, err := h.repo.AdmissionState(call.ctx, call.auth.Org.ID, call.auth.Team.ID, call.started)
	if err != nil {
		h.log.Error("quota admission failed", "request_id", call.id, "error", err)
		h.fail(w, call.spec.protocol, "unavailable", http.StatusServiceUnavailable, errUpstreamUnavail, "hub storage is unavailable")
		return false
	}
	for _, period := range state {
		denial := policy.Admit(call.started, period.Period, period.OrgLimit, period.TeamLimit, period.OrgUsed, period.TeamUsed)
		if denial == nil {
			continue
		}
		w.Header().Set("Retry-After", strconv.FormatInt(policy.RetryAfterSeconds(call.started, period.Period), 10))
		w.Header().Set("x-zeta-quota-scope", denial.Scope)
		w.Header().Set("x-zeta-quota-reset", strconv.FormatInt(denial.ResetAt.Unix(), 10))
		h.log.Info("inference request rejected", "request_id", call.id, "reason", "quota",
			"scope", denial.Scope, "period", string(period.Period))
		h.fail(w, call.spec.protocol, "quota_exceeded", http.StatusTooManyRequests, errQuotaExceeded,
			"quota exceeded for the "+denial.Scope)
		return false
	}
	return true
}

// openLedger writes durable intent before the gateway is contacted: the hub
// must never serve traffic it could not record.
func (h *Handler) openLedger(w http.ResponseWriter, call *call) bool {
	entry := store.LedgerEntry{
		RequestID: call.id,
		StartedAt: call.started,
		OrgID:     call.auth.Org.ID,
		TeamID:    call.auth.Team.ID,
		KeyID:     call.auth.Key.PublicID,
		Provider:  call.provider,
		Model:     call.model,
		Kind:      call.spec.kind,
		Protocol:  call.spec.protocol,
		Stream:    call.stream,
		Client:    call.client,
	}
	if call.auth.Principal != nil {
		principalID := call.auth.Principal.ID
		entry.PrincipalID = &principalID
	}
	if err := h.repo.OpenRequest(call.ctx, entry); err != nil {
		h.log.Error("request ledger insert failed", "request_id", call.id, "error", err)
		h.fail(w, call.spec.protocol, "unavailable", http.StatusServiceUnavailable, errUpstreamUnavail,
			"the hub could not record this request; retry shortly")
		return false
	}
	return true
}

// forward relays one inference call and settles it.
func (h *Handler) forward(w http.ResponseWriter, r *http.Request, call *call) {
	resp, err := h.upstream.Do(call.ctx, http.MethodPost, r.URL.Path, r.URL.RawQuery, inboundHeaders(r.Header), call.body)
	if err != nil {
		h.log.Warn("inference upstream unreachable", "request_id", call.id, "error", err)
		h.settle(call, settleInput{statusCode: 0, errorClass: "upstream_transport"})
		h.fail(w, call.spec.protocol, "upstream_error", http.StatusServiceUnavailable, errUpstreamUnavail,
			"inference upstream is unavailable")
		return
	}
	defer resp.Body.Close()

	if resp.StatusCode == http.StatusUnauthorized || resp.StatusCode == http.StatusForbidden {
		// A gateway token problem is an operator problem. Surfacing 401 here
		// would tell the client its own key is wrong and invite a rotation.
		drain(resp.Body)
		h.log.Error("gateway rejected the hub token", "request_id", call.id, "status", resp.StatusCode)
		h.settle(call, settleInput{statusCode: resp.StatusCode, errorClass: "upstream_auth"})
		h.fail(w, call.spec.protocol, "upstream_error", http.StatusBadGateway, errUpstreamAuth,
			"hub gateway credentials were rejected")
		return
	}

	obs, err := meter.New(meter.Options{
		Protocol:      call.spec.protocol,
		Streaming:     call.stream,
		ScanLimit:     h.opts.MaxResponseScanBytes,
		HeaderCostUSD: headerCost(resp.Header),
	})
	if err != nil {
		// Unreachable: the route table only names protocols New accepts.
		h.log.Error("meter construction failed", "request_id", call.id, "error", err)
	}

	relayableHeaders(w.Header(), resp.Header)
	w.WriteHeader(resp.StatusCode)
	flush(w)

	outcome := copyResponse(call.ctx, w, resp.Body, obs)
	inline := settleInput{statusCode: resp.StatusCode, observer: obs, clientGone: outcome.clientGone, broken: outcome.broken}
	h.settle(call, inline)
	h.requests.WithLabelValues(call.spec.protocol, outcome.label(call.stream)).Inc()
}

// serveCatalog relays a model catalog filtered to the caller's entitlements.
func (h *Handler) serveCatalog(w http.ResponseWriter, r *http.Request, call *call) {
	orgGrants, teamGrants, err := h.repo.Grants(call.ctx, call.auth.Org.ID, call.auth.Team.ID, "")
	if err != nil {
		h.log.Error("entitlement lookup failed", "request_id", call.id, "error", err)
		h.fail(w, call.spec.protocol, "unavailable", http.StatusServiceUnavailable, errUpstreamUnavail, "hub storage is unavailable")
		return
	}

	header := inboundHeaders(r.Header)
	header.Set("Accept", "application/json")
	resp, err := h.upstream.Do(call.ctx, http.MethodGet, r.URL.Path, r.URL.RawQuery, header, nil)
	if err != nil {
		h.log.Warn("catalog upstream unreachable", "request_id", call.id, "error", err)
		h.fail(w, call.spec.protocol, "upstream_error", http.StatusServiceUnavailable, errUpstreamUnavail,
			"catalog upstream is unavailable")
		return
	}
	defer resp.Body.Close()

	if resp.StatusCode == http.StatusUnauthorized || resp.StatusCode == http.StatusForbidden {
		drain(resp.Body)
		h.log.Error("gateway rejected the hub token", "request_id", call.id, "status", resp.StatusCode)
		h.fail(w, call.spec.protocol, "upstream_error", http.StatusBadGateway, errUpstreamAuth,
			"hub gateway credentials were rejected")
		return
	}

	body, err := readBody(resp.Body, h.opts.MaxResponseScanBytes)
	if err != nil {
		h.log.Error("catalog read failed", "request_id", call.id, "error", err)
		h.fail(w, call.spec.protocol, "upstream_error", http.StatusBadGateway, errUpstreamUnavail,
			"catalog response could not be filtered")
		return
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		relayableHeaders(w.Header(), resp.Header)
		w.WriteHeader(resp.StatusCode)
		_, _ = w.Write(body)
		h.requests.WithLabelValues(call.spec.protocol, "catalog_error").Inc()
		return
	}

	filtered, err := filterCatalog(call.spec.protocol, body, func(model, kind string) bool {
		return policy.Allowed(orgGrants, teamGrants, model, kind)
	})
	if err != nil {
		h.log.Error("catalog filter failed", "request_id", call.id, "error", err)
		h.fail(w, call.spec.protocol, "upstream_error", http.StatusBadGateway, errUpstreamUnavail,
			"catalog response could not be filtered")
		return
	}
	catalogResponseHeaders(w.Header(), resp.Header)
	w.Header().Set("Content-Length", strconv.Itoa(len(filtered)))
	w.WriteHeader(resp.StatusCode)
	_, _ = w.Write(filtered)
	h.requests.WithLabelValues(call.spec.protocol, "catalog").Inc()
}

// fail records a rejected request and writes the protocol's error envelope.
func (h *Handler) fail(w http.ResponseWriter, protocol, outcome string, status int, kind, message string) {
	h.requests.WithLabelValues(protocol, outcome).Inc()
	writeProtocolError(w, protocol, status, kind, message)
}

func (h *Handler) attribution(src http.Header) store.ClientAttribution {
	installID, app, hostname := clientAttribution(src, h.opts.StoreClientInstallID, h.opts.StoreHostname)
	return store.ClientAttribution{InstallID: installID, App: app, Hostname: hostname}
}

var (
	errBodyTooLarge   = errors.New("request body too large")
	errBodyUnreadable = errors.New("request body unreadable")
)

// readBody reads at most max bytes and reports a body that exceeds it.
func readBody(body io.Reader, max int64) ([]byte, error) {
	if body == nil {
		return nil, nil
	}
	raw, err := io.ReadAll(io.LimitReader(body, max+1))
	if err != nil {
		return nil, errBodyUnreadable
	}
	if int64(len(raw)) > max {
		return nil, errBodyTooLarge
	}
	return raw, nil
}

// requestIDOf turns the server trace id into the ledger id, minting one only
// if the server supplied something that is not a UUID.
func requestIDOf(raw string) uuid.UUID {
	if id, err := uuid.Parse(raw); err == nil {
		return id
	}
	if id, err := uuid.NewV7(); err == nil {
		return id
	}
	return uuid.New()
}

// errMissingKey separates "no credential" (401) from a malformed placement
// (400): the pinned gateway answers 401 when no bearer is present.
var errMissingKey = errors.New("missing API key: send Authorization: Bearer <hub key>")

// extractKey reads the hub bearer from exactly one accepted location. Query
// string keys are rejected: they land in logs, referrers, and proxy access
// records.
func extractKey(r *http.Request) (string, error) {
	if r.URL.Query().Has("key") {
		return "", errors.New("API keys must not be sent in the query string")
	}
	values := make(map[string]string, 3)
	if raw := strings.TrimSpace(r.Header.Get("Authorization")); raw != "" {
		const prefix = "bearer "
		if len(raw) < len(prefix) || !strings.EqualFold(raw[:len(prefix)], prefix) {
			return "", errors.New("Authorization must use the Bearer scheme")
		}
		values["Authorization"] = strings.TrimSpace(raw[len(prefix):])
	}
	for _, name := range []string{"X-Api-Key", "X-Goog-Api-Key"} {
		if value := strings.TrimSpace(r.Header.Get(name)); value != "" {
			values[name] = value
		}
	}
	switch len(values) {
	case 0:
		return "", errMissingKey
	case 1:
		for _, value := range values {
			return value, nil
		}
	}
	first := ""
	for _, value := range values {
		if first == "" {
			first = value
			continue
		}
		if value != first {
			return "", errors.New("conflicting API keys in multiple headers")
		}
	}
	return first, nil
}

// envelope is the subset of both request bodies the hub itself needs.
// Parsing lives in envelope.go; the exact bytes the client sent are what the
// gateway receives, so prompt-cache identity and provider shaping survive the
// hop unchanged.
