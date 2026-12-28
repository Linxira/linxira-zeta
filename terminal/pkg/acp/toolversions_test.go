// Copyright 2026, Linxira OS
// SPDX-License-Identifier: Apache-2.0

package acp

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
	"sync/atomic"
	"testing"
	"time"

	"github.com/wavetermdev/waveterm/pkg/wavebase"
)

func TestToolVersionParsingAndCompare(t *testing.T) {
	valid := []struct{ in, want string }{
		{"1.5.44", "1.5.44"},
		{"v1.5.44", "1.5.44"},
		{"V2.0.0-beta.1", "2.0.0-beta.1"},
		{" 1.5.44+build.7 ", "1.5.44+build.7"},
	}
	for _, tc := range valid {
		got, err := NormalizeToolVersion(tc.in)
		if err != nil || got != tc.want {
			t.Errorf("NormalizeToolVersion(%q) = %q, %v; want %q", tc.in, got, err, tc.want)
		}
	}
	invalid := []string{"", "latest", "npx", "../1.5.44", "1.5.44/../../x", `1.5\44`, "1.5..44", "1.5.44.", ".hidden", "1.5.44 beta"}
	for _, raw := range invalid {
		if got, err := NormalizeToolVersion(raw); err == nil {
			t.Errorf("NormalizeToolVersion(%q) = %q, want error", raw, got)
		}
	}

	outputs := map[string]string{
		"zetacode 1.5.44":              "1.5.44",
		"zetacode v2.0.0-beta.1 (dev)": "2.0.0-beta.1",
		"no version information here":  "",
		"tool version 1.5":             "1.5",
	}
	for out, want := range outputs {
		if got := parseVersionFromOutput(out); got != want {
			t.Errorf("parseVersionFromOutput(%q) = %q, want %q", out, got, want)
		}
	}

	compares := []struct {
		a, b string
		want int
	}{
		{"1.5.44", "1.5.50", -1},
		{"1.5.44", "1.5.44", 0},
		{"2.0.0", "1.9.9", 1},
		{"1.5.44-beta.1", "1.5.44", -1},
		{"1.5.44", "1.5.44-beta.1", 1},
		{"1.5", "1.5.0", 0},
		{"1.10.0", "1.9.9", 1},
	}
	for _, tc := range compares {
		if got := CompareToolVersions(tc.a, tc.b); got != tc.want {
			t.Errorf("CompareToolVersions(%q, %q) = %d, want %d", tc.a, tc.b, got, tc.want)
		}
	}
}

func writeFakeToolBinary(t *testing.T, dir, tool string) string {
	t.Helper()
	name := tool
	if runtime.GOOS == "windows" {
		name += ".exe"
	}
	path := filepath.Join(dir, name)
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, []byte("stub-"+tool), 0o755); err != nil {
		t.Fatal(err)
	}
	return path
}

func testVersionManagerOptions(t *testing.T, root string) VersionManagerOptions {
	t.Helper()
	return VersionManagerOptions{
		Root:                   root,
		CurrentTerminalVersion: "1.5.0",
		Getenv:                 func(string) string { return "" },
		LookPath:               func(string) (string, error) { return "", errors.New("not found") },
		ProbeVersion:           func(context.Context, string) (string, error) { return "", errors.New("no probe") },
		NPMConfigRegistry:      func(context.Context) (string, error) { return "", errors.New("no npm config") },
		DistroNPMRegistry:      func(context.Context) (string, error) { return "", errors.New("no linxira mirror") },
		RunNpm: func(ctx context.Context, staging, spec, registry string) error {
			tool := ToolZetcode
			if strings.Contains(spec, "/ide@") {
				tool = ToolZetaide
			}
			bin := writeFakeToolBinary(t, filepath.Join(staging, "bin"), tool)
			return os.WriteFile(bin, []byte("fake:"+spec), 0o755)
		},
		Verify: func(context.Context, string, string) error { return nil },
	}
}

