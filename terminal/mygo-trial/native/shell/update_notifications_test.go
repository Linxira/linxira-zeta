// SPDX-License-Identifier: Apache-2.0

package shell

import (
	"context"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"sync"
	"testing"
	"time"

	"github.com/egoist/mygo/ui"

	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/wavesrv"
)

func lastTerminalUpdateCheck(app *App) versionUpdateCheck {
	app.updateMu.Lock()
	defer app.updateMu.Unlock()
	return app.lastUpdateCheck
}

func TestUpdateCheckNotifiesOncePerVersionAndNeverInstalls(t *testing.T) {
	recorder := &serviceRecorder{}
	var mu sync.Mutex
	latest := "1.6.0"
	fake, client, _ := newShellRPCFake(t, func(string, json.RawMessage) (any, error) { return nil, nil })
	fake.mu.Lock()
	fake.serviceHandler = func(service, method string, args []json.RawMessage) (any, error) {
		recorder.add(service, method, args)
		if service != "agent" || method != "VersionManagerCheck" {
			return nil, errors.New("unexpected service call " + service + "." + method)
		}
		mu.Lock()
		version := latest
		mu.Unlock()
		return map[string]any{
			"tool":            "terminal",
			"currentversion":  "1.5.0",
			"latestversion":   version,
			"updateavailable": true,
			"source":          "github",
			"releaseurl":      "https://github.com/Linxira-OS/linxira-zeta/releases/tag/zeta-terminal-v" + version,
			"checkedat":       "2026-12-28T00:00:00Z",
		}, nil
	}
	fake.mu.Unlock()

	notifications := installNotificationSeams(t, true)
	previousOpen := openVersionReleaseURL
	opened := 0
	openVersionReleaseURL = func(raw string) error {
		opened++
		return nil
	}
	t.Cleanup(func() { openVersionReleaseURL = previousOpen })

	storageDir := t.TempDir()
	app := NewApp(client)
	t.Cleanup(app.Close)
	app.StorageDir = storageDir
	app.windowAttached = true
	app.applyFullConfig(map[string]any{"term:updatenotifications": true}, "", "")

	waitForShellTest(t, "terminal update notification", func() bool {
		return len(notifications.list()) == 1
	})
	if calls := recorder.byMethod("VersionManagerCheck"); len(calls) != 1 {
		t.Fatalf("VersionManagerCheck calls = %d, want 1", len(calls))
	}
	if calls := recorder.byMethod("VersionManagerInstall"); len(calls) != 0 {
		t.Fatalf("background check auto-installed: %d calls", len(calls))
	}
	if calls := recorder.byMethod("VersionManagerTerminalUpdate"); len(calls) != 0 {
		t.Fatalf("background check ran terminal update: %d calls", len(calls))
	}
	if opened != 0 {
		t.Fatalf("background check opened %d release URLs without confirmation", opened)
	}
	notes := notifications.list()
	if notes[0].opts.Silent {
		t.Fatal("update notification must not be silent")
	}
	if notes[0].opts.ID != TerminalUpdateNotificationID("1.6.0") {
		t.Fatalf("update notification ID = %q", notes[0].opts.ID)
	}
	if notes[0].opts.Title == "" || notes[0].opts.Body == "" {
		t.Fatalf("update notification missing text: %+v", notes[0].opts)
	}
	if notice := app.updateNotice.Peek(); notice.Version != "1.6.0" || notice.ReleaseURL == "" {
		t.Fatalf("in-app update notice = %+v", notice)
	}
	// The available version is persisted in the existing shell profile state.
	raw, err := os.ReadFile(filepath.Join(storageDir, "shell-ui.json"))
	if err != nil {
		t.Fatalf("read shell-ui.json: %v", err)
	}
	var prefs shellPrefs
	if err := json.Unmarshal(raw, &prefs); err != nil {
		t.Fatalf("decode shell-ui.json: %v", err)
	}
	if prefs.UpdateNotifiedVersion != "1.6.0" {
		t.Fatalf("persisted updateNotifiedVersion = %q, want 1.6.0", prefs.UpdateNotifiedVersion)
	}

	// A second config apply in the same run does not check or notify again.
	app.applyFullConfig(map[string]any{"term:updatenotifications": true}, "", "")
	time.Sleep(50 * time.Millisecond)
	if calls := recorder.byMethod("VersionManagerCheck"); len(calls) != 1 {
		t.Fatalf("repeat config apply checked again: %d calls", len(calls))
	}
	if len(notifications.list()) != 1 {
		t.Fatalf("repeat config apply notified again: %d notifications", len(notifications.list()))
	}

	// A fresh app with the same profile dedupes the same available version.
	app2 := NewApp(client)
	t.Cleanup(app2.Close)
	app2.StorageDir = storageDir
	app2.windowAttached = true
	app2.applyFullConfig(map[string]any{"term:updatenotifications": true}, "", "")
	waitForShellTest(t, "second app update check", func() bool {
		return lastTerminalUpdateCheck(app2).LatestVersion == "1.6.0"
	})
	if len(notifications.list()) != 1 {
		t.Fatalf("persisted version notified again: %d notifications", len(notifications.list()))
	}
	if notice := app2.updateNotice.Peek(); notice.Version != "" {
		t.Fatalf("deduped version still showed banner: %+v", notice)
	}

	// A newer available version notifies once again.
	mu.Lock()
	latest = "1.7.0"
	mu.Unlock()
	app3 := NewApp(client)
	t.Cleanup(app3.Close)
	app3.StorageDir = storageDir
	app3.windowAttached = true
	app3.applyFullConfig(map[string]any{"term:updatenotifications": true}, "", "")
	waitForShellTest(t, "new version notification", func() bool {
		return len(notifications.list()) == 2
	})
	notes = notifications.list()
	if notes[1].opts.ID != TerminalUpdateNotificationID("1.7.0") || notes[1].opts.Silent {
		t.Fatalf("new version notification = %+v", notes[1].opts)
	}
	if notice := app3.updateNotice.Peek(); notice.Version != "1.7.0" {
		t.Fatalf("new version banner = %+v", notice)
	}
	if opened != 0 {
		t.Fatalf("update checks opened release URLs without confirmation: %d", opened)
	}
}

