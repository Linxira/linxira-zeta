// Copyright 2026, Linxira OS
// SPDX-License-Identifier: Apache-2.0

package bootstrap

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/wavetermdev/waveterm/pkg/acp"
	"github.com/wavetermdev/waveterm/pkg/wavebase"
)

const (
	// AutoInstallEnvVar is the explicit policy switch that lets first-run
	// provisioning on Linxira OS install without an interactive confirmation.
	// It is off by default; without it Run returns confirmation-required and
	// installs nothing.
	AutoInstallEnvVar = "ZETA_TERMINAL_LINXIRA_AUTO_INSTALL"

	// ProvisionStateSubdir is the directory under the Terminal config root
	// that holds the one-shot marker and lock.
	ProvisionStateSubdir = "bootstrap"
	ProvisionMarkerFile  = "linxira-provision.json"
	ProvisionLockFile    = "linxira-provision.lock"

	// DefaultProvisionTimeout bounds one provisioning pass, including npm
	// metadata checks and installs.
	DefaultProvisionTimeout = 5 * time.Minute

	provisionLockStaleAfter = 10 * time.Minute
	provisionMaxErrorLength = 2048

	provisionMarkerCompleted = "completed"
	provisionMarkerFailed    = "failed"
)

// ProvisionStatus is the outcome of one first-run provisioning pass.
type ProvisionStatus string

const (
	ProvisionStatusNotLinxira           ProvisionStatus = "not-linxira"
	ProvisionStatusAlreadyProvisioned   ProvisionStatus = "already-provisioned"
	ProvisionStatusUpToDate             ProvisionStatus = "up-to-date"
	ProvisionStatusLocked               ProvisionStatus = "locked"
	ProvisionStatusConfirmationRequired ProvisionStatus = "confirmation-required"
	ProvisionStatusRetryBlocked         ProvisionStatus = "retry-blocked"
	ProvisionStatusCompleted            ProvisionStatus = "completed"
	ProvisionStatusFailed               ProvisionStatus = "failed"
)

// ToolProvisionResult records what happened to one companion tool.
type ToolProvisionResult struct {
	Tool         string `json:"tool"`
	Action       string `json:"action"`
	Version      string `json:"version,omitempty"`
	BinaryPath   string `json:"binarypath,omitempty"`
	Source       string `json:"source,omitempty"`
	Deduplicated bool   `json:"deduplicated,omitempty"`
	Error        string `json:"error,omitempty"`
}

// ProvisionProgress is emitted while a pass detects, confirms, installs and
// completes. It is the seam for a future confirmation/progress UI.
type ProvisionProgress struct {
	Stage   string `json:"stage"`
	Tool    string `json:"tool,omitempty"`
	Message string `json:"message,omitempty"`
}

// ProvisionResult is the complete outcome of a provisioning pass.
type ProvisionResult struct {
	Status     ProvisionStatus       `json:"status"`
	LinxiraOS  bool                  `json:"linxiraos"`
	Missing    []string              `json:"missing,omitempty"`
	Tools      []ToolProvisionResult `json:"tools,omitempty"`
	Registry   string                `json:"registry,omitempty"`
	MarkerPath string                `json:"markerpath,omitempty"`
	LockPath   string                `json:"lockpath,omitempty"`
	Error      string                `json:"error,omitempty"`
	Attempts   int                   `json:"attempts,omitempty"`
}

// ProvisionOptions injects every external dependency of first-run
// provisioning. All files live under ConfigRoot (a user-level directory);
// nothing is written to /etc and no elevation command is ever run.
type ProvisionOptions struct {
	// ConfigRoot is the Terminal config root. The marker and lock live under
	// <ConfigRoot>/bootstrap. Empty falls back to wavebase.GetWaveConfigDir().
	ConfigRoot string
	// VersionManager injects the managed tool manager. When nil, one is built
	// from VersionManagerOptions or acp.DefaultVersionManagerOptions().
	VersionManager        *acp.VersionManager
	VersionManagerOptions *acp.VersionManagerOptions
	IsLinxiraOS           func() bool
	Getenv                func(string) string
	// Confirm is explicit user confirmation for this provisioning run.
	Confirm bool
	// AutoInstall is an explicit policy switch for unattended first-run
	// provisioning. AutoInstallEnvVar provides the same switch at startup.
	AutoInstall bool
	// Force ignores a completed marker for an explicit re-provision request.
	Force    bool
	Now      func() time.Time
	Timeout  time.Duration
	Logf     func(format string, args ...any)
	Progress func(ProvisionProgress)
}

