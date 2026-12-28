// SPDX-License-Identifier: Apache-2.0

package shell

import (
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/egoist/mygo/ui"

	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/pdfviewer"
)

func shellTestPDFBytes(extra ...string) []byte {
	body := "%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\n" +
		"trailer\n<< /Size 2 /Root 1 0 R >>\n"
	for _, part := range extra {
		body += part + "\n"
	}
	return []byte(body + "startxref\n0\n%%EOF\n")
}

func writeShellTestPDF(t *testing.T, name string, data []byte) string {
	t.Helper()
	path := filepath.Join(t.TempDir(), name)
	if err := os.WriteFile(path, data, 0o600); err != nil {
		t.Fatal(err)
	}
	return path
}

func TestNativeShellPDFPreviewHeadlessFallback(t *testing.T) {
	dir := t.TempDir()
	pdfPath := filepath.Join(dir, "report.PDF")
	if err := os.WriteFile(pdfPath, shellTestPDFBytes(), 0o600); err != nil {
		t.Fatal(err)
	}
	app := NewApp(nil)
	app.HomeDir = dir
	snap := testSnapshot("preview", map[string]any{"file": pdfPath})
	app.Snapshot.Set(snap)
	app.Tabs.Set([]TabEntry{{ID: "tab-1", Name: "Work"}})
	app.Workspaces.Set([]WorkspaceEntry{{ID: "ws-1", Name: "Main", Active: true}})
	tt := ui.NewTester(app.View, 1000, 700)
	defer tt.Close()
	defer app.Close()
	if !tt.HasExactText("report.PDF") {
		t.Fatalf("PDF preview header missing file name: %v", tt.Texts())
	}
	if _, ok := tt.Find("Parent folder"); !ok {
		t.Fatal("PDF preview parent-folder action missing")
	}
	if !tt.HasText("PDF preview is unavailable in this environment.") {
		t.Fatalf("headless PDF fallback missing: %v", tt.Texts())
	}
	if !tt.HasText("The native PDF viewer requires the system WebView.") {
		t.Fatalf("headless PDF fallback hint missing: %v", tt.Texts())
	}
	if strings.Contains(strings.Join(tt.Texts(), " "), "PDF-1.4") {
		t.Fatalf("PDF binary content rendered as text: %v", tt.Texts())
	}
	if len(app.pdfPreviews) != 0 {
		t.Fatalf("headless PDF preview created server state: %+v", app.pdfPreviews)
	}

	// Chinese localization of the same fallback.
	app.applyFullConfig(map[string]any{"app:language": "zh-CN"}, "", "")
	tt.Frame()
	if !tt.HasText("当前环境无法预览 PDF。") {
		t.Fatalf("localized headless PDF fallback missing: %v", tt.Texts())
	}
	if !tt.HasText("原生 PDF 查看器需要系统 WebView。") {
		t.Fatalf("localized headless PDF fallback hint missing: %v", tt.Texts())
	}
}

func TestNativeShellPDFPreviewRemoteHintUnchanged(t *testing.T) {
	app := NewApp(nil)
	app.HomeDir = t.TempDir()
	snap := testSnapshot("preview", map[string]any{
		"file": "/remote/project/report.pdf", "connection": "ssh:box",
	})
	app.Snapshot.Set(snap)
	app.Tabs.Set([]TabEntry{{ID: "tab-1", Name: "Work"}})
	app.Workspaces.Set([]WorkspaceEntry{{ID: "ws-1", Name: "Main", Active: true}})
	tt := ui.NewTester(app.View, 1000, 700)
	defer tt.Close()
	defer app.Close()
	if !tt.HasText("Remote preview") || !tt.HasText("Open remote files in the connected terminal or IDE.") {
		t.Fatalf("remote PDF preview hint changed: %v", tt.Texts())
	}
	if tt.HasText("PDF preview is unavailable in this environment.") {
		t.Fatalf("remote PDF fell into local PDF viewer: %v", tt.Texts())
	}
	if len(app.pdfPreviews) != 0 {
		t.Fatalf("remote PDF created local viewer state")
	}
}

