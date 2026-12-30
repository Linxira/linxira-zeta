// SPDX-License-Identifier: Apache-2.0

package shell

import (
	"net/url"
	"os"
	"path"
	"strings"

	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/i18n"
)

// Host page IDs a guest may ask the Terminal to open. Only these IDs are
// accepted; the guest never supplies a URL, path, shell command or session.
const (
	hostPagePlugins  = "plugins"
	hostPageSettings = "settings"
	hostPageHelp     = "help"
)

// openHostPage opens one resolved host page. The shell shows it in a native
// browser block when a window and RPC are ready, and falls back to the
// external browser; tests replace this hook to observe navigation.
var openHostPage = func(a *App, rawURL, title string) {
	a.openWebBlock(rawURL, title)
}

// handleHostQuery routes guest host queries to allowlisted Terminal actions.
// It is fire-and-forget: the TSP host sends no reply, and unknown or malformed
// commands return false so older and newer guests stay compatible.
func (a *App) handleHostQuery(command string, fields map[string]any) bool {
	if a == nil {
		return false
	}
	switch strings.TrimSpace(command) {
	case "rail.toggle":
		return a.hostRailCommand(command, fields)
	case "page.open":
		return a.hostPageOpenCommand(fields)
	default:
		return false
	}
}

// hostRailCommand applies a guest host query to Terminal chrome. The command
// is a fire-and-forget rail toggle: no verbs, no reply. Unknown commands and
// sides are ignored so older and newer guests stay compatible.
func (a *App) hostRailCommand(command string, fields map[string]any) bool {
	if strings.TrimSpace(command) != "rail.toggle" {
		return false
	}
	if raw, ok := fields["side"]; ok {
		side, ok := raw.(string)
		if !ok || !strings.EqualFold(strings.TrimSpace(side), "left") {
			return false
		}
	}
	open := -1
	if raw, ok := fields["open"]; ok {
		value, ok := raw.(bool)
		if !ok {
			return false
		}
		if value {
			open = 1
		} else {
			open = 0
		}
	}
	a.post(func() {
		switch open {
		case 1:
			a.setLeftRailOpen(true)
		case 0:
			a.setLeftRailOpen(false)
		default:
			a.toggleLeftRail()
		}
	})
	return true
}

// hostPageOpenCommand handles the allowlisted `page.open` host command. The
// `page` field must be one of the fixed page IDs; every other field (URLs,
// shell commands, session IDs, tokens) is ignored.
func (a *App) hostPageOpenCommand(fields map[string]any) bool {
	page, ok := hostPageID(fields)
	if !ok {
		return false
	}
	switch page {
	case hostPagePlugins:
		a.post(a.openPluginsPage)
	case hostPageSettings:
		a.post(a.openSettings)
	case hostPageHelp:
		a.post(a.openHelp)
	default:
		return false
	}
	return true
}

func hostPageID(fields map[string]any) (string, bool) {
	if fields == nil {
		return "", false
	}
	raw, ok := fields["page"]
	if !ok {
		return "", false
	}
	value, ok := raw.(string)
	if !ok {
		return "", false
	}
	page := strings.ToLower(strings.TrimSpace(value))
	switch page {
	case hostPagePlugins, hostPageSettings, hostPageHelp:
		return page, true
	default:
		return "", false
	}
}

// openPluginsPage opens the hosted Plugin management page when a local serve
// is registered, focusing an existing page block when one is already open.
// Without a serve it opens the native Extensions settings section so plugin
// policy stays reachable.
func (a *App) openPluginsPage() {
	if a == nil {
		return
	}
	if pageURL, ok := a.hostedPageURL(hostPagePlugins); ok {
		if a.focusHostPageBlock(pageURL) {
			return
		}
		openHostPage(a, pageURL, a.t(i18n.HostPluginsTitle))
		return
	}
	a.openSettingsSection("terminal-extensions")
}

// hostedPageURL resolves an allowlisted hosted page from the local serve. It
// prefers the in-memory discovery state and falls back to the registered
// serve registry without spawning a process.
func (a *App) hostedPageURL(page string) (string, bool) {
	base := ""
	if a != nil && a.serveOnline() {
		base = a.serveBaseURL()
	}
	if base == "" {
		base = registeredServeBaseURL()
	}
	if base == "" {
		return "", false
	}
	return hostPageURLFromBase(base, page)
}

func registeredServeBaseURL() string {
	home, err := os.UserHomeDir()
	if err != nil {
		return ""
	}
	for _, candidate := range serveRegistryCandidates(os.Getenv, home) {
		if base, ok := loopbackBaseURL(candidate.WebURL); ok {
			return base
		}
	}
	return ""
}

func hostPageURLFromBase(base, page string) (string, bool) {
	base, ok := loopbackBaseURL(base)
	if !ok {
		return "", false
	}
	u, err := url.Parse(base)
	if err != nil {
		return "", false
	}
	u.Path = strings.TrimRight(u.Path, "/") + "/pages/" + page + "/"
	pageURL := u.String()
	if !hostPageURLAllowed(pageURL, page) {
		return "", false
	}
	return pageURL, true
}

// hostPageURLAllowed keeps host page navigation on loopback HTTP(S) pages
// for the requested page ID, rejecting userinfo, foreign hosts and other
// serve surfaces.
func hostPageURLAllowed(rawURL, page string) bool {
	u, err := url.Parse(strings.TrimSpace(rawURL))
	if err != nil || !isLoopbackHost(u.Hostname()) || u.User != nil {
		return false
	}
	if !strings.EqualFold(u.Scheme, "http") && !strings.EqualFold(u.Scheme, "https") {
		return false
	}
	cleaned := path.Clean("/" + strings.TrimPrefix(u.Path, "/"))
	if cleaned == "/"+page {
		return true
	}
	return strings.HasSuffix(cleaned, "/pages/"+page) || strings.HasSuffix(cleaned, "/zeta-pages/"+page)
}

// focusHostPageBlock brings an existing web block showing pageURL forward so
// repeated host page requests do not stack duplicate plugin pages.
func (a *App) focusHostPageBlock(pageURL string) bool {
	snap := a.currentSnapshot()
	if snap == nil {
		return false
	}
	want := strings.TrimRight(strings.TrimSpace(pageURL), "/")
	for id, block := range snap.Blocks {
		if block == nil || block.Meta == nil {
			continue
		}
		if view, _ := block.Meta["view"].(string); view != "web" {
			continue
		}
		raw, _ := block.Meta["url"].(string)
		if strings.TrimRight(strings.TrimSpace(raw), "/") != want {
			continue
		}
		if a.focusBlockByID(id) {
			return true
		}
	}
	return false
}
