// SPDX-License-Identifier: Apache-2.0

package shell

import (
	"encoding/json"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"

	"github.com/egoist/mygo"
	"github.com/egoist/mygo/ui"

	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/panels"
)

func writeShellTestHTML(t *testing.T, name, source string) string {
	t.Helper()
	path := filepath.Join(t.TempDir(), name)
	if err := os.WriteFile(path, []byte(source), 0o600); err != nil {
		t.Fatal(err)
	}
	return path
}

func TestNativeShellHTMLPreviewHeadlessFallback(t *testing.T) {
	dir := t.TempDir()
	htmlPath := filepath.Join(dir, "page.html")
	source := "<!doctype html><html><body><h1>Rendered Heading</h1><script>alert(1)</script></body></html>"
	if err := os.WriteFile(htmlPath, []byte(source), 0o600); err != nil {
		t.Fatal(err)
	}
	app := NewApp(nil)
	app.HomeDir = dir
	app.Snapshot.Set(testSnapshot("preview", map[string]any{"file": htmlPath}))
	app.Tabs.Set([]TabEntry{{ID: "tab-1", Name: "Work"}})
	app.Workspaces.Set([]WorkspaceEntry{{ID: "ws-1", Name: "Main", Active: true}})
	tt := ui.NewTester(app.View, 1000, 700)
	defer tt.Close()
	defer app.Close()
	if !tt.HasExactText("page.html") {
		t.Fatalf("HTML preview header missing file name: %v", tt.Texts())
	}
	if _, ok := tt.Find("Parent folder"); !ok {
		t.Fatal("HTML preview parent-folder action missing")
	}
	if !tt.HasText("HTML preview is unavailable in this environment.") {
		t.Fatalf("headless HTML fallback missing: %v", tt.Texts())
	}
	if !tt.HasText("The native HTML preview requires the system WebView.") {
		t.Fatalf("headless HTML fallback hint missing: %v", tt.Texts())
	}
	joined := strings.Join(tt.Texts(), " ")
	for _, raw := range []string{"Rendered Heading", "<h1>", "<script"} {
		if strings.Contains(joined, raw) {
			t.Fatalf("HTML source rendered as text: %v", tt.Texts())
		}
	}
	if model := app.previews["block-1|"+filepath.Clean(htmlPath)]; model == nil || model.Kind != panels.PreviewHTML || model.Text != "" {
		t.Fatalf("HTML preview model = %+v", model)
	}
	if len(app.htmlPreviews) != 0 {
		t.Fatalf("headless HTML preview created WebView state: %+v", app.htmlPreviews)
	}

	htmPath := filepath.Join(dir, "second.htm")
	if err := os.WriteFile(htmPath, []byte("<html><body>htm</body></html>"), 0o600); err != nil {
		t.Fatal(err)
	}
	app.Snapshot.Set(testSnapshot("preview", map[string]any{"file": htmPath}))
	tt.Frame()
	if !tt.HasExactText("second.htm") || !tt.HasText("HTML preview is unavailable in this environment.") {
		t.Fatalf(".htm preview did not route to native HTML preview: %v", tt.Texts())
	}

	// Chinese localization of the same fallback.
	app.applyFullConfig(map[string]any{"app:language": "zh-CN"}, "", "")
	tt.Frame()
	if !tt.HasText("当前环境无法预览 HTML。") {
		t.Fatalf("localized headless HTML fallback missing: %v", tt.Texts())
	}
	if !tt.HasText("原生 HTML 预览需要系统 WebView。") {
		t.Fatalf("localized headless HTML fallback hint missing: %v", tt.Texts())
	}
}

func TestNativeShellHTMLPreviewRemoteHintUnchanged(t *testing.T) {
	app := NewApp(nil)
	app.HomeDir = t.TempDir()
	snap := testSnapshot("preview", map[string]any{
		"file": "/remote/project/page.html", "connection": "ssh:box",
	})
	app.Snapshot.Set(snap)
	app.Tabs.Set([]TabEntry{{ID: "tab-1", Name: "Work"}})
	app.Workspaces.Set([]WorkspaceEntry{{ID: "ws-1", Name: "Main", Active: true}})
	tt := ui.NewTester(app.View, 1000, 700)
	defer tt.Close()
	defer app.Close()
	if !tt.HasText("Remote preview") || !tt.HasText("Open remote files in the connected terminal or IDE.") {
		t.Fatalf("remote HTML preview hint changed: %v", tt.Texts())
	}
	if tt.HasText("HTML preview is unavailable in this environment.") {
		t.Fatalf("remote HTML fell into local HTML preview: %v", tt.Texts())
	}
	if len(app.htmlPreviews) != 0 {
		t.Fatalf("remote HTML created local WebView state")
	}
}