func TestVersionManagerStatusListAndChecksOffline(t *testing.T) {
	var npmZetcodeLatest atomic.Value
	npmZetcodeLatest.Store("1.5.50")
	var npmNoDistTags atomic.Bool
	var terminalReleaseTag atomic.Value
	terminalReleaseTag.Store("zeta-terminal-v1.6.0")
	requests := int32(0)

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		atomic.AddInt32(&requests, 1)
		switch r.URL.EscapedPath() {
		case "/npm/@linxiraos%2Fzeta":
			if r.Header.Get("Accept") != "application/json" {
				t.Errorf("npm check Accept = %q", r.Header.Get("Accept"))
			}
			if npmNoDistTags.Load() {
				fmt.Fprint(w, `{"dist-tags":{},"versions":{"1.5.44":{},"1.6.0":{},"1.5.50":{}}}`)
				return
			}
			fmt.Fprintf(w, `{"dist-tags":{"latest":%q},"versions":{"1.5.44":{},"1.5.50":{}}}`, npmZetcodeLatest.Load())
		case "/npm/@linxiraos%2Fide":
			fmt.Fprint(w, `{"dist-tags":{"latest":"1.5.20"},"versions":{"1.5.20":{}}}`)
		case "/gh/repos/Linxira-OS/linxira-zeta/releases":
			if r.Header.Get("User-Agent") == "" {
				t.Errorf("GitHub request is missing a User-Agent")
			}
			fmt.Fprintf(w, `[
				{"tag_name":"v9.9.9","html_url":"https://example.invalid/zetacode","draft":false,"prerelease":false},
				{"tag_name":"zeta-terminal-v2.0.0","html_url":"https://example.invalid/pre","draft":false,"prerelease":true},
				{"tag_name":%q,"html_url":"https://github.com/Linxira-OS/linxira-zeta/releases/tag/%s","draft":false,"prerelease":false}
			]`, terminalReleaseTag.Load(), terminalReleaseTag.Load())
		default:
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()

	lookPath := func(name string) (string, error) {
		switch name {
		case "zetacode", "zetacode.exe":
			return "/fake/bin/zetacode", nil
		case "zetaide", "zetaide.exe":
			return "/fake/bin/zetaide", nil
		}
		return "", errors.New("not found")
	}
	probe := func(_ context.Context, binary string) (string, error) {
		if strings.Contains(binary, "zetaide") {
			return "1.5.20", nil
		}
		if strings.Contains(binary, "zetacode") {
			return "1.4.0", nil
		}
		return "", errors.New("unknown")
	}
	opts := testVersionManagerOptions(t, t.TempDir())
	opts.NPMRegistryURL = srv.URL + "/npm"
	opts.GitHubAPIURL = srv.URL + "/gh"
	opts.Client = srv.Client()
	opts.LookPath = lookPath
	opts.ProbeVersion = probe
	vm := NewVersionManager(opts)
	ctx := context.Background()

	status, err := vm.Status(ctx)
	if err != nil {
		t.Fatalf("Status: %v", err)
	}
	if len(status.Tools) != 3 || status.Tools[0].Tool != ToolZetcode || status.Tools[1].Tool != ToolZetaide || status.Tools[2].Tool != ToolTerminal {
		t.Fatalf("unexpected tool order: %+v", status.Tools)
	}
	if status.TerminalVersion != "1.5.0" || status.Tools[2].CurrentVersion != "1.5.0" || status.Tools[2].CurrentSource != "app" {
		t.Fatalf("unexpected terminal status: %+v", status.Tools[2])
	}
	if status.Tools[0].CurrentSource != "path" || status.Tools[0].CurrentVersion != "1.4.0" {
		t.Fatalf("unexpected zetcode detection: %+v", status.Tools[0])
	}
	list, err := vm.List(ctx, ToolZetaide)
	if err != nil || list.Tool != ToolZetaide || list.CurrentVersion != "1.5.20" {
		t.Fatalf("List(zetaide) = %+v, %v", list, err)
	}
	if _, err := vm.List(ctx, "bogus"); err == nil {
		t.Fatal("List with unknown tool must fail")
	}

	check, err := vm.Check(ctx, ToolZetcode)
	if err != nil {
		t.Fatalf("Check(zetcode): %v", err)
	}
	if check.LatestVersion != "1.5.50" || !check.UpdateAvailable || check.Source != "npm" || check.CurrentVersion != "1.4.0" {
		t.Fatalf("unexpected zetcode check: %+v", check)
	}
	if !strings.Contains(check.ReleaseURL, "@linxiraos/zeta") {
		t.Fatalf("unexpected zetcode release URL %q", check.ReleaseURL)
	}
	check, err = vm.Check(ctx, ToolZetaide)
	if err != nil {
		t.Fatalf("Check(zetaide): %v", err)
	}
	if check.LatestVersion != "1.5.20" || check.UpdateAvailable {
		t.Fatalf("unexpected up-to-date zetaide check: %+v", check)
	}
	check, err = vm.Check(ctx, ToolTerminal)
	if err != nil {
		t.Fatalf("Check(terminal): %v", err)
	}
	if check.LatestVersion != "1.6.0" || !check.UpdateAvailable || check.Source != "github" ||
		check.ReleaseURL != "https://github.com/Linxira-OS/linxira-zeta/releases/tag/zeta-terminal-v1.6.0" {
		t.Fatalf("unexpected terminal check: %+v", check)
	}
	if _, err := vm.Check(ctx, "npx"); err == nil {
		t.Fatal("Check with unknown tool must fail")
	}

	// Latest matching version from the versions map when dist-tags is absent.
	npmNoDistTags.Store(true)
	check, err = vm.Check(ctx, ToolZetcode)
	if err != nil || check.LatestVersion != "1.6.0" {
		t.Fatalf("versions-map zetcode check = %+v, %v", check, err)
	}
	npmNoDistTags.Store(false)
	npmZetcodeLatest.Store("1.6.0")
	check, err = vm.Check(ctx, ToolZetcode)
	if err != nil || check.LatestVersion != "1.6.0" {
		t.Fatalf("updated zetcode check = %+v, %v", check, err)
	}

	// Up-to-date Terminal must not report an update.
	opts.CurrentTerminalVersion = "1.7.0"
	vm = NewVersionManager(opts)
	check, err = vm.Check(ctx, ToolTerminal)
	if err != nil || check.UpdateAvailable {
		t.Fatalf("up-to-date terminal check = %+v, %v", check, err)
	}
	if atomic.LoadInt32(&requests) == 0 {
		t.Fatal("checks never reached the fake servers")
	}

	// Non-200 responses surface as errors and never install anything.
	errSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		http.Error(w, "boom", http.StatusBadGateway)
	}))
	defer errSrv.Close()
	opts.NPMRegistryURL = errSrv.URL + "/npm"
	opts.GitHubAPIURL = errSrv.URL + "/gh"
	opts.Client = errSrv.Client()
	vm = NewVersionManager(opts)
	if _, err := vm.Check(ctx, ToolZetcode); err == nil {
		t.Fatal("npm failure must return an error")
	}
	if _, err := vm.Check(ctx, ToolTerminal); err == nil {
		t.Fatal("GitHub failure must return an error")
	}
}

