// SPDX-License-Identifier: Apache-2.0

package shell

import (
	"strings"

	s "github.com/egoist/mygo/style"
	"github.com/egoist/mygo/ui"

	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/i18n"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/theme"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/widgets"
)

var (
	agentDockStyle = s.Of(
		s.Width(s.Px(520)), s.MaxWidth(s.Percent(44)), s.MinWidth(s.Px(300)),
		s.Height(s.Fill), s.MinHeight(s.Px(0)),
		s.Background(theme.PanelBg), s.Align(s.Stretch), s.NoShrink(true),
		s.BorderWidth(0, 0, 0, theme.Hairline), s.BorderColor(theme.BorderSubtle),
	)
	agentPanelBodyStyle = s.Of(
		s.Width(s.Fill), s.Grow(1), s.MinWidth(s.Px(0)), s.MinHeight(s.Px(0)),
		s.Align(s.Stretch), s.Direction(s.Vertical),
	)
	agentPanelSectionStyle = s.Of(
		s.Width(s.Fill), s.Padding(theme.SpaceSM, theme.SpaceMD),
		s.Gap(theme.SpaceXS), s.Direction(s.Vertical), s.Align(s.Stretch),
		s.BorderWidth(0, 0, theme.Hairline, 0), s.BorderColor(theme.BorderSubtle),
	)
	agentPanelRowStyle = s.Of(
		s.Width(s.Fill), s.Direction(s.Horizontal), s.Align(s.Center),
		s.Gap(theme.SpaceSM), s.MinWidth(s.Px(0)),
	)
	agentPanelPickerStyle = s.Of(
		s.Height(theme.ControlMD), s.Padding(0, theme.SpaceSM), s.MinWidth(s.Px(0)),
		s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(theme.SpaceXS),
		s.Radius(theme.RadiusMD), s.Cursor(s.CursorPointer),
		s.TextColor(s.Palette.Text),
		s.Hover(s.Background(s.Palette.SurfaceHover)),
		s.Pressed(s.Background(s.Palette.SurfacePressed)),
	)
	agentPanelInputStyle = s.Of(
		s.Grow(1), s.MinWidth(s.Px(0)), s.Height(theme.ControlSM), s.MinHeight(s.Px(0)),
		s.Padding(0, theme.SpaceSM), s.FontSize(theme.FontSM),
		s.Radius(theme.RadiusSM),
	)
	agentPanelActionStyle = s.Of(
		s.Height(theme.ControlSM), s.Padding(0, theme.SpaceSM), s.NoShrink(true),
		s.FontSize(theme.FontSM), s.Radius(theme.RadiusSM),
	)
	agentPanelCommandRowStyle = s.Of(
		s.Width(s.Fill), s.Direction(s.Horizontal), s.Align(s.Center),
		s.Gap(theme.SpaceSM), s.MinWidth(s.Px(0)),
	)
	agentPanelUserMsgStyle = s.Of(
		s.Width(s.Fill), s.Padding(theme.SpaceXS, theme.SpaceSM),
		s.Background(s.Palette.Surface), s.BorderWidth(theme.Hairline),
		s.BorderColor(theme.BorderSubtle), s.Radius(theme.RadiusMD),
	)
	agentPanelAssistantMsgStyle = s.Of(
		s.Width(s.Fill), s.Gap(theme.SpaceXS), s.Direction(s.Vertical),
		s.Align(s.Stretch), s.MinWidth(s.Px(0)),
	)
	agentPanelToolRowStyle = s.Of(
		s.Width(s.Fill), s.Direction(s.Horizontal), s.Align(s.Center),
		s.Gap(theme.SpaceXS), s.MinWidth(s.Px(0)),
	)
	agentPanelPermissionStyle = s.Of(
		s.Width(s.Fill), s.Padding(theme.SpaceSM, theme.SpaceMD),
		s.Gap(theme.SpaceXS), s.Direction(s.Vertical), s.Align(s.Stretch),
		s.Background(s.Palette.Surface), s.BorderWidth(0, theme.Hairline, 0, 0),
		s.BorderColor(s.Palette.Warning),
	)
	agentPanelPermissionButtonRowStyle = s.Of(
		s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(theme.SpaceXS),
	)
	agentPanelPromptStyle = s.Of(
		s.Width(s.Fill), s.Padding(theme.SpaceSM, theme.SpaceMD),
		s.Gap(theme.SpaceXS), s.Direction(s.Vertical), s.Align(s.Stretch),
		s.BorderWidth(theme.Hairline, 0, 0, 0), s.BorderColor(theme.BorderSubtle),
	)
	agentPanelPromptInputStyle = s.Of(
		s.Width(s.Fill), s.MinWidth(s.Px(0)), s.MinHeight(s.Px(0)),
		s.FontSize(theme.FontSM), s.Radius(theme.RadiusSM),
	)
	agentPanelPromptActionsStyle = s.Of(
		s.Width(s.Fill), s.Direction(s.Horizontal), s.Align(s.Center),
		s.Gap(theme.SpaceXS),
	)
)

