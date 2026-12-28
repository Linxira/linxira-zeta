// Copyright 2026, Linxira OS contributors.
// SPDX-License-Identifier: Apache-2.0

package shell

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"
)

func clearLKBTestEnv(t *testing.T) {
	t.Helper()
	t.Setenv(lkbEnvURL, "")
	t.Setenv(lkbEnvToken, "")
	t.Setenv(lkbEnvAPIToken, "")
}

type lkbTestRequest struct {
	Method      string
	Path        string
	RawQuery    string
	RequestID   string
	Auth        string
	ContentType string
	Body        []byte
}

type lkbTestServer struct {
	mu       sync.Mutex
	requests []lkbTestRequest
	handler  func(http.ResponseWriter, *http.Request)
	server   *httptest.Server
}

func newLKBTestServer(t *testing.T, handler func(http.ResponseWriter, *http.Request)) *lkbTestServer {
	t.Helper()
	ts := &lkbTestServer{handler: handler}
	ts.server = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		body, _ := io.ReadAll(r.Body)
		_ = r.Body.Close()
		r.Body = io.NopCloser(strings.NewReader(string(body)))
		ts.mu.Lock()
		ts.requests = append(ts.requests, lkbTestRequest{
			Method:      r.Method,
			Path:        r.URL.Path,
			RawQuery:    r.URL.RawQuery,
			RequestID:   r.Header.Get("X-Request-Id"),
			Auth:        r.Header.Get("Authorization"),
			ContentType: r.Header.Get("Content-Type"),
			Body:        append([]byte(nil), body...),
		})
		ts.mu.Unlock()
		ts.handler(w, r)
	}))
	t.Cleanup(ts.server.Close)
	return ts
}

func (ts *lkbTestServer) recorded() []lkbTestRequest {
	ts.mu.Lock()
	defer ts.mu.Unlock()
	return append([]lkbTestRequest(nil), ts.requests...)
}

func (ts *lkbTestServer) count() int {
	ts.mu.Lock()
	defer ts.mu.Unlock()
	return len(ts.requests)
}

func writeLKBJSON(w http.ResponseWriter, status int, body string) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_, _ = io.WriteString(w, body)
}

func openLKBDocument() string {
	return `{
		"openapi": "3.1.0",
		"paths": {
			"/openapi.json": {"get": {}},
			"/api/v1/query": {"post": {}},
			"/api/v1/pages": {"get": {}},
			"/api/v1/pages/{space}/{slug}": {"get": {}, "put": {}, "delete": {}},
			"/api/v1/spaces": {"get": {}, "post": {}},
			"/api/v1/admin/users": {"get": {}}
		}
	}`
}

func TestLKBConfigEnvResolutionAndValidation(t *testing.T) {
	clearLKBTestEnv(t)
	cfg := loadLKBConfig()
	if cfg.BaseURL != lkbDefaultBaseURL || cfg.Token != "" {
		t.Fatalf("default config = %+v, want loopback URL and no token", cfg)
	}
	client, lerr := newLKBClient(cfg)
	if lerr != nil {
		t.Fatalf("default client: %+v", lerr)
	}
	if client.base != lkbDefaultBaseURL || client.token != "" {
		t.Fatalf("default client = %+v", client)
	}

	t.Setenv(lkbEnvURL, "  http://localhost:7444/lkb/  ")
	t.Setenv(lkbEnvToken, "  lkb_primary_secret  ")
	t.Setenv(lkbEnvAPIToken, "lkb_fallback_secret")
	cfg = loadLKBConfig()
	if cfg.BaseURL != "http://localhost:7444/lkb/" || cfg.Token != "lkb_primary_secret" {
		t.Fatalf("primary env config = %+v", cfg)
	}
	client, lerr = newLKBClient(cfg)
	if lerr != nil {
		t.Fatalf("primary client: %+v", lerr)
	}
	if client.base != "http://localhost:7444/lkb" || client.token != "lkb_primary_secret" {
		t.Fatalf("primary client = %q token=%q", client.base, client.token)
	}

	t.Setenv(lkbEnvToken, "")
	cfg = loadLKBConfig()
	if cfg.Token != "lkb_fallback_secret" {
		t.Fatalf("fallback token = %q", cfg.Token)
	}

	invalid := []string{
		"ftp://127.0.0.1:7331",
		"http://user:pass@127.0.0.1:7331",
		"http://127.0.0.1:7331/?token=secret",
		"http://127.0.0.1:7331/#secret",
		"not a url",
		"http://",
		"://bad",
	}
	for _, raw := range invalid {
		_, lerr := newLKBClient(lkbConfig{BaseURL: raw, Token: "lkb_hidden_token"})
		if lerr == nil || lerr.Kind != lkbErrConfig {
			t.Errorf("newLKBClient(%q) error = %+v, want config error", raw, lerr)
			continue
		}
		if strings.Contains(lerr.Error(), "pass") || strings.Contains(lerr.Error(), "secret") ||
			strings.Contains(lerr.Message, "lkb_hidden_token") || strings.Contains(lerr.Message, raw) {
			t.Errorf("config error echoed credentials or raw URL: %+v", lerr)
		}
	}
}

