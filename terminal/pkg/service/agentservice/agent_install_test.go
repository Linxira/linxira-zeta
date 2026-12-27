// Copyright 2026, Linxira OS
// SPDX-License-Identifier: Apache-2.0

package agentservice

import (
	"context"
	"os"
	"path/filepath"
	"runtime"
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