// DefaultProvisionOptions returns production defaults for the current process.
func DefaultProvisionOptions() ProvisionOptions {
	return ProvisionOptions{
		ConfigRoot:  wavebase.GetWaveConfigDir(),
		IsLinxiraOS: IsLinxiraOS,
		Getenv:      os.Getenv,
		Now:         time.Now,
		Timeout:     DefaultProvisionTimeout,
	}
}

// ProvisionStateDir is where the marker and lock live under configRoot.
func ProvisionStateDir(configRoot string) string {
	root := strings.TrimSpace(configRoot)
	if root == "" {
		return ""
	}
	return filepath.Join(root, ProvisionStateSubdir)
}

// ProvisionMarkerPath is the one-shot provisioning marker path.
func ProvisionMarkerPath(configRoot string) string {
	dir := ProvisionStateDir(configRoot)
	if dir == "" {
		return ""
	}
	return filepath.Join(dir, ProvisionMarkerFile)
}

// ProvisionLockPath is the provisioning lock path.
func ProvisionLockPath(configRoot string) string {
	dir := ProvisionStateDir(configRoot)
	if dir == "" {
		return ""
	}
	return filepath.Join(dir, ProvisionLockFile)
}

type provisionMarker struct {
	Status    string                `json:"status"`
	UpdatedAt string                `json:"updatedat"`
	Registry  string                `json:"registry,omitempty"`
	Tools     []ToolProvisionResult `json:"tools,omitempty"`
	Error     string                `json:"error,omitempty"`
	Attempts  int                   `json:"attempts,omitempty"`
}

type provisionLockInfo struct {
	PID       int    `json:"pid"`
	CreatedAt string `json:"createdat"`
}

func normalizeProvisionOptions(opts ProvisionOptions) ProvisionOptions {
	if opts.IsLinxiraOS == nil {
		opts.IsLinxiraOS = IsLinxiraOS
	}
	if opts.Getenv == nil {
		opts.Getenv = os.Getenv
	}
	if opts.Now == nil {
		opts.Now = time.Now
	}
	if opts.Timeout <= 0 {
		opts.Timeout = DefaultProvisionTimeout
	}
	if strings.TrimSpace(opts.ConfigRoot) == "" {
		opts.ConfigRoot = wavebase.GetWaveConfigDir()
	}
	return opts
}

func (opts ProvisionOptions) logf(format string, args ...any) {
	if opts.Logf != nil {
		opts.Logf(format, args...)
		return
	}
	log.Printf("linxira provisioning: "+format, args...)
}

func (opts ProvisionOptions) emit(progress ProvisionProgress) {
	if opts.Progress != nil {
		opts.Progress(progress)
	}
}

func provisionEnvBool(getenv func(string) string, key string) bool {
	if getenv == nil {
		return false
	}
	switch strings.ToLower(strings.TrimSpace(getenv(key))) {
	case "1", "true", "yes", "on":
		return true
	default:
		return false
	}
}

func boundedProvisionError(err error) string {
	if err == nil {
		return ""
	}
	msg := strings.TrimSpace(err.Error())
	if len(msg) <= provisionMaxErrorLength {
		return msg
	}
	return strings.TrimSpace(msg[:provisionMaxErrorLength]) + "..."
}

