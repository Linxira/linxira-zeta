// SPDX-License-Identifier: Apache-2.0

package shell

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/egoist/mygo/ui"

	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/i18n"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/wavesrv"
)

var errAgentPanelUnavailable = errors.New("wavesrv connection is not ready")

const (
	// agentPanelEventScopePrefix mirrors agentservice.PanelEventScope + ":" for
	// per-panel ACP event scopes (agent:panel:<panelID>). Native panels never
	// use the legacy singleton scope (agent:panel).
	agentPanelEventScopePrefix = "agent:panel:"
	agentPanelEventWildcard    = agentPanelEventScopePrefix + "*"
	agentPanelRPCTimeout       = 15 * time.Second
	agentPanelDefaultAgentID   = "zetacode"
)

var agentPanelEventNames = []string{
	"agent:update",
	"agent:status",
	"agent:permission",
	"agent:permissiondone",
	"agent:config",
}

type agentPanelAgent struct {
	ID          string   `json:"id"`
	Name        string   `json:"name"`
	Tier        string   `json:"tier,omitempty"`
	Description string   `json:"description,omitempty"`
	ACPCommand  []string `json:"acpCommand,omitempty"`
	ManagedCLI  bool     `json:"managedCli,omitempty"`
}

type agentPanelCommand struct {
	Name        string `json:"name"`
	Description string `json:"description,omitempty"`
	Input       any    `json:"input,omitempty"`
}

type agentPanelTool struct {
	ToolCallID string
	Title      string
	Name       string
	Kind       string
	Status     string
	Approval   string
}

type agentPanelMessage struct {
	Role    string
	Text    string
	Thought string
	Tools   []*agentPanelTool
}

type agentPanelPermissionOption struct {
	OptionID string `json:"optionId"`
	Name     string `json:"name,omitempty"`
	Kind     string `json:"kind,omitempty"`
}

type agentPanelToolCall struct {
	ToolCallID string `json:"toolCallId"`
	Title      string `json:"title,omitempty"`
	Name       string `json:"name,omitempty"`
	Kind       string `json:"kind,omitempty"`
	Status     string `json:"status,omitempty"`
}

type agentPanelPermission struct {
	BlockID   string                       `json:"blockid,omitempty"`
	SessionID string                       `json:"sessionid,omitempty"`
	RequestID string                       `json:"requestid"`
	ToolCall  agentPanelToolCall           `json:"toolcall"`
	Options   []agentPanelPermissionOption `json:"options,omitempty"`
}

type agentPanelStatusData struct {
	BlockID    string `json:"blockid,omitempty"`
	SessionID  string `json:"sessionid,omitempty"`
	Status     string `json:"status,omitempty"`
	StopReason string `json:"stopreason,omitempty"`
	Error      string `json:"error,omitempty"`
	Version    int64  `json:"version,omitempty"`
}

type agentPanelConfigData struct {
	BlockID           string `json:"blockid,omitempty"`
	SessionID         string `json:"sessionid,omitempty"`
	Modes             any    `json:"modes,omitempty"`
	ConfigOptions     any    `json:"configoptions,omitempty"`
	AvailableCommands any    `json:"availablecommands,omitempty"`
	AgentInfo         any    `json:"agentinfo,omitempty"`
}

// agentPanelState is the main-thread state of one native ACP panel. The panel
// has a stable panel ID that keys the backend's per-panel panelSession, so
// multiple panels keep independent agents, sessions, transcripts, permissions
// and advertised commands.
type agentPanelState struct {
	id      string
	agentID string
	profile string
	cwd     *ui.Signal[string]
	prompt  *ui.Signal[string]

	status        string
	sessionID     string
	stopReason    string
	statusError   string
	statusVersion int64
	errorText     string
	started       bool
	starting      bool
	stopping      bool
	stopped       bool
	configLive    bool

	commands         []agentPanelCommand
	messages         []agentPanelMessage
	permissions      []*agentPanelPermission
	transcriptScroll *ui.ScrollState
}

type agentPanelStartSnapshot struct {
	status     agentPanelStatusData
	hasStatus  bool
	config     agentPanelConfigData
	hasConfig  bool
	pending    []agentPanelPermission
	hasPending bool
}

// ensureAgentPanelState creates the lazily-owned signals for the native ACP
// panel surface.
func (a *App) ensureAgentPanelState() {
	if a == nil {
		return
	}
	if a.agentPanelOpen == nil {
		a.agentPanelOpen = ui.NewSignal(false)
	}
	if a.agentPanelRev == nil {
		a.agentPanelRev = ui.NewSignal(0)
	}
}

