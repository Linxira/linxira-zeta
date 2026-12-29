// SPDX-License-Identifier: Apache-2.0

package shell

import (
	"encoding/json"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/egoist/mygo/ui"
)

type serviceCall struct {
	Service string
	Method  string
	Args    []json.RawMessage
}

type serviceRecorder struct {
	mu    sync.Mutex
	calls []serviceCall
}

func (r *serviceRecorder) add(service, method string, args []json.RawMessage) {
	r.mu.Lock()
	defer r.mu.Unlock()
	copied := make([]json.RawMessage, len(args))
	for i, arg := range args {
		copied[i] = append(json.RawMessage(nil), arg...)
	}
	r.calls = append(r.calls, serviceCall{Service: service, Method: method, Args: copied})
}

func (r *serviceRecorder) byMethod(method string) []serviceCall {
	r.mu.Lock()
	defer r.mu.Unlock()
	var out []serviceCall
	for _, call := range r.calls {
		if call.Method == method {
			out = append(out, call)
		}
	}
	return out
}

func decodeServiceArg(t *testing.T, call serviceCall, index int, dst any) {
	t.Helper()
	if index >= len(call.Args) {
		t.Fatalf("%s.%s arg %d missing (got %d args)", call.Service, call.Method, index, len(call.Args))
	}
	if err := json.Unmarshal(call.Args[index], dst); err != nil {
		t.Fatalf("decode %s.%s arg %d: %v", call.Service, call.Method, index, err)
	}
}

func zetcodeToolStatus(active string) map[string]any {
	rows := []map[string]any{}
	versions := []string{"1.5.50", "1.5.44", "1.5.40"}
	for _, version := range versions {
		rows = append(rows, map[string]any{
			"tool": "zetacode", "version": version,
			"binarypath": "/managed/tools/zetacode/" + version + "/zetacode",
			"source":     "npm", "installedat": "2026-12-20T00:00:00Z",
			"active": version == active,
		})
	}
	return map[string]any{
		"tool": "zetacode", "name": "Zeta Code", "supported": true,
		"installed":      rows,
		"activeversion":  active,
		"activepath":     "/managed/tools/zetacode/" + active + "/zetacode",
		"currentpath":    "/managed/tools/zetacode/" + active + "/zetacode",
		"currentversion": active, "currentsource": "managed",
		"managedroot": "/managed/tools",
	}
}

func testVersionManagerStatus() map[string]any {
	return map[string]any{
		"terminalversion": "1.5.0",
		"tools": []map[string]any{
			{
				"tool": "zetacode", "name": "Zeta Code", "supported": true,
				"installed": []map[string]any{
					{
						"tool": "zetacode", "version": "1.5.44",
						"binarypath": "/managed/tools/zetacode/1.5.44/zetacode",
						"source":     "npm", "installedat": "2026-12-20T00:00:00Z", "active": true,
					},
					{
						"tool": "zetacode", "version": "1.5.40",
						"binarypath": "/managed/tools/zetacode/1.5.40/zetacode",
						"source":     "npm", "installedat": "2026-12-19T00:00:00Z", "active": false,
					},
				},
				"activeversion":  "1.5.44",
				"activepath":     "/managed/tools/zetacode/1.5.44/zetacode",
				"currentpath":    "/managed/tools/zetacode/1.5.44/zetacode",
				"currentversion": "1.5.44", "currentsource": "managed",
				"managedroot": "/managed/tools",
			},
			{
				"tool": "zetaide", "name": "Zeta IDE", "supported": true,
				"installed":      []map[string]any{},
				"currentpath":    "/usr/bin/zetaide",
				"currentversion": "1.5.20", "currentsource": "path",
				"managedroot": "/managed/tools",
			},
			{
				"tool": "terminal", "name": "Zeta Terminal", "supported": true,
				"installed":      []map[string]any{},
				"currentpath":    "/app/zeta-terminal",
				"currentversion": "1.5.0", "currentsource": "app",
				"managedbyzeta": true,
			},
		},
	}
}

