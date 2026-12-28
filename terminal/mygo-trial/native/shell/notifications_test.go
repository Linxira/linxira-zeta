// SPDX-License-Identifier: Apache-2.0

package shell

import (
	"context"
	"encoding/json"
	"sync"
	"testing"

	"github.com/egoist/mygo"
	"github.com/egoist/mygo/ui"

	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/i18n"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/sound"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/term"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/wavesrv"
)

type soundRecorder struct {
	mu   sync.Mutex
	cues []sound.Cue
}

func (r *soundRecorder) Play(cue sound.Cue) {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.cues = append(r.cues, cue)
}

func (r *soundRecorder) take() []sound.Cue {
	r.mu.Lock()
	defer r.mu.Unlock()
	out := append([]sound.Cue(nil), r.cues...)
	r.cues = nil
	return out
}

type notificationRecorder struct {
	mu    sync.Mutex
	notes []recordedNotification
}

type recordedNotification struct {
	opts    mygo.NotificationOptions
	onClick func()
}

func (r *notificationRecorder) add(opts mygo.NotificationOptions, onClick func()) error {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.notes = append(r.notes, recordedNotification{opts: opts, onClick: onClick})
	return nil
}

func (r *notificationRecorder) list() []recordedNotification {
	r.mu.Lock()
	defer r.mu.Unlock()
	return append([]recordedNotification(nil), r.notes...)
}

func installNotificationSeams(t *testing.T, supported bool) *notificationRecorder {
	t.Helper()
	recorder := &notificationRecorder{}
	prevSupported := notificationsSupported
	prevShow := showSystemNotification
	notificationsSupported = func() bool { return supported }
	showSystemNotification = recorder.add
	t.Cleanup(func() {
		notificationsSupported = prevSupported
		showSystemNotification = prevShow
	})
	return recorder
}

