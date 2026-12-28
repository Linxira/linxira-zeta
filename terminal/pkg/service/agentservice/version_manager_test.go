// Copyright 2026, Linxira OS
// SPDX-License-Identifier: Apache-2.0

package agentservice

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"

	"github.com/wavetermdev/waveterm/pkg/acp"
	"github.com/wavetermdev/waveterm/pkg/tsgen/tsgenmeta"
	"github.com/wavetermdev/waveterm/pkg/wavebase"
)

func TestVersionManagerRPCsEndToEndWithFakes(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.EscapedPath() {
		case "/npm/@linxiraos%2Fzeta":
			fmt.Fprint(w, `{"dist-tags":{"latest":"1.5.50"},"versions":{"1.5.44":{},"1.5.50":{}}}`)
		case "/npm/@linxiraos%2Fide":
			fmt.Fprint(w, `{"dist-tags":{"latest":"1.5.20"},"versions":{"1.5.20":{}}}`)
		case "/gh/repos/Linxira-OS/linxira-zeta/releases":
			fmt.Fprint(w, `[{"tag_name":"zeta-terminal-v1.6.0","html_url":"https://github.com/Linxira-OS/linxira-zeta/releases/tag/zeta-terminal-v1.6.0"}]`)
		default:
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()

	configDir := t.TempDir()
	oldConfig := wavebase.ConfigHome_VarCache
	wavebase.ConfigHome_VarCache = configDir
	t.Cleanup(func() { wavebase.ConfigHome_VarCache = oldConfig })
	root := acp.ManagedToolsRoot()

	runNpm := func(ctx context.Context, staging, spec, registry string) error {
		tool := "zetacode"
		if strings.HasPrefix(spec, "@linxiraos/ide@") {
			tool = "zetaide"
		}
		name := tool
		if runtime.GOOS == "windows" {
			name += ".exe"
		}
		bin := filepath.Join(staging, "bin", name)
		if err := os.MkdirAll(filepath.Dir(bin), 0o755); err != nil {
			return err
		}
		return os.WriteFile(bin, []byte("fake:"+spec), 0o755)
	}
	opts := acp.VersionManagerOptions{
		Root:                   root,
		NPMRegistryURL:         srv.URL + "/npm",
		GitHubAPIURL:           srv.URL + "/gh",
		Client:                 srv.Client(),
		CurrentTerminalVersion: "1.5.0",
		Getenv:                 func(string) string { return "" },
		LookPath:               func(string) (string, error) { return "", errors.New("not found") },
		ProbeVersion:           func(context.Context, string) (string, error) { return "", errors.New("no probe") },
		NPMConfigRegistry:      func(context.Context) (string, error) { return "", errors.New("no npm config") },
		DistroNPMRegistry:      func(context.Context) (string, error) { return "", errors.New("no linxira mirror") },
		RunNpm:                 runNpm,
		Verify:                 func(context.Context, string, string) error { return nil },
	}
	previous := newVersionManager
	newVersionManager = func() *acp.VersionManager { return acp.NewVersionManager(opts) }
	t.Cleanup(func() { newVersionManager = previous })

	ctx := context.Background()

	if _, err := AgentServiceInstance.VersionManagerInstall(ctx, "zetacode", "1.5.44", false); err == nil {
		t.Fatal("install without confirmation must fail")
	}
	installed, err := AgentServiceInstance.VersionManagerInstall(ctx, "zetacode", "1.5.44", true)
	if err != nil {
		t.Fatalf("VersionManagerInstall: %v", err)
	}
	if !installed.Active || installed.Version != "1.5.44" || installed.BinaryPath == "" {
		t.Fatalf("unexpected install result: %+v", installed)
	}
	if _, err := os.Stat(installed.BinaryPath); err != nil {
		t.Fatalf("installed binary missing: %v", err)
	}
	second, err := AgentServiceInstance.VersionManagerInstall(ctx, "zetacode", "latest", true)
	if err != nil {
		t.Fatalf("VersionManagerInstall(latest): %v", err)
	}
	if second.Version != "1.5.50" || !second.Active {
		t.Fatalf("unexpected latest install: %+v", second)
	}

	list, err := AgentServiceInstance.VersionManagerList(ctx, "zetacode")
	if err != nil {
		t.Fatalf("VersionManagerList: %v", err)
	}
	if len(list.Installed) != 2 || list.ActiveVersion != "1.5.50" || list.CurrentSource != "managed" {
		t.Fatalf("unexpected list result: %+v", list)
	}
	activated, err := AgentServiceInstance.VersionManagerActivate(ctx, "zetacode", "1.5.44")
	if err != nil {
		t.Fatalf("VersionManagerActivate: %v", err)
	}
	if activated.ActiveVersion != "1.5.44" || activated.CurrentVersion != "1.5.44" {
		t.Fatalf("unexpected activate result: %+v", activated)
	}
	if _, err := AgentServiceInstance.VersionManagerActivate(ctx, "zetacode", "../1.5.44"); err == nil {
		t.Fatal("activating a traversal version must fail")
	}

	status, err := AgentServiceInstance.VersionManagerStatus(ctx)
	if err != nil {
		t.Fatalf("VersionManagerStatus: %v", err)
	}
	if len(status.Tools) != 3 || status.TerminalVersion != "1.5.0" {
		t.Fatalf("unexpected status: %+v", status)
	}

	check, err := AgentServiceInstance.VersionManagerCheck(ctx, "zetacode")
	if err != nil {
		t.Fatalf("VersionManagerCheck(zetcode): %v", err)
	}
	if check.LatestVersion != "1.5.50" || !check.UpdateAvailable {
		t.Fatalf("unexpected zetcode check: %+v", check)
	}
	ideCheck, err := AgentServiceInstance.VersionManagerCheck(ctx, "zetaide")
	if err != nil || ideCheck.LatestVersion != "1.5.20" {
		t.Fatalf("unexpected zetaide check: %+v err=%v", ideCheck, err)
	}
	termCheck, err := AgentServiceInstance.VersionManagerCheck(ctx, "terminal")
	if err != nil || termCheck.LatestVersion != "1.6.0" || !termCheck.UpdateAvailable {
		t.Fatalf("unexpected terminal check: %+v err=%v", termCheck, err)
	}

	if _, err := AgentServiceInstance.VersionManagerTerminalUpdate(ctx, false); err == nil {
		t.Fatal("terminal update without confirmation must fail")
	}
	update, err := AgentServiceInstance.VersionManagerTerminalUpdate(ctx, true)
	if err != nil {
		t.Fatalf("VersionManagerTerminalUpdate: %v", err)
	}
	if update.Action != "open-release" || !update.UpdateAvailable ||
		update.ReleaseURL != "https://github.com/Linxira-OS/linxira-zeta/releases/tag/zeta-terminal-v1.6.0" {
		t.Fatalf("unexpected terminal update result: %+v", update)
	}

	// JSON shapes are what the native UI and tests consume.
	for name, value := range map[string]any{
		"status": status, "list": list, "check": check, "install": installed, "update": update,
	} {
		payload, err := json.Marshal(value)
		if err != nil {
			t.Fatalf("marshal %s: %v", name, err)
		}
		if !strings.Contains(string(payload), `"`) {
			t.Fatalf("marshal %s produced %s", name, payload)
		}
	}
	payload, _ := json.Marshal(status)
	for _, key := range []string{`"tools"`, `"terminalversion"`, `"installed"`, `"activeversion"`, `"currentsource"`} {
		if !strings.Contains(string(payload), key) {
			t.Fatalf("status JSON missing %s: %s", key, payload)
		}
	}
	payload, _ = json.Marshal(update)
	for _, key := range []string{`"currentversion"`, `"latestversion"`, `"updateavailable"`, `"releaseurl"`, `"action"`} {
		if !strings.Contains(string(payload), key) {
			t.Fatalf("terminal update JSON missing %s: %s", key, payload)
		}
	}
	// Every RPC has tsgen metadata.
	metas := map[string]tsgenmeta.MethodMeta{
		"VersionManagerStatus":         (&AgentService{}).VersionManagerStatus_Meta(),
		"VersionManagerList":           (&AgentService{}).VersionManagerList_Meta(),
		"VersionManagerCheck":          (&AgentService{}).VersionManagerCheck_Meta(),
		"VersionManagerInstall":        (&AgentService{}).VersionManagerInstall_Meta(),
		"VersionManagerActivate":       (&AgentService{}).VersionManagerActivate_Meta(),
		"VersionManagerTerminalUpdate": (&AgentService{}).VersionManagerTerminalUpdate_Meta(),
	}
	for name, meta := range metas {
		if meta.Desc == "" {
			t.Fatalf("%s metadata is empty", name)
		}
	}
}
