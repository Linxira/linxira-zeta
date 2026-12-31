// SPDX-License-Identifier: Apache-2.0

package shell

import (
	"encoding/json"
	"path/filepath"
	"strings"
	"sync"
	"testing"

	"github.com/egoist/mygo/ui"

	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/i18n"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/theme"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/wavesrv"
)

type agentPanelCall struct {
	Service string
	Method  string
	Args    []json.RawMessage
}

type agentPanelTestBackend struct {
	mu             sync.Mutex
	calls          []agentPanelCall
	catalog        []map[string]any
	statusByPanel  map[string]map[string]any
	configByPanel  map[string]map[string]any
	pendingByPanel map[string][]map[string]any
	startErr       map[string]error
}

func newAgentPanelTestBackend() *agentPanelTestBackend {
	return &agentPanelTestBackend{
		statusByPanel:  make(map[string]map[string]any),
		configByPanel:  make(map[string]map[string]any),
		pendingByPanel: make(map[string][]map[string]any),
		startErr:       make(map[string]error),
	}
}

func (b *agentPanelTestBackend) handle(service, method string, args []json.RawMessage) (any, error) {
	b.mu.Lock()
	b.calls = append(b.calls, agentPanelCall{
		Service: service,
		Method:  method,
		Args:    append([]json.RawMessage(nil), args...),
	})
	b.mu.Unlock()
	if service != "agent" {
		return nil, errUnexpectedService(service, method)
	}
	panelID := ""
	if len(args) > 0 && strings.HasPrefix(method, "Panel") && strings.HasSuffix(method, "For") {
		_ = json.Unmarshal(args[0], &panelID)
	}
	switch method {
	case "PanelAgents":
		b.mu.Lock()
		defer b.mu.Unlock()
		return b.catalog, nil
	case "PanelStartFor", "PanelStartProfileFor":
		b.mu.Lock()
		err := b.startErr[panelID]
		b.mu.Unlock()
		if err != nil {
			return nil, err
		}
		return nil, nil
	case "PanelPromptFor", "PanelCancelFor", "PanelRespondPermissionFor", "PanelCloseFor",
		"PanelSetModelFor", "PanelSetConfigOptionFor", "PanelLoadSessionFor":
		return nil, nil
	case "PanelStatusFor":
		b.mu.Lock()
		defer b.mu.Unlock()
		if data, ok := b.statusByPanel[panelID]; ok {
			return data, nil
		}
		return map[string]any{}, nil
	case "PanelConfigFor":
		b.mu.Lock()
		defer b.mu.Unlock()
		if data, ok := b.configByPanel[panelID]; ok {
			return data, nil
		}
		return map[string]any{}, nil
	case "PanelPendingPermissionsFor":
		b.mu.Lock()
		defer b.mu.Unlock()
		if data, ok := b.pendingByPanel[panelID]; ok {
			return data, nil
		}
		return []map[string]any{}, nil
	default:
		return nil, errUnexpectedService(service, method)
	}
}

func (b *agentPanelTestBackend) callsOf(method string) []agentPanelCall {
	b.mu.Lock()
	defer b.mu.Unlock()
	var out []agentPanelCall
	for _, call := range b.calls {
		if call.Method == method {
			out = append(out, call)
		}
	}
	return out
}

func (b *agentPanelTestBackend) agentCalls() []agentPanelCall {
	b.mu.Lock()
	defer b.mu.Unlock()
	var out []agentPanelCall
	for _, call := range b.calls {
		if call.Service == "agent" {
			out = append(out, call)
		}
	}
	return out
}

func agentPanelCallArg(t *testing.T, call agentPanelCall, index int, dst any) {
	t.Helper()
	if index >= len(call.Args) {
		t.Fatalf("%s missing argument %d (args=%v)", call.Method, index, call.Args)
	}
	if err := json.Unmarshal(call.Args[index], dst); err != nil {
		t.Fatalf("%s argument %d: %v", call.Method, index, err)
	}
}

func agentPanelStartArgs(t *testing.T, call agentPanelCall) (panelID, agentID, cwd, profile string) {
	t.Helper()
	if len(call.Args) != 3 && len(call.Args) != 4 {
		t.Fatalf("%s args = %v, want 3 or 4", call.Method, call.Args)
	}
	agentPanelCallArg(t, call, 0, &panelID)
	agentPanelCallArg(t, call, 1, &agentID)
	agentPanelCallArg(t, call, 2, &cwd)
	if len(call.Args) == 4 {
		agentPanelCallArg(t, call, 3, &profile)
	}
	return panelID, agentID, cwd, profile
}