func (a *App) bumpAgentPanel() {
	if a == nil || a.agentPanelRev == nil {
		return
	}
	a.agentPanelRev.Set(a.agentPanelRev.Peek() + 1)
}

// openAgentPanel shows the right-side ACP panel dock and makes sure one panel
// exists. It is a toggleable surface, never a permanent Agents dock.
func (a *App) openAgentPanel() {
	a.ensureAgentPanelState()
	if len(a.agentPanels) == 0 {
		a.addAgentPanel()
	}
	a.agentPanelOpen.Set(true)
	a.ensureAgentCatalog()
	a.bumpAgentPanel()
}

func (a *App) toggleAgentPanel() {
	a.ensureAgentPanelState()
	if a.agentPanelOpen.Peek() {
		a.agentPanelOpen.Set(false)
		return
	}
	a.openAgentPanel()
}

func (a *App) agentPanelIDPrefix() string {
	windowID := strings.TrimSpace(a.WindowID)
	if windowID == "" {
		if snap := a.currentSnapshot(); snap != nil {
			windowID = strings.TrimSpace(snap.WindowID)
		}
	}
	if windowID == "" {
		windowID = "window"
	}
	return "native-" + windowID + "-"
}

func (a *App) addAgentPanel() *agentPanelState {
	a.ensureAgentPanelState()
	a.agentPanelSeq++
	panel := &agentPanelState{
		id:               fmt.Sprintf("%s%d", a.agentPanelIDPrefix(), a.agentPanelSeq),
		agentID:          a.defaultAgentPanelAgentID(),
		profile:          profileFromSnapshot(a.currentSnapshot()),
		cwd:              ui.NewSignal(""),
		prompt:           ui.NewSignal(""),
		transcriptScroll: ui.NewScrollState(),
	}
	panel.cwd.Set(profileDefaultCwd(panel.profile))
	a.agentPanels = append(a.agentPanels, panel)
	a.agentActivePanelID = panel.id
	a.bumpAgentPanel()
	return panel
}

func (a *App) addAgentPanelAndFocus() {
	a.addAgentPanel()
	a.agentPanelOpen.Set(true)
	a.ensureAgentCatalog()
	a.bumpAgentPanel()
}

func (a *App) defaultAgentPanelAgentID() string {
	if len(a.agentCatalog) > 0 {
		for _, agent := range a.agentCatalog {
			if agent.ID == agentPanelDefaultAgentID {
				return agent.ID
			}
		}
		return a.agentCatalog[0].ID
	}
	return agentPanelDefaultAgentID
}

func (a *App) reconcileAgentPanelSelection() {
	if len(a.agentCatalog) == 0 {
		return
	}
	hasDefault := false
	for _, agent := range a.agentCatalog {
		if agent.ID == agentPanelDefaultAgentID {
			hasDefault = true
			break
		}
	}
	for _, panel := range a.agentPanels {
		if panel == nil {
			continue
		}
		if panel.agentID == "" || (!hasDefault && panel.agentID == agentPanelDefaultAgentID) {
			panel.agentID = a.agentCatalog[0].ID
		}
	}
}

func (a *App) ensureAgentCatalog() {
	a.ensureAgentPanelState()
	if a.agentCatalogLoaded || a.agentCatalogLoading {
		return
	}
	if a.Client == nil {
		a.agentCatalogErr = a.t(i18n.AgentPanelUnavailable)
		return
	}
	a.agentCatalogLoading = true
	a.agentCatalogErr = ""
	a.bumpAgentPanel()
	client := a.Client
	go func() {
		ctx, cancel := context.WithTimeout(context.Background(), agentPanelRPCTimeout)
		defer cancel()
		var agents []agentPanelAgent
		err := client.Service(ctx, "agent", "PanelAgents", nil, &agents)
		a.post(func() {
			a.agentCatalogLoading = false
			if err != nil {
				a.agentCatalogErr = err.Error()
				a.bumpAgentPanel()
				return
			}
			acpAgents := make([]agentPanelAgent, 0, len(agents))
			for _, agent := range agents {
				if agent.ManagedCLI {
					continue
				}
				acpAgents = append(acpAgents, agent)
			}
			a.agentCatalog = acpAgents
			a.agentCatalogLoaded = true
			a.agentCatalogErr = ""
			a.reconcileAgentPanelSelection()
			a.bumpAgentPanel()
		})
	}()
}