func TestLKBClientProbeAndReadContracts(t *testing.T) {
	const token = "lkb_test_secret_token"
	fake := newLKBTestServer(t, func(w http.ResponseWriter, r *http.Request) {
		switch {
		case r.Method == http.MethodGet && r.URL.Path == "/openapi.json":
			writeLKBJSON(w, http.StatusOK, openLKBDocument())
		case r.Method == http.MethodGet && r.URL.Path == "/api/v1/spaces":
			writeLKBJSON(w, http.StatusOK, `{"spaces":[
				{"space_id":"s_default","name":"Default","status":"active","extra":1},
				{"space_id":"product","name":"Product docs","visibility":"public"},
				{"space_id":"","name":"invalid"}
			]}`)
		case r.Method == http.MethodGet && r.URL.Path == "/api/v1/pages":
			if got := r.URL.Query().Get("space"); got != "product" {
				t.Errorf("pages space = %q", got)
			}
			if got := r.URL.Query().Get("lang"); got != "zh" {
				t.Errorf("pages lang = %q", got)
			}
			if got := r.URL.Query().Get("limit"); got != "100" {
				t.Errorf("pages limit = %q", got)
			}
			if got := r.URL.Query().Get("cursor"); got != "next|a" {
				t.Errorf("pages cursor = %q", got)
			}
			writeLKBJSON(w, http.StatusOK, `{
				"pages": [
					{"slug":"01-overview","title":"Overview","lang":"zh","version":2,
					 "updated_at":"2026-12-01T00:00:00Z","current_revision_id":"rev_1",
					 "summary":"Intro","unknown_field":{"nested":true}},
					{"slug":"02-concepts","title":"","lang":"","summary":42}
				],
				"next_cursor": null
			}`)
		case r.Method == http.MethodGet && r.URL.Path == "/api/v1/pages/product/01-overview":
			if got := r.URL.Query().Get("lang"); got != "zh" {
				t.Errorf("page lang = %q", got)
			}
			writeLKBJSON(w, http.StatusOK, `{
				"space":"product","slug":"01-overview","lang":"zh","title":"Overview",
				"summary":"Intro","version":2,"revision_version":2,
				"current_revision_id":"rev_1","content_hash":"abc",
				"created_at":"2026-11-01T00:00:00Z","updated_at":"2026-12-01T00:00:00Z",
				"markdown":"# Overview\n\nNative **markdown** body.\n","author":"alice","html":"<h1/>"
			}`)
		case r.Method == http.MethodPost && r.URL.Path == "/api/v1/query":
			writeLKBJSON(w, http.StatusOK, `{
				"conversation_id":"conv_1","message_id":"msg_2","user_message_id":"msg_1",
				"mode":"both","rewritten_query":"rewritten question",
				"conversation_context_hash":"hash_1",
				"degraded":[{"code":"conversation_rewrite_failed"}],
				"results":{
					"query":"rewritten question","mode_requested":"auto","mode_used":"bm25",
					"lang":"zh","keyword_engine":"fts5","as_of":"2026-12-28T00:00:00Z",
					"degraded":[{"code":"dense_not_enabled","category":"evidence","capability":"dense",
						"expected_level":"L1","actual_level":"L0","reason":"not_enabled",
						"impact":"semantic candidates are not available","fallback":"keyword only"}],
					"hits":[{"chunk_id":"chk_1","doc_id":"doc_1","path":"wiki/product/zh/01-overview.md",
						"title":"Overview","line_start":3,"line_end":9,"quote":"Native **markdown** body.",
						"score":1.25,"exact_fallback":false,"extra":"ignored"}]
				},
				"answer":{
					"answer":"The body is markdown. [1]","citations":[
						{"doc_id":"doc_1","chunk_id":"chk_1","path":"wiki/product/zh/01-overview.md",
						 "line_start":3,"line_end":9,"quote":"Native **markdown** body."}
					],
					"confidence":{"score":0.82,"band":"high","basis":["citations=1","rank_margin"]},
					"conflicts":[],
					"degraded":[{"code":"llm_unavailable","category":"quality","capability":"llm",
						"reason":"unavailable","impact":"extractive answer","fallback":"extractive"}],
					"knowledge_as_of":"2026-01-02T03:04:05Z",
					"mode":"extractive","model":"default","cache_hit":false,
					"conversation_id":"conv_1","summary_kind":"dynamic","summary_source":"extractive"
				}
			}`)
		default:
			t.Errorf("unexpected LKB request: %s %s", r.Method, r.URL.RequestURI())
			http.Error(w, `{"error":"not_found","message":"unexpected"}`, http.StatusNotFound)
		}
	})

	client, lerr := newLKBClient(lkbConfig{BaseURL: fake.server.URL, Token: token})
	if lerr != nil {
		t.Fatalf("client: %+v", lerr)
	}
	ctx := context.Background()
	if err := client.probe(ctx); err != nil {
		t.Fatalf("probe: %+v", err)
	}
	spaces, err := client.listSpaces(ctx)
	if err != nil || len(spaces) != 2 {
		t.Fatalf("spaces = %+v, err = %+v", spaces, err)
	}
	if spaces[0] != (lkbSpace{SpaceID: "s_default", Name: "Default"}) ||
		spaces[1] != (lkbSpace{SpaceID: "product", Name: "Product docs"}) {
		t.Fatalf("spaces = %+v", spaces)
	}
	list, err := client.listPages(ctx, "product", "zh", "", "next|a", lkbPageListLimit)
	if err != nil {
		t.Fatalf("list pages: %+v", err)
	}
	if len(list.Pages) != 2 || list.NextCursor != "" {
		t.Fatalf("page list = %+v", list)
	}
	first := list.Pages[0]
	if first.Slug != "01-overview" || first.Title != "Overview" || first.Lang != "zh" ||
		first.Version != 2 || first.CurrentRevisionID != "rev_1" || first.Summary != "Intro" {
		t.Fatalf("first page = %+v", first)
	}
	second := list.Pages[1]
	if second.Title != "02-concepts" || second.Lang != "zh" || second.Summary != "" {
		t.Fatalf("second page defaults = %+v", second)
	}
	page, err := client.getPage(ctx, "product", "01-overview", "zh")
	if err != nil {
		t.Fatalf("get page: %+v", err)
	}
	if page.Space != "product" || page.Slug != "01-overview" || page.Lang != "zh" ||
		page.Title != "Overview" || page.Author != "alice" ||
		page.Markdown != "# Overview\n\nNative **markdown** body.\n" || page.Version != 2 {
		t.Fatalf("page = %+v", page)
	}

	result, err := client.query(ctx, lkbQueryRequest{Query: "  how to  ", Space: "product", Lang: "zh", Mode: "both"})
	if err != nil {
		t.Fatalf("query: %+v", err)
	}
	if result.Mode != "both" || result.RewrittenQuery != "rewritten question" ||
		result.ConversationID != "conv_1" || result.RequestedAction != "both" {
		t.Fatalf("query result header = %+v", result)
	}
	if result.Results == nil || len(result.Results.Hits) != 1 || result.Results.ModeUsed != "bm25" {
		t.Fatalf("query results = %+v", result.Results)
	}
	hit := result.Results.Hits[0]
	if hit.Title != "Overview" || hit.Path != "wiki/product/zh/01-overview.md" ||
		hit.LineStart != 3 || hit.LineEnd != 9 || hit.Score != 1.25 || hit.DocID != "doc_1" {
		t.Fatalf("hit = %+v", hit)
	}
	if result.Answer == nil || !result.Answer.HasAnswer || result.Answer.Answer != "The body is markdown. [1]" ||
		result.Answer.Mode != "extractive" {
		t.Fatalf("answer = %+v", result.Answer)
	}
	if !result.Answer.Confidence.Present || result.Answer.Confidence.Score != 0.82 ||
		result.Answer.Confidence.Band != "high" || len(result.Answer.Confidence.Basis) != 2 {
		t.Fatalf("confidence = %+v", result.Answer.Confidence)
	}
	if !result.Answer.HasKnowledgeAsOf || result.Answer.KnowledgeAsOf != "2026-01-02T03:04:05Z" {
		t.Fatalf("knowledge_as_of = %+v", result.Answer)
	}
	if len(result.Answer.Citations) != 1 || result.Answer.Citations[0].Path != "wiki/product/zh/01-overview.md" ||
		result.Answer.Citations[0].LineStart != 3 || result.Answer.Citations[0].LineEnd != 9 {
		t.Fatalf("citations = %+v", result.Answer.Citations)
	}
	degradedCodes := map[string]bool{}
	for _, item := range result.Degraded {
		degradedCodes[item.Code] = true
	}
	for _, want := range []string{"conversation_rewrite_failed", "dense_not_enabled", "llm_unavailable"} {
		if !degradedCodes[want] {
			t.Errorf("degraded missing %q: %+v", want, result.Degraded)
		}
	}

	// Optional empty space/lang fields are omitted and a second query call
	// still sends its own X-Request-Id.
	if _, err := client.query(ctx, lkbQueryRequest{Query: "solo question", Mode: "search"}); err != nil {
		t.Fatalf("second query: %+v", err)
	}

	requests := fake.recorded()
	if len(requests) != 6 {
		t.Fatalf("request count = %d, want 6: %+v", len(requests), requests)
	}
	seenIDs := map[string]bool{}
	for _, req := range requests {
		if req.RequestID == "" {
			t.Errorf("missing X-Request-Id on %s %s", req.Method, req.Path)
		}
		if seenIDs[req.RequestID] {
			t.Errorf("duplicate X-Request-Id %q", req.RequestID)
		}
		seenIDs[req.RequestID] = true
		if req.Auth != "Bearer "+token {
			t.Errorf("auth header on %s %s = %q", req.Method, req.Path, req.Auth)
		}
		if strings.Contains(req.RawQuery, token) || strings.Contains(string(req.Body), token) {
			t.Errorf("token leaked into URL or body on %s %s", req.Method, req.Path)
		}
		switch {
		case req.Method == http.MethodGet && (req.Path == "/openapi.json" || req.Path == "/api/v1/spaces" ||
			req.Path == "/api/v1/pages" || req.Path == "/api/v1/pages/product/01-overview"):
		case req.Method == http.MethodPost && req.Path == "/api/v1/query":
			if req.ContentType != "application/json" {
				t.Errorf("query content type = %q", req.ContentType)
			}
		default:
			t.Errorf("non-read-only or unexpected request observed: %s %s", req.Method, req.Path)
		}
	}
	var firstQuery map[string]any
	if err := json.Unmarshal(requests[4].Body, &firstQuery); err != nil {
		t.Fatalf("decode first query body: %v (%s)", err, requests[4].Body)
	}
	want := map[string]any{"query": "how to", "space": "product", "lang": "zh", "mode": "both"}
	if len(firstQuery) != len(want) {
		t.Fatalf("first query payload = %v, want %v", firstQuery, want)
	}
	for key, value := range want {
		if firstQuery[key] != value {
			t.Errorf("query payload %s = %v, want %v", key, firstQuery[key], value)
		}
	}
	var secondQuery map[string]any
	if err := json.Unmarshal(requests[5].Body, &secondQuery); err != nil {
		t.Fatalf("decode second query body: %v", err)
	}
	if _, ok := secondQuery["space"]; ok {
		t.Errorf("empty space was sent: %v", secondQuery)
	}
	if _, ok := secondQuery["lang"]; ok {
		t.Errorf("empty lang was sent: %v", secondQuery)
	}
	if secondQuery["query"] != "solo question" || secondQuery["mode"] != "search" {
		t.Errorf("second query payload = %v", secondQuery)
	}
}

