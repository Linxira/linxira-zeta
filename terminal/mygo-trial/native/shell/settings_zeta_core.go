// SPDX-License-Identifier: Apache-2.0

package shell

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"

	"github.com/egoist/mygo"
	s "github.com/egoist/mygo/style"
	"github.com/egoist/mygo/ui"

	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/i18n"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/theme"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/widgets"
)

// Zeta Code core settings reuse the running local `zetacode serve` HTTP API.
// Terminal stays standalone-first (ADR-0139): these pages only probe the
// registered loopback server and never start a host, bind IM ports or create
// 2FA state on their own. Every mutation goes through the existing gateway
// routes and only after a direct user action.
const (
	zetaSectionServer   = "server"
	zetaSection2FA      = "2fa"
	zetaSectionChannels = "channels"

	zetaCoreTimeout  = 10 * time.Second
	zetaMaxErrRunes  = 320
	zetaChannelIDLen = 32
)

// openZetaCorePageURL opens an existing scoped page after an explicit click and
// only for a loopback URL advertised by the running server. Tests replace it so
// no external browser is launched during go test.
var openZetaCorePageURL = func(raw string) error {
	if !ui.SafeToOpen(raw) {
		return errors.New("page URL is not safe to open")
	}
	return mygo.Shell.OpenExternal(raw)
}

type zetaCoreSettingsState struct {
	server  zetaServerSettingsState
	twoFA   zetaTwoFASettingsState
	im      zetaIMSettingsState
	pageErr string
}

type zetaServerSettingsState struct {
	loading bool
	loaded  bool
	offline bool
	err     string

	identity     serveIdentity
	webConfig    zetaWebConfigSafe
	webConfigErr string

	settingsErr            string
	backendEnabledFound    bool
	backendEnabled         bool
	backendEnabledSignal   *ui.Signal[bool]
	backendWorkspaceFound  bool
	backendWorkspace       string
	backendWorkspaceSignal *ui.Signal[string]

	busy      string
	actionErr string
	notice    string
}

type zetaWebConfigSafe struct {
	Remote struct {
		Host           string `json:"host"`
		PublicURL      string `json:"publicUrl"`
		AllowPlainHTTP bool   `json:"allowPlainHttp"`
		TLS            struct {
			Enabled bool `json:"enabled"`
		} `json:"tls"`
	} `json:"remote"`
}

type zetaTwoFASettingsState struct {
	loading bool
	loaded  bool
	offline bool
	err     string

	status         zetaTwoFAStatus
	requiredSignal *ui.Signal[bool]
	confirmCode    *ui.Signal[string]
	enroll         *zetaTwoFAEnroll

	busy           string
	actionErr      string
	notice         string
	confirmDisable bool
}

type zetaTwoFAStatus struct {
	Enrolled               bool   `json:"enrolled"`
	Required               bool   `json:"required"`
	Pending                bool   `json:"pending"`
	EnrolledAt             string `json:"enrolledAt"`
	RecoveryCodesRemaining int    `json:"recoveryCodesRemaining"`
	Verified               bool   `json:"verified"`
	VerifiedUntil          string `json:"verifiedUntil"`
}

type zetaTwoFAEnroll struct {
	Secret        string   `json:"secret"`
	OtpauthURL    string   `json:"otpauthUrl"`
	QrSvg         string   `json:"qrSvg"`
	RecoveryCodes []string `json:"recoveryCodes"`
	ExpiresAt     string   `json:"expiresAt"`
}

type zetaIMSettingsState struct {
	loading bool
	loaded  bool
	offline bool
	err     string

	instances     []zetaChannelInstance
	statuses      []zetaChannelStatus
	agents        []zetaIMAgent
	bindings      []zetaIMBinding
	conversations []zetaIMConversation

	busy      string
	actionErr string
	notice    string
}

type zetaChannelInstance struct {
	ID           string `json:"id"`
	Platform     string `json:"platform"`
	Label        string `json:"label"`
	Note         string `json:"note"`
	Enabled      bool   `json:"enabled"`
	AgentProfile string `json:"agentProfile"`
}

type zetaChannelStatus struct {
	ID                string `json:"id"`
	Platform          string `json:"platform"`
	Label             string `json:"label"`
	Enabled           bool   `json:"enabled"`
	Configured        bool   `json:"configured"`
	Running           bool   `json:"running"`
	State             string `json:"state"`
	Detail            string `json:"detail"`
	LastError         string `json:"lastError"`
	AgentProfileID    string `json:"agentProfileId"`
	AgentProfileLabel string `json:"agentProfileLabel"`
	TargetDisplay     string `json:"targetDisplay"`
	TargetAvailable   bool   `json:"targetAvailable"`
	TargetReason      string `json:"targetReason"`
	BoundPeers        int    `json:"boundPeers"`
	QRPending         bool   `json:"qrPending"`
}

type zetaIMModel struct {
	Provider string `json:"provider"`
	Model    string `json:"model"`
}

type zetaIMTarget struct {
	Key       string `json:"key"`
	TargetKey string `json:"targetKey"`
	Display   string `json:"display"`
	Available bool   `json:"available"`
	Reason    string `json:"reason"`
}

type zetaIMAgent struct {
	ID       string       `json:"id"`
	Label    string       `json:"label"`
	Model    *zetaIMModel `json:"model"`
	Location struct {
		Workspace string `json:"workspace"`
	} `json:"location"`
	TargetKey       string `json:"-"`
	TargetDisplay   string `json:"-"`
	TargetAvailable bool   `json:"-"`
	TargetReason    string `json:"-"`
}

type zetaIMBinding struct {
	ID                    string       `json:"id"`
	InstanceID            string       `json:"instanceId"`
	ChatID                string       `json:"chatId"`
	ThreadID              string       `json:"threadId"`
	UserID                string       `json:"userId"`
	AgentProfileID        string       `json:"agentProfileId"`
	AgentProfileLabel     string       `json:"agentProfileLabel"`
	SessionID             string       `json:"sessionId"`
	Room                  string       `json:"room"`
	RoomDisplay           string       `json:"roomDisplay"`
	Role                  string       `json:"role"`
	Model                 *zetaIMModel `json:"model"`
	NeedsReview           bool         `json:"needsReview"`
	NeedsReviewReason     string       `json:"needsReviewReason"`
	TargetDisplay         string       `json:"targetDisplay"`
	TargetAvailable       bool         `json:"targetAvailable"`
	TargetReason          string       `json:"targetReason"`
	TargetKey             string       `json:"targetKey"`
	ConversationName      string       `json:"conversationName"`
	ConversationEntrances int          `json:"conversationEntrances"`
	ConversationShared    bool         `json:"conversationShared"`
}

type zetaIMConversation struct {
	ID                string       `json:"id"`
	Name              string       `json:"name"`
	Kind              string       `json:"kind"`
	Attached          bool         `json:"attached"`
	Shared            bool         `json:"shared"`
	Entrances         int          `json:"entrances"`
	WorkspaceDisplay  string       `json:"workspaceDisplay"`
	TargetKey         string       `json:"targetKey"`
	TargetDisplay     string       `json:"targetDisplay"`
	TargetAvailable   bool         `json:"targetAvailable"`
	AgentProfileID    string       `json:"agentProfileId"`
	AgentProfileLabel string       `json:"agentProfileLabel"`
	Model             *zetaIMModel `json:"model"`
	AgentKind         string       `json:"agentKind"`
	LongTerm          bool         `json:"longTerm"`
	Available         bool         `json:"available"`
	Reason            string       `json:"reason"`
}

type zetaIMSnapshot struct {
	Instances     []zetaChannelInstance
	Statuses      []zetaChannelStatus
	Agents        []zetaIMAgent
	Bindings      []zetaIMBinding
	Conversations []zetaIMConversation
}

type zetaSettingsPanel struct {
	Settings []struct {
		Path  string `json:"path"`
		Type  string `json:"type"`
		Value any    `json:"value"`
	} `json:"settings"`
}

func (p zetaSettingsPanel) boolEntry(path string) (bool, bool) {
	for _, entry := range p.Settings {
		if entry.Path != path {
			continue
		}
		if value, ok := entry.Value.(bool); ok {
			return value, true
		}
	}
	return false, false
}

func (p zetaSettingsPanel) stringEntry(path string) (string, bool) {
	for _, entry := range p.Settings {
		if entry.Path != path {
			continue
		}
		if value, ok := entry.Value.(string); ok {
			return value, true
		}
	}
	return "", false
}

func newZetaCoreSettingsState() *zetaCoreSettingsState {
	return &zetaCoreSettingsState{
		server: zetaServerSettingsState{
			backendEnabledSignal:   ui.NewSignal(false),
			backendWorkspaceSignal: ui.NewSignal(""),
		},
		twoFA: zetaTwoFASettingsState{
			requiredSignal: ui.NewSignal(false),
			confirmCode:    ui.NewSignal(""),
		},
	}
}

func (a *App) ensureZetaCoreState(st *settingsState) *zetaCoreSettingsState {
	if st == nil {
		return nil
	}
	if st.zetaCore == nil {
		st.zetaCore = newZetaCoreSettingsState()
	}
	z := st.zetaCore
	if z.server.backendEnabledSignal == nil {
		z.server.backendEnabledSignal = ui.NewSignal(z.server.backendEnabled)
	}
	if z.server.backendWorkspaceSignal == nil {
		z.server.backendWorkspaceSignal = ui.NewSignal(z.server.backendWorkspace)
	}
	if z.twoFA.requiredSignal == nil {
		z.twoFA.requiredSignal = ui.NewSignal(z.twoFA.status.Required)
	}
	if z.twoFA.confirmCode == nil {
		z.twoFA.confirmCode = ui.NewSignal("")
	}
	return z
}