func (a *App) agentPanelByID(panelID string) *agentPanelState {
	for _, panel := range a.agentPanels {
		if panel != nil && panel.id == panelID {
			return panel
		}
	}
	return nil
}

func (a *App) activeAgentPanel() *agentPanelState {
	return a.agentPanelByID(a.agentActivePanelID)
}

func (a *App) agentPanelForEvent(panelID string) *agentPanelState {
	panel := a.agentPanelByID(panelID)
	if panel == nil || panel.stopped {
		return nil
	}
	return panel
}

func (a *App) selectAgentPanel(panelID string) {
	if a.agentPanelByID(panelID) == nil {
		return
	}
	a.agentActivePanelID = panelID
	a.bumpAgentPanel()
}

func (a *App) agentPanelAgentInfo(agentID string) agentPanelAgent {
	for _, agent := range a.agentCatalog {
		if agent.ID == agentID {
			return agent
		}
	}
	return agentPanelAgent{ID: agentID, Name: agentID}
}

func (a *App) agentPanelErrorText(err error) string {
	if err == nil {
		return ""
	}
	if errors.Is(err, errAgentPanelUnavailable) {
		return a.t(i18n.AgentPanelUnavailable)
	}
	return err.Error()
}

func (a *App) agentServiceCall(method string, dst any, args ...any) error {
	if a == nil || a.Client == nil {
		return errAgentPanelUnavailable
	}
	ctx, cancel := context.WithTimeout(context.Background(), agentPanelRPCTimeout)
	defer cancel()
	return a.Client.Service(ctx, "agent", method, nil, dst, args...)
}

// startAgentPanelProcess starts the panel's ACP child under its profile. It is
// the only native call site for the profile-aware start RPC; the legacy
// three-argument PanelStartFor stays available for the React renderer.
func (a *App) startAgentPanelProcess(panelID, agentID, cwd, profile string) error {
	// Profiles isolate Zeta Code's agent directory. Other ACP agents manage
	// their own state, so the profile is not forwarded to them; the native
	// panel keeps the tab binding for a later Zeta Code launch.
	if strings.TrimSpace(agentID) != "zetacode" {
		profile = ""
	}
	return a.agentServiceCall("PanelStartProfileFor", nil, panelID, agentID, cwd, profile)
}

// agentPanelLaunchCommand is the canonical command behind the panel's launch
// button, or empty when the selected agent is not Zeta Code.
func agentPanelLaunchCommand(agentID, profile string) string {
	if strings.TrimSpace(agentID) != "zetacode" || launchProfileName(profile) == "" {
		return ""
	}
	return "zetacode " + launchProfileName(profile)
}

func (a *App) agentPanelStartLabel(panel *agentPanelState) string {
	if panel == nil {
		return a.t(i18n.AgentPanelStart)
	}
	if command := agentPanelLaunchCommand(panel.agentID, panel.profile); command != "" {
		return "Zeta Code " + a.profileLabel(panel.profile)
	}
	return a.t(i18n.AgentPanelStart)
}

func (a *App) agentPanelStartTooltip(panel *agentPanelState) string {
	if panel == nil {
		return ""
	}
	command := agentPanelLaunchCommand(panel.agentID, panel.profile)
	if command == "" {
		return ""
	}
	return command + "\n" + launchCommandLong(panel.profile, true)
}

// setAgentPanelProfile binds one panel to a profile. A running child always
// belongs to the old profile, so it is closed and its transcript/session are
// cleared; the next start launches a fresh child in the selected profile.
func (a *App) setAgentPanelProfile(panelID, profile string) {
	panel := a.agentPanelByID(panelID)
	if panel == nil {
		return
	}
	normalized := launchProfileName(profile)
	if panel.profile == normalized {
		return
	}
	previousRoot := profileDefaultCwd(panel.profile)
	panel.profile = normalized
	nextRoot := profileDefaultCwd(normalized)
	currentCwd := strings.TrimSpace(panel.cwd.Peek())
	if currentCwd == "" || currentCwd == previousRoot {
		panel.cwd.Set(nextRoot)
	}
	panel.errorText = ""
	panel.commands = nil
	panel.permissions = nil
	panel.messages = nil
	panel.sessionID = ""
	panel.configLive = false
	panel.statusVersion = 0
	panel.statusError = ""
	panel.stopReason = ""
	if panel.starting || panel.started || panel.stopping {
		panel.stopping = true
		a.bumpAgentPanel()
		go func() {
			_ = a.agentServiceCall("PanelCloseFor", nil, panelID)
			a.post(func() {
				p := a.agentPanelByID(panelID)
				if p == nil {
					return
				}
				p.stopping = false
				p.starting = false
				p.started = false
				p.stopped = true
				p.status = "stopped"
				a.bumpAgentPanel()
			})
		}()
		return
	}
	panel.stopped = true
	panel.status = "stopped"
	a.bumpAgentPanel()
}

