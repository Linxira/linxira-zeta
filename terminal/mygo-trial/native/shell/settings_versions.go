// SPDX-License-Identifier: Apache-2.0

package shell

import (
	"context"
	"encoding/json"
	"net/url"
	"os"
	"path/filepath"
	"runtime"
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

// managedToolsRootForTest points the native host's managed tool lookup at a
// temporary directory in tests. Production reads WAVETERM_CONFIG_HOME, which
// the host sets to <profile>/config before starting wavesrv.
var managedToolsRootForTest string

func managedToolsRoot() string {
	if root := strings.TrimSpace(managedToolsRootForTest); root != "" {
		return root
	}
	if dir := strings.TrimSpace(os.Getenv("WAVETERM_CONFIG_HOME")); dir != "" {
		return filepath.Join(dir, "tools")
	}
	return ""
}

func validManagedToolVersion(version string) bool {
	if version == "" || len(version) > 64 || version[0] < '0' || version[0] > '9' ||
		strings.Contains(version, "..") || strings.HasSuffix(version, ".") {
		return false
	}
	for i := range len(version) {
		c := version[i]
		if (c >= '0' && c <= '9') || (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') ||
			c == '.' || c == '_' || c == '+' || c == '-' {
			continue
		}
		return false
	}
	return true
}

// managedActiveToolPath reads the managed active.json marker written by the
// backend version manager and returns the validated executable path inside
// the managed version directory, or "" when no valid active install exists.
func managedActiveToolPath(tool string) string {
	root := managedToolsRoot()
	if root == "" || strings.TrimSpace(tool) == "" || strings.ContainsAny(tool, `/\`) || strings.Contains(tool, "..") {
		return ""
	}
	toolDir := filepath.Join(root, tool)
	data, err := os.ReadFile(filepath.Join(toolDir, "active.json"))
	if err != nil {
		return ""
	}
	var marker struct {
		Tool    string `json:"tool"`
		Version string `json:"version"`
		Binary  string `json:"binary"`
	}
	if err := json.Unmarshal(data, &marker); err != nil {
		return ""
	}
	if marker.Tool != "" && marker.Tool != tool {
		return ""
	}
	version := strings.TrimSpace(marker.Version)
	if !validManagedToolVersion(version) {
		return ""
	}
	versionDir := filepath.Join(toolDir, version)
	rel := filepath.Clean(filepath.FromSlash(strings.TrimSpace(marker.Binary)))
	if strings.TrimSpace(marker.Binary) == "" || rel == "." || rel == ".." || filepath.IsAbs(rel) ||
		strings.HasPrefix(rel, ".."+string(os.PathSeparator)) {
		return ""
	}
	full := filepath.Join(versionDir, rel)
	baseEval, err := filepath.EvalSymlinks(versionDir)
	if err != nil {
		return ""
	}
	fullEval, err := filepath.EvalSymlinks(full)
	if err != nil {
		return ""
	}
	relEval, err := filepath.Rel(baseEval, fullEval)
	if err != nil || relEval == ".." || filepath.IsAbs(relEval) ||
		strings.HasPrefix(relEval, ".."+string(os.PathSeparator)) {
		return ""
	}
	info, err := os.Stat(fullEval)
	if err != nil || !info.Mode().IsRegular() {
		return ""
	}
	if tool == "zetaide" {
		return resolveManagedZetaideExecutable(full)
	}
	return full
}

// resolveManagedZetaideExecutable prefers the platform binary installed beside
// an npm-managed zetaide shim: the host launches zetaide directly (no shell),
// which cannot run a Windows .cmd shim.
func resolveManagedZetaideExecutable(binary string) string {
	ext := strings.ToLower(filepath.Ext(binary))
	if ext != ".cmd" && ext != ".bat" {
		return binary
	}
	versionDir := filepath.Dir(binary)
	var candidates []string
	switch runtime.GOOS {
	case "windows":
		candidates = []string{filepath.Join(versionDir, "node_modules", "@linxiraos", "ide-windows-x64", "bin", "termide.exe")}
	case "linux":
		candidates = []string{filepath.Join(versionDir, "node_modules", "@linxiraos", "ide-linux-x64", "bin", "termide-linux-x64")}
	}
	for _, candidate := range candidates {
		if info, err := os.Stat(candidate); err == nil && info.Mode().IsRegular() {
			return candidate
		}
	}
	return binary
}

const (
	versionToolZetcode  = "zetacode"
	versionToolZetaide  = "zetaide"
	versionToolTerminal = "terminal"

	versionActionInstall        = "install"
	versionActionActivate       = "activate"
	versionActionTerminalUpdate = "terminal-update"
)

var versionToolOrder = []string{versionToolZetcode, versionToolZetaide, versionToolTerminal}

// openVersionReleaseURL is replaceable in tests so opening the Terminal
// release page never launches an external browser during go test.
var openVersionReleaseURL = func(raw string) error {
	return mygo.Shell.OpenExternal(raw)
}

type versionInstalledRow struct {
	Tool        string `json:"tool"`
	Version     string `json:"version"`
	BinaryPath  string `json:"binarypath"`
	Source      string `json:"source,omitempty"`
	InstalledAt string `json:"installedat,omitempty"`
	SHA256      string `json:"sha256,omitempty"`
	Active      bool   `json:"active"`
}

type versionToolStatus struct {
	Tool           string                `json:"tool"`
	Name           string                `json:"name"`
	Supported      bool                  `json:"supported"`
	Installed      []versionInstalledRow `json:"installed"`
	ActiveVersion  string                `json:"activeversion,omitempty"`
	ActivePath     string                `json:"activepath,omitempty"`
	CurrentPath    string                `json:"currentpath,omitempty"`
	CurrentVersion string                `json:"currentversion,omitempty"`
	CurrentSource  string                `json:"currentsource"`
	ManagedRoot    string                `json:"managedroot,omitempty"`
	ManagedByZeta  bool                  `json:"managedbyzeta,omitempty"`
}

type versionManagerStatus struct {
	Tools           []versionToolStatus `json:"tools"`
	TerminalVersion string              `json:"terminalversion"`
}

type versionUpdateCheck struct {
	Tool            string `json:"tool"`
	CurrentVersion  string `json:"currentversion,omitempty"`
	LatestVersion   string `json:"latestversion,omitempty"`
	UpdateAvailable bool   `json:"updateavailable"`
	Source          string `json:"source"`
	ReleaseURL      string `json:"releaseurl,omitempty"`
	CheckedAt       string `json:"checkedat"`
}

type versionInstallResult struct {
	Tool         string `json:"tool"`
	Version      string `json:"version"`
	BinaryPath   string `json:"binarypath"`
	Source       string `json:"source"`
	InstalledAt  string `json:"installedat"`
	Active       bool   `json:"active"`
	Deduplicated bool   `json:"deduplicated,omitempty"`
}

type versionTerminalUpdate struct {
	CurrentVersion  string `json:"currentversion"`
	LatestVersion   string `json:"latestversion,omitempty"`
	UpdateAvailable bool   `json:"updateavailable"`
	ReleaseURL      string `json:"releaseurl,omitempty"`
	Action          string `json:"action"`
}

type versionActionConfirm struct {
	Tool    string
	Kind    string
	Version string
}

type versionManagerState struct {
	loading bool
	loaded  bool
	err     string
	status  versionManagerStatus

	checks    map[string]versionUpdateCheck
	checkBusy map[string]bool
	checkErr  map[string]string

	busy           map[string]string
	actionErr      map[string]string
	actionNotice   map[string]string
	inputs         map[string]*ui.Signal[string]
	pendingConfirm *versionActionConfirm
}

func newVersionManagerState() *versionManagerState {
	vm := &versionManagerState{
		checks:       make(map[string]versionUpdateCheck),
		checkBusy:    make(map[string]bool),
		checkErr:     make(map[string]string),
		busy:         make(map[string]string),
		actionErr:    make(map[string]string),
		actionNotice: make(map[string]string),
		inputs:       make(map[string]*ui.Signal[string]),
	}
	for _, tool := range versionToolOrder {
		vm.inputs[tool] = ui.NewSignal("")
	}
	return vm
}

func (vm *versionManagerState) toolStatus(tool string) (versionToolStatus, bool) {
	if vm == nil {
		return versionToolStatus{}, false
	}
	for _, status := range vm.status.Tools {
		if status.Tool == tool {
			return status, true
		}
	}
	return versionToolStatus{}, false
}

func (a *App) versionToolLabel(tool string) string {
	switch tool {
	case versionToolZetcode:
		return a.t(i18n.SettingsVersionsToolZetcode)
	case versionToolZetaide:
		return a.t(i18n.SettingsVersionsToolZetaide)
	case versionToolTerminal:
		return a.t(i18n.SettingsVersionsToolTerminal)
	default:
		return tool
	}
}

func (a *App) versionSourceLabel(source string) string {
	switch source {
	case "managed":
		return a.t(i18n.SettingsVersionsSourceManaged)
	case "env":
		return a.t(i18n.SettingsVersionsSourceEnv)
	case "bundled":
		return a.t(i18n.SettingsVersionsSourceBundled)
	case "path":
		return a.t(i18n.SettingsVersionsSourcePath)
	case "app":
		return a.t(i18n.SettingsVersionsSourceApp)
	default:
		return a.t(i18n.SettingsVersionsSourceMissing)
	}
}

func (a *App) versionBusyLabel(action string) string {
	switch action {
	case versionActionInstall:
		return a.t(i18n.SettingsVersionsInstalling)
	case versionActionActivate:
		return a.t(i18n.SettingsVersionsActivating)
	case versionActionTerminalUpdate:
		return a.t(i18n.SettingsVersionsUpdating)
	default:
		return ""
	}
}

func (a *App) ensureVersionManager(st *settingsState) {
	if st == nil {
		return
	}
	if st.versions == nil {
		st.versions = newVersionManagerState()
	}
	vm := st.versions
	if vm.loading || vm.loaded {
		return
	}
	vm.loading = true
	client := a.Client
	go a.loadVersionManagerAsync(st, client)
}

func (a *App) reloadVersionManager(st *settingsState) {
	if st == nil {
		return
	}
	if st.versions == nil {
		st.versions = newVersionManagerState()
	}
	vm := st.versions
	if vm.loading {
		return
	}
	vm.loading = true
	vm.err = ""
	for tool := range vm.actionErr {
		delete(vm.actionErr, tool)
	}
	for tool := range vm.actionNotice {
		delete(vm.actionNotice, tool)
	}
	client := a.Client
	a.bumpSettingsRev()
	go a.loadVersionManagerAsync(st, client)
}

func (a *App) loadVersionManagerAsync(st *settingsState, client *wavesrv.Client) {
	vm := st.versions
	if client == nil {
		a.post(func() {
			vm.loading = false
			vm.loaded = true
			vm.err = a.t(i18n.SettingsRPCNotReady)
			a.bumpSettingsRev()
		})
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()
	var status versionManagerStatus
	err := client.Service(ctx, "agent", "VersionManagerStatus", nil, &status)
	a.post(func() {
		vm.loading = false
		vm.loaded = true
		if err != nil {
			vm.err = a.tf(i18n.SettingsVersionsUnavailable, err.Error())
		} else {
			vm.err = ""
			vm.status = status
		}
		a.bumpSettingsRev()
	})
}

func (a *App) checkVersionUpdates(st *settingsState, tool string) {
	if st == nil || st.versions == nil {
		return
	}
	vm := st.versions
	if vm.checkBusy[tool] || vm.busy[tool] != "" {
		return
	}
	client := a.Client
	if client == nil {
		vm.checkErr[tool] = a.t(i18n.SettingsRPCNotReady)
		delete(vm.checks, tool)
		a.bumpSettingsRev()
		return
	}
	vm.checkBusy[tool] = true
	delete(vm.checkErr, tool)
	delete(vm.actionErr, tool)
	delete(vm.actionNotice, tool)
	a.bumpSettingsRev()
	go func() {
		ctx, cancel := context.WithTimeout(context.Background(), 25*time.Second)
		defer cancel()
		var check versionUpdateCheck
		err := client.Service(ctx, "agent", "VersionManagerCheck", nil, &check, tool)
		a.post(func() {
			delete(vm.checkBusy, tool)
			if err != nil {
				vm.checkErr[tool] = a.tf(i18n.SettingsVersionsCheckFailed, err.Error())
			} else {
				vm.checks[tool] = check
				delete(vm.checkErr, tool)
			}
			a.bumpSettingsRev()
		})
	}()
}

func (a *App) requestVersionInstall(st *settingsState, tool, version string) {
	if st == nil || st.versions == nil {
		return
	}
	vm := st.versions
	if vm.busy[tool] != "" || vm.checkBusy[tool] {
		return
	}
	version = strings.TrimSpace(version)
	if version == "" {
		vm.actionErr[tool] = a.t(i18n.SettingsVersionsVersionRequired)
		delete(vm.actionNotice, tool)
		a.bumpSettingsRev()
		return
	}
	delete(vm.actionErr, tool)
	vm.pendingConfirm = &versionActionConfirm{Tool: tool, Kind: versionActionInstall, Version: version}
	a.bumpSettingsRev()
}

func (a *App) requestTerminalUpdate(st *settingsState) {
	if st == nil || st.versions == nil {
		return
	}
	vm := st.versions
	if vm.busy[versionToolTerminal] != "" || vm.checkBusy[versionToolTerminal] {
		return
	}
	delete(vm.actionErr, versionToolTerminal)
	vm.pendingConfirm = &versionActionConfirm{Tool: versionToolTerminal, Kind: versionActionTerminalUpdate}
	a.bumpSettingsRev()
}

func (a *App) cancelVersionConfirm(st *settingsState) {
	if st == nil || st.versions == nil {
		return
	}
	st.versions.pendingConfirm = nil
	a.bumpSettingsRev()
}

func (a *App) confirmVersionAction(st *settingsState) {
	if st == nil || st.versions == nil {
		return
	}
	vm := st.versions
	if vm.pendingConfirm == nil {
		return
	}
	confirm := vm.pendingConfirm
	vm.pendingConfirm = nil
	switch confirm.Kind {
	case versionActionInstall:
		a.runVersionInstall(st, confirm.Tool, confirm.Version)
	case versionActionTerminalUpdate:
		a.runTerminalUpdate(st)
	default:
		a.bumpSettingsRev()
	}
}

func (a *App) runVersionInstall(st *settingsState, tool, version string) {
	vm := st.versions
	if vm.busy[tool] != "" {
		return
	}
	client := a.Client
	if client == nil {
		vm.actionErr[tool] = a.t(i18n.SettingsRPCNotReady)
		a.bumpSettingsRev()
		return
	}
	vm.busy[tool] = versionActionInstall
	delete(vm.actionErr, tool)
	delete(vm.actionNotice, tool)
	a.bumpSettingsRev()
	go func() {
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Minute)
		defer cancel()
		var result versionInstallResult
		err := client.Service(ctx, "agent", "VersionManagerInstall", nil, &result, tool, version, true)
		a.post(func() {
			delete(vm.busy, tool)
			if err != nil {
				vm.actionErr[tool] = a.tf(i18n.SettingsVersionsInstallFailed, err.Error())
				a.bumpSettingsRev()
				return
			}
			a.applyVersionInstallResult(vm, tool, result)
			delete(vm.checks, tool)
			delete(vm.checkErr, tool)
			vm.actionNotice[tool] = a.tf(i18n.SettingsVersionsInstalled, a.versionToolLabel(tool), result.Version)
			a.bumpSettingsRev()
		})
	}()
}

func (a *App) applyVersionInstallResult(vm *versionManagerState, tool string, result versionInstallResult) {
	idx := -1
	for i := range vm.status.Tools {
		if vm.status.Tools[i].Tool == tool {
			idx = i
			break
		}
	}
	if idx < 0 {
		vm.status.Tools = append(vm.status.Tools, versionToolStatus{Tool: tool, Name: result.Tool, Supported: true})
		idx = len(vm.status.Tools) - 1
	}
	status := &vm.status.Tools[idx]
	rows := make([]versionInstalledRow, 0, len(status.Installed)+1)
	for _, row := range status.Installed {
		if row.Version == result.Version {
			continue
		}
		row.Active = false
		rows = append(rows, row)
	}
	rows = append([]versionInstalledRow{{
		Tool:        tool,
		Version:     result.Version,
		BinaryPath:  result.BinaryPath,
		Source:      result.Source,
		InstalledAt: result.InstalledAt,
		Active:      result.Active,
	}}, rows...)
	if !result.Active {
		for i := range rows {
			if rows[i].Version == result.Version {
				rows[i].Active = false
			}
		}
	}
	status.Installed = rows
	if result.Active {
		status.ActiveVersion = result.Version
		status.ActivePath = result.BinaryPath
		if status.CurrentSource == "" || status.CurrentSource == "missing" || status.CurrentSource == "managed" {
			status.CurrentSource = "managed"
			status.CurrentVersion = result.Version
			status.CurrentPath = result.BinaryPath
		}
	}
}

func (a *App) activateVersionTool(st *settingsState, tool, version string) {
	if st == nil || st.versions == nil {
		return
	}
	vm := st.versions
	if vm.busy[tool] != "" || vm.checkBusy[tool] {
		return
	}
	client := a.Client
	if client == nil {
		vm.actionErr[tool] = a.t(i18n.SettingsRPCNotReady)
		a.bumpSettingsRev()
		return
	}
	vm.busy[tool] = versionActionActivate
	delete(vm.actionErr, tool)
	delete(vm.actionNotice, tool)
	a.bumpSettingsRev()
	go func() {
		ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
		defer cancel()
		var status versionToolStatus
		err := client.Service(ctx, "agent", "VersionManagerActivate", nil, &status, tool, version)
		a.post(func() {
			delete(vm.busy, tool)
			if err != nil {
				vm.actionErr[tool] = a.tf(i18n.SettingsVersionsActivateFailed, err.Error())
				a.bumpSettingsRev()
				return
			}
			a.replaceVersionToolStatus(vm, status)
			delete(vm.checks, tool)
			delete(vm.checkErr, tool)
			vm.actionNotice[tool] = a.tf(i18n.SettingsVersionsActivated, a.versionToolLabel(tool), version)
			a.bumpSettingsRev()
		})
	}()
}

func (a *App) replaceVersionToolStatus(vm *versionManagerState, status versionToolStatus) {
	for i := range vm.status.Tools {
		if vm.status.Tools[i].Tool == status.Tool {
			vm.status.Tools[i] = status
			return
		}
	}
	vm.status.Tools = append(vm.status.Tools, status)
}

func (a *App) runTerminalUpdate(st *settingsState) {
	vm := st.versions
	if vm.busy[versionToolTerminal] != "" {
		return
	}
	client := a.Client
	if client == nil {
		vm.actionErr[versionToolTerminal] = a.t(i18n.SettingsRPCNotReady)
		a.bumpSettingsRev()
		return
	}
	vm.busy[versionToolTerminal] = versionActionTerminalUpdate
	delete(vm.actionErr, versionToolTerminal)
	delete(vm.actionNotice, versionToolTerminal)
	a.bumpSettingsRev()
	go func() {
		ctx, cancel := context.WithTimeout(context.Background(), 25*time.Second)
		defer cancel()
		var result versionTerminalUpdate
		err := client.Service(ctx, "agent", "VersionManagerTerminalUpdate", nil, &result, true)
		a.post(func() {
			delete(vm.busy, versionToolTerminal)
			if err != nil {
				vm.actionErr[versionToolTerminal] = a.tf(i18n.SettingsVersionsUpdateFailed, err.Error())
				a.bumpSettingsRev()
				return
			}
			if result.Action != "open-release" || !safeReleaseURL(result.ReleaseURL) {
				vm.actionErr[versionToolTerminal] = a.t(i18n.SettingsVersionsTerminalNoRelease)
				a.bumpSettingsRev()
				return
			}
			if openErr := openVersionReleaseURL(result.ReleaseURL); openErr != nil {
				vm.actionErr[versionToolTerminal] = a.tf(i18n.SettingsVersionsUpdateFailed, openErr.Error())
				a.bumpSettingsRev()
				return
			}
			delete(vm.checkErr, versionToolTerminal)
			vm.actionNotice[versionToolTerminal] = a.t(i18n.SettingsVersionsReleaseOpened)
			a.bumpSettingsRev()
		})
	}()
}

func safeReleaseURL(raw string) bool {
	parsed, err := url.Parse(strings.TrimSpace(raw))
	if err != nil {
		return false
	}
	return parsed.Host != "" && (parsed.Scheme == "https" || parsed.Scheme == "http")
}

func (a *App) renderVersionManager(st *settingsState) {
	if st == nil {
		return
	}
	a.ensureVersionManager(st)
	vm := st.versions
	ui.Column().Style(
		s.Width(s.Fill), s.Gap(theme.SpaceMD), s.Align(s.Stretch),
	).Children(func() {
		ui.Row().Style(
			s.Width(s.Fill), s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(theme.SpaceSM),
		).Children(func() {
			ui.Box().Style(s.Grow(1))
			if vm.loading && vm.loaded {
				ui.Text(a.t(i18n.SettingsVersionsChecking)).Style(
					s.FontSize(theme.FontXS), muted, s.SingleLine(true),
				)
			}
			ui.Button(a.t(i18n.SettingsVersionsRefresh)).OnClick(func() {
				a.reloadVersionManager(st)
			}).Disabled(func() bool { return vm.loading })
		})
		if vm.err != "" {
			ui.Text(vm.err).Selectable().Style(
				s.FontSize(theme.FontXS), s.TextColor(s.Palette.Danger), s.Wrap(true),
			)
			ui.Button(a.t(i18n.CommonRetry)).OnClick(func() { a.reloadVersionManager(st) })
			return
		}
		if !vm.loaded {
			ui.Text(a.t(i18n.SettingsVersionsLoading)).Style(s.FontSize(theme.FontSM), muted)
			return
		}
		for _, tool := range versionToolOrder {
			status, ok := vm.toolStatus(tool)
			if !ok {
				status = versionToolStatus{Tool: tool, Supported: true}
			}
			a.renderVersionToolCard(st, status)
		}
	})
}

func (a *App) renderVersionToolCard(st *settingsState, status versionToolStatus) {
	vm := st.versions
	tool := status.Tool
	name := a.versionToolLabel(tool)
	busy := vm.busy[tool]
	check, checked := vm.checks[tool]
	ui.Column().Style(
		s.Width(s.Fill), s.Padding(theme.SpaceMD, theme.SpaceLG),
		s.Radius(theme.RadiusLG), s.Background(theme.CardBg),
		s.BorderWidth(theme.Hairline), s.BorderColor(theme.BorderSubtle),
		s.Gap(theme.SpaceSM), s.Align(s.Stretch),
	).Children(func() {
		ui.Row().Style(
			s.Width(s.Fill), s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(theme.SpaceSM),
		).Children(func() {
			ui.Text(name).Style(
				s.FontSize(theme.FontMD), s.FontWeight(s.Semibold), s.Grow(1), s.SingleLine(true),
			)
			if busy != "" {
				ui.Text(a.versionBusyLabel(busy)).Style(
					s.FontSize(theme.FontXS), s.TextColor(s.Palette.Warning), s.SingleLine(true),
				)
			}
		})
		switch {
		case status.CurrentVersion != "":
			ui.Text(a.tf(i18n.SettingsVersionsCurrentFormat, status.CurrentVersion, a.versionSourceLabel(status.CurrentSource))).Style(
				s.FontSize(theme.FontSM), s.Wrap(true),
			)
		case status.CurrentPath != "":
			ui.Text(a.tf(i18n.SettingsVersionsCurrentFormat, a.t(i18n.SettingsVersionsVersionUnknown), a.versionSourceLabel(status.CurrentSource))).Style(
				s.FontSize(theme.FontSM), s.Wrap(true),
			)
		default:
			ui.Text(a.t(i18n.SettingsVersionsCurrentNone)).Style(
				s.FontSize(theme.FontSM), muted, s.Wrap(true),
			)
		}
		if status.CurrentPath != "" {
			ui.Text(status.CurrentPath).Selectable().Style(
				s.FontSize(theme.FontXS), muted, s.SingleLine(true),
			)
		}
		if tool != versionToolTerminal {
			if status.ActiveVersion != "" {
				ui.Text(a.tf(i18n.SettingsVersionsActiveFormat, status.ActiveVersion)).Style(
					s.FontSize(theme.FontXS), muted, s.SingleLine(true),
				)
			} else {
				ui.Text(a.t(i18n.SettingsVersionsNoActive)).Style(
					s.FontSize(theme.FontXS), muted, s.SingleLine(true),
				)
			}
		}
		switch {
		case vm.checkBusy[tool]:
			ui.Text(a.t(i18n.SettingsVersionsChecking)).Style(s.FontSize(theme.FontXS), muted)
		case vm.checkErr[tool] != "":
			ui.Text(vm.checkErr[tool]).Selectable().Style(
				s.FontSize(theme.FontXS), s.TextColor(s.Palette.Danger), s.Wrap(true),
			)
		case checked && check.LatestVersion != "" && check.UpdateAvailable:
			ui.Text(a.tf(i18n.SettingsVersionsUpdateAvailable, check.LatestVersion)).Style(
				s.FontSize(theme.FontXS), s.TextColor(s.Palette.Warning), s.Wrap(true),
			)
		case checked && check.LatestVersion != "" && check.CurrentVersion == "":
			ui.Text(a.tf(i18n.SettingsVersionsLatestFormat, check.LatestVersion)).Style(
				s.FontSize(theme.FontXS), muted, s.Wrap(true),
			)
		case checked && check.LatestVersion != "":
			ui.Text(a.tf(i18n.SettingsVersionsUpToDate, check.LatestVersion)).Style(
				s.FontSize(theme.FontXS), s.TextColor(s.Palette.Success), s.Wrap(true),
			)
		default:
			ui.Text(a.t(i18n.SettingsVersionsNotChecked)).Style(s.FontSize(theme.FontXS), muted)
		}
		ui.Row().Style(
			s.Width(s.Fill), s.Direction(s.Horizontal), s.Align(s.Center),
			s.Gap(theme.SpaceSM), s.Wrap(true),
		).Children(func() {
			ui.Button(a.t(i18n.SettingsVersionsCheckUpdates)).
				Label(a.tf(i18n.SettingsVersionsCheckUpdatesLabel, name)).
				Disabled(func() bool { return vm.checkBusy[tool] || vm.busy[tool] != "" }).
				OnClick(func() { a.checkVersionUpdates(st, tool) })
			if tool == versionToolTerminal && checked && check.ReleaseURL != "" {
				ui.Button(a.t(i18n.SettingsVersionsOpenRelease)).
					Label(a.t(i18n.SettingsVersionsOpenReleaseLabel)).
					Disabled(func() bool { return vm.busy[tool] != "" }).
					OnClick(func() { a.requestTerminalUpdate(st) })
			}
		})
		if confirm := vm.pendingConfirm; confirm != nil && confirm.Tool == tool {
			a.renderVersionConfirm(st, confirm)
		}
		if tool != versionToolTerminal {
			a.renderVersionInstallControls(st, status)
			a.renderVersionInstalledList(st, status)
		} else {
			ui.Text(a.t(i18n.SettingsVersionsTerminalNote)).Style(
				s.FontSize(theme.FontXS), muted, s.Wrap(true),
			)
		}
		if vm.actionErr[tool] != "" {
			ui.Text(vm.actionErr[tool]).Selectable().Style(
				s.FontSize(theme.FontXS), s.TextColor(s.Palette.Danger), s.Wrap(true),
			)
		} else if vm.actionNotice[tool] != "" {
			ui.Text(vm.actionNotice[tool]).Style(
				s.FontSize(theme.FontXS), s.TextColor(s.Palette.Success), s.Wrap(true),
			)
		}
	})
}

func (a *App) renderVersionConfirm(st *settingsState, confirm *versionActionConfirm) {
	vm := st.versions
	name := a.versionToolLabel(confirm.Tool)
	ui.Column().Style(
		s.Width(s.Fill), s.Padding(theme.SpaceSM, theme.SpaceMD),
		s.Radius(theme.RadiusMD), s.Background(theme.InsetBg),
		s.BorderWidth(theme.Hairline), s.BorderColor(s.Palette.Border),
		s.Gap(theme.SpaceSM), s.Align(s.Stretch),
	).Children(func() {
		message := ""
		confirmLabel := ""
		switch confirm.Kind {
		case versionActionInstall:
			displayVersion := confirm.Version
			if strings.EqualFold(displayVersion, "latest") {
				if check, ok := vm.checks[confirm.Tool]; ok && check.LatestVersion != "" {
					displayVersion = check.LatestVersion
				} else {
					displayVersion = a.t(i18n.SettingsVersionsInstallLatest)
				}
			}
			message = a.tf(i18n.SettingsVersionsConfirmInstall, name, displayVersion)
			confirmLabel = a.t(i18n.SettingsVersionsConfirmInstallButton)
		case versionActionTerminalUpdate:
			message = a.t(i18n.SettingsVersionsConfirmTerminal)
			confirmLabel = a.t(i18n.SettingsVersionsConfirmTerminalBtn)
		}
		ui.Text(message).Style(s.FontSize(theme.FontSM), s.Wrap(true))
		ui.Row().Style(
			s.Width(s.Fill), s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(theme.SpaceSM),
		).Children(func() {
			widgets.PrimaryButton(confirmLabel, func() { a.confirmVersionAction(st) })
			ui.Button(a.t(i18n.SettingsVersionsCancelConfirm)).OnClick(func() { a.cancelVersionConfirm(st) })
		})
	})
}

func (a *App) renderVersionInstallControls(st *settingsState, status versionToolStatus) {
	vm := st.versions
	tool := status.Tool
	name := a.versionToolLabel(tool)
	input := vm.inputs[tool]
	ui.Row().Style(
		s.Width(s.Fill), s.Direction(s.Horizontal), s.Align(s.Center),
		s.Gap(theme.SpaceSM), s.Wrap(true),
	).Children(func() {
		if input != nil {
			ui.TextInput(input).
				Placeholder(a.t(i18n.SettingsVersionsVersionPlaceholder)).
				Label(a.tf(i18n.SettingsVersionsVersionLabel, name)).
				Style(s.Width(s.Px(180)), s.FontSize(theme.FontSM))
		}
		ui.Button(a.t(i18n.SettingsVersionsInstall)).
			Label(a.tf(i18n.SettingsVersionsInstallLabel, name)).
			Disabled(func() bool { return vm.busy[tool] != "" || vm.checkBusy[tool] }).
			OnClick(func() {
				version := ""
				if input != nil {
					version = input.Peek()
				}
				a.requestVersionInstall(st, tool, version)
			})
		ui.Button(a.t(i18n.SettingsVersionsInstallLatest)).
			Label(a.tf(i18n.SettingsVersionsInstallLatestLabel, name)).
			Disabled(func() bool { return vm.busy[tool] != "" || vm.checkBusy[tool] }).
			OnClick(func() { a.requestVersionInstall(st, tool, "latest") })
	})
}

func (a *App) renderVersionInstalledList(st *settingsState, status versionToolStatus) {
	vm := st.versions
	tool := status.Tool
	if len(status.Installed) == 0 {
		ui.Text(a.t(i18n.SettingsVersionsNoInstalled)).Style(s.FontSize(theme.FontXS), muted)
		return
	}
	ui.Column().Style(s.Width(s.Fill), s.Gap(theme.SpaceXS), s.Align(s.Stretch)).Children(func() {
		for _, row := range status.Installed {
			row := row
			ui.Row().Style(
				s.Width(s.Fill), s.Padding(theme.SpaceXS, theme.SpaceMD),
				s.Radius(theme.RadiusMD), s.Background(theme.InsetBg),
				s.BorderWidth(theme.Hairline), s.BorderColor(theme.BorderSubtle),
				s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(theme.SpaceSM),
			).Children(func() {
				ui.Text(row.Version).Style(
					s.FontSize(theme.FontSM), s.Font("monospace"), s.SingleLine(true),
				)
				if row.Active {
					ui.Text(a.t(i18n.SettingsVersionsActiveBadge)).Style(
						s.FontSize(theme.FontXS), s.TextColor(s.Palette.Success), s.SingleLine(true),
					)
				}
				if row.Source != "" {
					ui.Text(row.Source).Style(s.FontSize(theme.FontXS), muted, s.SingleLine(true))
				}
				ui.Box().Style(s.Grow(1))
				if row.Active {
					return
				}
				ui.Button(a.t(i18n.SettingsVersionsActivate)).
					Label(a.tf(i18n.SettingsVersionsActivateLabel, a.versionToolLabel(tool), row.Version)).
					Disabled(func() bool { return vm.busy[tool] != "" || vm.checkBusy[tool] }).
					OnClick(func() { a.activateVersionTool(st, tool, row.Version) })
			})
		}
	})
}
