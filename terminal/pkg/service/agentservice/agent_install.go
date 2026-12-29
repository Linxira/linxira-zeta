// Copyright 2026, Linxira OS
// SPDX-License-Identifier: Apache-2.0

package agentservice

import (
	"context"
	"fmt"
	"io"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"time"

	"github.com/wavetermdev/waveterm/pkg/acp"
	"github.com/wavetermdev/waveterm/pkg/tsgen/tsgenmeta"
)

// AgentComponentInstallResult describes one explicitly installed agent component.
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
		return nil, fmt.Errorf("npm is required to install agent components explicitly: %w", err)
	}
	cmd := exec.CommandContext(ctx, path, args...)
	return cmd.CombinedOutput()
}

// runAgentScript is a test seam for official installers. Production downloads
// the catalog's HTTPS URL into a temporary file and executes it with the
// managed component directory as HOME/USERPROFILE/XDG roots.
var runAgentScript = runAgentScriptCommand

type agentInstallPlan struct {
	source      string
	packageSpec string
	npmArgs     []string
	registry    string
	scriptURL   string
	fallbackNPM bool
}

func agentPlatform() string {
	if runtime.GOOS == "windows" {
		return "win32"
	}
	if runtime.GOOS == "darwin" {
		return "darwin"
	}
	return "linux"
}

func agentPlatformSupported(entry acp.AgentCatalogEntry) bool {
	if len(entry.Platforms) == 0 {
		return true
	}
	platform := agentPlatform()
	for _, candidate := range entry.Platforms {
		if strings.EqualFold(candidate, platform) || strings.EqualFold(candidate, runtime.GOOS) {
			return true
		}
	}
	return false
}

func resolveAgentInstallPlan(entry acp.AgentCatalogEntry) (agentInstallPlan, error) {
	source := entry.EffectiveInstallSource()
	switch source {
	case acp.AgentInstallSourceNPM:
		if strings.TrimSpace(entry.InstallPackage) == "" {
			return agentInstallPlan{}, fmt.Errorf("agent %q has no npm package configured", entry.ID)
		}
		spec := strings.TrimSpace(entry.InstallPackage)
		if version := strings.TrimSpace(entry.InstallVersion); version != "" {
			spec += "@" + version
		} else {
			spec += "@latest"
		}
		return agentInstallPlan{
			source:      source,
			packageSpec: spec,
			npmArgs:     append([]string(nil), entry.InstallNpmArgs...),
			registry:    strings.TrimSpace(entry.InstallRegistry),
		}, nil
	case acp.AgentInstallSourceScript:
		scriptURL := entry.InstallScriptForPlatform(agentPlatform())
		if scriptURL == "" {
			return agentInstallPlan{}, fmt.Errorf("agent %q has no installer for %s%s", entry.ID, agentPlatform(), manualInstallHint(entry))
		}
		plan := agentInstallPlan{
			source:      source,
			scriptURL:   scriptURL,
			fallbackNPM: entry.InstallFallbackNPM,
		}
		if entry.InstallFallbackNPM && strings.TrimSpace(entry.InstallPackage) != "" {
			spec := strings.TrimSpace(entry.InstallPackage)
			if version := strings.TrimSpace(entry.InstallVersion); version != "" {
				spec += "@" + version
			} else {
				spec += "@latest"
			}
			plan.packageSpec = spec
			plan.npmArgs = append([]string(nil), entry.InstallNpmArgs...)
			plan.registry = strings.TrimSpace(entry.InstallRegistry)
		}
		return plan, nil
	case acp.AgentInstallSourceManual, acp.AgentInstallSourceDesktop:
		return agentInstallPlan{}, fmt.Errorf("agent %q requires manual installation%s", entry.ID, manualInstallHint(entry))
	default:
		return agentInstallPlan{}, fmt.Errorf("agent %q has no managed installer%s", entry.ID, manualInstallHint(entry))
	}
}

func manualInstallHint(entry acp.AgentCatalogEntry) string {
	if url := strings.TrimSpace(entry.InstallURL); url != "" {
		return ": " + url
	}
	return ""
}

func npmInstallArgs(staging string, plan agentInstallPlan) []string {
	args := []string{"install", "--prefix", staging, "--no-save", "--no-audit", "--no-fund"}
	args = append(args, plan.npmArgs...)
	if plan.registry != "" {
		args = append(args, "--registry="+plan.registry)
	}
	args = append(args, plan.packageSpec)
	return args
}