func TestLKBClientOmitsAuthorizationWithoutToken(t *testing.T) {
	fake := newLKBTestServer(t, func(w http.ResponseWriter, r *http.Request) {
		writeLKBJSON(w, http.StatusOK, openLKBDocument())
	})
	client, lerr := newLKBClient(lkbConfig{BaseURL: fake.server.URL})
	if lerr != nil {
		t.Fatalf("client: %+v", lerr)
	}
	if err := client.probe(context.Background()); err != nil {
		t.Fatalf("probe: %+v", err)
	}
	reqs := fake.recorded()
	if len(reqs) != 1 || reqs[0].Auth != "" {
		t.Fatalf("requests = %+v, want one without Authorization", reqs)
	}
	if reqs[0].RequestID == "" {
		t.Fatal("missing X-Request-Id")
	}
}

func TestLKBClientDefensiveOptionalFields(t *testing.T) {
	fake := newLKBTestServer(t, func(w http.ResponseWriter, r *http.Request) {
		writeLKBJSON(w, http.StatusOK, `{
			"mode":"search",
			"degraded":["conversation_rewrite_failed"],
			"results":{"hits":[{"path":"docs/en/readme.md"}],"degraded":"not-an-array"},
			"answer":{"answer":null,"citations":"not-an-array","confidence":{},"degraded":["dense_not_enabled"],"knowledge_as_of":null}
		}`)
	})
	client, lerr := newLKBClient(lkbConfig{BaseURL: fake.server.URL})
	if lerr != nil {
		t.Fatalf("client: %+v", lerr)
	}
	result, err := client.query(context.Background(), lkbQueryRequest{Query: "q", Mode: "search"})
	if err != nil {
		t.Fatalf("query: %+v", err)
	}
	if result.Answer == nil || result.Answer.HasAnswer || result.Answer.HasKnowledgeAsOf ||
		result.Answer.Confidence.Present || len(result.Answer.Citations) != 0 {
		t.Fatalf("answer defaults = %+v", result.Answer)
	}
	if result.Results == nil || len(result.Results.Hits) != 1 || result.Results.Hits[0].Title != "docs/en/readme.md" {
		t.Fatalf("results = %+v", result.Results)
	}
	if len(result.Degraded) != 2 {
		t.Fatalf("degraded = %+v, want rewrite string + answer/dense deduped", result.Degraded)
	}
	// Empty query and invalid mode fail locally without sending a request.
	before := fake.count()
	if _, err := client.query(context.Background(), lkbQueryRequest{Query: "   ", Mode: "search"}); err == nil || err.Kind != lkbErrQueryEmpty {
		t.Fatalf("empty query error = %+v", err)
	}
	if _, err := client.query(context.Background(), lkbQueryRequest{Query: "q", Mode: "delete"}); err == nil || err.Kind != lkbErrInvalidArgument {
		t.Fatalf("invalid mode error = %+v", err)
	}
	if _, err := client.query(context.Background(), lkbQueryRequest{Query: strings.Repeat("x", lkbMaxQueryRunes+1), Mode: "search"}); err == nil || err.Kind != lkbErrQueryTooLarge {
		t.Fatalf("oversize query error = %+v", err)
	}
	if fake.count() != before {
		t.Fatalf("local validation sent requests: %d -> %d", before, fake.count())
	}
}

