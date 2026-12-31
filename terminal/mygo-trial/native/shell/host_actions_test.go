// SPDX-License-Identifier: Apache-2.0

package shell

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/tsp"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/wavesrv"
)

func stubHostPageOpen(t *testing.T) *[]string {
	t.Helper()
	var opened []string
	old := openHostPage
	openHostPage = func(_ *App, rawURL, title string) {
		opened = append(opened, rawURL+"|"+title)
	}
	t.Cleanup(func() { openHostPage = old })
	return &opened
}

func stubHostServeRegistry(t *testing.T, webURL string) {
	t.Helper()
	root := t.TempDir()
	registry := filepath.Join(root, "serve.json")
	if webURL != "" {
		data, err := json.Marshal(map[string]any{"pid": 77, "webUrl": webURL})
		if err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(registry, data, 0o600); err != nil {
			t.Fatal(err)
		}
	}
	t.Setenv("ZETA_SERVE_REGISTRY", registry)
	t.Setenv("ZETA_SERVE_INSTANCE_DIR", filepath.Join(root, "serve"))
}

func TestNativeTSPFeaturesAdvertiseHostActionsAndPages(t *testing.T) {
	features := nativeTSPFeatures(false, true)
	for _, want := range []string{hostFeatureActions, hostFeaturePages} {
		if !hasFeature(features, want) {
			t.Errorf("features %v missing %q", features, want)
		}
	}
}

func TestHostQueryRouterPreservesRailToggle(t *testing.T) {
	stubServePagesCLI(t, []byte("\n"), nil)
	app := NewApp(nil)
	defer app.Close()
	if app.leftRailOpen.Peek() {
		t.Fatal("rail starts open")
	}
	if !app.handleHostQuery("rail.toggle", map[string]any{"cmd": "rail.toggle", "side": "left"}) {
		t.Fatal("rail.toggle with side=left was not handled")
	}
	if !app.leftRailOpen.Peek() {
		t.Fatal("host rail command did not open the rail")
	}
	if !app.handleHostQuery("rail.toggle", map[string]any{"cmd": "rail.toggle", "side": "left", "open": false}) {
		t.Fatal("rail.toggle with open=false was not handled")
	}
	if app.leftRailOpen.Peek() {
		t.Fatal("open=false did not close the rail")
	}
	if app.handleHostQuery("sidebar.toggle", map[string]any{"cmd": "sidebar.toggle"}) {
		t.Fatal("unknown host command was reported as handled")
	}
	if app.handleHostQuery("rail.toggle", map[string]any{"cmd": "rail.toggle", "side": "right"}) {
		t.Fatal("rail.toggle for the right side was handled")
	}
	if app.leftRailOpen.Peek() {
		t.Fatal("rejected host commands changed the rail")
	}
}

func TestHostPageOpenSettingsAndHelp(t *testing.T) {
	app := NewApp(nil)
	defer app.Close()
	if app.settingsDialogOpen.Peek() || app.helpOpen.Peek() {
		t.Fatal("dialogs start open")
	}
	if !app.handleHostQuery("page.open", map[string]any{"cmd": "page.open", "page": "settings"}) {
		t.Fatal("page.open settings was not handled")
	}
	if !app.settingsDialogOpen.Peek() {
		t.Fatal("page.open settings did not open the settings sheet")
	}
	if !app.handleHostQuery("page.open", map[string]any{"cmd": "page.open", "page": " help "}) {
		t.Fatal("page.open help with surrounding spaces was not handled")
	}
	if !app.helpOpen.Peek() {
		t.Fatal("page.open help did not open the help dialog")
	}
}