func (z *zetaCoreSettingsState) clearTwoFATransient() {
	if z == nil {
		return
	}
	z.twoFA.enroll = nil
	z.twoFA.confirmDisable = false
	if z.twoFA.confirmCode != nil {
		z.twoFA.confirmCode.Set("")
	}
}

func (a *App) zetaErrText(err error) string {
	if err == nil {
		return ""
	}
	text := strings.Map(func(r rune) rune {
		switch {
		case r == 0x7f:
			return ' '
		case r < 0x20:
			return ' '
		default:
			return r
		}
	}, err.Error())
	text = strings.Join(strings.Fields(text), " ")
	runes := []rune(text)
	if len(runes) > zetaMaxErrRunes {
		text = string(runes[:zetaMaxErrRunes])
	}
	if text == "" {
		return a.t(i18n.SettingsZetaUnknownError)
	}
	return text
}

func zetaEndpointErr(path string, err error) error {
	if err == nil || errors.Is(err, errServeOffline) {
		return err
	}
	return fmt.Errorf("%s: %w", path, err)
}

func (a *App) zetaLoadOffline(err error) bool {
	return errors.Is(err, errServeOffline) || !a.serveOnline()
}

func (a *App) ensureZetaSectionLoaded(st *settingsState, section string) {
	z := a.ensureZetaCoreState(st)
	if z == nil {
		return
	}
	switch section {
	case zetaSectionServer:
		if !z.server.loading && !z.server.loaded {
			z.server.loading = true
			go a.loadZetaServerAsync(st)
		}
	case zetaSection2FA:
		if !z.twoFA.loading && !z.twoFA.loaded {
			z.twoFA.loading = true
			go a.loadZeta2FAAsync(st)
		}
	case zetaSectionChannels:
		if !z.im.loading && !z.im.loaded {
			z.im.loading = true
			go a.loadZetaIMAsync(st)
		}
	}
}

func (a *App) reloadLoadedZetaCoreSections(st *settingsState) {
	if st == nil || st.zetaCore == nil {
		return
	}
	z := st.zetaCore
	z.pageErr = ""
	if z.server.loaded {
		a.reloadZetaServer(st)
	}
	if z.twoFA.loaded {
		a.reloadZeta2FA(st)
	}
	if z.im.loaded {
		a.reloadZetaIM(st)
	}
}

func (a *App) reloadZetaServer(st *settingsState) {
	z := a.ensureZetaCoreState(st)
	if z == nil || z.server.loading {
		return
	}
	srv := &z.server
	srv.loading = true
	srv.err = ""
	srv.offline = false
	srv.actionErr = ""
	srv.notice = ""
	a.bumpSettingsRev()
	go a.loadZetaServerAsync(st)
}

func (a *App) loadZetaServerAsync(st *settingsState) {
	z := a.ensureZetaCoreState(st)
	if z == nil {
		return
	}
	srv := &z.server
	ctx, cancel := context.WithTimeout(context.Background(), zetaCoreTimeout)
	defer cancel()

	var identity serveIdentity
	if err := a.serveAPIGet(ctx, "/api/server/identity", &identity); err != nil {
		wrapped := zetaEndpointErr("/api/server/identity", err)
		offline := a.zetaLoadOffline(wrapped)
		a.post(func() {
			srv.loading = false
			srv.loaded = true
			srv.offline = offline
			if offline {
				srv.err = ""
			} else {
				srv.err = a.tf(i18n.SettingsZetaLoadFailed, a.zetaErrText(wrapped))
			}
			a.bumpSettingsRev()
		})
		return
	}

	var web zetaWebConfigSafe
	webErr := a.serveAPIGet(ctx, "/api/web-config", &web)

	var panel zetaSettingsPanel
	settingsErr := a.serveAPIGet(ctx, "/api/settings", &panel)

	a.post(func() {
		srv.loading = false
		srv.loaded = true
		srv.offline = false
		srv.err = ""
		srv.identity = identity
		if webErr != nil {
			srv.webConfig = zetaWebConfigSafe{}
			srv.webConfigErr = a.tf(i18n.SettingsZetaLoadFailed, a.zetaErrText(zetaEndpointErr("/api/web-config", webErr)))
		} else {
			srv.webConfig = web
			srv.webConfigErr = ""
		}
		if settingsErr != nil {
			srv.settingsErr = a.tf(i18n.SettingsZetaLoadFailed, a.zetaErrText(zetaEndpointErr("/api/settings", settingsErr)))
			srv.backendEnabledFound = false
			srv.backendWorkspaceFound = false
		} else {
			srv.settingsErr = ""
			enabled, ok := panel.boolEntry("backend.enabled")
			srv.backendEnabledFound = ok
			if ok {
				srv.backendEnabled = enabled
				srv.backendEnabledSignal.Set(enabled)
			}
			workspace, wok := panel.stringEntry("backend.workspace")
			srv.backendWorkspaceFound = wok
			if wok {
				srv.backendWorkspace = workspace
				srv.backendWorkspaceSignal.Set(workspace)
			}
		}
		a.bumpSettingsRev()
	})
}

func (a *App) reloadZeta2FA(st *settingsState) {
	z := a.ensureZetaCoreState(st)
	if z == nil || z.twoFA.loading || z.twoFA.busy != "" {
		return
	}
	f := &z.twoFA
	f.loading = true
	f.err = ""
	f.offline = false
	f.actionErr = ""
	f.notice = ""
	z.clearTwoFATransient()
	a.bumpSettingsRev()
	go a.loadZeta2FAAsync(st)
}

func (a *App) loadZeta2FAAsync(st *settingsState) {
	z := a.ensureZetaCoreState(st)
	if z == nil {
		return
	}
	f := &z.twoFA
	ctx, cancel := context.WithTimeout(context.Background(), zetaCoreTimeout)
	defer cancel()
	var status zetaTwoFAStatus
	err := a.serveAPIGet(ctx, "/api/auth/2fa", &status)
	if err != nil {
		wrapped := zetaEndpointErr("/api/auth/2fa", err)
		offline := a.zetaLoadOffline(wrapped)
		a.post(func() {
			f.loading = false
			f.loaded = true
			f.offline = offline
			if offline {
				f.err = ""
			} else {
				f.err = a.tf(i18n.SettingsZetaLoadFailed, a.zetaErrText(wrapped))
			}
			a.bumpSettingsRev()
		})
		return
	}
	a.post(func() {
		f.loading = false
		f.loaded = true
		f.offline = false
		f.err = ""
		f.status = status
		f.requiredSignal.Set(status.Required)
		a.bumpSettingsRev()
	})
}

func (a *App) reloadZetaIM(st *settingsState) {
	z := a.ensureZetaCoreState(st)
	if z == nil || z.im.loading || z.im.busy != "" {
		return
	}
	im := &z.im
	im.loading = true
	im.err = ""
	im.offline = false
	im.actionErr = ""
	im.notice = ""
	a.bumpSettingsRev()
	go a.loadZetaIMAsync(st)
}

func (a *App) loadZetaIMAsync(st *settingsState) {
	z := a.ensureZetaCoreState(st)
	if z == nil {
		return
	}
	im := &z.im
	ctx, cancel := context.WithTimeout(context.Background(), zetaCoreTimeout)
	defer cancel()
	snapshot, err := a.fetchZetaIMSnapshot(ctx)
	if err != nil {
		offline := a.zetaLoadOffline(err)
		a.post(func() {
			im.loading = false
			im.loaded = true
			im.offline = offline
			if offline {
				im.err = ""
			} else {
				im.err = a.tf(i18n.SettingsZetaLoadFailed, a.zetaErrText(err))
			}
			a.bumpSettingsRev()
		})
		return
	}
	a.post(func() {
		im.loading = false
		im.loaded = true
		im.offline = false
		im.err = ""
		im.instances = snapshot.Instances
		im.statuses = snapshot.Statuses
		im.agents = snapshot.Agents
		im.bindings = snapshot.Bindings
		im.conversations = snapshot.Conversations
		a.bumpSettingsRev()
	})
}

func (a *App) fetchZetaIMSnapshot(ctx context.Context) (zetaIMSnapshot, error) {
	var snapshot zetaIMSnapshot

	var instances struct {
		Instances []zetaChannelInstance `json:"instances"`
	}
	if err := a.serveAPIGet(ctx, "/api/channels/instances", &instances); err != nil {
		return snapshot, zetaEndpointErr("/api/channels/instances", err)
	}

	var statuses struct {
		Instances []zetaChannelStatus `json:"instances"`
	}
	if err := a.serveAPIGet(ctx, "/api/channels/status", &statuses); err != nil {
		return snapshot, zetaEndpointErr("/api/channels/status", err)
	}

	var agents struct {
		Profiles []zetaIMAgent  `json:"profiles"`
		Targets  []zetaIMTarget `json:"targets"`
	}
	if err := a.serveAPIGet(ctx, "/api/im/agents", &agents); err != nil {
		return snapshot, zetaEndpointErr("/api/im/agents", err)
	}
	for i := range agents.Profiles {
		profile := &agents.Profiles[i]
		profile.TargetKey = "workspace:" + strings.TrimSpace(profile.Location.Workspace)
		if i < len(agents.Targets) {
			target := agents.Targets[i]
			key := strings.TrimSpace(target.TargetKey)
			if key == "" {
				key = strings.TrimSpace(target.Key)
			}
			if key != "" {
				profile.TargetKey = key
			}
			profile.TargetDisplay = strings.TrimSpace(target.Display)
			profile.TargetAvailable = target.Available
			profile.TargetReason = strings.TrimSpace(target.Reason)
		}
		if profile.TargetDisplay == "" {
			profile.TargetDisplay = profile.TargetKey
		}
	}

	var bindings struct {
		Bindings []zetaIMBinding `json:"bindings"`
	}
	if err := a.serveAPIGet(ctx, "/api/im/bindings", &bindings); err != nil {
		return snapshot, zetaEndpointErr("/api/im/bindings", err)
	}

	var conversations struct {
		Conversations []zetaIMConversation `json:"conversations"`
	}
	if err := a.serveAPIGet(ctx, "/api/im/conversations", &conversations); err != nil {
		return snapshot, zetaEndpointErr("/api/im/conversations", err)
	}

	snapshot.Instances = instances.Instances
	snapshot.Statuses = statuses.Instances
	snapshot.Agents = agents.Profiles
	snapshot.Bindings = bindings.Bindings
	snapshot.Conversations = conversations.Conversations
	return snapshot, nil
}

