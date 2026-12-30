// SPDX-License-Identifier: Apache-2.0

package shell

import (
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"

	"github.com/egoist/mygo/ui"
)

type zetaCoreRequest struct {
	Method string
	Path   string
	Body   map[string]any
}

type zetaCoreTestGateway struct {
	t              *testing.T
	mu             sync.Mutex
	server         *httptest.Server
	requests       []zetaCoreRequest
	advertisePages bool
	identity       map[string]any
	webConfig      map[string]any
	webConfigErr   string
	settings       map[string]any
	settingsErr    map[string]string
	twoFA          map[string]any
	twoFAErr       map[string]string
	enrollResponse map[string]any
	channels       []map[string]any
	statuses       []map[string]any
	agents         []map[string]any
	targets        []map[string]any
	bindings       []map[string]any
	conversations  []map[string]any
	channelErr     map[string]string
	imUnsupported  bool
}

func newZetaCoreTestGateway(t *testing.T) *zetaCoreTestGateway {
	t.Helper()
	g := &zetaCoreTestGateway{
		t:              t,
		advertisePages: true,
		identity: map[string]any{
			"app":       "zeta",
			"version":   "1.5.47",
			"pid":       4242,
			"hostname":  "devbox",
			"startedAt": "2026-12-30T10:00:00Z",
		},
		webConfig: map[string]any{
			"remote": map[string]any{
				"host":           "",
				"publicUrl":      "",
				"allowPlainHttp": false,
				"tls":            map[string]any{"enabled": false},
			},
			"token": "remote-token-must-not-leak",
		},
		settings: map[string]any{
			"backend.enabled":   true,
			"backend.workspace": "/work/zeta",
		},
		settingsErr: map[string]string{},
		twoFA: map[string]any{
			"enrolled":               true,
			"required":               false,
			"pending":                false,
			"enrolledAt":             "2026-12-20T08:00:00Z",
			"recoveryCodesRemaining": 5,
			"verified":               false,
			"verifiedUntil":          nil,
			"secret":                 "totp-secret-must-not-leak",
		},
		twoFAErr: map[string]string{},
		enrollResponse: map[string]any{
			"secret":     "JBSWY3DPEHPK3PXP",
			"otpauthUrl": "otpauth://totp/Zeta:remote?secret=JBSWY3DPEHPK3PXP",
			"qrSvg":      "<svg>qr-must-not-render</svg>",
			"recoveryCodes": []string{
				"AAAA-BBBB",
				"CCCC-DDDD",
			},
			"expiresAt": "2026-12-30T10:10:00Z",
		},
		channels: []map[string]any{
			{
				"id": "work-bot", "platform": "feishu", "label": "Work Bot", "note": "Support bot",
				"enabled": true, "agentProfile": "support",
				"credentials": map[string]any{"appSecret": "secret-bot-token"},
			},
			{
				"id": "lark-ops", "platform": "telegram", "label": "Lark Ops",
				"enabled": false, "agentProfile": "support",
				"credentials": map[string]any{"botToken": "secret-bot-token"},
			},
		},
		statuses: []map[string]any{
			{
				"id": "work-bot", "platform": "feishu", "label": "Work Bot", "enabled": true,
				"configured": true, "running": true, "state": "running",
				"agentProfileId": "support", "agentProfileLabel": "Support",
				"targetDisplay": "workspace:main", "targetAvailable": true, "boundPeers": 2,
			},
			{
				"id": "lark-ops", "platform": "telegram", "label": "Lark Ops", "enabled": false,
				"configured": false, "running": false, "state": "stopped",
				"agentProfileId": "support", "agentProfileLabel": "Support",
				"targetDisplay": "workspace:main", "targetAvailable": true, "boundPeers": 0,
			},
		},
		agents: []map[string]any{
			{
				"id": "support", "label": "Support",
				"model":    map[string]any{"provider": "openai", "model": "gpt-5"},
				"location": map[string]any{"kind": "workspace", "workspace": "main"},
			},
		},
		targets: []map[string]any{
			{
				"key": "workspace:main", "targetKey": "workspace:main",
				"display": "workspace:main", "available": true, "kind": "workspace",
			},
		},
		bindings: []map[string]any{
			{
				"id": "b_0123456789abcdef", "instanceId": "work-bot", "platform": "feishu",
				"chatId": "chat-42", "agentProfileId": "support", "agentProfileLabel": "Support",
				"sessionId": "sess-1", "role": "mention", "roomDisplay": "Main only",
				"targetDisplay": "workspace:main", "targetAvailable": true,
				"targetKey": "workspace:main", "conversationName": "Support Chat",
				"conversationEntrances": 1,
			},
		},
		conversations: []map[string]any{
			{
				"id": "sess-1", "name": "Support Chat", "kind": "native",
				"attached": true, "entrances": 1,
				"targetDisplay": "workspace:main", "targetAvailable": true,
				"agentProfileId": "support", "agentProfileLabel": "Support",
				"model":     map[string]any{"provider": "openai", "model": "gpt-5"},
				"available": true,
			},
		},
		channelErr: map[string]string{},
	}
	g.server = httptest.NewServer(http.HandlerFunc(g.serveHTTP))
	t.Cleanup(g.server.Close)

	root := t.TempDir()
	registry := filepath.Join(root, "serve.json")
	data, err := json.Marshal(map[string]any{"pid": 4242, "webUrl": g.server.URL})
	if err != nil {
		t.Fatalf("encode serve registry: %v", err)
	}
	if err := os.WriteFile(registry, data, 0o600); err != nil {
		t.Fatalf("write serve registry: %v", err)
	}
	t.Setenv("ZETA_SERVE_REGISTRY", registry)
	t.Setenv("ZETA_SERVE_INSTANCE_DIR", filepath.Join(root, "serve"))
	return g
}

