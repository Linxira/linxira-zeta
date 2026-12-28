// Copyright 2026, Linxira OS
// SPDX-License-Identifier: Apache-2.0

package bootstrap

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
	"sync"
	"testing"
	"time"

	"github.com/wavetermdev/waveterm/pkg/acp"
)

func fakeProvisionBinary(t *testing.T, staging, tool string) error {
	t.Helper()
	name := tool
	if runtime.GOOS == "windows" {
		name += ".exe"
	}
	path := filepath.Join(staging, "bin", name)
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		return err
	}
	return os.WriteFile(path, []byte("fake-"+tool), 0o755)
}

func provisionRegistryServer(t *testing.T) *httptest.Server {
	t.Helper()
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.EscapedPath() {
		case "/npm/@linxiraos%2Fzeta":
			fmt.Fprint(w, `{"dist-tags":{"latest":"1.5.50"},"versions":{"1.5.50":{}}}`)
		case "/npm/@linxiraos%2Fide":
			fmt.Fprint(w, `{"dist-tags":{"latest":"1.5.20"},"versions":{"1.5.20":{}}}`)
		default:
			http.NotFound(w, r)
		}
	}))
	t.Cleanup(srv.Close)
	return srv
}

func provisionVersionOptions(root, registryURL string, client *http.Client, runNpm func(context.Context, string, string, string) error) *acp.VersionManagerOptions {
	return &acp.VersionManagerOptions{
		Root:                   root,
		NPMRegistryURL:         registryURL,
		Client:                 client,
		CurrentTerminalVersion: "1.5.0",
		Getenv:                 func(string) string { return "" },
		LookPath:               func(string) (string, error) { return "", errors.New("not found") },
		ProbeVersion:           func(context.Context, string) (string, error) { return "", errors.New("no probe") },
		NPMConfigRegistry:      func(context.Context) (string, error) { return "", errors.New("no npm config") },
		DistroNPMRegistry:      func(context.Context) (string, error) { return "", errors.New("no linxira mirror") },
		RunNpm:                 runNpm,
		Verify:                 func(context.Context, string, string) error { return nil },
	}
}