func TestVersionManagerPageChecksInstallsActivatesAndUpdates(t *testing.T) {
	recorder := &serviceRecorder{}
	fake, client, _ := newShellRPCFake(t, func(string, json.RawMessage) (any, error) { return nil, nil })
	var blockInstall chan struct{}
	var failInstall bool
	var mu sync.Mutex
	setFailInstall := func(v bool) {
		mu.Lock()
		failInstall = v
		mu.Unlock()
	}
	fake.mu.Lock()
	fake.serviceHandler = func(service, method string, args []json.RawMessage) (any, error) {
		recorder.add(service, method, args)
		if service != "agent" {
			return nil, errUnexpectedService(service, method)
		}
		switch method {
		case "VersionManagerStatus":
			return testVersionManagerStatus(), nil
		case "VersionManagerCheck":
			var tool string
			if err := json.Unmarshal(args[0], &tool); err != nil {
				return nil, err
			}
			switch tool {
			case "zetacode":
				return map[string]any{
					"tool": "zetacode", "currentversion": "1.5.44", "latestversion": "1.5.50",
					"updateavailable": true, "source": "npm", "checkedat": "2026-12-27T00:00:00Z",
				}, nil
			case "zetaide":
				return map[string]any{
					"tool": "zetaide", "currentversion": "1.5.20", "latestversion": "1.5.20",
					"updateavailable": false, "source": "npm", "checkedat": "2026-12-27T00:00:00Z",
				}, nil
			case "terminal":
				return map[string]any{
					"tool": "terminal", "currentversion": "1.5.0", "latestversion": "1.6.0",
					"updateavailable": true, "source": "github",
					"releaseurl": "https://github.com/Linxira-OS/linxira-zeta/releases/tag/zeta-terminal-v1.6.0",
					"checkedat":  "2026-12-27T00:00:00Z",
				}, nil
			}
			return nil, &unexpectedServiceError{service: service, method: method}
		case "VersionManagerInstall":
			var tool, version string
			var confirm bool
			_ = json.Unmarshal(args[0], &tool)
			_ = json.Unmarshal(args[1], &version)
			_ = json.Unmarshal(args[2], &confirm)
			if !confirm {
				return nil, &unexpectedServiceError{service: service, method: "install without confirm"}
			}
			mu.Lock()
			shouldFail := failInstall
			wait := blockInstall
			mu.Unlock()
			if wait != nil {
				select {
				case <-wait:
				case <-time.After(3 * time.Second):
				}
			}
			if shouldFail {
				return nil, &unexpectedServiceError{service: service, method: "npm failed"}
			}
			resolved := strings.TrimSpace(version)
			if resolved == "latest" {
				if tool == "zetacode" {
					resolved = "1.5.50"
				} else {
					resolved = "1.5.30"
				}
			}
			return map[string]any{
				"tool": tool, "version": resolved,
				"binarypath":  "/managed/tools/" + tool + "/" + resolved + "/" + tool,
				"source":      "npm",
				"installedat": "2026-12-27T00:00:00Z",
				"active":      true,
			}, nil
		case "VersionManagerActivate":
			var tool, version string
			_ = json.Unmarshal(args[0], &tool)
			_ = json.Unmarshal(args[1], &version)
			if tool != "zetacode" {
				return nil, &unexpectedServiceError{service: service, method: "unexpected activations"}
			}
			return zetcodeToolStatus(version), nil
		case "VersionManagerTerminalUpdate":
			var confirm bool
			_ = json.Unmarshal(args[0], &confirm)
			if !confirm {
				return nil, &unexpectedServiceError{service: service, method: "terminal update without confirm"}
			}
			return map[string]any{
				"currentversion": "1.5.0", "latestversion": "1.6.0",
				"updateavailable": true,
				"releaseurl":      "https://github.com/Linxira-OS/linxira-zeta/releases/tag/zeta-terminal-v1.6.0",
				"action":          "open-release",
			}, nil
		}
		return nil, errUnexpectedService(service, method)
	}
	fake.mu.Unlock()

	previousOpen := openVersionReleaseURL
	opened := ""
	openVersionReleaseURL = func(raw string) error {
		opened = raw
		return nil
	}
	t.Cleanup(func() { openVersionReleaseURL = previousOpen })

	app := NewApp(client)
	t.Cleanup(app.Close)
	st := newSettingsState()
	tt := ui.NewTester(func() {
		ui.Dynamic(func() {
			bindAppTestContext(app)
			_ = app.settingsRev.Get()
			_ = app.locale.Get()
			app.renderVersionManager(st)
		})
	}, 1000, 1500)
	t.Cleanup(tt.Close)

	waitForShellTestUI(t, tt, "version status", func() bool {
		return st.versions != nil && st.versions.loaded && !st.versions.loading
	})
	tt.Frame()
	for _, want := range []string{"Zeta Code", "Zeta IDE", "Zeta Terminal", "Current: 1.5.44 (managed)", "Active managed version: 1.5.44", "Current: 1.5.20 (PATH)"} {
		if !tt.HasText(want) {
			t.Errorf("version page missing %q; texts=%v", want, tt.Texts())
		}
	}
	if !tt.HasText("No managed versions installed yet.") {
		t.Errorf("empty managed list state missing; texts=%v", tt.Texts())
	}

	// Check updates for all three tools; no install is triggered.
	if err := tt.Click("Check updates for Zeta Code"); err != nil {
		t.Fatalf("click zetcode check: %v", err)
	}
	waitForShellTestUI(t, tt, "zetacode check", func() bool {
		_, ok := st.versions.checks["zetacode"]
		return ok
	})
	tt.Frame()
	if !tt.HasText("Update available: 1.5.50") {
		t.Fatalf("zetacode update status missing; texts=%v", tt.Texts())
	}
	if err := tt.Click("Check updates for Zeta IDE"); err != nil {
		t.Fatalf("click zetaide check: %v", err)
	}
	waitForShellTestUI(t, tt, "zetaide check", func() bool {
		_, ok := st.versions.checks["zetaide"]
		return ok
	})
	tt.Frame()
	if !tt.HasText("Up to date · latest 1.5.20") {
		t.Fatalf("zetaide up-to-date status missing; texts=%v", tt.Texts())
	}
	if err := tt.Click("Check updates for Zeta Terminal"); err != nil {
		t.Fatalf("click terminal check: %v", err)
	}
	waitForShellTestUI(t, tt, "terminal check", func() bool {
		_, ok := st.versions.checks["terminal"]
		return ok
	})
	tt.Frame()
	if !tt.HasText("Update available: 1.6.0") {
		t.Fatalf("terminal update status missing; texts=%v", tt.Texts())
	}
	if len(recorder.byMethod("VersionManagerInstall")) != 0 {
		t.Fatal("check updates must never install")
	}

	// Install latest is a two-step confirmation; the RPC only runs on confirm.
	if err := tt.Click("Install the latest Zeta Code"); err != nil {
		t.Fatalf("click install latest: %v", err)
	}
	tt.Frame()
	if !tt.HasText("Install Zeta Code 1.5.50 from npm into Terminal's managed directory?") {
		t.Fatalf("install confirmation missing; texts=%v", tt.Texts())
	}
	if len(recorder.byMethod("VersionManagerInstall")) != 0 {
		t.Fatal("install ran before confirmation")
	}
	if err := tt.Click("Confirm install"); err != nil {
		t.Fatalf("click confirm install: %v", err)
	}
	waitForShellTestUI(t, tt, "latest installed", func() bool {
		return len(recorder.byMethod("VersionManagerInstall")) == 1 &&
			st.versions.actionNotice["zetacode"] != "" && st.versions.busy["zetacode"] == ""
	})
	tt.Frame()
	installCalls := recorder.byMethod("VersionManagerInstall")
	var toolArg, versionArg string
	var confirmArg bool
	decodeServiceArg(t, installCalls[0], 0, &toolArg)
	decodeServiceArg(t, installCalls[0], 1, &versionArg)
	decodeServiceArg(t, installCalls[0], 2, &confirmArg)
	if toolArg != "zetacode" || versionArg != "latest" || !confirmArg {
		t.Fatalf("install args = %q %q %v", toolArg, versionArg, confirmArg)
	}
	if !tt.HasText("Installed Zeta Code 1.5.50.") || !tt.HasText("Current: 1.5.50 (managed)") {
		t.Fatalf("install result not shown; texts=%v", tt.Texts())
	}

	// Type an explicit version and install it after confirmation.
	if err := tt.Focus("Zeta Code version"); err != nil {
		t.Fatalf("focus version input: %v", err)
	}
	tt.Type("1.5.44")
	tt.Frame()
	if err := tt.Click("Install a specific Zeta Code version"); err != nil {
		t.Fatalf("click install specific: %v", err)
	}
	tt.Frame()
	if !tt.HasText("Install Zeta Code 1.5.44 from npm into Terminal's managed directory?") {
		t.Fatalf("specific-version confirmation missing; texts=%v", tt.Texts())
	}
	if err := tt.Click("Confirm install"); err != nil {
		t.Fatalf("click confirm specific install: %v", err)
	}
	waitForShellTestUI(t, tt, "specific version installed", func() bool {
		return len(recorder.byMethod("VersionManagerInstall")) == 2 && st.versions.actionNotice["zetacode"] != ""
	})
	tt.Frame()
	installCalls = recorder.byMethod("VersionManagerInstall")
	decodeServiceArg(t, installCalls[1], 1, &versionArg)
	decodeServiceArg(t, installCalls[1], 2, &confirmArg)
	if versionArg != "1.5.44" || !confirmArg {
		t.Fatalf("specific install args = %q %v", versionArg, confirmArg)
	}

	// Switch the active version through the installed list.
	if err := tt.Click("Activate Zeta Code 1.5.50"); err != nil {
		t.Fatalf("click activate 1.5.50: %v", err)
	}
	waitForShellTestUI(t, tt, "activate zetcode", func() bool {
		return len(recorder.byMethod("VersionManagerActivate")) == 1 &&
			st.versions.actionNotice["zetacode"] != "" && st.versions.busy["zetacode"] == ""
	})
	tt.Frame()
	activateCalls := recorder.byMethod("VersionManagerActivate")
	decodeServiceArg(t, activateCalls[0], 0, &toolArg)
	decodeServiceArg(t, activateCalls[0], 1, &versionArg)
	if toolArg != "zetacode" || versionArg != "1.5.50" {
		t.Fatalf("activate args = %q %q", toolArg, versionArg)
	}
	if !tt.HasText("Activated Zeta Code 1.5.50.") || !tt.HasText("Current: 1.5.50 (managed)") {
		t.Fatalf("activate result not shown; texts=%v", tt.Texts())
	}

	// Busy and error states for a failing zetaide install.
	mu.Lock()
	blockInstall = make(chan struct{})
	mu.Unlock()
	setFailInstall(true)
	if err := tt.Click("Install the latest Zeta IDE"); err != nil {
		t.Fatalf("click install latest zetaide: %v", err)
	}
	tt.Frame()
	if err := tt.Click("Confirm install"); err != nil {
		t.Fatalf("confirm zetaide install: %v", err)
	}
	waitForShellTestUI(t, tt, "installing busy state", func() bool {
		tt.Frame()
		return tt.HasText("Installing…")
	})
	mu.Lock()
	close(blockInstall)
	blockInstall = nil
	mu.Unlock()
	waitForShellTestUI(t, tt, "zetaide install error", func() bool {
		return strings.Contains(st.versions.actionErr["zetaide"], "npm failed") && st.versions.busy["zetaide"] == ""
	})
	tt.Frame()
	if !tt.HasText("Could not install:") {
		t.Fatalf("install error not shown; texts=%v", tt.Texts())
	}
	setFailInstall(false)

	// Terminal update opens the release URL only after explicit confirmation.
	if err := tt.Click("Open the Zeta Terminal release page"); err != nil {
		t.Fatalf("click open release page: %v", err)
	}
	tt.Frame()
	if !tt.HasText("Open the Zeta Terminal release page in your browser?") {
		t.Fatalf("terminal update confirmation missing; texts=%v", tt.Texts())
	}
	if len(recorder.byMethod("VersionManagerTerminalUpdate")) != 0 {
		t.Fatal("terminal update ran before confirmation")
	}
	if err := tt.Click("Confirm and open"); err != nil {
		t.Fatalf("click confirm terminal update: %v", err)
	}
	waitForShellTestUI(t, tt, "terminal update notice", func() bool {
		return len(recorder.byMethod("VersionManagerTerminalUpdate")) == 1 &&
			st.versions.actionNotice["terminal"] != "" && st.versions.busy["terminal"] == ""
	})
	tt.Frame()
	updateCalls := recorder.byMethod("VersionManagerTerminalUpdate")
	decodeServiceArg(t, updateCalls[0], 0, &confirmArg)
	if !confirmArg {
		t.Fatal("terminal update did not pass confirm=true")
	}
	if opened != "https://github.com/Linxira-OS/linxira-zeta/releases/tag/zeta-terminal-v1.6.0" {
		t.Fatalf("opened release URL = %q", opened)
	}
	if !tt.HasText("Opened the release page in your browser; download and install it manually.") {
		t.Fatalf("release opened notice missing; texts=%v", tt.Texts())
	}

	// Localized labels switch to Chinese.
	app.applyFullConfig(map[string]any{"app:language": "zh-CN"}, "", "")
	tt.Frame()
	for _, want := range []string{"Zeta 终端", "检查更新", "安装最新版", "当前版本：1.5.50（受管理）"} {
		if !tt.HasText(want) {
			t.Errorf("Chinese version page missing %q; texts=%v", want, tt.Texts())
		}
	}
}