func validZetaChannelID(id string) bool {
	if len(id) < 2 || len(id) > zetaChannelIDLen {
		return false
	}
	for i := range len(id) {
		c := id[i]
		if (c >= 'a' && c <= 'z') || (c >= '0' && c <= '9') {
			continue
		}
		if i > 0 && (c == '_' || c == '-') {
			continue
		}
		return false
	}
	return true
}

func (a *App) setZetaBackendEnabled(st *settingsState, enabled bool) {
	z := a.ensureZetaCoreState(st)
	if z == nil {
		return
	}
	srv := &z.server
	if srv.busy != "" {
		srv.backendEnabledSignal.Set(srv.backendEnabled)
		return
	}
	if !srv.loaded || srv.offline || srv.err != "" || !srv.backendEnabledFound {
		srv.backendEnabledSignal.Set(srv.backendEnabled)
		return
	}
	srv.busy = "backend.enabled"
	srv.actionErr = ""
	srv.notice = ""
	a.bumpSettingsRev()
	go func() {
		ctx, cancel := context.WithTimeout(context.Background(), zetaCoreTimeout)
		defer cancel()
		var result struct {
			OK    bool `json:"ok"`
			Value any  `json:"value"`
		}
		err := a.serveAPIRequest(ctx, http.MethodPut, "/api/settings", map[string]any{
			"path":  "backend.enabled",
			"value": enabled,
		}, &result)
		if err != nil {
			a.post(func() {
				srv.busy = ""
				srv.actionErr = a.tf(i18n.SettingsZetaSaveFailed,
					a.t(i18n.SettingsZetaBackendEnabled),
					a.zetaErrText(zetaEndpointErr("/api/settings", err)))
				srv.backendEnabledSignal.Set(srv.backendEnabled)
				a.bumpSettingsRev()
			})
			return
		}
		saved := enabled
		if value, ok := result.Value.(bool); ok {
			saved = value
		}
		a.post(func() {
			srv.busy = ""
			srv.backendEnabled = saved
			srv.backendEnabledSignal.Set(saved)
			srv.actionErr = ""
			srv.notice = a.tf(i18n.SettingsZetaSettingSaved, a.t(i18n.SettingsZetaBackendEnabled))
			a.bumpSettingsRev()
		})
	}()
}

func (a *App) applyZetaBackendWorkspace(st *settingsState) {
	z := a.ensureZetaCoreState(st)
	if z == nil {
		return
	}
	srv := &z.server
	if srv.busy != "" {
		srv.backendWorkspaceSignal.Set(srv.backendWorkspace)
		return
	}
	if !srv.loaded || srv.offline || srv.err != "" || !srv.backendWorkspaceFound {
		return
	}
	value := strings.TrimSpace(srv.backendWorkspaceSignal.Peek())
	srv.busy = "backend.workspace"
	srv.actionErr = ""
	srv.notice = ""
	a.bumpSettingsRev()
	go func() {
		ctx, cancel := context.WithTimeout(context.Background(), zetaCoreTimeout)
		defer cancel()
		var result struct {
			OK    bool `json:"ok"`
			Value any  `json:"value"`
		}
		err := a.serveAPIRequest(ctx, http.MethodPut, "/api/settings", map[string]any{
			"path":  "backend.workspace",
			"value": value,
		}, &result)
		if err != nil {
			a.post(func() {
				srv.busy = ""
				srv.actionErr = a.tf(i18n.SettingsZetaSaveFailed,
					a.t(i18n.SettingsZetaBackendWorkspace),
					a.zetaErrText(zetaEndpointErr("/api/settings", err)))
				srv.backendWorkspaceSignal.Set(srv.backendWorkspace)
				a.bumpSettingsRev()
			})
			return
		}
		saved := value
		if next, ok := result.Value.(string); ok {
			saved = next
		}
		a.post(func() {
			srv.busy = ""
			srv.backendWorkspace = saved
			srv.backendWorkspaceSignal.Set(saved)
			srv.actionErr = ""
			srv.notice = a.tf(i18n.SettingsZetaSettingSaved, a.t(i18n.SettingsZetaBackendWorkspace))
			a.bumpSettingsRev()
		})
	}()
}

func (a *App) setZetaTwoFAPolicy(st *settingsState, required bool) {
	z := a.ensureZetaCoreState(st)
	if z == nil {
		return
	}
	f := &z.twoFA
	if f.busy != "" {
		f.requiredSignal.Set(f.status.Required)
		return
	}
	if !f.loaded || f.offline || f.err != "" {
		f.requiredSignal.Set(f.status.Required)
		return
	}
	if required && !f.status.Enrolled {
		f.actionErr = a.t(i18n.SettingsZeta2FAPolicyNeedsEnroll)
		f.notice = ""
		f.requiredSignal.Set(f.status.Required)
		a.bumpSettingsRev()
		return
	}
	f.busy = "policy"
	f.actionErr = ""
	f.notice = ""
	f.confirmDisable = false
	a.bumpSettingsRev()
	go func() {
		ctx, cancel := context.WithTimeout(context.Background(), zetaCoreTimeout)
		defer cancel()
		var result struct {
			OK       bool `json:"ok"`
			Required bool `json:"required"`
		}
		err := a.serveAPIRequest(ctx, http.MethodPut, "/api/auth/2fa/policy", map[string]any{"required": required}, &result)
		if err != nil {
			a.post(func() {
				f.busy = ""
				f.actionErr = a.tf(i18n.SettingsZeta2FAPolicyFailed, a.zetaErrText(zetaEndpointErr("/api/auth/2fa/policy", err)))
				f.requiredSignal.Set(f.status.Required)
				a.bumpSettingsRev()
			})
			return
		}
		var status zetaTwoFAStatus
		refreshErr := a.serveAPIGet(ctx, "/api/auth/2fa", &status)
		a.post(func() {
			f.busy = ""
			if refreshErr != nil {
				f.status.Required = required
				f.requiredSignal.Set(required)
				f.actionErr = a.tf(i18n.SettingsZeta2FAPolicyFailed, a.zetaErrText(zetaEndpointErr("/api/auth/2fa", refreshErr)))
				a.bumpSettingsRev()
				return
			}
			f.status = status
			f.requiredSignal.Set(status.Required)
			f.actionErr = ""
			f.notice = a.t(i18n.SettingsZeta2FAPolicyNotice)
			a.bumpSettingsRev()
		})
	}()
}

func (a *App) startZetaTwoFAEnrollment(st *settingsState) {
	z := a.ensureZetaCoreState(st)
	if z == nil {
		return
	}
	f := &z.twoFA
	if f.busy != "" || !f.loaded || f.offline || f.err != "" {
		return
	}
	f.busy = "enroll"
	f.actionErr = ""
	f.notice = ""
	f.confirmDisable = false
	a.bumpSettingsRev()
	go func() {
		ctx, cancel := context.WithTimeout(context.Background(), zetaCoreTimeout)
		defer cancel()
		var result zetaTwoFAEnroll
		err := a.serveAPIRequest(ctx, http.MethodPost, "/api/auth/2fa/enroll", nil, &result)
		if err != nil {
			a.post(func() {
				f.busy = ""
				f.actionErr = a.tf(i18n.SettingsZeta2FAEnrollFailed, a.zetaErrText(zetaEndpointErr("/api/auth/2fa/enroll", err)))
				a.bumpSettingsRev()
			})
			return
		}
		if strings.TrimSpace(result.Secret) == "" || strings.TrimSpace(result.OtpauthURL) == "" || len(result.RecoveryCodes) == 0 {
			a.post(func() {
				f.busy = ""
				f.actionErr = a.t(i18n.SettingsZetaMalformedResponse)
				a.bumpSettingsRev()
			})
			return
		}
		var status zetaTwoFAStatus
		refreshErr := a.serveAPIGet(ctx, "/api/auth/2fa", &status)
		a.post(func() {
			f.busy = ""
			f.enroll = &result
			f.confirmCode.Set("")
			if refreshErr == nil {
				f.status = status
				f.requiredSignal.Set(status.Required)
			} else {
				f.status.Pending = true
			}
			f.actionErr = ""
			f.notice = ""
			a.bumpSettingsRev()
		})
	}()
}