func TestNativeShellHTMLPreviewMissingFile(t *testing.T) {
	app := NewApp(nil)
	app.HomeDir = t.TempDir()
	missing := filepath.Join(app.HomeDir, "missing.html")
	app.Snapshot.Set(testSnapshot("preview", map[string]any{"file": missing}))
	app.Tabs.Set([]TabEntry{{ID: "tab-1", Name: "Work"}})
	app.Workspaces.Set([]WorkspaceEntry{{ID: "ws-1", Name: "Main", Active: true}})
	tt := ui.NewTester(app.View, 1000, 700)
	defer tt.Close()
	defer app.Close()
	if !tt.HasText("Cannot preview file") || !tt.HasText(missing) {
		t.Fatalf("missing HTML error state = %v", tt.Texts())
	}
	if len(app.htmlPreviews) != 0 {
		t.Fatalf("missing HTML preview created WebView state")
	}
}

func TestHTMLPreviewStateCloseAndPruneLifecycle(t *testing.T) {
	htmlPath := writeShellTestHTML(t, "state.html", "<html><body>state</body></html>")

	newState := func(t *testing.T, blockID, tabID, path string) (*htmlPreviewState, *int) {
		t.Helper()
		destroyed := 0
		return &htmlPreviewState{
			blockID: blockID,
			tabID:   tabID,
			path:    filepath.Clean(path),
			fileURL: htmlFileURL(path),
			native:  &ui.TestWebView{},
			destroy: func() { destroyed++ },
		}, &destroyed
	}

	t.Run("close releases webview", func(t *testing.T) {
		app := NewApp(nil)
		state, destroyed := newState(t, "block-1", "tab-1", htmlPath)
		app.htmlPreviews["block-1"] = state
		app.closeHTMLPreview("block-1")
		if *destroyed != 1 {
			t.Fatalf("webview destroy calls = %d, want 1", *destroyed)
		}
		if len(app.htmlPreviews) != 0 {
			t.Fatalf("html preview state not removed: %v", app.htmlPreviews)
		}
		if state.native != nil || state.fileURL != "" {
			t.Fatalf("closed state kept resources: %+v", state)
		}
		// Closing again is safe and does not double-destroy.
		app.closeHTMLPreview("block-1")
		if *destroyed != 1 {
			t.Fatalf("webview destroy calls after second close = %d, want 1", *destroyed)
		}
	})

	t.Run("reuse closes previous state", func(t *testing.T) {
		app := NewApp(nil)
		stateA, destroyedA := newState(t, "block-1", "tab-1", htmlPath)
		app.htmlPreviews["block-1"] = stateA
		other := writeShellTestHTML(t, "other.html", "<html><body>other</body></html>")
		app.HomeDir = filepath.Dir(other)
		// A Tester has no window, so rendering the new HTML dispatches the
		// headless fallback after closing the old state for this block.
		app.Snapshot.Set(testSnapshot("preview", map[string]any{"file": other}))
		app.Tabs.Set([]TabEntry{{ID: "tab-1", Name: "Work"}})
		app.Workspaces.Set([]WorkspaceEntry{{ID: "ws-1", Name: "Main", Active: true}})
		tt := ui.NewTester(app.View, 900, 600)
		defer tt.Close()
		defer app.Close()
		if *destroyedA != 1 {
			t.Fatalf("reused block did not destroy old webview: %d", *destroyedA)
		}
		if _, ok := app.htmlPreviews["block-1"]; ok {
			t.Fatalf("reused block kept old HTML state")
		}
		if !tt.HasText("HTML preview is unavailable in this environment.") {
			t.Fatalf("reused block missing new fallback: %v", tt.Texts())
		}
	})

	t.Run("prune closes missing block in active tab", func(t *testing.T) {
		app := NewApp(nil)
		app.HomeDir = filepath.Dir(htmlPath)
		app.Snapshot.Set(testSnapshot("notes", map[string]any{"title": "Scratch"}))
		app.Tabs.Set([]TabEntry{{ID: "tab-1", Name: "Work"}})
		app.Workspaces.Set([]WorkspaceEntry{{ID: "ws-1", Name: "Main", Active: true}})
		tt := ui.NewTester(app.View, 900, 600)
		defer tt.Close()
		defer app.Close()
		tt.Frame()

		state, destroyed := newState(t, "block-9", "tab-1", htmlPath)
		app.htmlPreviews["block-9"] = state
		updated := testSnapshot("notes", map[string]any{"title": "Updated"})
		updated.Blocks = nil
		app.Snapshot.Set(updated)
		tt.Frame()
		if *destroyed != 1 {
			t.Fatalf("prune did not destroy webview: %d", *destroyed)
		}
		if _, ok := app.htmlPreviews["block-9"]; ok {
			t.Fatal("prune kept missing block state")
		}
	})

	t.Run("prune closes state after path change", func(t *testing.T) {
		app := NewApp(nil)
		app.HomeDir = filepath.Dir(htmlPath)
		app.Snapshot.Set(testSnapshot("preview", map[string]any{"file": htmlPath}))
		app.Tabs.Set([]TabEntry{{ID: "tab-1", Name: "Work"}})
		app.Workspaces.Set([]WorkspaceEntry{{ID: "ws-1", Name: "Main", Active: true}})
		tt := ui.NewTester(app.View, 900, 600)
		defer tt.Close()
		defer app.Close()
		tt.Frame()

		state, destroyed := newState(t, "block-1", "tab-1", htmlPath)
		app.htmlPreviews["block-1"] = state
		other := writeShellTestHTML(t, "changed.html", "<html><body>changed</body></html>")
		app.Snapshot.Set(testSnapshot("preview", map[string]any{"file": other}))
		tt.Frame()
		if *destroyed != 1 {
			t.Fatalf("path change did not destroy webview: %d", *destroyed)
		}
		if _, ok := app.htmlPreviews["block-1"]; ok {
			t.Fatal("path change kept old HTML state")
		}
	})

	t.Run("prune closes state from a removed tab", func(t *testing.T) {
		app := NewApp(nil)
		app.HomeDir = filepath.Dir(htmlPath)
		app.Snapshot.Set(testSnapshot("notes", map[string]any{"title": "Scratch"}))
		app.Tabs.Set([]TabEntry{{ID: "tab-1", Name: "Work"}, {ID: "tab-2", Name: "Other"}})
		app.Workspaces.Set([]WorkspaceEntry{{ID: "ws-1", Name: "Main", Active: true}})
		tt := ui.NewTester(app.View, 900, 600)
		defer tt.Close()
		defer app.Close()
		tt.Frame()

		state, destroyed := newState(t, "block-2", "tab-2", htmlPath)
		app.htmlPreviews["block-2"] = state
		app.Tabs.Set([]TabEntry{{ID: "tab-1", Name: "Work"}})
		tt.Frame()
		if *destroyed != 1 {
			t.Fatalf("tab prune did not destroy webview: %d", *destroyed)
		}
		if _, ok := app.htmlPreviews["block-2"]; ok {
			t.Fatal("prune kept state from closed tab")
		}
	})

	t.Run("App.Close closes all previews", func(t *testing.T) {
		app := NewApp(nil)
		state, destroyed := newState(t, "block-1", "tab-1", htmlPath)
		app.htmlPreviews["block-1"] = state
		app.Close()
		if *destroyed != 1 {
			t.Fatalf("App.Close webview destroy calls = %d, want 1", *destroyed)
		}
		if len(app.htmlPreviews) != 0 {
			t.Fatalf("App.Close kept html previews: %v", app.htmlPreviews)
		}
	})
}