// startCalls folds the legacy and profile-aware start RPCs into one ordered
// list so the UI tests do not care which spelling the native shell uses.
func (b *agentPanelTestBackend) startCalls() []agentPanelCall {
	b.mu.Lock()
	defer b.mu.Unlock()
	var out []agentPanelCall
	for _, call := range b.calls {
		if call.Method == "PanelStartFor" || call.Method == "PanelStartProfileFor" {
			out = append(out, call)
		}
	}
	return out
}

func newAgentPanelTestApp(t *testing.T, backend *agentPanelTestBackend) (*App, *shellRPCFake, *ui.Tester) {
	t.Helper()
	t.Setenv("MYGO_GHOSTTY_VT", t.TempDir()+"/missing-ghostty-vt.dll")
	fake, client, rpc := newShellRPCFake(t, func(cmd string, raw json.RawMessage) (any, error) {
		if cmd == "getfullconfig" {
			return map[string]any{"settings": map[string]any{}, "connections": map[string]any{}}, nil
		}
		return nil, nil
	})
	fake.mu.Lock()
	fake.serviceHandler = backend.handle
	fake.mu.Unlock()
	app := NewApp(client)
	app.applyFullConfig(map[string]any{"app:language": "en"}, "1.0.0", "")
	attachShellRPC(app, client, rpc)
	snap := testSnapshot("term", map[string]any{"title": "Terminal", "view": "term", "controller": "shell"})
	app.Snapshot.Set(snap)
	app.Tabs.Set([]TabEntry{{ID: "tab-1", Name: "Work"}})
	app.Workspaces.Set([]WorkspaceEntry{{ID: "ws-1", Name: "Main", Active: true}})
	tt := ui.NewTester(app.View, 1200, 800)
	t.Cleanup(tt.Close)
	t.Cleanup(app.Close)
	return app, fake, tt
}