func TestHostPageOpenRejectsUnknownAndMalformedPages(t *testing.T) {
	stubHostServeRegistry(t, "")
	opened := stubHostPageOpen(t)
	app := NewApp(nil)
	defer app.Close()
	cases := []struct {
		name   string
		cmd    string
		fields map[string]any
	}{
		{"unknown command", "page.close", map[string]any{"page": "settings"}},
		{"nil fields", "page.open", nil},
		{"missing page", "page.open", map[string]any{"cmd": "page.open"}},
		{"non-string page", "page.open", map[string]any{"page": 1}},
		{"array page", "page.open", map[string]any{"page": []any{"plugins"}}},
		{"empty page", "page.open", map[string]any{"page": "  "}},
		{"unknown page", "page.open", map[string]any{"page": "files"}},
		{"url page", "page.open", map[string]any{"page": "https://evil.example/pages/plugins/"}},
		{"path page", "page.open", map[string]any{"page": "/pages/plugins/"}},
		{"traversal page", "page.open", map[string]any{"page": "../plugins"}},
		{"session id page", "page.open", map[string]any{"page": "session-123"}},
		{"secret page", "page.open", map[string]any{"page": "sk-secret"}},
	}
	for _, tc := range cases {
		if app.handleHostQuery(tc.cmd, tc.fields) {
			t.Errorf("%s: host query was reported as handled", tc.name)
		}
	}
	if app.settingsDialogOpen.Peek() || app.helpOpen.Peek() || len(*opened) != 0 {
		t.Fatalf("rejected host page queries changed state: settings=%v help=%v opened=%v",
			app.settingsDialogOpen.Peek(), app.helpOpen.Peek(), *opened)
	}
}

func TestHostPageOpenIgnoresUnrelatedFields(t *testing.T) {
	stubHostServeRegistry(t, "")
	opened := stubHostPageOpen(t)
	app := NewApp(nil)
	defer app.Close()
	if !app.handleHostQuery("page.open", map[string]any{
		"cmd":     "page.open",
		"page":    "settings",
		"url":     "https://evil.example/pages/plugins/",
		"shell":   "rm -rf /",
		"session": "session-123",
		"token":   "secret",
	}) {
		t.Fatal("page.open settings with unrelated fields was not handled")
	}
	if !app.settingsDialogOpen.Peek() {
		t.Fatal("page.open settings did not open the settings sheet")
	}
	if len(*opened) != 0 {
		t.Fatalf("unrelated fields opened a URL: %v", *opened)
	}
}

func TestHostPageOpenPluginsOpensHostedPluginManagement(t *testing.T) {
	stubHostServeRegistry(t, "http://127.0.0.1:43141/")
	opened := stubHostPageOpen(t)
	app := NewApp(nil)
	defer app.Close()
	if !app.handleHostQuery("page.open", map[string]any{
		"cmd":     "page.open",
		"page":    "plugins",
		"url":     "https://evil.example/pages/plugins/",
		"shell":   "whoami",
		"session": "session-123",
		"token":   "secret",
	}) {
		t.Fatal("page.open plugins was not handled")
	}
	if len(*opened) != 1 || (*opened)[0] != "http://127.0.0.1:43141/pages/plugins/|Plugin management" {
		t.Fatalf("opened pages = %v, want hosted plugin management page", *opened)
	}
	if app.settingsDialogOpen.Peek() {
		t.Fatal("hosted plugin management page fell back to settings")
	}
}

func TestHostPageOpenPluginsFallsBackToExtensionsSettings(t *testing.T) {
	stubHostServeRegistry(t, "")
	opened := stubHostPageOpen(t)
	app := NewApp(nil)
	defer app.Close()
	if !app.handleHostQuery("page.open", map[string]any{"cmd": "page.open", "page": "plugins"}) {
		t.Fatal("page.open plugins was not handled")
	}
	if !app.settingsDialogOpen.Peek() {
		t.Fatal("offline plugin management did not open settings")
	}
	st := app.settingsStates[settingsDialogStateKey]
	if st == nil || st.section.Peek() != "terminal-extensions" {
		t.Fatalf("settings section = %v, want terminal-extensions", st)
	}
	if len(*opened) != 0 {
		t.Fatalf("offline plugin management opened a URL: %v", *opened)
	}
}

