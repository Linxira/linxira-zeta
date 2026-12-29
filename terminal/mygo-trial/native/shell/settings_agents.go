// SPDX-License-Identifier: Apache-2.0

package shell

import (
	"context"
	"runtime"
	"strings"
	"time"

	s "github.com/egoist/mygo/style"
	"github.com/egoist/mygo/ui"

	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/i18n"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/theme"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/wavesrv"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/widgets"
)

const (
	agentActionInstall   = "install"
	agentActionUninstall = "uninstall"
)

type agentCatalogRow struct {
	ID                 string            `json:"id"`
	Name               string            `json:"name"`
	Tier               string            `json:"tier,omitempty"`
	Description        string            `json:"description,omitempty"`
	ACPCommand         []string          `json:"acpCommand,omitempty"`
	AuthMethods        []string          `json:"authMethods,omitempty"`
	DefaultAuthMethod  string            `json:"defaultAuthMethod,omitempty"`
	Models             []string          `json:"models,omitempty"`
	Platforms          []string          `json:"platforms,omitempty"`
	ManagedCLI         bool              `json:"managedCli,omitempty"`
	InstallSource      string            `json:"installSource,omitempty"`
	InstallPackage     string            `json:"installPackage,omitempty"`
	InstallVersion     string            `json:"installVersion,omitempty"`
	InstallNpmArgs     []string          `json:"installNpmArgs,omitempty"`
	InstallRegistry    string            `json:"installRegistry,omitempty"`
	InstallScripts     map[string]string `json:"installScripts,omitempty"`
	InstallFallbackNPM bool              `json:"installFallbackNpm,omitempty"`
	InstallURL         string            `json:"installUrl,omitempty"`
	Binary             string            `json:"binary,omitempty"`
	PathEnv            string            `json:"pathEnv,omitempty"`
	Installed          bool              `json:"installed,omitempty"`
}

type agentInstallResult struct {
	AgentID     string `json:"agentid"`
	Package     string `json:"package"`
	Version     string `json:"version"`
	BinaryPath  string `json:"binarypath"`
	InstalledAt string `json:"installedat"`
	Source      string `json:"source"`
}

type agentActionConfirm struct {
	AgentID string
	Action  string
}

type agentsSettingsState struct {
	loading   bool
	loaded    bool
	err       string
	notice    string
	actionErr string
	rows      []agentCatalogRow
	busy      string
	confirm   *agentActionConfirm
}

func newAgentsSettingsState() *agentsSettingsState {
	return &agentsSettingsState{}
}

func (a *App) ensureAgentsSettings(st *settingsState) {
	if st == nil {
		return
	}
	if st.agents == nil {
		st.agents = newAgentsSettingsState()
	}
	ag := st.agents
	if ag.loading || ag.loaded {
		return
	}
	ag.loading = true
	client := a.Client
	go a.loadAgentsCatalogAsync(st, client)
}

func (a *App) reloadAgentsSettings(st *settingsState) {
	if st == nil {
		return
	}
	if st.agents == nil {
		st.agents = newAgentsSettingsState()
	}
	ag := st.agents
	if ag.loading {
		return
	}
	ag.loading = true
	ag.err = ""
	client := a.Client
	a.bumpSettingsRev()
	go a.loadAgentsCatalogAsync(st, client)
}