// Run performs one first-run provisioning pass on Linxira OS. Non-Linxira and
// non-Linux systems are a no-op. On Linxira OS it detects missing
// active/installed zetacode and zetaide, requires explicit confirmation (or
// the AutoInstall/AutoInstallEnvVar policy switch), installs them from npm
// through VersionManager.Install (atomic FetchTool rollback), and records a
// one-shot marker plus lock under the Terminal config root. It never elevates
// privileges, never writes outside user-level directories, and never creates
// a visible window.
func Run(ctx context.Context, opts ProvisionOptions) (*ProvisionResult, error) {
	opts = normalizeProvisionOptions(opts)
	if ctx == nil {
		ctx = context.Background()
	}
	if !opts.IsLinxiraOS() {
		return &ProvisionResult{Status: ProvisionStatusNotLinxira, LinxiraOS: false}, nil
	}
	configRoot := strings.TrimSpace(opts.ConfigRoot)
	if configRoot == "" {
		err := errors.New("Terminal config root is unavailable")
		return &ProvisionResult{
			Status:    ProvisionStatusFailed,
			LinxiraOS: true,
			Error:     boundedProvisionError(err),
		}, err
	}
	markerPath := ProvisionMarkerPath(configRoot)
	lockPath := ProvisionLockPath(configRoot)
	result := &ProvisionResult{
		LinxiraOS:  true,
		MarkerPath: markerPath,
		LockPath:   lockPath,
	}
	if marker, ok := readProvisionMarker(markerPath); ok && marker.Status == provisionMarkerCompleted && !opts.Force {
		result.Status = ProvisionStatusAlreadyProvisioned
		result.Tools = marker.Tools
		result.Registry = marker.Registry
		return result, nil
	}

	release, acquired, err := acquireProvisionLock(lockPath, opts.Now())
	if err != nil {
		result.Status = ProvisionStatusFailed
		result.Error = boundedProvisionError(err)
		return result, err
	}
	if !acquired {
		result.Status = ProvisionStatusLocked
		return result, nil
	}
	defer release()

	// Re-read after taking the lock so two processes cannot both provision.
	marker, markerOK := readProvisionMarker(markerPath)
	if markerOK && marker.Status == provisionMarkerCompleted && !opts.Force {
		result.Status = ProvisionStatusAlreadyProvisioned
		result.Tools = marker.Tools
		result.Registry = marker.Registry
		return result, nil
	}
	if markerOK && marker.Status == provisionMarkerFailed && !opts.Confirm && !opts.Force {
		result.Status = ProvisionStatusRetryBlocked
		result.Tools = marker.Tools
		result.Registry = marker.Registry
		result.Error = marker.Error
		result.Attempts = marker.Attempts
		opts.logf("skipping automatic retry after previous failure: %s", marker.Error)
		return result, nil
	}

	runCtx, cancel := context.WithTimeout(ctx, opts.Timeout)
	defer cancel()

	vm := opts.VersionManager
	if vm == nil {
		vmOpts := acp.DefaultVersionManagerOptions()
		if opts.VersionManagerOptions != nil {
			vmOpts = *opts.VersionManagerOptions
			if vmOpts.Getenv == nil && opts.Getenv != nil {
				vmOpts.Getenv = opts.Getenv
			}
		} else if opts.Getenv != nil {
			vmOpts.Getenv = opts.Getenv
		}
		if strings.TrimSpace(vmOpts.Root) == "" {
			vmOpts.Root = acp.ManagedToolsRoot()
		}
		if strings.TrimSpace(vmOpts.Root) == "" {
			vmOpts.Root = filepath.Join(configRoot, "tools")
		}
		vm = acp.NewVersionManager(vmOpts)
	}

	opts.emit(ProvisionProgress{Stage: "detect"})
	missing, toActivate, present, err := detectProvisionTools(runCtx, vm)
	if err != nil {
		return failProvision(opts, result, marker, markerOK, "", present, err, markerPath)
	}
	result.Missing = missing
	result.Tools = append(result.Tools, present...)

	if len(missing) == 0 && len(toActivate) == 0 {
		result.Status = ProvisionStatusUpToDate
		opts.emit(ProvisionProgress{Stage: "complete", Message: "all companion tools are already installed"})
		if err := writeProvisionMarker(markerPath, provisionMarker{
			Status:    provisionMarkerCompleted,
			UpdatedAt: opts.Now().UTC().Format(time.RFC3339),
			Tools:     result.Tools,
		}); err != nil {
			result.Status = ProvisionStatusFailed
			result.Error = boundedProvisionError(err)
			return result, err
		}
		return result, nil
	}

	authorized := opts.Confirm || opts.AutoInstall || provisionEnvBool(opts.Getenv, AutoInstallEnvVar)
	if !authorized {
		result.Status = ProvisionStatusConfirmationRequired
		message := strings.Join(missing, ", ")
		if message == "" {
			message = "activating installed tools"
		}
		opts.logf("confirmation required for first-run provisioning: %s", message)
		opts.emit(ProvisionProgress{Stage: "confirmation-required", Message: message})
		return result, nil
	}

	registry := vm.ResolveNPMRegistry(runCtx)
	result.Registry = registry

	for _, pending := range toActivate {
		opts.emit(ProvisionProgress{Stage: "activate", Tool: pending.Tool, Message: "activating " + pending.Version})
		status, activateErr := vm.Activate(runCtx, pending.Tool, pending.Version)
		if activateErr != nil {
			pending.Action = "activate"
			pending.Error = boundedProvisionError(activateErr)
			result.Tools = append(result.Tools, pending)
			return failProvision(opts, result, marker, markerOK, registry, result.Tools,
				fmt.Errorf("activating %s %s: %w", pending.Tool, pending.Version, activateErr), markerPath)
		}
		entry := ToolProvisionResult{
			Tool:       pending.Tool,
			Action:     "activated",
			Version:    pending.Version,
			BinaryPath: status.ActivePath,
			Source:     "managed",
		}
		if entry.BinaryPath == "" {
			entry.BinaryPath = pending.BinaryPath
		}
		result.Tools = append(result.Tools, entry)
		opts.emit(ProvisionProgress{Stage: "activated", Tool: pending.Tool, Message: "activated " + pending.Version})
	}

	for _, tool := range missing {
		opts.emit(ProvisionProgress{Stage: "install", Tool: tool, Message: "installing " + tool + " latest"})
		opts.logf("installing %s latest from %s", tool, registry)
		installed, installErr := vm.Install(runCtx, tool, "latest", true)
		if installErr != nil {
			entry := ToolProvisionResult{Tool: tool, Action: "install", Error: boundedProvisionError(installErr)}
			result.Tools = append(result.Tools, entry)
			opts.emit(ProvisionProgress{Stage: "failed", Tool: tool, Message: entry.Error})
			return failProvision(opts, result, marker, markerOK, registry, result.Tools,
				fmt.Errorf("installing %s: %w", tool, installErr), markerPath)
		}
		entry := ToolProvisionResult{
			Tool:         tool,
			Action:       "installed",
			Version:      installed.Version,
			BinaryPath:   installed.BinaryPath,
			Source:       installed.Source,
			Deduplicated: installed.Deduplicated,
		}
		result.Tools = append(result.Tools, entry)
		opts.emit(ProvisionProgress{Stage: "installed", Tool: tool, Message: "installed " + tool + " " + installed.Version})
		opts.logf("installed %s %s at %s", tool, installed.Version, installed.BinaryPath)
	}

	if err := writeProvisionMarker(markerPath, provisionMarker{
		Status:    provisionMarkerCompleted,
		UpdatedAt: opts.Now().UTC().Format(time.RFC3339),
		Registry:  registry,
		Tools:     result.Tools,
	}); err != nil {
		result.Status = ProvisionStatusFailed
		result.Error = boundedProvisionError(err)
		return result, err
	}
	result.Status = ProvisionStatusCompleted
	opts.emit(ProvisionProgress{Stage: "complete", Message: "provisioning completed"})
	opts.logf("provisioning completed for %s", strings.Join(missing, ", "))
	return result, nil
}