func TestAgentPanelRailCatalogSelectionAndMultiPanelIsolation(t *testing.T) {
	backend := newAgentPanelTestBackend()
	backend.catalog = []map[string]any{
		{"id": "zetacode", "name": "Zeta Code", "tier": "bundled"},
		{"id": "claude", "name": "Claude", "tier": "first-class-acp"},
	}
	app, _, tt := newAgentPanelTestApp(t, backend)
	tt.Frame()
	if _, ok := tt.Find("Agent"); !ok {
		t.Fatalf("right rail missing Agent entry: %v", tt.Texts())
	}
	if err := tt.Click("Open agent panel"); err != nil {
		t.Fatalf("open agent panel: %v", err)
	}
	waitForShellTestUI(t, tt, "agent panel open with catalog", func() bool {
		return app.agentPanelOpen.Peek() &&
			len(app.agentPanels) == 1 &&
			app.agentCatalogLoaded &&
			tt.HasText("Zeta Code") &&
			tt.HasText("bundled")
	})
	panel1ID := app.agentPanels[0].id
	if !strings.HasPrefix(panel1ID, "native-win-1-") {
		t.Fatalf("panel 1 id = %q, want native-win-1-*", panel1ID)
	}
	if app.agentPanelByID(panel1ID) == nil {
		t.Fatalf("panel 1 not registered under %q", panel1ID)
	}
	if len(backend.callsOf("PanelAgents")) == 0 {
		t.Fatal("catalog was not loaded with PanelAgents")
	}
	// Pick another agent for panel 1.
	if err := tt.Click("Change agent"); err != nil {
		t.Fatalf("open agent picker: %v", err)
	}
	tt.Frame()
	if !tt.HasText("Claude · first-class-acp") {
		t.Fatalf("agent picker missing catalog entry: %v", tt.Texts())
	}
	if err := tt.Click("Claude · first-class-acp"); err != nil {
		t.Fatalf("pick Claude: %v", err)
	}
	waitForShellTestUI(t, tt, "Claude selected", func() bool {
		panel := app.agentPanelByID(panel1ID)
		return panel != nil && panel.agentID == "claude" &&
			tt.HasText("Claude") && tt.HasText("first-class-acp")
	})
	if len(backend.startCalls()) != 0 {
		t.Fatal("selecting an agent before Start must not start a session")
	}
	if err := tt.Focus("Working directory"); err != nil {
		t.Fatalf("focus panel 1 cwd: %v", err)
	}
	tt.Type("C:/work/one")
	tt.Frame()
	if err := tt.Click("Start"); err != nil {
		t.Fatalf("start panel 1: %v", err)
	}
	waitForShellTest(t, "panel 1 start RPC", func() bool {
		return len(backend.startCalls()) >= 1
	})
	panelID, agentID, cwd, _ := agentPanelStartArgs(t, backend.startCalls()[0])
	if panelID != panel1ID || agentID != "claude" || cwd != "C:/work/one" {
		t.Fatalf("panel 1 start = (%q, %q, %q), want (%s, claude, C:/work/one)", panelID, agentID, cwd, panel1ID)
	}
	waitForShellTestUI(t, tt, "panel 1 idle", func() bool {
		return tt.HasText("Idle")
	})

	// Create a second concurrent panel with a distinct ID and agent/cwd.
	if err := tt.Click("New agent panel"); err != nil {
		t.Fatalf("new agent panel: %v", err)
	}
	waitForShellTestUI(t, tt, "second panel active", func() bool {
		return len(app.agentPanels) == 2 &&
			app.agentActivePanelID == app.agentPanels[1].id &&
			tt.HasText("Agent 2")
	})
	panel2ID := app.agentPanels[1].id
	if panel2ID == panel1ID || !strings.HasPrefix(panel2ID, "native-win-1-") {
		t.Fatalf("panel 2 id = %q, panel 1 id = %q", panel2ID, panel1ID)
	}
	panel1Scope := "agent:panel:" + panel1ID
	panel2Scope := "agent:panel:" + panel2ID
	if err := tt.Focus("Working directory"); err != nil {
		t.Fatalf("focus panel 2 cwd: %v", err)
	}
	tt.Type("C:/work/two")
	tt.Frame()
	if err := tt.Click("Start"); err != nil {
		t.Fatalf("start panel 2: %v", err)
	}
	waitForShellTest(t, "panel 2 start RPC", func() bool {
		return len(backend.startCalls()) >= 2
	})
	panelID, agentID, cwd, _ = agentPanelStartArgs(t, backend.startCalls()[1])
	if panelID != panel2ID || agentID != "zetacode" || cwd != "C:/work/two" {
		t.Fatalf("panel 2 start = (%q, %q, %q), want (%s, zetacode, C:/work/two)", panelID, agentID, cwd, panel2ID)
	}
	waitForShellTestUI(t, tt, "panel 2 idle", func() bool {
		return tt.HasText("Idle")
	})

	// Streaming updates are routed by the per-panel scope and stay isolated.
	app.handleAgentEvent(wavesrv.WaveEvent{
		Event:  "agent:update",
		Scopes: []string{panel1Scope},
		Data: map[string]any{
			"sessionid": "sess-1",
			"update": map[string]any{
				"sessionUpdate": "agent_message_chunk",
				"content":       map[string]any{"type": "text", "text": "hello from one"},
			},
		},
	})
	waitForShellTestUI(t, tt, "panel 1 update applied", func() bool {
		panel := app.agentPanelByID(panel1ID)
		return panel != nil && len(panel.messages) > 0 &&
			strings.Contains(panel.messages[len(panel.messages)-1].Text, "hello from one")
	})
	if tt.HasText("hello from one") {
		t.Fatalf("panel 1 event leaked into active panel 2: %v", tt.Texts())
	}
	if err := tt.Click("Agent 1"); err != nil {
		t.Fatalf("switch to Agent 1: %v", err)
	}
	waitForShellTestUI(t, tt, "Agent 1 transcript visible", func() bool {
		return app.agentActivePanelID == panel1ID && tt.HasText("hello from one")
	})
	app.handleAgentEvent(wavesrv.WaveEvent{
		Event:  "agent:update",
		Scopes: []string{panel2Scope},
		Data: map[string]any{
			"sessionid": "sess-2",
			"update": map[string]any{
				"sessionUpdate": "agent_message_chunk",
				"content":       map[string]any{"type": "text", "text": "hello from two"},
			},
		},
	})
	waitForShellTestUI(t, tt, "panel 2 update applied", func() bool {
		panel := app.agentPanelByID(panel2ID)
		return panel != nil && len(panel.messages) > 0 &&
			strings.Contains(panel.messages[len(panel.messages)-1].Text, "hello from two")
	})
	tt.Frame()
	if tt.HasText("hello from two") {
		t.Fatalf("panel 2 event leaked into active panel 1: %v", tt.Texts())
	}
	if err := tt.Click("Agent 2"); err != nil {
		t.Fatalf("switch to Agent 2: %v", err)
	}
	waitForShellTestUI(t, tt, "Agent 2 transcript visible", func() bool {
		return app.agentActivePanelID == panel2ID &&
			tt.HasText("hello from two") && !tt.HasText("hello from one")
	})
	if err := tt.Click("Agent 1"); err != nil {
		t.Fatalf("switch back to Agent 1: %v", err)
	}
	waitForShellTestUI(t, tt, "Agent 1 transcript restored", func() bool {
		return app.agentActivePanelID == panel1ID &&
			tt.HasText("hello from one") && !tt.HasText("hello from two")
	})

	// Switching the agent of a running panel restarts that panel's session
	// with the selected agent and its own cwd; the other panel is unaffected.
	if err := tt.Click("Change agent"); err != nil {
		t.Fatalf("reopen agent picker: %v", err)
	}
	tt.Frame()
	if err := tt.Click("Zeta Code · bundled"); err != nil {
		t.Fatalf("pick Zeta Code: %v", err)
	}
	waitForShellTest(t, "agent switch restart RPC", func() bool {
		return len(backend.startCalls()) >= 3
	})
	panelID, agentID, cwd, _ = agentPanelStartArgs(t, backend.startCalls()[2])
	if panelID != panel1ID || agentID != "zetacode" || cwd != "C:/work/one" {
		t.Fatalf("switch start = (%q, %q, %q), want (%s, zetacode, C:/work/one)", panelID, agentID, cwd, panel1ID)
	}
	waitForShellTestUI(t, tt, "panel 1 switched to Zeta Code", func() bool {
		panel := app.agentPanelByID(panel1ID)
		return panel != nil && panel.agentID == "zetacode" && tt.HasText("bundled")
	})

	// Top-right close control closes the active panel through PanelCloseFor.
	closeRect, ok := tt.Find("Close agent panel")
	if !ok {
		t.Fatalf("close control missing: %v", tt.Texts())
	}
	if closeRect.Y > 80 || closeRect.X+closeRect.W < 1200-theme.RightRailWidth-16 {
		t.Fatalf("close control is not in the panel's top-right: %+v", closeRect)
	}
	if err := tt.Click("Close agent panel"); err != nil {
		t.Fatalf("close active panel: %v", err)
	}
	waitForShellTest(t, "panel 1 close RPC", func() bool {
		return len(backend.callsOf("PanelCloseFor")) >= 1
	})
	agentPanelCallArg(t, backend.callsOf("PanelCloseFor")[0], 0, &panelID)
	if panelID != panel1ID {
		t.Fatalf("first close panel = %q, want %s", panelID, panel1ID)
	}
	waitForShellTestUI(t, tt, "remaining panel active", func() bool {
		return len(app.agentPanels) == 1 && app.agentActivePanelID == panel2ID && app.agentPanelOpen.Peek()
	})
	if err := tt.Click("Close agent panel"); err != nil {
		t.Fatalf("close last panel: %v", err)
	}
	waitForShellTest(t, "panel 2 close RPC", func() bool {
		return len(backend.callsOf("PanelCloseFor")) >= 2
	})
	agentPanelCallArg(t, backend.callsOf("PanelCloseFor")[1], 0, &panelID)
	if panelID != panel2ID {
		t.Fatalf("second close panel = %q, want %s", panelID, panel2ID)
	}
	waitForShellTestUI(t, tt, "dock hidden after closing last panel", func() bool {
		return len(app.agentPanels) == 0 && !app.agentPanelOpen.Peek() && !tt.HasText("Close agent panel")
	})

	// Only per-panel RPCs (plus the catalog) are allowed; the legacy singleton
	// Panel* methods must never be called.
	for _, call := range backend.agentCalls() {
		switch call.Method {
		case "PanelAgents",
			"PanelStartFor", "PanelStartProfileFor", "PanelPromptFor", "PanelCancelFor", "PanelStatusFor",
			"PanelConfigFor", "PanelPendingPermissionsFor", "PanelRespondPermissionFor",
			"PanelCloseFor", "PanelSetModelFor", "PanelSetConfigOptionFor", "PanelLoadSessionFor":
		default:
			t.Fatalf("unexpected agent RPC %q (legacy singleton or panel registry misuse)", call.Method)
		}
	}
}