func TestLKBClientErrorMappingAndTokenRedaction(t *testing.T) {
	const token = "lkb_super_secret_token"
	cases := []struct {
		name       string
		status     int
		retryAfter string
		body       string
		wantKind   lkbErrorKind
		wantCode   string
		wantRetry  time.Duration
	}{
		{"400", http.StatusBadRequest, "", `{"error":"bad_request","message":"invalid query"}`, lkbErrBadRequest, "bad_request", 0},
		{"401", http.StatusUnauthorized, "", `{"error":"unauthorized","message":"rejected token ` + token + `"}`, lkbErrUnauthorized, "unauthorized", 0},
		{"403", http.StatusForbidden, "", `{"error":"forbidden","message":"space outside scope; header Bearer other_secret"}`, lkbErrForbidden, "forbidden", 0},
		{"404", http.StatusNotFound, "", `{"error":"not_found","message":"page not found"}`, lkbErrNotFound, "not_found", 0},
		{"409", http.StatusConflict, "", `{"error":"revision_conflict","message":"revision changed"}`, lkbErrConflict, "revision_conflict", 0},
		{"429", http.StatusTooManyRequests, "7", `{"error":"rate_limited","message":"slow down"}`, lkbErrRateLimited, "rate_limited", 7 * time.Second},
		{"500", http.StatusInternalServerError, "", `{"error":"internal","message":"boom"}`, lkbErrServer, "internal", 0},
		{"503", http.StatusServiceUnavailable, "2", `{"error":"queue_full","message":"busy"}`, lkbErrServer, "queue_full", 2 * time.Second},
		{"402", http.StatusPaymentRequired, "", `{"code":"payment_required","message":"balance"}`, lkbErrForbidden, "payment_required", 0},
		{"418", http.StatusTeapot, "", `not json`, lkbErrHTTP, "", 0},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			fake := newLKBTestServer(t, func(w http.ResponseWriter, r *http.Request) {
				if tc.retryAfter != "" {
					w.Header().Set("Retry-After", tc.retryAfter)
				}
				w.WriteHeader(tc.status)
				_, _ = io.WriteString(w, tc.body)
			})
			client, lerr := newLKBClient(lkbConfig{BaseURL: fake.server.URL, Token: token})
			if lerr != nil {
				t.Fatalf("client: %+v", lerr)
			}
			_, got := client.query(context.Background(), lkbQueryRequest{Query: "q", Space: "product", Lang: "en", Mode: "search"})
			if got == nil {
				t.Fatal("expected an error")
			}
			if got.Kind != tc.wantKind || got.Status != tc.status || got.Code != tc.wantCode || got.RetryAfter != tc.wantRetry {
				t.Fatalf("error = %+v, want kind=%v status=%d code=%q retry=%v", got, tc.wantKind, tc.status, tc.wantCode, tc.wantRetry)
			}
			if got.RequestID == "" {
				t.Fatal("error missing request id")
			}
			rendered := fmt.Sprintf("%+v %s", *got, got.Error())
			for _, secret := range []string{token, "other_secret"} {
				if strings.Contains(rendered, secret) || strings.Contains(got.Message, secret) || strings.Contains(got.Code, secret) {
					t.Fatalf("error leaked secret %q: %s", secret, rendered)
				}
			}
			if fake.count() != 1 {
				t.Fatalf("client retried: %d requests", fake.count())
			}
			req := fake.recorded()[0]
			if req.Method != http.MethodPost || req.Path != "/api/v1/query" {
				t.Fatalf("request = %s %s", req.Method, req.Path)
			}
			if req.Auth != "Bearer "+token {
				t.Fatalf("auth header = %q", req.Auth)
			}
			if req.RequestID == "" {
				t.Fatal("request missing X-Request-Id")
			}
		})
	}
}