func (a *App) confirmZetaTwoFAEnrollment(st *settingsState) {
	z := a.ensureZetaCoreState(st)
	if z == nil {
		return
	}
	f := &z.twoFA
	if f.busy != "" {
		return
	}
	code := strings.TrimSpace(f.confirmCode.Peek())
	if code == "" {
		f.actionErr = a.t(i18n.SettingsZeta2FAConfirmEmpty)
		f.notice = ""
		a.bumpSettingsRev()
		return
	}
	f.busy = "confirm"
	f.actionErr = ""
	f.notice = ""
	a.bumpSettingsRev()
	go func() {
		ctx, cancel := context.WithTimeout(context.Background(), zetaCoreTimeout)
		defer cancel()
		var result struct {
			OK bool `json:"ok"`
		}
		err := a.serveAPIRequest(ctx, http.MethodPost, "/api/auth/2fa/confirm", map[string]any{"code": code}, &result)
		if err != nil {
			a.post(func() {
				f.busy = ""
				f.actionErr = a.tf(i18n.SettingsZeta2FAConfirmFailed, a.zetaErrText(zetaEndpointErr("/api/auth/2fa/confirm", err)))
				a.bumpSettingsRev()
			})
			return
		}
		var status zetaTwoFAStatus
		refreshErr := a.serveAPIGet(ctx, "/api/auth/2fa", &status)
		a.post(func() {
			f.busy = ""
			if refreshErr == nil {
				f.status = status
				f.requiredSignal.Set(status.Required)
			} else {
				f.status.Enrolled = true
				f.status.Pending = false
			}
			f.enroll = nil
			f.confirmCode.Set("")
			f.actionErr = ""
			f.notice = a.t(i18n.SettingsZeta2FAEnrolledNotice)
			a.bumpSettingsRev()
		})
	}()
}

func (a *App) cancelZetaTwoFAEnrollment(st *settingsState) {
	z := a.ensureZetaCoreState(st)
	if z == nil {
		return
	}
	f := &z.twoFA
	if f.busy != "" {
		return
	}
	f.enroll = nil
	f.confirmCode.Set("")
	f.actionErr = ""
	f.notice = ""
	a.bumpSettingsRev()
}

func (a *App) requestZetaTwoFADisable(st *settingsState) {
	z := a.ensureZetaCoreState(st)
	if z == nil {
		return
	}
	f := &z.twoFA
	if f.busy != "" {
		return
	}
	f.confirmDisable = true
	f.actionErr = ""
	f.notice = ""
	a.bumpSettingsRev()
}

func (a *App) cancelZetaTwoFADisable(st *settingsState) {
	z := a.ensureZetaCoreState(st)
	if z == nil {
		return
	}
	f := &z.twoFA
	if f.busy != "" {
		return
	}
	f.confirmDisable = false
	a.bumpSettingsRev()
}

func (a *App) confirmZetaTwoFADisable(st *settingsState) {
	z := a.ensureZetaCoreState(st)
	if z == nil {
		return
	}
	f := &z.twoFA
	if f.busy != "" {
		return
	}
	f.busy = "disable"
	f.actionErr = ""
	f.notice = ""
	a.bumpSettingsRev()
	go func() {
		ctx, cancel := context.WithTimeout(context.Background(), zetaCoreTimeout)
		defer cancel()
		var result struct {
			OK       bool `json:"ok"`
			Enrolled bool `json:"enrolled"`
			Required bool `json:"required"`
		}
		err := a.serveAPIRequest(ctx, http.MethodPost, "/api/auth/2fa/disable", nil, &result)
		if err != nil {
			a.post(func() {
				f.busy = ""
				f.actionErr = a.tf(i18n.SettingsZeta2FADisableFailed, a.zetaErrText(zetaEndpointErr("/api/auth/2fa/disable", err)))
				a.bumpSettingsRev()
			})
			return
		}
		var status zetaTwoFAStatus
		refreshErr := a.serveAPIGet(ctx, "/api/auth/2fa", &status)
		a.post(func() {
			f.busy = ""
			f.confirmDisable = false
			f.enroll = nil
			f.confirmCode.Set("")
			if refreshErr == nil {
				f.status = status
				f.requiredSignal.Set(status.Required)
			} else {
				f.status.Enrolled = false
				f.status.Required = false
				f.status.Pending = false
				f.status.EnrolledAt = ""
				f.status.RecoveryCodesRemaining = 0
				f.requiredSignal.Set(false)
			}
			f.actionErr = ""
			f.notice = a.t(i18n.SettingsZeta2FADisabledNotice)
			a.bumpSettingsRev()
		})
	}()
}

func (a *App) requestZetaChannelToggle(st *settingsState, instanceID string, enable bool) {
	z := a.ensureZetaCoreState(st)
	if z == nil {
		return
	}
	im := &z.im
	if im.busy != "" {
		return
	}
	if !validZetaChannelID(instanceID) {
		im.actionErr = a.tf(i18n.SettingsZetaChannelActionFailed, instanceID, a.t(i18n.SettingsZetaChannelInvalidID))
		im.notice = ""
		a.bumpSettingsRev()
		return
	}
	if !im.loaded || im.offline || im.err != "" {
		return
	}
	label := instanceID
	for _, instance := range im.instances {
		if instance.ID == instanceID {
			if name := strings.TrimSpace(instance.Label); name != "" {
				label = name
			}
			break
		}
	}
	im.busy = "channel:" + instanceID
	im.actionErr = ""
	im.notice = ""
	a.bumpSettingsRev()
	go func() {
		ctx, cancel := context.WithTimeout(context.Background(), zetaCoreTimeout)
		defer cancel()
		action := "disable"
		if enable {
			action = "enable"
		}
		path := "/api/channels/instances/" + instanceID + "/" + action
		if err := a.serveAPIRequest(ctx, http.MethodPost, path, nil, nil); err != nil {
			offline := a.zetaLoadOffline(err)
			a.post(func() {
				im.busy = ""
				if offline {
					im.offline = true
					im.actionErr = ""
				} else {
					im.actionErr = a.tf(i18n.SettingsZetaChannelActionFailed, label, a.zetaErrText(zetaEndpointErr(path, err)))
				}
				a.bumpSettingsRev()
			})
			return
		}
		snapshot, refreshErr := a.fetchZetaIMSnapshot(ctx)
		a.post(func() {
			im.busy = ""
			if refreshErr != nil {
				im.actionErr = a.tf(i18n.SettingsZetaChannelActionFailed, label, a.zetaErrText(refreshErr))
				a.bumpSettingsRev()
				return
			}
			im.instances = snapshot.Instances
			im.statuses = snapshot.Statuses
			im.agents = snapshot.Agents
			im.bindings = snapshot.Bindings
			im.conversations = snapshot.Conversations
			im.actionErr = ""
			if enable {
				im.notice = a.tf(i18n.SettingsZetaChannelEnableNotice, label)
			} else {
				im.notice = a.tf(i18n.SettingsZetaChannelDisableNotice, label)
			}
			a.bumpSettingsRev()
		})
	}()
}

func (a *App) zetaPageURL(page string) (string, bool) {
	state := a.serveState()
	state.mu.Lock()
	online := state.online && state.baseURL != ""
	identity := state.identity
	state.mu.Unlock()
	if !online || identity.Pages == nil {
		return "", false
	}
	var raw string
	switch page {
	case "settings":
		raw = identity.Pages.Settings
	case "im":
		raw = identity.Pages.IM
	case "remote":
		raw = identity.Pages.Remote
	default:
		return "", false
	}
	return validateZetaPageURL(raw)
}

func validateZetaPageURL(raw string) (string, bool) {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return "", false
	}
	u, err := url.Parse(raw)
	if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.User != nil || u.Host == "" {
		return "", false
	}
	if !isLoopbackHost(u.Hostname()) {
		return "", false
	}
	if !strings.HasPrefix(u.Path, "/pages/") {
		return "", false
	}
	return u.String(), true
}

func (a *App) openZetaCorePage(st *settingsState, page string) {
	z := a.ensureZetaCoreState(st)
	if z == nil {
		return
	}
	target, ok := a.zetaPageURL(page)
	if !ok {
		z.pageErr = a.t(i18n.SettingsZetaPagesUnavailable)
		a.bumpSettingsRev()
		return
	}
	if err := openZetaCorePageURL(target); err != nil {
		z.pageErr = a.tf(i18n.SettingsZetaPageOpenFailed, a.zetaErrText(err))
		a.bumpSettingsRev()
		return
	}
	z.pageErr = ""
	a.bumpSettingsRev()
}

func zetaCard(children func()) {
	ui.Column().Style(
		s.Width(s.Fill), s.Padding(theme.SpaceMD, theme.SpaceLG),
		s.Radius(theme.RadiusLG), s.Background(theme.CardBg),
		s.BorderWidth(theme.Hairline), s.BorderColor(theme.BorderSubtle),
		s.Gap(theme.SpaceSM), s.Align(s.Stretch),
	).Children(children)
}

func (a *App) renderZetaReloadRow(onReload func(), busy bool) {
	ui.Row().Style(
		s.Width(s.Fill), s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(theme.SpaceSM),
	).Children(func() {
		ui.Box().Style(s.Grow(1))
		ui.Button(a.t(i18n.SettingsReload)).OnClick(onReload).Disabled(func() bool { return busy })
	})
}

func (a *App) renderZetaMessages(actionErr, notice string) {
	if actionErr != "" {
		ui.Text(actionErr).Selectable().Style(
			s.FontSize(theme.FontXS), s.TextColor(s.Palette.Danger), s.Wrap(true),
		)
	} else if notice != "" {
		ui.Text(notice).Style(
			s.FontSize(theme.FontXS), s.TextColor(s.Palette.Success), s.Wrap(true),
		)
	}
}

func (a *App) renderZetaOfflineCard(onRetry func()) {
	zetaCard(func() {
		ui.Text(a.t(i18n.SettingsZetaOfflineTitle)).Style(
			s.FontSize(theme.FontSM), s.FontWeight(s.Semibold), s.TextColor(s.Palette.Warning), s.Wrap(true),
		)
		ui.Text(a.t(i18n.SettingsZetaOfflineBody)).Style(s.FontSize(theme.FontXS), muted, s.Wrap(true))
		ui.Row().Style(s.Width(s.Fill), s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(theme.SpaceSM)).Children(func() {
			ui.Button(a.t(i18n.CommonRetry)).OnClick(onRetry)
		})
	})
}