func TestAgentPanelPromptStreamingCommandsPermissionsAndStatus(t *testing.T) {
	backend := newAgentPanelTestBackend()
	backend.catalog = []map[string]any{
		{"id": "zetacode", "name": "Zeta Code", "tier": "bundled"},
	}
	app, _, tt := newAgentPanelTestApp(t, backend)
	tt.Frame()
	if err := tt.Click("Open agent panel"); err != nil {
		t.Fatalf("open agent panel: %v", err)
	}
	waitForShellTestUI(t, tt, "catalog loaded", func() bool {
		return len(app.agentPanels) == 1 && tt.HasText("Zeta Code") && tt.HasText("bundled")
	})
	expectedPanelID := app.agentPanels[0].id
	panelScope := "agent:panel:" + expectedPanelID
	backend.mu.Lock()
	backend.configByPanel[expectedPanelID] = map[string]any{
		"sessionid": "sess-1",
		"availablecommands": []map[string]any{
			{"name": "help", "description": "Show help"},
		},
	}
	backend.mu.Unlock()
	if err := tt.Click("Start"); err != nil {
		t.Fatalf("start panel: %v", err)
	}
	waitForShellTestUI(t, tt, "started idle with initial commands", func() bool {
		panel := app.agentPanelByID(expectedPanelID)
		return panel != nil && panel.started && tt.HasText("Idle") &&
			tt.HasText("/help") && tt.HasText("Show help")
	})

	// Prompt input and send.
	if err := tt.Focus("Prompt"); err != nil {
		t.Fatalf("focus prompt: %v", err)
	}
	tt.Type("hello agent")
	tt.Frame()
	if err := tt.Click("Send"); err != nil {
		t.Fatalf("send prompt: %v", err)
	}
	waitForShellTest(t, "prompt RPC", func() bool { return len(backend.callsOf("PanelPromptFor")) >= 1 })
	panelID, text := "", ""
	agentPanelCallArg(t, backend.callsOf("PanelPromptFor")[0], 0, &panelID)
	agentPanelCallArg(t, backend.callsOf("PanelPromptFor")[0], 1, &text)
	if panelID != expectedPanelID || text != "hello agent" {
		t.Fatalf("PanelPromptFor args = (%q, %q), want (%s, hello agent)", panelID, text, expectedPanelID)
	}
	waitForShellTestUI(t, tt, "user prompt visible", func() bool {
		return tt.HasText("hello agent")
	})

	// Streaming thought, assistant text and tool updates.
	app.handleAgentEvent(wavesrv.WaveEvent{
		Event:  "agent:update",
		Scopes: []string{panelScope},
		Data: map[string]any{
			"sessionid": "sess-1",
			"update": map[string]any{
				"sessionUpdate": "agent_thought_chunk",
				"content":       map[string]any{"type": "text", "text": "thinking hard"},
			},
		},
	})
	app.handleAgentEvent(wavesrv.WaveEvent{
		Event:  "agent:update",
		Scopes: []string{panelScope},
		Data: map[string]any{
			"sessionid": "sess-1",
			"update": map[string]any{
				"sessionUpdate": "agent_message_chunk",
				"content":       map[string]any{"type": "text", "text": "hello "},
			},
		},
	})
	app.handleAgentEvent(wavesrv.WaveEvent{
		Event:  "agent:update",
		Scopes: []string{panelScope},
		Data: map[string]any{
			"sessionid": "sess-1",
			"update": map[string]any{
				"sessionUpdate": "agent_message_chunk",
				"content":       map[string]any{"type": "text", "text": "world"},
			},
		},
	})
	app.handleAgentEvent(wavesrv.WaveEvent{
		Event:  "agent:update",
		Scopes: []string{panelScope},
		Data: map[string]any{
			"sessionid": "sess-1",
			"update": map[string]any{
				"sessionUpdate": "tool_call",
				"toolCallId":    "tool-1",
				"title":         "Read file",
				"kind":          "read",
				"status":        "pending",
			},
		},
	})
	waitForShellTestUI(t, tt, "streamed transcript", func() bool {
		return tt.HasText("Thought") && tt.HasText("thinking hard") &&
			tt.HasText("hello world") && tt.HasText("Read file")
	})
	app.handleAgentEvent(wavesrv.WaveEvent{
		Event:  "agent:update",
		Scopes: []string{panelScope},
		Data: map[string]any{
			"sessionid": "sess-1",
			"update": map[string]any{
				"sessionUpdate": "tool_call_update",
				"toolCallId":    "tool-1",
				"status":        "completed",
			},
		},
	})
	waitForShellTestUI(t, tt, "tool completed", func() bool {
		return tt.HasText("Read file") && tt.HasText("completed")
	})

	// Cancel the active turn.
	if err := tt.Click("Cancel"); err != nil {
		t.Fatalf("cancel turn: %v", err)
	}
	waitForShellTest(t, "cancel RPC", func() bool { return len(backend.callsOf("PanelCancelFor")) >= 1 })
	panelID = ""
	agentPanelCallArg(t, backend.callsOf("PanelCancelFor")[0], 0, &panelID)
	if panelID != expectedPanelID {
		t.Fatalf("PanelCancelFor panel = %q, want %s", panelID, expectedPanelID)
	}

	// Advertised available_commands_update replaces the command list visibly.
	app.handleAgentEvent(wavesrv.WaveEvent{
		Event:  "agent:update",
		Scopes: []string{panelScope},
		Data: map[string]any{
			"sessionid": "sess-1",
			"update": map[string]any{
				"sessionUpdate": "available_commands_update",
				"availableCommands": []map[string]any{
					{"name": "plan", "description": "Plan the work"},
					{"name": "compact", "description": "Compact the history"},
				},
			},
		},
	})
	waitForShellTestUI(t, tt, "available commands visible", func() bool {
		return tt.HasText("/plan") && tt.HasText("Plan the work") &&
			tt.HasText("/compact") && tt.HasText("Compact the history")
	})
	// The consumed config event also carries AvailableCommands.
	app.handleAgentEvent(wavesrv.WaveEvent{
		Event:  "agent:config",
		Scopes: []string{panelScope},
		Data: map[string]any{
			"sessionid": "sess-1",
			"availablecommands": []map[string]any{
				{"name": "review", "description": "Review changes"},
			},
		},
	})
	waitForShellTestUI(t, tt, "config commands visible", func() bool {
		return tt.HasText("/review") && tt.HasText("Review changes") && !tt.HasText("/plan")
	})

	// Permission prompts map Allow once / Always allow / Deny to ACP options.
	permissionOptions := []map[string]any{
		{"optionId": "opt-once", "name": "Allow once", "kind": "allow_once"},
		{"optionId": "opt-always", "name": "Always", "kind": "allow_always"},
		{"optionId": "opt-deny", "name": "Reject", "kind": "reject_once"},
	}
	sendPermission := func(requestID string) {
		t.Helper()
		app.handleAgentEvent(wavesrv.WaveEvent{
			Event:  "agent:permission",
			Scopes: []string{panelScope},
			Data: map[string]any{
				"sessionid": "sess-1",
				"requestid": requestID,
				"toolcall": map[string]any{
					"toolCallId": "tool-" + requestID,
					"title":      "Run command",
					"kind":       "execute",
				},
				"options": permissionOptions,
			},
		})
		waitForShellTestUI(t, tt, "permission prompt "+requestID, func() bool {
			return tt.HasText("Permission required") && tt.HasText("Run command")
		})
	}
	clickPermission := func(label, requestID, wantOption string) {
		t.Helper()
		before := len(backend.callsOf("PanelRespondPermissionFor"))
		if err := tt.Click(label); err != nil {
			t.Fatalf("click %s: %v", label, err)
		}
		waitForShellTest(t, "permission response "+label, func() bool {
			return len(backend.callsOf("PanelRespondPermissionFor")) > before
		})
		call := backend.callsOf("PanelRespondPermissionFor")[before]
		var gotPanel, gotRequest, gotOption string
		agentPanelCallArg(t, call, 0, &gotPanel)
		agentPanelCallArg(t, call, 1, &gotRequest)
		agentPanelCallArg(t, call, 2, &gotOption)
		if gotPanel != expectedPanelID || gotRequest != requestID || gotOption != wantOption {
			t.Fatalf("%s = (%q, %q, %q), want (%s, %q, %q)",
				label, gotPanel, gotRequest, gotOption, expectedPanelID, requestID, wantOption)
		}
		waitForShellTestUI(t, tt, "permission prompt cleared "+requestID, func() bool {
			return !tt.HasText("Permission required")
		})
	}
	sendPermission("req-1")
	clickPermission("Allow once", "req-1", "opt-once")
	sendPermission("req-2")
	clickPermission("Always", "req-2", "opt-always")
	sendPermission("req-3")
	clickPermission("Deny", "req-3", "opt-deny")
	// A cancelled permission (agent-side) clears the prompt through the
	// agent:permissiondone event.
	sendPermission("req-4")
	app.handleAgentEvent(wavesrv.WaveEvent{
		Event:  "agent:permissiondone",
		Scopes: []string{panelScope},
		Data:   map[string]any{"requestid": "req-4", "cancelled": true},
	})
	waitForShellTestUI(t, tt, "cancelled permission cleared", func() bool {
		return !tt.HasText("Permission required")
	})

	// Session status and error updates.
	app.handleAgentEvent(wavesrv.WaveEvent{
		Event:  "agent:status",
		Scopes: []string{panelScope},
		Data:   map[string]any{"status": "running", "sessionid": "sess-1", "version": 1},
	})
	waitForShellTestUI(t, tt, "running status", func() bool {
		return tt.HasText("Running")
	})
	app.handleAgentEvent(wavesrv.WaveEvent{
		Event:  "agent:status",
		Scopes: []string{panelScope},
		Data:   map[string]any{"status": "error", "sessionid": "sess-1", "error": "backend exploded", "version": 2},
	})
	waitForShellTestUI(t, tt, "error status", func() bool {
		return tt.HasText("Error") && tt.HasText("backend exploded")
	})

	// Stop closes the panel session through PanelCloseFor and restores Start.
	if err := tt.Click("Stop"); err != nil {
		t.Fatalf("stop panel: %v", err)
	}
	waitForShellTest(t, "stop close RPC", func() bool { return len(backend.callsOf("PanelCloseFor")) >= 1 })
	panelID = ""
	agentPanelCallArg(t, backend.callsOf("PanelCloseFor")[0], 0, &panelID)
	if panelID != expectedPanelID {
		t.Fatalf("PanelCloseFor panel = %q, want %s", panelID, expectedPanelID)
	}
	waitForShellTestUI(t, tt, "stopped state", func() bool {
		return tt.HasText("Stopped") && tt.HasText("Start")
	})
}