func TestLKBClientTimeoutNetworkSizeInvalidAndRedirect(t *testing.T) {
	const token = "lkb_timeout_secret"

	t.Run("timeout", func(t *testing.T) {
		fake := newLKBTestServer(t, func(w http.ResponseWriter, r *http.Request) {
			select {
			case <-time.After(300 * time.Millisecond):
			case <-r.Context().Done():
			}
		})
		client, lerr := newLKBClient(lkbConfig{BaseURL: fake.server.URL, Token: token})
		if lerr != nil {
			t.Fatalf("client: %+v", lerr)
		}
		client.timeout = 30 * time.Millisecond
		start := time.Now()
		err := client.probe(context.Background())
		if err == nil || err.Kind != lkbErrTimeout {
			t.Fatalf("timeout error = %+v", err)
		}
		if time.Since(start) > time.Second {
			t.Fatalf("timeout took %v", time.Since(start))
		}
		if strings.Contains(err.Error(), token) || err.RequestID == "" {
			t.Fatalf("timeout error = %+v", err)
		}
		if fake.count() != 1 {
			t.Fatalf("timeout retried: %d requests", fake.count())
		}
	})

	t.Run("network", func(t *testing.T) {
		fake := newLKBTestServer(t, func(w http.ResponseWriter, r *http.Request) {})
		closedURL := fake.server.URL
		fake.server.Close()
		client, lerr := newLKBClient(lkbConfig{BaseURL: closedURL, Token: token})
		if lerr != nil {
			t.Fatalf("client: %+v", lerr)
		}
		_, err := client.listSpaces(context.Background())
		if err == nil || err.Kind != lkbErrNetwork {
			t.Fatalf("network error = %+v", err)
		}
		if strings.Contains(err.Error(), token) || err.RequestID == "" {
			t.Fatalf("network error = %+v", err)
		}
	})

	t.Run("response too large", func(t *testing.T) {
		fake := newLKBTestServer(t, func(w http.ResponseWriter, r *http.Request) {
			w.WriteHeader(http.StatusOK)
			_, _ = io.WriteString(w, strings.Repeat("x", 256))
		})
		client, lerr := newLKBClient(lkbConfig{BaseURL: fake.server.URL, Token: token})
		if lerr != nil {
			t.Fatalf("client: %+v", lerr)
		}
		client.maxResponseBytes = 64
		_, err := client.listSpaces(context.Background())
		if err == nil || err.Kind != lkbErrTooLarge {
			t.Fatalf("size error = %+v", err)
		}
		if strings.Contains(err.Error(), token) || err.RequestID == "" {
			t.Fatalf("size error = %+v", err)
		}
	})

	t.Run("invalid json", func(t *testing.T) {
		fake := newLKBTestServer(t, func(w http.ResponseWriter, r *http.Request) {
			w.WriteHeader(http.StatusOK)
			_, _ = io.WriteString(w, "not json")
		})
		client, lerr := newLKBClient(lkbConfig{BaseURL: fake.server.URL, Token: token})
		if lerr != nil {
			t.Fatalf("client: %+v", lerr)
		}
		_, err := client.listSpaces(context.Background())
		if err == nil || err.Kind != lkbErrInvalidResponse || err.RequestID == "" {
			t.Fatalf("invalid json error = %+v", err)
		}
	})

	t.Run("missing required response field", func(t *testing.T) {
		fake := newLKBTestServer(t, func(w http.ResponseWriter, r *http.Request) {
			writeLKBJSON(w, http.StatusOK, `{"other":"value"}`)
		})
		client, lerr := newLKBClient(lkbConfig{BaseURL: fake.server.URL})
		if lerr != nil {
			t.Fatalf("client: %+v", lerr)
		}
		if _, err := client.listPages(context.Background(), "s", "en", "", "", 10); err == nil || err.Kind != lkbErrInvalidResponse {
			t.Fatalf("list pages error = %+v", err)
		}
		if _, err := client.getPage(context.Background(), "s", "slug", "en"); err == nil || err.Kind != lkbErrInvalidResponse {
			t.Fatalf("get page error = %+v", err)
		}
	})

	t.Run("redirect not followed", func(t *testing.T) {
		var targetHits int
		target := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			targetHits++
			writeLKBJSON(w, http.StatusOK, openLKBDocument())
		}))
		defer target.Close()
		fake := newLKBTestServer(t, func(w http.ResponseWriter, r *http.Request) {
			http.Redirect(w, r, target.URL+r.URL.Path, http.StatusFound)
		})
		client, lerr := newLKBClient(lkbConfig{BaseURL: fake.server.URL, Token: token})
		if lerr != nil {
			t.Fatalf("client: %+v", lerr)
		}
		err := client.probe(context.Background())
		if err == nil {
			t.Fatal("redirect was accepted")
		}
		if targetHits != 0 {
			t.Fatalf("redirect followed to target %d times", targetHits)
		}
		if strings.Contains(err.Error(), token) {
			t.Fatalf("redirect error leaked token: %+v", err)
		}
	})
}

