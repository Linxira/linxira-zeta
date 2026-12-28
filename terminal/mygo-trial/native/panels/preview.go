// SPDX-License-Identifier: Apache-2.0

package panels

import (
	"encoding/csv"
	"errors"
	"os"
	"path/filepath"
	"strings"

	s "github.com/egoist/mygo/style"
	"github.com/egoist/mygo/ui"

	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/pdfviewer"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/theme"
)

// PreviewKind selects the native renderer for a file.
type PreviewKind string

const (
	PreviewMarkdown    PreviewKind = "markdown"
	PreviewDiff        PreviewKind = "diff"
	PreviewText        PreviewKind = "text"
	PreviewCSV         PreviewKind = "csv"
	PreviewImage       PreviewKind = "image"
	PreviewPDF         PreviewKind = "pdf"
	PreviewHTML        PreviewKind = "html"
	PreviewUnsupported PreviewKind = "unsupported"
)

// PreviewPDFIssue classifies why a local PDF cannot be shown.
type PreviewPDFIssue string

const (
	PDFIssueNone       PreviewPDFIssue = ""
	PDFIssueTooLarge   PreviewPDFIssue = "tooLarge"
	PDFIssueEncrypted  PreviewPDFIssue = "encrypted"
	PDFIssueInvalid    PreviewPDFIssue = "invalid"
	PDFIssueCorrupt    PreviewPDFIssue = "corrupt"
	PDFIssueNotRegular PreviewPDFIssue = "notRegular"
	PDFIssueOpenFailed PreviewPDFIssue = "openFailed"
)

const maxPreviewBytes = 4 << 20

// PreviewModel holds one file preview.
type PreviewModel struct {
	Path      string
	Kind      PreviewKind
	Reason    string
	Text      string
	Bitmap    *ui.Bitmap
	PDFIssue  PreviewPDFIssue
	PDFDetail string
	PDFSize   int64
	md        *MarkdownView
	diff      *DiffView
	table     *TableModel
}

// DetectPreviewKind classifies a file path and optionally its content.
func DetectPreviewKind(path, content string) PreviewKind {
	switch strings.ToLower(filepath.Ext(path)) {
	case ".md", ".markdown", ".mdown":
		return PreviewMarkdown
	case ".diff", ".patch":
		return PreviewDiff
	case ".csv", ".tsv":
		return PreviewCSV
	case ".png", ".jpg", ".jpeg", ".gif":
		return PreviewImage
	case ".pdf":
		return PreviewPDF
	case ".html", ".htm":
		return PreviewHTML
	}
	trimmed := strings.TrimSpace(content)
	if strings.HasPrefix(trimmed, "diff --git ") || (strings.HasPrefix(trimmed, "--- ") && strings.Contains(trimmed, "\n+++ ")) {
		return PreviewDiff
	}
	return PreviewText
}

// NewPreviewFromPath loads a local file into a native preview.
func NewPreviewFromPath(path string, onLink func(string)) (*PreviewModel, error) {
	info, err := os.Stat(path)
	if err != nil {
		return nil, err
	}
	if info.IsDir() {
		return &PreviewModel{Path: path, Kind: PreviewUnsupported, Reason: "Directories open in the file tree"}, nil
	}
	// PDFs are served as bytes to the in-app PDF.js viewer; HTML is rendered
	// by the native WebView. Neither may be decoded as text or loaded into
	// memory here.
	switch DetectPreviewKind(path, "") {
	case PreviewPDF:
		return newPDFPreview(path, info), nil
	case PreviewHTML:
		return newHTMLPreview(path, info)
	}
	data, err := os.ReadFile(path)
	if err != nil {
		return nil, err
	}
	if len(data) > maxPreviewBytes {
		data = data[:maxPreviewBytes]
	}
	m := &PreviewModel{Path: path, Kind: DetectPreviewKind(path, string(data)), Text: string(data)}
	switch m.Kind {
	case PreviewMarkdown:
		m.md = NewMarkdownView(m.Text, onLink)
		m.md.SetBaseDir(filepath.Dir(path))
	case PreviewDiff:
		m.diff = NewDiffView(m.Text)
	case PreviewCSV:
		m.table = parseCSVTable(string(data), filepath.Ext(path) == ".tsv")
	case PreviewImage:
		bmp, err := ui.DecodeBitmap(data)
		if err != nil {
			m.Kind = PreviewUnsupported
			m.Reason = "Image decoder: " + err.Error()
		} else {
			m.Bitmap = bmp
		}
	}
	return m, nil
}

// NewPreviewFromText creates a preview for in-memory text.
func NewPreviewFromText(path, text string, onLink func(string)) *PreviewModel {
	m := &PreviewModel{Path: path, Kind: DetectPreviewKind(path, text), Text: text}
	switch m.Kind {
	case PreviewMarkdown:
		m.md = NewMarkdownView(text, onLink)
	case PreviewDiff:
		m.diff = NewDiffView(text)
	case PreviewCSV:
		m.table = parseCSVTable(text, strings.ToLower(filepath.Ext(path)) == ".tsv")
	case PreviewPDF:
		m.Kind = PreviewPDF
		m.Text = ""
		m.PDFIssue = PDFIssueNotRegular
		m.PDFDetail = "PDF preview requires a local regular file"
	case PreviewHTML:
		m.Kind = PreviewHTML
		m.Text = ""
		m.Reason = "HTML preview requires a local regular file"
	}
	return m
}