func TestNotificationSettingsPageControlsAndSoundTest(t *testing.T) {
	fake, client, rpc := newShellRPCFake(t, func(cmd string, raw json.RawMessage) (any, error) {
		switch cmd {
		case "getfullconfig", "getglobalconfig":
			return map[string]any{
				"settings": map[string]any{
					"app:language":              "en",
					"term:desktopnotifications": true,
					"term:bellsound":            false,
					"term:bellindicator":        true,
					"term:updatenotifications":  true,
					"term:notificationsound":    "zeta",
				},
				"version":   "1.5.45",
				"buildtime": "2026-12-28",
			}, nil
		case "setconfig":
			return nil, nil
		}
		return nil, nil
	})
	prevCheck := terminalUpdateCheckFn
	terminalUpdateCheckFn = func(ctx context.Context, client *wavesrv.Client) (versionUpdateCheck, error) {
		return versionUpdateCheck{}, nil
	}
	t.Cleanup(func() { terminalUpdateCheckFn = prevCheck })

	app := NewApp(client)
	t.Cleanup(app.Close)
	attachShellRPC(app, client, rpc)
	sounds := &soundRecorder{}
	app.soundPlayer = sounds
	app.Snapshot.Set(testSnapshot("notes", nil))
	app.Tabs.Set([]TabEntry{{ID: "tab-1", Name: "Work"}})
	app.Workspaces.Set([]WorkspaceEntry{{ID: "ws-1", Name: "Main", Active: true}})
	tt := ui.NewTester(app.View, 1200, 900)
	t.Cleanup(tt.Close)

	if err := tt.Click("Notification settings"); err != nil {
		t.Fatalf("click notification bell: %v", err)
	}
	var st *settingsState
	waitForShellTestUI(t, tt, "notification settings load", func() bool {
		st = app.settingsStates[settingsDialogStateKey]
		return st != nil && !st.loading && st.settings != nil
	})
	tt.Frame()
	if st.section.Peek() != "terminal-notifications" {
		t.Fatalf("bell opened section %q, want terminal-notifications", st.section.Peek())
	}
	for _, want := range []string{
		"Notifications", "Desktop notifications", "Bell sound", "Bell indicator",
		"Update notifications", "Notification sound pack", "How notification sounds work",
		"OSC 9/99", "system notification", "Zeta tones", "None", "Play test sound",
	} {
		if !tt.HasText(want) {
			t.Errorf("notification settings page missing %q; texts=%v", want, tt.Texts())
		}
	}
	if !tt.HasText("Zeta Terminal maps them to its own synthesized completion, waiting, and error tones") {
		t.Errorf("sound mapping explanation missing; texts=%v", tt.Texts())
	}
	if !tt.HasText("sends the system notification silently while Zeta's tone plays") {
		t.Errorf("native sound suppression explanation missing; texts=%v", tt.Texts())
	}

	// The controls toggle their settings signals.
	if err := tt.Click("Desktop notifications"); err != nil {
		t.Fatalf("toggle desktop notifications: %v", err)
	}
	tt.Frame()
	if st.bools["term:desktopnotifications"].Peek() {
		t.Fatal("desktop notifications checkbox did not toggle off")
	}
	if err := tt.Click("Update notifications"); err != nil {
		t.Fatalf("toggle update notifications: %v", err)
	}
	tt.Frame()
	if st.bools["term:updatenotifications"].Peek() {
		t.Fatal("update notifications checkbox did not toggle off")
	}
	if err := tt.Click("Bell sound"); err != nil {
		t.Fatalf("toggle bell sound: %v", err)
	}
	tt.Frame()
	if !st.bools["term:bellsound"].Peek() {
		t.Fatal("bell sound checkbox did not toggle on")
	}
	if err := tt.Click("Bell indicator"); err != nil {
		t.Fatalf("toggle bell indicator: %v", err)
	}
	tt.Frame()
	if st.bools["term:bellindicator"].Peek() {
		t.Fatal("bell indicator checkbox did not toggle off")
	}

	// The test action plays the selected pack's completion tone.
	if err := tt.Click("Play test sound"); err != nil {
		t.Fatalf("click test sound: %v", err)
	}
	if got := sounds.take(); len(got) != 1 || got[0] != sound.CueCompletion {
		t.Fatalf("test sound cues = %v, want [completion]", got)
	}
	tt.Scroll(ui.Point{X: 800, Y: 600}, 0, 600)
	tt.Frame()
	if err := tt.Click("None"); err != nil {
		t.Fatalf("select None sound pack: %v", err)
	}
	tt.Frame()
	if got := st.values["term:notificationsound"].Peek(); got != notificationSoundPackNone {
		t.Fatalf("sound pack = %q, want none", got)
	}
	app.testNotificationSound(st)
	if got := sounds.take(); len(got) != 0 {
		t.Fatalf("test sound with None played %v", got)
	}

	// Saving persists the notification keys through setconfig.
	if err := tt.Click("Save settings"); err != nil {
		t.Fatalf("save notification settings: %v", err)
	}
	waitForShellTestUI(t, tt, "notification settings saved", func() bool {
		return len(fake.callsOf("setconfig")) > 0
	})
	var updates map[string]any
	if err := json.Unmarshal(fake.callsOf("setconfig")[0].Data, &updates); err != nil {
		t.Fatalf("decode setconfig: %v", err)
	}
	if updates["term:desktopnotifications"] != false || updates["term:bellsound"] != true ||
		updates["term:bellindicator"] != false || updates["term:updatenotifications"] != false ||
		updates["term:notificationsound"] != "none" {
		t.Fatalf("notification updates = %v", updates)
	}

	// The command palette action opens the same dedicated page.
	app.closeSettingsDialog()
	app.runPaletteCommand("window.notifications")
	waitForShellTestUI(t, tt, "palette notification settings", func() bool {
		tt.Frame()
		return st.section.Peek() == "terminal-notifications"
	})
	if !app.settingsDialogOpen.Peek() {
		t.Fatal("window.notifications did not open settings")
	}

	// Chinese localization covers the notification page strings.
	app.applyFullConfig(map[string]any{"app:language": i18n.LocaleChinese}, "", "")
	tt.Frame()
	for _, want := range []string{"通知", "桌面通知", "更新通知", "通知提示音包", "播放测试音"} {
		if !tt.HasText(want) {
			t.Errorf("Chinese notification page missing %q; texts=%v", want, tt.Texts())
		}
	}
}

