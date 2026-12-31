// SPDX-License-Identifier: Apache-2.0

package main

import (
	"errors"
	"os"
	"testing"
)

func TestEnsureLinxiraAutostartDefaultOneTime(t *testing.T) {
	dir := t.TempDir()
	calls := 0
	enabled := false
	deps := autostartDefaultDeps{
		IsLinxiraOS: func() bool { return true },
		OpenAtLogin: func() bool { return enabled },
		SetOpenAtLogin: func(value bool) error {
			calls++
			enabled = value
			return nil
		},
		Getenv: func(string) string { return "" },
		Logf:   func(string, ...any) {},
	}
	changed, err := ensureLinxiraAutostartDefault(dir, deps)
	if err != nil || !changed || !enabled || calls != 1 {
		t.Fatalf("first call: changed=%v enabled=%v calls=%d err=%v", changed, enabled, calls, err)
	}
	prefs := loadHostPrefsFile(dir)
	if !prefs.AutostartDefaultApplied {
		t.Fatal("one-time marker was not persisted")
	}
	changed, err = ensureLinxiraAutostartDefault(dir, deps)
	if err != nil || changed || calls != 1 {
		t.Fatalf("second call: changed=%v calls=%d err=%v", changed, calls, err)
	}
}

func TestEnsureLinxiraAutostartDefaultPreservesOptOutPolicyAndNonLinxira(t *testing.T) {
	dir := t.TempDir()
	if err := writeHostPrefsFile(dir, nativeHostPrefs{
		CloseToTray: new(false),
		Autostart:   new(false),
	}); err != nil {
		t.Fatal(err)
	}
	calls := 0
	deps := autostartDefaultDeps{
		IsLinxiraOS:    func() bool { return true },
		OpenAtLogin:    func() bool { return false },
		SetOpenAtLogin: func(bool) error { calls++; return nil },
		Getenv:         func(string) string { return "" },
	}
	changed, err := ensureLinxiraAutostartDefault(dir, deps)
	if err != nil || changed || calls != 0 {
		t.Fatalf("opt-out call: changed=%v calls=%d err=%v", changed, calls, err)
	}
	prefs := loadHostPrefsFile(dir)
	if prefs.Autostart == nil || *prefs.Autostart {
		t.Fatalf("explicit opt-out was overwritten: %+v", prefs)
	}
	if prefs.CloseToTray == nil || *prefs.CloseToTray {
		t.Fatalf("closeToTray preference was overwritten: %+v", prefs)
	}

	// Policy switch disables the one-time default without writing prefs.
	policyDir := t.TempDir()
	policyCalls := 0
	policyDeps := autostartDefaultDeps{
		IsLinxiraOS:    func() bool { return true },
		OpenAtLogin:    func() bool { return false },
		SetOpenAtLogin: func(bool) error { policyCalls++; return nil },
		Getenv: func(key string) string {
			if key == LinxiraAutostartEnvVar {
				return "0"
			}
			return ""
		},
	}
	changed, err = ensureLinxiraAutostartDefault(policyDir, policyDeps)
	if err != nil || changed || policyCalls != 0 {
		t.Fatalf("policy-disabled call: changed=%v calls=%d err=%v", changed, policyCalls, err)
	}
	if _, err := os.Stat(hostPrefsFilePath(policyDir)); !os.IsNotExist(err) {
		t.Fatalf("policy-disabled call wrote prefs: %v", err)
	}

	// Non-Linxira systems are a no-op.
	otherDir := t.TempDir()
	otherCalls := 0
	changed, err = ensureLinxiraAutostartDefault(otherDir, autostartDefaultDeps{
		IsLinxiraOS:    func() bool { return false },
		OpenAtLogin:    func() bool { return false },
		SetOpenAtLogin: func(bool) error { otherCalls++; return nil },
	})
	if err != nil || changed || otherCalls != 0 {
		t.Fatalf("non-Linxira call: changed=%v calls=%d err=%v", changed, otherCalls, err)
	}
	if _, err := os.Stat(hostPrefsFilePath(otherDir)); !os.IsNotExist(err) {
		t.Fatalf("non-Linxira call wrote prefs: %v", err)
	}
}

