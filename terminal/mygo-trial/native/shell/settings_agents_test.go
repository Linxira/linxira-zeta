// SPDX-License-Identifier: Apache-2.0

package shell

import (
	"encoding/json"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/egoist/mygo/ui"
)

func testAgentCatalogRows() []map[string]any {
	return []map[string]any{
		{
			"id": "zetacode", "name": "Zeta Code", "tier": "bundled",
			"description": "Zeta's own ACP agent (bundled CLI or self-fetched binary)",
			"acpCommand":  []string{"zetacode", "acp"},
			"platforms":   []string{"linux", "win32", "darwin"},
			"binary":      "zetacode",
		},
		{
			"id": "codex", "name": "Codex", "tier": "first-class-acp",
			"description":    "OpenAI Codex via its ACP adapter",
			"acpCommand":     []string{"codex-acp"},
			"platforms":      []string{"linux", "win32", "darwin"},
			"installPackage": "@agentclientprotocol/codex-acp", "installVersion": "2.18.0",
			"binary": "codex-acp",
		},
		{
			"id": "claude", "name": "Claude", "tier": "first-class-acp",
			"description":    "Anthropic Claude via its ACP adapter",
			"acpCommand":     []string{"claude-agent-acp"},
			"platforms":      []string{"linux", "win32", "darwin"},
			"installPackage": "@agentclientprotocol/claude-agent-acp", "installVersion": "0.119.2",
			"binary": "claude-agent-acp", "installed": true,
		},
		{
			"id": "future", "name": "Future Agent", "tier": "adapter-limited",
			"description":    "Not built for this platform yet",
			"acpCommand":     []string{"future-agent"},
			"platforms":      []string{"plan9"},
			"installPackage": "future-agent", "installVersion": "1.0.0",
		},
	}
}

// bindAppTestContext attaches the tester's MyGo UI context to the App so
// async RPC updates post back through the tester frame loop.
func bindAppTestContext(app *App) {
	if c := ui.Current(); c != nil {
		app.mu.Lock()
		app.ctx = c
		app.mu.Unlock()
	}
}