func TestPickAgentPanelPermissionOption(t *testing.T) {
	options := []agentPanelPermissionOption{
		{OptionID: "once", Kind: "allow_once"},
		{OptionID: "always", Kind: "allow_always"},
		{OptionID: "reject-once", Kind: "reject_once"},
		{OptionID: "reject-always", Kind: "reject_always"},
	}
	for _, tc := range []struct{ kind, want string }{
		{"allow_once", "once"},
		{"allow_always", "always"},
		{"reject_once", "reject-once"},
		{"reject_always", "reject-always"},
		{"bogus", ""},
	} {
		if got := pickAgentPanelPermissionOption(options, tc.kind); got != tc.want {
			t.Errorf("%s = %q, want %q", tc.kind, got, tc.want)
		}
	}
	if got := pickAgentPanelPermissionOption([]agentPanelPermissionOption{{OptionID: "x", Kind: "allow_once"}}, "allow_always"); got != "x" {
		t.Errorf("allow always fallback = %q, want x", got)
	}
	if got := pickAgentPanelPermissionOption([]agentPanelPermissionOption{{OptionID: "y", Kind: "reject_always"}}, "reject_once"); got != "y" {
		t.Errorf("deny fallback = %q, want y", got)
	}
	if got := pickAgentPanelPermissionOption([]agentPanelPermissionOption{{OptionID: "z", Kind: "allow_once"}}, "reject_once"); got != "" {
		t.Errorf("deny without reject options = %q, want empty", got)
	}
	if got := pickAgentPanelPermissionOption(nil, "allow_once"); got != "" {
		t.Errorf("empty options = %q, want empty", got)
	}
}