// selectAgentForPanel updates one panel's selected agent. When that panel
// already has an active session, the new agent starts its own session on the
// same panel ID; other panels are untouched.
func (a *App) selectAgentForPanel(panelID, agentID string) {
	panel := a.agentPanelByID(panelID)
	if panel == nil || strings.TrimSpace(agentID) == "" || panel.agentID == agentID {
		return
	}
	panel.agentID = agentID
	panel.errorText = ""
	if panel.starting {
		// The in-flight start captured the previous agent; the start
		// completion restarts with the new selection.
		a.bumpAgentPanel()
		return
	}
	if panel.started {
		a.startAgentPanel(panelID)
		return
	}
	a.bumpAgentPanel()
}

func (a *App) startAgentPanel(panelID string) {
	panel := a.agentPanelByID(panelID)
	if panel == nil || panel.starting || panel.stopping {
		return
	}
	agentID := strings.TrimSpace(panel.agentID)
	if agentID == "" {
		agentID = a.defaultAgentPanelAgentID()
		panel.agentID = agentID
	}
	cwd := strings.TrimSpace(panel.cwd.Peek())
	profile := launchProfileName(panel.profile)
	if cwd == "" {
		cwd = profileDefaultCwd(profile)
	}
	if !panel.started {
		panel.statusVersion = 0
	}
	panel.starting = true
	panel.stopped = false
	panel.errorText = ""
	panel.status = "starting"
	panel.statusError = ""
	panel.sessionID = ""
	panel.stopReason = ""
	panel.configLive = false
	panel.commands = nil
	panel.messages = nil
	panel.permissions = nil
	a.bumpAgentPanel()
	go func() {
		err := a.startAgentPanelProcess(panelID, agentID, cwd, profile)
		if err != nil {
			a.post(func() {
				p := a.agentPanelByID(panelID)
				if p == nil {
					return
				}
				p.starting = false
				p.started = false
				p.status = "error"
				p.errorText = a.agentPanelErrorText(err)
				a.bumpAgentPanel()
			})
			return
		}
		snap := a.agentPanelStartSnapshot(panelID)
		a.post(func() {
			p := a.agentPanelByID(panelID)
			if p == nil {
				go func() { _ = a.agentServiceCall("PanelCloseFor", nil, panelID) }()
				return
			}
			if p.stopping {
				return
			}
			p.starting = false
			if p.profile != profile {
				// The profile changed while this start was in flight. The child
				// was started in the old profile; never adopt its session.
				a.startAgentPanel(panelID)
				return
			}
			p.started = true
			applyAgentPanelStartSnapshot(p, snap)
			if p.status == "" || p.status == "starting" {
				p.status = "idle"
			}
			if p.agentID != agentID {
				// The picker changed while this start was in flight; restart
				// once with the newly selected agent.
				a.startAgentPanel(panelID)
				return
			}
			a.bumpAgentPanel()
		})
	}()
}

func (a *App) agentPanelStartSnapshot(panelID string) agentPanelStartSnapshot {
	var snap agentPanelStartSnapshot
	if err := a.agentServiceCall("PanelStatusFor", &snap.status, panelID); err == nil {
		snap.hasStatus = true
	}
	if err := a.agentServiceCall("PanelConfigFor", &snap.config, panelID); err == nil {
		snap.hasConfig = true
	}
	if err := a.agentServiceCall("PanelPendingPermissionsFor", &snap.pending, panelID); err == nil {
		snap.hasPending = true
	}
	return snap
}

func applyAgentPanelStartSnapshot(panel *agentPanelState, snap agentPanelStartSnapshot) {
	if snap.hasStatus && strings.TrimSpace(snap.status.Status) != "" {
		applyAgentPanelStatus(panel, snap.status)
	}
	if snap.hasConfig && !panel.configLive {
		applyAgentPanelConfig(panel, snap.config)
	}
	if snap.hasPending {
		for _, perm := range snap.pending {
			applyAgentPanelPermission(panel, perm)
		}
	}
}

