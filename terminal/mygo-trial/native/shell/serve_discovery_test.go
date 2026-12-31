// SPDX-License-Identifier: Apache-2.0

package shell

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"
)

func TestProbeServeCandidatesReturnsFirstHealthyInstance(t *testing.T) {
	writeIdentity := func(w http.ResponseWriter, webURL string) {
		_ = json.NewEncoder(w).Encode(map[string]any{
			"app":       "zeta",
			"version":   "1.5.48",
			"pid":       42,
			"startedAt": "2026-12-31T00:00:00Z",
			"webUrl":    webURL,
		})
	}
	var fast *httptest.Server
	fast = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		writeIdentity(w, fast.URL)
	}))
	defer fast.Close()
	var slow *httptest.Server
	slow = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		time.Sleep(1200 * time.Millisecond)
		writeIdentity(w, slow.URL)
	}))
	defer slow.Close()

	candidates := []serveRegistration{
		{PID: 1, WebURL: slow.URL},
		{PID: 2, WebURL: fast.URL},
		{PID: 3, WebURL: fast.URL}, // duplicate must not cost a second probe
	}
	started := time.Now()
	hit, ok := probeServeCandidates(t.Context(), candidates)
	elapsed := time.Since(started)
	if !ok {
		t.Fatal("no healthy serve candidate found")
	}
	if hit.identity.PID != 42 {
		t.Fatalf("identity pid = %d", hit.identity.PID)
	}
	if elapsed > 900*time.Millisecond {
		t.Fatalf("discovery waited for the slow candidate: %s", elapsed)
	}
}

func TestProbeServeCandidatesRejectsNonZetaIdentity(t *testing.T) {
	foreign := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = w.Write([]byte(`{"app":"other","version":"1","pid":1,"startedAt":"2026-12-31T00:00:00Z"}`))
	}))
	defer foreign.Close()
	if _, ok := probeServeCandidates(t.Context(), []serveRegistration{{PID: 1, WebURL: foreign.URL}}); ok {
		t.Fatal("foreign identity was accepted as a serve")
	}
}