func TestVersionManagerCheckRespectsTimeout(t *testing.T) {
	block := make(chan struct{})
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		select {
		case <-block:
		case <-r.Context().Done():
		}
	}))
	defer srv.Close()
	defer close(block)

	opts := testVersionManagerOptions(t, t.TempDir())
	opts.NPMRegistryURL = srv.URL + "/npm"
	opts.Client = srv.Client()
	opts.Timeout = 80 * time.Millisecond
	vm := NewVersionManager(opts)
	start := time.Now()
	if _, err := vm.Check(context.Background(), ToolZetcode); err == nil {
		t.Fatal("a slow registry must time out")
	}
	if elapsed := time.Since(start); elapsed > 2*time.Second {
		t.Fatalf("check ignored the injected timeout (%s)", elapsed)
	}
}

func TestVersionManagerInstallActivateRollbackAndResolution(t *testing.T) {
	configDir := t.TempDir()
	oldConfig := wavebase.ConfigHome_VarCache
	oldResources := wavebase.AppResourcesPath_VarCache
	wavebase.ConfigHome_VarCache = configDir
	wavebase.AppResourcesPath_VarCache = ""
	t.Cleanup(func() {
		wavebase.ConfigHome_VarCache = oldConfig
		wavebase.AppResourcesPath_VarCache = oldResources
	})
	t.Setenv("ZETACODE_PATH", "")

	root := ManagedToolsRoot()
	opts := testVersionManagerOptions(t, root)
	var npmCalls int
	opts.RunNpm = func(ctx context.Context, staging, spec string, registry string) error {
		npmCalls++
		tool := ToolZetcode
		if strings.HasPrefix(spec, "@linxiraos/ide@") {
			tool = ToolZetaide
		} else if !strings.HasPrefix(spec, "@linxiraos/zeta@") {
			t.Fatalf("unexpected npm spec %q", spec)
		}
		bin := writeFakeToolBinary(t, filepath.Join(staging, "bin"), tool)
		return os.WriteFile(bin, []byte("fake:"+spec), 0o755)
	}
	vm := NewVersionManager(opts)
	ctx := context.Background()

	if _, err := vm.Install(ctx, ToolZetcode, "1.5.44", false); err == nil {
		t.Fatal("install without confirmation must fail")
	}
	if _, err := vm.Install(ctx, ToolZetcode, "../escape", true); err == nil {
		t.Fatal("path traversal version must fail")
	}
	if _, err := vm.Install(ctx, ToolZetcode, "npx", true); err == nil {
		t.Fatal("implicit runner version must fail")
	}
	if _, err := vm.Install(ctx, ToolTerminal, "1.5.44", true); err == nil {
		t.Fatal("terminal install must be rejected")
	}
	if _, err := vm.Install(ctx, "npx", "1.5.44", true); err == nil {
		t.Fatal("unknown tool install must fail")
	}
	if npmCalls != 0 {
		t.Fatalf("rejected installs invoked npm %d times", npmCalls)
	}

	installed, err := vm.Install(ctx, ToolZetcode, "1.5.44", true)
	if err != nil {
		t.Fatalf("Install(1.5.44): %v", err)
	}
	if !installed.Active || installed.Version != "1.5.44" || installed.BinaryPath == "" {
		t.Fatalf("unexpected install result: %+v", installed)
	}
	if _, err := os.Stat(installed.BinaryPath); err != nil {
		t.Fatalf("installed binary missing: %v", err)
	}
	if npmCalls != 1 {
		t.Fatalf("npm calls = %d, want 1", npmCalls)
	}

	// The active marker atomically resolves the installed zetcode.
	command, args, err := ResolveAgentACPCommand(AgentCatalogEntry{
		ID: "zetacode", Name: "Zeta Code", ACPCommand: []string{"zetacode", "acp"},
	}, ManagedAgentsRoot())
	if err != nil {
		t.Fatalf("ResolveAgentACPCommand(managed): %v", err)
	}
	if command != installed.BinaryPath || len(args) != 1 || args[0] != "acp" {
		t.Fatalf("managed resolution = %q %v, want %q [acp]", command, args, installed.BinaryPath)
	}
	if binary, ok := ActiveManagedToolBinary(ToolZetcode); !ok || binary != installed.BinaryPath {
		t.Fatalf("ActiveManagedToolBinary = %q, %v", binary, ok)
	}

	// A re-install of the same version reuses the managed install (dedupe).
	deduped, err := vm.Install(ctx, ToolZetcode, "v1.5.44", true)
	if err != nil {
		t.Fatalf("deduped Install: %v", err)
	}
	if !deduped.Deduplicated || !deduped.Active || deduped.Version != "1.5.44" || npmCalls != 1 {
		t.Fatalf("dedupe result = %+v, npmCalls=%d", deduped, npmCalls)
	}

	second, err := vm.Install(ctx, ToolZetcode, "1.5.50", true)
	if err != nil {
		t.Fatalf("Install(1.5.50): %v", err)
	}
	if second.Version != "1.5.50" || !second.Active || npmCalls != 2 {
		t.Fatalf("second install = %+v, npmCalls=%d", second, npmCalls)
	}
	status, err := vm.List(ctx, ToolZetcode)
	if err != nil {
		t.Fatalf("List(zetcode): %v", err)
	}
	if len(status.Installed) != 2 || status.Installed[0].Version != "1.5.50" || !status.Installed[0].Active {
		t.Fatalf("installed versions = %+v", status.Installed)
	}
	if status.Installed[1].Version != "1.5.44" || status.Installed[1].Active {
		t.Fatalf("installed versions = %+v", status.Installed)
	}
	if status.ActiveVersion != "1.5.50" || status.CurrentSource != "managed" || status.CurrentVersion != "1.5.50" {
		t.Fatalf("status after second install = %+v", status)
	}

	// Switch back to the first version; the marker updates atomically.
	switched, err := vm.Activate(ctx, ToolZetcode, "1.5.44")
	if err != nil {
		t.Fatalf("Activate(1.5.44): %v", err)
	}
	if switched.ActiveVersion != "1.5.44" || switched.CurrentVersion != "1.5.44" || switched.CurrentSource != "managed" {
		t.Fatalf("status after activate = %+v", switched)
	}
	if !switched.Installed[1].Active || switched.Installed[0].Active {
		t.Fatalf("active flags after activate = %+v", switched.Installed)
	}
	markerPath := filepath.Join(root, ToolZetcode, activeToolMarkerName)
	markerBytes, err := os.ReadFile(markerPath)
	if err != nil {
		t.Fatalf("read active marker: %v", err)
	}
	var marker activeToolMarker
	if err := json.Unmarshal(markerBytes, &marker); err != nil || marker.Version != "1.5.44" {
		t.Fatalf("active marker = %s (%v)", markerBytes, err)
	}
	if _, err := vm.Activate(ctx, ToolZetcode, "9.9.9"); err == nil {
		t.Fatal("activating a missing version must fail")
	}
	if _, err := vm.Activate(ctx, ToolZetcode, "../1.5.44"); err == nil {
		t.Fatal("activating a traversal version must fail")
	}
	if _, err := vm.Activate(ctx, ToolTerminal, "1.5.44"); err == nil {
		t.Fatal("activating terminal must fail")
	}
	markerAfter, err := os.ReadFile(markerPath)
	if err != nil || string(markerAfter) != string(markerBytes) {
		t.Fatalf("failed activation changed the active marker: %s", markerAfter)
	}

	// ZETACODE_PATH still wins over the managed active version.
	custom := filepath.Join(t.TempDir(), "custom-zetacode")
	t.Setenv("ZETACODE_PATH", custom)
	command, args, err = ResolveAgentACPCommand(AgentCatalogEntry{
		ID: "zetacode", Name: "Zeta Code", ACPCommand: []string{"zetacode", "acp"},
	}, ManagedAgentsRoot())
	if err != nil || command != custom || len(args) != 1 || args[0] != "acp" {
		t.Fatalf("ZETACODE_PATH override resolution = %q %v %v", command, args, err)
	}
	t.Setenv("ZETACODE_PATH", "")

	// Managed active wins over a bundled CLI; removing the marker falls back to bundled.
	resources := t.TempDir()
	wavebase.AppResourcesPath_VarCache = resources
	bundledName := "zetacode"
	if runtime.GOOS == "windows" {
		bundledName += ".exe"
	}
	bundled := filepath.Join(resources, bundledName)
	if err := os.WriteFile(bundled, []byte("bundled"), 0o755); err != nil {
		t.Fatal(err)
	}
	command, _, err = ResolveAgentACPCommand(AgentCatalogEntry{
		ID: "zetacode", Name: "Zeta Code", ACPCommand: []string{"zetacode", "acp"},
	}, ManagedAgentsRoot())
	if err != nil || command != switched.ActivePath {
		t.Fatalf("managed should beat bundled: command=%q want=%q err=%v", command, switched.ActivePath, err)
	}
	if err := os.Remove(markerPath); err != nil {
		t.Fatal(err)
	}
	command, _, err = ResolveAgentACPCommand(AgentCatalogEntry{
		ID: "zetacode", Name: "Zeta Code", ACPCommand: []string{"zetacode", "acp"},
	}, ManagedAgentsRoot())
	if err != nil || command != bundled {
		t.Fatalf("bundled fallback resolution = %q, want %q (err=%v)", command, bundled, err)
	}
	// Re-activate for the rollback assertions below.
	if _, err := vm.Activate(ctx, ToolZetcode, "1.5.44"); err != nil {
		t.Fatalf("reactivate: %v", err)
	}

	// A failed fetch preserves the previous install and active version.
	opts.RunNpm = func(ctx context.Context, staging, spec string, registry string) error {
		return context.Canceled
	}
	vm = NewVersionManager(opts)
	if _, err := vm.Install(ctx, ToolZetcode, "1.6.0", true); err == nil {
		t.Fatal("expected failed fetch")
	}
	status, err = vm.List(ctx, ToolZetcode)
	if err != nil {
		t.Fatalf("List after failed fetch: %v", err)
	}
	if status.ActiveVersion != "1.5.44" || len(status.Installed) != 2 {
		t.Fatalf("failed fetch changed installed state: %+v", status)
	}
	if matches, _ := filepath.Glob(filepath.Join(root, ToolZetcode, ".zetacode-staging-*")); len(matches) != 0 {
		t.Fatalf("staging leaked after failed fetch: %v", matches)
	}
	if _, err := os.Stat(filepath.Join(root, ToolZetcode, "1.6.0")); !os.IsNotExist(err) {
		t.Fatalf("failed fetch left a version directory: %v", err)
	}

	// Verification failure after npm ran also rolls back.
	opts.RunNpm = func(ctx context.Context, staging, spec string, registry string) error {
		writeFakeToolBinary(t, filepath.Join(staging, "bin"), ToolZetcode)
		return nil
	}
	opts.Verify = func(context.Context, string, string) error { return errors.New("bad version") }
	vm = NewVersionManager(opts)
	if _, err := vm.Install(ctx, ToolZetcode, "1.6.1", true); err == nil {
		t.Fatal("expected verification failure")
	}
	if _, err := os.Stat(filepath.Join(root, ToolZetcode, "1.6.1")); !os.IsNotExist(err) {
		t.Fatalf("verification failure left a version directory: %v", err)
	}
	if matches, _ := filepath.Glob(filepath.Join(root, ToolZetcode, ".zetacode-staging-*")); len(matches) != 0 {
		t.Fatalf("staging leaked after verification failure: %v", matches)
	}
}