// stopAgentPanel closes the panel's backend ACP session while keeping the
// native panel tab (and its transcript) around for a later start.
func (a *App) stopAgentPanel(panelID string) {
	panel := a.agentPanelByID(panelID)
	if panel == nil || panel.stopping {
		return
	}
	panel.stopping = true
	panel.errorText = ""
	a.bumpAgentPanel()
	go func() {
		err := a.agentServiceCall("PanelCloseFor", nil, panelID)
		a.post(func() {
			p := a.agentPanelByID(panelID)
			if p == nil {
				return
			}
			p.stopping = false
			p.starting = false
			p.started = false
			p.stopped = true
			p.status = "stopped"
			p.statusVersion = 0
			p.statusError = ""
			p.stopReason = ""
			p.sessionID = ""
			p.commands = nil
			p.permissions = nil
			if err != nil {
				p.status = "error"
				p.errorText = a.agentPanelErrorText(err)
			}
			a.bumpAgentPanel()
		})
	}()
}

// closeAgentPanel removes one native panel, selects a neighbour when it was
// active, and closes its backend session through PanelCloseFor.
func (a *App) closeAgentPanel(panelID string) {
	a.ensureAgentPanelState()
	index := -1
	for i, panel := range a.agentPanels {
		if panel != nil && panel.id == panelID {
			index = i
			break
		}
	}
	if index < 0 {
		return
	}
	panel := a.agentPanels[index]
	// A starting panel's completion owns the cleanup close when its panel was
	// removed in flight; a stopping panel already sent PanelCloseFor. Sending
	// another close here races with that completion and duplicates the RPC.
	closeBackend := panel == nil || (!panel.starting && !panel.stopping)
	a.agentPanels = append(a.agentPanels[:index], a.agentPanels[index+1:]...)
	if a.agentActivePanelID == panelID {
		switch {
		case len(a.agentPanels) == 0:
			a.agentActivePanelID = ""
		case index >= len(a.agentPanels):
			a.agentActivePanelID = a.agentPanels[len(a.agentPanels)-1].id
		default:
			a.agentActivePanelID = a.agentPanels[index].id
		}
	}
	if len(a.agentPanels) == 0 {
		a.agentPanelOpen.Set(false)
	}
	a.bumpAgentPanel()
	if closeBackend {
		go func() {
			if err := a.agentServiceCall("PanelCloseFor", nil, panelID); err != nil {
				a.post(func() {
					if a.Error != nil {
						a.Error.Set(a.agentPanelErrorText(err))
					}
				})
			}
		}()
	}
}

func (a *App) closeActiveAgentPanel() {
	if a.agentActivePanelID != "" {
		a.closeAgentPanel(a.agentActivePanelID)
	}
}

// sendAgentPrompt appends the user turn locally and sends the prompt through
// PanelPromptFor. An idle panel starts its selected agent first so the prompt
// never falls back to the legacy singleton session.
func (a *App) sendAgentPrompt(panelID string) {
	panel := a.agentPanelByID(panelID)
	if panel == nil {
		return
	}
	text := strings.TrimSpace(panel.prompt.Peek())
	if text == "" {
		return
	}
	agentID := strings.TrimSpace(panel.agentID)
	if agentID == "" {
		agentID = a.defaultAgentPanelAgentID()
		panel.agentID = agentID
	}
	cwd := strings.TrimSpace(panel.cwd.Peek())
	profile := launchProfileName(panel.profile)
	if cwd == "" {
		cwd = profileDefaultCwd(profile)
	}
	needStart := !panel.started && !panel.starting
	if needStart {
		panel.statusVersion = 0
		panel.starting = true
		panel.stopped = false
		panel.status = "starting"
		panel.configLive = false
		panel.commands = nil
		panel.permissions = nil
	}
	panel.prompt.Set("")
	panel.errorText = ""
	panel.messages = append(panel.messages,
		agentPanelMessage{Role: "user", Text: text},
		agentPanelMessage{Role: "assistant"},
	)
	a.bumpAgentPanel()
	if !needStart {
		a.dispatchAgentPrompt(panelID, text)
		return
	}
	go func() {
		if err := a.startAgentPanelProcess(panelID, agentID, cwd, profile); err != nil {
			a.post(func() {
				p := a.agentPanelByID(panelID)
				if p == nil {
					return
				}
				p.starting = false
				p.started = false
				p.status = "error"
				p.errorText = a.agentPanelErrorText(err)
				a.bumpAgentPanel()
			})
			return
		}
		snap := a.agentPanelStartSnapshot(panelID)
		a.post(func() {
			p := a.agentPanelByID(panelID)
			if p == nil {
				return
			}
			p.starting = false
			p.started = true
			applyAgentPanelStartSnapshot(p, snap)
			if p.status == "" || p.status == "starting" {
				p.status = "idle"
			}
			a.bumpAgentPanel()
			a.dispatchAgentPrompt(panelID, text)
		})
	}()
}