func (a *App) agentPanelStatusLabel(status string) string {
	switch strings.ToLower(strings.TrimSpace(status)) {
	case "":
		return a.t(i18n.AgentPanelStatusNotStarted)
	case "starting":
		return a.t(i18n.AgentPanelStatusStarting)
	case "idle":
		return a.t(i18n.AgentPanelStatusIdle)
	case "running":
		return a.t(i18n.AgentPanelStatusRunning)
	case "waiting_permission":
		return a.t(i18n.AgentPanelStatusWaitingPermission)
	case "error":
		return a.t(i18n.AgentPanelStatusError)
	case "stopped":
		return a.t(i18n.AgentPanelStatusStopped)
	default:
		return status
	}
}

func agentPanelStatusTone(status string) theme.Tone {
	switch strings.ToLower(strings.TrimSpace(status)) {
	case "running":
		return theme.ToneAccent
	case "idle":
		return theme.ToneSuccess
	case "starting":
		return theme.ToneInfo
	case "waiting_permission":
		return theme.ToneWarning
	case "error":
		return theme.ToneError
	default:
		return theme.ToneMuted
	}
}

func (a *App) agentPanelApprovalLabel(approval string) string {
	switch strings.TrimSpace(approval) {
	case "needs-approval":
		return a.t(i18n.AgentPanelApprovalNeeds)
	case "user-approved":
		return a.t(i18n.AgentPanelApprovalApproved)
	case "user-denied":
		return a.t(i18n.AgentPanelApprovalDenied)
	default:
		return ""
	}
}

func (a *App) agentPanelTabLabel(panel *agentPanelState) string {
	index := 1
	for i, candidate := range a.agentPanels {
		if candidate == panel {
			index = i + 1
			break
		}
	}
	return a.tf(i18n.AgentPanelTabFormat, index)
}

// renderAgentDock paints the toggleable right-side ACP panel dock. The header
// carries the panel tabs, a new-panel button, and a close (X) control at the
// top-right that closes the active panel through PanelCloseFor.
func (a *App) renderAgentDock() {
	ui.Dynamic(func() {
		_ = a.locale.Get()
		if a.agentPanelRev != nil {
			_ = a.agentPanelRev.Get()
		}
		ui.Column().Style(
			s.Width(s.Fill), s.Height(s.Fill), s.MinWidth(s.Px(0)), s.MinHeight(s.Px(0)),
			s.Align(s.Stretch), s.Direction(s.Vertical),
		).Children(func() {
			a.renderAgentDockHeader()
			panel := a.activeAgentPanel()
			if panel == nil {
				widgets.EmptyState(a.t(i18n.AgentPanelEmptyTitle), a.t(i18n.AgentPanelEmptyBody))
				return
			}
			a.renderAgentPanelBody(panel)
		})
	})
}

func (a *App) renderAgentDockHeader() {
	ui.Row().Style(dockHeaderStyle).Role(ui.RoleToolbar).Label(a.t(i18n.AgentPanelTitle)).Children(func() {
		ui.Icon(widgets.Icons.Sparkle).Style(
			s.Width(theme.IconSM), s.Height(theme.IconSM),
			s.TextColor(s.Palette.Accent), s.NoShrink(true),
		)
		ui.Text(a.t(i18n.AgentPanelTitle)).Style(
			s.FontSize(theme.FontSM), s.FontWeight(s.Semibold), s.SingleLine(true), s.NoShrink(true),
		)
		for _, panel := range a.agentPanels {
			if panel == nil {
				continue
			}
			panel := panel
			label := a.agentPanelTabLabel(panel)
			widgets.Tab(panel.id == a.agentActivePanelID, label, widgets.Icons.Sparkle, nil, func() {
				a.selectAgentPanel(panel.id)
			})
		}
		widgets.CompactIconButton(widgets.Icons.Plus, a.t(i18n.AgentPanelNew), a.addAgentPanelAndFocus)
		ui.Box().Style(s.Grow(1))
		widgets.CompactIconButton(widgets.Icons.Close, a.t(i18n.AgentPanelClose), a.closeActiveAgentPanel)
	})
}