func TestTerminalNotificationSoundMappingAndSilentSuppression(t *testing.T) {
	app := NewApp(nil)
	t.Cleanup(app.Close)
	sounds := &soundRecorder{}
	app.soundPlayer = sounds
	notifications := installNotificationSeams(t, true)
	app.syncSavedTermSettings(map[string]any{
		"term:desktopnotifications": true,
		"term:notificationsound":    "zeta",
	})
	block := &wavesrv.Block{OID: "block-1"}

	app.showTerminalNotification(block, term.Notification{
		Title: "zetacode", Body: "Complete", Type: "completion",
	})
	if got := sounds.take(); len(got) != 1 || got[0] != sound.CueCompletion {
		t.Fatalf("completion cues = %v", got)
	}
	notes := notifications.list()
	if len(notes) != 1 {
		t.Fatalf("completion notifications = %d, want 1", len(notes))
	}
	if !notes[0].opts.Silent {
		t.Fatal("completion notification must be silent when Zeta's tone plays")
	}
	if notes[0].opts.Title != "zetacode" || notes[0].opts.Body != "Complete" {
		t.Fatalf("notification opts = %+v", notes[0].opts)
	}

	app.showTerminalNotification(block, term.Notification{
		Title: "zetacode", Body: "Failed", Type: "error",
	})
	if got := sounds.take(); len(got) != 1 || got[0] != sound.CueError {
		t.Fatalf("error cues = %v", got)
	}
	if !notifications.list()[1].opts.Silent {
		t.Fatal("error notification must be silent when Zeta's tone plays")
	}

	app.showTerminalNotification(block, term.Notification{
		Title: "zetacode", Body: "Waiting", Type: "input",
	})
	if got := sounds.take(); len(got) != 1 || got[0] != sound.CueInput {
		t.Fatalf("input cues = %v", got)
	}

	// Zeta Code's ask and interactive-console notifications carry type
	// "ask"/"console"; both are input-required events and use the waiting tone.
	for _, typ := range []string{"ask", "console"} {
		app.showTerminalNotification(block, term.Notification{
			Title: "zetacode", Body: "Waiting for input: " + typ, Type: typ,
		})
		if got := sounds.take(); len(got) != 1 || got[0] != sound.CueInput {
			t.Fatalf("%s cues = %v, want [input]", typ, got)
		}
	}

	// Explicit Sound: silent suppresses both our tone and the OS sound.
	app.showTerminalNotification(block, term.Notification{
		Title: "zetacode", Body: "Muted", Type: "error", Sound: "silent",
	})
	if got := sounds.take(); len(got) != 0 {
		t.Fatalf("silent notification played cues %v", got)
	}
	notes = notifications.list()
	if len(notes) != 6 || !notes[5].opts.Silent {
		t.Fatalf("silent notification = %+v", notes)
	}

	// Pack None disables Zeta's tone and lets the OS native sound play.
	app.syncSavedTermSettings(map[string]any{"term:notificationsound": "none"})
	app.showTerminalNotification(block, term.Notification{
		Title: "zetacode", Body: "Native sound", Type: "error",
	})
	if got := sounds.take(); len(got) != 0 {
		t.Fatalf("None pack played cues %v", got)
	}
	notes = notifications.list()
	if len(notes) != 7 || notes[6].opts.Silent {
		t.Fatalf("None pack notification must allow native sound: %+v", notes[6].opts)
	}

	// Desktop notifications off suppresses both notification and sound.
	app.syncSavedTermSettings(map[string]any{
		"term:desktopnotifications": false,
		"term:notificationsound":    "zeta",
	})
	app.showTerminalNotification(block, term.Notification{
		Title: "zetacode", Body: "Disabled", Type: "error",
	})
	if got := sounds.take(); len(got) != 0 {
		t.Fatalf("disabled notifications played cues %v", got)
	}
	if len(notifications.list()) != 7 {
		t.Fatalf("disabled notifications showed a notification: %+v", notifications.list())
	}

	// Repeated notifications without an ID stay deduplicated.
	app.syncSavedTermSettings(map[string]any{"term:desktopnotifications": true})
	app.showTerminalNotification(block, term.Notification{Title: "zetacode", Body: "Repeat"})
	if got := sounds.take(); len(got) != 1 {
		t.Fatalf("first repeat cue = %v", got)
	}
	app.showTerminalNotification(block, term.Notification{Title: "zetacode", Body: "Repeat"})
	if got := sounds.take(); len(got) != 0 {
		t.Fatalf("deduplicated notification played cues %v", got)
	}
}