func TestUpdateCheckRespectsDisabledSetting(t *testing.T) {
	fake, client, rpc := newShellRPCFake(t, func(string, json.RawMessage) (any, error) { return nil, nil })
	_ = fake
	recorder := &serviceRecorder{}
	fake.mu.Lock()
	fake.serviceHandler = func(service, method string, args []json.RawMessage) (any, error) {
		recorder.add(service, method, args)
		return nil, errors.New("unexpected service call")
	}
	fake.mu.Unlock()

	var mu sync.Mutex
	checks := 0
	prevCheck := terminalUpdateCheckFn
	terminalUpdateCheckFn = func(ctx context.Context, client *wavesrv.Client) (versionUpdateCheck, error) {
		mu.Lock()
		checks++
		mu.Unlock()
		return versionUpdateCheck{
			Tool: "terminal", CurrentVersion: "1.5.0", LatestVersion: "1.6.0",
			UpdateAvailable: true, Source: "github",
			ReleaseURL: "https://github.com/Linxira-OS/linxira-zeta/releases/tag/zeta-terminal-v1.6.0",
		}, nil
	}
	t.Cleanup(func() { terminalUpdateCheckFn = prevCheck })
	notifications := installNotificationSeams(t, true)

	app := NewApp(client)
	t.Cleanup(app.Close)
	attachShellRPC(app, client, rpc)
	app.StorageDir = t.TempDir()
	app.windowAttached = true
	app.applyFullConfig(map[string]any{"term:updatenotifications": false}, "", "")
	time.Sleep(50 * time.Millisecond)
	mu.Lock()
	gotChecks := checks
	mu.Unlock()
	if gotChecks != 0 {
		t.Fatalf("disabled setting ran %d background checks", gotChecks)
	}
	if len(notifications.list()) != 0 {
		t.Fatalf("disabled setting notified: %+v", notifications.list())
	}
	if len(recorder.byMethod("VersionManagerCheck")) != 0 {
		t.Fatal("disabled setting called VersionManagerCheck")
	}

	// Even a direct check result stays quiet while disabled.
	app.applyTerminalUpdateCheck(versionUpdateCheck{
		Tool: "terminal", CurrentVersion: "1.5.0", LatestVersion: "1.6.0",
		UpdateAvailable: true, ReleaseURL: "https://example.test/release",
	})
	if app.updateNotice.Peek().Version != "" || len(notifications.list()) != 0 {
		t.Fatal("disabled setting showed an update notice")
	}

	// Turning the setting off clears an existing in-app banner.
	app.updateNotice.Set(terminalUpdateNotice{Version: "1.6.0"})
	app.applySavedSettings(map[string]any{"term:updatenotifications": false}, nil)
	if app.updateNotice.Peek().Version != "" {
		t.Fatal("disabling update notifications did not clear the banner")
	}

	// Turning it on starts the background check.
	app.applySavedSettings(map[string]any{"term:updatenotifications": true}, nil)
	waitForShellTest(t, "enabled update check", func() bool {
		mu.Lock()
		defer mu.Unlock()
		return checks == 1
	})
	waitForShellTest(t, "enabled update notification", func() bool {
		return len(notifications.list()) == 1
	})
}