func (a *App) renderZetaErrorCard(message string, onRetry func()) {
	zetaCard(func() {
		ui.Text(message).Selectable().Style(
			s.FontSize(theme.FontXS), s.TextColor(s.Palette.Danger), s.Wrap(true),
		)
		ui.Row().Style(s.Width(s.Fill), s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(theme.SpaceSM)).Children(func() {
			ui.Button(a.t(i18n.CommonRetry)).OnClick(onRetry)
		})
	})
}

func (a *App) renderZetaRow(label, value string) {
	if strings.TrimSpace(value) == "" {
		value = a.t(i18n.SettingsZetaNotSet)
	}
	ui.Row().Style(
		s.Width(s.Fill), s.Direction(s.Horizontal), s.Align(s.Center),
		s.Gap(theme.SpaceSM), s.MinWidth(s.Px(0)),
	).Children(func() {
		ui.Text(label).Style(s.FontSize(theme.FontXS), muted, s.Width(s.Px(170)), s.NoShrink(true))
		ui.Text(value).Selectable().Style(
			s.FontSize(theme.FontXS), s.TextColor(s.Palette.Text),
			s.Grow(1), s.MinWidth(s.Px(0)), s.Wrap(true),
		)
	})
}

func (a *App) renderZetaServerSettings(st *settingsState) {
	if st == nil {
		return
	}
	a.ensureZetaSectionLoaded(st, zetaSectionServer)
	z := a.ensureZetaCoreState(st)
	srv := &z.server
	ui.Column().Style(
		s.Width(s.Fill), s.Gap(theme.SpaceMD), s.Align(s.Stretch),
	).Children(func() {
		a.renderZetaReloadRow(func() { a.reloadZetaServer(st) }, srv.loading)
		a.renderZetaMessages(srv.actionErr, srv.notice)
		if srv.offline {
			a.renderZetaOfflineCard(func() { a.reloadZetaServer(st) })
			return
		}
		if srv.loading && !srv.loaded {
			ui.Text(a.t(i18n.SettingsLoading)).Style(s.FontSize(theme.FontSM), muted)
			return
		}
		if srv.err != "" {
			a.renderZetaErrorCard(srv.err, func() { a.reloadZetaServer(st) })
			return
		}
		if !srv.loaded {
			ui.Text(a.t(i18n.SettingsLoading)).Style(s.FontSize(theme.FontSM), muted)
			return
		}
		a.renderZetaServerIdentityCard(srv)
		a.renderZetaServerCoreSettings(st, srv)
		a.renderZetaServerRemoteCard(srv)
		a.renderZetaPageButtons(st, []zetaPageButton{
			{page: "settings", label: i18n.SettingsZetaOpenSettingsPage},
			{page: "remote", label: i18n.SettingsZetaOpenRemotePage},
		})
	})
}

func (a *App) renderZetaServerIdentityCard(srv *zetaServerSettingsState) {
	identity := srv.identity
	pages := a.t(i18n.SettingsZetaServerPagesMissing)
	if identity.Pages != nil {
		pages = a.t(i18n.SettingsZetaServerPagesReady)
	}
	zetaCard(func() {
		ui.Row().Style(
			s.Width(s.Fill), s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(theme.SpaceSM),
		).Children(func() {
			ui.Text(a.t(i18n.SettingsZetaServerSectionTitle)).Style(
				s.FontSize(theme.FontSM), s.FontWeight(s.Semibold), s.Grow(1), s.SingleLine(true),
			)
			ui.Text(a.t(i18n.SettingsZetaOnline)).Style(
				s.FontSize(theme.FontXS), s.FontWeight(s.Medium), s.TextColor(s.Palette.Success),
			)
		})
		a.renderZetaRow(a.t(i18n.SettingsZetaServerVersion), identity.Version)
		a.renderZetaRow(a.t(i18n.SettingsZetaServerPID), strconv.Itoa(identity.PID))
		a.renderZetaRow(a.t(i18n.SettingsZetaServerHostname), identity.Hostname)
		a.renderZetaRow(a.t(i18n.SettingsZetaServerStarted), identity.StartedAt)
		a.renderZetaRow(a.t(i18n.SettingsZetaServerWebURL), identity.WebURL)
		a.renderZetaRow(a.t(i18n.SettingsZetaServerGatewayURL), identity.GatewayURL)
		a.renderZetaRow(a.t(i18n.SettingsZetaServerPages), pages)
	})
}

func (a *App) renderZetaServerCoreSettings(st *settingsState, srv *zetaServerSettingsState) {
	zetaCard(func() {
		ui.Text(a.t(i18n.SettingsZetaCoreSettings)).Style(
			s.FontSize(theme.FontSM), s.FontWeight(s.Semibold),
		)
		if srv.settingsErr != "" {
			ui.Text(srv.settingsErr).Selectable().Style(
				s.FontSize(theme.FontXS), s.TextColor(s.Palette.Danger), s.Wrap(true),
			)
			return
		}
		if !srv.backendEnabledFound && !srv.backendWorkspaceFound {
			ui.Text(a.tf(i18n.SettingsZetaUnsupported, a.t(i18n.SettingsZetaCoreSettings))).Style(
				s.FontSize(theme.FontXS), s.TextColor(s.Palette.Warning), s.Wrap(true),
			)
			return
		}
		if srv.backendEnabledFound {
			ui.Row().Style(
				s.Width(s.Fill), s.Direction(s.Horizontal), s.Align(s.Center),
				s.Gap(theme.SpaceLG), s.MinWidth(s.Px(0)),
			).Children(func() {
				ui.Column().Style(s.Grow(1), s.MinWidth(s.Px(0)), s.Gap(theme.SpaceXS)).Children(func() {
					ui.Text(a.t(i18n.SettingsZetaBackendEnabled)).Style(
						s.FontSize(theme.FontSM), s.FontWeight(s.Medium), s.Wrap(true),
					)
					ui.Text(a.t(i18n.SettingsZetaBackendEnabledDesc)).Style(
						s.FontSize(theme.FontXS), muted, s.Wrap(true),
					)
				})
				ui.Checkbox(srv.backendEnabledSignal, "").Label(a.t(i18n.SettingsZetaBackendEnabled)).
					Disabled(func() bool {
						return srv.busy != "" || srv.loading || srv.offline
					}).
					OnChange(func() {
						a.setZetaBackendEnabled(st, srv.backendEnabledSignal.Peek())
					})
			})
		}
		if srv.backendWorkspaceFound {
			ui.Column().Style(s.Width(s.Fill), s.Gap(theme.SpaceXS), s.Align(s.Stretch)).Children(func() {
				ui.Text(a.t(i18n.SettingsZetaBackendWorkspace)).Style(
					s.FontSize(theme.FontSM), s.FontWeight(s.Medium), s.Wrap(true),
				)
				ui.Text(a.t(i18n.SettingsZetaBackendWorkspaceDsc)).Style(
					s.FontSize(theme.FontXS), muted, s.Wrap(true),
				)
				ui.Row().Style(
					s.Width(s.Fill), s.Direction(s.Horizontal), s.Align(s.Center),
					s.Gap(theme.SpaceSM), s.MinWidth(s.Px(0)),
				).Children(func() {
					ui.TextInput(srv.backendWorkspaceSignal).
						Placeholder(a.t(i18n.SettingsZetaBackendWorkspace)).
						Label(a.t(i18n.SettingsZetaBackendWorkspace)).
						Disabled(func() bool { return srv.busy != "" || srv.loading || srv.offline }).
						Style(s.Grow(1), s.MinWidth(s.Px(0)), s.FontSize(theme.FontSM))
					ui.Button(a.t(i18n.SettingsZetaApply)).
						Label(a.tf(i18n.SettingsZetaApplyLabel, a.t(i18n.SettingsZetaBackendWorkspace))).
						Disabled(func() bool { return srv.busy != "" || srv.loading || srv.offline }).
						OnClick(func() { a.applyZetaBackendWorkspace(st) })
				})
			})
		}
	})
}

func (a *App) renderZetaServerRemoteCard(srv *zetaServerSettingsState) {
	zetaCard(func() {
		ui.Text(a.t(i18n.SettingsZetaRemoteSummary)).Style(
			s.FontSize(theme.FontSM), s.FontWeight(s.Semibold),
		)
		if srv.webConfigErr != "" {
			ui.Text(srv.webConfigErr).Selectable().Style(
				s.FontSize(theme.FontXS), s.TextColor(s.Palette.Danger), s.Wrap(true),
			)
			return
		}
		host := strings.TrimSpace(srv.webConfig.Remote.Host)
		if host == "" {
			host = a.t(i18n.SettingsZetaLoopbackOnly)
		}
		publicURL := strings.TrimSpace(srv.webConfig.Remote.PublicURL)
		if publicURL == "" {
			publicURL = a.t(i18n.SettingsZetaNotSet)
		}
		allowPlain := a.t(i18n.SettingsZetaNo)
		if srv.webConfig.Remote.AllowPlainHTTP {
			allowPlain = a.t(i18n.SettingsZetaYes)
		}
		tls := a.t(i18n.SettingsZetaTLSDisabled)
		if srv.webConfig.Remote.TLS.Enabled {
			tls = a.t(i18n.SettingsZetaTLSEnabled)
		}
		a.renderZetaRow(a.t(i18n.SettingsZetaRemoteHost), host)
		a.renderZetaRow(a.t(i18n.SettingsZetaRemotePublicURL), publicURL)
		a.renderZetaRow(a.t(i18n.SettingsZetaRemoteAllowPlain), allowPlain)
		a.renderZetaRow(a.t(i18n.SettingsZetaRemoteTLS), tls)
		ui.Text(a.t(i18n.SettingsZetaRemoteManageHint)).Style(
			s.FontSize(theme.FontXS), muted, s.Wrap(true),
		)
	})
}