func TestEnsureLinxiraAutostartDefaultAlreadyEnabledAndFailure(t *testing.T) {
	alreadyDir := t.TempDir()
	calls := 0
	changed, err := ensureLinxiraAutostartDefault(alreadyDir, autostartDefaultDeps{
		IsLinxiraOS:    func() bool { return true },
		OpenAtLogin:    func() bool { return true },
		SetOpenAtLogin: func(bool) error { calls++; return nil },
	})
	if err != nil || changed || calls != 0 {
		t.Fatalf("already enabled: changed=%v calls=%d err=%v", changed, calls, err)
	}
	if !loadHostPrefsFile(alreadyDir).AutostartDefaultApplied {
		t.Fatal("already-enabled profile did not record the one-time marker")
	}

	failDir := t.TempDir()
	failCalls := 0
	failDeps := autostartDefaultDeps{
		IsLinxiraOS: func() bool { return true },
		OpenAtLogin: func() bool { return false },
		SetOpenAtLogin: func(bool) error {
			failCalls++
			return errors.New("desktop entry denied")
		},
		Getenv: func(string) string { return "" },
	}
	if _, err := ensureLinxiraAutostartDefault(failDir, failDeps); err == nil {
		t.Fatal("setter failure must be reported")
	}
	if loadHostPrefsFile(failDir).AutostartDefaultApplied {
		t.Fatal("failed attempt must not consume the one-time marker")
	}
	if _, err := ensureLinxiraAutostartDefault(failDir, failDeps); err == nil {
		t.Fatal("retry should attempt the setter again")
	}
	if failCalls != 2 {
		t.Fatalf("failed retries = %d, want 2", failCalls)
	}
}

func TestRefreshEnabledAutostartRewritesOnlyEnabledEntry(t *testing.T) {
	enabled := true
	calls := 0
	changed, err := refreshEnabledAutostart(autostartDefaultDeps{
		OpenAtLogin: func() bool { return enabled },
		SetOpenAtLogin: func(value bool) error {
			calls++
			enabled = value
			return nil
		},
	})
	if err != nil || !changed || calls != 1 || !enabled {
		t.Fatalf("refresh enabled entry: changed=%v calls=%d enabled=%v err=%v", changed, calls, enabled, err)
	}

	enabled = false
	calls = 0
	changed, err = refreshEnabledAutostart(autostartDefaultDeps{
		OpenAtLogin:    func() bool { return false },
		SetOpenAtLogin: func(bool) error { calls++; return nil },
	})
	if err != nil || changed || calls != 0 {
		t.Fatalf("refresh disabled entry: changed=%v calls=%d err=%v", changed, calls, err)
	}

	_, err = refreshEnabledAutostart(autostartDefaultDeps{
		OpenAtLogin:    func() bool { return true },
		SetOpenAtLogin: func(bool) error { return errors.New("denied") },
	})
	if err == nil {
		t.Fatal("refresh failure was not reported")
	}
}

func TestHostSetAutostartPersistsExplicitChoiceAndPreservesOptOut(t *testing.T) {
	dir := t.TempDir()
	host := newNativeHost(nil, dir, t.TempDir(), "")
	var calls []bool
	state := false
	host.openAtLogin = func() bool { return state }
	host.setOpenAtLogin = func(value bool) error {
		calls = append(calls, value)
		state = value
		return nil
	}
	if err := host.setAutostart(false); err != nil {
		t.Fatalf("setAutostart(false): %v", err)
	}
	prefs := loadHostPrefsFile(dir)
	if prefs.Autostart == nil || *prefs.Autostart {
		t.Fatalf("explicit false was not persisted: %+v", prefs)
	}
	if err := host.setCloseToTray(false); err != nil {
		t.Fatalf("setCloseToTray(false): %v", err)
	}
	prefs = loadHostPrefsFile(dir)
	if prefs.Autostart == nil || *prefs.Autostart || prefs.CloseToTray == nil || *prefs.CloseToTray {
		t.Fatalf("close-to-tray write clobbered autostart preference: %+v", prefs)
	}

	host.isLinxiraOS = func() bool { return true }
	host.applyLinxiraAutostartDefault()
	if len(calls) != 1 || calls[0] != false {
		t.Fatalf("Linxira default overrode explicit opt-out: %v", calls)
	}
	if loadHostPrefsFile(dir).AutostartDefaultApplied {
		t.Fatal("opt-out should not consume the one-time default")
	}

	// A fresh Linxira profile enables autostart once through the host hook.
	freshDir := t.TempDir()
	fresh := newNativeHost(nil, freshDir, t.TempDir(), "")
	freshCalls := 0
	freshEnabled := false
	fresh.openAtLogin = func() bool { return freshEnabled }
	fresh.setOpenAtLogin = func(value bool) error {
		freshCalls++
		freshEnabled = value
		return nil
	}
	fresh.isLinxiraOS = func() bool { return true }
	fresh.applyLinxiraAutostartDefault()
	if freshCalls != 1 || !freshEnabled {
		t.Fatalf("fresh profile autostart: calls=%d enabled=%v", freshCalls, freshEnabled)
	}
	fresh.applyLinxiraAutostartDefault()
	// The second launch refreshes the enabled entry (so an app update or move
	// rewrites its Exec path) without consuming another one-time default.
	if freshCalls != 2 {
		t.Fatalf("fresh profile refresh calls=%d, want 2", freshCalls)
	}
	if !fresh.autostartEnabled() {
		t.Fatal("fresh profile did not report enabled autostart")
	}
}
