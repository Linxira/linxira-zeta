package server

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func newTestServer(ready ReadyFunc) *Server {
	return New(Config{
		PublicAddr:        "127.0.0.1:0",
		AdminAddr:         "127.0.0.1:0",
		ReadHeaderTimeout: time.Second,
		IdleTimeout:       time.Second,
		ShutdownTimeout:   time.Second,
		MaxHeaderBytes:    8192,
		MaxInflight:       16,
		Version:           "test",
	}, ready, slog.New(slog.NewTextHandler(io.Discard, nil)))
}

// Without an inference plane the public surface stays closed: the foundation
// behavior is still the safe default.
func TestPublicRoutesAreClosedWithoutAnInferencePlane(t *testing.T) {
	s := newTestServer(nil)
	for _, path := range []string{"/v1/pi/stream", "/v1/chat/completions", "/v1/models", "/v1/usage"} {
		rec := httptest.NewRecorder()
		s.publicHandler().ServeHTTP(rec, httptest.NewRequest(http.MethodPost, path, nil))
		if rec.Code != http.StatusNotFound {
			t.Fatalf("%s status = %d, want 404 when no inference plane is configured", path, rec.Code)
		}
		var body struct {
			Error struct {
				Type    string `json:"type"`
				Message string `json:"message"`
			} `json:"error"`
		}
		if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
			t.Fatalf("%s body: %v", path, err)
		}
		if body.Error.Type != "not_found" {
			t.Fatalf("%s error type = %q", path, body.Error.Type)
		}
		if rec.Header().Get("x-zeta-request-id") == "" {
			t.Fatalf("%s did not set x-zeta-request-id", path)
		}
	}
}

func TestAdminHealth(t *testing.T) {
	s := newTestServer(nil)
	rec := httptest.NewRecorder()
	s.adminHandler().ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/healthz", nil))
	if rec.Code != http.StatusOK {
		t.Fatalf("healthz status = %d", rec.Code)
	}
	if !strings.Contains(rec.Body.String(), `"ok"`) {
		t.Fatalf("healthz body = %s", rec.Body.String())
	}
}

func TestAdminReady(t *testing.T) {
	ready := true
	s := newTestServer(func(context.Context) error {
		if ready {
			return nil
		}
		return errors.New("secret database detail")
	})
	rec := httptest.NewRecorder()
	s.adminHandler().ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/readyz", nil))
	if rec.Code != http.StatusOK {
		t.Fatalf("ready status = %d, want 200", rec.Code)
	}

	ready = false
	rec = httptest.NewRecorder()
	s.adminHandler().ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/readyz", nil))
	if rec.Code != http.StatusServiceUnavailable {
		t.Fatalf("not-ready status = %d, want 503", rec.Code)
	}
	if strings.Contains(rec.Body.String(), "secret database detail") {
		t.Fatalf("readiness leaked internal detail: %s", rec.Body.String())
	}
}

func TestMetricsOnlyOnAdmin(t *testing.T) {
	s := newTestServer(nil)

	publicRec := httptest.NewRecorder()
	s.publicHandler().ServeHTTP(publicRec, httptest.NewRequest(http.MethodGet, "/metrics", nil))
	if publicRec.Code != http.StatusNotFound {
		t.Fatalf("public /metrics status = %d, want 404", publicRec.Code)
	}

	adminRec := httptest.NewRecorder()
	s.adminHandler().ServeHTTP(adminRec, httptest.NewRequest(http.MethodGet, "/metrics", nil))
	if adminRec.Code != http.StatusOK {
		t.Fatalf("admin /metrics status = %d", adminRec.Code)
	}
	body := adminRec.Body.String()
	for _, want := range []string{"zeta_hub_build_info", `version="test"`, "zeta_hub_ready", "zeta_hub_http_requests_total"} {
		if !strings.Contains(body, want) {
			t.Fatalf("/metrics missing %q", want)
		}
	}
}