func (g *zetaCoreTestGateway) serveHTTP(w http.ResponseWriter, r *http.Request) {
	var body map[string]any
	if r.Body != nil {
		_ = json.NewDecoder(r.Body).Decode(&body)
	}
	g.mu.Lock()
	defer g.mu.Unlock()
	g.requests = append(g.requests, zetaCoreRequest{Method: r.Method, Path: r.URL.Path, Body: body})
	write := func(status int, value any) {
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(status)
		_ = json.NewEncoder(w).Encode(value)
	}
	fail := func(status int, message string) {
		write(status, map[string]any{"error": message})
	}

	switch {
	case r.URL.Path == "/api/server/identity" && r.Method == http.MethodGet:
		identity := make(map[string]any, len(g.identity)+2)
		for key, value := range g.identity {
			identity[key] = value
		}
		identity["webUrl"] = g.server.URL
		if g.advertisePages {
			identity["pages"] = map[string]any{
				"settings": g.server.URL + "/pages/settings/",
				"im":       g.server.URL + "/pages/im/",
				"remote":   g.server.URL + "/pages/remote/",
			}
		}
		write(http.StatusOK, identity)
	case r.URL.Path == "/api/web-config" && r.Method == http.MethodGet:
		if g.webConfigErr != "" {
			fail(http.StatusInternalServerError, g.webConfigErr)
			return
		}
		write(http.StatusOK, g.webConfig)
	case r.URL.Path == "/api/settings" && r.Method == http.MethodGet:
		rows := make([]map[string]any, 0, len(g.settings))
		for path, value := range g.settings {
			kind := "text"
			switch value.(type) {
			case bool:
				kind = "boolean"
			case string:
				kind = "text"
			}
			rows = append(rows, map[string]any{"path": path, "type": kind, "value": value})
		}
		write(http.StatusOK, map[string]any{"settings": rows})
	case r.URL.Path == "/api/settings" && r.Method == http.MethodPut:
		path, _ := body["path"].(string)
		if message := g.settingsErr[path]; message != "" {
			fail(http.StatusBadRequest, message)
			return
		}
		g.settings[path] = body["value"]
		write(http.StatusOK, map[string]any{"ok": true, "value": body["value"]})
	case r.URL.Path == "/api/auth/2fa" && r.Method == http.MethodGet:
		write(http.StatusOK, g.twoFA)
	case r.URL.Path == "/api/auth/2fa/policy" && r.Method == http.MethodPut:
		if message := g.twoFAErr["PUT /api/auth/2fa/policy"]; message != "" {
			fail(http.StatusForbidden, message)
			return
		}
		required, _ := body["required"].(bool)
		g.twoFA["required"] = required
		write(http.StatusOK, map[string]any{"ok": true, "required": required})
	case r.URL.Path == "/api/auth/2fa/enroll" && r.Method == http.MethodPost:
		if message := g.twoFAErr["POST /api/auth/2fa/enroll"]; message != "" {
			fail(http.StatusForbidden, message)
			return
		}
		g.twoFA["pending"] = true
		write(http.StatusOK, g.enrollResponse)
	case r.URL.Path == "/api/auth/2fa/confirm" && r.Method == http.MethodPost:
		if message := g.twoFAErr["POST /api/auth/2fa/confirm"]; message != "" {
			fail(http.StatusUnauthorized, message)
			return
		}
		g.twoFA["enrolled"] = true
		g.twoFA["pending"] = false
		g.twoFA["enrolledAt"] = "2026-12-30T10:01:00Z"
		write(http.StatusOK, map[string]any{"ok": true, "enrolledAt": "2026-12-30T10:01:00Z"})
	case r.URL.Path == "/api/auth/2fa/disable" && r.Method == http.MethodPost:
		if message := g.twoFAErr["POST /api/auth/2fa/disable"]; message != "" {
			fail(http.StatusForbidden, message)
			return
		}
		g.twoFA["enrolled"] = false
		g.twoFA["required"] = false
		g.twoFA["pending"] = false
		g.twoFA["enrolledAt"] = nil
		g.twoFA["recoveryCodesRemaining"] = 0
		write(http.StatusOK, map[string]any{"ok": true, "enrolled": false, "required": false})
	case g.imUnsupported && (strings.HasPrefix(r.URL.Path, "/api/channels/") || strings.HasPrefix(r.URL.Path, "/api/im/")):
		fail(http.StatusNotFound, "not found")
	case r.URL.Path == "/api/channels/instances" && r.Method == http.MethodGet:
		write(http.StatusOK, map[string]any{"instances": g.channels})
	case r.URL.Path == "/api/channels/status" && r.Method == http.MethodGet:
		write(http.StatusOK, map[string]any{"instances": g.statuses})
	case r.URL.Path == "/api/im/agents" && r.Method == http.MethodGet:
		write(http.StatusOK, map[string]any{"profiles": g.agents, "targets": g.targets})
	case r.URL.Path == "/api/im/bindings" && r.Method == http.MethodGet:
		write(http.StatusOK, map[string]any{"bindings": g.bindings})
	case r.URL.Path == "/api/im/conversations" && r.Method == http.MethodGet:
		write(http.StatusOK, map[string]any{"conversations": g.conversations})
	case strings.HasPrefix(r.URL.Path, "/api/channels/instances/") && r.Method == http.MethodPost:
		segments := strings.Split(strings.Trim(strings.TrimPrefix(r.URL.Path, "/api/channels/instances/"), "/"), "/")
		if len(segments) == 2 && (segments[1] == "enable" || segments[1] == "disable") {
			id := segments[0]
			if message := g.channelErr[id]; message != "" {
				fail(http.StatusInternalServerError, message)
				return
			}
			enable := segments[1] == "enable"
			found := false
			for _, instance := range g.channels {
				if instance["id"] == id {
					instance["enabled"] = enable
					found = true
					break
				}
			}
			if !found {
				fail(http.StatusNotFound, "Unknown instance")
				return
			}
			for _, status := range g.statuses {
				if status["id"] != id {
					continue
				}
				status["enabled"] = enable
				status["running"] = enable
				if enable {
					status["state"] = "running"
				} else {
					status["state"] = "stopped"
				}
				break
			}
			write(http.StatusOK, map[string]any{"ok": true})
			return
		}
		fail(http.StatusNotFound, "not found")
	default:
		fail(http.StatusNotFound, "not found")
	}
}

