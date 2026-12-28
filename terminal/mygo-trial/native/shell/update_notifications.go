// SPDX-License-Identifier: Apache-2.0

package shell

import (
	"context"
	"errors"
	"log"
	"strings"
	"time"

	"github.com/egoist/mygo"
	s "github.com/egoist/mygo/style"
	"github.com/egoist/mygo/ui"

	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/i18n"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/theme"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/wavesrv"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/widgets"
)

const (
	terminalUpdateCheckTimeout       = 20 * time.Second
	terminalUpdateNotificationPrefix = "zeta-terminal:update:"
	terminalUpdateNotificationGroup  = "zeta-terminal:update"
)

// terminalUpdateNotice is the in-app banner state for an available Terminal
// release. It carries only what the banner and Version Manager confirmation
// need; nothing is installed or opened from here.
type terminalUpdateNotice struct {
	Version        string
	CurrentVersion string
	ReleaseURL     string
	Source         string
	CheckedAt      string
}

type terminalUpdateChecker func(ctx context.Context, client *wavesrv.Client) (versionUpdateCheck, error)

// terminalUpdateCheckFn is the injectable background check seam. Production
// calls VersionManagerCheck for the Terminal tool; tests replace it to avoid
// network access and control the result. It never installs or opens a URL.
var terminalUpdateCheckFn terminalUpdateChecker = func(ctx context.Context, client *wavesrv.Client) (versionUpdateCheck, error) {
	var check versionUpdateCheck
	if client == nil {
		return check, errors.New("wavesrv client is not ready")
	}
	err := client.Service(ctx, "agent", "VersionManagerCheck", nil, &check, versionToolTerminal)
	return check, err
}

// updateNotificationsEnabled reads term:updatenotifications (default true)
// from the cached app configuration.
func (a *App) updateNotificationsEnabled() bool {
	if a == nil {
		return false
	}
	a.configMu.RLock()
	raw, ok := a.configSettings[settingKeyUpdateNotifications]
	a.configMu.RUnlock()
	if !ok {
		return true
	}
	value, ok := termBoolValue(raw)
	if !ok {
		return true
	}
	return value
}

// onUpdateNotificationsConfigApplied runs after applyFullConfig caches a new
// configuration: it clears the banner when disabled and starts the startup
// check once when enabled.
func (a *App) onUpdateNotificationsConfigApplied() {
	if a == nil {
		return
	}
	if !a.updateNotificationsEnabled() {
		a.dismissTerminalUpdateNotice()
		return
	}
	if !a.windowAttached {
		return
	}
	a.maybeStartTerminalUpdateCheck()
}

// maybeStartTerminalUpdateCheck starts one non-intrusive background check per
// app run. It is a no-op without a wavesrv client or when notifications are
// disabled.
func (a *App) maybeStartTerminalUpdateCheck() {
	if a == nil || a.Client == nil || !a.updateNotificationsEnabled() {
		return
	}
	a.ensureShellState()
	a.updateMu.Lock()
	if a.updateStarted {
		a.updateMu.Unlock()
		return
	}
	a.updateStarted = true
	client := a.Client
	checker := terminalUpdateCheckFn
	a.updateMu.Unlock()
	go a.runTerminalUpdateCheck(client, checker)
}

func (a *App) runTerminalUpdateCheck(client *wavesrv.Client, checker terminalUpdateChecker) {
	if checker == nil {
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), terminalUpdateCheckTimeout)
	defer cancel()
	check, err := checker(ctx, client)
	if err != nil {
		// Background checks stay quiet: an offline or slow registry must not
		// interrupt the user or replace the workspace error banner.
		return
	}
	if !check.UpdateAvailable || strings.TrimSpace(check.LatestVersion) == "" {
		return
	}
	a.post(func() { a.applyTerminalUpdateCheck(check) })
}