func detectProvisionTools(ctx context.Context, vm *acp.VersionManager) (missing []string, toActivate []ToolProvisionResult, present []ToolProvisionResult, err error) {
	for _, tool := range []string{acp.ToolZetcode, acp.ToolZetaide} {
		status, listErr := vm.List(ctx, tool)
		if listErr != nil {
			return nil, nil, nil, fmt.Errorf("detecting %s: %w", tool, listErr)
		}
		if status.ActiveVersion != "" {
			present = append(present, ToolProvisionResult{
				Tool:       tool,
				Action:     "already-installed",
				Version:    status.ActiveVersion,
				BinaryPath: status.ActivePath,
				Source:     "managed",
			})
			continue
		}
		if len(status.Installed) > 0 {
			newest := status.Installed[0]
			toActivate = append(toActivate, ToolProvisionResult{
				Tool:       tool,
				Action:     "activate",
				Version:    newest.Version,
				BinaryPath: newest.BinaryPath,
				Source:     newest.Source,
			})
			continue
		}
		missing = append(missing, tool)
	}
	return missing, toActivate, present, nil
}

func failProvision(opts ProvisionOptions, result *ProvisionResult, prev *provisionMarker, prevOK bool, registry string, tools []ToolProvisionResult, cause error, markerPath string) (*ProvisionResult, error) {
	bounded := boundedProvisionError(cause)
	attempts := 1
	if prevOK && prev != nil && prev.Attempts > 0 {
		attempts = prev.Attempts + 1
	}
	marker := provisionMarker{
		Status:    provisionMarkerFailed,
		UpdatedAt: opts.Now().UTC().Format(time.RFC3339),
		Registry:  registry,
		Tools:     tools,
		Error:     bounded,
		Attempts:  attempts,
	}
	if err := writeProvisionMarker(markerPath, marker); err != nil {
		opts.logf("failed to record provisioning failure: %s", boundedProvisionError(err))
		bounded = boundedProvisionError(fmt.Errorf("%s; recording failure: %w", bounded, err))
	}
	result.Status = ProvisionStatusFailed
	result.Error = bounded
	result.Registry = registry
	result.Tools = tools
	result.Attempts = attempts
	opts.emit(ProvisionProgress{Stage: "failed", Message: bounded})
	opts.logf("failed: %s", bounded)
	return result, errors.New(bounded)
}