func (g *zetaCoreTestGateway) requestsOf(method, path string) []zetaCoreRequest {
	g.mu.Lock()
	defer g.mu.Unlock()
	var out []zetaCoreRequest
	for _, request := range g.requests {
		if request.Method == method && request.Path == path {
			out = append(out, request)
		}
	}
	return out
}

func (g *zetaCoreTestGateway) setGate(f func(*zetaCoreTestGateway)) {
	g.mu.Lock()
	defer g.mu.Unlock()
	f(g)
}

func newZetaCoreTestSettingsState() *settingsState {
	st := newSettingsState()
	st.loading = false
	st.settings = map[string]any{}
	st.initSignals()
	return st
}

func zetaCoreTester(t *testing.T, app *App, render func()) *ui.Tester {
	t.Helper()
	tt := ui.NewTester(func() {
		ui.Dynamic(func() {
			bindAppTestContext(app)
			_ = app.settingsRev.Get()
			_ = app.locale.Get()
			render()
		})
	}, 1100, 2400)
	t.Cleanup(tt.Close)
	return tt
}

func TestZetaCoreSettingsOfflineStateDoesNotStartServe(t *testing.T) {
	root := t.TempDir()
	registry := filepath.Join(root, "serve.json")
	t.Setenv("ZETA_SERVE_REGISTRY", registry)
	t.Setenv("ZETA_SERVE_INSTANCE_DIR", filepath.Join(root, "serve"))

	cases := []struct {
		name   string
		render func(*App, *settingsState)
		loaded func(*zetaCoreSettingsState) bool
	}{
		{
			name:   "server",
			render: func(app *App, st *settingsState) { app.renderZetaServerSettings(st) },
			loaded: func(z *zetaCoreSettingsState) bool { return z.server.loaded && !z.server.loading },
		},
		{
			name:   "2fa",
			render: func(app *App, st *settingsState) { app.renderZeta2FASettings(st) },
			loaded: func(z *zetaCoreSettingsState) bool { return z.twoFA.loaded && !z.twoFA.loading },
		},
		{
			name:   "channels",
			render: func(app *App, st *settingsState) { app.renderZetaIMSettings(st) },
			loaded: func(z *zetaCoreSettingsState) bool { return z.im.loaded && !z.im.loading },
		},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			app := NewApp(nil)
			t.Cleanup(app.Close)
			st := newZetaCoreTestSettingsState()
			tt := zetaCoreTester(t, app, func() { tc.render(app, st) })
			waitForShellTestUI(t, tt, tc.name+" offline state", func() bool {
				return st.zetaCore != nil && tc.loaded(st.zetaCore)
			})
			tt.Frame()
			for _, want := range []string{
				"Zeta Code server is offline",
				"Start `zetacode serve`",
				"Zeta Terminal never starts a server",
				"Retry",
			} {
				if !tt.HasText(want) {
					t.Errorf("%s offline state missing %q; texts=%v", tc.name, want, tt.Texts())
				}
			}
			if tt.HasText("Open Settings page") || tt.HasText("Open IM page") {
				t.Errorf("%s offline state offered page actions: %v", tc.name, tt.Texts())
			}
			if app.serveOnline() {
				t.Fatalf("%s offline state reported serve online", tc.name)
			}
		})
	}
	if _, err := os.Stat(registry); !os.IsNotExist(err) {
		t.Fatalf("offline settings created a serve registry file: %v", err)
	}
}