type zetaPageButton struct {
	page  string
	label i18n.Key
}

func (a *App) renderZetaPageButtons(st *settingsState, pages []zetaPageButton) {
	z := a.ensureZetaCoreState(st)
	if z == nil {
		return
	}
	available := make([]bool, len(pages))
	anyAvailable := false
	for i, page := range pages {
		_, ok := a.zetaPageURL(page.page)
		available[i] = ok
		anyAvailable = anyAvailable || ok
	}
	ui.Column().Style(s.Width(s.Fill), s.Gap(theme.SpaceXS), s.Align(s.Stretch)).Children(func() {
		ui.Row().Style(
			s.Width(s.Fill), s.Direction(s.Horizontal), s.Align(s.Center),
			s.Gap(theme.SpaceSM), s.Wrap(true),
		).Children(func() {
			for i, page := range pages {
				i, page := i, page
				ui.Button(a.t(page.label)).Label(a.t(page.label)).
					Disabled(func() bool { return !available[i] }).
					OnClick(func() { a.openZetaCorePage(st, page.page) })
			}
		})
		if !anyAvailable {
			ui.Text(a.t(i18n.SettingsZetaPagesUnavailable)).Style(
				s.FontSize(theme.FontXS), muted, s.Wrap(true),
			)
		}
		if z.pageErr != "" {
			ui.Text(z.pageErr).Selectable().Style(
				s.FontSize(theme.FontXS), s.TextColor(s.Palette.Danger), s.Wrap(true),
			)
		}
	})
}

func (a *App) renderZeta2FASettings(st *settingsState) {
	if st == nil {
		return
	}
	a.ensureZetaSectionLoaded(st, zetaSection2FA)
	z := a.ensureZetaCoreState(st)
	f := &z.twoFA
	ui.Column().Style(
		s.Width(s.Fill), s.Gap(theme.SpaceMD), s.Align(s.Stretch),
	).Children(func() {
		a.renderZetaReloadRow(func() { a.reloadZeta2FA(st) }, f.loading || f.busy != "")
		a.renderZetaMessages(f.actionErr, f.notice)
		if f.offline {
			a.renderZetaOfflineCard(func() { a.reloadZeta2FA(st) })
			return
		}
		if f.loading && !f.loaded {
			ui.Text(a.t(i18n.SettingsLoading)).Style(s.FontSize(theme.FontSM), muted)
			return
		}
		if f.err != "" {
			a.renderZetaErrorCard(f.err, func() { a.reloadZeta2FA(st) })
			return
		}
		if !f.loaded {
			ui.Text(a.t(i18n.SettingsLoading)).Style(s.FontSize(theme.FontSM), muted)
			return
		}
		a.renderZeta2FAStatusCard(f)
		a.renderZeta2FAPolicyCard(st, f)
		a.renderZeta2FAEnrollmentCard(st, f)
		if f.status.Enrolled || f.status.Pending {
			a.renderZeta2FADisableCard(st, f)
		}
		a.renderZetaPageButtons(st, []zetaPageButton{
			{page: "settings", label: i18n.SettingsZetaOpenSettingsPage},
			{page: "remote", label: i18n.SettingsZetaOpenRemotePage},
		})
	})
}

func (a *App) renderZeta2FAStatusCard(f *zetaTwoFASettingsState) {
	zetaCard(func() {
		ui.Text(a.t(i18n.SettingsZeta2FAStatusTitle)).Style(
			s.FontSize(theme.FontSM), s.FontWeight(s.Semibold),
		)
		enrolled := a.t(i18n.SettingsZeta2FAEnrolledNo)
		if f.status.Enrolled {
			enrolled = a.t(i18n.SettingsZeta2FAEnrolledYes)
		}
		required := a.t(i18n.SettingsZeta2FARequiredOff)
		if f.status.Required {
			required = a.t(i18n.SettingsZeta2FARequiredOn)
		}
		pending := a.t(i18n.SettingsZeta2FAPendingNo)
		if f.status.Pending {
			pending = a.t(i18n.SettingsZeta2FAPendingYes)
		}
		a.renderZetaRow(a.t(i18n.SettingsZeta2FAEnrolled), enrolled)
		a.renderZetaRow(a.t(i18n.SettingsZeta2FARequired), required)
		a.renderZetaRow(a.t(i18n.SettingsZeta2FAPending), pending)
		a.renderZetaRow(a.t(i18n.SettingsZeta2FARecovery), strconv.Itoa(f.status.RecoveryCodesRemaining))
		if f.status.EnrolledAt != "" {
			a.renderZetaRow(a.t(i18n.SettingsZeta2FAEnrolledAt), f.status.EnrolledAt)
		}
		if f.status.VerifiedUntil != "" {
			a.renderZetaRow(a.t(i18n.SettingsZeta2FAVerifiedUntil), f.status.VerifiedUntil)
		}
	})
}

func (a *App) renderZeta2FAPolicyCard(st *settingsState, f *zetaTwoFASettingsState) {
	zetaCard(func() {
		ui.Row().Style(
			s.Width(s.Fill), s.Direction(s.Horizontal), s.Align(s.Center),
			s.Gap(theme.SpaceLG), s.MinWidth(s.Px(0)),
		).Children(func() {
			ui.Column().Style(s.Grow(1), s.MinWidth(s.Px(0)), s.Gap(theme.SpaceXS)).Children(func() {
				ui.Text(a.t(i18n.SettingsZeta2FAPolicyToggle)).Style(
					s.FontSize(theme.FontSM), s.FontWeight(s.Medium), s.Wrap(true),
				)
				ui.Text(a.t(i18n.SettingsZeta2FAPolicyToggleDesc)).Style(
					s.FontSize(theme.FontXS), muted, s.Wrap(true),
				)
				if !f.status.Enrolled {
					ui.Text(a.t(i18n.SettingsZeta2FAPolicyNeedsEnroll)).Style(
						s.FontSize(theme.FontXS), s.TextColor(s.Palette.Warning), s.Wrap(true),
					)
				}
			})
			ui.Checkbox(f.requiredSignal, "").Label(a.t(i18n.SettingsZeta2FAPolicyToggle)).
				Disabled(func() bool {
					return f.busy != "" || f.loading || (!f.status.Enrolled && !f.requiredSignal.Peek())
				}).
				OnChange(func() {
					a.setZetaTwoFAPolicy(st, f.requiredSignal.Peek())
				})
		})
	})
}

func (a *App) renderZeta2FAEnrollmentCard(st *settingsState, f *zetaTwoFASettingsState) {
	zetaCard(func() {
		ui.Text(a.t(i18n.SettingsZeta2FAEnroll)).Style(
			s.FontSize(theme.FontSM), s.FontWeight(s.Semibold),
		)
		ui.Text(a.t(i18n.SettingsZeta2FAEnrollDesc)).Style(
			s.FontSize(theme.FontXS), muted, s.Wrap(true),
		)
		if f.enroll == nil {
			label := a.t(i18n.SettingsZeta2FAEnroll)
			if f.status.Enrolled {
				label = a.t(i18n.SettingsZeta2FAReenroll)
			}
			ui.Button(label).Label(label).
				Disabled(func() bool { return f.busy != "" || f.loading }).
				OnClick(func() { a.startZetaTwoFAEnrollment(st) })
			return
		}
		enrollment := f.enroll
		ui.Text(a.t(i18n.SettingsZeta2FAEnrollHint)).Style(
			s.FontSize(theme.FontXS), s.TextColor(s.Palette.Warning), s.Wrap(true),
		)
		if enrollment.OtpauthURL != "" {
			a.renderZetaRow(a.t(i18n.SettingsZeta2FAOtpauth), enrollment.OtpauthURL)
		}
		if enrollment.Secret != "" {
			a.renderZetaRow(a.t(i18n.SettingsZeta2FASecret), enrollment.Secret)
		}
		if enrollment.ExpiresAt != "" {
			a.renderZetaRow(a.t(i18n.SettingsZeta2FAExpires), enrollment.ExpiresAt)
		}
		if len(enrollment.RecoveryCodes) > 0 {
			ui.Text(a.t(i18n.SettingsZeta2FARecoveryCodes)).Style(
				s.FontSize(theme.FontXS), muted,
			)
			ui.Column().Style(
				s.Width(s.Fill), s.Gap(theme.SpaceTiny), s.Align(s.Stretch),
			).Children(func() {
				for _, code := range enrollment.RecoveryCodes {
					ui.Text(code).Selectable().Style(
						s.FontSize(theme.FontXS), s.Font("monospace"), s.TextColor(s.Palette.Text), s.Wrap(true),
					)
				}
			})
		}
		ui.Row().Style(
			s.Width(s.Fill), s.Direction(s.Horizontal), s.Align(s.Center),
			s.Gap(theme.SpaceSM), s.Wrap(true),
		).Children(func() {
			ui.TextInput(f.confirmCode).
				Placeholder(a.t(i18n.SettingsZeta2FAConfirmCodePh)).
				Label(a.t(i18n.SettingsZeta2FAConfirmCode)).
				Style(s.Width(s.Px(180)), s.FontSize(theme.FontSM))
			confirmBtn := widgets.PrimaryButton(a.t(i18n.SettingsZeta2FAConfirm), func() {
				a.confirmZetaTwoFAEnrollment(st)
			})
			confirmBtn.Disabled(func() bool { return f.busy != "" })
			ui.Button(a.t(i18n.SettingsZeta2FACancelEnroll)).
				Disabled(func() bool { return f.busy != "" }).
				OnClick(func() { a.cancelZetaTwoFAEnrollment(st) })
		})
	})
}