func TestHTMLPreviewNavigationAllowed(t *testing.T) {
	dir := t.TempDir()
	page := filepath.Join(dir, "page.html")
	base := htmlFileURL(page)
	other := htmlFileURL(filepath.Join(dir, "other.html"))

	for _, raw := range []string{
		base,
		base + "#section",
		base + "?x=1",
		"#section",
		"page.html",
		"FILE:" + strings.TrimPrefix(base, "file:"),
	} {
		if !htmlPreviewNavigationAllowed(base, raw) {
			t.Errorf("same-file URL %q rejected", raw)
		}
	}
	for _, raw := range []string{
		"",
		"https://example.com/",
		"http://example.com/page.html",
		"file:///etc/passwd",
		other,
		other + "#section",
		"other.html",
		"data:text/html,<h1>other</h1>",
		"javascript:alert(1)",
		"//evil.example/page.html",
		"file://localhost" + strings.TrimPrefix(base, "file://"),
	} {
		if htmlPreviewNavigationAllowed(base, raw) {
			t.Errorf("navigation to %q allowed", raw)
		}
	}
	if htmlPreviewNavigationAllowed("https://example.com/page.html", base) {
		t.Error("non-file base accepted")
	}
	if htmlPreviewNavigationAllowed("", base) {
		t.Error("empty base accepted")
	}
}

type testHTMLPreviewPage struct {
	permissionHandler func(mygo.PermissionRequest) bool
	downloadHandler   func(*mygo.DownloadEvent)
	windowOpenHandler func(mygo.WindowOpenRequest) *mygo.WindowOptions
	navigateHandler   func(*mygo.NavigateEvent)
}

func (p *testHTMLPreviewPage) SetPermissionHandler(fn func(mygo.PermissionRequest) bool) {
	p.permissionHandler = fn
}