func TestZetaCoreSettingsNavRendersSections(t *testing.T) {
	app := NewApp(nil)
	t.Cleanup(app.Close)
	st := newZetaCoreTestSettingsState()
	tt := ui.NewTester(func() {
		bindAppTestContext(app)
		app.renderSettingsNav(st)
	}, 320, 2000)
	t.Cleanup(tt.Close)
	tt.Frame()
	for _, want := range []string{"ZETA CODE CORE", "Server", "2FA", "IM / Channels"} {
		if !tt.HasText(want) {
			t.Errorf("native settings nav missing %q; texts=%v", want, tt.Texts())
		}
	}
}

func TestZetaCoreServerStatusAndSafeSettings(t *testing.T) {
	gateway := newZetaCoreTestGateway(t)
	gateway.webConfig = map[string]any{
		"remote": map[string]any{
			"host":           "127.0.0.1",
			"publicUrl":      "",
			"allowPlainHttp": false,
			"tls":            map[string]any{"enabled": false},
		},
		"token": "super-secret-token",
	}
	app := NewApp(nil)
	t.Cleanup(app.Close)
	st := newZetaCoreTestSettingsState()
	tt := zetaCoreTester(t, app, func() { app.renderZetaServerSettings(st) })
	waitForShellTestUI(t, tt, "zeta server load", func() bool {
		z := st.zetaCore
		return z != nil && z.server.loaded && !z.server.loading
	})
	tt.Frame()
	for _, want := range []string{
		"Online", "1.5.47", "4242", "devbox", "2026-12-30T10:00:00Z",
		"Enable backend mode", "Backend default workspace", "/work/zeta",
		"Remote access", "127.0.0.1", "Open Settings page", "Open Remote page",
	} {
		if !tt.HasText(want) {
			t.Errorf("server settings missing %q; texts=%v", want, tt.Texts())
		}
	}
	for _, forbidden := range []string{"super-secret-token", "remote-token-must-not-leak"} {
		if tt.HasText(forbidden) {
			t.Errorf("server settings leaked %q; texts=%v", forbidden, tt.Texts())
		}
	}

	gateway.setGate(func(g *zetaCoreTestGateway) {
		g.settingsErr["backend.workspace"] = "workspace rejected"
	})
	st.zetaCore.server.backendWorkspaceSignal.Set("bad/path")
	app.applyZetaBackendWorkspace(st)
	waitForShellTestUI(t, tt, "workspace save error", func() bool {
		return st.zetaCore.server.busy == "" && st.zetaCore.server.actionErr != ""
	})
	tt.Frame()
	if !tt.HasText("workspace rejected") {
		t.Fatalf("workspace error not rendered; texts=%v", tt.Texts())
	}
	if got := st.zetaCore.server.backendWorkspace; got != "/work/zeta" {
		t.Fatalf("failed workspace save changed local value to %q", got)
	}
	if got := st.zetaCore.server.backendWorkspaceSignal.Peek(); got != "/work/zeta" {
		t.Fatalf("failed workspace save did not restore input: %q", got)
	}

	gateway.setGate(func(g *zetaCoreTestGateway) {
		delete(g.settingsErr, "backend.workspace")
	})
	st.zetaCore.server.backendWorkspaceSignal.Set("/work/next")
	app.applyZetaBackendWorkspace(st)
	waitForShellTestUI(t, tt, "workspace saved", func() bool {
		return st.zetaCore.server.busy == "" && st.zetaCore.server.actionErr == "" &&
			st.zetaCore.server.backendWorkspace == "/work/next"
	})
	tt.Frame()
	if !tt.HasText("Backend default workspace saved.") {
		t.Fatalf("workspace saved notice missing; texts=%v", tt.Texts())
	}

	if err := tt.Click("Enable backend mode"); err != nil {
		t.Fatalf("click Enable backend mode: %v", err)
	}
	waitForShellTestUI(t, tt, "backend toggle saved", func() bool {
		return st.zetaCore.server.busy == "" && !st.zetaCore.server.backendEnabled &&
			!st.zetaCore.server.backendEnabledSignal.Peek()
	})
	requests := gateway.requestsOf(http.MethodPut, "/api/settings")
	if len(requests) < 3 {
		t.Fatalf("PUT /api/settings calls = %d, want at least 3", len(requests))
	}
	last := requests[len(requests)-1]
	if last.Body["path"] != "backend.enabled" || last.Body["value"] != false {
		t.Fatalf("backend.enabled PUT body = %#v", last.Body)
	}
}

