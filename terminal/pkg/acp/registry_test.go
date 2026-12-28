// Copyright 2026, Linxira OS
// SPDX-License-Identifier: Apache-2.0

package acp

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestNormalizeNPMRegistryURL(t *testing.T) {
	valid := map[string]string{
		"https://registry.npmjs.org/":        "https://registry.npmjs.org",
		" https://registry.npmjs.org/ ":      "https://registry.npmjs.org",
		"http://127.0.0.1:4873/npm/":         "http://127.0.0.1:4873/npm",
		`"https://mirrors.example.com/npm/"`: "https://mirrors.example.com/npm",
	}
	for raw, want := range valid {
		if got := normalizeNPMRegistryURL(raw); got != want {
			t.Errorf("normalizeNPMRegistryURL(%q) = %q, want %q", raw, got, want)
		}
	}
	invalid := []string{"", "undefined", "null", "registry.npmjs.org", "ftp://registry.example", "https://registry.example/npm?x=1", "https://registry.example/npm#frag", "https://"}
	for _, raw := range invalid {
		if got := normalizeNPMRegistryURL(raw); got != "" {
			t.Errorf("normalizeNPMRegistryURL(%q) = %q, want empty", raw, got)
		}
	}
}

func TestResolveNPMRegistryPrecedence(t *testing.T) {
	ctx := context.Background()
	constant := func(value string) func(context.Context) (string, error) {
		return func(context.Context) (string, error) { return value, nil }
	}
	env := func(values map[string]string) func(string) string {
		return func(key string) string { return values[key] }
	}

	if got := ResolveNPMRegistry(ctx, NPMRegistryOptions{
		Explicit:          "https://explicit.example/registry/",
		Getenv:            env(map[string]string{NPMRegistryEnvVar: "https://env.example"}),
		DistroRegistry:    constant("https://distro.example"),
		NPMConfigRegistry: constant("https://npmconfig.example"),
	}); got != "https://explicit.example/registry" {
		t.Fatalf("explicit registry = %q", got)
	}

	if got := ResolveNPMRegistry(ctx, NPMRegistryOptions{
		Getenv:            env(map[string]string{NPMRegistryEnvVar: "https://env.example/"}),
		DistroRegistry:    constant("https://distro.example"),
		NPMConfigRegistry: constant("https://npmconfig.example"),
	}); got != "https://env.example" {
		t.Fatalf("env registry = %q", got)
	}

	if got := ResolveNPMRegistry(ctx, NPMRegistryOptions{
		Getenv:            env(map[string]string{LinxiraNPMRegistryEnvVar: "https://linxira-env.example/"}),
		DistroRegistry:    constant("https://distro.example"),
		NPMConfigRegistry: constant("https://npmconfig.example"),
	}); got != "https://linxira-env.example" {
		t.Fatalf("Linxira env registry = %q", got)
	}

	if got := ResolveNPMRegistry(ctx, NPMRegistryOptions{
		Getenv:            env(nil),
		DistroRegistry:    constant("https://distro.example/"),
		NPMConfigRegistry: constant("https://npmconfig.example"),
	}); got != "https://distro.example" {
		t.Fatalf("distro registry = %q", got)
	}

	if got := ResolveNPMRegistry(ctx, NPMRegistryOptions{
		Getenv:            env(nil),
		DistroRegistry:    constant("not a url"),
		NPMConfigRegistry: constant("https://npmconfig.example/"),
	}); got != "https://npmconfig.example" {
		t.Fatalf("npm config registry = %q", got)
	}

	if got := ResolveNPMRegistry(ctx, NPMRegistryOptions{
		Getenv:            env(nil),
		DistroRegistry:    constant(""),
		NPMConfigRegistry: constant("undefined"),
	}); got != DefaultNPMRegistryURL {
		t.Fatalf("default registry = %q", got)
	}

	if got := ResolveNPMRegistry(ctx, NPMRegistryOptions{
		Getenv:  env(nil),
		Default: "https://custom-default.example/",
	}); got != "https://custom-default.example" {
		t.Fatalf("custom default registry = %q", got)
	}
}

