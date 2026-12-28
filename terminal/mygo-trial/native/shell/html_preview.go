// SPDX-License-Identifier: Apache-2.0

package shell

import (
	"net/url"
	"path"
	"path/filepath"
	"runtime"
	"strings"

	"github.com/egoist/mygo"
	s "github.com/egoist/mygo/style"
	"github.com/egoist/mygo/ui"

	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/i18n"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/panels"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/theme"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/wavesrv"
)

// htmlPreviewState owns the untrusted WebView for one local HTML preview
// block. It is main-thread owned and closed on block close, file reuse, tab
// close, or App.Close.
type htmlPreviewState struct {
	blockID string
	tabID   string
	path    string
	fileURL string
	native  ui.NativeWebView
	destroy func()
}

func (st *htmlPreviewState) close() {
	if st == nil {
		return
	}
	if st.destroy != nil {
		st.destroy()
		st.destroy = nil
	}
	st.native = nil
	st.fileURL = ""
}

func (a *App) closeHTMLPreview(blockID string) {
	if a == nil || a.htmlPreviews == nil || blockID == "" {
		return
	}
	st := a.htmlPreviews[blockID]
	if st == nil {
		return
	}
	delete(a.htmlPreviews, blockID)
	st.close()
}

func (a *App) closeAllHTMLPreviews() {
	if a == nil {
		return
	}
	for blockID := range a.htmlPreviews {
		a.closeHTMLPreview(blockID)
	}
}

// renderHTMLPreview builds the preview body for a local HTML file. The header
// is rendered by renderPreviewBlock.
func (a *App) renderHTMLPreview(snap *wavesrv.Snapshot, block *wavesrv.Block, filePath string, model *panels.PreviewModel) {
	if model == nil {
		return
	}
	if a.Win == nil || !mygo.WebViewAvailable() {
		a.closeHTMLPreview(block.OID)
		a.renderPreviewMessage(
			a.t(i18n.PreviewHTMLUnavailable),
			a.t(i18n.PreviewHTMLUnavailableHint),
			filePath,
		)
		return
	}

	if st := a.htmlPreviews[block.OID]; st != nil &&
		(st.path != filePath || st.tabID != snap.TabID || st.native == nil) {
		a.closeHTMLPreview(block.OID)
	}
	st := a.htmlPreviews[block.OID]
	if st == nil {
		absPath := filePath
		if abs, err := filepath.Abs(filePath); err == nil {
			absPath = abs
		}
		fileURL := htmlFileURL(absPath)
		view, err := a.Win.NewWebView(mygo.WebViewOptions{
			BackgroundColor: previewCSSHex(previewThemePalette().Background),
			Page: mygo.PageOptions{
				Untrusted: true,
				DevTools:  mygo.DevToolsDisabled,
			},
		})
		if err != nil {
			a.renderPreviewMessage(
				a.t(i18n.PreviewHTMLUnavailable),
				a.t(i18n.PreviewHTMLUnavailableHint),
				filePath,
			)
			return
		}
		attachHTMLViewGuards(view, fileURL)
		if err := view.Page().LoadFile(absPath); err != nil {
			view.Destroy()
			a.renderPreviewMessage(a.t(i18n.PreviewCannotOpen), a.t(i18n.PreviewHTMLOpenFailed), filePath)
			return
		}
		st = &htmlPreviewState{
			blockID: block.OID,
			tabID:   snap.TabID,
			path:    filePath,
			fileURL: fileURL,
			native:  view,
			destroy: view.Destroy,
		}
		a.htmlPreviews[block.OID] = st
	}
	ui.WebView(st.native).Style(
		s.Width(s.Fill), s.Height(s.Fill), s.Background(theme.PanelBg),
	)
}

// htmlPreviewPage is the subset of *mygo.Page the preview guards configure.
type htmlPreviewPage interface {
	SetPermissionHandler(func(mygo.PermissionRequest) bool)
	OnWillDownload(func(e *mygo.DownloadEvent)) func()
	SetWindowOpenHandler(func(mygo.WindowOpenRequest) *mygo.WindowOptions)
	OnWillNavigate(func(e *mygo.NavigateEvent)) func()
}

// attachHTMLViewGuards keeps the previewed HTML untrusted: no Go bridge, no
// permissions, no downloads, no popups, and navigation only to the same file
// (fragments aside).
func attachHTMLViewGuards(view *mygo.WebView, fileURL string) {
	if view == nil || view.Page() == nil {
		return
	}
	attachHTMLPageGuards(view.Page(), fileURL)
}

func attachHTMLPageGuards(page htmlPreviewPage, fileURL string) {
	if page == nil {
		return
	}
	page.SetPermissionHandler(func(mygo.PermissionRequest) bool { return false })
	page.OnWillDownload(func(e *mygo.DownloadEvent) { e.PreventDefault() })
	page.SetWindowOpenHandler(func(mygo.WindowOpenRequest) *mygo.WindowOptions { return nil })
	page.OnWillNavigate(func(e *mygo.NavigateEvent) {
		if !htmlPreviewNavigationAllowed(fileURL, e.URL) {
			e.PreventDefault()
		}
	})
}

func htmlFileURL(absPath string) string {
	slash := filepath.ToSlash(absPath)
	if !strings.HasPrefix(slash, "/") {
		slash = "/" + slash
	}
	return (&url.URL{Scheme: "file", Path: slash}).String()
}

// htmlPreviewNavigationAllowed permits only the loaded file and its fragment
// or query variants. Everything else (other local files, remote URLs, data
// and script URLs) is blocked.
func htmlPreviewNavigationAllowed(baseURL, rawURL string) bool {
	base, err := url.Parse(strings.TrimSpace(baseURL))
	if err != nil || !strings.EqualFold(base.Scheme, "file") || base.Path == "" {
		return false
	}
	raw := strings.TrimSpace(rawURL)
	if raw == "" {
		return false
	}
	u, err := url.Parse(raw)
	if err != nil {
		return false
	}
	if u.Scheme == "" && u.Host == "" {
		u = base.ResolveReference(u)
	}
	if !strings.EqualFold(u.Scheme, "file") || u.Host != base.Host {
		return false
	}
	basePath := cleanFileURLPath(base.Path)
	targetPath := cleanFileURLPath(u.Path)
	if basePath == "" || targetPath == "" {
		return false
	}
	if runtime.GOOS == "windows" {
		return strings.EqualFold(basePath, targetPath)
	}
	return basePath == targetPath
}

func cleanFileURLPath(p string) string {
	if p == "" {
		return ""
	}
	return path.Clean(strings.ReplaceAll(p, "\\", "/"))
}