func TestVersionManagerZetaideInstallAndActivationRecord(t *testing.T) {
	configDir := t.TempDir()
	oldConfig := wavebase.ConfigHome_VarCache
	wavebase.ConfigHome_VarCache = configDir
	t.Cleanup(func() { wavebase.ConfigHome_VarCache = oldConfig })
	root := ManagedToolsRoot()
	opts := testVersionManagerOptions(t, root)
	var specs []string
	opts.RunNpm = func(ctx context.Context, staging, spec string, registry string) error {
		specs = append(specs, spec)
		if spec != "@linxiraos/ide@1.5.20" {
			t.Fatalf("unexpected zetaide npm spec %q", spec)
		}
		bin := writeFakeToolBinary(t, filepath.Join(staging, "bin"), ToolZetaide)
		return os.WriteFile(bin, []byte("ide"), 0o755)
	}
	vm := NewVersionManager(opts)
	ctx := context.Background()

	result, err := vm.Install(ctx, ToolZetaide, "1.5.20", true)
	if err != nil {
		t.Fatalf("Install(zetaide): %v", err)
	}
	if result.Tool != ToolZetaide || result.Version != "1.5.20" || !result.Active {
		t.Fatalf("unexpected zetaide install result: %+v", result)
	}
	if len(specs) != 1 || specs[0] != "@linxiraos/ide@1.5.20" {
		t.Fatalf("npm specs = %v", specs)
	}
	status, err := vm.List(ctx, ToolZetaide)
	if err != nil {
		t.Fatalf("List(zetaide): %v", err)
	}
	if status.ActiveVersion != "1.5.20" || status.CurrentVersion != "1.5.20" || status.CurrentSource != "managed" {
		t.Fatalf("zetaide status = %+v", status)
	}
	// Zetcode's active record stays independent.
	zstatus, err := vm.List(ctx, ToolZetcode)
	if err != nil || zstatus.ActiveVersion != "" || len(zstatus.Installed) != 0 {
		t.Fatalf("zetaide install leaked into zetcode state: %+v err=%v", zstatus, err)
	}
	if binary, ok := ActiveManagedToolBinary(ToolZetaide); !ok || binary != result.BinaryPath {
		t.Fatalf("ActiveManagedToolBinary(zetaide) = %q, %v", binary, ok)
	}
	if _, ok := ActiveManagedToolBinary(ToolTerminal); ok {
		t.Fatal("terminal has no managed tool binary")
	}
	// Activating a version through a traversal name must be rejected.
	if _, err := vm.Activate(ctx, ToolZetaide, "..\\1.5.20"); err == nil {
		t.Fatal("zetaide traversal activation must fail")
	}
}