func TestProvisionRequiresConfirmationAndCompletesOnce(t *testing.T) {
	srv := provisionRegistryServer(t)
	configRoot := t.TempDir()
	toolsRoot := filepath.Join(configRoot, "tools")
	var mu sync.Mutex
	var specs, registries []string
	runNpm := func(ctx context.Context, staging, spec, registry string) error {
		mu.Lock()
		specs = append(specs, spec)
		registries = append(registries, registry)
		mu.Unlock()
		tool := acp.ToolZetcode
		if strings.HasPrefix(spec, "@linxiraos/ide@") {
			tool = acp.ToolZetaide
		}
		return fakeProvisionBinary(t, staging, tool)
	}
	var events []ProvisionProgress
	opts := ProvisionOptions{
		ConfigRoot:            configRoot,
		VersionManagerOptions: provisionVersionOptions(toolsRoot, srv.URL+"/npm", srv.Client(), runNpm),
		IsLinxiraOS:           func() bool { return true },
		Getenv:                func(string) string { return "" },
		Logf:                  func(string, ...any) {},
		Progress:              func(p ProvisionProgress) { events = append(events, p) },
	}
	ctx := context.Background()

	result, err := Run(ctx, opts)
	if err != nil {
		t.Fatalf("Run(confirm=false): %v", err)
	}
	if result.Status != ProvisionStatusConfirmationRequired || result.LinxiraOS != true {
		t.Fatalf("unconfirmed result = %+v", result)
	}
	if strings.Join(result.Missing, ",") != "zetacode,zetaide" {
		t.Fatalf("missing = %v", result.Missing)
	}
	if len(specs) != 0 || len(registries) != 0 {
		t.Fatalf("unconfirmed run invoked npm: specs=%v registries=%v", specs, registries)
	}
	if _, err := os.Stat(ProvisionMarkerPath(configRoot)); !os.IsNotExist(err) {
		t.Fatalf("unconfirmed run wrote a marker: %v", err)
	}
	if _, err := os.Stat(ProvisionLockPath(configRoot)); !os.IsNotExist(err) {
		t.Fatalf("unconfirmed run left a lock: %v", err)
	}

	opts.Confirm = true
	result, err = Run(ctx, opts)
	if err != nil {
		t.Fatalf("Run(confirm=true): %v", err)
	}
	if result.Status != ProvisionStatusCompleted || len(result.Tools) != 2 {
		t.Fatalf("confirmed result = %+v", result)
	}
	if result.Registry != srv.URL+"/npm" {
		t.Fatalf("registry = %q", result.Registry)
	}
	for _, tool := range result.Tools {
		if tool.Action != "installed" || tool.Version == "" || tool.BinaryPath == "" {
			t.Fatalf("tool result = %+v", tool)
		}
	}
	if strings.Join(specs, ",") != "@linxiraos/zeta@1.5.50,@linxiraos/ide@1.5.20" {
		t.Fatalf("npm specs = %v", specs)
	}
	for _, registry := range registries {
		if registry != srv.URL+"/npm" {
			t.Fatalf("npm registry = %q, want %q", registry, srv.URL+"/npm")
		}
	}
	if _, err := os.Stat(ProvisionMarkerPath(configRoot)); err != nil {
		t.Fatalf("completed run did not write marker: %v", err)
	}
	if _, err := os.Stat(ProvisionLockPath(configRoot)); !os.IsNotExist(err) {
		t.Fatalf("completed run left a lock: %v", err)
	}
	hasInstallProgress := false
	for _, event := range events {
		if event.Stage == "install" || event.Stage == "complete" {
			hasInstallProgress = true
		}
	}
	if !hasInstallProgress {
		t.Fatalf("missing progress events: %+v", events)
	}

	// One-shot marker: a second confirmed run does no work.
	opts.Confirm = true
	result, err = Run(ctx, opts)
	if err != nil {
		t.Fatalf("second Run: %v", err)
	}
	if result.Status != ProvisionStatusAlreadyProvisioned || len(specs) != 2 {
		t.Fatalf("second run = %+v, npm calls = %d", result, len(specs))
	}

	// Without a marker, both active installs are reported up-to-date.
	if err := os.Remove(ProvisionMarkerPath(configRoot)); err != nil {
		t.Fatal(err)
	}
	result, err = Run(ctx, opts)
	if err != nil {
		t.Fatalf("up-to-date Run: %v", err)
	}
	if result.Status != ProvisionStatusUpToDate || len(result.Missing) != 0 || len(specs) != 2 {
		t.Fatalf("up-to-date run = %+v, npm calls = %d", result, len(specs))
	}
	if _, err := os.Stat(ProvisionMarkerPath(configRoot)); err != nil {
		t.Fatalf("up-to-date run did not write marker: %v", err)
	}
}

