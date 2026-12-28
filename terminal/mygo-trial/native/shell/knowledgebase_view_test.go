// Copyright 2026, Linxira OS contributors.
// SPDX-License-Identifier: Apache-2.0

package shell

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/egoist/mygo/ui"
)

func newKnowledgeBaseViewTestApp(t *testing.T, serverURL, token string) (*App, *ui.Tester, *kbViewState) {
	t.Helper()
	t.Setenv(lkbEnvURL, serverURL)
	t.Setenv(lkbEnvToken, token)
	t.Setenv(lkbEnvAPIToken, "")
	app := NewApp(nil)
	t.Cleanup(app.Close)
	app.applyFullConfig(map[string]any{"app:language": "en"}, "", "")
	app.Snapshot.Set(testSnapshot(KnowledgeBaseView, nil))
	app.Tabs.Set([]TabEntry{{ID: "tab-1", Name: "Work"}})
	app.Workspaces.Set([]WorkspaceEntry{{ID: "ws-1", Name: "Main", Active: true}})
	tt := ui.NewTester(app.View, 1200, 800)
	t.Cleanup(tt.Close)
	tt.Frame()
	return app, tt, app.kbState("block-1")
}

func assertKnowledgeBaseReadOnlyRequests(t *testing.T, fake *lkbTestServer, token string) {
	t.Helper()
	requests := fake.recorded()
	ids := map[string]bool{}
	for _, req := range requests {
		if req.RequestID == "" {
			t.Errorf("missing X-Request-Id on %s %s", req.Method, req.Path)
		}
		if ids[req.RequestID] {
			t.Errorf("duplicate X-Request-Id %q", req.RequestID)
		}
		ids[req.RequestID] = true
		if token != "" && req.Auth != "Bearer "+token {
			t.Errorf("Authorization on %s %s = %q", req.Method, req.Path, req.Auth)
		}
		if token != "" && (strings.Contains(req.RawQuery, token) || strings.Contains(string(req.Body), token)) {
			t.Errorf("token leaked into URL or body on %s %s", req.Method, req.Path)
		}
		switch {
		case req.Method == http.MethodGet && (req.Path == "/openapi.json" || req.Path == "/api/v1/spaces" ||
			req.Path == "/api/v1/pages"):
		case req.Method == http.MethodGet && strings.HasPrefix(req.Path, "/api/v1/pages/"):
		case req.Method == http.MethodPost && req.Path == "/api/v1/query":
		default:
			t.Errorf("unexpected non-read-only request: %s %s", req.Method, req.Path)
		}
		if strings.Contains(req.Path, "/admin") || strings.Contains(req.Path, "/notes/") {
			t.Errorf("admin/notes endpoint requested: %s %s", req.Method, req.Path)
		}
	}
}