func (a *App) loadAgentsCatalogAsync(st *settingsState, client *wavesrv.Client) {
	ag := st.agents
	if client == nil {
		a.post(func() {
			ag.loading = false
			ag.loaded = true
			ag.err = a.t(i18n.SettingsRPCNotReady)
			a.bumpSettingsRev()
		})
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()
	var rows []agentCatalogRow
	err := client.Service(ctx, "agent", "PanelAgents", nil, &rows)
	a.post(func() {
		ag.loading = false
		ag.loaded = true
		if err != nil {
			ag.err = a.tf(i18n.SettingsAgentsUnavailable, err.Error())
		} else {
			ag.err = ""
			ag.rows = rows
			ag.actionErr = ""
			ag.notice = ""
			ag.confirm = nil
		}
		a.bumpSettingsRev()
	})
}

func agentRowPlatformKey() string {
	if runtime.GOOS == "windows" {
		return "win32"
	}
	if runtime.GOOS == "darwin" {
		return "darwin"
	}
	return "linux"
}

func agentRowPlatformAvailable(row agentCatalogRow) bool {
	if len(row.Platforms) == 0 {
		return true
	}
	platform := agentRowPlatformKey()
	for _, candidate := range row.Platforms {
		if strings.EqualFold(candidate, platform) || strings.EqualFold(candidate, runtime.GOOS) {
			return true
		}
	}
	return false
}

func agentRowInstallSource(row agentCatalogRow) string {
	source := strings.ToLower(strings.TrimSpace(row.InstallSource))
	if source != "" {
		return source
	}
	if strings.TrimSpace(row.InstallPackage) != "" {
		return "npm"
	}
	if len(row.InstallScripts) > 0 {
		return "script"
	}
	if strings.TrimSpace(row.InstallURL) != "" {
		return "manual"
	}
	return ""
}

func agentRowScriptURL(row agentCatalogRow) string {
	if len(row.InstallScripts) == 0 {
		return ""
	}
	platform := agentRowPlatformKey()
	keys := []string{platform}
	if platform == "win32" {
		keys = append(keys, "windows")
	}
	if platform == "darwin" {
		keys = append(keys, "macos")
	}
	keys = append(keys, "all")
	for _, key := range keys {
		if url := strings.TrimSpace(row.InstallScripts[key]); url != "" {
			return url
		}
	}
	return ""
}

func agentRowInstallable(row agentCatalogRow) bool {
	if !agentRowPlatformAvailable(row) {
		return false
	}
	switch agentRowInstallSource(row) {
	case "npm":
		return strings.TrimSpace(row.InstallPackage) != ""
	case "script":
		return agentRowScriptURL(row) != ""
	default:
		return false
	}
}

func (a *App) agentRowSpec(row agentCatalogRow) string {
	switch agentRowInstallSource(row) {
	case "npm":
		pkg := strings.TrimSpace(row.InstallPackage)
		if pkg == "" {
			return ""
		}
		if version := strings.TrimSpace(row.InstallVersion); version != "" {
			return pkg + "@" + version
		}
		return pkg + "@latest"
	case "script":
		if url := agentRowScriptURL(row); url != "" {
			return url
		}
		return strings.TrimSpace(row.InstallURL)
	case "manual", "desktop":
		return strings.TrimSpace(row.InstallURL)
	}
	if strings.TrimSpace(row.InstallPackage) == "" {
		return ""
	}
	if strings.TrimSpace(row.InstallVersion) == "" {
		return row.InstallPackage
	}
	return row.InstallPackage + "@" + row.InstallVersion
}

func (a *App) requestAgentAction(st *settingsState, row agentCatalogRow, action string) {
	if st == nil || st.agents == nil {
		return
	}
	ag := st.agents
	if ag.busy != "" || !agentRowPlatformAvailable(row) {
		return
	}
	if action == agentActionInstall && !agentRowInstallable(row) {
		return
	}
	if action == agentActionUninstall && !row.Installed {
		return
	}
	ag.actionErr = ""
	ag.notice = ""
	ag.confirm = &agentActionConfirm{AgentID: row.ID, Action: action}
	a.bumpSettingsRev()
}

func (a *App) cancelAgentConfirm(st *settingsState) {
	if st == nil || st.agents == nil {
		return
	}
	st.agents.confirm = nil
	a.bumpSettingsRev()
}

func (a *App) confirmAgentAction(st *settingsState) {
	if st == nil || st.agents == nil {
		return
	}
	ag := st.agents
	if ag.confirm == nil || ag.busy != "" {
		return
	}
	confirm := ag.confirm
	ag.confirm = nil
	a.runAgentAction(st, confirm.AgentID, confirm.Action)
}

func (a *App) runAgentAction(st *settingsState, agentID, action string) {
	ag := st.agents
	rowName := agentID
	for _, row := range ag.rows {
		if row.ID == agentID {
			rowName = row.Name
			break
		}
	}
	method := "PanelInstallAgentComponent"
	if action == agentActionUninstall {
		method = "PanelUninstallAgentComponent"
	}
	client := a.Client
	if client == nil {
		ag.actionErr = a.tf(i18n.SettingsAgentsInstallFailed, a.t(i18n.SettingsRPCNotReady))
		a.bumpSettingsRev()
		return
	}
	ag.busy = agentID
	ag.actionErr = ""
	ag.notice = ""
	a.bumpSettingsRev()
	go func() {
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Minute)
		defer cancel()
		var result agentInstallResult
		var dst any
		if action == agentActionInstall {
			dst = &result
		}
		err := client.Service(ctx, "agent", method, nil, dst, agentID, true)
		a.post(func() {
			ag.busy = ""
			if err != nil {
				if action == agentActionInstall {
					ag.actionErr = a.tf(i18n.SettingsAgentsInstallFailed, err.Error())
				} else {
					ag.actionErr = a.tf(i18n.SettingsAgentsUninstallFailed, err.Error())
				}
				a.bumpSettingsRev()
				return
			}
			for i := range ag.rows {
				if ag.rows[i].ID == agentID {
					ag.rows[i].Installed = action == agentActionInstall
					break
				}
			}
			if action == agentActionInstall {
				ag.notice = a.tf(i18n.SettingsAgentsInstalledNotice, rowName)
			} else {
				ag.notice = a.tf(i18n.SettingsAgentsUninstalledNotice, rowName)
			}
			a.bumpSettingsRev()
		})
	}()
}