func TestAgentsSettingsCatalogInstallUninstallAndErrors(t *testing.T) {
	recorder := &serviceRecorder{}
	fake, client, _ := newShellRPCFake(t, func(string, json.RawMessage) (any, error) { return nil, nil })
	var mu sync.Mutex
	failInstall := false
	var blockUninstall chan struct{}
	fake.mu.Lock()
	fake.serviceHandler = func(service, method string, args []json.RawMessage) (any, error) {
		recorder.add(service, method, args)
		if service != "agent" {
			return nil, errUnexpectedService(service, method)
		}
		switch method {
		case "PanelAgents":
			return testAgentCatalogRows(), nil
		case "PanelInstallAgentComponent":
			if len(args) != 2 {
				return nil, &unexpectedServiceError{service: service, method: "bad args"}
			}
			var agentID string
			var confirm bool
			_ = json.Unmarshal(args[0], &agentID)
			_ = json.Unmarshal(args[1], &confirm)
			if !confirm {
				return nil, &unexpectedServiceError{service: service, method: "install without confirm"}
			}
			mu.Lock()
			shouldFail := failInstall
			mu.Unlock()
			if shouldFail {
				return nil, &unexpectedServiceError{service: service, method: "npm failed"}
			}
			return map[string]any{
				"agentid": agentID, "package": "@agentclientprotocol/codex-acp", "version": "2.18.0",
				"binarypath":  "/managed/acp-agents/" + agentID + "/codex-acp",
				"installedat": "2026-12-27T00:00:00Z", "source": "npm-managed",
			}, nil
		case "PanelUninstallAgentComponent":
			if len(args) != 2 {
				return nil, &unexpectedServiceError{service: service, method: "bad args"}
			}
			var agentID string
			var confirm bool
			_ = json.Unmarshal(args[0], &agentID)
			_ = json.Unmarshal(args[1], &confirm)
			if !confirm {
				return nil, &unexpectedServiceError{service: service, method: "uninstall without confirm"}
			}
			mu.Lock()
			block := blockUninstall
			mu.Unlock()
			if block != nil {
				select {
				case <-block:
				case <-time.After(3 * time.Second):
				}
			}
			return nil, nil
		}
		return nil, errUnexpectedService(service, method)
	}
	fake.mu.Unlock()

	app := NewApp(client)
	t.Cleanup(app.Close)
	st := newSettingsState()
	tt := ui.NewTester(func() {
		ui.Dynamic(func() {
			bindAppTestContext(app)
			_ = app.settingsRev.Get()
			_ = app.locale.Get()
			app.renderAgentsSettings(st)
		})
	}, 1000, 1200)
	t.Cleanup(tt.Close)

	waitForShellTestUI(t, tt, "agents catalog", func() bool {
		return st.agents != nil && st.agents.loaded && !st.agents.loading
	})
	tt.Frame()
	for _, want := range []string{
		"Zeta Code", "Built-in", "Codex", "first-class-acp",
		"OpenAI Codex via its ACP adapter",
		"@agentclientprotocol/codex-acp@2.18.0",
		"Platforms: linux, win32, darwin",
		"Claude", "Installed", "Not installed",
		"Future Agent", "Unavailable on this platform",
	} {
		if !tt.HasText(want) {
			t.Errorf("agents page missing %q; texts=%v", want, tt.Texts())
		}
	}
	if tt.HasText("Install Future Agent") && st.agents.rows[3].Installed {
		t.Fatal("unsupported agent should not be installable")
	}

	// Install asks for explicit confirmation and Cancel performs no RPC.
	if err := tt.Click("Install Codex"); err != nil {
		t.Fatalf("click Install Codex: %v", err)
	}
	tt.Frame()
	if !tt.HasText("Install Codex (@agentclientprotocol/codex-acp@2.18.0) into Terminal's managed agents directory?") {
		t.Fatalf("install confirmation missing; texts=%v", tt.Texts())
	}
	if len(recorder.byMethod("PanelInstallAgentComponent")) != 0 {
		t.Fatal("install ran before confirmation")
	}
	if err := tt.Click("Cancel"); err != nil {
		t.Fatalf("cancel install confirmation: %v", err)
	}
	tt.Frame()
	if tt.HasText("Install Codex (@agentclientprotocol/codex-acp@2.18.0) into Terminal's managed agents directory?") {
		t.Fatal("confirmation stayed visible after Cancel")
	}
	if len(recorder.byMethod("PanelInstallAgentComponent")) != 0 {
		t.Fatal("cancelled install still called the RPC")
	}

	// Confirm install calls PanelInstallAgentComponent(id, true).
	if err := tt.Click("Install Codex"); err != nil {
		t.Fatalf("click Install Codex again: %v", err)
	}
	tt.Frame()
	if err := tt.Click("Confirm install"); err != nil {
		t.Fatalf("click Confirm install: %v", err)
	}
	waitForShellTestUI(t, tt, "codex installed", func() bool {
		return len(recorder.byMethod("PanelInstallAgentComponent")) == 1 &&
			st.agents.busy == "" && st.agents.notice != ""
	})
	tt.Frame()
	installCalls := recorder.byMethod("PanelInstallAgentComponent")
	var agentID string
	var confirm bool
	decodeServiceArg(t, installCalls[0], 0, &agentID)
	decodeServiceArg(t, installCalls[0], 1, &confirm)
	if agentID != "codex" || !confirm {
		t.Fatalf("PanelInstallAgentComponent args = %q %v", agentID, confirm)
	}
	if !tt.HasText("Installed Codex.") || !st.agents.rows[1].Installed {
		t.Fatalf("installed state not shown; texts=%v", tt.Texts())
	}

	// Confirm uninstall calls PanelUninstallAgentComponent(id, true).
	if err := tt.Click("Uninstall Codex"); err != nil {
		t.Fatalf("click Uninstall Codex: %v", err)
	}
	tt.Frame()
	if !tt.HasText("Uninstall Codex from Terminal's managed agents directory?") {
		t.Fatalf("uninstall confirmation missing; texts=%v", tt.Texts())
	}
	if err := tt.Click("Confirm uninstall"); err != nil {
		t.Fatalf("click Confirm uninstall: %v", err)
	}
	waitForShellTestUI(t, tt, "codex uninstalled", func() bool {
		return len(recorder.byMethod("PanelUninstallAgentComponent")) == 1 &&
			st.agents.busy == "" && !st.agents.rows[1].Installed
	})
	tt.Frame()
	uninstallCalls := recorder.byMethod("PanelUninstallAgentComponent")
	decodeServiceArg(t, uninstallCalls[0], 0, &agentID)
	decodeServiceArg(t, uninstallCalls[0], 1, &confirm)
	if agentID != "codex" || !confirm {
		t.Fatalf("PanelUninstallAgentComponent args = %q %v", agentID, confirm)
	}
	if !tt.HasText("Uninstalled Codex.") {
		t.Fatalf("uninstall notice missing; texts=%v", tt.Texts())
	}

	// A failed install reports the error and keeps the previous installed state.
	mu.Lock()
	failInstall = true
	mu.Unlock()
	if err := tt.Click("Install Codex"); err != nil {
		t.Fatalf("click Install Codex for failure: %v", err)
	}
	tt.Frame()
	if err := tt.Click("Confirm install"); err != nil {
		t.Fatalf("confirm failing install: %v", err)
	}
	waitForShellTestUI(t, tt, "codex install error", func() bool {
		return strings.Contains(st.agents.actionErr, "npm failed") && st.agents.busy == ""
	})
	tt.Frame()
	if !tt.HasText("Could not install the agent component:") {
		t.Fatalf("install error missing; texts=%v", tt.Texts())
	}
	if st.agents.rows[1].Installed {
		t.Fatal("failed install changed installed state")
	}
	mu.Lock()
	failInstall = false
	mu.Unlock()

	// Busy state is visible while uninstall is in flight, then the state updates.
	mu.Lock()
	blockUninstall = make(chan struct{})
	mu.Unlock()
	if err := tt.Click("Uninstall Claude"); err != nil {
		t.Fatalf("click Uninstall Claude: %v", err)
	}
	tt.Frame()
	if err := tt.Click("Confirm uninstall"); err != nil {
		t.Fatalf("confirm uninstall Claude: %v", err)
	}
	waitForShellTestUI(t, tt, "uninstall busy", func() bool {
		tt.Frame()
		return tt.HasText("Working…")
	})
	mu.Lock()
	close(blockUninstall)
	blockUninstall = nil
	mu.Unlock()
	waitForShellTestUI(t, tt, "claude uninstalled", func() bool {
		return st.agents.busy == "" && !st.agents.rows[2].Installed
	})
	tt.Frame()
	if !tt.HasText("Uninstalled Claude.") {
		t.Fatalf("claude uninstall notice missing; texts=%v", tt.Texts())
	}

	// Chinese localization covers the native agents page.
	app.applyFullConfig(map[string]any{"app:language": "zh-CN"}, "", "")
	tt.Frame()
	for _, want := range []string{"内置", "当前平台不可用", "安装", "未安装"} {
		if !tt.HasText(want) {
			t.Errorf("Chinese agents page missing %q; texts=%v", want, tt.Texts())
		}
	}
}