func TestProvisionAutoInstallPolicy(t *testing.T) {
	for _, tc := range []struct {
		name        string
		autoInstall bool
		env         string
		wantStatus  ProvisionStatus
		wantNpm     int
	}{
		{name: "default requires confirmation", env: "", wantStatus: ProvisionStatusConfirmationRequired, wantNpm: 0},
		{name: "env off requires confirmation", env: "0", wantStatus: ProvisionStatusConfirmationRequired, wantNpm: 0},
		{name: "env switch auto installs", env: "1", wantStatus: ProvisionStatusCompleted, wantNpm: 2},
		{name: "option switch auto installs", autoInstall: true, env: "", wantStatus: ProvisionStatusCompleted, wantNpm: 2},
	} {
		t.Run(tc.name, func(t *testing.T) {
			srv := provisionRegistryServer(t)
			configRoot := t.TempDir()
			var mu sync.Mutex
			npmCalls := 0
			runNpm := func(ctx context.Context, staging, spec, registry string) error {
				mu.Lock()
				npmCalls++
				mu.Unlock()
				tool := acp.ToolZetcode
				if strings.HasPrefix(spec, "@linxiraos/ide@") {
					tool = acp.ToolZetaide
				}
				return fakeProvisionBinary(t, staging, tool)
			}
			opts := ProvisionOptions{
				ConfigRoot:            configRoot,
				VersionManagerOptions: provisionVersionOptions(filepath.Join(configRoot, "tools"), srv.URL+"/npm", srv.Client(), runNpm),
				IsLinxiraOS:           func() bool { return true },
				Getenv: func(key string) string {
					if key == AutoInstallEnvVar {
						return tc.env
					}
					return ""
				},
				AutoInstall: tc.autoInstall,
				Logf:        func(string, ...any) {},
			}
			result, err := Run(context.Background(), opts)
			if err != nil {
				t.Fatalf("Run: %v", err)
			}
			if result.Status != tc.wantStatus {
				t.Fatalf("status = %q, want %q (%+v)", result.Status, tc.wantStatus, result)
			}
			mu.Lock()
			gotNpm := npmCalls
			mu.Unlock()
			if gotNpm != tc.wantNpm {
				t.Fatalf("npm calls = %d, want %d", gotNpm, tc.wantNpm)
			}
		})
	}
}

func TestProvisionNonLinxiraNoop(t *testing.T) {
	configRoot := t.TempDir()
	npmCalls := 0
	opts := ProvisionOptions{
		ConfigRoot: configRoot,
		VersionManagerOptions: provisionVersionOptions(filepath.Join(configRoot, "tools"), "", nil, func(context.Context, string, string, string) error {
			npmCalls++
			return nil
		}),
		IsLinxiraOS: func() bool { return false },
		Confirm:     true,
		Logf:        func(string, ...any) {},
	}
	result, err := Run(context.Background(), opts)
	if err != nil {
		t.Fatalf("Run: %v", err)
	}
	if result.Status != ProvisionStatusNotLinxira || result.LinxiraOS {
		t.Fatalf("non-Linxira result = %+v", result)
	}
	if npmCalls != 0 {
		t.Fatalf("non-Linxira invoked npm %d times", npmCalls)
	}
	if _, err := os.Stat(ProvisionStateDir(configRoot)); !os.IsNotExist(err) {
		t.Fatalf("non-Linxira wrote provisioning state: %v", err)
	}
}