func TestKnowledgeBaseViewRendersPagesReaderQueryAndAnswer(t *testing.T) {
	const token = "lkb_view_secret_token"
	var mu sync.Mutex
	var queries []map[string]any
	fake := newLKBTestServer(t, func(w http.ResponseWriter, r *http.Request) {
		switch {
		case r.Method == http.MethodGet && r.URL.Path == "/openapi.json":
			writeLKBJSON(w, http.StatusOK, openLKBDocument())
		case r.Method == http.MethodGet && r.URL.Path == "/api/v1/spaces":
			writeLKBJSON(w, http.StatusOK, `{"spaces":[{"space_id":"product","name":"Product docs"}]}`)
		case r.Method == http.MethodGet && r.URL.Path == "/api/v1/pages":
			q := r.URL.Query()
			if q.Get("space") != "product" || q.Get("lang") != "en" {
				t.Errorf("unexpected pages query: %s", r.URL.RawQuery)
			}
			writeLKBJSON(w, http.StatusOK, `{"pages":[
				{"slug":"01-overview","title":"Overview","lang":"en","version":2,
				 "updated_at":"2026-12-01T00:00:00Z","summary":"Intro"}
			],"next_cursor":null}`)
		case r.Method == http.MethodGet && r.URL.Path == "/api/v1/pages/product/01-overview":
			if got := r.URL.Query().Get("lang"); got != "en" {
				t.Errorf("page lang = %q", got)
			}
			writeLKBJSON(w, http.StatusOK, `{
				"space":"product","slug":"01-overview","lang":"en","title":"Overview",
				"version":2,"revision_version":2,"author":"alice",
				"updated_at":"2026-12-01T00:00:00Z",
				"markdown":"# Overview\n\nPage reader **markdown** body.\n"
			}`)
		case r.Method == http.MethodPost && r.URL.Path == "/api/v1/query":
			var body map[string]any
			raw, _ := io.ReadAll(r.Body)
			if err := json.Unmarshal(raw, &body); err != nil {
				t.Errorf("decode query body: %v (%s)", err, raw)
			}
			mu.Lock()
			queries = append(queries, body)
			mu.Unlock()
			mode, _ := body["mode"].(string)
			if mode == "answer" {
				writeLKBJSON(w, http.StatusOK, `{
					"mode":"answer","rewritten_query":"how to","degraded":[],
					"results":null,
					"answer":{
						"answer":"Native answer text [1]",
						"citations":[{"doc_id":"doc_1","chunk_id":"chk_1",
							"path":"wiki/product/en/01-overview.md","line_start":3,"line_end":9,
							"quote":"Citation quote text"}],
						"confidence":{"score":0.91,"band":"high","basis":["citations=1"]},
						"degraded":[{"code":"llm_unavailable","category":"quality","capability":"llm",
							"reason":"unavailable","impact":"extractive answer","fallback":"extractive"}],
						"knowledge_as_of":"2026-02-03T04:05:06Z","mode":"extractive"
					}
				}`)
				return
			}
			writeLKBJSON(w, http.StatusOK, `{
				"mode":"search","rewritten_query":"how to","degraded":[],
				"answer":null,
				"results":{
					"query":"how to","mode_requested":"auto","mode_used":"bm25","lang":"en",
					"degraded":[{"code":"dense_not_enabled","category":"evidence","capability":"dense",
						"reason":"not_enabled","impact":"semantic candidates are not available",
						"fallback":"keyword only"}],
					"hits":[{"doc_id":"doc_1","chunk_id":"chk_1",
						"path":"wiki/product/en/01-overview.md","title":"Overview result",
						"line_start":3,"line_end":9,"quote":"Search snippet text"}]
				}
			}`)
		default:
			t.Errorf("unexpected LKB request: %s %s", r.Method, r.URL.RequestURI())
			http.Error(w, `{"error":"not_found","message":"unexpected"}`, http.StatusNotFound)
		}
	})

	app, tt, st := newKnowledgeBaseViewTestApp(t, fake.server.URL, token)
	waitForShellTestUI(t, tt, "knowledge base connected", func() bool {
		return st.probeReadySig.Peek() && tt.HasText("Product docs") &&
			tt.HasText("Pages") && tt.HasText("Overview")
	})
	for _, want := range []string{
		"Knowledge Base", "Read-only client for Linxira Knowledge Base (LKB)",
		"Read-only", "Search", "Answer", "Refresh", "Pages",
	} {
		if !tt.HasText(want) {
			t.Errorf("Knowledge Base view missing %q; texts=%v", want, tt.Texts())
		}
	}

	// Open a page from the page list and render its Markdown.
	if err := tt.Click("Overview"); err != nil {
		t.Fatalf("click page row: %v", err)
	}
	waitForShellTestUI(t, tt, "page markdown rendered", func() bool {
		return tt.HasText("Page reader") && tt.HasText("markdown") &&
			tt.HasText("product/en/01-overview · v2") && tt.HasText("Author: alice")
	})
	if !tt.HasText("Back to results") {
		t.Fatalf("reader back control missing: %v", tt.Texts())
	}
	if err := tt.Click("Back to results"); err != nil {
		t.Fatalf("click back: %v", err)
	}
	waitForShellTestUI(t, tt, "back to empty query state", func() bool {
		return tt.HasText("Search the knowledge base")
	})

	// Search: focus the input, type, submit, and render hits + degraded.
	if err := tt.Focus("Question"); err != nil {
		t.Fatalf("focus query input: %v", err)
	}
	tt.Type("how to")
	if err := tt.Click("Search"); err != nil {
		t.Fatalf("click Search: %v", err)
	}
	waitForShellTestUI(t, tt, "search results rendered", func() bool {
		return tt.HasText("Mode: search") && tt.HasText("Retrieval: auto → bm25") &&
			tt.HasText("Overview result") && tt.HasText("wiki/product/en/01-overview.md:3-9") &&
			tt.HasText("Search snippet text") &&
			tt.HasText("dense_not_enabled — semantic candidates are not available")
	})
	mu.Lock()
	if len(queries) != 1 {
		t.Fatalf("query count = %d, want 1", len(queries))
	}
	searchPayload := queries[0]
	mu.Unlock()
	wantSearch := map[string]any{"query": "how to", "space": "product", "lang": "en", "mode": "search"}
	for key, value := range wantSearch {
		if searchPayload[key] != value {
			t.Errorf("search payload %s = %v, want %v", key, searchPayload[key], value)
		}
	}

	// Click a search result: wiki path opens the reader.
	pageBefore := countLKBPath(fake.recorded(), "/api/v1/pages/product/01-overview")
	if err := tt.Click("Overview result"); err != nil {
		t.Fatalf("click result: %v", err)
	}
	waitForShellTestUI(t, tt, "result opened reader", func() bool {
		return countLKBPath(fake.recorded(), "/api/v1/pages/product/01-overview") == pageBefore+1 &&
			tt.HasText("Page reader")
	})
	if err := tt.Click("Back to results"); err != nil {
		t.Fatalf("click back after result: %v", err)
	}
	waitForShellTestUI(t, tt, "search results restored", func() bool {
		return tt.HasText("Mode: search") && tt.HasText("Overview result")
	})

	// Answer: check mode, confidence, knowledge_as_of, degraded and citation.
	if err := tt.Click("Answer"); err != nil {
		t.Fatalf("click Answer: %v", err)
	}
	waitForShellTestUI(t, tt, "answer rendered", func() bool {
		return tt.HasText("Mode: answer") && tt.HasText("Answer mode: extractive") &&
			tt.HasText("Native answer text [1]") &&
			tt.HasText("Confidence: high · 0.91") &&
			tt.HasText("Knowledge as of: 2026-02-03T04:05:06Z") &&
			tt.HasText("llm_unavailable — extractive answer") &&
			tt.HasText("[1] wiki/product/en/01-overview.md:3-9") &&
			tt.HasText("Citation quote text")
	})
	mu.Lock()
	if len(queries) != 2 {
		t.Fatalf("query count = %d, want 2", len(queries))
	}
	answerPayload := queries[1]
	mu.Unlock()
	if answerPayload["mode"] != "answer" || answerPayload["query"] != "how to" ||
		answerPayload["space"] != "product" || answerPayload["lang"] != "en" {
		t.Fatalf("answer payload = %v", answerPayload)
	}

	// Click a citation: wiki path opens the reader again.
	pageBefore = countLKBPath(fake.recorded(), "/api/v1/pages/product/01-overview")
	if err := tt.Click("[1] wiki/product/en/01-overview.md:3-9"); err != nil {
		t.Fatalf("click citation: %v", err)
	}
	waitForShellTestUI(t, tt, "citation opened reader", func() bool {
		return countLKBPath(fake.recorded(), "/api/v1/pages/product/01-overview") == pageBefore+1 &&
			tt.HasText("Page reader")
	})

	assertKnowledgeBaseReadOnlyRequests(t, fake, token)
	allText := strings.Join(tt.Texts(), "\n")
	if strings.Contains(allText, token) {
		t.Fatalf("token echoed in UI text: %s", allText)
	}
	if app.Error.Peek() != "" {
		t.Fatalf("unexpected app error: %q", app.Error.Peek())
	}
	meta := KnowledgeBaseMeta()
	if len(meta) != 1 || meta["view"] != KnowledgeBaseView {
		t.Fatalf("KnowledgeBaseMeta = %#v", meta)
	}
}