func (a *App) renderAgentsSettings(st *settingsState) {
	if st == nil {
		return
	}
	a.ensureAgentsSettings(st)
	ag := st.agents
	ui.Column().Style(
		s.Width(s.Fill), s.Gap(theme.SpaceMD), s.Align(s.Stretch),
	).Children(func() {
		ui.Row().Style(
			s.Width(s.Fill), s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(theme.SpaceSM),
		).Children(func() {
			ui.Box().Style(s.Grow(1))
			ui.Button(a.t(i18n.SettingsReload)).OnClick(func() { a.reloadAgentsSettings(st) }).
				Disabled(func() bool { return ag.loading })
		})
		if ag.err != "" {
			ui.Text(ag.err).Selectable().Style(
				s.FontSize(theme.FontXS), s.TextColor(s.Palette.Danger), s.Wrap(true),
			)
			ui.Button(a.t(i18n.CommonRetry)).OnClick(func() { a.reloadAgentsSettings(st) })
			return
		}
		if ag.loading && !ag.loaded {
			ui.Text(a.t(i18n.SettingsAgentsLoading)).Style(s.FontSize(theme.FontSM), muted)
			return
		}
		if ag.actionErr != "" {
			ui.Text(ag.actionErr).Selectable().Style(
				s.FontSize(theme.FontXS), s.TextColor(s.Palette.Danger), s.Wrap(true),
			)
		} else if ag.notice != "" {
			ui.Text(ag.notice).Style(
				s.FontSize(theme.FontXS), s.TextColor(s.Palette.Success), s.Wrap(true),
			)
		}
		if len(ag.rows) == 0 {
			ui.Text(a.t(i18n.SettingsAgentsEmpty)).Style(s.FontSize(theme.FontSM), muted)
			return
		}
		for _, row := range ag.rows {
			row := row
			a.renderAgentRow(st, row)
		}
	})
}

func (a *App) renderAgentConfirm(st *settingsState) {
	ag := st.agents
	confirm := ag.confirm
	if confirm == nil {
		return
	}
	var row agentCatalogRow
	found := false
	for _, candidate := range ag.rows {
		if candidate.ID == confirm.AgentID {
			row = candidate
			found = true
			break
		}
	}
	if !found {
		return
	}
	message := ""
	buttonLabel := ""
	if confirm.Action == agentActionInstall {
		message = a.tf(i18n.SettingsAgentsConfirmInstall, row.Name, a.agentRowSpec(row))
		buttonLabel = a.t(i18n.SettingsAgentsConfirmInstallButton)
	} else {
		message = a.tf(i18n.SettingsAgentsConfirmUninstall, row.Name)
		buttonLabel = a.t(i18n.SettingsAgentsConfirmUninstallButton)
	}
	ui.Column().Style(
		s.Width(s.Fill), s.Padding(theme.SpaceSM, theme.SpaceMD),
		s.Radius(theme.RadiusMD), s.Background(theme.InsetBg),
		s.BorderWidth(theme.Hairline), s.BorderColor(s.Palette.Border),
		s.Gap(theme.SpaceSM), s.Align(s.Stretch),
	).Children(func() {
		ui.Text(message).Style(s.FontSize(theme.FontSM), s.Wrap(true))
		ui.Row().Style(
			s.Width(s.Fill), s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(theme.SpaceSM),
		).Children(func() {
			widgets.PrimaryButton(buttonLabel, func() { a.confirmAgentAction(st) })
			ui.Button(a.t(i18n.SettingsAgentsCancelConfirm)).OnClick(func() { a.cancelAgentConfirm(st) })
		})
	})
}

