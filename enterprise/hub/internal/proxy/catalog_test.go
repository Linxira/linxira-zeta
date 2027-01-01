package proxy_test

import (
	"bufio"
	"context"
	"encoding/json"
	"io"
	"net/http"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/Linxira-OS/linxira-zeta/enterprise/hub/internal/policy"
)

// TestStreamingIsFlushedBeforeCompletion proves the hub does not buffer: the
// fake gateway holds its second event until the client has already read the
// first one through the hub. A buffering hub would deadlock until the timeout.
func TestStreamingIsFlushedBeforeCompletion(t *testing.T) {
	proceed := make(chan struct{})
	h := newHarness(t, nil, func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/event-stream; charset=utf-8")
		w.WriteHeader(http.StatusOK)
		flusher, ok := w.(http.Flusher)
		if !ok {
			t.Error("test gateway is not flushable")
			return
		}
		_, _ = io.WriteString(w, `data: {"type":"start","partial":{"role":"assistant","content":[]}}`+"\n\n")
		flusher.Flush()
		select {
		case <-proceed:
		case <-time.After(5 * time.Second):
			t.Error("the hub did not deliver the first event before completion")
			return
		}
		_, _ = io.WriteString(w, `data: {"type":"done","reason":"stop","message":{"usage":{"input":1,"output":1}}}`+"\n\n")
		_, _ = io.WriteString(w, "data: [DONE]\n\n")
	})

	ctx, cancel := context.WithTimeout(t.Context(), 5*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, h.Hub.URL+"/v1/pi/stream", strings.NewReader(piNativeBody))
	if err != nil {
		t.Fatalf("new request: %v", err)
	}
	req.Header.Set("Authorization", "Bearer "+validToken)
	req.Header.Set("Content-Type", "application/json")

	resp, err := h.Hub.Client().Do(req)
	if err != nil {
		t.Fatalf("stream request: %v", err)
	}
	defer resp.Body.Close()

	reader := bufio.NewReader(resp.Body)
	first, err := reader.ReadString('\n')
	if err != nil {
		t.Fatalf("read first event: %v", err)
	}
	if !strings.Contains(first, `"type":"start"`) {
		t.Fatalf("first line = %q", first)
	}
	close(proceed)
	rest, err := io.ReadAll(reader)
	if err != nil {
		t.Fatalf("read remainder: %v", err)
	}
	if !strings.Contains(string(rest), "[DONE]") {
		t.Fatalf("stream did not complete: %q", rest)
	}
	record := h.Repo.waitSettled(t, 1)[0]
	if record.Status != "settled" {
		t.Fatalf("stream settle = %+v", record)
	}
	if record.Usage.InputTokens != 1 || record.Usage.OutputTokens != 1 {
		t.Fatalf("terminal usage was not recorded: %+v", record.Usage)
	}
}

// TestClientAbortIsRecorded covers a client that disappears mid-stream.
func TestClientAbortIsRecorded(t *testing.T) {
	started := make(chan struct{})
	h := newHarness(t, nil, func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/event-stream")
		w.WriteHeader(http.StatusOK)
		flusher, _ := w.(http.Flusher)
		_, _ = io.WriteString(w, `data: {"type":"start","partial":{}}`+"\n\n")
		flusher.Flush()
		close(started)
		// Keep writing until the hub drops the connection.
		for range 100 {
			if _, err := io.WriteString(w, ": keepalive\n\n"); err != nil {
				return
			}
			flusher.Flush()
			time.Sleep(5 * time.Millisecond)
		}
	})

	ctx, cancel := context.WithCancel(t.Context())
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, h.Hub.URL+"/v1/pi/stream", strings.NewReader(piNativeBody))
	if err != nil {
		t.Fatalf("new request: %v", err)
	}
	req.Header.Set("Authorization", "Bearer "+validToken)
	req.Header.Set("Content-Type", "application/json")
	resp, err := h.Hub.Client().Do(req)
	if err != nil {
		t.Fatalf("stream request: %v", err)
	}
	<-started
	cancel()
	_ = resp.Body.Close()

	deadline := time.Now().Add(5 * time.Second)
	for time.Now().Before(deadline) {
		if h.Repo.settledCount() == 1 {
			rec := h.Repo.waitSettled(t, 1)[0]
			if rec.Status != "client_abort" || rec.ErrorClass != "client_abort" {
				t.Fatalf("settle = %s / %s", rec.Status, rec.ErrorClass)
			}
			// The upstream accepted the request before the client vanished, so
			// the request counts; no usage was observed, so no tokens do.
			if !rec.Billable || rec.Usage.Requests != 1 {
				t.Fatalf("a served-then-aborted turn was not counted: %+v", rec)
			}
			if rec.Usage.UsageStatus != "not_reported" || rec.Usage.InputTokens != 0 {
				t.Fatalf("aborted turn fabricated usage: %+v", rec.Usage)
			}
			return
		}
		time.Sleep(10 * time.Millisecond)
	}
	t.Fatal("the hub never settled the aborted request")
}