func acquireProvisionLock(lockPath string, now time.Time) (release func(), acquired bool, err error) {
	if err := os.MkdirAll(filepath.Dir(lockPath), 0o700); err != nil {
		return nil, false, fmt.Errorf("creating provisioning state directory: %w", err)
	}
	release = func() { _ = os.Remove(lockPath) }
	for attempt := 0; attempt < 2; attempt++ {
		file, openErr := os.OpenFile(lockPath, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0o600)
		if openErr == nil {
			info := provisionLockInfo{PID: os.Getpid(), CreatedAt: now.UTC().Format(time.RFC3339)}
			data, _ := json.Marshal(info)
			_, writeErr := file.Write(data)
			closeErr := file.Close()
			if writeErr != nil || closeErr != nil {
				_ = os.Remove(lockPath)
				if writeErr != nil {
					return nil, false, fmt.Errorf("writing provisioning lock: %w", writeErr)
				}
				return nil, false, fmt.Errorf("closing provisioning lock: %w", closeErr)
			}
			return release, true, nil
		}
		if !os.IsExist(openErr) {
			return nil, false, fmt.Errorf("creating provisioning lock: %w", openErr)
		}
		if attempt == 0 && staleProvisionLock(lockPath, now) {
			if err := os.Remove(lockPath); err != nil && !os.IsNotExist(err) {
				return nil, false, fmt.Errorf("removing stale provisioning lock: %w", err)
			}
			continue
		}
		return func() {}, false, nil
	}
	return func() {}, false, nil
}

func staleProvisionLock(lockPath string, now time.Time) bool {
	if data, err := os.ReadFile(lockPath); err == nil {
		var info provisionLockInfo
		if json.Unmarshal(data, &info) == nil && info.CreatedAt != "" {
			if created, err := time.Parse(time.RFC3339, info.CreatedAt); err == nil {
				return now.Sub(created) > provisionLockStaleAfter
			}
		}
	}
	if info, err := os.Stat(lockPath); err == nil {
		return now.Sub(info.ModTime()) > provisionLockStaleAfter
	}
	return false
}

func readProvisionMarker(path string) (*provisionMarker, bool) {
	data, err := os.ReadFile(path)
	if err != nil {
		return nil, false
	}
	var marker provisionMarker
	if err := json.Unmarshal(data, &marker); err != nil {
		return nil, false
	}
	if strings.TrimSpace(marker.Status) == "" {
		return nil, false
	}
	return &marker, true
}

func writeProvisionMarker(path string, marker provisionMarker) error {
	dir := filepath.Dir(path)
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return err
	}
	data, err := json.MarshalIndent(marker, "", "  ")
	if err != nil {
		return err
	}
	tmp, err := os.CreateTemp(dir, ".linxira-provision-*.tmp")
	if err != nil {
		return err
	}
	tmpName := tmp.Name()
	cleanup := func() {
		_ = tmp.Close()
		_ = os.Remove(tmpName)
	}
	if _, err := tmp.Write(data); err != nil {
		cleanup()
		return err
	}
	if err := tmp.Sync(); err != nil {
		cleanup()
		return err
	}
	if err := tmp.Close(); err != nil {
		_ = os.Remove(tmpName)
		return err
	}
	if err := os.Rename(tmpName, path); err != nil {
		_ = os.Remove(tmpName)
		return err
	}
	return nil
}