func findManagedAgentBinary(dir string, entry acp.AgentCatalogEntry) string {
	return acp.FindManagedAgentBinary(dir, entry)
}

func installNpmPlan(ctx context.Context, entry acp.AgentCatalogEntry, plan agentInstallPlan, target string) (*AgentComponentInstallResult, error) {
	staging := fmt.Sprintf("%s.staging-%d", target, time.Now().UnixNano())
	if err := os.MkdirAll(staging, 0o755); err != nil {
		return nil, fmt.Errorf("creating install staging directory: %w", err)
	}
	cleanupStaging := func() { _ = os.RemoveAll(staging) }
	output, err := runAgentNpm(ctx, npmInstallArgs(staging, plan)...)
	if err != nil {
		cleanupStaging()
		detail := strings.TrimSpace(string(output))
		if detail != "" {
			return nil, fmt.Errorf("installing %s failed: %w: %s", plan.packageSpec, err, detail)
		}
		return nil, fmt.Errorf("installing %s failed: %w", plan.packageSpec, err)
	}
	binary := findManagedAgentBinary(staging, entry)
	if binary == "" {
		cleanupStaging()
		return nil, fmt.Errorf("installing %s did not produce the expected %q binary; rolled back", plan.packageSpec, entry.Binary)
	}
	if err := os.Rename(staging, target); err != nil {
		cleanupStaging()
		return nil, fmt.Errorf("activating %s installation: %w", entry.ID, err)
	}
	if rel, err := filepath.Rel(staging, binary); err == nil {
		binary = filepath.Join(target, rel)
	} else {
		binary = findManagedAgentBinary(target, entry)
	}
	version := strings.TrimSpace(entry.InstallVersion)
	if version == "" {
		version = "latest"
	}
	return &AgentComponentInstallResult{
		AgentID:     entry.ID,
		Package:     plan.packageSpec,
		Version:     version,
		BinaryPath:  binary,
		InstalledAt: time.Now().UTC().Format(time.RFC3339),
		Source:      "npm-managed",
	}, nil
}

func installScriptPlan(ctx context.Context, entry acp.AgentCatalogEntry, plan agentInstallPlan, target string) (*AgentComponentInstallResult, error) {
	if err := os.MkdirAll(target, 0o755); err != nil {
		return nil, fmt.Errorf("creating managed agent directory: %w", err)
	}
	output, err := runAgentScript(ctx, plan.scriptURL, target, agentPlatform())
	if err != nil {
		detail := strings.TrimSpace(string(output))
		if detail != "" {
			return nil, fmt.Errorf("running official installer %s failed: %w: %s", plan.scriptURL, err, detail)
		}
		return nil, fmt.Errorf("running official installer %s failed: %w", plan.scriptURL, err)
	}
	binary := findManagedAgentBinary(target, entry)
	if binary == "" {
		return nil, fmt.Errorf("official installer %s did not produce the expected %q binary; rolled back", plan.scriptURL, entry.Binary)
	}
	version := strings.TrimSpace(entry.InstallVersion)
	if version == "" {
		version = "latest"
	}
	return &AgentComponentInstallResult{
		AgentID:     entry.ID,
		Package:     plan.scriptURL,
		Version:     version,
		BinaryPath:  binary,
		InstalledAt: time.Now().UTC().Format(time.RFC3339),
		Source:      "script-managed",
	}, nil
}

func (*AgentService) PanelInstallAgentComponent_Meta() tsgenmeta.MethodMeta {
	return tsgenmeta.MethodMeta{
		Desc:     "explicitly install one agent's managed npm component or official CLI installer into Terminal's managed directory",
		ArgNames: []string{"ctx", "agentId", "confirm"},
	}
}

func (*AgentService) PanelUninstallAgentComponent_Meta() tsgenmeta.MethodMeta {
	return tsgenmeta.MethodMeta{
		Desc:     "explicitly uninstall one agent's managed component (rollback-safe)",
		ArgNames: []string{"ctx", "agentId", "confirm"},
	}
}