func TestVersionManagerTerminalUpdateIsHonest(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.EscapedPath() != "/repos/Linxira-OS/linxira-zeta/releases" {
			http.NotFound(w, r)
			return
		}
		fmt.Fprint(w, `[{"tag_name":"zeta-terminal-v1.6.0","html_url":"https://github.com/Linxira-OS/linxira-zeta/releases/tag/zeta-terminal-v1.6.0"}]`)
	}))
	defer srv.Close()
	root := t.TempDir()
	opts := testVersionManagerOptions(t, root)
	opts.GitHubAPIURL = srv.URL
	opts.Client = srv.Client()
	opts.CurrentTerminalVersion = "1.5.0"
	vm := NewVersionManager(opts)
	ctx := context.Background()

	if _, err := vm.TerminalUpdate(ctx, false); err == nil {
		t.Fatal("terminal update without confirmation must fail")
	}
	result, err := vm.TerminalUpdate(ctx, true)
	if err != nil {
		t.Fatalf("TerminalUpdate: %v", err)
	}
	if result.Action != "open-release" || !result.UpdateAvailable || result.LatestVersion != "1.6.0" ||
		result.CurrentVersion != "1.5.0" ||
		result.ReleaseURL != "https://github.com/Linxira-OS/linxira-zeta/releases/tag/zeta-terminal-v1.6.0" {
		t.Fatalf("unexpected terminal update result: %+v", result)
	}
	entries, err := os.ReadDir(root)
	if err != nil {
		t.Fatal(err)
	}
	if len(entries) != 0 {
		t.Fatalf("terminal update wrote files into the managed directory: %v", entries)
	}
}