func TestHostPageOpenPluginsRejectsNonLoopbackServe(t *testing.T) {
	stubHostServeRegistry(t, "https://evil.example/")
	opened := stubHostPageOpen(t)
	app := NewApp(nil)
	defer app.Close()
	if !app.handleHostQuery("page.open", map[string]any{"cmd": "page.open", "page": "plugins"}) {
		t.Fatal("page.open plugins was not handled")
	}
	if len(*opened) != 0 {
		t.Fatalf("non-loopback serve URL was opened: %v", *opened)
	}
	if !app.settingsDialogOpen.Peek() {
		t.Fatal("non-loopback serve did not fall back to settings")
	}
}

// TestHostPageAllowlistMirrorsRegistry keeps the Terminal allowlist in step
// with the canonical PageTarget registry
// (packages/coding-agent/src/server/page-targets.ts). The list is duplicated
// because Go cannot import the server module; this test is the drift guard.
func TestHostPageAllowlistMirrorsRegistry(t *testing.T) {
	want := []string{
		hostPageHome, hostPageFactory, hostPageResume, hostPageTeam, hostPageRooms, hostPageIM,
		hostPageModels, hostPageBoard, hostPagePlugins, hostPageSettings, hostPageRemote,
		hostPageHelp, hostPageBusiness, hostPageStats,
	}
	if len(hostPageTargets) != len(want) {
		t.Fatalf("allowlist has %d targets, want %d", len(hostPageTargets), len(want))
	}
	for i, id := range want {
		if hostPageTargets[i].id != id {
			t.Fatalf("allowlist[%d] = %q, want %q", i, hostPageTargets[i].id, id)
		}
		if _, ok := hostPageTargetFor(map[string]any{"page": strings.ToUpper(id)}); !ok {
			t.Errorf("registry target %q was rejected", id)
		}
	}
	for _, id := range []string{"files", "sessions", "https://evil.example/pages/plugins/", "/pages/plugins/", "../plugins", "sk-secret"} {
		if _, ok := hostPageTargetFor(map[string]any{"page": id}); ok {
			t.Errorf("non-registry page %q was accepted", id)
		}
	}
}

func TestHostPageTargetsKeepNativeSettingsAndHelp(t *testing.T) {
	targets := map[string]hostPageTarget{}
	for _, target := range hostPageTargets {
		targets[target.id] = target
	}
	if !targets[hostPageSettings].native || !targets[hostPageHelp].native {
		t.Fatal("settings and help must stay native Terminal surfaces")
	}
	if targets[hostPagePlugins].native || targets[hostPageStats].native {
		t.Fatal("plugins and stats open hosted pages, not native sheets")
	}
}

func TestHostPageTargetsStatsIsHosted(t *testing.T) {
	// Keep the registry check above honest about the one dashboard target.
	for _, target := range hostPageTargets {
		if target.id != hostPageStats {
			continue
		}
		if target.native {
			t.Fatal("stats target must be hosted, not native")
		}
		return
	}
	t.Fatal("stats target missing from the allowlist")
}

func TestHostPageStatsTargetResolvesSameOriginDashboard(t *testing.T) {
	got, ok := hostPageURLFromBase("http://127.0.0.1:43141", hostPageStats)
	if !ok || got != "http://127.0.0.1:43141/stats/" {
		t.Fatalf("hostPageURLFromBase(stats) = %q, %v; want the same-origin dashboard", got, ok)
	}
	if mounted, ok := hostPageURLFromBase("http://localhost:43141/mount/", hostPageStats); !ok || mounted != "http://localhost:43141/mount/stats/" {
		t.Fatalf("mounted stats URL = %q, %v", mounted, ok)
	}
	if !hostPageURLAllowed("http://127.0.0.1:43141/stats", hostPageStats) {
		t.Fatal("/stats was rejected for the stats target")
	}
	if hostPageURLAllowed("http://127.0.0.1:43141/pages/stats/", hostPageStats) {
		t.Fatal("/pages/stats/ was accepted for the stats target")
	}
	if hostPageURLAllowed("http://127.0.0.1:43141/stats/", hostPagePlugins) {
		t.Fatal("the stats ingress was accepted for a page target")
	}
	if !hostPageURLAllowed("http://127.0.0.1:43141/pages/board/", hostPageBoard) {
		t.Fatal("the board page route was rejected")
	}
}