func (a *App) renderAgentPanelBody(panel *agentPanelState) {
	ui.Column().Style(agentPanelBodyStyle).Children(func() {
		a.renderAgentPanelAgentRow(panel)
		a.renderAgentPanelProfileRow(panel)
		a.renderAgentPanelControls(panel)
		a.renderAgentPanelCatalogNotice()
		a.renderAgentPanelCommands(panel)
		a.renderAgentPanelError(panel)
		a.renderAgentPanelTranscript(panel)
		a.renderAgentPanelPermissions(panel)
		a.renderAgentPanelPrompt(panel)
	})
}

func (a *App) renderAgentPanelAgentRow(panel *agentPanelState) {
	info := a.agentPanelAgentInfo(panel.agentID)
	name := strings.TrimSpace(info.Name)
	if name == "" {
		name = strings.TrimSpace(panel.agentID)
	}
	if name == "" {
		name = a.t(i18n.AgentPanelNoAgents)
	}
	tier := strings.TrimSpace(info.Tier)
	ui.Column().Style(agentPanelSectionStyle).Children(func() {
		ui.Row().Style(agentPanelRowStyle).Children(func() {
			picker := ui.ButtonBase().Role(ui.RoleButton).Style(agentPanelPickerStyle).
				Label(a.t(i18n.AgentPanelChangeAgent)).
				Tooltip(a.t(i18n.AgentPanelChangeAgent)).
				PopoverMenuButton(func(m *ui.Menu) {
					widgets.StyleMenu(m)
					if len(a.agentCatalog) == 0 {
						m.Item(a.t(i18n.AgentPanelNoAgents)).Disabled(true)
						return
					}
					for _, entry := range a.agentCatalog {
						entry := entry
						menuLabel := strings.TrimSpace(entry.Name)
						if menuLabel == "" {
							menuLabel = entry.ID
						}
						if trimmedTier := strings.TrimSpace(entry.Tier); trimmedTier != "" {
							menuLabel = menuLabel + " · " + trimmedTier
						}
						item := m.Item(menuLabel).Icon(widgets.MenuIconFor(widgets.Icons.Sparkle))
						if entry.ID == panel.agentID {
							item.Checked(true)
						}
						item.OnClick(func() { a.selectAgentForPanel(panel.id, entry.ID) })
					}
				})
			picker.Children(func() {
				ui.Icon(widgets.Icons.Sparkle).Style(
					s.Width(theme.IconSM), s.Height(theme.IconSM),
					s.TextColor(s.Palette.Accent), s.NoShrink(true),
				)
				ui.Text(name).Style(
					s.FontSize(theme.FontSM), s.FontWeight(s.Medium), s.SingleLine(true),
					s.MaxWidth(200), s.Ellipsis("…"),
				)
				if tier != "" {
					ui.Text(tier).Style(
						s.FontSize(theme.FontXS), muted, s.SingleLine(true), s.NoShrink(true),
					)
				}
				ui.Icon(widgets.Icons.ChevronDown).Style(
					s.Width(theme.IconXS), s.Height(theme.IconXS), muted, s.NoShrink(true),
				)
			})
			ui.Box().Style(s.Grow(1))
			if launchProfileName(panel.profile) != "" {
				widgets.StatusBadge(a.profileLabel(panel.profile), profileTone(panel.profile))
			}
			widgets.StatusBadge(a.agentPanelStatusLabel(panel.status), agentPanelStatusTone(panel.status))
		})
		if panel.sessionID != "" {
			ui.Text(panel.sessionID).Selectable().Style(
				s.FontSize(theme.FontXS), muted, s.SingleLine(true), s.Ellipsis("…"),
			)
		}
	})
}

