// Copyright 2026, Linxira OS
// SPDX-License-Identifier: Apache-2.0

package agentservice

import (
	"context"
	"encoding/json"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/wavetermdev/waveterm/pkg/acp"
	"github.com/wavetermdev/waveterm/pkg/wps"
)

func TestPanelRegistryPerPanelScopesAndAvailableCommands(t *testing.T) {
	const panelA = "native-test-a"
	const panelB = "native-test-b"
	t.Cleanup(func() {
		_ = AgentServiceInstance.PanelCloseFor(context.Background(), panelA)
		_ = AgentServiceInstance.PanelCloseFor(context.Background(), panelB)
	})

	a := panelForID(panelA)
	b := panelForID(panelB)
	if a == b {
		t.Fatal("distinct panel IDs must own independent panel sessions")
	}
	if a.scope() != PanelEventScope+":"+panelA || b.scope() != PanelEventScope+":"+panelB {
		t.Fatalf("panel scopes = %q / %q", a.scope(), b.scope())
	}
	if panelForID(panelA) != a {
		t.Fatal("panel registry did not keep a stable entry per panel ID")
	}
	if panelForID("") != agentPanel || panelForID("default") != agentPanel {
		t.Fatal("legacy default panel IDs must keep targeting the process-wide panel")
	}

	client := &recordingEventClient{events: make(chan wps.WaveEvent, 16)}
	wps.Broker.SetClient(client)
	t.Cleanup(func() { wps.Broker.SetClient(nil) })
	scopeA := PanelEventScope + ":" + panelA
	for _, eventName := range []string{wps.Event_AgentUpdate, wps.Event_AgentConfig} {
		wps.Broker.Subscribe("panel-registry-test", wps.SubscriptionRequest{
			Event:  eventName,
			Scopes: []string{scopeA},
		})
		name := eventName
		t.Cleanup(func() {
			wps.Broker.Unsubscribe("panel-registry-test", name)
		})
	}

	update := json.RawMessage(`{"sessionUpdate":"available_commands_update","availableCommands":[{"name":"plan","description":"Plan the work"}]}`)
	a.lock.Lock()
	a.sessionId = "sess-a"
	a.lock.Unlock()
	a.onUpdate(0, "sess-a", update)
	event := waitForEvent(t, client.events, func(event wps.WaveEvent) bool {
		if event.Event != wps.Event_AgentConfig {
			return false
		}
		data, ok := event.Data.(*acp.ConfigData)
		if !ok || data.SessionId != "sess-a" {
			return false
		}
		raw, _ := json.Marshal(data.AvailableCommands)
		return strings.Contains(string(raw), `"name":"plan"`)
	})
	if !event.HasScope(scopeA) {
		t.Fatalf("config event scopes = %v, want %q", event.Scopes, scopeA)
	}

	configA, err := AgentServiceInstance.PanelConfigFor(context.Background(), panelA)
	if err != nil {
		t.Fatalf("PanelConfigFor(panelA): %v", err)
	}
	rawA, _ := json.Marshal(configA.AvailableCommands)
	if !strings.Contains(string(rawA), `"name":"plan"`) {
		t.Fatalf("panel A available commands = %s", rawA)
	}
	configB, err := AgentServiceInstance.PanelConfigFor(context.Background(), panelB)
	if err != nil {
		t.Fatalf("PanelConfigFor(panelB): %v", err)
	}
	if configB.AvailableCommands != nil {
		t.Fatalf("panel B unexpectedly received panel A commands: %#v", configB.AvailableCommands)
	}

	if err := AgentServiceInstance.PanelCloseFor(context.Background(), panelA); err != nil {
		t.Fatalf("PanelCloseFor(panelA): %v", err)
	}
	if panelForID(panelA) == a {
		t.Fatal("PanelCloseFor did not drop the panel registry entry")
	}
	if panelForID(panelB) != b {
		t.Fatal("closing panel A disturbed panel B")
	}
}

func TestPanelStartProfileForPropagatesAndSwitchesProfile(t *testing.T) {
	executable, err := os.Executable()
	if err != nil {
		t.Fatalf("resolve test executable: %v", err)
	}
	t.Setenv("ZETACODE_PATH", executable)
	t.Setenv(fakePanelAgentEnv, "1")

	const panelID = "native-profile-test"
	cwd := t.TempDir()
	t.Cleanup(func() {
		_ = AgentServiceInstance.PanelCloseFor(context.Background(), panelID)
	})
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	if err := AgentServiceInstance.PanelStartProfileFor(ctx, panelID, "zetacode", cwd, "work"); err != nil {
		t.Fatalf("start work profile: %v", err)
	}
	panel := panelForID(panelID)
	running, same := panel.startMatches("zetacode", "work")
	if !running || !same {
		t.Fatalf("work child not recorded: running=%v same=%v profile=%q", running, same, panel.profile)
	}
	if _, same := panel.startMatches("zetacode", "personal"); same {
		t.Fatal("personal start reused a work child")
	}

	if err := AgentServiceInstance.PanelStartProfileFor(ctx, panelID, "zetacode", cwd, "personal"); err != nil {
		t.Fatalf("switch to personal: %v", err)
	}
	if panel.profile != "personal" {
		t.Fatalf("profile after switch = %q, want personal", panel.profile)
	}
	if err := AgentServiceInstance.PanelStartProfileFor(ctx, panelID, "zetacode", cwd, "../escape"); err == nil {
		t.Fatal("invalid profile was accepted")
	}
}