func (a *App) dispatchAgentPrompt(panelID, text string) {
	go func() {
		err := a.agentServiceCall("PanelPromptFor", nil, panelID, text)
		a.post(func() {
			p := a.agentPanelByID(panelID)
			if p == nil {
				return
			}
			if err != nil {
				p.errorText = a.agentPanelErrorText(err)
				a.bumpAgentPanel()
				return
			}
			if p.status == "" || p.status == "idle" || p.status == "stopped" {
				p.status = "running"
			}
			a.bumpAgentPanel()
		})
	}()
}

func (a *App) cancelAgentPanel(panelID string) {
	panel := a.agentPanelByID(panelID)
	if panel == nil {
		return
	}
	panel.errorText = ""
	go func() {
		err := a.agentServiceCall("PanelCancelFor", nil, panelID)
		a.post(func() {
			p := a.agentPanelByID(panelID)
			if p == nil {
				return
			}
			if err != nil {
				p.errorText = a.agentPanelErrorText(err)
			}
			a.bumpAgentPanel()
		})
	}()
}

// respondAgentPanelPermission maps the native Allow once/Always/Deny controls
// to the permission option advertised by the agent and answers through
// PanelRespondPermissionFor.
func (a *App) respondAgentPanelPermission(panelID, requestID, kind string) {
	panel := a.agentPanelByID(panelID)
	if panel == nil {
		return
	}
	var perm *agentPanelPermission
	for _, candidate := range panel.permissions {
		if candidate != nil && candidate.RequestID == requestID {
			perm = candidate
			break
		}
	}
	if perm == nil {
		return
	}
	optionID := pickAgentPanelPermissionOption(perm.Options, kind)
	toolCallID := perm.ToolCall.ToolCallID
	panel.errorText = ""
	a.bumpAgentPanel()
	go func() {
		err := a.agentServiceCall("PanelRespondPermissionFor", nil, panelID, requestID, optionID)
		a.post(func() {
			p := a.agentPanelByID(panelID)
			if p == nil {
				return
			}
			if err != nil {
				p.errorText = a.agentPanelErrorText(err)
				a.bumpAgentPanel()
				return
			}
			removeAgentPanelPermission(p, requestID)
			approval := "user-approved"
			if kind == "reject_once" || kind == "reject_always" || optionID == "" {
				approval = "user-denied"
			}
			markAgentPanelToolApproval(p, toolCallID, approval)
			a.bumpAgentPanel()
		})
	}()
}

func pickAgentPanelPermissionOption(options []agentPanelPermissionOption, kind string) string {
	if len(options) == 0 {
		return ""
	}
	exact := kind
	fallback := ""
	prefix := "allow"
	switch kind {
	case "allow_once":
		fallback = "allow_always"
	case "allow_always":
		fallback = "allow_once"
	case "reject_once":
		prefix = "reject"
		fallback = "reject_always"
	case "reject_always":
		prefix = "reject"
		fallback = "reject_once"
	default:
		return ""
	}
	for _, option := range options {
		if option.Kind == exact {
			return option.OptionID
		}
	}
	for _, option := range options {
		if fallback != "" && option.Kind == fallback {
			return option.OptionID
		}
	}
	for _, option := range options {
		if strings.HasPrefix(option.Kind, prefix) {
			return option.OptionID
		}
	}
	if prefix == "allow" {
		return options[0].OptionID
	}
	return ""
}

func removeAgentPanelPermission(panel *agentPanelState, requestID string) {
	if panel == nil || requestID == "" {
		return
	}
	filtered := panel.permissions[:0]
	for _, perm := range panel.permissions {
		if perm != nil && perm.RequestID != requestID {
			filtered = append(filtered, perm)
		}
	}
	panel.permissions = filtered
}