func countLKBPath(reqs []lkbTestRequest, path string) int {
	count := 0
	for _, req := range reqs {
		if req.Method == http.MethodGet && req.Path == path {
			count++
		}
	}
	return count
}

func TestKnowledgeBaseViewSelectorsReloadPages(t *testing.T) {
	fake := newLKBTestServer(t, func(w http.ResponseWriter, r *http.Request) {
		switch {
		case r.Method == http.MethodGet && r.URL.Path == "/openapi.json":
			writeLKBJSON(w, http.StatusOK, openLKBDocument())
		case r.Method == http.MethodGet && r.URL.Path == "/api/v1/spaces":
			writeLKBJSON(w, http.StatusOK, `{"spaces":[
				{"space_id":"product","name":"Product docs"},
				{"space_id":"team","name":"Team wiki"}
			]}`)
		case r.Method == http.MethodGet && r.URL.Path == "/api/v1/pages":
			q := r.URL.Query()
			space, lang := q.Get("space"), q.Get("lang")
			title := "English page"
			switch {
			case space == "team" && lang == "zh":
				title = "团队页面"
			case space == "team":
				title = "Team page"
			case lang == "zh":
				title = "中文页面"
			}
			writeLKBJSON(w, http.StatusOK, fmt.Sprintf(
				`{"pages":[{"slug":"%s-%s","title":"%s","lang":"%s"}],"next_cursor":null}`,
				space, lang, title, lang))
		default:
			t.Errorf("unexpected LKB request: %s %s", r.Method, r.URL.RequestURI())
			http.Error(w, `{"error":"not_found","message":"unexpected"}`, http.StatusNotFound)
		}
	})
	_, tt, st := newKnowledgeBaseViewTestApp(t, fake.server.URL, "")
	waitForShellTestUI(t, tt, "initial pages loaded", func() bool {
		return tt.HasText("Product docs") && tt.HasText("English page")
	})

	// Switch content language through the Select control.
	if err := tt.Click("Language"); err != nil {
		t.Fatalf("click language selector: %v", err)
	}
	if err := tt.Click("中文"); err != nil {
		t.Fatalf("choose Chinese: %v", err)
	}
	waitForShellTestUI(t, tt, "Chinese pages loaded", func() bool {
		return st.langSel.Peek() == "zh" && tt.HasText("中文页面")
	})

	// Switch space through the Select control; watch reloads pages.
	if err := tt.Click("Space"); err != nil {
		t.Fatalf("click space selector: %v", err)
	}
	if err := tt.Click("Team wiki"); err != nil {
		t.Fatalf("choose Team wiki: %v", err)
	}
	waitForShellTestUI(t, tt, "team pages loaded", func() bool {
		return st.spaceSel.Peek() == "team" && tt.HasText("团队页面")
	})

	var sawProductZh, sawTeamZh bool
	for _, req := range fake.recorded() {
		if req.Method == http.MethodGet && req.Path == "/api/v1/pages" {
			switch req.RawQuery {
			case "lang=zh&limit=100&space=product":
				sawProductZh = true
			case "lang=zh&limit=100&space=team":
				sawTeamZh = true
			}
		}
	}
	if !sawProductZh || !sawTeamZh {
		t.Fatalf("selector page reloads missing: productZh=%v teamZh=%v requests=%+v",
			sawProductZh, sawTeamZh, fake.recorded())
	}
	assertKnowledgeBaseReadOnlyRequests(t, fake, "")
}