func TestInflightLimitRejectsExtraWork(t *testing.T) {
	s := newTestServer(nil)
	s.inflight = make(chan struct{}, 1)
	s.inflight <- struct{}{} // occupy the only admitted slot

	rec := httptest.NewRecorder()
	s.publicHandler().ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/healthz", nil))
	if rec.Code != http.StatusServiceUnavailable {
		t.Fatalf("overloaded status = %d, want 503", rec.Code)
	}
	if rec.Header().Get("Retry-After") == "" {
		t.Fatal("overloaded response has no Retry-After")
	}
}

// recordingInference is a stub public plane.
type recordingInference struct {
	requestID string
	handler   func(w http.ResponseWriter, r *http.Request)
}

func (r *recordingInference) ServeInference(w http.ResponseWriter, req *http.Request, requestID string) {
	r.requestID = requestID
	if r.handler != nil {
		r.handler(w, req)
		return
	}
	w.WriteHeader(http.StatusOK)
}

func TestInferencePlaneReceivesTheTraceID(t *testing.T) {
	stub := &recordingInference{}
	s := New(Config{
		PublicAddr: "127.0.0.1:0", AdminAddr: "127.0.0.1:0",
		ReadHeaderTimeout: time.Second, IdleTimeout: time.Second,
		ShutdownTimeout: time.Second, MaxHeaderBytes: 8192, MaxInflight: 4, Version: "test",
		Inference: stub,
	}, nil, slog.New(slog.NewTextHandler(io.Discard, nil)))

	rec := httptest.NewRecorder()
	s.publicHandler().ServeHTTP(rec, httptest.NewRequest(http.MethodPost, "/v1/pi/stream", nil))
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d", rec.Code)
	}
	if stub.requestID == "" {
		t.Fatal("the inference plane received no trace id")
	}
	if got := rec.Header().Get("x-zeta-request-id"); got != stub.requestID {
		t.Fatalf("trace id = %q, handler saw %q", got, stub.requestID)
	}
}

// TestStreamingSurvivesTheServerWrappers proves the observing middleware and
// the in-flight limiter do not hide http.Flusher from the inference plane.
func TestStreamingSurvivesTheServerWrappers(t *testing.T) {
	proceed := make(chan struct{})
	stub := &recordingInference{handler: func(w http.ResponseWriter, _ *http.Request) {
		flusher, ok := w.(http.Flusher)
		if !ok {
			t.Error("the response writer given to inference does not flush")
			return
		}
		w.Header().Set("Content-Type", "text/event-stream")
		w.WriteHeader(http.StatusOK)
		_, _ = io.WriteString(w, "data: one\n\n")
		flusher.Flush()
		select {
		case <-proceed:
		case <-time.After(5 * time.Second):
			t.Error("first chunk was not delivered")
			return
		}
		_, _ = io.WriteString(w, "data: two\n\n")
		flusher.Flush()
	}}
	s := New(Config{
		PublicAddr: "127.0.0.1:0", AdminAddr: "127.0.0.1:0",
		ReadHeaderTimeout: time.Second, IdleTimeout: time.Second,
		ShutdownTimeout: time.Second, MaxHeaderBytes: 8192, MaxInflight: 4, Version: "test",
		Inference: stub,
	}, nil, slog.New(slog.NewTextHandler(io.Discard, nil)))

	server := httptest.NewServer(s.publicHandler())
	defer server.Close()

	ctx, cancel := context.WithTimeout(t.Context(), 5*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, server.URL+"/v1/pi/models", nil)
	if err != nil {
		t.Fatalf("new request: %v", err)
	}
	resp, err := server.Client().Do(req)
	if err != nil {
		t.Fatalf("request: %v", err)
	}
	defer resp.Body.Close()

	buf := make([]byte, 64)
	n, err := resp.Body.Read(buf)
	if err != nil {
		t.Fatalf("read first chunk: %v", err)
	}
	if !strings.Contains(string(buf[:n]), "data: one") {
		t.Fatalf("first chunk = %q", buf[:n])
	}
	close(proceed)
}