func TestFindZetaIDEBinaryPrefersManagedActiveZetaide(t *testing.T) {
	oldOverride := managedToolsRootForTest
	managedToolsRootForTest = ""
	t.Cleanup(func() { managedToolsRootForTest = oldOverride })

	configHome := t.TempDir()
	t.Setenv("WAVETERM_CONFIG_HOME", configHome)
	toolsRoot := filepath.Join(configHome, "tools")
	versionDir := filepath.Join(toolsRoot, "zetaide", "1.5.20")
	name := "zetaide"
	if runtime.GOOS == "windows" {
		name += ".exe"
	}
	managed := filepath.Join(versionDir, name)
	if err := os.MkdirAll(versionDir, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(managed, []byte("managed"), 0o755); err != nil {
		t.Fatal(err)
	}
	markerPath := filepath.Join(toolsRoot, "zetaide", "active.json")
	writeMarker := func(binary string) {
		t.Helper()
		data := `{"tool":"zetaide","version":"1.5.20","binary":` + `"` + binary + `"}`
		if err := os.WriteFile(markerPath, []byte(data), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	writeMarker(name)

	exeDir := t.TempDir()
	bundled := filepath.Join(exeDir, name)
	if err := os.WriteFile(bundled, []byte("bundled"), 0o755); err != nil {
		t.Fatal(err)
	}
	pathHit := filepath.Join("PATH", name)
	lookPath := func(string) (string, error) { return pathHit, nil }

	if got := findZetaIDEBinary(exeDir, lookPath); got != managed {
		t.Fatalf("findZetaIDEBinary with managed active = %q, want %q", got, managed)
	}
	if got := managedActiveToolPath("zetaide"); got != managed {
		t.Fatalf("managedActiveToolPath = %q, want %q", got, managed)
	}
	if got := managedActiveToolPath("npx"); got != "" {
		t.Fatalf("managedActiveToolPath(npx) = %q, want empty", got)
	}

	// Removing the active marker falls back to the bundled sidecar, then PATH.
	if err := os.Remove(markerPath); err != nil {
		t.Fatal(err)
	}
	if got := findZetaIDEBinary(exeDir, lookPath); got != bundled {
		t.Fatalf("bundled fallback = %q, want %q", got, bundled)
	}
	if got := findZetaIDEBinary("", lookPath); got != pathHit {
		t.Fatalf("PATH fallback = %q, want %q", got, pathHit)
	}

	// Invalid markers (path traversal, wrong tool, missing binary) are ignored.
	for _, binary := range []string{"../../escape", name + "-missing", "..\\escape"} {
		writeMarker(binary)
		if got := findZetaIDEBinary("", lookPath); got != pathHit {
			t.Fatalf("invalid marker %q returned %q, want PATH fallback %q", binary, got, pathHit)
		}
	}
	if err := os.WriteFile(markerPath, []byte(`{"tool":"zetacode","version":"1.5.20","binary":"`+name+`"}`), 0o644); err != nil {
		t.Fatal(err)
	}
	if got := findZetaIDEBinary("", lookPath); got != pathHit {
		t.Fatalf("wrong-tool marker returned %q, want PATH fallback %q", got, pathHit)
	}

	// An npm-managed .cmd shim resolves to the bundled platform binary when present.
	platformRel := filepath.Join("node_modules", "@linxiraos", "ide-linux-x64", "bin", "termide-linux-x64")
	if runtime.GOOS == "windows" {
		platformRel = filepath.Join("node_modules", "@linxiraos", "ide-windows-x64", "bin", "termide.exe")
	}
	platformExe := filepath.Join(versionDir, platformRel)
	if err := os.MkdirAll(filepath.Dir(platformExe), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(platformExe, []byte("exe"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(versionDir, "zetaide.cmd"), []byte("@echo off\r\n"), 0o755); err != nil {
		t.Fatal(err)
	}
	writeMarker("zetaide.cmd")
	if got := findZetaIDEBinary("", lookPath); got != platformExe {
		t.Fatalf("managed zetaide shim lookup = %q, want platform binary %q", got, platformExe)
	}
}

func TestSettingsQuickButtonAndNavOpenVersionManagerAndAgents(t *testing.T) {
	fake, client, rpc := newShellRPCFake(t, func(cmd string, raw json.RawMessage) (any, error) {
		switch cmd {
		case "getfullconfig", "getglobalconfig":
			return map[string]any{"settings": map[string]any{"app:language": "en"}}, nil
		}
		return nil, nil
	})
	recorder := &serviceRecorder{}
	fake.mu.Lock()
	fake.serviceHandler = func(service, method string, args []json.RawMessage) (any, error) {
		recorder.add(service, method, args)
		if service != "agent" {
			return nil, errUnexpectedService(service, method)
		}
		switch method {
		case "VersionManagerStatus":
			return testVersionManagerStatus(), nil
		case "PanelAgents":
			return []map[string]any{
				{
					"id": "codex", "name": "Codex", "tier": "first-class-acp",
					"description": "OpenAI Codex via its ACP adapter", "acpCommand": []string{"codex-acp"},
					"platforms":      []string{"linux", "win32", "darwin"},
					"installPackage": "@agentclientprotocol/codex-acp", "installVersion": "2.18.0",
				},
			}, nil
		}
		return nil, errUnexpectedService(service, method)
	}
	fake.mu.Unlock()

	app := NewApp(client)
	t.Cleanup(app.Close)
	attachShellRPC(app, client, rpc)
	app.Snapshot.Set(testSnapshot("notes", nil))
	app.Tabs.Set([]TabEntry{{ID: "tab-1", Name: "Work"}})
	app.Workspaces.Set([]WorkspaceEntry{{ID: "ws-1", Name: "Main", Active: true}})
	tt := ui.NewTester(app.View, 1200, 900)
	t.Cleanup(tt.Close)
	tt.Key(ui.Cmd, ui.KeyComma)
	tt.Frame()

	var st *settingsState
	waitForShellTestUI(t, tt, "settings load", func() bool {
		st = app.settingsStates[settingsDialogStateKey]
		return st != nil && !st.loading && st.settings != nil
	})
	tt.Frame()
	if !tt.HasText("Manage versions") || !tt.HasText("Version Manager") || !tt.HasText("MANAGE") {
		t.Fatalf("version manager entry missing from settings; texts=%v", tt.Texts())
	}

	// The header quick button opens the Version Manager page directly.
	if err := tt.Click("Manage versions"); err != nil {
		t.Fatalf("click Manage versions: %v", err)
	}
	waitForShellTestUI(t, tt, "version manager loaded", func() bool {
		tt.Frame()
		return st.section.Peek() == "manage-versions" && st.versions != nil && st.versions.loaded && !st.versions.loading
	})
	tt.Frame()
	for _, want := range []string{"Version Manager", "Zeta Code", "Zeta IDE", "Zeta Terminal", "Current: 1.5.44 (managed)"} {
		if !tt.HasText(want) {
			t.Errorf("settings version manager missing %q; texts=%v", want, tt.Texts())
		}
	}

	// The Agents nav entry opens the native agents settings page.
	if err := tt.Click("Agents"); err != nil {
		t.Fatalf("click Agents nav: %v", err)
	}
	waitForShellTestUI(t, tt, "agents loaded", func() bool {
		tt.Frame()
		return st.section.Peek() == "manage-agents" && st.agents != nil && st.agents.loaded && !st.agents.loading
	})
	tt.Frame()
	for _, want := range []string{"Codex", "OpenAI Codex via its ACP adapter", "@agentclientprotocol/codex-acp@2.18.0", "Platforms: linux, win32, darwin"} {
		if !tt.HasText(want) {
			t.Errorf("native agents page missing %q; texts=%v", want, tt.Texts())
		}
	}
	if len(recorder.byMethod("PanelAgents")) != 1 {
		t.Fatalf("PanelAgents calls = %d, want 1", len(recorder.byMethod("PanelAgents")))
	}

	// The nav entry switches back to the version manager as well.
	if err := tt.Click("Version Manager"); err != nil {
		t.Fatalf("click Version Manager nav: %v", err)
	}
	tt.Frame()
	if st.section.Peek() != "manage-versions" {
		t.Fatalf("nav section = %q, want manage-versions", st.section.Peek())
	}
}

func TestSettingsVersionRefreshKeepsScrollPosition(t *testing.T) {
	fake, client, rpc := newShellRPCFake(t, func(cmd string, raw json.RawMessage) (any, error) {
		switch cmd {
		case "getfullconfig", "getglobalconfig":
			return map[string]any{"settings": map[string]any{"app:language": "en"}}, nil
		}
		return nil, nil
	})
	fake.mu.Lock()
	fake.serviceHandler = func(service, method string, args []json.RawMessage) (any, error) {
		if service != "agent" {
			return nil, errUnexpectedService(service, method)
		}
		switch method {
		case "VersionManagerStatus":
			return testVersionManagerStatus(), nil
		case "VersionManagerCheck":
			return map[string]any{
				"tool": "terminal", "currentversion": "1.5.0", "latestversion": "1.6.0",
				"updateavailable": true, "source": "github", "checkedat": "2026-12-27T00:00:00Z",
			}, nil
		}
		return nil, errUnexpectedService(service, method)
	}
	fake.mu.Unlock()

	app := NewApp(client)
	t.Cleanup(app.Close)
	attachShellRPC(app, client, rpc)
	app.Snapshot.Set(testSnapshot("notes", nil))
	app.Tabs.Set([]TabEntry{{ID: "tab-1", Name: "Work"}})
	app.Workspaces.Set([]WorkspaceEntry{{ID: "ws-1", Name: "Main", Active: true}})
	tt := ui.NewTester(app.View, 1200, 900)
	t.Cleanup(tt.Close)
	tt.Key(ui.Cmd, ui.KeyComma)
	tt.Frame()

	var st *settingsState
	waitForShellTestUI(t, tt, "settings load", func() bool {
		st = app.settingsStates[settingsDialogStateKey]
		return st != nil && !st.loading && st.settings != nil
	})
	tt.Frame()
	if err := tt.Click("Manage versions"); err != nil {
		t.Fatalf("click Manage versions: %v", err)
	}
	waitForShellTestUI(t, tt, "version manager loaded", func() bool {
		tt.Frame()
		return st.section.Peek() == "manage-versions" && st.versions != nil && st.versions.loaded && !st.versions.loading
	})
	tt.Frame()

	// Scroll to the lower Zeta Terminal card, then trigger a check-update
	// re-render; the body must keep its scroll offset instead of jumping to top.
	tt.Scroll(ui.Point{X: 760, Y: 520}, 0, 1000)
	tt.Frame()
	if !tt.HasText("Check updates for Zeta Terminal") {
		t.Fatalf("Zeta Terminal card not visible after scrolling: %v", tt.Texts())
	}
	if err := tt.Click("Check updates for Zeta Terminal"); err != nil {
		t.Fatalf("click terminal check: %v", err)
	}
	waitForShellTestUI(t, tt, "terminal check result", func() bool {
		tt.Frame()
		if st.versions == nil {
			return false
		}
		_, ok := st.versions.checks["terminal"]
		return ok && !st.versions.checkBusy["terminal"]
	})
	tt.Frame()
	if !tt.HasText("Check updates for Zeta Terminal") {
		t.Fatalf("check-update re-render scrolled settings back to top: %v", tt.Texts())
	}
	if tt.HasText("Version Manager") && !tt.HasText("Check updates for Zeta Terminal") {
		t.Fatalf("settings body reset unexpectedly")
	}
}
