// SPDX-License-Identifier: Apache-2.0

package shell

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/egoist/mygo/ui"

	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/sysmon"
)

func TestServeRegistryCandidatesPreferOwnerAndIgnoreSecrets(t *testing.T) {
	home := t.TempDir()
	env := map[string]string{"ZETA_CONFIG_DIR": "custom-zeta"}
	getenv := func(key string) string { return env[key] }
	root := filepath.Join(home, "custom-zeta")
	if err := os.MkdirAll(filepath.Join(root, "serve"), 0o700); err != nil {
		t.Fatal(err)
	}
	write := func(name string, value any) {
		data, _ := json.Marshal(value)
		if err := os.WriteFile(filepath.Join(root, name), data, 0o600); err != nil {
			t.Fatal(err)
		}
	}
	write("serve-owner.json", map[string]any{"pid": 10, "webUrl": "http://127.0.0.1:43141", "startedAt": "2026-12-29T10:00:00Z"})
	write("serve.json", map[string]any{
		"pid": 11, "webUrl": "http://127.0.0.1:43142", "desktopOpenSecret": "must-not-leak", "startedAt": "2026-12-29T11:00:00Z",
	})
	write(filepath.Join("serve", "12.json"), map[string]any{"pid": 12, "webUrl": "http://127.0.0.1:43143", "own": true})
	write(filepath.Join("serve", "13.json"), map[string]any{"pid": 13, "webUrl": "http://127.0.0.1:43144"})

	candidates := serveRegistryCandidates(getenv, home)
	if len(candidates) != 3 {
		t.Fatalf("candidates = %+v, want 3", candidates)
	}
	if candidates[0].PID != 10 || candidates[1].PID != 11 || candidates[2].PID != 13 {
		t.Fatalf("candidate order = %+v", candidates)
	}
	for _, candidate := range candidates {
		if candidate.PID == 12 {
			t.Fatalf("own:true instance candidate must be skipped: %+v", candidate)
		}
	}
}

func TestLoopbackBaseURLRejectsRemoteAndCredentials(t *testing.T) {
	for _, raw := range []string{"http://127.0.0.1:43141/", "http://localhost:43141", "https://[::1]:43141"} {
		if _, ok := loopbackBaseURL(raw); !ok {
			t.Errorf("loopback URL %q rejected", raw)
		}
	}
	for _, raw := range []string{"http://example.com:43141", "http://user:pass@127.0.0.1:43141", "ftp://127.0.0.1", ""} {
		if _, ok := loopbackBaseURL(raw); ok {
			t.Errorf("non-loopback URL %q accepted", raw)
		}
	}
}

func TestServeDiscoveryAndCalendarAPIGet(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/api/server/identity":
			_ = json.NewEncoder(w).Encode(map[string]any{
				"app": "zeta", "version": "1.5.44", "pid": 77, "webUrl": "http://" + r.Host,
			})
		case "/api/calendar":
			if r.URL.Query().Get("cwd") == "" {
				t.Errorf("calendar request missing cwd")
			}
			_ = json.NewEncoder(w).Encode(map[string]any{
				"cwd": r.URL.Query().Get("cwd"),
				"events": []map[string]any{{
					"id": "e1", "title": "Release", "start": "2026-12-29T10:00:00Z",
					"allDay": false, "createdAt": "2026-12-01T00:00:00Z", "updatedAt": "2026-12-01T00:00:00Z",
				}},
				"warnings": []any{},
			})
		default:
			http.NotFound(w, r)
		}
	}))
	defer server.Close()

	root := t.TempDir()
	registry := filepath.Join(root, "serve.json")
	data, _ := json.Marshal(map[string]any{"pid": 77, "webUrl": server.URL})
	if err := os.WriteFile(registry, data, 0o600); err != nil {
		t.Fatal(err)
	}
	t.Setenv("ZETA_SERVE_REGISTRY", registry)
	t.Setenv("ZETA_SERVE_INSTANCE_DIR", filepath.Join(root, "serve"))

	app := NewApp(nil)
	t.Cleanup(app.Close)
	if !refreshServeDiscovery(context.Background(), app) {
		t.Fatal("serve discovery failed")
	}
	if !app.serveOnline() || app.serveBaseURL() != server.URL {
		t.Fatalf("serve state online=%v base=%q", app.serveOnline(), app.serveBaseURL())
	}
	var response calendarAPIResponse
	if err := app.serveAPIGet(context.Background(), "/api/calendar?cwd="+root, &response); err != nil {
		t.Fatalf("calendar API get: %v", err)
	}
	if len(response.Events) != 1 || response.Events[0].Title != "Release" {
		t.Fatalf("calendar response = %+v", response)
	}
}

func TestCalendarDayKeysAndUpcoming(t *testing.T) {
	loc := time.Local
	allDay, ok := parseCalendarEvent(calendarEventWire{
		ID: "all", Title: "All day", Start: "2026-12-10", End: "2026-12-12", AllDay: true,
	})
	if !ok {
		t.Fatal("all-day event rejected")
	}
	if got := calendarEventDayKeys(allDay, loc); len(got) != 2 || got[0] != "2026-12-10" || got[1] != "2026-12-11" {
		t.Fatalf("all-day keys = %v", got)
	}
	timed, ok := parseCalendarEvent(calendarEventWire{
		ID: "timed", Title: "Timed", Start: "2026-12-10T23:00:00Z", End: "2026-12-11T01:00:00Z",
	})
	if !ok {
		t.Fatal("timed event rejected")
	}
	if got := calendarEventDayKeys(timed, loc); len(got) == 0 {
		t.Fatalf("timed event has no day keys")
	}
	now := time.Date(2026, 12, 10, 0, 0, 0, 0, loc)
	upcoming := upcomingCalendarEvents([]calendarEvent{allDay, timed}, now, loc, 1)
	if len(upcoming) != 1 {
		t.Fatalf("upcoming count = %d, want 1", len(upcoming))
	}
	if _, ok := parseCalendarEvent(calendarEventWire{ID: "bad", Start: "2026-02-30"}); ok {
		t.Fatal("invalid date accepted")
	}
}