func TestAgentsSettingsLoadErrorAndRetry(t *testing.T) {
	recorder := &serviceRecorder{}
	fake, client, _ := newShellRPCFake(t, func(string, json.RawMessage) (any, error) { return nil, nil })
	var mu sync.Mutex
	failList := true
	fake.mu.Lock()
	fake.serviceHandler = func(service, method string, args []json.RawMessage) (any, error) {
		recorder.add(service, method, args)
		if service != "agent" || method != "PanelAgents" {
			return nil, errUnexpectedService(service, method)
		}
		mu.Lock()
		shouldFail := failList
		mu.Unlock()
		if shouldFail {
			return nil, &unexpectedServiceError{service: service, method: "backend down"}
		}
		return testAgentCatalogRows(), nil
	}
	fake.mu.Unlock()

	app := NewApp(client)
	t.Cleanup(app.Close)
	st := newSettingsState()
	tt := ui.NewTester(func() {
		ui.Dynamic(func() {
			bindAppTestContext(app)
			_ = app.settingsRev.Get()
			_ = app.locale.Get()
			app.renderAgentsSettings(st)
		})
	}, 1000, 900)
	t.Cleanup(tt.Close)
	waitForShellTestUI(t, tt, "agents load error", func() bool {
		return st.agents != nil && st.agents.loaded && !st.agents.loading && st.agents.err != ""
	})
	tt.Frame()
	if !tt.HasText("Could not load the agent catalog:") {
		t.Fatalf("agents error state missing; texts=%v", tt.Texts())
	}
	mu.Lock()
	failList = false
	mu.Unlock()
	if err := tt.Click("Retry"); err != nil {
		t.Fatalf("click Retry: %v", err)
	}
	waitForShellTestUI(t, tt, "agents retry", func() bool {
		return !st.agents.loading && st.agents.err == "" && len(st.agents.rows) == 4
	})
	tt.Frame()
	if !tt.HasText("Codex") {
		t.Fatalf("agents catalog missing after retry; texts=%v", tt.Texts())
	}
}

func TestAgentRowInstallSourcesAndSpecs(t *testing.T) {
	app := NewApp(nil)
	defer app.Close()
	npmRow := agentCatalogRow{
		ID: "openclaw", Name: "OpenClaw", Platforms: []string{"linux", "win32", "darwin"},
		InstallSource: "npm", InstallPackage: "openclaw", InstallNpmArgs: []string{"--allow-scripts=openclaw"},
	}
	if !agentRowInstallable(npmRow) || app.agentRowSpec(npmRow) != "openclaw@latest" {
		t.Fatalf("npm row installable=%v spec=%q", agentRowInstallable(npmRow), app.agentRowSpec(npmRow))
	}
	scriptRow := agentCatalogRow{
		ID: "antigravity", Name: "Antigravity", Platforms: []string{"linux", "win32", "darwin"},
		InstallSource: "script",
		InstallScripts: map[string]string{
			"linux": "https://antigravity.google/cli/install.sh",
			"win32": "https://antigravity.google/cli/install.ps1",
		},
	}
	if !agentRowInstallable(scriptRow) || !strings.Contains(app.agentRowSpec(scriptRow), "antigravity.google/cli/install") {
		t.Fatalf("script row installable=%v spec=%q", agentRowInstallable(scriptRow), app.agentRowSpec(scriptRow))
	}
	manualRow := agentCatalogRow{
		ID: "manual", Name: "Manual", Platforms: []string{"linux", "win32", "darwin"},
		InstallSource: "manual", InstallURL: "https://example.invalid/install",
	}
	if agentRowInstallable(manualRow) || app.agentRowSpec(manualRow) != "https://example.invalid/install" {
		t.Fatalf("manual row installable=%v spec=%q", agentRowInstallable(manualRow), app.agentRowSpec(manualRow))
	}
}