func TestBundledZetcodeEnvFallbackAndManagedPriority(t *testing.T) {
	configDir := t.TempDir()
	oldConfig := wavebase.ConfigHome_VarCache
	oldResources := wavebase.AppResourcesPath_VarCache
	wavebase.ConfigHome_VarCache = configDir
	wavebase.AppResourcesPath_VarCache = ""
	t.Cleanup(func() {
		wavebase.ConfigHome_VarCache = oldConfig
		wavebase.AppResourcesPath_VarCache = oldResources
	})
	t.Setenv("ZETACODE_PATH", "")

	bundled := writeFakeToolBinary(t, t.TempDir(), "zetacode-sidecar")
	t.Setenv(BundledZetcodeEnvVar, bundled)
	entry := AgentCatalogEntry{ID: "zetacode", Name: "Zeta Code", ACPCommand: []string{"zetacode", "acp"}}
	command, args, err := ResolveAgentACPCommand(entry, ManagedAgentsRoot())
	if err != nil || command != bundled || len(args) != 1 || args[0] != "acp" {
		t.Fatalf("bundled env resolution = %q %v %v, want %q [acp]", command, args, err, bundled)
	}
	vm := NewVersionManager(testVersionManagerOptions(t, ManagedToolsRoot()))
	status, err := vm.List(context.Background(), ToolZetcode)
	if err != nil || status.CurrentSource != "bundled" || status.CurrentPath != bundled {
		t.Fatalf("status with bundled env = %+v err=%v", status, err)
	}

	// A managed active version still wins over the bundled sidecar.
	versionDir := filepath.Join(ManagedToolsRoot(), "zetacode", "1.5.44")
	managed := writeFakeToolBinary(t, versionDir, "zetacode")
	marker := activeToolMarker{Tool: ToolZetcode, Version: "1.5.44", Binary: filepath.Base(managed)}
	if err := writeJSONAtomic(filepath.Join(ManagedToolsRoot(), "zetacode", activeToolMarkerName), marker); err != nil {
		t.Fatal(err)
	}
	command, args, err = ResolveAgentACPCommand(entry, ManagedAgentsRoot())
	if err != nil || command != managed || len(args) != 1 || args[0] != "acp" {
		t.Fatalf("managed resolution over bundled env = %q %v %v, want %q", command, args, err, managed)
	}
}