func TestProbeLinxiraNPMRegistryOnlyUsesReadOnlyQueries(t *testing.T) {
	assertReadOnly := func(calls [][]string) {
		t.Helper()
		for _, call := range calls {
			joined := " " + strings.Join(call, " ") + " "
			for _, forbidden := range []string{" set ", " reset ", " unset ", "install ", "remove "} {
				if strings.Contains(joined, forbidden) {
					t.Fatalf("linxira-config received a mutating command: %q", strings.Join(call, " "))
				}
			}
		}
	}

	var calls [][]string
	run := func(_ context.Context, args ...string) ([]byte, error) {
		calls = append(calls, append([]string(nil), args...))
		switch strings.Join(args, " ") {
		case "env get LINXIRA_NPM_REGISTRY --json":
			return []byte(`{"key":"LINXIRA_NPM_REGISTRY","value":"https://mirrors.cloud.tencent.com/npm/"}`), nil
		default:
			return nil, errors.New("unexpected query")
		}
	}
	got, err := ProbeLinxiraNPMRegistry(context.Background(), run)
	if err != nil || got != "https://mirrors.cloud.tencent.com/npm" {
		t.Fatalf("ProbeLinxiraNPMRegistry = %q, %v", got, err)
	}
	if len(calls) == 0 || strings.Join(calls[0], " ") != "env get LINXIRA_NPM_REGISTRY --json" {
		t.Fatalf("first query = %v", calls)
	}
	assertReadOnly(calls)

	// Unset system preference falls back to mirror npm list's current value.
	calls = nil
	run = func(_ context.Context, args ...string) ([]byte, error) {
		calls = append(calls, append([]string(nil), args...))
		switch strings.Join(args, " ") {
		case "env get LINXIRA_NPM_REGISTRY --json":
			return []byte(`{"key":"LINXIRA_NPM_REGISTRY","value":""}`), nil
		case "mirror npm list --json":
			return []byte(`{"type":"npm","current":"https://registry.npmmirror.com/","sources":[{"id":"official","url":"https://registry.npmjs.org/"},{"id":"npmmirror","url":"https://registry.npmmirror.com/"}]}`), nil
		default:
			return nil, errors.New("unexpected query")
		}
	}
	got, err = ProbeLinxiraNPMRegistry(context.Background(), run)
	if err != nil || got != "https://registry.npmmirror.com" {
		t.Fatalf("mirror list probe = %q, %v", got, err)
	}
	if len(calls) != 2 || strings.Join(calls[1], " ") != "mirror npm list --json" {
		t.Fatalf("mirror list queries = %v", calls)
	}
	assertReadOnly(calls)

	// A source id in current resolves through the read-only sources table.
	run = func(_ context.Context, args ...string) ([]byte, error) {
		switch strings.Join(args, " ") {
		case "env get LINXIRA_NPM_REGISTRY --json":
			return []byte(`{"key":"LINXIRA_NPM_REGISTRY","value":""}`), nil
		case "mirror npm list --json":
			return []byte(`{"type":"npm","current":"sjtu","sources":[{"id":"sjtu","url":"https://mirror.sjtu.edu.cn/npm-registry/"}]}`), nil
		default:
			return nil, errors.New("unexpected query")
		}
	}
	got, err = ProbeLinxiraNPMRegistry(context.Background(), run)
	if err != nil || got != "https://mirror.sjtu.edu.cn/npm-registry" {
		t.Fatalf("source id probe = %q, %v", got, err)
	}

	// Failures and unconfigured output report no selection.
	run = func(_ context.Context, args ...string) ([]byte, error) {
		return nil, errors.New("linxira-config unavailable")
	}
	if got, err := ProbeLinxiraNPMRegistry(context.Background(), run); err == nil || got != "" {
		t.Fatalf("unavailable probe = %q, %v", got, err)
	}
}

func TestResolveNPMRegistryBoundsNPMConfigProbe(t *testing.T) {
	start := time.Now()
	got := ResolveNPMRegistry(context.Background(), NPMRegistryOptions{
		Getenv: func(string) string { return "" },
		NPMConfigRegistry: func(ctx context.Context) (string, error) {
			<-ctx.Done()
			return "", ctx.Err()
		},
		Timeout: 60 * time.Millisecond,
	})
	if got != DefaultNPMRegistryURL {
		t.Fatalf("timed-out registry = %q", got)
	}
	if elapsed := time.Since(start); elapsed > 2*time.Second {
		t.Fatalf("npm config probe ignored the timeout (%s)", elapsed)
	}
}

