// SPDX-License-Identifier: Apache-2.0

package shell

import (
	"fmt"
	"net/url"
	"path/filepath"
	"sort"
	"strings"

	"github.com/egoist/mygo"
	s "github.com/egoist/mygo/style"
	"github.com/egoist/mygo/ui"

	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/i18n"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/panels"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/pdfviewer"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/theme"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/wavesrv"
)

// pdfPreviewState owns the loopback PDF viewer server and WebView for one
// preview block. It is main-thread owned and closed on block close, file
// reuse, tab close, or App.Close.
type pdfPreviewState struct {
	blockID string
	tabID   string
	path    string
	url     string
	server  *pdfviewer.Server
	native  ui.NativeWebView
	destroy func()
}

func (st *pdfPreviewState) close() {
	if st == nil {
		return
	}
	if st.destroy != nil {
		st.destroy()
		st.destroy = nil
	}
	st.native = nil
	if st.server != nil {
		_ = st.server.Close()
		st.server = nil
	}
	st.url = ""
}

func (a *App) closePDFPreview(blockID string) {
	if a == nil || a.pdfPreviews == nil || blockID == "" {
		return
	}
	st := a.pdfPreviews[blockID]
	if st == nil {
		return
	}
	delete(a.pdfPreviews, blockID)
	st.close()
}

func (a *App) closeAllPDFPreviews() {
	if a == nil {
		return
	}
	for blockID := range a.pdfPreviews {
		a.closePDFPreview(blockID)
	}
}

// resolvePreviewPath applies the working-directory fallback for relative
// preview paths and cleans the result for stable block reuse comparisons.
func (a *App) resolvePreviewPath(path string) string {
	path = strings.TrimSpace(path)
	if path == "" {
		return ""
	}
	if !filepath.IsAbs(path) {
		if wd := a.WorkingDir(); wd != "" {
			path = filepath.Join(wd, path)
		}
	}
	return filepath.Clean(path)
}

func (a *App) pdfViewerOptions() pdfviewer.Options {
	palette := previewThemePalette()
	dark := palette.Dark
	border := palette.Border.Over(palette.Background)
	return pdfviewer.Options{
		Dark:       dark,
		Background: previewCSSHex(palette.Background),
		Foreground: previewCSSHex(palette.Text),
		Muted:      previewCSSHex(palette.TextMuted),
		Accent:     previewCSSHex(palette.Accent),
		Surface:    previewCSSHex(palette.Surface),
		Border:     previewCSSHex(border),
		Locale:     a.currentLocale(),
	}
}

func previewCSSHex(c s.Color) string {
	return fmt.Sprintf("#%02x%02x%02x", c.R, c.G, c.B)
}

func (a *App) pdfIssueKey(issue panels.PreviewPDFIssue) i18n.Key {
	switch issue {
	case panels.PDFIssueTooLarge:
		return i18n.PreviewPDFTooLarge
	case panels.PDFIssueEncrypted:
		return i18n.PreviewPDFEncrypted
	case panels.PDFIssueInvalid:
		return i18n.PreviewPDFInvalid
	case panels.PDFIssueCorrupt:
		return i18n.PreviewPDFCorrupt
	case panels.PDFIssueNotRegular:
		return i18n.PreviewPDFNotRegular
	default:
		return i18n.PreviewPDFOpenFailed
	}
}

func (a *App) renderPreviewMessage(title, detail, path string) {
	ui.Column().Style(
		s.Width(s.Fill), s.Height(s.Fill), s.Padding(theme.SpaceXL),
		s.Gap(theme.SpaceSM), s.Align(s.Center), s.Justify(s.Center),
		s.Background(s.Palette.Background),
	).Children(func() {
		ui.Text(title).Style(
			s.FontSize(theme.FontLG), s.FontWeight(s.Semibold),
			s.Wrap(true), s.TextAlign(s.Center),
		)
		if detail != "" {
			ui.Text(detail).Style(
				s.FontSize(theme.FontSM), muted,
				s.Wrap(true), s.TextAlign(s.Center),
			)
		}
		ui.Text(path).Selectable().Style(
			s.FontSize(theme.FontXS), muted, s.Wrap(true), s.TextAlign(s.Center),
		)
	})
}

// renderPDFPreview builds the preview body for a local PDF. The header is
// rendered by renderPreviewBlock.
func (a *App) renderPDFPreview(snap *wavesrv.Snapshot, block *wavesrv.Block, path string, model *panels.PreviewModel) {
	if model == nil {
		return
	}
	if model.PDFIssue != "" {
		a.closePDFPreview(block.OID)
		a.renderPreviewMessage(a.t(i18n.PreviewCannotOpen), a.t(a.pdfIssueKey(model.PDFIssue)), path)
		return
	}
	if a.Win == nil || !mygo.WebViewAvailable() {
		a.closePDFPreview(block.OID)
		a.renderPreviewMessage(
			a.t(i18n.PreviewPDFUnavailable),
			a.t(i18n.PreviewPDFUnavailableHint),
			path,
		)
		return
	}

	if st := a.pdfPreviews[block.OID]; st != nil &&
		(st.path != path || st.tabID != snap.TabID || st.server == nil || st.native == nil) {
		a.closePDFPreview(block.OID)
	}
	st := a.pdfPreviews[block.OID]
	if st == nil {
		opts := a.pdfViewerOptions()
		server, err := pdfviewer.Start(path, opts)
		if err != nil {
			issue, _ := panels.ClassifyPDFError(err)
			a.renderPreviewMessage(a.t(i18n.PreviewCannotOpen), a.t(a.pdfIssueKey(issue)), path)
			return
		}
		view, err := a.Win.NewWebView(mygo.WebViewOptions{
			BackgroundColor: opts.Background,
			Page: mygo.PageOptions{
				Untrusted: true,
				DevTools:  mygo.DevToolsDisabled,
			},
		})
		if err != nil {
			_ = server.Close()
			a.renderPreviewMessage(
				a.t(i18n.PreviewPDFUnavailable),
				a.t(i18n.PreviewPDFUnavailableHint),
				path,
			)
			return
		}
		attachPDFViewGuards(view, server.URL())
		if err := view.Page().LoadURL(server.URL()); err != nil {
			view.Destroy()
			_ = server.Close()
			a.renderPreviewMessage(a.t(i18n.PreviewCannotOpen), a.t(i18n.PreviewPDFOpenFailed), path)
			return
		}
		st = &pdfPreviewState{
			blockID: block.OID,
			tabID:   snap.TabID,
			path:    path,
			url:     server.URL(),
			server:  server,
			native:  view,
			destroy: view.Destroy,
		}
		a.pdfPreviews[block.OID] = st
	}
	ui.WebView(st.native).Style(
		s.Width(s.Fill), s.Height(s.Fill), s.Background(theme.PanelBg),
	)
}