func TestKnowledgeBaseViewProbeErrorsFailClosed(t *testing.T) {
	t.Run("401 does not retry or echo token", func(t *testing.T) {
		const token = "lkb_probe_secret_token"
		fake := newLKBTestServer(t, func(w http.ResponseWriter, r *http.Request) {
			w.Header().Set("Retry-After", "3")
			w.WriteHeader(http.StatusUnauthorized)
			_, _ = io.WriteString(w, `{"error":"unauthorized","message":"rejected `+token+`"}`)
		})
		_, tt, st := newKnowledgeBaseViewTestApp(t, fake.server.URL, token)
		waitForShellTestUI(t, tt, "401 guidance", func() bool {
			return !st.probeErrSig.Peek().isEmpty() && tt.HasText("Authentication required")
		})
		for _, want := range []string{
			"LKB_TOKEN", "LKB_API_TOKEN", "does not retry with wider scope or anonymous access",
			"Retry", "Request ID:",
		} {
			if !tt.HasText(want) {
				t.Errorf("401 view missing %q; texts=%v", want, tt.Texts())
			}
		}
		if st.probeReadySig.Peek() {
			t.Fatal("view became ready on 401")
		}
		if fake.count() != 1 {
			t.Fatalf("401 triggered %d requests, want 1", fake.count())
		}
		allText := strings.Join(tt.Texts(), "\n")
		if strings.Contains(allText, token) || strings.Contains(st.probeErrSig.Peek().Error(), token) {
			t.Fatalf("token leaked on 401: %s", allText)
		}
		// No page/query request may follow an auth failure.
		for _, req := range fake.recorded() {
			if req.Method != http.MethodGet || req.Path != "/openapi.json" {
				t.Errorf("request after 401: %s %s", req.Method, req.Path)
			}
		}
	})

	t.Run("missing capability disables read-only fallback", func(t *testing.T) {
		fake := newLKBTestServer(t, func(w http.ResponseWriter, r *http.Request) {
			writeLKBJSON(w, http.StatusOK, `{"openapi":"3.1.0","paths":{"/api/v1/search":{"get":{}}}}`)
		})
		_, tt, st := newKnowledgeBaseViewTestApp(t, fake.server.URL, "")
		waitForShellTestUI(t, tt, "capability guidance", func() bool {
			return !st.probeErrSig.Peek().isEmpty() && tt.HasText("LKB read endpoints unavailable")
		})
		if !tt.HasText("POST /api/v1/query") || !tt.HasText("GET /api/v1/spaces") {
			t.Fatalf("missing endpoint details not shown: %v", tt.Texts())
		}
		if st.probeReadySig.Peek() || fake.count() != 1 {
			t.Fatalf("capability failure ready=%v requests=%d", st.probeReadySig.Peek(), fake.count())
		}
	})

	t.Run("unreachable server shows setup guidance", func(t *testing.T) {
		fake := newLKBTestServer(t, func(w http.ResponseWriter, r *http.Request) {})
		closedURL := fake.server.URL
		fake.server.Close()
		const token = "lkb_unreachable_secret"
		_, tt, st := newKnowledgeBaseViewTestApp(t, closedURL, token)
		waitForShellTestUI(t, tt, "network guidance", func() bool {
			return !st.probeErrSig.Peek().isEmpty() && tt.HasText("LKB is unreachable")
		})
		for _, want := range []string{closedURL, "LKB_URL", "LKB_TOKEN", "Start `lkb serve`"} {
			if !tt.HasText(want) {
				t.Errorf("network guidance missing %q; texts=%v", want, tt.Texts())
			}
		}
		if strings.Contains(strings.Join(tt.Texts(), "\n"), token) {
			t.Fatal("token leaked into unreachable error UI")
		}
	})
}