func TestVersionManagerUsesResolvedRegistryForChecksAndInstall(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.EscapedPath() {
		case "/env/@linxiraos%2Fzeta":
			fmt.Fprint(w, `{"dist-tags":{"latest":"1.5.50"},"versions":{"1.5.50":{}}}`)
		case "/env/@linxiraos%2Fide":
			fmt.Fprint(w, `{"dist-tags":{"latest":"1.5.20"},"versions":{"1.5.20":{}}}`)
		default:
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()

	opts := testVersionManagerOptions(t, t.TempDir())
	opts.NPMRegistryURL = ""
	opts.Getenv = func(key string) string {
		if key == NPMRegistryEnvVar {
			return srv.URL + "/env/"
		}
		return ""
	}
	opts.Client = srv.Client()
	var registries []string
	opts.RunNpm = func(ctx context.Context, staging, spec, registry string) error {
		registries = append(registries, registry)
		tool := ToolZetcode
		if strings.HasPrefix(spec, "@linxiraos/ide@") {
			tool = ToolZetaide
		}
		bin := writeFakeToolBinary(t, filepath.Join(staging, "bin"), tool)
		return os.WriteFile(bin, []byte("fake:"+spec), 0o755)
	}
	vm := NewVersionManager(opts)
	ctx := context.Background()

	if got := vm.ResolveNPMRegistry(ctx); got != srv.URL+"/env" {
		t.Fatalf("ResolveNPMRegistry = %q, want %q", got, srv.URL+"/env")
	}
	check, err := vm.Check(ctx, ToolZetcode)
	if err != nil || check.LatestVersion != "1.5.50" {
		t.Fatalf("Check = %+v, %v", check, err)
	}
	installed, err := vm.Install(ctx, ToolZetaide, "latest", true)
	if err != nil || installed.Version != "1.5.20" || !installed.Active {
		t.Fatalf("Install = %+v, %v", installed, err)
	}
	if len(registries) != 1 || registries[0] != srv.URL+"/env" {
		t.Fatalf("npm registries = %v, want [%s]", registries, srv.URL+"/env")
	}
}

func TestNPMInstallArgsIncludeResolvedRegistry(t *testing.T) {
	args := npmInstallArgs("/tmp/staging", "@linxiraos/zeta@1.5.50", "https://mirror.example/npm/")
	foundRegistry := false
	foundSpec := false
	for _, arg := range args {
		if arg == "--registry=https://mirror.example/npm" {
			foundRegistry = true
		}
		if arg == "@linxiraos/zeta@1.5.50" {
			foundSpec = true
		}
	}
	if !foundRegistry || !foundSpec {
		t.Fatalf("npm install args = %v", args)
	}
	defaultArgs := npmInstallArgs("/tmp/staging", "@linxiraos/ide@1.5.20", "")
	if !strings.Contains(strings.Join(defaultArgs, " "), "--registry="+DefaultNPMRegistryURL) {
		t.Fatalf("npm install args missing default registry: %v", defaultArgs)
	}
}

func TestVersionManagerResolvesRegistryWithTimeout(t *testing.T) {
	opts := testVersionManagerOptions(t, t.TempDir())
	opts.NPMRegistryURL = ""
	opts.Getenv = func(string) string { return "" }
	opts.NPMConfigRegistry = func(ctx context.Context) (string, error) {
		<-ctx.Done()
		return "", ctx.Err()
	}
	opts.NPMRegistryTimeout = 50 * time.Millisecond
	vm := NewVersionManager(opts)
	start := time.Now()
	if got := vm.ResolveNPMRegistry(context.Background()); got != DefaultNPMRegistryURL {
		t.Fatalf("timed-out VersionManager registry = %q", got)
	}
	if elapsed := time.Since(start); elapsed > 2*time.Second {
		t.Fatalf("VersionManager ignored the registry timeout (%s)", elapsed)
	}
}

func TestFetchToolPassesNormalizedRegistry(t *testing.T) {
	dest := filepath.Join(t.TempDir(), "tools", ToolZetcode, "1.5.44")
	var gotRegistry string
	_, err := FetchTool(context.Background(), ToolFetchOptions{
		Tool:        ToolZetcode,
		Version:     "1.5.44",
		Source:      ToolSourceNPM,
		DestDir:     dest,
		NPMRegistry: "https://mirror.example/npm/",
		Verify:      func(context.Context, string, string) error { return nil },
		RunNpm: func(ctx context.Context, staging, spec, registry string) error {
			gotRegistry = registry
			bin := writeFakeToolBinary(t, filepath.Join(staging, "bin"), ToolZetcode)
			return os.WriteFile(bin, []byte("fake:"+spec), 0o755)
		},
	})
	if err != nil {
		t.Fatalf("FetchTool: %v", err)
	}
	if gotRegistry != "https://mirror.example/npm" {
		t.Fatalf("npm registry = %q", gotRegistry)
	}

	called := false
	_, err = FetchTool(context.Background(), ToolFetchOptions{
		Tool:        ToolZetcode,
		Version:     "1.5.44",
		Source:      ToolSourceNPM,
		DestDir:     filepath.Join(t.TempDir(), "bad"),
		NPMRegistry: "ftp://mirror.example",
		Verify:      func(context.Context, string, string) error { return nil },
		RunNpm: func(ctx context.Context, staging, spec, registry string) error {
			called = true
			return nil
		},
	})
	if err == nil || called {
		t.Fatalf("invalid registry error = %v, npm called = %v", err, called)
	}
}