func (a *App) renderZeta2FADisableCard(st *settingsState, f *zetaTwoFASettingsState) {
	zetaCard(func() {
		if !f.confirmDisable {
			ui.Button(a.t(i18n.SettingsZeta2FADisable)).
				Label(a.t(i18n.SettingsZeta2FADisable)).
				Disabled(func() bool { return f.busy != "" || f.loading }).
				OnClick(func() { a.requestZetaTwoFADisable(st) })
			return
		}
		ui.Text(a.t(i18n.SettingsZeta2FADisableConfirm)).Style(
			s.FontSize(theme.FontSM), s.FontWeight(s.Semibold), s.Wrap(true),
		)
		ui.Text(a.t(i18n.SettingsZeta2FADisableWarning)).Style(
			s.FontSize(theme.FontXS), s.TextColor(s.Palette.Warning), s.Wrap(true),
		)
		ui.Row().Style(
			s.Width(s.Fill), s.Direction(s.Horizontal), s.Align(s.Center),
			s.Gap(theme.SpaceSM), s.Wrap(true),
		).Children(func() {
			confirmBtn := widgets.PrimaryButton(a.t(i18n.SettingsZeta2FADisableButton), func() {
				a.confirmZetaTwoFADisable(st)
			})
			confirmBtn.Disabled(func() bool { return f.busy != "" })
			ui.Button(a.t(i18n.SettingsZetaCancel)).
				Disabled(func() bool { return f.busy != "" }).
				OnClick(func() { a.cancelZetaTwoFADisable(st) })
		})
	})
}

func (a *App) renderZetaIMSettings(st *settingsState) {
	if st == nil {
		return
	}
	a.ensureZetaSectionLoaded(st, zetaSectionChannels)
	z := a.ensureZetaCoreState(st)
	im := &z.im
	ui.Column().Style(
		s.Width(s.Fill), s.Gap(theme.SpaceMD), s.Align(s.Stretch),
	).Children(func() {
		a.renderZetaReloadRow(func() { a.reloadZetaIM(st) }, im.loading || im.busy != "")
		ui.Text(a.t(i18n.SettingsZetaIMManageHint)).Style(
			s.FontSize(theme.FontXS), muted, s.Wrap(true),
		)
		a.renderZetaMessages(im.actionErr, im.notice)
		if im.offline {
			a.renderZetaOfflineCard(func() { a.reloadZetaIM(st) })
			return
		}
		if im.loading && !im.loaded {
			ui.Text(a.t(i18n.SettingsLoading)).Style(s.FontSize(theme.FontSM), muted)
			return
		}
		if im.err != "" {
			a.renderZetaErrorCard(im.err, func() { a.reloadZetaIM(st) })
			return
		}
		if !im.loaded {
			ui.Text(a.t(i18n.SettingsLoading)).Style(s.FontSize(theme.FontSM), muted)
			return
		}
		a.renderZetaChannelsSection(st, im)
		a.renderZetaIMAgentsSection(im)
		a.renderZetaIMBindingsSection(im)
		a.renderZetaIMConversationsSection(im)
		a.renderZetaPageButtons(st, []zetaPageButton{
			{page: "im", label: i18n.SettingsZetaOpenIMPage},
			{page: "settings", label: i18n.SettingsZetaOpenSettingsPage},
		})
	})
}

func (a *App) renderZetaSectionHeading(label i18n.Key) {
	ui.Text(a.t(label)).Style(s.FontSize(theme.FontMD), s.FontWeight(s.Semibold), s.Wrap(true))
}

func (a *App) renderZetaChannelsSection(st *settingsState, im *zetaIMSettingsState) {
	ui.Column().Style(s.Width(s.Fill), s.Gap(theme.SpaceSM), s.Align(s.Stretch)).Children(func() {
		a.renderZetaSectionHeading(i18n.SettingsZetaChannelsTitle)
		if len(im.instances) == 0 {
			ui.Text(a.t(i18n.SettingsZetaChannelsEmpty)).Style(s.FontSize(theme.FontSM), muted)
			return
		}
		for _, instance := range im.instances {
			instance := instance
			a.renderZetaChannelCard(st, im, instance)
		}
	})
}

func (a *App) renderZetaChannelCard(st *settingsState, im *zetaIMSettingsState, instance zetaChannelInstance) {
	name := strings.TrimSpace(instance.Label)
	if name == "" {
		name = instance.ID
	}
	var status *zetaChannelStatus
	for i := range im.statuses {
		if im.statuses[i].ID == instance.ID {
			status = &im.statuses[i]
			break
		}
	}
	busy := im.busy == "channel:"+instance.ID
	zetaCard(func() {
		ui.Row().Style(
			s.Width(s.Fill), s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(theme.SpaceSM),
		).Children(func() {
			ui.Text(name).Style(
				s.FontSize(theme.FontSM), s.FontWeight(s.Semibold), s.SingleLine(true),
			)
			if instance.Platform != "" {
				ui.Text(instance.Platform).Style(s.FontSize(theme.FontXS), muted, s.SingleLine(true))
			}
			ui.Box().Style(s.Grow(1))
			if busy {
				ui.Text(a.t(i18n.SettingsZetaWorking)).Style(
					s.FontSize(theme.FontXS), s.TextColor(s.Palette.Warning), s.SingleLine(true),
				)
			}
			enabledLabel := a.t(i18n.SettingsZetaChannelDisabled)
			enabledColor := s.Palette.TextMuted
			if instance.Enabled {
				enabledLabel = a.t(i18n.SettingsZetaChannelEnabled)
				enabledColor = s.Palette.Success
			}
			ui.Text(enabledLabel).Style(
				s.FontSize(theme.FontXS), s.FontWeight(s.Medium), s.TextColor(enabledColor), s.SingleLine(true),
			)
		})
		if strings.TrimSpace(instance.Note) != "" {
			ui.Text(instance.Note).Style(s.FontSize(theme.FontXS), muted, s.Wrap(true))
		}
		if status != nil {
			configured := a.t(i18n.SettingsZetaChannelMissingCreds)
			configuredColor := s.Palette.Warning
			if status.Configured {
				configured = a.t(i18n.SettingsZetaChannelConfigured)
				configuredColor = s.Palette.Success
			}
			ui.Text(configured).Style(s.FontSize(theme.FontXS), s.TextColor(configuredColor), s.Wrap(true))
		}
		runtimeLabel := a.t(i18n.SettingsZetaChannelStopped)
		runtimeColor := s.Palette.TextMuted
		switch {
		case status != nil && status.Running:
			runtimeLabel = a.t(i18n.SettingsZetaChannelRunning)
			runtimeColor = s.Palette.Success
		case !instance.Enabled:
			runtimeLabel = a.t(i18n.SettingsZetaChannelStopped)
		case status != nil && strings.TrimSpace(status.State) != "":
			runtimeLabel = a.tf(i18n.SettingsZetaChannelStateFormat, status.State)
			runtimeColor = s.Palette.Warning
		default:
			runtimeLabel = a.t(i18n.SettingsZetaChannelNotRunning)
			runtimeColor = s.Palette.Warning
		}
		ui.Text(runtimeLabel).Style(s.FontSize(theme.FontXS), s.TextColor(runtimeColor), s.Wrap(true))
		if status != nil {
			if strings.TrimSpace(status.Detail) != "" {
				ui.Text(status.Detail).Style(s.FontSize(theme.FontXS), muted, s.Wrap(true))
			}
			if strings.TrimSpace(status.LastError) != "" {
				ui.Text(a.tf(i18n.SettingsZetaChannelErrorFormat, status.LastError)).Style(
					s.FontSize(theme.FontXS), s.TextColor(s.Palette.Danger), s.Wrap(true),
				)
			}
			profile := strings.TrimSpace(status.AgentProfileLabel)
			if profile == "" {
				profile = strings.TrimSpace(status.AgentProfileID)
			}
			if profile != "" {
				ui.Text(a.tf(i18n.SettingsZetaChannelProfileFormat, profile)).Style(
					s.FontSize(theme.FontXS), muted, s.Wrap(true),
				)
			}
			if strings.TrimSpace(status.TargetDisplay) != "" {
				target := a.tf(i18n.SettingsZetaChannelTargetFormat, status.TargetDisplay)
				if !status.TargetAvailable {
					reason := strings.TrimSpace(status.TargetReason)
					if reason == "" {
						reason = a.t(i18n.SettingsZetaIMUnavailable)
					}
					target += " · " + a.tf(i18n.SettingsZetaTargetUnavailable, reason)
				}
				ui.Text(target).Style(s.FontSize(theme.FontXS), muted, s.Wrap(true))
			}
			ui.Text(a.tf(i18n.SettingsZetaChannelBoundPeersFmt, status.BoundPeers)).Style(
				s.FontSize(theme.FontXS), muted, s.Wrap(true),
			)
			if status.QRPending {
				ui.Text(a.t(i18n.SettingsZetaChannelQRPending)).Style(
					s.FontSize(theme.FontXS), s.TextColor(s.Palette.Warning), s.Wrap(true),
				)
			}
		}
		ui.Row().Style(
			s.Width(s.Fill), s.Direction(s.Horizontal), s.Align(s.Center),
			s.Gap(theme.SpaceSM), s.Wrap(true),
		).Children(func() {
			label := a.t(i18n.SettingsZetaChannelEnable)
			accessible := a.tf(i18n.SettingsZetaChannelEnableLabel, name)
			enable := true
			if instance.Enabled {
				label = a.t(i18n.SettingsZetaChannelDisable)
				accessible = a.tf(i18n.SettingsZetaChannelDisableLabel, name)
				enable = false
			}
			ui.Button(label).Label(accessible).
				Disabled(func() bool { return im.busy != "" || !validZetaChannelID(instance.ID) }).
				OnClick(func() { a.requestZetaChannelToggle(st, instance.ID, enable) })
		})
	})
}

