// Copyright 2026, Linxira OS
// SPDX-License-Identifier: Apache-2.0

package agentservice

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
)

func TestManagedAgentComponentInstallRollbackAndUninstall(t *testing.T) {
	t.Setenv("ZETACODE_AGENTS_JSON", filepath.Join(t.TempDir(), "missing-agents.json"))
	root := t.TempDir()
	previous := runAgentNpm
	t.Cleanup(func() { runAgentNpm = previous })

	binaryName := "codex-acp"
	if runtime.GOOS == "windows" {
		binaryName += ".exe"
	}
	runAgentNpm = func(ctx context.Context, args ...string) ([]byte, error) {
		for i, arg := range args {
			if arg == "--prefix" && i+1 < len(args) {
				staging := args[i+1]
				if err := os.WriteFile(filepath.Join(staging, binaryName), []byte("stub"), 0o755); err != nil {
					return nil, err
				}
				return nil, nil
			}
		}
		return nil, os.ErrInvalid
	}
	ctx := context.Background()
	if _, err := installAgentComponentAt(ctx, "codex", false, root); err == nil {
		t.Fatal("install without confirmation must fail")
	}
	installed, err := installAgentComponentAt(ctx, "codex", true, root)
	if err != nil {
		t.Fatalf("installAgentComponentAt: %v", err)
	}
	if _, err := os.Stat(installed.BinaryPath); err != nil {
		t.Fatalf("installed binary missing: %v", err)
	}
	// A failed re-install must keep the previous working binary and leave no staging dir.
	runAgentNpm = func(ctx context.Context, args ...string) ([]byte, error) {
		return []byte("simulated failure"), context.Canceled
	}
	if _, err := installAgentComponentAt(ctx, "codex", true, root); err == nil {
		t.Fatal("expected failed install")
	}
	if _, err := os.Stat(installed.BinaryPath); err != nil {
		t.Fatalf("failed install removed previous binary: %v", err)
	}
	if matches, _ := filepath.Glob(filepath.Join(root, "codex.staging-*")); len(matches) != 0 {
		t.Fatalf("staging leaked: %v", matches)
	}
	if err := uninstallAgentComponentAt(ctx, "codex", false, root); err == nil {
		t.Fatal("uninstall without confirmation must fail")
	}
	if err := uninstallAgentComponentAt(ctx, "codex", true, root); err != nil {
		t.Fatalf("uninstallAgentComponentAt: %v", err)
	}
	if _, err := os.Stat(filepath.Join(root, "codex")); !os.IsNotExist(err) {
		t.Fatalf("managed directory still exists after uninstall: %v", err)
	}
}

func TestManagedAgentScriptInstallAndNpmFallback(t *testing.T) {
	t.Setenv("ZETACODE_AGENTS_JSON", filepath.Join(t.TempDir(), "missing-agents.json"))
	root := t.TempDir()
	previousScript := runAgentScript
	previousNpm := runAgentNpm
	t.Cleanup(func() {
		runAgentScript = previousScript
		runAgentNpm = previousNpm
	})
	exe := ""
	if runtime.GOOS == "windows" {
		exe = ".exe"
	}
	var scriptURLs []string
	runAgentScript = func(ctx context.Context, scriptURL, target, platform string) ([]byte, error) {
		scriptURLs = append(scriptURLs, scriptURL)
		binDir := filepath.Join(target, "home", ".local", "bin")
		if err := os.MkdirAll(binDir, 0o755); err != nil {
			return nil, err
		}
		return nil, os.WriteFile(filepath.Join(binDir, "agy"+exe), []byte("stub"), 0o755)
	}
	ctx := context.Background()
	installed, err := installAgentComponentAt(ctx, "antigravity", true, root)
	if err != nil {
		t.Fatalf("antigravity script install: %v", err)
	}
	if installed.Source != "script-managed" {
		t.Fatalf("antigravity source = %q, want script-managed", installed.Source)
	}
	if len(scriptURLs) != 1 || !strings.Contains(scriptURLs[0], "antigravity.google/cli/install") {
		t.Fatalf("antigravity installer URLs = %v", scriptURLs)
	}
	if _, err := os.Stat(installed.BinaryPath); err != nil {
		t.Fatalf("script-installed binary missing: %v", err)
	}
	if err := uninstallAgentComponentAt(ctx, "antigravity", true, root); err != nil {
		t.Fatalf("uninstall script component: %v", err)
	}

	// MiniMax prefers the official installer, then falls back to npm with the
	// catalog's script flags and registry override.
	runAgentScript = func(ctx context.Context, scriptURL, target, platform string) ([]byte, error) {
		return []byte("official installer failed"), errors.New("boom")
	}
	var npmArgs []string
	runAgentNpm = func(ctx context.Context, args ...string) ([]byte, error) {
		npmArgs = append([]string(nil), args...)
		for i, arg := range args {
			if arg == "--prefix" && i+1 < len(args) {
				staging := args[i+1]
				return nil, os.WriteFile(filepath.Join(staging, "mcode"+exe), []byte("stub"), 0o755)
			}
		}
		return nil, os.ErrInvalid
	}
	installed, err = installAgentComponentAt(ctx, "minimax-code", true, root)
	if err != nil {
		t.Fatalf("minimax fallback install: %v", err)
	}
	if installed.Source != "npm-managed" {
		t.Fatalf("minimax source = %q, want npm-managed", installed.Source)
	}
	joined := strings.Join(npmArgs, "\n")
	for _, want := range []string{
		"--allow-scripts=@minimax-ai/code,better-sqlite3",
		"--registry=https://registry.npmjs.org/",
		"@minimax-ai/code@latest",
	} {
		if !strings.Contains(joined, want) {
			t.Fatalf("minimax npm args missing %q: %v", want, npmArgs)
		}
	}
	if _, err := os.Stat(installed.BinaryPath); err != nil {
		t.Fatalf("fallback-installed binary missing: %v", err)
	}
}