func openAICatalog() string {
	return `{"object":"list","extra":{"generator":"gateway"},` +
		`"data":[` +
		`{"id":"anthropic/claude-sonnet-4-5","object":"model","owned_by":"anthropic","display_name":"Sonnet"},` +
		`{"id":"anthropic/claude-opus-4-6","object":"model","owned_by":"anthropic","display_name":"Opus"},` +
		`{"id":"openai/gpt-5.2","object":"model","owned_by":"openai"},` +
		`{"id":"typesafe/jev-latest","object":"model","owned_by":"typesafe","kind":"judge"},` +
		`{"id":"bare-model","object":"model","owned_by":"nobody"}` +
		`]}`
}

func piNativeCatalog() string {
	return `{"models":[` +
		`{"id":"claude-sonnet-4-5","provider":"anthropic","name":"Sonnet","cost":{"input":3}},` +
		`{"id":"claude-opus-4-6","provider":"anthropic","name":"Opus"},` +
		`{"id":"gpt-5.2","provider":"openai","name":"GPT"}` +
		`]}`
}

func catalogUpstream(body string) http.HandlerFunc {
	return func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusOK)
		_, _ = io.WriteString(w, body)
	}
}

type openAICatalogDoc struct {
	Object string            `json:"object"`
	Extra  map[string]string `json:"extra"`
	Data   []struct {
		ID string `json:"id"`
	} `json:"data"`
}

func TestOpenAICatalogIsFilteredToEntitlements(t *testing.T) {
	h := newHarness(t, nil, catalogUpstream(openAICatalog()))
	resp, body := h.get(t, "/v1/models", nil)
	mustStatus(t, resp, http.StatusOK)

	upstream := h.Gateway.last(t)
	if upstream.Header.Get("Accept-Encoding") != "identity" {
		t.Fatalf("catalog accept-encoding = %q; a compressed body cannot be filtered", upstream.Header.Get("Accept-Encoding"))
	}

	var doc openAICatalogDoc
	if err := json.Unmarshal([]byte(body), &doc); err != nil {
		t.Fatalf("decode catalog: %v (body %s)", err, body)
	}
	if len(doc.Data) != 1 || doc.Data[0].ID != "anthropic/claude-sonnet-4-5" {
		t.Fatalf("catalog data = %+v", doc.Data)
	}
	if doc.Object != "list" || doc.Extra["generator"] != "gateway" {
		t.Fatalf("top-level catalog fields were lost: %+v", doc)
	}
	if !strings.Contains(body, `"display_name":"Sonnet"`) {
		t.Fatalf("row metadata was not passed through: %s", body)
	}
	if resp.Header.Get("Content-Length") != strconv.Itoa(len(body)) {
		t.Fatalf("content-length = %q, body length %d", resp.Header.Get("Content-Length"), len(body))
	}
}

func TestPiNativeCatalogIsFilteredToEntitlements(t *testing.T) {
	h := newHarness(t, nil, catalogUpstream(piNativeCatalog()))
	resp, body := h.get(t, "/v1/pi/models", nil)
	mustStatus(t, resp, http.StatusOK)

	var doc struct {
		Models []struct {
			ID       string `json:"id"`
			Provider string `json:"provider"`
		} `json:"models"`
	}
	if err := json.Unmarshal([]byte(body), &doc); err != nil {
		t.Fatalf("decode catalog: %v", err)
	}
	if len(doc.Models) != 1 {
		t.Fatalf("models = %+v", doc.Models)
	}
	if doc.Models[0].Provider != "anthropic" || doc.Models[0].ID != "claude-sonnet-4-5" {
		t.Fatalf("kept model = %+v", doc.Models[0])
	}
	if !strings.Contains(body, `"cost":{"input":3}`) {
		t.Fatalf("spec metadata was not passed through: %s", body)
	}
}

func TestCatalogHonorsNonChatGrants(t *testing.T) {
	repo := defaultRepo()
	repo.orgGrants = append(repo.orgGrants, policy.Grant{ModelPattern: "typesafe/*", ModelKind: "judge"})
	repo.teamGrants = append(repo.teamGrants, policy.Grant{ModelPattern: "typesafe/*", ModelKind: "judge"})
	h := newHarness(t, repo, catalogUpstream(openAICatalog()))

	_, body := h.get(t, "/v1/models", nil)
	if !strings.Contains(body, "typesafe/jev-latest") {
		t.Fatalf("judge model missing despite a judge grant: %s", body)
	}
	if strings.Contains(body, "openai/gpt-5.2") {
		t.Fatalf("ungranted provider leaked: %s", body)
	}
}

func TestCatalogWithNoGrantsIsEmpty(t *testing.T) {
	repo := defaultRepo()
	repo.orgGrants = nil
	repo.teamGrants = nil
	h := newHarness(t, repo, catalogUpstream(openAICatalog()))
	resp, body := h.get(t, "/v1/models", nil)
	mustStatus(t, resp, http.StatusOK)
	if !strings.Contains(body, `"data":[]`) {
		t.Fatalf("catalog = %s", body)
	}
}

func TestCatalogUpstreamErrorIsRelayed(t *testing.T) {
	h := newHarness(t, nil, func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusServiceUnavailable)
		_, _ = io.WriteString(w, `{"error":{"type":"unavailable","message":"catalog is warming"}}`)
	})
	resp, body := h.get(t, "/v1/models", nil)
	mustStatus(t, resp, http.StatusServiceUnavailable)
	if !strings.Contains(body, "catalog is warming") {
		t.Fatalf("body = %s", body)
	}
}