func TestLKBProbeCapabilityAndReadOnlyGuard(t *testing.T) {
	t.Run("missing endpoints", func(t *testing.T) {
		fake := newLKBTestServer(t, func(w http.ResponseWriter, r *http.Request) {
			writeLKBJSON(w, http.StatusOK, `{"openapi":"3.1.0","paths":{
				"/api/v1/pages":{"get":{}},
				"/api/v1/spaces":{"post":{}},
				"/api/v1/search":{"get":{}}
			}}`)
		})
		client, lerr := newLKBClient(lkbConfig{BaseURL: fake.server.URL})
		if lerr != nil {
			t.Fatalf("client: %+v", lerr)
		}
		err := client.probe(context.Background())
		if err == nil || err.Kind != lkbErrCapability {
			t.Fatalf("probe error = %+v", err)
		}
		missing := strings.Split(err.Missing, ", ")
		missingSet := map[string]bool{}
		for _, item := range missing {
			missingSet[item] = true
		}
		for _, want := range []string{"POST /api/v1/query", "GET /api/v1/pages/{space}/{slug}", "GET /api/v1/spaces"} {
			if !missingSet[want] {
				t.Errorf("missing list %q lacks %q", err.Missing, want)
			}
		}
		if missingSet["GET /api/v1/pages"] {
			t.Errorf("present endpoint reported missing: %q", err.Missing)
		}
	})

	t.Run("paths missing", func(t *testing.T) {
		fake := newLKBTestServer(t, func(w http.ResponseWriter, r *http.Request) {
			writeLKBJSON(w, http.StatusOK, `{"openapi":"3.1.0"}`)
		})
		client, lerr := newLKBClient(lkbConfig{BaseURL: fake.server.URL})
		if lerr != nil {
			t.Fatalf("client: %+v", lerr)
		}
		err := client.probe(context.Background())
		if err == nil || err.Kind != lkbErrCapability || !strings.Contains(err.Missing, "POST /api/v1/query") {
			t.Fatalf("probe error = %+v", err)
		}
	})

	t.Run("read-only endpoint guard", func(t *testing.T) {
		allowed := []struct{ method, path string }{
			{http.MethodGet, "/openapi.json"},
			{http.MethodGet, "/api/v1/spaces"},
			{http.MethodGet, "/api/v1/pages"},
			{http.MethodGet, "/api/v1/pages/product/01-overview"},
			{http.MethodPost, "/api/v1/query"},
		}
		for _, tc := range allowed {
			if !lkbReadOnlyEndpointAllowed(tc.method, tc.path) {
				t.Errorf("allowed endpoint rejected: %s %s", tc.method, tc.path)
			}
		}
		blocked := []struct{ method, path string }{
			{http.MethodDelete, "/api/v1/pages/product/01-overview"},
			{http.MethodPut, "/api/v1/pages/product/01-overview"},
			{http.MethodPatch, "/api/v1/pages/product/01-overview"},
			{http.MethodPost, "/api/v1/pages/product/01-overview"},
			{http.MethodPost, "/api/v1/spaces"},
			{http.MethodPost, "/api/v1/notes/space"},
			{http.MethodGet, "/api/v1/admin/users"},
			{http.MethodGet, "/api/v1/pages/a"},
			{http.MethodGet, "/api/v1/pages/a/b/c"},
			{http.MethodGet, "/api/v1/pages/a/b?x=1"},
		}
		for _, tc := range blocked {
			if lkbReadOnlyEndpointAllowed(tc.method, tc.path) {
				t.Errorf("non-read-only endpoint allowed: %s %s", tc.method, tc.path)
			}
		}
		fake := newLKBTestServer(t, func(w http.ResponseWriter, r *http.Request) {
			t.Errorf("blocked request reached server: %s %s", r.Method, r.URL.Path)
		})
		client, lerr := newLKBClient(lkbConfig{BaseURL: fake.server.URL})
		if lerr != nil {
			t.Fatalf("client: %+v", lerr)
		}
		if _, _, _, err := client.do(context.Background(), http.MethodDelete, "/api/v1/pages/product/01-overview", nil, nil); err == nil || err.Kind != lkbErrConfig {
			t.Fatalf("delete guard error = %+v", err)
		}
		if fake.count() != 0 {
			t.Fatalf("blocked request was sent (%d)", fake.count())
		}
	})
}

func TestLKBPageRefFromPath(t *testing.T) {
	space, lang, slug, ok := lkbPageRefFromPath("wiki/product/en/01-overview.md")
	if !ok || space != "product" || lang != "en" || slug != "01-overview" {
		t.Fatalf("ref = %q %q %q %v", space, lang, slug, ok)
	}
	space, lang, slug, ok = lkbPageRefFromPath("/wiki/s_default/zh/我的页面.md")
	if !ok || space != "s_default" || lang != "zh" || slug != "我的页面" {
		t.Fatalf("unicode ref = %q %q %q %v", space, lang, slug, ok)
	}
	for _, raw := range []string{
		"", "docs/en/03-quickstart.md", "wiki/product/en/", "wiki/product/en/a/b.md",
		"wiki/../en/a.md", "wiki/product/en/a.txt", "wiki/product/en/..md",
		"wiki/product/en/a\\b.md",
	} {
		if _, _, _, ok := lkbPageRefFromPath(raw); ok {
			t.Errorf("non-page path accepted: %q", raw)
		}
	}
}