// applyTerminalUpdateCheck runs on the main thread. It notifies once per
// available version, persists that version in shell-ui.json, shows the
// in-app banner and pops a non-silent system notification.
func (a *App) applyTerminalUpdateCheck(check versionUpdateCheck) {
	if a == nil || !a.updateNotificationsEnabled() {
		return
	}
	version := strings.TrimSpace(check.LatestVersion)
	if !check.UpdateAvailable || version == "" {
		return
	}
	a.updateMu.Lock()
	a.lastUpdateCheck = check
	alreadyNotified := a.updateNotified == version
	a.updateMu.Unlock()
	if alreadyNotified {
		return
	}
	a.markTerminalUpdateNotified(version)
	notice := terminalUpdateNotice{
		Version:        version,
		CurrentVersion: strings.TrimSpace(check.CurrentVersion),
		ReleaseURL:     strings.TrimSpace(check.ReleaseURL),
		Source:         strings.TrimSpace(check.Source),
		CheckedAt:      strings.TrimSpace(check.CheckedAt),
	}
	if a.updateNotice != nil {
		a.updateNotice.Set(notice)
	}
	a.showTerminalUpdateSystemNotification(notice)
}

func (a *App) markTerminalUpdateNotified(version string) {
	if !a.shellPrefsLoaded {
		a.ensureShellState()
	}
	a.updateMu.Lock()
	a.updateNotified = version
	a.updateMu.Unlock()
	prefs := a.savedShellPrefs
	prefs.UpdateNotifiedVersion = version
	a.savedShellPrefs = prefs
	if path := a.shellPrefsPath(); path != "" {
		if err := writeShellPrefs(path, prefs); err != nil {
			log.Printf("Zeta Terminal: save update notification state: %v", err)
		}
	}
}

func (a *App) showTerminalUpdateSystemNotification(notice terminalUpdateNotice) {
	if !notificationsSupported() {
		return
	}
	version := notice.Version
	opts := mygo.NotificationOptions{
		ID:     TerminalUpdateNotificationID(version),
		Title:  a.t(i18n.UpdateNotificationTitle),
		Body:   a.tf(i18n.UpdateNotificationBody, version),
		Group:  terminalUpdateNotificationGroup,
		Silent: false,
		Level:  mygo.NotificationActive,
	}
	err := showSystemNotification(opts, func() {
		a.handleTerminalUpdateNotificationID(opts.ID)
	})
	if err != nil && !errors.Is(err, mygo.ErrNotificationsDenied) {
		log.Printf("Zeta Terminal update notification: %v", err)
	}
}

// TerminalUpdateNotificationID returns the MyGo notification ID for an
// available Terminal version.
func TerminalUpdateNotificationID(version string) string {
	return terminalUpdateNotificationPrefix + strings.TrimSpace(version)
}

// IsTerminalUpdateNotificationID reports whether id belongs to a Zeta
// Terminal update notification.
func IsTerminalUpdateNotificationID(id string) bool {
	return strings.HasPrefix(id, terminalUpdateNotificationPrefix)
}

// HandleTerminalUpdateNotification opens the existing Version Manager update
// confirmation path for a clicked update notification. It never opens a
// browser directly.
func (a *App) HandleTerminalUpdateNotification(id string) {
	if a == nil || !IsTerminalUpdateNotificationID(id) {
		return
	}
	version := strings.TrimPrefix(id, terminalUpdateNotificationPrefix)
	a.post(func() { a.openTerminalUpdateConfirmation(version) })
}

func (a *App) handleTerminalUpdateNotificationID(id string) {
	a.HandleTerminalUpdateNotification(id)
}

func (a *App) terminalUpdateNoticeFor(version string) terminalUpdateNotice {
	notice := terminalUpdateNotice{}
	if a.updateNotice != nil {
		notice = a.updateNotice.Peek()
	}
	a.updateMu.Lock()
	check := a.lastUpdateCheck
	a.updateMu.Unlock()
	if version == "" {
		version = notice.Version
	}
	if version == "" {
		version = strings.TrimSpace(check.LatestVersion)
	}
	if version == "" {
		return terminalUpdateNotice{}
	}
	if notice.Version == version {
		return notice
	}
	if strings.TrimSpace(check.LatestVersion) == version {
		return terminalUpdateNotice{
			Version:        version,
			CurrentVersion: strings.TrimSpace(check.CurrentVersion),
			ReleaseURL:     strings.TrimSpace(check.ReleaseURL),
			Source:         strings.TrimSpace(check.Source),
			CheckedAt:      strings.TrimSpace(check.CheckedAt),
		}
	}
	return terminalUpdateNotice{Version: version}
}