// attachPDFViewGuards keeps the embedded PDF viewer untrusted: no Go bridge,
// no permissions, no downloads, no popups, and navigation only within the
// per-run viewer origin and token path.
func attachPDFViewGuards(view *mygo.WebView, viewerURL string) {
	if view == nil {
		return
	}
	page := view.Page()
	if page == nil {
		return
	}
	page.SetPermissionHandler(func(mygo.PermissionRequest) bool { return false })
	page.OnWillDownload(func(e *mygo.DownloadEvent) { e.PreventDefault() })
	page.SetWindowOpenHandler(func(mygo.WindowOpenRequest) *mygo.WindowOptions { return nil })
	page.OnWillNavigate(func(e *mygo.NavigateEvent) {
		if !pdfViewerNavigationAllowed(viewerURL, e.URL) {
			e.PreventDefault()
		}
	})
}

func pdfViewerNavigationAllowed(baseURL, rawURL string) bool {
	base, err := url.Parse(strings.TrimSpace(baseURL))
	if err != nil || base.Scheme != "http" || base.Host == "" {
		return false
	}
	u, err := url.Parse(strings.TrimSpace(rawURL))
	if err != nil {
		return false
	}
	if !strings.EqualFold(u.Scheme, base.Scheme) || !strings.EqualFold(u.Host, base.Host) {
		return false
	}
	if strings.Contains(u.Path, "..") || strings.ContainsAny(u.Path, "\\\x00") {
		return false
	}
	basePath := strings.TrimSuffix(base.Path, "/")
	if basePath == "" || !strings.HasPrefix(basePath, "/t/") {
		return false
	}
	return u.Path == basePath || strings.HasPrefix(u.Path, basePath+"/")
}

// registerPreviewPruneWatch releases embedded preview WebViews (PDF and HTML)
// when their preview block leaves the active workspace, closes its tab, or the
// block stops being a preview. A block in another open tab keeps its state.
func (a *App) registerPreviewPruneWatch() {
	if a == nil || a.previewPruneWatch {
		return
	}
	a.previewPruneWatch = true
	ui.Watch(func() string {
		snap := a.Snapshot.Get()
		if snap == nil {
			return ""
		}
		keys := make([]string, 0, len(snap.Blocks)+len(a.Tabs.Get())+1)
		keys = append(keys, "tab:"+snap.TabID)
		for _, tab := range a.Tabs.Get() {
			keys = append(keys, "livetab:"+tab.ID)
		}
		for blockID, block := range snap.Blocks {
			if block == nil {
				continue
			}
			view, _ := block.Meta["view"].(string)
			file, _ := block.Meta["file"].(string)
			keys = append(keys, "block:"+blockID+":"+view+":"+file)
		}
		sort.Strings(keys)
		return strings.Join(keys, "\x00")
	}, func(current, previous string) {
		if current == previous {
			return
		}
		snap := a.Snapshot.Peek()
		if snap == nil {
			return
		}
		liveTabs := make(map[string]bool, len(a.Tabs.Peek()))
		for _, tab := range a.Tabs.Peek() {
			liveTabs[tab.ID] = true
		}
		for blockID, st := range a.pdfPreviews {
			if st == nil {
				continue
			}
			if st.tabID == snap.TabID {
				block := snap.Blocks[blockID]
				if block == nil {
					a.closePDFPreview(blockID)
					continue
				}
				view, _ := block.Meta["view"].(string)
				file, _ := block.Meta["file"].(string)
				if view != "preview" || a.resolvePreviewPath(file) != st.path {
					a.closePDFPreview(blockID)
				}
				continue
			}
			if len(liveTabs) > 0 && !liveTabs[st.tabID] {
				a.closePDFPreview(blockID)
			}
		}
		for blockID, st := range a.htmlPreviews {
			if st == nil {
				continue
			}
			if st.tabID == snap.TabID {
				block := snap.Blocks[blockID]
				if block == nil {
					a.closeHTMLPreview(blockID)
					continue
				}
				view, _ := block.Meta["view"].(string)
				file, _ := block.Meta["file"].(string)
				if view != "preview" || a.resolvePreviewPath(file) != st.path {
					a.closeHTMLPreview(blockID)
				}
				continue
			}
			if len(liveTabs) > 0 && !liveTabs[st.tabID] {
				a.closeHTMLPreview(blockID)
			}
		}
	})
}