// renderAgentPanelProfileRow is the profile picker plus the exact launch
// command. The command is visible (not only in a tooltip) so a Work tab is
// unmistakable at the header/composer boundary.
func (a *App) renderAgentPanelProfileRow(panel *agentPanelState) {
	ui.Row().Style(s.Of(
		s.Width(s.Fill), s.Padding(0, theme.SpaceMD, theme.SpaceXS, theme.SpaceMD),
		s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(theme.SpaceSM), s.MinWidth(s.Px(0)),
	)).Children(func() {
		ui.Text(a.t(i18n.AgentPanelProfile)).Style(
			s.FontSize(theme.FontXS), s.FontWeight(s.Medium), muted, s.NoShrink(true),
		)
		profilePicker := ui.ButtonBase().Role(ui.RoleButton).Style(agentPanelPickerStyle).
			Label(a.t(i18n.AgentPanelProfile)).
			Tooltip(a.t(i18n.AgentPanelProfile)).
			PopoverMenuButton(func(m *ui.Menu) {
				widgets.StyleMenu(m)
				for _, candidate := range []string{"", launchProfilePersonal, launchProfileWork} {
					candidate := candidate
					label := a.profileLabel(candidate)
					item := m.Item(label)
					if launchProfileName(panel.profile) == candidate {
						item.Checked(true)
					}
					item.OnClick(func() { a.setAgentPanelProfile(panel.id, candidate) })
				}
			})
		profilePicker.Children(func() {
			ui.Icon(widgets.Icons.Workspace).Style(
				s.Width(theme.IconSM), s.Height(theme.IconSM),
				s.TextColor(theme.ToneText(profileTone(panel.profile))), s.NoShrink(true),
			)
			ui.Text(a.profileLabel(panel.profile)).Style(
				s.FontSize(theme.FontSM), s.FontWeight(s.Medium), s.SingleLine(true),
			)
			if launchProfileName(panel.profile) != "" {
				widgets.StatusBadge(a.tabProfileBadge(TabEntry{Profile: panel.profile}), profileTone(panel.profile))
			}
			ui.Icon(widgets.Icons.ChevronDown).Style(
				s.Width(theme.IconXS), s.Height(theme.IconXS), muted, s.NoShrink(true),
			)
		})
		ui.Box().Style(s.Grow(1))
		if command := agentPanelLaunchCommand(panel.agentID, panel.profile); command != "" {
			ui.Text(command).Selectable().Style(
				s.FontSize(theme.FontXS), s.FontWeight(s.Medium), s.SingleLine(true),
				s.TextColor(theme.ToneText(profileTone(panel.profile))),
			).Tooltip(launchCommandLong(panel.profile, true))
		}
	})
}

func (a *App) renderAgentPanelControls(panel *agentPanelState) {
	ui.Row().Style(s.Of(
		s.Width(s.Fill), s.Padding(0, theme.SpaceMD, theme.SpaceSM, theme.SpaceMD),
		s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(theme.SpaceSM), s.MinWidth(s.Px(0)),
	)).Children(func() {
		ui.TextInput(panel.cwd).
			Placeholder(a.t(i18n.AgentPanelCwdPlaceholder)).
			Label(a.t(i18n.AgentPanelWorkingDirectory)).
			Style(agentPanelInputStyle)
		if panel.starting || panel.started || panel.stopping {
			ui.Button(a.t(i18n.AgentPanelStop)).OnClick(func() {
				a.stopAgentPanel(panel.id)
			}).Style(agentPanelActionStyle)
			return
		}
		start := ui.Button(a.agentPanelStartLabel(panel)).OnClick(func() {
			a.startAgentPanel(panel.id)
		}).Style(agentPanelActionStyle)
		if tooltip := a.agentPanelStartTooltip(panel); tooltip != "" {
			start = start.Tooltip(tooltip)
		}
	})
}

func (a *App) renderAgentPanelCatalogNotice() {
	if a.agentCatalogErr != "" {
		ui.Text(a.t(i18n.AgentPanelCatalogError)+": "+a.agentCatalogErr).Style(
			s.Padding(0, theme.SpaceMD, theme.SpaceSM, theme.SpaceMD),
			s.FontSize(theme.FontXS), s.TextColor(s.Palette.Danger), s.Wrap(true),
		)
		return
	}
	if a.agentCatalogLoading {
		ui.Text(a.t(i18n.AgentPanelCatalogLoading)).Style(
			s.Padding(0, theme.SpaceMD, theme.SpaceSM, theme.SpaceMD),
			s.FontSize(theme.FontXS), muted,
		)
	}
}