func TestKnowledgeBaseViewQueryErrorsShowActionableState(t *testing.T) {
	const token = "lkb_query_secret_token"
	var queryCount int
	var mu sync.Mutex
	fake := newLKBTestServer(t, func(w http.ResponseWriter, r *http.Request) {
		switch {
		case r.Method == http.MethodGet && r.URL.Path == "/openapi.json":
			writeLKBJSON(w, http.StatusOK, openLKBDocument())
		case r.Method == http.MethodGet && r.URL.Path == "/api/v1/spaces":
			writeLKBJSON(w, http.StatusOK, `{"spaces":[{"space_id":"product","name":"Product docs"}]}`)
		case r.Method == http.MethodGet && r.URL.Path == "/api/v1/pages":
			writeLKBJSON(w, http.StatusOK, `{"pages":[],"next_cursor":null}`)
		case r.Method == http.MethodPost && r.URL.Path == "/api/v1/query":
			mu.Lock()
			queryCount++
			mu.Unlock()
			w.Header().Set("Retry-After", "5")
			w.WriteHeader(http.StatusTooManyRequests)
			_, _ = io.WriteString(w, `{"error":"rate_limited","message":"token `+token+` hit the limit"}`)
		default:
			t.Errorf("unexpected request: %s %s", r.Method, r.URL.RequestURI())
			http.Error(w, "unexpected", http.StatusNotFound)
		}
	})
	_, tt, st := newKnowledgeBaseViewTestApp(t, fake.server.URL, token)
	waitForShellTestUI(t, tt, "view ready", func() bool {
		return st.probeReadySig.Peek() && tt.HasText("No pages in this space and language.")
	})
	if err := tt.Focus("Question"); err != nil {
		t.Fatalf("focus query: %v", err)
	}
	tt.Type("locked query")
	if err := tt.Click("Search"); err != nil {
		t.Fatalf("click Search: %v", err)
	}
	waitForShellTestUI(t, tt, "429 error rendered", func() bool {
		return !st.queryErrSig.Peek().isEmpty() && tt.HasText("Rate limited")
	})
	for _, want := range []string{
		"LKB rate limited the request (retry after 5s). Wait before trying again.",
		"Retry", "Request ID:",
	} {
		if !tt.HasText(want) {
			t.Errorf("429 view missing %q; texts=%v", want, tt.Texts())
		}
	}
	mu.Lock()
	gotQueries := queryCount
	mu.Unlock()
	if gotQueries != 1 {
		t.Fatalf("429 triggered %d query requests, want 1", gotQueries)
	}
	if strings.Contains(strings.Join(tt.Texts(), "\n"), token) {
		t.Fatal("token leaked into 429 UI")
	}
	assertKnowledgeBaseReadOnlyRequests(t, fake, token)
}

