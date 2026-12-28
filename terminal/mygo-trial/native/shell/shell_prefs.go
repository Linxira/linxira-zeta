// SPDX-License-Identifier: Apache-2.0

package shell

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strings"

	"github.com/egoist/mygo/ui"
)

// shellPrefs is the persisted shell-ui.json state. Sidebar fields are kept so
// files written by older builds round-trip without losing data even though the
// left sidebar is gone; WelcomeSeen records that the user chose "Don't show
// again" for the first-run guide on this profile. GitDockWidth stores the
// Git dock's width in DIPs.
type shellPrefs struct {
	SidebarWidth     float32 `json:"sidebarWidth,omitempty"`
	SidebarCollapsed bool    `json:"sidebarCollapsed,omitempty"`
	GitDockWidth     float32 `json:"gitDockWidth,omitempty"`
	WelcomeSeen      bool    `json:"welcomeSeen,omitempty"`
	// UpdateNotifiedVersion is the last Zeta Terminal update version the user
	// was notified about, so the background check notifies once per version.
	UpdateNotifiedVersion string `json:"updateNotifiedVersion,omitempty"`
}

func (a *App) shellPrefsPath() string {
	if a.StorageDir == "" {
		return ""
	}
	return filepath.Join(a.StorageDir, "shell-ui.json")
}

// ensureShellState loads persisted shell UI state once before the root view
// binds. A fresh stored profile without welcomeSeen opens the welcome guide.
func (a *App) ensureShellState() {
	if a.shellPrefsLoaded {
		return
	}
	a.shellPrefsLoaded = true
	prefs := shellPrefs{}
	if path := a.shellPrefsPath(); path != "" {
		if data, err := os.ReadFile(path); err == nil {
			_ = json.Unmarshal(data, &prefs)
		}
	}
	a.welcomeSeen = prefs.WelcomeSeen
	width := clampGitDockWidth(prefs.GitDockWidth)
	prefs.GitDockWidth = width
	a.savedShellPrefs = prefs
	a.updateMu.Lock()
	a.updateNotified = strings.TrimSpace(prefs.UpdateNotifiedVersion)
	a.updateMu.Unlock()
	if a.gitDockWidth != nil {
		a.gitDockWidth.Set(width)
	}
	if a.sidebarCollapsed != nil {
		a.sidebarCollapsed.Set(false)
	}
	if !a.welcomeSeen && a.shellPrefsPath() != "" && a.welcomeOpen != nil {
		a.welcomeOpen.Set(true)
	}
}

// watchGitDockWidth persists drag and double-click reset changes to the dock
// width, preserving the other fields in shell-ui.json (notably welcomeSeen).
func (a *App) watchGitDockWidth() {
	if a == nil || a.gitDockWidth == nil {
		return
	}
	ui.Watch(func() float32 { return a.gitDockWidth.Get() }, func(width, prev float32) {
		if prev == 0 {
			return
		}
		a.persistGitDockWidth(width)
	})
}

func (a *App) persistGitDockWidth(width float32) {
	if a == nil {
		return
	}
	width = clampGitDockWidth(width)
	prefs := a.savedShellPrefs
	prefs.GitDockWidth = width
	a.savedShellPrefs = prefs
	if path := a.shellPrefsPath(); path != "" {
		_ = writeShellPrefs(path, prefs)
	}
}

// markWelcomeSeen persists the first-run welcome dismissal immediately so a
// fresh profile sees the guide only once even if the app exits right after.
func (a *App) markWelcomeSeen() {
	if a == nil {
		return
	}
	if a.welcomeSeen && a.savedShellPrefs.WelcomeSeen {
		return
	}
	a.welcomeSeen = true
	prefs := a.savedShellPrefs
	prefs.WelcomeSeen = true
	a.savedShellPrefs = prefs
	if path := a.shellPrefsPath(); path != "" {
		_ = writeShellPrefs(path, prefs)
	}
}

func writeShellPrefs(path string, prefs shellPrefs) error {
	data, err := json.Marshal(prefs)
	if err != nil {
		return err
	}
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		return err
	}
	tmp := path + ".tmp"
	if err := os.WriteFile(tmp, data, 0o600); err != nil {
		return err
	}
	if err := os.Rename(tmp, path); err != nil {
		_ = os.Remove(tmp)
		return err
	}
	return nil
}

// toggleSidebar and setSidebarCollapsed stay for the legacy sidebar-mode
// helpers in git_integration.go; the left sidebar itself is no longer shown.
func (a *App) toggleSidebar() {
	if a.sidebarCollapsed == nil {
		return
	}
	a.setSidebarCollapsed(!a.sidebarCollapsed.Peek())
}

func (a *App) setSidebarCollapsed(collapsed bool) {
	if a.sidebarCollapsed != nil {
		a.sidebarCollapsed.Set(collapsed)
	}
}
