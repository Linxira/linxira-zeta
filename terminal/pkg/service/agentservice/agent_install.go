// Copyright 2026, Linxira OS
// SPDX-License-Identifier: Apache-2.0

package agentservice

import (
	"context"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"time"

	"github.com/wavetermdev/waveterm/pkg/acp"
	"github.com/wavetermdev/waveterm/pkg/tsgen/tsgenmeta"
)

// AgentComponentInstallResult describes one explicitly installed ACP npm component.
type AgentComponentInstallResult struct {
	AgentID     string `json:"agentid"`
	Package     string `json:"package"`
	Version     string `json:"version"`
	BinaryPath  string `json:"binarypath"`
	InstalledAt string `json:"installedat"`
	Source      string `json:"source"`
}

// runAgentNpm is a test seam; production invokes npm directly (never npx and
// never through a shell on POSIX).
var runAgentNpm = func(ctx context.Context, args ...string) ([]byte, error) {
	npmName := "npm"
	if runtime.GOOS == "windows" {
		npmName = "npm.cmd"
	}
	path, err := exec.LookPath(npmName)
	if err != nil {
		return nil, fmt.Errorf("npm is required to install ACP components explicitly: %w", err)
	}
	cmd := exec.CommandContext(ctx, path, args...)
	return cmd.CombinedOutput()
}

func agentPlatformSupported(entry acp.AgentCatalogEntry) bool {
	if len(entry.Platforms) == 0 {
		return true
	}
	platform := runtime.GOOS
	if runtime.GOOS == "windows" {
		platform = "win32"
	}
	for _, candidate := range entry.Platforms {
		if strings.EqualFold(candidate, platform) || strings.EqualFold(candidate, runtime.GOOS) {
			return true
		}
	}
	return false
}

func findManagedAgentBinary(dir string, entry acp.AgentCatalogEntry) string {
	binary := entry.Binary
	if binary == "" && len(entry.ACPCommand) > 0 {
		binary = entry.ACPCommand[0]
	}
	if binary == "" {
		return ""
	}
	candidates := []string{
		filepath.Join(dir, binary),
		filepath.Join(dir, "bin", binary),
		filepath.Join(dir, "node_modules", ".bin", binary),
	}
	if runtime.GOOS == "windows" {
		for _, base := range append([]string(nil), candidates...) {
			candidates = append(candidates, base+".cmd", base+".exe")
		}
	}
	for _, candidate := range candidates {
		if info, err := os.Stat(candidate); err == nil && !info.IsDir() {
			return candidate
		}
	}
	return ""
}

func (*AgentService) PanelInstallAgentComponent_Meta() tsgenmeta.MethodMeta {
	return tsgenmeta.MethodMeta{
		Desc:     "explicitly install one agent's ACP npm component into Terminal's managed directory",
		ArgNames: []string{"ctx", "agentId", "confirm"},
	}
}

func (*AgentService) PanelUninstallAgentComponent_Meta() tsgenmeta.MethodMeta {
	return tsgenmeta.MethodMeta{
		Desc:     "explicitly uninstall one agent's managed ACP npm component (rollback-safe)",
		ArgNames: []string{"ctx", "agentId", "confirm"},
	}
}

// PanelInstallAgentComponent installs an ACP npm component into the managed
// per-user directory after explicit confirmation, version/platform checks, and
// binary verification. Any failure removes the staging tree and restores the
// previous install — there is no half-installed state.
func (*AgentService) PanelInstallAgentComponent(ctx context.Context, agentID string, confirm bool) (*AgentComponentInstallResult, error) {
	return installAgentComponentAt(ctx, agentID, confirm, acp.ManagedAgentsRoot())
}

