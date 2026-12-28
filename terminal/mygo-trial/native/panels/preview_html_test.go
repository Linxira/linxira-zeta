// SPDX-License-Identifier: Apache-2.0

package panels

import (
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/egoist/mygo/ui"
)

func TestDetectHTMLPreviewKind(t *testing.T) {
	for _, path := range []string{"page.html", "PAGE.HTML", "mixed.HtM", `C:\docs\a.html`, "/tmp/a.htm"} {
		if got := DetectPreviewKind(path, ""); got != PreviewHTML {
			t.Errorf("DetectPreviewKind(%q) = %q, want %q", path, got, PreviewHTML)
		}
	}
	if got := DetectPreviewKind("page.html.txt", "plain"); got != PreviewText {
		t.Errorf("html.txt kind = %q, want text", got)
	}
	if got := DetectPreviewKind("page.txt", "<!doctype html><html><body>hi</body></html>"); got != PreviewText {
		t.Errorf("text content sniffed as %q, want text", got)
	}
	if got := DetectPreviewKind("a.md", ""); got != PreviewMarkdown {
		t.Errorf("markdown kind changed to %q", got)
	}
	if got := DetectPreviewKind("a.pdf", ""); got != PreviewPDF {
		t.Errorf("pdf kind changed to %q", got)
	}
	if got := DetectPreviewKind("a.png", ""); got != PreviewImage {
		t.Errorf("image kind changed to %q", got)
	}
	if got := DetectPreviewKind("a.diff", ""); got != PreviewDiff {
		t.Errorf("diff kind changed to %q", got)
	}
	if got := DetectPreviewKind("a.csv", ""); got != PreviewCSV {
		t.Errorf("csv kind changed to %q", got)
	}
}

func TestNewPreviewFromPathHTMLNeverReadsSource(t *testing.T) {
	dir := t.TempDir()
	source := "<!doctype html><html><body><h1>Secret Heading</h1><script>alert(1)</script></body></html>"
	for _, name := range []string{"page.html", "PAGE.HTM"} {
		path := filepath.Join(dir, name)
		if err := os.WriteFile(path, []byte(source), 0o600); err != nil {
			t.Fatal(err)
		}
		model, err := NewPreviewFromPath(path, nil)
		if err != nil {
			t.Fatalf("NewPreviewFromPath(%s): %v", name, err)
		}
		if model.Kind != PreviewHTML {
			t.Fatalf("%s kind = %q, want %q", name, model.Kind, PreviewHTML)
		}
		if model.Text != "" {
			t.Fatalf("%s HTML source was read as text: %q", name, model.Text)
		}
		tt := ui.NewTester(func() { model.View() }, 500, 300)
		if !tt.HasText(name) {
			t.Fatalf("%s placeholder missing file name: %v", name, tt.Texts())
		}
		joined := strings.Join(tt.Texts(), " ")
		for _, raw := range []string{"Secret Heading", "<h1>", "<script"} {
			if strings.Contains(joined, raw) {
				t.Fatalf("%s HTML source leaked into fallback view: %v", name, tt.Texts())
			}
		}
	}

	if _, err := NewPreviewFromPath(filepath.Join(dir, "missing.html"), nil); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("missing HTML error = %v, want not exist", err)
	}

	dirHTML := filepath.Join(dir, "folder.html")
	if err := os.Mkdir(dirHTML, 0o700); err != nil {
		t.Fatal(err)
	}
	dirModel, err := NewPreviewFromPath(dirHTML, nil)
	if err != nil {
		t.Fatalf("directory HTML: %v", err)
	}
	if dirModel.Kind != PreviewUnsupported || !strings.Contains(dirModel.Reason, "Directories") {
		t.Fatalf("directory model = %+v", dirModel)
	}

	mem := NewPreviewFromText("memory.html", source, nil)
	if mem.Kind != PreviewHTML || mem.Text != "" {
		t.Fatalf("in-memory HTML model = kind %q text %q", mem.Kind, mem.Text)
	}
	tt := ui.NewTester(func() { mem.View() }, 400, 200)
	if joined := strings.Join(tt.Texts(), " "); strings.Contains(joined, "Secret Heading") || strings.Contains(joined, "<h1>") {
		t.Fatalf("in-memory HTML source leaked into view: %v", tt.Texts())
	}
}