func TestAgentPanelCommandPaletteEntry(t *testing.T) {
	app := NewApp(nil)
	defer app.Close()
	found := false
	for _, item := range app.paletteCommands() {
		if item.ID == "view.agent" {
			found = true
			break
		}
	}
	if !found {
		t.Fatal("command palette missing view.agent entry")
	}
	app.openCommandPalette()
	app.runPaletteCommand("view.agent")
	if !app.agentPanelOpen.Peek() || len(app.agentPanels) != 1 {
		t.Fatalf("palette command did not open the agent panel: open=%v panels=%d", app.agentPanelOpen.Peek(), len(app.agentPanels))
	}
}

func TestAgentPanelLocalization(t *testing.T) {
	app := NewApp(nil)
	defer app.Close()
	app.applyFullConfig(map[string]any{"app:language": "en"}, "1.0.0", "")
	for _, tc := range []struct {
		key  i18n.Key
		want string
	}{
		{i18n.RailAgent, "Agent"},
		{i18n.AgentPanelClose, "Close agent panel"},
		{i18n.AgentPanelStart, "Start"},
		{i18n.AgentPanelAllowOnce, "Allow once"},
		{i18n.AgentPanelStatusWaitingPermission, "Waiting for approval"},
	} {
		if got := app.t(tc.key); got != tc.want {
			t.Errorf("en %s = %q, want %q", tc.key, got, tc.want)
		}
	}
	app.applyFullConfig(map[string]any{"app:language": "zh-CN"}, "1.0.0", "")
	for _, tc := range []struct {
		key  i18n.Key
		want string
	}{
		{i18n.RailAgent, "智能体"},
		{i18n.AgentPanelClose, "关闭智能体面板"},
		{i18n.AgentPanelStart, "启动"},
		{i18n.AgentPanelAllowOnce, "允许一次"},
		{i18n.AgentPanelStatusWaitingPermission, "等待批准"},
	} {
		if got := app.t(tc.key); got != tc.want {
			t.Errorf("zh %s = %q, want %q", tc.key, got, tc.want)
		}
	}
	if got := app.agentPanelStatusLabel("waiting_permission"); got != "等待批准" {
		t.Errorf("zh status label = %q, want 等待批准", got)
	}
}