func TestKnowledgeBaseAddPanelAndCommandPalette(t *testing.T) {
	clearLKBTestEnv(t)
	fake, client, rpc := newShellRPCFake(t, func(cmd string, raw json.RawMessage) (any, error) {
		if cmd == "createblock" {
			return "block:new-1", nil
		}
		return nil, nil
	})
	app := NewApp(client)
	defer app.Close()
	attachShellRPC(app, client, rpc)
	app.applyFullConfig(map[string]any{
		"app:language":          "en",
		"app:addmenuhoverdelay": float64(0),
	}, "", "")
	app.Snapshot.Set(testSnapshot("notes", map[string]any{"title": "Scratch"}))
	app.Tabs.Set([]TabEntry{{ID: "tab-1", Name: "Work"}})
	app.Workspaces.Set([]WorkspaceEntry{{ID: "ws-1", Name: "Main", Active: true}})
	tt := ui.NewTester(app.View, 1000, 900)
	defer tt.Close()
	tt.Frame()

	openAddMenu(t, tt)
	if !tt.HasText("Knowledge Base") {
		t.Fatalf("add panel missing Knowledge Base: %v", tt.Texts())
	}
	if err := tt.Click("Knowledge Base"); err != nil {
		t.Fatalf("click Knowledge Base add item: %v", err)
	}
	waitForShellTest(t, "Knowledge Base add-panel createblock", func() bool {
		return len(fake.callsOf("createblock")) >= 1
	})
	payload := decodeCreateBlockCall(t, fake.callsOf("createblock")[0].Data)
	if view, _ := payload.BlockDef.Meta["view"].(string); view != KnowledgeBaseView {
		t.Fatalf("add-panel block view = %q, want %q", view, KnowledgeBaseView)
	}
	if _, leaked := payload.BlockDef.Meta[lkbEnvToken]; leaked {
		t.Fatalf("add-panel meta leaked token key: %#v", payload.BlockDef.Meta)
	}

	found := false
	for _, item := range app.paletteCommands() {
		if item.ID == "view.knowledgebase" {
			found = true
			if item.Title != "Knowledge Base" {
				t.Errorf("palette title = %q", item.Title)
			}
			break
		}
	}
	if !found {
		t.Fatal("command palette missing view.knowledgebase entry")
	}
	before := len(fake.callsOf("createblock"))
	app.openCommandPalette()
	app.runPaletteCommand("view.knowledgebase")
	waitForShellTest(t, "Knowledge Base palette createblock", func() bool {
		return len(fake.callsOf("createblock")) > before
	})
	payload = decodeCreateBlockCall(t, fake.callsOf("createblock")[before].Data)
	if view, _ := payload.BlockDef.Meta["view"].(string); view != KnowledgeBaseView {
		t.Fatalf("palette block view = %q, want %q", view, KnowledgeBaseView)
	}
}

func TestKnowledgeBaseQueryTimeoutViaHTTP(t *testing.T) {
	// End-to-end timeout through the fake server with the client's bounded
	// timeout: the view records timeout guidance without retrying.
	clearLKBTestEnv(t)
	fake := newLKBTestServer(t, func(w http.ResponseWriter, r *http.Request) {
		select {
		case <-time.After(250 * time.Millisecond):
		case <-r.Context().Done():
		}
	})
	client, lerr := newLKBClient(lkbConfig{BaseURL: fake.server.URL})
	if lerr != nil {
		t.Fatalf("client: %+v", lerr)
	}
	client.timeout = 25 * time.Millisecond
	_, err := client.listSpaces(context.Background())
	if err == nil || err.Kind != lkbErrTimeout {
		t.Fatalf("listSpaces timeout = %+v", err)
	}
	if fake.count() != 1 {
		t.Fatalf("timeout retried: %d requests", fake.count())
	}
}
