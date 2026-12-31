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

func TestPublicInferenceRoutesAreAbsent(t *testing.T) {
	s := newTestServer(nil)
	for _, path := range []string{"/v1/pi/stream", "/v1/chat/completions", "/v1/models", "/v1/usage"} {
		rec := httptest.NewRecorder()
		s.publicHandler().ServeHTTP(rec, httptest.NewRequest(http.MethodPost, path, nil))
		if rec.Code != http.StatusNotFound {
			t.Fatalf("%s status = %d, want 404 in the foundation slice", path, rec.Code)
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