func (a *App) renderAgentPanelCommands(panel *agentPanelState) {
	ui.Column().Style(agentPanelSectionStyle).Children(func() {
		widgets.SectionLabel(a.t(i18n.AgentPanelCommands))
		if len(panel.commands) == 0 {
			ui.Text(a.t(i18n.AgentPanelNoCommands)).Style(s.FontSize(theme.FontXS), muted)
			return
		}
		for _, command := range panel.commands {
			command := command
			ui.Row().Style(agentPanelCommandRowStyle).Children(func() {
				ui.Text("/"+command.Name).Style(
					s.FontSize(theme.FontSM), s.FontWeight(s.Medium),
					s.TextColor(s.Palette.Accent), s.NoShrink(true),
				)
				if command.Description != "" {
					ui.Text(command.Description).Style(
						s.FontSize(theme.FontXS), muted, s.SingleLine(true),
						s.Ellipsis("…"), s.MinWidth(s.Px(0)),
					)
				}
			})
		}
	})
}

func (a *App) renderAgentPanelError(panel *agentPanelState) {
	message := strings.TrimSpace(panel.errorText)
	if message == "" && strings.EqualFold(strings.TrimSpace(panel.status), "error") {
		message = strings.TrimSpace(panel.statusError)
	}
	if message == "" {
		return
	}
	ui.Text(message).Style(
		s.Width(s.Fill), s.Padding(theme.SpaceSM, theme.SpaceMD),
		s.FontSize(theme.FontXS), s.TextColor(s.Palette.Danger), s.Wrap(true),
		s.BorderWidth(0, 0, theme.Hairline, 0), s.BorderColor(theme.BorderSubtle),
	)
}

func (a *App) renderAgentPanelTranscript(panel *agentPanelState) {
	scroll := ui.ScrollView().Style(
		s.Grow(1), s.Width(s.Fill), s.MinHeight(s.Px(0)), s.MinWidth(s.Px(0)),
	)
	if panel.transcriptScroll != nil {
		scroll = scroll.TrackScroll(panel.transcriptScroll)
	}
	scroll.Children(func() {
		ui.Column().Style(
			s.Width(s.Fill), s.MinWidth(s.Px(0)), s.Padding(theme.SpaceSM, theme.SpaceMD),
			s.Gap(theme.SpaceSM), s.Direction(s.Vertical), s.Align(s.Stretch),
		).Children(func() {
			if len(panel.messages) == 0 {
				ui.Text(a.t(i18n.AgentPanelEmptyPrompt)).Style(
					s.FontSize(theme.FontXS), muted, s.Wrap(true),
				)
				return
			}
			for _, message := range panel.messages {
				a.renderAgentPanelMessage(message)
			}
		})
	})
}

func (a *App) renderAgentPanelMessage(message agentPanelMessage) {
	if message.Role == "user" {
		ui.Column().Style(agentPanelUserMsgStyle).Children(func() {
			ui.Text(message.Text).Style(
				s.FontSize(theme.FontSM), s.Wrap(true), s.TextColor(s.Palette.Text),
			)
		})
		return
	}
	if message.Thought == "" && message.Text == "" && len(message.Tools) == 0 {
		return
	}
	ui.Column().Style(agentPanelAssistantMsgStyle).Children(func() {
		if message.Thought != "" {
			widgets.SectionLabel(a.t(i18n.AgentPanelThought))
			ui.Text(message.Thought).Style(s.FontSize(theme.FontXS), muted, s.Wrap(true))
		}
		if message.Text != "" {
			ui.Text(message.Text).Style(
				s.FontSize(theme.FontSM), s.Wrap(true), s.TextColor(s.Palette.Text),
			)
		}
		for _, tool := range message.Tools {
			a.renderAgentPanelToolRow(tool)
		}
	})
}