func newHTMLPreview(path string, info os.FileInfo) (*PreviewModel, error) {
	if !info.Mode().IsRegular() {
		return nil, errors.New("only local regular HTML files can be previewed")
	}
	return &PreviewModel{Path: path, Kind: PreviewHTML}, nil
}

func newPDFPreview(path string, info os.FileInfo) *PreviewModel {
	m := &PreviewModel{Path: path, Kind: PreviewPDF}
	if !info.Mode().IsRegular() {
		m.PDFIssue = PDFIssueNotRegular
		m.PDFDetail = pdfviewer.ErrNotRegular.Error()
		return m
	}
	meta, err := pdfviewer.Validate(path)
	if err != nil {
		m.PDFIssue, m.PDFDetail = ClassifyPDFError(err)
		return m
	}
	m.PDFSize = meta.Size
	return m
}

// ClassifyPDFError maps a PDF validation or open failure to a preview issue.
func ClassifyPDFError(err error) (PreviewPDFIssue, string) {
	switch {
	case errors.Is(err, pdfviewer.ErrTooLarge):
		return PDFIssueTooLarge, err.Error()
	case errors.Is(err, pdfviewer.ErrEncrypted):
		return PDFIssueEncrypted, err.Error()
	case errors.Is(err, pdfviewer.ErrInvalid):
		return PDFIssueInvalid, err.Error()
	case errors.Is(err, pdfviewer.ErrCorrupt):
		return PDFIssueCorrupt, err.Error()
	case errors.Is(err, pdfviewer.ErrNotRegular):
		return PDFIssueNotRegular, err.Error()
	default:
		return PDFIssueOpenFailed, err.Error()
	}
}

func parseCSVTable(text string, tsv bool) *TableModel {
	comma := ','
	if tsv {
		comma = '\t'
	}
	r := csv.NewReader(strings.NewReader(text))
	r.Comma = comma
	r.FieldsPerRecord = -1
	records, err := r.ReadAll()
	if err != nil || len(records) == 0 {
		return NewTableModel([]string{"Value"}, [][]string{{text}})
	}
	header := records[0]
	rows := make([][]string, 0, len(records)-1)
	for _, rec := range records[1:] {
		row := make([]string, len(header))
		copy(row, rec)
		rows = append(rows, row)
	}
	return NewTableModel(header, rows)
}

// View renders the preview natively.
func (m *PreviewModel) View() ui.Element {
	switch m.Kind {
	case PreviewMarkdown:
		if m.md != nil {
			return m.md.View()
		}
	case PreviewDiff:
		if m.diff != nil {
			return m.diff.View()
		}
	case PreviewCSV:
		if m.table != nil {
			return m.table.View()
		}
	case PreviewImage:
		if m.Bitmap != nil {
			return ui.Column().Style(
				s.Width(s.Fill), s.Height(s.Fill), s.Background(s.Palette.Background),
				s.Align(s.Center), s.Justify(s.Center), s.Padding(theme.SpaceLG),
			).Children(func() {
				ui.Image(m.Bitmap).Fit(ui.Contain).Style(s.Width(s.Fill), s.Height(s.Fill))
			})
		}
	case PreviewPDF:
		reason := m.PDFDetail
		if m.PDFIssue == PDFIssueNone {
			reason = "PDF preview is available in the Terminal preview block."
		}
		return UnsupportedPreview(m.Path, reason)
	case PreviewHTML:
		reason := m.Reason
		if strings.TrimSpace(reason) == "" {
			reason = "HTML preview is available in the Terminal preview block."
		}
		return UnsupportedPreview(m.Path, reason)
	}
	if m.Kind == PreviewText {
		return TextPreviewView(m.Text)
	}
	return UnsupportedPreview(m.Path, m.Reason)
}

// UnsupportedPreview is a deliberate native message for formats without a
// native renderer (for example Office documents).
func UnsupportedPreview(path, reason string) ui.Element {
	if strings.TrimSpace(reason) == "" {
		reason = "No native renderer is available for this file type."
	}
	return ui.Column().Style(
		s.Width(s.Fill), s.Height(s.Fill), s.Padding(theme.SpaceXL),
		s.Gap(theme.SpaceSM), s.Align(s.Center), s.Justify(s.Center),
		s.Background(s.Palette.Background),
	).Children(func() {
		ui.Text(filepath.Base(path)).Style(
			s.FontSize(theme.FontLG), s.FontWeight(s.Semibold), s.SingleLine(true),
		)
		ui.Text(reason).Style(s.TextColor(s.Palette.TextMuted), s.FontSize(theme.FontSM))
		ui.Text(path).Selectable().Style(s.TextColor(s.Palette.TextMuted), s.FontSize(theme.FontXS))
	})
}