func TestAgentPanelBindsTabProfileAndLaunchCommand(t *testing.T) {
	home := t.TempDir()
	t.Setenv("HOME", home)
	t.Setenv("USERPROFILE", home)
	t.Setenv("ZETA_CONFIG_DIR", ".zeta")
	t.Setenv("ZETA_DEFAULT_WORKSPACE", "")

	backend := newAgentPanelTestBackend()
	backend.catalog = []map[string]any{
		{"id": "zetacode", "name": "Zeta Code", "tier": "bundled"},
	}
	app, _, tt := newAgentPanelTestApp(t, backend)
	snap := testSnapshot("term", map[string]any{"title": "Terminal", "view": "term", "controller": "shell"})
	snap.Tab.Meta = map[string]any{profileMetaKey: launchProfileWork}
	app.Snapshot.Set(snap)
	app.addAgentPanelAndFocus()
	tt.Frame()

	panel := app.activeAgentPanel()
	if panel == nil || panel.profile != launchProfileWork {
		t.Fatalf("panel profile = %+v, want work", panel)
	}
	wantCwd := filepath.Join(home, ".zeta-work", "workspace")
	if got := strings.TrimSpace(panel.cwd.Peek()); got != wantCwd {
		t.Fatalf("panel cwd = %q, want %q", got, wantCwd)
	}
	if _, ok := tt.Find("Zeta Code Work"); !ok {
		t.Fatalf("launch button missing profile label: %v", tt.Texts())
	}
	if err := tt.Click("Zeta Code Work"); err != nil {
		t.Fatalf("start profiled panel: %v", err)
	}
	waitForShellTest(t, "profiled start RPC", func() bool {
		return len(backend.startCalls()) >= 1
	})
	gotPanel, agentID, cwd, profile := agentPanelStartArgs(t, backend.startCalls()[0])
	if gotPanel != panel.id || agentID != "zetacode" || cwd != wantCwd || profile != launchProfileWork {
		t.Fatalf("start = (%q, %q, %q, %q)", gotPanel, agentID, cwd, profile)
	}

	// Switching profile is a reset, never a resume: the old session id and
	// transcript are cleared before the next child starts.
	panel.sessionID = "sess-work"
	panel.messages = []agentPanelMessage{{Role: "user", Text: "work only"}}
	app.setAgentPanelProfile(panel.id, launchProfilePersonal)
	if panel.profile != launchProfilePersonal || panel.sessionID != "" || len(panel.messages) != 0 {
		t.Fatalf("profile switch kept old session state: %+v", panel)
	}
}