func installAgentComponentAt(ctx context.Context, agentID string, confirm bool, managedRoot string) (*AgentComponentInstallResult, error) {
	if !confirm {
		return nil, fmt.Errorf("installing ACP component %q requires explicit confirmation", agentID)
	}
	catalog, err := acp.LoadAgentCatalog()
	if err != nil {
		return nil, err
	}
	entry, ok := acp.FindAgentCatalogEntry(catalog, agentID)
	if !ok {
		return nil, fmt.Errorf("unknown ACP agent %q", agentID)
	}
	if entry.InstallPackage == "" {
		return nil, fmt.Errorf("agent %q has no managed npm component; install its CLI explicitly", entry.ID)
	}
	if !agentPlatformSupported(entry) {
		return nil, fmt.Errorf("agent %q component %s is not supported on %s", entry.ID, entry.InstallPackage, runtime.GOOS)
	}
	version := entry.InstallVersion
	if strings.TrimSpace(version) == "" {
		return nil, fmt.Errorf("agent %q has no pinned component version", entry.ID)
	}
	target := filepath.Join(managedRoot, entry.ID)
	if managedRoot == "" {
		return nil, fmt.Errorf("managed agents directory is unavailable")
	}
	if err := os.MkdirAll(filepath.Dir(target), 0o755); err != nil {
		return nil, fmt.Errorf("creating managed agents directory: %w", err)
	}
	nonce := fmt.Sprintf("%d", time.Now().UnixNano())
	staging := fmt.Sprintf("%s.staging-%s", target, nonce)
	backup := fmt.Sprintf("%s.backup-%s", target, nonce)
	cleanupStaging := func() {
		_ = os.RemoveAll(staging)
	}
	if err := os.MkdirAll(staging, 0o755); err != nil {
		return nil, fmt.Errorf("creating install staging directory: %w", err)
	}
	spec := entry.InstallPackage + "@" + version
	output, err := runAgentNpm(ctx, "install", "--prefix", staging, "--no-save", "--no-audit", "--no-fund", spec)
	if err != nil {
		cleanupStaging()
		detail := strings.TrimSpace(string(output))
		if detail != "" {
			return nil, fmt.Errorf("installing %s failed: %w: %s", spec, err, detail)
		}
		return nil, fmt.Errorf("installing %s failed: %w", spec, err)
	}
	binary := findManagedAgentBinary(staging, entry)
	if binary == "" {
		cleanupStaging()
		return nil, fmt.Errorf("installing %s did not produce the expected %q binary; rolled back", spec, entry.Binary)
	}
	hadTarget := false
	if _, err := os.Stat(target); err == nil {
		hadTarget = true
		if err := os.Rename(target, backup); err != nil {
			cleanupStaging()
			return nil, fmt.Errorf("backing up previous %s installation: %w", entry.ID, err)
		}
	}
	if err := os.Rename(staging, target); err != nil {
		cleanupStaging()
		if hadTarget {
			_ = os.Rename(backup, target)
		}
		return nil, fmt.Errorf("activating %s installation: %w; previous state restored", entry.ID, err)
	}
	if hadTarget {
		_ = os.RemoveAll(backup)
	}
	rel, err := filepath.Rel(staging, binary)
	if err == nil {
		binary = filepath.Join(target, rel)
	} else {
		binary = findManagedAgentBinary(target, entry)
	}
	return &AgentComponentInstallResult{
		AgentID:     entry.ID,
		Package:     entry.InstallPackage,
		Version:     version,
		BinaryPath:  binary,
		InstalledAt: time.Now().UTC().Format(time.RFC3339),
		Source:      "npm-managed",
	}, nil
}

// PanelUninstallAgentComponent removes only the managed per-agent directory.
// It requires explicit confirmation and restores the directory on failure.
func (*AgentService) PanelUninstallAgentComponent(ctx context.Context, agentID string, confirm bool) error {
	return uninstallAgentComponentAt(ctx, agentID, confirm, acp.ManagedAgentsRoot())
}

func uninstallAgentComponentAt(ctx context.Context, agentID string, confirm bool, managedRoot string) error {
	if !confirm {
		return fmt.Errorf("uninstalling ACP component %q requires explicit confirmation", agentID)
	}
	catalog, err := acp.LoadAgentCatalog()
	if err != nil {
		return err
	}
	entry, ok := acp.FindAgentCatalogEntry(catalog, agentID)
	if !ok {
		return fmt.Errorf("unknown ACP agent %q", agentID)
	}
	target := filepath.Join(managedRoot, entry.ID)
	if managedRoot == "" {
		return fmt.Errorf("managed agents directory is unavailable")
	}
	if _, err := os.Stat(target); err != nil {
		if os.IsNotExist(err) {
			return nil
		}
		return fmt.Errorf("checking %s installation: %w", entry.ID, err)
	}
	trash := fmt.Sprintf("%s.uninstall-%d", target, time.Now().UnixNano())
	if err := os.Rename(target, trash); err != nil {
		return fmt.Errorf("staging %s uninstall: %w", entry.ID, err)
	}
	if err := os.RemoveAll(trash); err != nil {
		_ = os.Rename(trash, target)
		return fmt.Errorf("removing %s installation: %w; previous state restored", entry.ID, err)
	}
	return nil
}