func TestNativeShellPDFPreviewErrorStates(t *testing.T) {
	cases := []struct {
		name string
		data []byte
		want string
	}{
		{name: "invalid.pdf", data: []byte("not a pdf"), want: "This file is not a valid PDF."},
		{name: "corrupt.pdf", data: []byte("%PDF-1.4\n1 0 obj\n"), want: "This PDF appears to be corrupted."},
		{name: "encrypted.pdf", data: shellTestPDFBytes("/Encrypt 9 0 R"), want: "This PDF is password-protected and cannot be previewed."},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			path := writeShellTestPDF(t, tc.name, tc.data)
			app := NewApp(nil)
			app.HomeDir = filepath.Dir(path)
			app.Snapshot.Set(testSnapshot("preview", map[string]any{"file": path}))
			app.Tabs.Set([]TabEntry{{ID: "tab-1", Name: "Work"}})
			app.Workspaces.Set([]WorkspaceEntry{{ID: "ws-1", Name: "Main", Active: true}})
			tt := ui.NewTester(app.View, 1000, 700)
			defer tt.Close()
			defer app.Close()
			if !tt.HasExactText(tc.name) {
				t.Fatalf("error state lost preview header: %v", tt.Texts())
			}
			if !tt.HasText("Cannot preview file") || !tt.HasText(tc.want) {
				t.Fatalf("PDF error state missing %q: %v", tc.want, tt.Texts())
			}
			if len(app.pdfPreviews) != 0 {
				t.Fatalf("invalid PDF preview started a viewer")
			}
		})
	}

	t.Run("oversize.pdf", func(t *testing.T) {
		path := writeShellTestPDF(t, "oversize.pdf", []byte("%PDF-1.4\n"))
		if err := os.Truncate(path, pdfviewer.MaxPDFBytes+1); err != nil {
			t.Fatal(err)
		}
		app := NewApp(nil)
		app.HomeDir = filepath.Dir(path)
		app.Snapshot.Set(testSnapshot("preview", map[string]any{"file": path}))
		app.Tabs.Set([]TabEntry{{ID: "tab-1", Name: "Work"}})
		app.Workspaces.Set([]WorkspaceEntry{{ID: "ws-1", Name: "Main", Active: true}})
		tt := ui.NewTester(app.View, 1000, 700)
		defer tt.Close()
		defer app.Close()
		if !tt.HasText("This PDF is too large to preview.") {
			t.Fatalf("oversize PDF state missing: %v", tt.Texts())
		}
	})
}