func TestZetaCoreTwoFactorStatusEnrollPolicyAndDisable(t *testing.T) {
	gateway := newZetaCoreTestGateway(t)
	gateway.setGate(func(g *zetaCoreTestGateway) {
		g.twoFA = map[string]any{
			"enrolled":               false,
			"required":               false,
			"pending":                false,
			"enrolledAt":             nil,
			"recoveryCodesRemaining": 0,
			"verified":               false,
			"verifiedUntil":          nil,
			"secret":                 "totp-secret-must-not-leak",
		}
	})
	app := NewApp(nil)
	t.Cleanup(app.Close)
	st := newZetaCoreTestSettingsState()
	tt := zetaCoreTester(t, app, func() { app.renderZeta2FASettings(st) })
	waitForShellTestUI(t, tt, "2fa load", func() bool {
		z := st.zetaCore
		return z != nil && z.twoFA.loaded && !z.twoFA.loading
	})
	tt.Frame()
	for _, want := range []string{
		"Two-factor authentication", "Not enrolled", "Optional", "None",
		"Require 2FA for remote writes", "Start enrollment", "Open Settings page",
	} {
		if !tt.HasText(want) {
			t.Errorf("2fa settings missing %q; texts=%v", want, tt.Texts())
		}
	}
	if tt.HasText("totp-secret-must-not-leak") {
		t.Fatal("2fa status exposed a secret field")
	}

	// Requiring 2FA before enrollment is rejected locally and never sent.
	app.setZetaTwoFAPolicy(st, true)
	tt.Frame()
	if !tt.HasText("Enroll an authenticator before requiring 2FA.") {
		t.Fatalf("unenrolled policy hint missing; texts=%v", tt.Texts())
	}
	if got := len(gateway.requestsOf(http.MethodPut, "/api/auth/2fa/policy")); got != 0 {
		t.Fatalf("policy PUT sent while unenrolled: %d", got)
	}

	if err := tt.Click("Start enrollment"); err != nil {
		t.Fatalf("click Start enrollment: %v", err)
	}
	waitForShellTestUI(t, tt, "2fa enrollment generated", func() bool {
		f := st.zetaCore.twoFA
		return f.busy == "" && f.enroll != nil
	})
	tt.Frame()
	for _, want := range []string{
		"JBSWY3DPEHPK3PXP",
		"otpauth://totp/Zeta:remote?secret=JBSWY3DPEHPK3PXP",
		"AAAA-BBBB",
		"CCCC-DDDD",
		"2026-12-30T10:10:00Z",
		"Confirm enrollment",
	} {
		if !tt.HasText(want) {
			t.Errorf("enrollment material missing %q; texts=%v", want, tt.Texts())
		}
	}
	if tt.HasText("<svg>") || tt.HasText("qr-must-not-render") {
		t.Fatalf("2fa enrollment rendered raw QR markup: %v", tt.Texts())
	}

	if err := tt.Click("Confirm enrollment"); err != nil {
		t.Fatalf("click Confirm enrollment without code: %v", err)
	}
	tt.Frame()
	if !tt.HasText("Enter the 6-digit code from the authenticator.") {
		t.Fatalf("empty confirm code error missing; texts=%v", tt.Texts())
	}

	st.zetaCore.twoFA.confirmCode.Set("123456")
	if err := tt.Click("Confirm enrollment"); err != nil {
		t.Fatalf("click Confirm enrollment: %v", err)
	}
	waitForShellTestUI(t, tt, "2fa enrollment confirmed", func() bool {
		f := st.zetaCore.twoFA
		return f.busy == "" && f.enroll == nil && f.status.Enrolled && !f.status.Pending
	})
	tt.Frame()
	if !tt.HasText("Two-factor authentication is now enrolled.") {
		t.Fatalf("enrollment notice missing; texts=%v", tt.Texts())
	}
	confirmCalls := gateway.requestsOf(http.MethodPost, "/api/auth/2fa/confirm")
	if len(confirmCalls) != 1 || confirmCalls[0].Body["code"] != "123456" {
		t.Fatalf("confirm requests = %#v", confirmCalls)
	}

	app.setZetaTwoFAPolicy(st, true)
	waitForShellTestUI(t, tt, "2fa policy saved", func() bool {
		f := st.zetaCore.twoFA
		return f.busy == "" && f.status.Required && f.notice != ""
	})
	tt.Frame()
	if !tt.HasText("Two-factor policy updated.") {
		t.Fatalf("policy notice missing; texts=%v", tt.Texts())
	}
	policyCalls := gateway.requestsOf(http.MethodPut, "/api/auth/2fa/policy")
	if len(policyCalls) != 1 || policyCalls[0].Body["required"] != true {
		t.Fatalf("policy requests = %#v", policyCalls)
	}

	if err := tt.Click("Disable 2FA"); err != nil {
		t.Fatalf("click Disable 2FA: %v", err)
	}
	tt.Frame()
	if !tt.HasText("Disable 2FA?") {
		t.Fatalf("disable confirmation missing; texts=%v", tt.Texts())
	}
	if got := len(gateway.requestsOf(http.MethodPost, "/api/auth/2fa/disable")); got != 0 {
		t.Fatalf("disable sent before confirmation: %d", got)
	}
	if err := tt.Click("Confirm disable"); err != nil {
		t.Fatalf("click Confirm disable: %v", err)
	}
	waitForShellTestUI(t, tt, "2fa disabled", func() bool {
		f := st.zetaCore.twoFA
		return f.busy == "" && !f.status.Enrolled && !f.status.Required && !f.confirmDisable
	})
	tt.Frame()
	if !tt.HasText("Two-factor authentication is disabled.") {
		t.Fatalf("disable notice missing; texts=%v", tt.Texts())
	}
}