func TestFetchToolNPMKeepsPackageTreeAndRollsBack(t *testing.T) {
	tool := ToolZetcode
	dest := filepath.Join(t.TempDir(), "tools", tool, "1.5.44")
	verify := func(context.Context, string, string) error { return nil }
	runNpm := func(version string) func(context.Context, string, string, string) error {
		return func(ctx context.Context, staging, spec string, registry string) error {
			if spec != "@linxiraos/zeta@"+version {
				t.Fatalf("unexpected spec %q", spec)
			}
			binDir := filepath.Join(staging, "node_modules", ".bin")
			payload := filepath.Join(staging, "node_modules", "@linxiraos", "zeta", "dist", "cli.js")
			if err := os.MkdirAll(binDir, 0o755); err != nil {
				return err
			}
			if err := os.MkdirAll(filepath.Dir(payload), 0o755); err != nil {
				return err
			}
			if err := os.WriteFile(payload, []byte("payload-"+version), 0o644); err != nil {
				return err
			}
			name := "zetacode"
			content := "#!/bin/sh\necho " + version + "\n"
			if runtime.GOOS == "windows" {
				name = "zetacode.cmd"
				content = "@ECHO off\r\nnode node_modules\\@linxiraos\\zeta\\dist\\cli.js %*\r\n"
			}
			return os.WriteFile(filepath.Join(binDir, name), []byte(content), 0o755)
		}
	}
	record, err := FetchTool(context.Background(), ToolFetchOptions{
		Tool:    tool,
		Version: "1.5.44",
		Source:  ToolSourceNPM,
		DestDir: dest,
		Verify:  verify,
		RunNpm:  runNpm("1.5.44"),
	})
	if err != nil {
		t.Fatalf("FetchTool(npm): %v", err)
	}
	if _, err := os.Stat(record.BinaryPath); err != nil {
		t.Fatalf("launcher missing at %s: %v", record.BinaryPath, err)
	}
	payloadPath := filepath.Join(dest, "node_modules", "@linxiraos", "zeta", "dist", "cli.js")
	if data, err := os.ReadFile(payloadPath); err != nil || string(data) != "payload-1.5.44" {
		t.Fatalf("npm payload tree missing after install: %q %v", data, err)
	}

	// A failed re-fetch keeps both launcher and payload tree.
	_, err = FetchTool(context.Background(), ToolFetchOptions{
		Tool:    tool,
		Version: "1.5.44",
		Source:  ToolSourceNPM,
		DestDir: dest,
		Verify:  verify,
		RunNpm: func(ctx context.Context, staging, spec string, registry string) error {
			return context.Canceled
		},
	})
	if err == nil {
		t.Fatal("expected failed re-fetch")
	}
	if data, err := os.ReadFile(payloadPath); err != nil || string(data) != "payload-1.5.44" {
		t.Fatalf("failed re-fetch removed previous payload: %q %v", data, err)
	}
	if _, err := os.Stat(record.BinaryPath); err != nil {
		t.Fatalf("failed re-fetch removed previous launcher: %v", err)
	}
	if matches, _ := filepath.Glob(filepath.Join(filepath.Dir(dest), ".*backup-*")); len(matches) != 0 {
		t.Fatalf("backup leaked after failure: %v", matches)
	}

	// A successful re-fetch swaps the tree atomically with no backup left.
	if _, err := FetchTool(context.Background(), ToolFetchOptions{
		Tool:    tool,
		Version: "1.5.44",
		Source:  ToolSourceNPM,
		DestDir: dest,
		Verify:  verify,
		RunNpm:  runNpm("1.5.44"),
	}); err != nil {
		t.Fatalf("re-fetch: %v", err)
	}
	if matches, _ := filepath.Glob(filepath.Join(filepath.Dir(dest), ".*backup-*")); len(matches) != 0 {
		t.Fatalf("backup leaked after re-fetch: %v", matches)
	}
	if matches, _ := filepath.Glob(filepath.Join(filepath.Dir(dest), ".zetacode-staging-*")); len(matches) != 0 {
		t.Fatalf("staging leaked after re-fetch: %v", matches)
	}
}

func TestLoadAgentCatalogReportsManagedInstalledState(t *testing.T) {
	configDir := t.TempDir()
	oldConfig := wavebase.ConfigHome_VarCache
	wavebase.ConfigHome_VarCache = configDir
	t.Cleanup(func() { wavebase.ConfigHome_VarCache = oldConfig })

	if err := os.MkdirAll(ManagedAgentDir("codex"), 0o755); err != nil {
		t.Fatal(err)
	}
	catalog, err := LoadAgentCatalog(filepath.Join(t.TempDir(), "missing-agents.json"))
	if err != nil {
		t.Fatalf("LoadAgentCatalog: %v", err)
	}
	codex, _ := FindAgentCatalogEntry(catalog, "codex")
	if !codex.Installed {
		t.Fatal("installed codex managed component was not reported")
	}
	claude, _ := FindAgentCatalogEntry(catalog, "claude")
	if claude.Installed {
		t.Fatal("claude should not be reported installed")
	}
	zetacode, _ := FindAgentCatalogEntry(catalog, "zetacode")
	if zetacode.Installed {
		t.Fatal("bundled zetcode has no managed npm component")
	}
}