func TestProvisionFailureRollbackRetryGuardAndConfirmedRetry(t *testing.T) {
	srv := provisionRegistryServer(t)
	configRoot := t.TempDir()
	toolsRoot := filepath.Join(configRoot, "tools")
	var mu sync.Mutex
	var specs []string
	failIde := true
	runNpm := func(ctx context.Context, staging, spec, registry string) error {
		mu.Lock()
		specs = append(specs, spec)
		shouldFail := failIde && strings.HasPrefix(spec, "@linxiraos/ide@")
		mu.Unlock()
		tool := acp.ToolZetcode
		if strings.HasPrefix(spec, "@linxiraos/ide@") {
			tool = acp.ToolZetaide
			if shouldFail {
				// Leave a partial staging file behind: FetchTool must remove
				// the whole staging tree and keep the previous state intact.
				_ = fakeProvisionBinary(t, staging, tool)
				return errors.New(strings.Repeat("npm failure detail ", 400))
			}
		}
		return fakeProvisionBinary(t, staging, tool)
	}
	opts := ProvisionOptions{
		ConfigRoot:            configRoot,
		VersionManagerOptions: provisionVersionOptions(toolsRoot, srv.URL+"/npm", srv.Client(), runNpm),
		IsLinxiraOS:           func() bool { return true },
		Getenv:                func(string) string { return "" },
		Confirm:               true,
		Logf:                  func(string, ...any) {},
	}
	ctx := context.Background()

	result, err := Run(ctx, opts)
	if err == nil || result.Status != ProvisionStatusFailed {
		t.Fatalf("failed run = %+v, %v", result, err)
	}
	if len(result.Error) > provisionMaxErrorLength+3 {
		t.Fatalf("failure error is not bounded: %d bytes", len(result.Error))
	}
	if result.Attempts != 1 {
		t.Fatalf("attempts = %d", result.Attempts)
	}
	if _, err := os.Stat(filepath.Join(toolsRoot, acp.ToolZetcode, "active.json")); err != nil {
		t.Fatalf("successful zetcode install missing active marker: %v", err)
	}
	if _, err := os.Stat(filepath.Join(toolsRoot, acp.ToolZetaide, "1.5.20")); !os.IsNotExist(err) {
		t.Fatalf("failed zetaide install left a version directory: %v", err)
	}
	if matches, _ := filepath.Glob(filepath.Join(toolsRoot, acp.ToolZetaide, ".zetaide-staging-*")); len(matches) != 0 {
		t.Fatalf("failed zetaide install leaked staging: %v", matches)
	}
	if _, err := os.Stat(ProvisionLockPath(configRoot)); !os.IsNotExist(err) {
		t.Fatalf("failed run left a lock: %v", err)
	}
	marker, ok := readProvisionMarker(ProvisionMarkerPath(configRoot))
	if !ok || marker.Status != provisionMarkerFailed || marker.Attempts != 1 || marker.Error == "" {
		t.Fatalf("failed marker = %+v, ok=%v", marker, ok)
	}
	mu.Lock()
	firstSpecs := append([]string(nil), specs...)
	mu.Unlock()
	if len(firstSpecs) != 2 {
		t.Fatalf("first run npm specs = %v", firstSpecs)
	}

	// Unattended retry is blocked by the failed marker.
	opts.Confirm = false
	opts.AutoInstall = true
	result, err = Run(ctx, opts)
	if err != nil || result.Status != ProvisionStatusRetryBlocked {
		t.Fatalf("retry guard = %+v, %v", result, err)
	}
	mu.Lock()
	guardedSpecs := len(specs)
	mu.Unlock()
	if guardedSpecs != len(firstSpecs) {
		t.Fatalf("retry guard invoked npm: %v", specs)
	}

	// Explicit confirmation retries, dedupes zetcode and completes zetaide.
	failIde = false
	opts.AutoInstall = false
	opts.Confirm = true
	result, err = Run(ctx, opts)
	if err != nil || result.Status != ProvisionStatusCompleted {
		t.Fatalf("confirmed retry = %+v, %v", result, err)
	}
	mu.Lock()
	finalSpecs := append([]string(nil), specs...)
	mu.Unlock()
	if len(finalSpecs) != 3 || finalSpecs[2] != "@linxiraos/ide@1.5.20" {
		t.Fatalf("retry npm specs = %v", finalSpecs)
	}
	if _, err := os.Stat(filepath.Join(toolsRoot, acp.ToolZetaide, "active.json")); err != nil {
		t.Fatalf("retry did not activate zetaide: %v", err)
	}
	marker, ok = readProvisionMarker(ProvisionMarkerPath(configRoot))
	if !ok || marker.Status != provisionMarkerCompleted {
		t.Fatalf("final marker = %+v, ok=%v", marker, ok)
	}
}