func (a *App) renderAgentRow(st *settingsState, row agentCatalogRow) {
	ag := st.agents
	available := agentRowPlatformAvailable(row)
	busy := ag.busy == row.ID
	statusText := ""
	statusColor := s.Palette.TextMuted
	switch {
	case !available:
		statusText = a.t(i18n.SettingsAgentsUnavailablePlatform)
		statusColor = s.Palette.Danger
	case row.Installed:
		statusText = a.t(i18n.SettingsAgentsInstalled)
		statusColor = s.Palette.Success
	case strings.EqualFold(row.Tier, "bundled"):
		statusText = a.t(i18n.SettingsAgentsBuiltIn)
		statusColor = s.Palette.Success
	case !agentRowInstallable(row):
		statusText = a.t(i18n.SettingsAgentsAvailable)
	default:
		statusText = a.t(i18n.SettingsAgentsNotInstalled)
	}
	ui.Column().Style(
		s.Width(s.Fill), s.Padding(theme.SpaceMD, theme.SpaceLG),
		s.Radius(theme.RadiusLG), s.Background(theme.CardBg),
		s.BorderWidth(theme.Hairline), s.BorderColor(theme.BorderSubtle),
		s.Gap(theme.SpaceSM), s.Align(s.Stretch),
	).Children(func() {
		ui.Row().Style(
			s.Width(s.Fill), s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(theme.SpaceSM),
		).Children(func() {
			ui.Text(row.Name).Style(
				s.FontSize(theme.FontSM), s.FontWeight(s.Medium), s.SingleLine(true),
			)
			if row.Tier != "" {
				ui.Text(row.Tier).Style(s.FontSize(theme.FontXS), muted, s.SingleLine(true))
			}
			ui.Box().Style(s.Grow(1))
			if busy {
				ui.Text(a.t(i18n.SettingsAgentsWorking)).Style(
					s.FontSize(theme.FontXS), s.TextColor(s.Palette.Warning), s.SingleLine(true),
				)
			}
			ui.Text(statusText).Style(
				s.FontSize(theme.FontXS), s.TextColor(statusColor), s.SingleLine(true),
			)
		})
		if row.Description != "" {
			ui.Text(row.Description).Style(s.FontSize(theme.FontXS), muted, s.Wrap(true))
		}
		if spec := a.agentRowSpec(row); spec != "" {
			ui.Text(spec).Selectable().Style(
				s.FontSize(theme.FontXS), s.Font("monospace"), muted, s.Wrap(true),
			)
		}
		platforms := strings.Join(row.Platforms, ", ")
		if strings.TrimSpace(platforms) == "" {
			platforms = a.t(i18n.SettingsAgentsAllPlatforms)
		}
		ui.Text(a.tf(i18n.SettingsAgentsPlatformsFormat, platforms)).Style(
			s.FontSize(theme.FontXS), muted, s.Wrap(true),
		)
		if !agentRowInstallable(row) {
			if !strings.EqualFold(row.Tier, "bundled") && !row.Installed {
				ui.Text(a.t(i18n.SettingsAgentsNoPackage)).Style(
					s.FontSize(theme.FontXS), muted, s.Wrap(true),
				)
			}
			return
		}
		ui.Row().Style(
			s.Width(s.Fill), s.Direction(s.Horizontal), s.Align(s.Center),
			s.Gap(theme.SpaceSM), s.Wrap(true),
		).Children(func() {
			if row.Installed {
				ui.Button(a.t(i18n.SettingsAgentsUninstall)).
					Label(a.tf(i18n.SettingsAgentsUninstallLabel, row.Name)).
					Disabled(func() bool { return ag.busy != "" || !available }).
					OnClick(func() { a.requestAgentAction(st, row, agentActionUninstall) })
			} else {
				ui.Button(a.t(i18n.SettingsAgentsInstall)).
					Label(a.tf(i18n.SettingsAgentsInstallLabel, row.Name)).
					Disabled(func() bool { return ag.busy != "" || !available }).
					OnClick(func() { a.requestAgentAction(st, row, agentActionInstall) })
			}
		})
		if ag.confirm != nil && ag.confirm.AgentID == row.ID {
			a.renderAgentConfirm(st)
		}
	})
}