func TestPDFPreviewStateCloseAndPruneLifecycle(t *testing.T) {
	pdfPath := writeShellTestPDF(t, "state.pdf", shellTestPDFBytes())

	newState := func(t *testing.T, blockID, tabID, path string) (*pdfPreviewState, *int) {
		t.Helper()
		server, err := pdfviewer.Start(path, pdfviewer.Options{})
		if err != nil {
			t.Fatalf("pdfviewer.Start: %v", err)
		}
		t.Cleanup(func() { _ = server.Close() })
		destroyed := 0
		return &pdfPreviewState{
			blockID: blockID,
			tabID:   tabID,
			path:    filepath.Clean(path),
			url:     server.URL(),
			server:  server,
			native:  &ui.TestWebView{},
			destroy: func() { destroyed++ },
		}, &destroyed
	}

	t.Run("close releases server and webview", func(t *testing.T) {
		app := NewApp(nil)
		state, destroyed := newState(t, "block-1", "tab-1", pdfPath)
		app.pdfPreviews["block-1"] = state
		app.closePDFPreview("block-1")
		if *destroyed != 1 {
			t.Fatalf("webview destroy calls = %d, want 1", *destroyed)
		}
		if len(app.pdfPreviews) != 0 {
			t.Fatalf("pdf preview state not removed: %v", app.pdfPreviews)
		}
		if state.server != nil || state.native != nil {
			t.Fatalf("closed state kept resources: %+v", state)
		}
		// Closing again is safe and does not double-destroy.
		app.closePDFPreview("block-1")
		if *destroyed != 1 {
			t.Fatalf("webview destroy calls after second close = %d, want 1", *destroyed)
		}
	})

	t.Run("reuse closes previous state", func(t *testing.T) {
		app := NewApp(nil)
		stateA, destroyedA := newState(t, "block-1", "tab-1", pdfPath)
		app.pdfPreviews["block-1"] = stateA
		other := writeShellTestPDF(t, "other.pdf", shellTestPDFBytes())
		app.HomeDir = filepath.Dir(other)
		// A Tester has no window, so rendering the new PDF dispatches the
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
		if _, ok := app.pdfPreviews["block-1"]; ok {
			t.Fatalf("reused block kept old PDF state")
		}
		if !tt.HasText("PDF preview is unavailable in this environment.") {
			t.Fatalf("reused block missing new fallback: %v", tt.Texts())
		}
	})

	t.Run("prune closes missing block in active tab", func(t *testing.T) {
		app := NewApp(nil)
		app.HomeDir = filepath.Dir(pdfPath)
		app.Snapshot.Set(testSnapshot("notes", map[string]any{"title": "Scratch"}))
		app.Tabs.Set([]TabEntry{{ID: "tab-1", Name: "Work"}})
		app.Workspaces.Set([]WorkspaceEntry{{ID: "ws-1", Name: "Main", Active: true}})
		tt := ui.NewTester(app.View, 900, 600)
		defer tt.Close()
		defer app.Close()
		tt.Frame()

		state, destroyed := newState(t, "block-9", "tab-1", pdfPath)
		app.pdfPreviews["block-9"] = state
		// Trigger the snapshot prune watch with a snapshot that no longer
		// contains block-9.
		updated := testSnapshot("notes", map[string]any{"title": "Updated"})
		updated.Blocks = nil
		app.Snapshot.Set(updated)
		tt.Frame()
		if *destroyed != 1 {
			t.Fatalf("prune did not destroy webview: %d", *destroyed)
		}
		if _, ok := app.pdfPreviews["block-9"]; ok {
			t.Fatal("prune kept missing block state")
		}
	})

	t.Run("prune closes state from a removed tab", func(t *testing.T) {
		app := NewApp(nil)
		app.HomeDir = filepath.Dir(pdfPath)
		app.Snapshot.Set(testSnapshot("notes", map[string]any{"title": "Scratch"}))
		app.Tabs.Set([]TabEntry{{ID: "tab-1", Name: "Work"}, {ID: "tab-2", Name: "Other"}})
		app.Workspaces.Set([]WorkspaceEntry{{ID: "ws-1", Name: "Main", Active: true}})
		tt := ui.NewTester(app.View, 900, 600)
		defer tt.Close()
		defer app.Close()
		tt.Frame()

		state, destroyed := newState(t, "block-2", "tab-2", pdfPath)
		app.pdfPreviews["block-2"] = state
		app.Tabs.Set([]TabEntry{{ID: "tab-1", Name: "Work"}})
		tt.Frame()
		if *destroyed != 1 {
			t.Fatalf("tab prune did not destroy webview: %d", *destroyed)
		}
		if _, ok := app.pdfPreviews["block-2"]; ok {
			t.Fatal("prune kept state from closed tab")
		}
	})

	t.Run("App.Close closes all previews", func(t *testing.T) {
		app := NewApp(nil)
		state, destroyed := newState(t, "block-1", "tab-1", pdfPath)
		app.pdfPreviews["block-1"] = state
		app.Close()
		if *destroyed != 1 {
			t.Fatalf("App.Close webview destroy calls = %d, want 1", *destroyed)
		}
		if len(app.pdfPreviews) != 0 {
			t.Fatalf("App.Close kept pdf previews: %v", app.pdfPreviews)
		}
	})
}

func TestPDFViewerNavigationAllowed(t *testing.T) {
	const base = "http://127.0.0.1:45678/t/secret-token/"
	for _, raw := range []string{
		base,
		base + "viewer.js",
		base + "pdfjs/pdf.min.mjs",
		base + "document.pdf?x=1",
	} {
		if !pdfViewerNavigationAllowed(base, raw) {
			t.Errorf("viewer URL %q rejected", raw)
		}
	}
	for _, raw := range []string{
		"",
		"file:///etc/passwd",
		"javascript:alert(1)",
		"https://127.0.0.1:45678/t/secret-token/",
		"http://127.0.0.1:45679/t/secret-token/",
		"http://evil.example/t/secret-token/",
		"http://127.0.0.1:45678/t/other/",
		base + "../secret",
		base + "pdfjs/../../secret",
	} {
		if pdfViewerNavigationAllowed(base, raw) {
			t.Errorf("navigation to %q was allowed", raw)
		}
	}
	if pdfViewerNavigationAllowed("http://127.0.0.1:1234/not-token/", "http://127.0.0.1:1234/not-token/") {
		t.Fatal("non-token viewer URL allowed")
	}
	u, err := url.Parse(base)
	if err != nil || u.Path != "/t/secret-token/" {
		t.Fatalf("base parse = %v", err)
	}
}