// handleAgentEvent routes one wavesrv agent event to the native panel named
// by its per-panel scope. Events from the legacy singleton scope are ignored.
func (a *App) handleAgentEvent(ev wavesrv.WaveEvent) {
	panelID := agentPanelIDFromScopes(ev.Scopes)
	if panelID == "" {
		return
	}
	switch ev.Event {
	case "agent:update":
		var data struct {
			SessionID string          `json:"sessionid"`
			Update    json.RawMessage `json:"update"`
		}
		if !decodeAgentPanelEvent(ev.Data, &data) {
			return
		}
		a.post(func() { a.applyAgentPanelUpdate(panelID, data.SessionID, data.Update) })
	case "agent:status":
		var data agentPanelStatusData
		if !decodeAgentPanelEvent(ev.Data, &data) {
			return
		}
		a.post(func() {
			panel := a.agentPanelForEvent(panelID)
			if panel == nil {
				return
			}
			applyAgentPanelStatus(panel, data)
			a.bumpAgentPanel()
		})
	case "agent:config":
		var data agentPanelConfigData
		if !decodeAgentPanelEvent(ev.Data, &data) {
			return
		}
		a.post(func() {
			panel := a.agentPanelForEvent(panelID)
			if panel == nil {
				return
			}
			applyAgentPanelConfig(panel, data)
			panel.configLive = true
			a.bumpAgentPanel()
		})
	case "agent:permission":
		var data agentPanelPermission
		if !decodeAgentPanelEvent(ev.Data, &data) {
			return
		}
		a.post(func() {
			panel := a.agentPanelForEvent(panelID)
			if panel == nil {
				return
			}
			applyAgentPanelPermission(panel, data)
			a.bumpAgentPanel()
		})
	case "agent:permissiondone":
		var data struct {
			RequestID string `json:"requestid"`
			OptionID  string `json:"optionid"`
			Cancelled bool   `json:"cancelled"`
		}
		if !decodeAgentPanelEvent(ev.Data, &data) {
			return
		}
		a.post(func() {
			panel := a.agentPanelForEvent(panelID)
			if panel == nil {
				return
			}
			applyAgentPanelPermissionDone(panel, data.RequestID, data.Cancelled)
			a.bumpAgentPanel()
		})
	}
}

func agentPanelIDFromScopes(scopes []string) string {
	for _, scope := range scopes {
		if !strings.HasPrefix(scope, agentPanelEventScopePrefix) {
			continue
		}
		panelID := strings.TrimPrefix(scope, agentPanelEventScopePrefix)
		if panelID == "" || strings.ContainsAny(panelID, "*") {
			continue
		}
		return panelID
	}
	return ""
}

func decodeAgentPanelEvent(data any, dst any) bool {
	if data == nil {
		return false
	}
	raw, err := json.Marshal(data)
	if err != nil {
		return false
	}
	return json.Unmarshal(raw, dst) == nil
}

func (a *App) applyAgentPanelUpdate(panelID, sessionID string, raw json.RawMessage) {
	panel := a.agentPanelForEvent(panelID)
	if panel == nil || len(raw) == 0 {
		return
	}
	var update struct {
		SessionUpdate     string          `json:"sessionUpdate"`
		Content           json.RawMessage `json:"content"`
		ToolCallID        string          `json:"toolCallId"`
		Title             string          `json:"title"`
		Name              string          `json:"name"`
		Kind              string          `json:"kind"`
		Status            string          `json:"status"`
		AvailableCommands json.RawMessage `json:"availableCommands"`
	}
	if err := json.Unmarshal(raw, &update); err != nil {
		return
	}
	if sessionID != "" && panel.sessionID == "" {
		panel.sessionID = sessionID
	}
	switch update.SessionUpdate {
	case "agent_message_chunk":
		text := agentPanelContentText(update.Content)
		if text == "" {
			return
		}
		message := ensureAgentPanelAssistantMessage(panel)
		message.Text += text
		a.bumpAgentPanel()
	case "agent_thought_chunk":
		text := agentPanelContentText(update.Content)
		if text == "" {
			return
		}
		message := ensureAgentPanelAssistantMessage(panel)
		message.Thought += text
		a.bumpAgentPanel()
	case "tool_call", "tool_call_update":
		if strings.TrimSpace(update.ToolCallID) == "" {
			return
		}
		message := ensureAgentPanelAssistantMessage(panel)
		tool := ensureAgentPanelTool(message, update.ToolCallID)
		if update.Title != "" {
			tool.Title = update.Title
		}
		if update.Name != "" {
			tool.Name = update.Name
		}
		if update.Kind != "" {
			tool.Kind = update.Kind
		}
		if update.Status != "" {
			tool.Status = update.Status
		}
		a.bumpAgentPanel()
	case "available_commands_update":
		panel.commands = parseAgentPanelCommands(update.AvailableCommands)
		panel.configLive = true
		a.bumpAgentPanel()
	}
}

func agentPanelContentText(raw json.RawMessage) string {
	if len(raw) == 0 {
		return ""
	}
	var content struct {
		Type string `json:"type"`
		Text string `json:"text"`
	}
	if err := json.Unmarshal(raw, &content); err != nil {
		return ""
	}
	if content.Type != "text" {
		return ""
	}
	return content.Text
}