func TestZetaCoreTwoFactorPolicyErrorRevertsSignal(t *testing.T) {
	gateway := newZetaCoreTestGateway(t)
	gateway.setGate(func(g *zetaCoreTestGateway) {
		g.twoFAErr["PUT /api/auth/2fa/policy"] = "totp_required"
	})
	app := NewApp(nil)
	t.Cleanup(app.Close)
	st := newZetaCoreTestSettingsState()
	tt := zetaCoreTester(t, app, func() { app.renderZeta2FASettings(st) })
	waitForShellTestUI(t, tt, "2fa load", func() bool {
		z := st.zetaCore
		return z != nil && z.twoFA.loaded && !z.twoFA.loading
	})
	tt.Frame()

	app.setZetaTwoFAPolicy(st, true)
	waitForShellTestUI(t, tt, "2fa policy error", func() bool {
		f := st.zetaCore.twoFA
		return f.busy == "" && f.actionErr != ""
	})
	tt.Frame()
	if !tt.HasText("totp_required") {
		t.Fatalf("2fa policy error missing; texts=%v", tt.Texts())
	}
	if st.zetaCore.twoFA.requiredSignal.Peek() {
		t.Fatal("failed 2fa policy did not revert the checkbox signal")
	}
	if st.zetaCore.twoFA.status.Required {
		t.Fatal("failed 2fa policy mutated the status")
	}
}