// openTerminalUpdateConfirmation opens Settings on the Version Manager page,
// seeds the Terminal update check, and shows the existing confirmation prompt.
// The browser still opens only after the user confirms it.
func (a *App) openTerminalUpdateConfirmation(version string) {
	if a == nil {
		return
	}
	a.openSettingsDialog()
	st := a.ensureSettingsState(settingsDialogStateKey)
	if st == nil {
		return
	}
	st.section.Set("manage-versions")
	st.query.Set("")
	if st.versions == nil {
		st.versions = newVersionManagerState()
	}
	vm := st.versions
	if vm.checks == nil {
		vm.checks = make(map[string]versionUpdateCheck)
	}
	notice := a.terminalUpdateNoticeFor(strings.TrimSpace(version))
	if notice.Version != "" && notice.ReleaseURL != "" {
		if existing, ok := vm.checks[versionToolTerminal]; !ok || existing.LatestVersion != notice.Version {
			vm.checks[versionToolTerminal] = versionUpdateCheck{
				Tool:            versionToolTerminal,
				CurrentVersion:  notice.CurrentVersion,
				LatestVersion:   notice.Version,
				UpdateAvailable: true,
				Source:          notice.Source,
				ReleaseURL:      notice.ReleaseURL,
				CheckedAt:       notice.CheckedAt,
			}
		}
	}
	delete(vm.actionErr, versionToolTerminal)
	if vm.busy[versionToolTerminal] == "" {
		vm.pendingConfirm = &versionActionConfirm{
			Tool: versionToolTerminal,
			Kind: versionActionTerminalUpdate,
		}
	}
	a.ensureVersionManager(st)
	a.bumpSettingsRev()
}

func (a *App) dismissTerminalUpdateNotice() {
	if a != nil && a.updateNotice != nil {
		a.updateNotice.Set(terminalUpdateNotice{})
	}
}

func (a *App) clearTerminalUpdateNotice() {
	a.dismissTerminalUpdateNotice()
}

var updateBannerStyle = s.Of(
	s.Width(s.Fill), s.Padding(theme.SpaceSM, theme.SpaceMD),
	s.Background(theme.ToneSoftBg(theme.ToneInfo)),
	s.TextColor(theme.ToneText(theme.ToneInfo)),
	s.BorderWidth(0, 0, theme.Hairline, 0), s.BorderColor(theme.ToneBorder(theme.ToneInfo)),
	s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(theme.SpaceSM),
)

// renderTerminalUpdateNotice paints the native in-app update banner. Its
// action opens the Version Manager confirmation path; Dismiss hides it for
// this run without changing the persisted per-version notification state.
func (a *App) renderTerminalUpdateNotice() {
	if a == nil || a.updateNotice == nil {
		return
	}
	ui.Dynamic(func() {
		_ = a.locale.Get()
		notice := a.updateNotice.Get()
		if notice.Version == "" || !a.updateNotificationsEnabled() {
			return
		}
		text := a.tf(i18n.UpdateBannerFormat, notice.Version)
		ui.Row().Style(updateBannerStyle).Role(ui.RoleStatus).Label(text).Children(func() {
			ui.Icon(widgets.Icons.Sparkle).Style(
				s.Width(theme.IconSM), s.Height(theme.IconSM),
				s.TextColor(theme.ToneText(theme.ToneInfo)),
			)
			ui.Text(text).Style(
				s.FontSize(theme.FontSM), s.FontWeight(s.Medium),
				s.Grow(1), s.SingleLine(true),
			)
			widgets.PrimaryButton(a.t(i18n.UpdateBannerAction), func() {
				a.openTerminalUpdateConfirmation(notice.Version)
			})
			ui.Button(a.t(i18n.CommonDismiss)).OnClick(a.dismissTerminalUpdateNotice)
		})
	})
}