func writeFakeRuntime(t *testing.T, dir, name string) string {
	t.Helper()
	var path string
	if runtime.GOOS == "windows" {
		path = filepath.Join(dir, name+".cmd")
		if err := os.WriteFile(path, []byte("@echo off\r\n"), 0o755); err != nil {
			t.Fatal(err)
		}
	} else {
		path = filepath.Join(dir, name)
		if err := os.WriteFile(path, []byte("#!/bin/sh\n"), 0o755); err != nil {
			t.Fatal(err)
		}
	}
	return path
}

func TestResolveManagedZetcodeNpmTreeLauncherAndTraversalGuard(t *testing.T) {
	configDir := t.TempDir()
	oldConfig := wavebase.ConfigHome_VarCache
	oldResources := wavebase.AppResourcesPath_VarCache
	wavebase.ConfigHome_VarCache = configDir
	wavebase.AppResourcesPath_VarCache = ""
	t.Cleanup(func() {
		wavebase.ConfigHome_VarCache = oldConfig
		wavebase.AppResourcesPath_VarCache = oldResources
	})
	t.Setenv("ZETACODE_PATH", "")

	root := ManagedToolsRoot()
	versionDir := filepath.Join(root, ToolZetcode, "1.5.44")
	// A realistic npm layout: .bin shim + @linxiraos/zeta payload.
	payload := filepath.Join(versionDir, "node_modules", "@linxiraos", "zeta", "dist", "cli.js")
	if err := os.MkdirAll(filepath.Dir(payload), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(payload, []byte("// cli\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	shimName := "zetacode"
	shimText := "#!/bin/sh\nexec bun \"$(dirname \"$0\")/../@linxiraos/zeta/dist/cli.js\" \"$@\"\n"
	if runtime.GOOS == "windows" {
		shimName = "zetacode.cmd"
		shimText = "@ECHO off\r\n\"%_prog%\"  \"%dp0%\\..\\@linxiraos\\zeta\\dist\\cli.js\" %*\r\n"
	}
	shimRel := filepath.ToSlash(filepath.Join("node_modules", ".bin", shimName))
	shimPath := filepath.Join(versionDir, filepath.FromSlash(shimRel))
	if err := os.MkdirAll(filepath.Dir(shimPath), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(shimPath, []byte(shimText), 0o755); err != nil {
		t.Fatal(err)
	}
	marker := activeToolMarker{Tool: ToolZetcode, Version: "1.5.44", Binary: shimRel}
	if err := writeJSONAtomic(filepath.Join(root, ToolZetcode, activeToolMarkerName), marker); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(versionDir, managedInstallRecordName), []byte(`{"tool":"zetacode","version":"1.5.44","source":"npm","binary":"`+shimRel+`"}`), 0o644); err != nil {
		t.Fatal(err)
	}

	runtimes := t.TempDir()
	fakeBun := writeFakeRuntime(t, runtimes, "bun")
	oldPath := os.Getenv("PATH")
	t.Setenv("PATH", runtimes+string(os.PathListSeparator)+oldPath)

	command, args, err := ResolveAgentACPCommand(AgentCatalogEntry{
		ID: "zetacode", Name: "Zeta Code", ACPCommand: []string{"zetacode", "acp"},
	}, ManagedAgentsRoot())
	if err != nil {
		t.Fatalf("ResolveAgentACPCommand(npm tree): %v", err)
	}
	if command != fakeBun && !strings.EqualFold(filepath.Base(command), filepath.Base(fakeBun)) && filepath.Base(command) != "node" && filepath.Base(command) != "node.exe" {
		t.Fatalf("unexpected launcher runtime %q (fake bun %q)", command, fakeBun)
	}
	if len(args) != 2 || args[0] != payload || args[1] != "acp" {
		t.Fatalf("managed npm tree args = %v, want [%s acp]", args, payload)
	}

	// A marker with a path traversal is ignored so bundled/PATH fallback applies.
	badMarker := activeToolMarker{Tool: ToolZetcode, Version: "1.5.44", Binary: "../../escape"}
	if err := writeJSONAtomic(filepath.Join(root, ToolZetcode, activeToolMarkerName), badMarker); err != nil {
		t.Fatal(err)
	}
	if _, ok := ActiveManagedToolBinary(ToolZetcode); ok {
		// The fallback binary scan still finds the real shim inside the version dir,
		// but it must never resolve to a path outside it.
		binary, _ := ActiveManagedToolBinary(ToolZetcode)
		if strings.Contains(filepath.ToSlash(binary), "escape") {
			t.Fatalf("traversal marker resolved outside version dir: %q", binary)
		}
		if err := ensureWithinDir(versionDir, binary); err != nil {
			t.Fatalf("active binary escaped version dir: %q", binary)
		}
	}
}