// PanelInstallAgentComponent installs an agent component into the managed
// per-user directory after explicit confirmation, platform checks, and binary
// verification. npm installs use the catalog's package flags and registry;
// official installers run in the managed directory and fall back to npm when
// configured. Any failure removes the staging/target tree and restores the
// previous install — there is no half-installed state.
func (*AgentService) PanelInstallAgentComponent(ctx context.Context, agentID string, confirm bool) (*AgentComponentInstallResult, error) {
	return installAgentComponentAt(ctx, agentID, confirm, acp.ManagedAgentsRoot())
}

func installAgentComponentAt(ctx context.Context, agentID string, confirm bool, managedRoot string) (*AgentComponentInstallResult, error) {
	if !confirm {
		return nil, fmt.Errorf("installing agent component %q requires explicit confirmation", agentID)
	}
	catalog, err := acp.LoadAgentCatalog()
	if err != nil {
		return nil, err
	}
	entry, ok := acp.FindAgentCatalogEntry(catalog, agentID)
	if !ok {
		return nil, fmt.Errorf("unknown agent %q", agentID)
	}
	if !agentPlatformSupported(entry) {
		return nil, fmt.Errorf("agent %q is not supported on %s", entry.ID, runtime.GOOS)
	}
	plan, err := resolveAgentInstallPlan(entry)
	if err != nil {
		return nil, err
	}
	if managedRoot == "" {
		return nil, fmt.Errorf("managed agents directory is unavailable")
	}
	if err := os.MkdirAll(filepath.Dir(filepath.Join(managedRoot, entry.ID)), 0o755); err != nil {
		return nil, fmt.Errorf("creating managed agents directory: %w", err)
	}
	target := filepath.Join(managedRoot, entry.ID)
	backup := fmt.Sprintf("%s.backup-%d", target, time.Now().UnixNano())
	hadTarget := false
	if _, err := os.Stat(target); err == nil {
		hadTarget = true
		if err := os.Rename(target, backup); err != nil {
			return nil, fmt.Errorf("backing up previous %s installation: %w", entry.ID, err)
		}
	}
	restore := func() {
		_ = os.RemoveAll(target)
		if hadTarget {
			_ = os.Rename(backup, target)
		}
	}
	var result *AgentComponentInstallResult
	switch plan.source {
	case acp.AgentInstallSourceNPM:
		result, err = installNpmPlan(ctx, entry, plan, target)
	case acp.AgentInstallSourceScript:
		result, err = installScriptPlan(ctx, entry, plan, target)
		if err != nil && plan.fallbackNPM && plan.packageSpec != "" {
			_ = os.RemoveAll(target)
			result, err = installNpmPlan(ctx, entry, plan, target)
		}
	default:
		err = fmt.Errorf("agent %q has no managed installer", entry.ID)
	}
	if err != nil {
		restore()
		return nil, err
	}
	if hadTarget {
		_ = os.RemoveAll(backup)
	}
	return result, nil
}

// PanelUninstallAgentComponent removes only the managed per-agent directory.
// It requires explicit confirmation and restores the directory on failure.
func (*AgentService) PanelUninstallAgentComponent(ctx context.Context, agentID string, confirm bool) error {
	return uninstallAgentComponentAt(ctx, agentID, confirm, acp.ManagedAgentsRoot())
}