func TestUpdateBannerAndNotificationClickOpenConfirmation(t *testing.T) {
	previousOpen := openVersionReleaseURL
	opened := 0
	openVersionReleaseURL = func(raw string) error {
		opened++
		return nil
	}
	t.Cleanup(func() { openVersionReleaseURL = previousOpen })

	app := NewApp(nil)
	t.Cleanup(app.Close)
	app.updateNotice.Set(terminalUpdateNotice{
		Version:        "1.6.0",
		CurrentVersion: "1.5.0",
		ReleaseURL:     "https://github.com/Linxira-OS/linxira-zeta/releases/tag/zeta-terminal-v1.6.0",
		Source:         "github",
	})
	tt := ui.NewTester(func() {
		ui.Dynamic(func() {
			bindAppTestContext(app)
			_ = app.locale.Get()
			app.renderTerminalUpdateNotice()
		})
	}, 900, 200)
	t.Cleanup(tt.Close)
	tt.Frame()
	for _, want := range []string{
		"Zeta Terminal 1.6.0 is available.", "Review update", "Dismiss",
	} {
		if !tt.HasText(want) {
			t.Fatalf("update banner missing %q; texts=%v", want, tt.Texts())
		}
	}

	if err := tt.Click("Review update"); err != nil {
		t.Fatalf("click Review update: %v", err)
	}
	st := app.ensureSettingsState(settingsDialogStateKey)
	if !app.settingsDialogOpen.Peek() {
		t.Fatal("Review update did not open settings")
	}
	if st.section.Peek() != "manage-versions" {
		t.Fatalf("Review update section = %q, want manage-versions", st.section.Peek())
	}
	if st.versions == nil || st.versions.pendingConfirm == nil {
		t.Fatalf("Review update did not open the confirmation: %+v", st.versions)
	}
	confirm := st.versions.pendingConfirm
	if confirm.Tool != versionToolTerminal || confirm.Kind != versionActionTerminalUpdate {
		t.Fatalf("confirmation = %+v", confirm)
	}
	if check, ok := st.versions.checks[versionToolTerminal]; !ok || check.LatestVersion != "1.6.0" || check.ReleaseURL == "" {
		t.Fatalf("seeded terminal check = %+v, %v", check, ok)
	}
	if opened != 0 {
		t.Fatalf("banner opened release URL without confirmation: %d", opened)
	}

	// Dismiss hides the banner for this run.
	app.updateNotice.Set(terminalUpdateNotice{Version: "1.6.0", ReleaseURL: "https://example.test/release"})
	tt.Frame()
	if err := tt.Click("Dismiss"); err != nil {
		t.Fatalf("click Dismiss: %v", err)
	}
	tt.Frame()
	if app.updateNotice.Peek().Version != "" {
		t.Fatal("Dismiss did not clear the banner")
	}

	// Clicking the system update notification opens the same confirmation.
	notifications := installNotificationSeams(t, true)
	app2 := NewApp(nil)
	t.Cleanup(app2.Close)
	app2.updateNotice.Set(terminalUpdateNotice{
		Version:    "1.6.0",
		ReleaseURL: "https://example.test/release",
	})
	app2.showTerminalUpdateSystemNotification(terminalUpdateNotice{
		Version:    "1.6.0",
		ReleaseURL: "https://example.test/release",
	})
	notes := notifications.list()
	if len(notes) != 1 || notes[0].opts.Silent {
		t.Fatalf("update notification = %+v", notes)
	}
	if notes[0].onClick == nil {
		t.Fatal("update notification has no click handler")
	}
	notes[0].onClick()
	st2 := app2.ensureSettingsState(settingsDialogStateKey)
	if st2.section.Peek() != "manage-versions" || st2.versions == nil || st2.versions.pendingConfirm == nil {
		t.Fatalf("notification click did not open confirmation: section=%q versions=%+v", st2.section.Peek(), st2.versions)
	}
	if confirm := st2.versions.pendingConfirm; confirm.Tool != versionToolTerminal || confirm.Kind != versionActionTerminalUpdate {
		t.Fatalf("notification click confirmation = %+v", confirm)
	}
	app2.HandleTerminalUpdateNotification("unrelated-id")
	if opened != 0 {
		t.Fatalf("notification click opened release URL without confirmation: %d", opened)
	}
}