func TestBoardAndCalendarViewsRenderServerData(t *testing.T) {
	now := time.Now()
	eventStart := now.Format("2006-01-02") + "T10:00:00Z"
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/api/server/identity":
			_ = json.NewEncoder(w).Encode(map[string]any{
				"app": "zeta", "version": "1.5.44", "pid": 88, "webUrl": "http://" + r.Host,
			})
		case "/api/board":
			_ = json.NewEncoder(w).Encode(map[string]any{
				"cwd": r.URL.Query().Get("cwd"),
				"cards": []map[string]any{{
					"id": "card-1", "title": "Ship Board", "column": "todo",
					"tags": []string{"ui"}, "assignee": "agent", "body": "Render native board",
				}},
				"warnings": []any{},
			})
		case "/api/calendar":
			_ = json.NewEncoder(w).Encode(map[string]any{
				"cwd": r.URL.Query().Get("cwd"),
				"events": []map[string]any{{
					"id": "ev-1", "title": "Release day", "start": eventStart,
					"allDay": false, "createdAt": "2026-12-01T00:00:00Z", "updatedAt": "2026-12-01T00:00:00Z",
				}},
				"warnings": []any{},
			})
		default:
			http.NotFound(w, r)
		}
	}))
	defer server.Close()

	root := t.TempDir()
	registry := filepath.Join(root, "serve.json")
	data, _ := json.Marshal(map[string]any{"pid": 88, "webUrl": server.URL})
	if err := os.WriteFile(registry, data, 0o600); err != nil {
		t.Fatal(err)
	}
	t.Setenv("ZETA_SERVE_REGISTRY", registry)
	t.Setenv("ZETA_SERVE_INSTANCE_DIR", filepath.Join(root, "serve"))

	for _, tc := range []struct {
		view string
		want string
	}{
		{BoardView, "Ship Board"},
		{CalendarView, "Release day"},
	} {
		t.Run(tc.view, func(t *testing.T) {
			app := NewApp(nil)
			app.StorageDir = t.TempDir()
			t.Cleanup(app.Close)
			app.applyFullConfig(map[string]any{"app:language": "en"}, "", "")
			snap := testSnapshot(tc.view, map[string]any{"cwd": root})
			app.Snapshot.Set(snap)
			app.Tabs.Set([]TabEntry{{ID: "tab-1", Name: "Work"}})
			app.Workspaces.Set([]WorkspaceEntry{{ID: "ws-1", Name: "Main", Active: true}})
			sysinfo16InstallPerfSnapshot(app, sysmon.Snapshot{TS: now.UnixMilli()}, true)
			tt := ui.NewTester(app.View, 1200, 800)
			t.Cleanup(tt.Close)
			tt.Frame()
			waitForShellTestUI(t, tt, tc.view+" data", func() bool {
				return tt.HasText(tc.want)
			})
		})
	}
}

func TestSystemInfoCalendarShowsUpcomingServerEvents(t *testing.T) {
	now := time.Now()
	eventStart := now.Add(time.Hour).UTC().Format(time.RFC3339)
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/api/server/identity":
			_ = json.NewEncoder(w).Encode(map[string]any{
				"app": "zeta", "version": "1.5.45", "pid": 99, "webUrl": "http://" + r.Host,
			})
		case "/api/calendar":
			_ = json.NewEncoder(w).Encode(map[string]any{
				"cwd": r.URL.Query().Get("cwd"),
				"events": []map[string]any{{
					"id": "ev-sysinfo", "title": "System calendar event", "start": eventStart,
					"allDay": false, "createdAt": "2026-12-01T00:00:00Z", "updatedAt": "2026-12-01T00:00:00Z",
				}},
				"warnings": []any{},
			})
		default:
			http.NotFound(w, r)
		}
	}))
	defer server.Close()
	root := t.TempDir()
	registry := filepath.Join(root, "serve.json")
	data, _ := json.Marshal(map[string]any{"pid": 99, "webUrl": server.URL})
	if err := os.WriteFile(registry, data, 0o600); err != nil {
		t.Fatal(err)
	}
	t.Setenv("ZETA_SERVE_REGISTRY", registry)
	t.Setenv("ZETA_SERVE_INSTANCE_DIR", filepath.Join(root, "serve"))

	app := NewApp(nil)
	app.StorageDir = t.TempDir()
	sysinfo16MarkWelcomeSeen(t, app.StorageDir)
	t.Cleanup(app.Close)
	app.applyFullConfig(map[string]any{"app:language": "en"}, "", "")
	app.Snapshot.Set(testSnapshot("sysinfo", map[string]any{"cwd": root}))
	app.Tabs.Set([]TabEntry{{ID: "tab-1", Name: "Work"}})
	app.Workspaces.Set([]WorkspaceEntry{{ID: "ws-1", Name: "Main", Active: true}})
	sysinfo16InstallPerfSnapshot(app, sysmon.Snapshot{TS: now.UnixMilli()}, true)
	tt := ui.NewTesterWith(app.View, 1200, 1000, ui.TesterOptions{Now: now})
	t.Cleanup(tt.Close)
	tt.Frame()
	waitForShellTestUI(t, tt, "system info calendar event", func() bool {
		return tt.HasText("System calendar event")
	})
	if !tt.HasText("Upcoming") {
		t.Fatalf("system info upcoming section missing: %v", tt.Texts())
	}
}