func TestHostPageOpenStatsUsesServeIngress(t *testing.T) {
	stubHostServeRegistry(t, "http://127.0.0.1:43141/")
	opened := stubHostPageOpen(t)
	app := NewApp(nil)
	defer app.Close()
	if !app.handleHostQuery("page.open", map[string]any{"cmd": "page.open", "page": "stats"}) {
		t.Fatal("page.open stats was not handled")
	}
	if len(*opened) != 1 || (*opened)[0] != "http://127.0.0.1:43141/stats/|Zeta · stats" {
		t.Fatalf("opened pages = %v, want the same-origin Stats dashboard", *opened)
	}
}

func TestHostPageOpenHostedTargetWithoutServeShowsHostUnavailable(t *testing.T) {
	stubHostServeRegistry(t, "")
	opened := stubHostPageOpen(t)
	app := NewApp(nil)
	defer app.Close()
	if !app.handleHostQuery("page.open", map[string]any{"cmd": "page.open", "page": "board"}) {
		t.Fatal("page.open board was not handled")
	}
	st := app.settingsStates[settingsDialogStateKey]
	if st == nil || st.section.Peek() != "zeta-server" {
		t.Fatalf("settings section = %v, want zeta-server (host unavailable)", st)
	}
	if len(*opened) != 0 {
		t.Fatalf("unavailable host opened a URL: %v", *opened)
	}
}

func TestHostPageURLAllowed(t *testing.T) {
	cases := []struct {
		name string
		raw  string
		page string
		want bool
	}{
		{"pages route", "http://127.0.0.1:43141/pages/plugins/", "plugins", true},
		{"pages route no slash", "http://127.0.0.1:43141/pages/plugins", "plugins", true},
		{"localized mount", "http://localhost:43141/zeta-pages/plugins/", "plugins", true},
		{"short route", "http://[::1]:43141/plugins", "plugins", true},
		{"mounted prefix", "http://127.0.0.1:43141/mount/pages/plugins/", "plugins", true},
		{"query allowed", "http://127.0.0.1:43141/pages/plugins/?cwd=x", "plugins", true},
		{"wrong page", "http://127.0.0.1:43141/pages/resume/", "plugins", false},
		{"api route", "http://127.0.0.1:43141/api/server/identity", "plugins", false},
		{"external host", "https://evil.example/pages/plugins/", "plugins", false},
		{"remote ip", "http://10.0.0.5:43141/pages/plugins/", "plugins", false},
		{"userinfo", "http://user:pass@127.0.0.1:43141/pages/plugins/", "plugins", false},
		{"non-http scheme", "ftp://127.0.0.1/pages/plugins/", "plugins", false},
		{"relative", "/pages/plugins/", "plugins", false},
		{"traversal", "http://127.0.0.1:43141/pages/plugins/../settings", "plugins", false},
		{"extra segment", "http://127.0.0.1:43141/pages/plugins/extra", "plugins", false},
	}
	for _, tc := range cases {
		if got := hostPageURLAllowed(tc.raw, tc.page); got != tc.want {
			t.Errorf("%s: hostPageURLAllowed(%q, %q) = %v, want %v", tc.name, tc.raw, tc.page, got, tc.want)
		}
	}
}

func TestHostPageURLFromBase(t *testing.T) {
	cases := []struct {
		base string
		want string
		ok   bool
	}{
		{"http://127.0.0.1:43141", "http://127.0.0.1:43141/pages/plugins/", true},
		{"http://127.0.0.1:43141/", "http://127.0.0.1:43141/pages/plugins/", true},
		{"http://localhost:43141/mount/", "http://localhost:43141/mount/pages/plugins/", true},
		{"https://evil.example", "", false},
		{"http://user:pass@127.0.0.1:43141", "", false},
		{"", "", false},
	}
	for _, tc := range cases {
		got, ok := hostPageURLFromBase(tc.base, hostPagePlugins)
		if ok != tc.ok || got != tc.want {
			t.Errorf("hostPageURLFromBase(%q) = %q, %v; want %q, %v", tc.base, got, ok, tc.want, tc.ok)
		}
	}
}

