// SPDX-License-Identifier: Apache-2.0

package panels

import (
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/egoist/mygo/ui"

	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/pdfviewer"
)

func testPDFBytes(extra ...string) []byte {
	body := "%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\n" +
		"2 0 obj\n<< /Length 0 >>\nstream\n\nendstream\nendobj\n" +
		"trailer\n<< /Size 3 /Root 1 0 R >>\n"
	for _, part := range extra {
		body += part + "\n"
	}
	return []byte(body + "startxref\n0\n%%EOF\n")
}

func TestDetectPDFPreviewKind(t *testing.T) {
	for _, path := range []string{"report.pdf", "REPORT.PDF", "mixed.PdF", `C:\docs\a.pdf`, "/tmp/a.pdf"} {
		if got := DetectPreviewKind(path, ""); got != PreviewPDF {
			t.Errorf("DetectPreviewKind(%q) = %q, want %q", path, got, PreviewPDF)
		}
	}
	if got := DetectPreviewKind("report.pdf.txt", "plain"); got != PreviewText {
		t.Errorf("pdf.txt kind = %q, want text", got)
	}
	if got := DetectPreviewKind("report.txt", "%PDF-1.4\n%%EOF"); got != PreviewText {
		t.Errorf("text content sniffed as %q, want text", got)
	}
	if got := DetectPreviewKind("a.md", ""); got != PreviewMarkdown {
		t.Errorf("markdown kind changed to %q", got)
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

func TestNewPreviewFromPathPDFNeverReadsBinaryAsText(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "binary.PDF")
	data := append([]byte("%PDF-1.4\n"), 0x00, 0xff, 0xfe, 0x01)
	data = append(data, []byte("\n%%EOF\n")...)
	if err := os.WriteFile(path, data, 0o600); err != nil {
		t.Fatal(err)
	}
	model, err := NewPreviewFromPath(path, nil)
	if err != nil {
		t.Fatalf("NewPreviewFromPath: %v", err)
	}
	if model.Kind != PreviewPDF || model.PDFIssue != PDFIssueNone {
		t.Fatalf("model kind=%q issue=%q detail=%q", model.Kind, model.PDFIssue, model.PDFDetail)
	}
	if model.PDFSize != int64(len(data)) {
		t.Fatalf("PDFSize = %d, want %d", model.PDFSize, len(data))
	}
	if model.Text != "" {
		t.Fatalf("PDF bytes were decoded as text: %q", model.Text)
	}
	tt := ui.NewTester(func() { model.View() }, 500, 300)
	if !tt.HasText("binary.PDF") {
		t.Fatalf("PDF placeholder missing file name: %v", tt.Texts())
	}
	if strings.Contains(strings.Join(tt.Texts(), " "), "PDF-1.4") {
		t.Fatalf("PDF binary leaked into fallback view: %v", tt.Texts())
	}
}

func TestNewPreviewFromPathPDFIssuesAndUnchangedMissingDirectory(t *testing.T) {
	dir := t.TempDir()
	if _, err := NewPreviewFromPath(filepath.Join(dir, "missing.pdf"), nil); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("missing PDF error = %v, want not exist", err)
	}

	dirPDF := filepath.Join(dir, "folder.pdf")
	if err := os.Mkdir(dirPDF, 0o700); err != nil {
		t.Fatal(err)
	}
	dirModel, err := NewPreviewFromPath(dirPDF, nil)
	if err != nil {
		t.Fatalf("directory PDF: %v", err)
	}
	if dirModel.Kind != PreviewUnsupported || !strings.Contains(dirModel.Reason, "Directories") {
		t.Fatalf("directory model = %+v", dirModel)
	}

	cases := []struct {
		name string
		data []byte
		want PreviewPDFIssue
	}{
		{name: "invalid.pdf", data: []byte("plain text"), want: PDFIssueInvalid},
		{name: "corrupt.pdf", data: []byte("%PDF-1.7\n1 0 obj\n"), want: PDFIssueCorrupt},
		{name: "encrypted.pdf", data: testPDFBytes("/Encrypt 9 0 R"), want: PDFIssueEncrypted},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			path := filepath.Join(dir, tc.name)
			if err := os.WriteFile(path, tc.data, 0o600); err != nil {
				t.Fatal(err)
			}
			model, err := NewPreviewFromPath(path, nil)
			if err != nil {
				t.Fatalf("NewPreviewFromPath: %v", err)
			}
			if model.Kind != PreviewPDF || model.PDFIssue != tc.want {
				t.Fatalf("kind=%q issue=%q (%s), want %q", model.Kind, model.PDFIssue, model.PDFDetail, tc.want)
			}
			if model.Text != "" {
				t.Fatalf("PDF data decoded as text: %q", model.Text)
			}
			if model.PDFDetail == "" {
				t.Fatal("missing diagnostic detail")
			}
			tt := ui.NewTester(func() { model.View() }, 500, 300)
			if !tt.HasText(tc.name) {
				t.Fatalf("issue placeholder missing path: %v", tt.Texts())
			}
		})
	}

	t.Run("oversize.pdf", func(t *testing.T) {
		path := filepath.Join(dir, "oversize.pdf")
		if err := os.WriteFile(path, []byte("%PDF-1.4\n"), 0o600); err != nil {
			t.Fatal(err)
		}
		if err := os.Truncate(path, pdfviewer.MaxPDFBytes+1); err != nil {
			t.Fatal(err)
		}
		model, err := NewPreviewFromPath(path, nil)
		if err != nil {
			t.Fatalf("NewPreviewFromPath: %v", err)
		}
		if model.Kind != PreviewPDF || model.PDFIssue != PDFIssueTooLarge {
			t.Fatalf("kind=%q issue=%q", model.Kind, model.PDFIssue)
		}
	})

	if model := NewPreviewFromText("memory.pdf", "%PDF-1.4\n%%EOF", nil); model.Kind != PreviewPDF || model.PDFIssue != PDFIssueNotRegular {
		t.Fatalf("in-memory pdf model = kind %q issue %q", model.Kind, model.PDFIssue)
	}
}