func ensureAgentPanelAssistantMessage(panel *agentPanelState) *agentPanelMessage {
	if len(panel.messages) > 0 {
		last := &panel.messages[len(panel.messages)-1]
		if last.Role == "assistant" {
			return last
		}
	}
	panel.messages = append(panel.messages, agentPanelMessage{Role: "assistant"})
	return &panel.messages[len(panel.messages)-1]
}

func ensureAgentPanelTool(message *agentPanelMessage, toolCallID string) *agentPanelTool {
	for _, tool := range message.Tools {
		if tool.ToolCallID == toolCallID {
			return tool
		}
	}
	tool := &agentPanelTool{ToolCallID: toolCallID, Status: "pending"}
	message.Tools = append(message.Tools, tool)
	return tool
}

func applyAgentPanelStatus(panel *agentPanelState, data agentPanelStatusData) {
	if data.Version != 0 && data.Version < panel.statusVersion {
		return
	}
	if data.Version > panel.statusVersion {
		panel.statusVersion = data.Version
	}
	if data.SessionID != "" {
		panel.sessionID = data.SessionID
	}
	if data.Status != "" {
		panel.status = data.Status
		if data.Status == "starting" {
			panel.starting = true
		} else {
			panel.starting = false
		}
		if data.Status == "stopped" {
			panel.started = false
		}
		if data.Status == "idle" || data.Status == "running" || data.Status == "waiting_permission" {
			panel.started = true
		}
	}
	panel.stopReason = data.StopReason
	panel.statusError = data.Error
	if data.Status == "error" && data.Error != "" {
		panel.errorText = data.Error
	}
}

func applyAgentPanelConfig(panel *agentPanelState, cfg agentPanelConfigData) {
	if panel == nil {
		return
	}
	if cfg.SessionID != "" {
		panel.sessionID = cfg.SessionID
	}
	panel.commands = parseAgentPanelCommands(cfg.AvailableCommands)
}

func parseAgentPanelCommands(value any) []agentPanelCommand {
	if value == nil {
		return nil
	}
	raw, err := json.Marshal(value)
	if err != nil {
		return nil
	}
	var parsed []agentPanelCommand
	if err := json.Unmarshal(raw, &parsed); err != nil {
		return nil
	}
	out := make([]agentPanelCommand, 0, len(parsed))
	for _, cmd := range parsed {
		name := strings.TrimSpace(cmd.Name)
		if name == "" {
			continue
		}
		out = append(out, agentPanelCommand{
			Name:        name,
			Description: strings.TrimSpace(cmd.Description),
			Input:       cmd.Input,
		})
	}
	if len(out) == 0 {
		return nil
	}
	return out
}

func applyAgentPanelPermission(panel *agentPanelState, perm agentPanelPermission) {
	if panel == nil || strings.TrimSpace(perm.RequestID) == "" {
		return
	}
	copied := perm
	for i, existing := range panel.permissions {
		if existing != nil && existing.RequestID == perm.RequestID {
			panel.permissions[i] = &copied
			markAgentPanelToolApproval(panel, perm.ToolCall.ToolCallID, "needs-approval")
			return
		}
	}
	panel.permissions = append(panel.permissions, &copied)
	markAgentPanelToolApproval(panel, perm.ToolCall.ToolCallID, "needs-approval")
}

func applyAgentPanelPermissionDone(panel *agentPanelState, requestID string, cancelled bool) {
	if panel == nil || requestID == "" {
		return
	}
	toolCallID := ""
	for _, perm := range panel.permissions {
		if perm != nil && perm.RequestID == requestID {
			toolCallID = perm.ToolCall.ToolCallID
			break
		}
	}
	removeAgentPanelPermission(panel, requestID)
	if toolCallID != "" {
		approval := "user-approved"
		if cancelled {
			approval = "user-denied"
		}
		markAgentPanelToolApproval(panel, toolCallID, approval)
	}
}

func markAgentPanelToolApproval(panel *agentPanelState, toolCallID, approval string) {
	if panel == nil || strings.TrimSpace(toolCallID) == "" {
		return
	}
	for i := len(panel.messages) - 1; i >= 0; i-- {
		message := &panel.messages[i]
		if message.Role != "assistant" {
			continue
		}
		for _, tool := range message.Tools {
			if tool.ToolCallID == toolCallID {
				tool.Approval = approval
				return
			}
		}
	}
}