func TestProvisionLockAndStaleLock(t *testing.T) {
	configRoot := t.TempDir()
	lockPath := ProvisionLockPath(configRoot)
	now := time.Now()
	release, acquired, err := acquireProvisionLock(lockPath, now)
	if err != nil || !acquired {
		t.Fatalf("first lock = %v, %v", acquired, err)
	}
	if _, again, err := acquireProvisionLock(lockPath, now); err != nil || again {
		t.Fatalf("second lock = %v, %v", again, err)
	}

	// A held lock makes Run report locked without installing anything.
	srv := provisionRegistryServer(t)
	npmCalls := 0
	opts := ProvisionOptions{
		ConfigRoot: configRoot,
		VersionManagerOptions: provisionVersionOptions(filepath.Join(configRoot, "tools"), srv.URL+"/npm", srv.Client(), func(context.Context, string, string, string) error {
			npmCalls++
			return errors.New("should not run")
		}),
		IsLinxiraOS: func() bool { return true },
		Confirm:     true,
		Logf:        func(string, ...any) {},
	}
	result, err := Run(context.Background(), opts)
	if err != nil || result.Status != ProvisionStatusLocked || npmCalls != 0 {
		t.Fatalf("locked Run = %+v, %v, npm=%d", result, err, npmCalls)
	}

	release()
	stale := provisionLockInfo{PID: 99999, CreatedAt: now.Add(-provisionLockStaleAfter - time.Minute).UTC().Format(time.RFC3339)}
	data, err := json.Marshal(stale)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(filepath.Dir(lockPath), 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(lockPath, data, 0o600); err != nil {
		t.Fatal(err)
	}
	release, acquired, err = acquireProvisionLock(lockPath, now)
	if err != nil || !acquired {
		t.Fatalf("stale lock = %v, %v", acquired, err)
	}
	release()
}

func TestProvisionActivatesInstalledInactiveTool(t *testing.T) {
	srv := provisionRegistryServer(t)
	configRoot := t.TempDir()
	toolsRoot := filepath.Join(configRoot, "tools")
	versionDir := filepath.Join(toolsRoot, acp.ToolZetcode, "1.5.44")
	name := acp.ToolZetcode
	if runtime.GOOS == "windows" {
		name += ".exe"
	}
	if err := os.MkdirAll(versionDir, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(versionDir, name), []byte("old-zetacode"), 0o755); err != nil {
		t.Fatal(err)
	}
	record := map[string]string{
		"tool": acp.ToolZetcode, "version": "1.5.44", "source": "npm",
		"binary": name, "installedat": time.Now().UTC().Format(time.RFC3339),
	}
	recordBytes, err := json.Marshal(record)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(versionDir, "install.json"), recordBytes, 0o644); err != nil {
		t.Fatal(err)
	}

	var specs []string
	runNpm := func(ctx context.Context, staging, spec, registry string) error {
		specs = append(specs, spec)
		tool := acp.ToolZetcode
		if strings.HasPrefix(spec, "@linxiraos/ide@") {
			tool = acp.ToolZetaide
		}
		return fakeProvisionBinary(t, staging, tool)
	}
	opts := ProvisionOptions{
		ConfigRoot:            configRoot,
		VersionManagerOptions: provisionVersionOptions(toolsRoot, srv.URL+"/npm", srv.Client(), runNpm),
		IsLinxiraOS:           func() bool { return true },
		Getenv:                func(string) string { return "" },
		Confirm:               true,
		Logf:                  func(string, ...any) {},
	}
	result, err := Run(context.Background(), opts)
	if err != nil || result.Status != ProvisionStatusCompleted {
		t.Fatalf("Run = %+v, %v", result, err)
	}
	if strings.Join(result.Missing, ",") != "zetaide" {
		t.Fatalf("missing = %v", result.Missing)
	}
	if len(specs) != 1 || specs[0] != "@linxiraos/ide@1.5.20" {
		t.Fatalf("npm specs = %v, want only zetaide", specs)
	}
	activated := false
	for _, tool := range result.Tools {
		if tool.Tool == acp.ToolZetcode && tool.Action == "activated" && tool.Version == "1.5.44" {
			activated = true
		}
	}
	if !activated {
		t.Fatalf("zetacode was not activated: %+v", result.Tools)
	}
	if _, err := os.Stat(filepath.Join(versionDir, "active.json")); err == nil {
		// active.json lives under the tool root, not the version dir.
		t.Fatal("unexpected active.json inside version dir")
	}
	if _, err := os.Stat(filepath.Join(toolsRoot, acp.ToolZetcode, "active.json")); err != nil {
		t.Fatalf("zetacode active marker missing: %v", err)
	}
}