func (a *App) renderZetaIMAgentsSection(im *zetaIMSettingsState) {
	ui.Column().Style(s.Width(s.Fill), s.Gap(theme.SpaceSM), s.Align(s.Stretch)).Children(func() {
		a.renderZetaSectionHeading(i18n.SettingsZetaIMProfilesTitle)
		if len(im.agents) == 0 {
			ui.Text(a.t(i18n.SettingsZetaIMProfilesEmpty)).Style(s.FontSize(theme.FontSM), muted)
			return
		}
		for _, profile := range im.agents {
			profile := profile
			name := strings.TrimSpace(profile.Label)
			if name == "" {
				name = profile.ID
			}
			zetaCard(func() {
				ui.Text(name).Style(s.FontSize(theme.FontSM), s.FontWeight(s.Semibold), s.Wrap(true))
				if profile.ID != "" {
					ui.Text(profile.ID).Selectable().Style(
						s.FontSize(theme.FontXS), s.Font("monospace"), muted, s.Wrap(true),
					)
				}
				if profile.TargetDisplay != "" {
					target := a.tf(i18n.SettingsZetaIMTargetFormat, profile.TargetDisplay)
					if !profile.TargetAvailable {
						reason := strings.TrimSpace(profile.TargetReason)
						if reason == "" {
							reason = a.t(i18n.SettingsZetaIMUnavailable)
						}
						target += " · " + a.tf(i18n.SettingsZetaTargetUnavailable, reason)
					}
					ui.Text(target).Style(s.FontSize(theme.FontXS), muted, s.Wrap(true))
				}
				if profile.Model != nil && (profile.Model.Provider != "" || profile.Model.Model != "") {
					ui.Text(a.tf(i18n.SettingsZetaIMModelFormat, profile.Model.Provider, profile.Model.Model)).Style(
						s.FontSize(theme.FontXS), muted, s.Wrap(true),
					)
				}
			})
		}
	})
}

func (a *App) renderZetaIMBindingsSection(im *zetaIMSettingsState) {
	ui.Column().Style(s.Width(s.Fill), s.Gap(theme.SpaceSM), s.Align(s.Stretch)).Children(func() {
		a.renderZetaSectionHeading(i18n.SettingsZetaIMBindingsTitle)
		if len(im.bindings) == 0 {
			ui.Text(a.t(i18n.SettingsZetaIMBindingsEmpty)).Style(s.FontSize(theme.FontSM), muted)
			return
		}
		for _, binding := range im.bindings {
			binding := binding
			title := binding.InstanceID
			if chat := strings.TrimSpace(binding.ChatID); chat != "" {
				if title != "" {
					title += " · "
				}
				title += chat
			}
			if strings.TrimSpace(title) == "" {
				title = binding.ID
			}
			zetaCard(func() {
				ui.Text(title).Style(s.FontSize(theme.FontSM), s.FontWeight(s.Semibold), s.Wrap(true))
				if binding.Role != "" {
					ui.Text(a.tf(i18n.SettingsZetaIMRoleFormat, binding.Role)).Style(
						s.FontSize(theme.FontXS), muted, s.Wrap(true),
					)
				}
				ui.Text(a.tf(i18n.SettingsZetaIMRoomFormat, a.zetaBindingRoomLabel(binding))).Style(
					s.FontSize(theme.FontXS), muted, s.Wrap(true),
				)
				ui.Text(a.tf(i18n.SettingsZetaIMConversationFormat, a.zetaBindingConversationName(im, binding))).Style(
					s.FontSize(theme.FontXS), muted, s.Wrap(true),
				)
				profile := strings.TrimSpace(binding.AgentProfileLabel)
				if profile == "" {
					profile = strings.TrimSpace(binding.AgentProfileID)
				}
				if profile != "" {
					ui.Text(a.tf(i18n.SettingsZetaIMProfileFormat, profile)).Style(
						s.FontSize(theme.FontXS), muted, s.Wrap(true),
					)
				}
				if strings.TrimSpace(binding.TargetDisplay) != "" {
					target := a.tf(i18n.SettingsZetaIMTargetFormat, binding.TargetDisplay)
					if !binding.TargetAvailable {
						reason := strings.TrimSpace(binding.TargetReason)
						if reason == "" {
							reason = a.t(i18n.SettingsZetaIMUnavailable)
						}
						target += " · " + a.tf(i18n.SettingsZetaTargetUnavailable, reason)
					}
					ui.Text(target).Style(s.FontSize(theme.FontXS), muted, s.Wrap(true))
				}
				if binding.Model != nil && (binding.Model.Provider != "" || binding.Model.Model != "") {
					ui.Text(a.tf(i18n.SettingsZetaIMModelFormat, binding.Model.Provider, binding.Model.Model)).Style(
						s.FontSize(theme.FontXS), muted, s.Wrap(true),
					)
				}
				if binding.NeedsReview {
					reason := strings.TrimSpace(binding.NeedsReviewReason)
					if reason == "" {
						reason = a.t(i18n.SettingsZetaIMUnavailable)
					}
					ui.Text(a.tf(i18n.SettingsZetaIMNeedsReviewFormat, reason)).Style(
						s.FontSize(theme.FontXS), s.TextColor(s.Palette.Warning), s.Wrap(true),
					)
				}
			})
		}
	})
}

func (a *App) renderZetaIMConversationsSection(im *zetaIMSettingsState) {
	ui.Column().Style(s.Width(s.Fill), s.Gap(theme.SpaceSM), s.Align(s.Stretch)).Children(func() {
		a.renderZetaSectionHeading(i18n.SettingsZetaIMConversationsTitle)
		if len(im.conversations) == 0 {
			ui.Text(a.t(i18n.SettingsZetaIMConversationsEmpty)).Style(s.FontSize(theme.FontSM), muted)
			return
		}
		for _, conversation := range im.conversations {
			conversation := conversation
			name := strings.TrimSpace(conversation.Name)
			if name == "" {
				name = a.t(i18n.SettingsZetaUntitledConversation)
			}
			zetaCard(func() {
				ui.Text(name).Style(s.FontSize(theme.FontSM), s.FontWeight(s.Semibold), s.Wrap(true))
				attached := a.t(i18n.SettingsZetaIMNotAttached)
				if conversation.Attached {
					attached = a.t(i18n.SettingsZetaIMAttached)
				}
				available := a.t(i18n.SettingsZetaIMUnavailable)
				if conversation.Available {
					available = a.t(i18n.SettingsZetaIMAvailable)
				}
				ui.Text(attached+" · "+available+" · "+a.tf(i18n.SettingsZetaIMEntrancesFormat, conversation.Entrances)).Style(
					s.FontSize(theme.FontXS), muted, s.Wrap(true),
				)
				if strings.TrimSpace(conversation.TargetDisplay) != "" {
					ui.Text(a.tf(i18n.SettingsZetaIMTargetFormat, conversation.TargetDisplay)).Style(
						s.FontSize(theme.FontXS), muted, s.Wrap(true),
					)
				}
				profile := strings.TrimSpace(conversation.AgentProfileLabel)
				if profile == "" {
					profile = strings.TrimSpace(conversation.AgentProfileID)
				}
				if profile != "" {
					ui.Text(a.tf(i18n.SettingsZetaIMProfileFormat, profile)).Style(
						s.FontSize(theme.FontXS), muted, s.Wrap(true),
					)
				}
				if conversation.Model != nil && (conversation.Model.Provider != "" || conversation.Model.Model != "") {
					ui.Text(a.tf(i18n.SettingsZetaIMModelFormat, conversation.Model.Provider, conversation.Model.Model)).Style(
						s.FontSize(theme.FontXS), muted, s.Wrap(true),
					)
				}
				if !conversation.Available && strings.TrimSpace(conversation.Reason) != "" {
					ui.Text(a.tf(i18n.SettingsZetaIMNeedsReviewFormat, conversation.Reason)).Style(
						s.FontSize(theme.FontXS), s.TextColor(s.Palette.Warning), s.Wrap(true),
					)
				}
			})
		}
	})
}

func (a *App) zetaBindingRoomLabel(binding zetaIMBinding) string {
	if label := strings.TrimSpace(binding.RoomDisplay); label != "" {
		return label
	}
	switch binding.Room {
	case "team":
		return a.t(i18n.SettingsZetaIMRoomTeam)
	case "mains":
		return a.t(i18n.SettingsZetaIMRoomMains)
	default:
		return a.t(i18n.SettingsZetaIMRoomMainOnly)
	}
}

func (a *App) zetaBindingConversationName(im *zetaIMSettingsState, binding zetaIMBinding) string {
	if name := strings.TrimSpace(binding.ConversationName); name != "" {
		return name
	}
	for _, conversation := range im.conversations {
		if conversation.ID == binding.SessionID && strings.TrimSpace(conversation.Name) != "" {
			return conversation.Name
		}
	}
	return a.t(i18n.SettingsZetaUntitledConversation)
}