func uninstallAgentComponentAt(ctx context.Context, agentID string, confirm bool, managedRoot string) error {
	if !confirm {
		return fmt.Errorf("uninstalling agent component %q requires explicit confirmation", agentID)
	}
	catalog, err := acp.LoadAgentCatalog()
	if err != nil {
		return err
	}
	entry, ok := acp.FindAgentCatalogEntry(catalog, agentID)
	if !ok {
		return fmt.Errorf("unknown agent %q", agentID)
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

func runAgentScriptCommand(ctx context.Context, scriptURL, target, platform string) ([]byte, error) {
	if !strings.HasPrefix(strings.TrimSpace(scriptURL), "https://") {
		return nil, fmt.Errorf("official installer URL must use https: %q", scriptURL)
	}
	tmpDir, err := os.MkdirTemp("", "zeta-agent-install-")
	if err != nil {
		return nil, fmt.Errorf("creating installer temp directory: %w", err)
	}
	defer os.RemoveAll(tmpDir)
	scriptPath := filepath.Join(tmpDir, "install-script")
	if platform == "win32" {
		scriptPath += ".ps1"
	}
	if err := downloadAgentScript(ctx, scriptURL, scriptPath); err != nil {
		return nil, err
	}
	if err := os.Chmod(scriptPath, 0o700); err != nil && runtime.GOOS != "windows" {
		return nil, err
	}
	homeDir := filepath.Join(target, "home")
	if err := os.MkdirAll(homeDir, 0o755); err != nil {
		return nil, err
	}
	env, err := managedScriptEnv(target, platform)
	if err != nil {
		return nil, err
	}
	var cmd *exec.Cmd
	if platform == "win32" {
		shell := "powershell"
		if path, lookErr := exec.LookPath("pwsh"); lookErr == nil {
			shell = path
		} else if path, lookErr := exec.LookPath("powershell"); lookErr == nil {
			shell = path
		}
		cmd = exec.CommandContext(ctx, shell, "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", scriptPath)
	} else {
		shell := "bash"
		if _, lookErr := exec.LookPath("bash"); lookErr != nil {
			shell = "sh"
		}
		cmd = exec.CommandContext(ctx, shell, scriptPath)
	}
	cmd.Dir = homeDir
	cmd.Env = env
	output, err := cmd.CombinedOutput()
	if err != nil && platform != "win32" && strings.Contains(strings.ToLower(string(output)), "permission denied") {
		return output, fmt.Errorf("%w (the installer needs write access outside the managed directory; run it in a terminal with sudo if you want a global install)", err)
	}
	return output, err
}

func downloadAgentScript(ctx context.Context, scriptURL, dest string) error {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, scriptURL, nil)
	if err != nil {
		return err
	}
	resp, err := (&http.Client{Timeout: 60 * time.Second}).Do(req)
	if err != nil {
		return fmt.Errorf("downloading official installer %s: %w", scriptURL, err)
	}
	defer resp.Body.Close()
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return fmt.Errorf("downloading official installer %s: HTTP %s", scriptURL, resp.Status)
	}
	f, err := os.OpenFile(dest, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0o700)
	if err != nil {
		return err
	}
	defer f.Close()
	_, err = io.Copy(f, io.LimitReader(resp.Body, 8<<20))
	return err
}

func managedScriptEnv(target, platform string) ([]string, error) {
	overrides := map[string]string{
		"HOME":              filepath.Join(target, "home"),
		"USERPROFILE":       filepath.Join(target, "home"),
		"XDG_DATA_HOME":     filepath.Join(target, "data"),
		"XDG_CONFIG_HOME":   filepath.Join(target, "config"),
		"XDG_CACHE_HOME":    filepath.Join(target, "cache"),
		"XDG_BIN_DIR":       filepath.Join(target, "bin"),
		"NPM_CONFIG_PREFIX": filepath.Join(target, "npm"),
		"PREFIX":            target,
	}
	if platform == "win32" {
		overrides["APPDATA"] = filepath.Join(target, "appdata", "Roaming")
		overrides["LOCALAPPDATA"] = filepath.Join(target, "appdata", "Local")
		overrides["TEMP"] = filepath.Join(target, "tmp")
		overrides["TMP"] = filepath.Join(target, "tmp")
	}
	for _, dir := range []string{
		overrides["HOME"], overrides["XDG_DATA_HOME"], overrides["XDG_CONFIG_HOME"],
		overrides["XDG_CACHE_HOME"], overrides["XDG_BIN_DIR"], overrides["NPM_CONFIG_PREFIX"],
		overrides["APPDATA"], overrides["LOCALAPPDATA"], overrides["TEMP"],
	} {
		if dir == "" {
			continue
		}
		if err := os.MkdirAll(dir, 0o755); err != nil {
			return nil, err
		}
	}
	return mergeEnv(os.Environ(), overrides), nil
}

func mergeEnv(base []string, overrides map[string]string) []string {
	out := make([]string, 0, len(base)+len(overrides))
	seen := make(map[string]bool, len(overrides))
	for _, entry := range base {
		key := entry
		if idx := strings.IndexByte(entry, '='); idx >= 0 {
			key = entry[:idx]
		}
		match := ""
		for overrideKey := range overrides {
			if strings.EqualFold(key, overrideKey) {
				match = overrideKey
				break
			}
		}
		if match != "" {
			if seen[match] {
				continue
			}
			seen[match] = true
			out = append(out, match+"="+overrides[match])
			continue
		}
		out = append(out, entry)
	}
	for key, value := range overrides {
		if !seen[key] {
			out = append(out, key+"="+value)
		}
	}
	return out
}
