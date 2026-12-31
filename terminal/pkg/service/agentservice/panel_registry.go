// Copyright 2026, Linxira OS
// SPDX-License-Identifier: Apache-2.0

package agentservice

import (
	"context"
	"fmt"
	"sync"
	"time"

	"github.com/wavetermdev/waveterm/pkg/acp"
	"github.com/wavetermdev/waveterm/pkg/tsgen/tsgenmeta"
)

// Multiple AI panels coexist: each panelId owns an independent ACP session
// (status, config, permissions, replay). The legacy Panel* RPCs keep targeting
// agentPanel (the default panel) for existing frontends/tests.
var panelRegistry = struct {
	sync.Mutex
	panels map[string]*panelSession
}{panels: make(map[string]*panelSession)}

func panelForID(panelID string) *panelSession {
	if panelID == "" || panelID == "default" {
		return agentPanel
	}
	panelRegistry.Lock()
	defer panelRegistry.Unlock()
	if panel, ok := panelRegistry.panels[panelID]; ok {
		return panel
	}
	panel := &panelSession{eventScope: PanelEventScope + ":" + panelID}
	panelRegistry.panels[panelID] = panel
	return panel
}

func removePanel(panelID string) {
	if panelID == "" || panelID == "default" {
		return
	}
	panelRegistry.Lock()
	delete(panelRegistry.panels, panelID)
	panelRegistry.Unlock()
}

func (*AgentService) PanelAgents_Meta() tsgenmeta.MethodMeta {
	return tsgenmeta.MethodMeta{Desc: "list ACP agents from agents.json (detected/install metadata)", ArgNames: []string{"ctx"}}
}
func (*AgentService) PanelStartFor_Meta() tsgenmeta.MethodMeta {
	return tsgenmeta.MethodMeta{Desc: "start one panel's ACP session with the selected catalog agent", ArgNames: []string{"ctx", "panelId", "agentId", "cwd"}}
}
func (*AgentService) PanelStartProfileFor_Meta() tsgenmeta.MethodMeta {
	return tsgenmeta.MethodMeta{Desc: "start one panel's ACP session under a named Zeta profile", ArgNames: []string{"ctx", "panelId", "agentId", "cwd", "profile"}}
}
func (*AgentService) PanelPromptFor_Meta() tsgenmeta.MethodMeta {
	return tsgenmeta.MethodMeta{Desc: "send a prompt to one panel's ACP session", ArgNames: []string{"ctx", "panelId", "text"}}
}
func (*AgentService) PanelCancelFor_Meta() tsgenmeta.MethodMeta {
	return tsgenmeta.MethodMeta{Desc: "cancel one panel's active turn", ArgNames: []string{"ctx", "panelId"}}
}
func (*AgentService) PanelStatusFor_Meta() tsgenmeta.MethodMeta {
	return tsgenmeta.MethodMeta{Desc: "get one panel's status", ArgNames: []string{"ctx", "panelId"}}
}
func (*AgentService) PanelConfigFor_Meta() tsgenmeta.MethodMeta {
	return tsgenmeta.MethodMeta{Desc: "get one panel's modes/config options", ArgNames: []string{"ctx", "panelId"}}
}
func (*AgentService) PanelLoadSessionFor_Meta() tsgenmeta.MethodMeta {
	return tsgenmeta.MethodMeta{Desc: "switch one panel to a stored ACP session", ArgNames: []string{"ctx", "panelId", "sessionId"}}
}
func (*AgentService) PanelCloseFor_Meta() tsgenmeta.MethodMeta {
	return tsgenmeta.MethodMeta{Desc: "close one panel's ACP session", ArgNames: []string{"ctx", "panelId"}}
}

// PanelAgents returns the effective agents.json catalog merged with defaults.
func (*AgentService) PanelAgents(ctx context.Context) ([]acp.AgentCatalogEntry, error) {
	return acp.LoadAgentCatalog()
}

// PanelStartFor starts or reuses one panel's session, selecting agentId.
func (*AgentService) PanelStartFor(ctx context.Context, panelID string, agentID string, cwd string) error {
	return AgentServiceInstance.PanelStartProfileFor(ctx, panelID, agentID, cwd, "")
}

// PanelStartProfileFor starts or reuses one panel's session under a named
// Zeta profile. A running child is reused only when both the agent and the
// profile match; switching either closes it first so a session can never be
// resumed across the profile boundary. Empty profile means the default.
func (*AgentService) PanelStartProfileFor(ctx context.Context, panelID string, agentID string, cwd string, profile string) error {
	panel := panelForID(panelID)
	normalized, err := normalizePanelProfile(profile)
	if err != nil {
		return err
	}
	running, sameStart := panel.startMatches(agentID, normalized)
	if running && !sameStart {
		panel.shutdown()
	}
	return panel.startAgent(ctx, cwd, agentID, normalized)
}

// PanelStartAgent is an explicit alias for PanelStartFor.
func (*AgentService) PanelStartAgent(ctx context.Context, panelID string, agentID string, cwd string) error {
	return AgentServiceInstance.PanelStartFor(ctx, panelID, agentID, cwd)
}

func (*AgentService) PanelPromptFor(ctx context.Context, panelID string, text string) error {
	return panelForID(panelID).prompt(ctx, text)
}

func (*AgentService) PanelCancelFor(ctx context.Context, panelID string) error {
	return panelForID(panelID).cancel()
}

func (*AgentService) PanelStatusFor(ctx context.Context, panelID string) (*acp.StatusData, error) {
	return panelForID(panelID).statusSnapshot(), nil
}

func (*AgentService) PanelConfigFor(ctx context.Context, panelID string) (*acp.ConfigData, error) {
	return panelForID(panelID).currentConfig(), nil
}

func (*AgentService) PanelListSessionsFor(ctx context.Context, panelID string) (*acp.ListSessionsResponse, error) {
	return panelForID(panelID).listSessions(ctx)
}

func (*AgentService) PanelLoadSessionFor(ctx context.Context, panelID string, sessionID string) (*acp.LoadSessionResult, error) {
	return panelForID(panelID).loadSession(ctx, sessionID)
}

func (*AgentService) PanelPendingPermissionsFor(ctx context.Context, panelID string) ([]*acp.PermissionRequestData, error) {
	return panelForID(panelID).pendingPermissionList(), nil
}

func (*AgentService) PanelRespondPermissionFor(ctx context.Context, panelID string, requestID string, optionID string) error {
	return panelForID(panelID).respondPermission(requestID, optionID)
}

func (*AgentService) PanelCloseFor(ctx context.Context, panelID string) error {
	if panelID == "" || panelID == "default" {
		agentPanel.shutdown()
		return nil
	}
	panelRegistry.Lock()
	panel := panelRegistry.panels[panelID]
	delete(panelRegistry.panels, panelID)
	panelRegistry.Unlock()
	if panel != nil {
		panel.shutdown()
	}
	return nil
}

// PanelSetModelFor changes one panel's model config option.
func (*AgentService) PanelSetModelFor(ctx context.Context, panelID string, modelID string) error {
	return panelForID(panelID).setModel(ctx, modelID)
}

// PanelSetConfigOptionFor changes any config option on one panel.
func (*AgentService) PanelSetConfigOptionFor(ctx context.Context, panelID string, configID string, value string) error {
	return panelForID(panelID).setConfigOption(ctx, configID, value)
}

// uniquePanelID is a small helper for callers creating ephemeral panel ids.
func uniquePanelID(prefix string) string {
	return fmt.Sprintf("%s-%d", prefix, time.Now().UnixNano())
}