func TestHostPageOpenPluginsFocusesExistingBlock(t *testing.T) {
	stubHostServeRegistry(t, "http://127.0.0.1:43141/")
	opened := stubHostPageOpen(t)
	app := NewApp(nil)
	defer app.Close()
	snap := &wavesrv.Snapshot{
		WorkspaceID: "ws-1", TabID: "tab-1", WindowID: "win-1",
		Layout: &wavesrv.LayoutState{
			RootNode: &wavesrv.LayoutNode{
				ID: "root", FlexDirection: "row", Size: 10,
				Children: []*wavesrv.LayoutNode{
					{ID: "leaf-term", FlexDirection: "row", Size: 10, Data: &wavesrv.LayoutData{BlockID: "block-term"}},
					{ID: "leaf-web", FlexDirection: "row", Size: 10, Data: &wavesrv.LayoutData{BlockID: "block-web"}},
				},
			},
			FocusedNodeID: "leaf-term",
		},
		Blocks: map[string]*wavesrv.Block{
			"block-term": {OID: "block-term", Meta: map[string]any{"view": "term"}},
			"block-web":  {OID: "block-web", Meta: map[string]any{"view": "web", "url": "http://127.0.0.1:43141/pages/plugins"}},
		},
	}
	app.Snapshot.Set(snap)
	if !app.handleHostQuery("page.open", map[string]any{"cmd": "page.open", "page": "plugins"}) {
		t.Fatal("page.open plugins was not handled")
	}
	if app.focusedNode.Peek() != "leaf-web" {
		t.Fatalf("focused node = %q, want leaf-web", app.focusedNode.Peek())
	}
	if len(*opened) != 0 {
		t.Fatalf("existing plugin page block was duplicated: %v", *opened)
	}
}

func TestHostQueryRouterWiredIntoNativeTSPHostWithoutReply(t *testing.T) {
	stubServePagesCLI(t, []byte("\n"), nil)
	app := NewApp(nil)
	defer app.Close()
	var sent []string
	host := tsp.NewHost(tsp.HostOptions{
		Send:        func(data string) { sent = append(sent, data) },
		OnHostQuery: app.handleHostQuery,
	})
	defer host.Dispose()

	acceptTSP(t, host, "q", map[string]any{"q": "host", "cmd": "page.open", "page": "settings"})
	if !app.settingsDialogOpen.Peek() {
		t.Fatal("host query router did not open settings")
	}
	if len(sent) != 0 {
		t.Fatalf("host page command produced a reply: %q", sent)
	}
	acceptTSP(t, host, "q", map[string]any{"q": "host", "cmd": "page.open", "page": "https://evil.example/"})
	if len(sent) != 0 {
		t.Fatalf("malformed host page command produced a reply: %q", sent)
	}
	acceptTSP(t, host, "q", map[string]any{"q": "host", "cmd": "rail.toggle", "side": "left"})
	if !app.leftRailOpen.Peek() {
		t.Fatal("host query router did not toggle the left rail")
	}
	if len(sent) != 0 {
		t.Fatalf("host rail command produced a reply: %q", sent)
	}
}

func TestNewTerminalTransportWiresHostActionRouter(t *testing.T) {
	srv, _ := newTermRPCFake(t)
	app := newShellTestApp(t, srv.URL)
	rpc := dialTermRPC(t, srv.URL)
	defer rpc.Close()
	app.mu.Lock()
	app.rpc = rpc
	app.mu.Unlock()

	snap := testSnapshot("term", map[string]any{"title": "Terminal", "view": "term"})
	host, _, conn, err := app.newTerminalTransport(snap.Blocks["block-1"], true)
	if err != nil {
		t.Fatalf("newTerminalTransport: %v", err)
	}
	defer conn.Close()
	host.Accept([]byte(tsp.EncodeTsp("q", `{"q":"host","cmd":"page.open","page":"help"}`, nil)))
	if !app.helpOpen.Peek() {
		t.Fatal("newTerminalTransport did not wire the host action router")
	}
}