func (a *App) renderAgentPanelToolRow(tool *agentPanelTool) {
	if tool == nil {
		return
	}
	title := strings.TrimSpace(tool.Title)
	if title == "" {
		title = strings.TrimSpace(tool.Name)
	}
	if title == "" {
		title = strings.TrimSpace(tool.Kind)
	}
	if title == "" {
		title = a.t(i18n.AgentPanelToolFallback)
	}
	parts := []string{title}
	if kind := strings.TrimSpace(tool.Kind); kind != "" && kind != title {
		parts = append(parts, kind)
	}
	if status := strings.TrimSpace(tool.Status); status != "" {
		parts = append(parts, status)
	}
	if approval := a.agentPanelApprovalLabel(tool.Approval); approval != "" {
		parts = append(parts, approval)
	}
	ui.Row().Style(agentPanelToolRowStyle).Children(func() {
		ui.Icon(widgets.Icons.Sparkle).Style(
			s.Width(theme.IconXS), s.Height(theme.IconXS), muted, s.NoShrink(true),
		)
		ui.Text(strings.Join(parts, " · ")).Style(
			s.FontSize(theme.FontXS), muted, s.SingleLine(true),
			s.Ellipsis("…"), s.MinWidth(s.Px(0)),
		)
	})
}

func (a *App) renderAgentPanelPermissions(panel *agentPanelState) {
	for _, permission := range panel.permissions {
		if permission == nil {
			continue
		}
		permission := permission
		title := strings.TrimSpace(permission.ToolCall.Title)
		if title == "" {
			title = strings.TrimSpace(permission.ToolCall.Name)
		}
		if title == "" {
			title = strings.TrimSpace(permission.ToolCall.Kind)
		}
		if title == "" {
			title = a.t(i18n.AgentPanelPermissionFallback)
		}
		ui.Column().Style(agentPanelPermissionStyle).Children(func() {
			ui.Text(a.t(i18n.AgentPanelPermissionTitle)).Style(
				s.FontSize(theme.FontXS), s.FontWeight(s.Semibold),
				s.TextColor(s.Palette.Warning),
			)
			ui.Row().Style(agentPanelRowStyle).Children(func() {
				ui.Text(title).Style(
					s.FontSize(theme.FontSM), s.FontWeight(s.Medium),
					s.Wrap(true), s.MinWidth(s.Px(0)),
				)
			})
			ui.Row().Style(agentPanelPermissionButtonRowStyle).Children(func() {
				ui.Button(a.t(i18n.AgentPanelAllowOnce)).OnClick(func() {
					a.respondAgentPanelPermission(panel.id, permission.RequestID, "allow_once")
				})
				ui.Button(a.t(i18n.AgentPanelAllowAlways)).OnClick(func() {
					a.respondAgentPanelPermission(panel.id, permission.RequestID, "allow_always")
				})
				ui.Button(a.t(i18n.AgentPanelDeny)).OnClick(func() {
					a.respondAgentPanelPermission(panel.id, permission.RequestID, "reject_once")
				})
			})
		})
	}
}

func (a *App) renderAgentPanelPrompt(panel *agentPanelState) {
	ui.Column().Style(agentPanelPromptStyle).Children(func() {
		if command := agentPanelLaunchCommand(panel.agentID, panel.profile); command != "" {
			ui.Row().Style(s.Of(
				s.Width(s.Fill), s.Direction(s.Horizontal), s.Align(s.Center),
				s.Gap(theme.SpaceXS), s.MinWidth(s.Px(0)),
			)).Children(func() {
				widgets.StatusBadge(a.profileLabel(panel.profile), profileTone(panel.profile))
				ui.Text(command).Selectable().Style(
					s.FontSize(theme.FontXS), muted, s.SingleLine(true),
				).Tooltip(launchCommandLong(panel.profile, true))
			})
		}
		area := ui.TextArea(panel.prompt).
			Placeholder(a.t(i18n.AgentPanelPromptPlaceholder)).
			Lines(1, 4).
			OnSubmit(func() { a.sendAgentPrompt(panel.id) }).
			Style(agentPanelPromptInputStyle)
		area.Label(a.t(i18n.AgentPanelPromptLabel))
		ui.Row().Style(agentPanelPromptActionsStyle).Children(func() {
			ui.Box().Style(s.Grow(1))
			if panel.started || panel.starting || panel.status == "running" || panel.status == "waiting_permission" {
				ui.Button(a.t(i18n.CommonCancel)).OnClick(func() {
					a.cancelAgentPanel(panel.id)
				}).Style(agentPanelActionStyle)
			}
			widgets.PrimaryButton(a.t(i18n.AgentPanelSend), func() {
				a.sendAgentPrompt(panel.id)
			})
		})
	})
}