func TestZetaCoreIMStatusChannelToggleAndErrors(t *testing.T) {
	gateway := newZetaCoreTestGateway(t)
	gateway.setGate(func(g *zetaCoreTestGateway) {
		g.channelErr["lark-ops"] = "channel restart failed"
	})
	app := NewApp(nil)
	t.Cleanup(app.Close)
	st := newZetaCoreTestSettingsState()
	tt := zetaCoreTester(t, app, func() { app.renderZetaIMSettings(st) })
	waitForShellTestUI(t, tt, "im load", func() bool {
		z := st.zetaCore
		return z != nil && z.im.loaded && !z.im.loading
	})
	tt.Frame()
	for _, want := range []string{
		"Bot instances", "Work Bot", "feishu", "Running", "Configured",
		"Agent Profile: Support", "Target: workspace:main", "Bindings: 2",
		"Disable Work Bot", "Enable Lark Ops",
		"Support", "openai/gpt-5",
		"Chat bindings", "Support Chat", "Main only", "Role: mention",
		"Conversations", "Attached", "Available",
		"Open IM page", "Open Settings page",
	} {
		if !tt.HasText(want) {
			t.Errorf("IM settings missing %q; texts=%v", want, tt.Texts())
		}
	}
	for _, forbidden := range []string{"secret-bot-token", "sess-1"} {
		if tt.HasText(forbidden) {
			t.Errorf("IM settings leaked %q; texts=%v", forbidden, tt.Texts())
		}
	}

	if err := tt.Click("Disable Work Bot"); err != nil {
		t.Fatalf("click Disable Work Bot: %v", err)
	}
	waitForShellTestUI(t, tt, "channel disabled", func() bool {
		im := st.zetaCore.im
		return im.busy == "" && im.notice != "" && len(im.instances) == 2 && !im.instances[0].Enabled
	})
	tt.Frame()
	if !tt.HasText("Work Bot disabled. Credentials are kept.") {
		t.Fatalf("channel disable notice missing; texts=%v", tt.Texts())
	}
	disableCalls := gateway.requestsOf(http.MethodPost, "/api/channels/instances/work-bot/disable")
	if len(disableCalls) != 1 {
		t.Fatalf("disable calls = %d, want 1", len(disableCalls))
	}

	if err := tt.Click("Enable Lark Ops"); err != nil {
		t.Fatalf("click Enable Lark Ops: %v", err)
	}
	waitForShellTestUI(t, tt, "channel enable error", func() bool {
		im := st.zetaCore.im
		return im.busy == "" && im.actionErr != ""
	})
	tt.Frame()
	if !tt.HasText("channel restart failed") {
		t.Fatalf("channel action error missing; texts=%v", tt.Texts())
	}
	if st.zetaCore.im.instances[1].Enabled {
		t.Fatal("failed channel enable changed local enabled state")
	}
}