func (p *testHTMLPreviewPage) OnWillDownload(fn func(*mygo.DownloadEvent)) func() {
	p.downloadHandler = fn
	return func() {}
}

func (p *testHTMLPreviewPage) SetWindowOpenHandler(fn func(mygo.WindowOpenRequest) *mygo.WindowOptions) {
	p.windowOpenHandler = fn
}

func (p *testHTMLPreviewPage) OnWillNavigate(fn func(*mygo.NavigateEvent)) func() {
	p.navigateHandler = fn
	return func() {}
}

func TestHTMLPreviewPageGuards(t *testing.T) {
	base := htmlFileURL(filepath.Join(t.TempDir(), "page.html"))
	page := &testHTMLPreviewPage{}
	attachHTMLPageGuards(page, base)
	if page.permissionHandler == nil || page.downloadHandler == nil || page.windowOpenHandler == nil || page.navigateHandler == nil {
		t.Fatal("HTML preview guards were not installed")
	}
	if page.permissionHandler(mygo.PermissionRequest{}) {
		t.Fatal("permission handler granted a request")
	}
	download := &mygo.DownloadEvent{URL: base}
	page.downloadHandler(download)
	if !download.DefaultPrevented() {
		t.Fatal("download was not prevented")
	}
	if opts := page.windowOpenHandler(mygo.WindowOpenRequest{URL: "https://example.com/"}); opts != nil {
		t.Fatalf("window open handler returned %+v, want nil", opts)
	}
	same := &mygo.NavigateEvent{URL: base + "#top"}
	page.navigateHandler(same)
	if same.DefaultPrevented() {
		t.Fatal("same-file fragment navigation was blocked")
	}
	external := &mygo.NavigateEvent{URL: "https://example.com/"}
	page.navigateHandler(external)
	if !external.DefaultPrevented() {
		t.Fatal("external navigation was allowed")
	}
	other := &mygo.NavigateEvent{URL: htmlFileURL(filepath.Join(t.TempDir(), "other.html"))}
	page.navigateHandler(other)
	if !other.DefaultPrevented() {
		t.Fatal("other-file navigation was allowed")
	}
}

func TestNativeShellFileTreeOpenHTMLPreview(t *testing.T) {
	fake, client, rpc := newShellRPCFake(t, func(cmd string, raw json.RawMessage) (any, error) {
		if cmd == "createblock" {
			return "block:preview-html", nil
		}
		return nil, nil
	})
	app := NewApp(client)
	defer app.Close()
	attachShellRPC(app, client, rpc)
	app.HomeDir = t.TempDir()
	dir := t.TempDir()
	// A fake zetaide on PATH would receive text/Markdown handoffs; HTML must
	// never reach it.
	binDir := t.TempDir()
	zetaide := "zetaide"
	if runtime.GOOS == "windows" {
		zetaide = "zetaide.exe"
	}
	if err := os.WriteFile(filepath.Join(binDir, zetaide), []byte("#!/bin/sh\n"), 0o755); err != nil {
		t.Fatal(err)
	}
	t.Setenv("PATH", binDir+string(os.PathListSeparator)+os.Getenv("PATH"))
	app.Snapshot.Set(testSnapshot("notes", map[string]any{"cmd:cwd": dir, "title": "Main"}))
	app.Tabs.Set([]TabEntry{{ID: "tab-1", Name: "Work"}})
	tt := ui.NewTester(app.View, 1100, 700)
	defer tt.Close()

	for i, name := range []string{"page.html", "PAGE.HTM"} {
		path := filepath.Join(dir, name)
		if err := os.WriteFile(path, []byte("<html><body>hi</body></html>"), 0o644); err != nil {
			t.Fatal(err)
		}
		app.openTreeFile(path)
		want := i + 1
		waitForShellTestUI(t, tt, "HTML file tree preview block", func() bool {
			return len(fake.callsOf("createblock")) >= want
		})
		calls := fake.callsOf("createblock")
		var payload struct {
			BlockDef struct {
				Meta map[string]any `json:"meta"`
			} `json:"blockdef"`
		}
		if err := json.Unmarshal(calls[i].Data, &payload); err != nil {
			t.Fatalf("decode createblock: %v", err)
		}
		if payload.BlockDef.Meta["view"] != "preview" || payload.BlockDef.Meta["file"] != path {
			t.Fatalf("%s preview block meta = %v, want file %q", name, payload.BlockDef.Meta, path)
		}
		if payload.BlockDef.Meta["controller"] == "cmd" || payload.BlockDef.Meta["cmd"] != nil {
			t.Fatalf("%s handed off to zetaide: %v", name, payload.BlockDef.Meta)
		}
	}
}