func TestTerminalNotificationShowsSoundWithoutSystemNotifications(t *testing.T) {
	app := NewApp(nil)
	t.Cleanup(app.Close)
	sounds := &soundRecorder{}
	app.soundPlayer = sounds
	notifications := installNotificationSeams(t, false)
	app.syncSavedTermSettings(map[string]any{
		"term:desktopnotifications": true,
		"term:notificationsound":    "zeta",
	})
	app.showTerminalNotification(&wavesrv.Block{OID: "block-1"}, term.Notification{
		Title: "zetacode", Body: "Sound only", Type: "completion",
	})
	if got := sounds.take(); len(got) != 1 || got[0] != sound.CueCompletion {
		t.Fatalf("sound-only cues = %v", got)
	}
	if len(notifications.list()) != 0 {
		t.Fatalf("unsupported system notifications were shown: %+v", notifications.list())
	}
}

func TestTerminalBellSoundAndIndicatorPath(t *testing.T) {
	app := NewApp(nil)
	t.Cleanup(app.Close)
	sounds := &soundRecorder{}
	app.soundPlayer = sounds
	block := &wavesrv.Block{OID: "block-bell"}

	// Default: bell indicator on, bell sound off.
	app.handleTerminalBell(block)
	if got := sounds.take(); len(got) != 0 {
		t.Fatalf("default bell played cues %v", got)
	}
	if sig := app.terminalBellIndicator("block-bell"); sig == nil || !sig.Peek() {
		t.Fatal("bell indicator did not light up")
	}

	// Bell sound uses the bell cue from the selected pack.
	app.syncSavedTermSettings(map[string]any{
		"term:bellsound":         true,
		"term:bellindicator":     true,
		"term:notificationsound": "zeta",
	})
	app.handleTerminalBell(block)
	if got := sounds.take(); len(got) != 1 || got[0] != sound.CueBell {
		t.Fatalf("bell cues = %v, want [bell]", got)
	}

	// Sound pack None silences the bell too.
	app.syncSavedTermSettings(map[string]any{"term:notificationsound": "none"})
	app.handleTerminalBell(block)
	if got := sounds.take(); len(got) != 0 {
		t.Fatalf("None pack bell played cues %v", got)
	}

	// Bell indicator can be disabled independently.
	app.syncSavedTermSettings(map[string]any{
		"term:notificationsound": "zeta",
		"term:bellindicator":     false,
	})
	other := &wavesrv.Block{OID: "block-bell-2"}
	app.handleTerminalBell(other)
	if sig := app.terminalBellIndicator("block-bell-2"); sig != nil && sig.Peek() {
		t.Fatal("bell indicator lit up while disabled")
	}
}

func TestUpdateNotificationSettingDefaultsAndDescription(t *testing.T) {
	spec, ok := settingsSpecByKey[settingKeyUpdateNotifications]
	if !ok {
		t.Fatal("update notification setting spec missing")
	}
	if spec.Section != "notifications" || spec.Kind != settingKindBool || spec.Default != "true" {
		t.Fatalf("update notification spec = %+v", spec)
	}
	soundSpec, ok := settingsSpecByKey[settingKeyNotificationSound]
	if !ok {
		t.Fatal("notification sound setting spec missing")
	}
	if soundSpec.Section != "notifications" || soundSpec.Default != notificationSoundPackZeta || len(soundSpec.Options) != 2 {
		t.Fatalf("notification sound spec = %+v", soundSpec)
	}
	if soundSpec.Options[0].Value != notificationSoundPackZeta || soundSpec.Options[1].Value != notificationSoundPackNone {
		t.Fatalf("notification sound options = %+v", soundSpec.Options)
	}
	if got := i18n.T(i18n.LocaleEnglish, i18n.SettingsNotificationSoundNone); got != "None" {
		t.Fatalf("English None label = %q", got)
	}
	if got := i18n.T(i18n.LocaleChinese, i18n.SettingsNotificationSoundNone); got != "无" {
		t.Fatalf("Chinese None label = %q", got)
	}
}
