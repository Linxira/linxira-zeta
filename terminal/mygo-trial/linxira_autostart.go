// SPDX-License-Identifier: Apache-2.0

package main

import (
	"errors"
	"fmt"
	"os"
	"strings"
)

// LinxiraAutostartEnvVar is the configurable policy switch for enabling
// start-at-login once on a fresh Linxira OS profile. Unset/true enables the
// one-time default; 0/false/off/no disables it. An explicit persisted opt-out
// in native-host.json always wins.
const LinxiraAutostartEnvVar = "ZETA_TERMINAL_LINXIRA_AUTOSTART"

type autostartDefaultDeps struct {
	IsLinxiraOS    func() bool
	OpenAtLogin    func() bool
	SetOpenAtLogin func(bool) error
	Getenv         func(string) string
	Logf           func(string, ...any)
}

func autostartDefaultPolicyEnabled(getenv func(string) string) bool {
	if getenv == nil {
		getenv = os.Getenv
	}
	switch strings.ToLower(strings.TrimSpace(getenv(LinxiraAutostartEnvVar))) {
	case "0", "false", "no", "off":
		return false
	default:
		return true
	}
}

// refreshEnabledAutostart rewrites a login entry that is already enabled but
// may point at a previous install path. App updates, AppImage moves, and
// package upgrades change the executable while the XDG entry/Win32 Run value
// keeps the old path; the desktop then silently fails to start Terminal. The
// rewrite is idempotent and only runs when the entry is currently enabled, so
// an explicit user opt-out (Hidden=true, X-GNOME-Autostart-enabled=false, or a
// removed entry) is never resurrected. It does not run on smoke tests.
func refreshEnabledAutostart(deps autostartDefaultDeps) (bool, error) {
	if deps.OpenAtLogin == nil || deps.SetOpenAtLogin == nil {
		return false, errors.New("autostart hooks are unavailable")
	}
	if !deps.OpenAtLogin() {
		return false, nil
	}
	if err := deps.SetOpenAtLogin(true); err != nil {
		if deps.Logf != nil {
			deps.Logf("Zeta Terminal: refreshing start at login: %v", err)
		}
		return false, fmt.Errorf("refreshing start at login: %w", err)
	}
	return true, nil
}

// ensureLinxiraAutostartDefault enables login autostart once on a fresh
// Linxira OS profile through the injected SetOpenAtLogin hook (production uses
// mygo.App.SetOpenAtLogin, which writes only the user-level XDG autostart
// entry on Linux). A persisted explicit opt-out (autostart=false) or the
// LinxiraAutostartEnvVar policy switch disables it. The one-time marker is
// stored beside the other host preferences in <storageDir>/native-host.json;
// nothing is written to system directories such as /etc/xdg/autostart.
func ensureLinxiraAutostartDefault(storageDir string, deps autostartDefaultDeps) (bool, error) {
	if deps.IsLinxiraOS == nil || !deps.IsLinxiraOS() {
		return false, nil
	}
	if strings.TrimSpace(storageDir) == "" {
		return false, errors.New("native host storage directory is unavailable")
	}
	if deps.Getenv == nil {
		deps.Getenv = os.Getenv
	}
	if !autostartDefaultPolicyEnabled(deps.Getenv) {
		return false, nil
	}
	prefs := loadHostPrefsFile(storageDir)
	if prefs.AutostartDefaultApplied {
		return false, nil
	}
	if prefs.Autostart != nil && !*prefs.Autostart {
		// Preserve an explicit user opt-out; never re-enable it.
		return false, nil
	}
	if deps.OpenAtLogin == nil || deps.SetOpenAtLogin == nil {
		return false, errors.New("autostart hooks are unavailable")
	}
	if deps.OpenAtLogin() {
		prefs.AutostartDefaultApplied = true
		if err := writeHostPrefsFile(storageDir, prefs); err != nil {
			return false, err
		}
		return false, nil
	}
	if err := deps.SetOpenAtLogin(true); err != nil {
		if deps.Logf != nil {
			deps.Logf("Zeta Terminal: enabling start at login: %v", err)
		}
		return false, fmt.Errorf("enabling start at login: %w", err)
	}
	prefs.AutostartDefaultApplied = true
	if err := writeHostPrefsFile(storageDir, prefs); err != nil {
		return true, err
	}
	return true, nil
}