func TestZetaCoreIMUnsupportedStateAndRetry(t *testing.T) {
	gateway := newZetaCoreTestGateway(t)
	gateway.setGate(func(g *zetaCoreTestGateway) {
		g.imUnsupported = true
	})
	app := NewApp(nil)
	t.Cleanup(app.Close)
	st := newZetaCoreTestSettingsState()
	tt := zetaCoreTester(t, app, func() { app.renderZetaIMSettings(st) })
	waitForShellTestUI(t, tt, "im unsupported state", func() bool {
		z := st.zetaCore
		return z != nil && z.im.loaded && !z.im.loading
	})
	tt.Frame()
	if !tt.HasText("Could not load from the Zeta Code server:") || !tt.HasText("/api/channels/instances") {
		t.Fatalf("IM unsupported state missing; texts=%v", tt.Texts())
	}
	if st.zetaCore.im.offline {
		t.Fatal("HTTP 404 from an online server marked serve offline")
	}

	gateway.setGate(func(g *zetaCoreTestGateway) {
		g.imUnsupported = false
	})
	if err := tt.Click("Retry"); err != nil {
		t.Fatalf("click Retry: %v", err)
	}
	waitForShellTestUI(t, tt, "im retry loaded", func() bool {
		im := st.zetaCore.im
		return im.loading == false && im.err == "" && len(im.instances) == 2
	})
	tt.Frame()
	if !tt.HasText("Work Bot") {
		t.Fatalf("IM settings missing after retry; texts=%v", tt.Texts())
	}
}

func TestZetaCoreScopedPageOpenAndUnavailable(t *testing.T) {
	gateway := newZetaCoreTestGateway(t)
	app := NewApp(nil)
	t.Cleanup(app.Close)
	st := newZetaCoreTestSettingsState()
	tt := zetaCoreTester(t, app, func() { app.renderZetaIMSettings(st) })
	waitForShellTestUI(t, tt, "im load", func() bool {
		z := st.zetaCore
		return z != nil && z.im.loaded && !z.im.loading
	})
	tt.Frame()

	var opened []string
	originalOpen := openZetaCorePageURL
	openZetaCorePageURL = func(raw string) error {
		opened = append(opened, raw)
		return nil
	}
	t.Cleanup(func() { openZetaCorePageURL = originalOpen })

	if err := tt.Click("Open IM page"); err != nil {
		t.Fatalf("click Open IM page: %v", err)
	}
	tt.Frame()
	if len(opened) != 1 || !strings.HasSuffix(opened[0], "/pages/im/") {
		t.Fatalf("opened page URLs = %v", opened)
	}
	parsed, err := url.Parse(opened[0])
	if err != nil || !isLoopbackHost(parsed.Hostname()) {
		t.Fatalf("opened page URL is not loopback: %v (%v)", opened, err)
	}

	openZetaCorePageURL = func(string) error { return errors.New("browser denied") }
	if err := tt.Click("Open Settings page"); err != nil {
		t.Fatalf("click Open Settings page: %v", err)
	}
	tt.Frame()
	if !tt.HasText("browser denied") {
		t.Fatalf("page open failure missing; texts=%v", tt.Texts())
	}

	// A server without the scoped pages bundle fails closed.
	gateway.setGate(func(g *zetaCoreTestGateway) {
		g.advertisePages = false
	})
	app2 := NewApp(nil)
	t.Cleanup(app2.Close)
	st2 := newZetaCoreTestSettingsState()
	tt2 := zetaCoreTester(t, app2, func() { app2.renderZetaServerSettings(st2) })
	waitForShellTestUI(t, tt2, "server load without pages", func() bool {
		z := st2.zetaCore
		return z != nil && z.server.loaded && !z.server.loading
	})
	tt2.Frame()
	if !tt2.HasText("The running server does not advertise the scoped pages bundle.") {
		t.Fatalf("pages unavailable notice missing; texts=%v", tt2.Texts())
	}
	openCount := len(opened)
	app2.openZetaCorePage(st2, "settings")
	tt2.Frame()
	if len(opened) != openCount {
		t.Fatal("unavailable page action still opened a URL")
	}
	if st2.zetaCore.pageErr == "" {
		t.Fatal("unavailable page action did not record an error")
	}
}
