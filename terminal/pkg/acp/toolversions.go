// Copyright 2026, Linxira OS
// SPDX-License-Identifier: Apache-2.0

package acp

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"runtime"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/wavetermdev/waveterm/pkg/wavebase"
)

// Tool version management for Zeta Code, Zeta IDE and Zeta Terminal. Managed
// installs live under <ManagedToolsRoot>/<tool>/<version> and an atomic
// active.json marker selects the version a tool should launch. Checks are
// strictly read-only; installs only happen through FetchTool after an explicit
// confirmed request, and Terminal updates only hand back the release URL.

const (
	ToolTerminal = "terminal"

	DefaultNPMRegistryURL      = "https://registry.npmjs.org"
	DefaultGitHubAPIURL        = "https://api.github.com"
	DefaultTerminalReleaseRepo = "Linxira-OS/linxira-zeta"

	defaultVersionCheckTimeout = 20 * time.Second
	managedInstallRecordName   = "install.json"
	activeToolMarkerName       = "active.json"
)

// ToolVersionInfo is one installed managed version of a tool.
type ToolVersionInfo struct {
	Tool        string `json:"tool"`
	Version     string `json:"version"`
	BinaryPath  string `json:"binarypath"`
	Source      string `json:"source,omitempty"`
	InstalledAt string `json:"installedat,omitempty"`
	SHA256      string `json:"sha256,omitempty"`
	Active      bool   `json:"active"`
}

// ToolStatus is the version state of one tool for the UI and RPC callers.
type ToolStatus struct {
	Tool           string            `json:"tool"`
	Name           string            `json:"name"`
	Supported      bool              `json:"supported"`
	Installed      []ToolVersionInfo `json:"installed"`
	ActiveVersion  string            `json:"activeversion,omitempty"`
	ActivePath     string            `json:"activepath,omitempty"`
	CurrentPath    string            `json:"currentpath,omitempty"`
	CurrentVersion string            `json:"currentversion,omitempty"`
	CurrentSource  string            `json:"currentsource"`
	ManagedRoot    string            `json:"managedroot,omitempty"`
	ManagedByZeta  bool              `json:"managedbyzeta,omitempty"`
}

// ToolVersionsStatus is the complete status returned by the version manager.
type ToolVersionsStatus struct {
	Tools           []ToolStatus `json:"tools"`
	TerminalVersion string       `json:"terminalversion"`
}

// ToolUpdateCheck is the result of checking one tool's latest version.
type ToolUpdateCheck struct {
	Tool            string `json:"tool"`
	CurrentVersion  string `json:"currentversion,omitempty"`
	LatestVersion   string `json:"latestversion,omitempty"`
	UpdateAvailable bool   `json:"updateavailable"`
	Source          string `json:"source"`
	ReleaseURL      string `json:"releaseurl,omitempty"`
	CheckedAt       string `json:"checkedat"`
}

// ToolInstallResult describes one explicit managed install.
type ToolInstallResult struct {
	Tool         string `json:"tool"`
	Version      string `json:"version"`
	BinaryPath   string `json:"binarypath"`
	Source       string `json:"source"`
	InstalledAt  string `json:"installedat"`
	Active       bool   `json:"active"`
	Deduplicated bool   `json:"deduplicated,omitempty"`
}

// TerminalUpdateResult is the honest outcome of the explicit Terminal update
// action: the running app is never overwritten, the release page is returned.
type TerminalUpdateResult struct {
	CurrentVersion  string `json:"currentversion"`
	LatestVersion   string `json:"latestversion,omitempty"`
	UpdateAvailable bool   `json:"updateavailable"`
	ReleaseURL      string `json:"releaseurl,omitempty"`
	Action          string `json:"action"`
}

// VersionManagerOptions injects every external dependency of the version
// manager so tests and callers stay offline and deterministic.
type VersionManagerOptions struct {
	Root                   string
	NPMRegistryURL         string
	NPMRegistryTimeout     time.Duration
	NPMConfigRegistry      func(ctx context.Context) (string, error)
	DistroNPMRegistry      func(ctx context.Context) (string, error)
	GitHubAPIURL           string
	TerminalReleaseRepo    string
	Client                 *http.Client
	Timeout                time.Duration
	CurrentTerminalVersion string
	TerminalExecutable     string
	Getenv                 func(string) string
	LookPath               func(string) (string, error)
	ProbeVersion           func(ctx context.Context, binary string) (string, error)
	RunNpm                 func(ctx context.Context, staging string, spec string, registry string) error
	Verify                 func(ctx context.Context, binary string, version string) error
}

// DefaultVersionManagerOptions returns production defaults. NPMRegistryURL is
// intentionally empty: registry resolution consults the explicit option,
// ZETA_TERMINAL_NPM_REGISTRY, the read-only Linxira OS selection, npm config,
// and finally https://registry.npmjs.org.
func DefaultVersionManagerOptions() VersionManagerOptions {
	return VersionManagerOptions{
		Root:                   ManagedToolsRoot(),
		GitHubAPIURL:           DefaultGitHubAPIURL,
		TerminalReleaseRepo:    DefaultTerminalReleaseRepo,
		Timeout:                defaultVersionCheckTimeout,
		NPMRegistryTimeout:     defaultNPMRegistryConfigTimeout,
		CurrentTerminalVersion: wavebase.WaveVersion,
		Getenv:                 os.Getenv,
		LookPath:               exec.LookPath,
		ProbeVersion:           probeExecutableVersion,
	}
}

// VersionManager owns managed tool version listing, checks, installs and
// activation. It is safe to construct per request; all state lives on disk.
type VersionManager struct {
	root                   string
	npmRegistryURL         string
	npmRegistryTimeout     time.Duration
	npmConfigRegistry      func(ctx context.Context) (string, error)
	distroNPMRegistry      func(ctx context.Context) (string, error)
	githubAPIURL           string
	terminalReleaseRepo    string
	client                 *http.Client
	timeout                time.Duration
	currentTerminalVersion string
	terminalExecutable     string
	getenv                 func(string) string
	lookPath               func(string) (string, error)
	probeVersion           func(ctx context.Context, binary string) (string, error)
	runNpm                 func(ctx context.Context, staging string, spec string, registry string) error
	verify                 func(ctx context.Context, binary string, version string) error

	registryOnce sync.Once
	registryURL  string
}

// NewVersionManager normalizes options and applies production defaults.
func NewVersionManager(opts VersionManagerOptions) *VersionManager {
	m := &VersionManager{
		root:                   strings.TrimSpace(opts.Root),
		npmRegistryURL:         strings.TrimSpace(opts.NPMRegistryURL),
		npmRegistryTimeout:     opts.NPMRegistryTimeout,
		npmConfigRegistry:      opts.NPMConfigRegistry,
		distroNPMRegistry:      opts.DistroNPMRegistry,
		githubAPIURL:           strings.TrimSpace(opts.GitHubAPIURL),
		terminalReleaseRepo:    strings.TrimSpace(opts.TerminalReleaseRepo),
		client:                 opts.Client,
		timeout:                opts.Timeout,
		currentTerminalVersion: strings.TrimSpace(opts.CurrentTerminalVersion),
		terminalExecutable:     strings.TrimSpace(opts.TerminalExecutable),
		getenv:                 opts.Getenv,
		lookPath:               opts.LookPath,
		probeVersion:           opts.ProbeVersion,
		runNpm:                 opts.RunNpm,
		verify:                 opts.Verify,
	}
	if m.root == "" {
		m.root = ManagedToolsRoot()
	}
	if m.npmRegistryTimeout <= 0 {
		m.npmRegistryTimeout = defaultNPMRegistryConfigTimeout
	}
	if m.npmConfigRegistry == nil {
		m.npmConfigRegistry = defaultNPMConfigRegistry
	}
	if m.distroNPMRegistry == nil {
		m.distroNPMRegistry = func(ctx context.Context) (string, error) {
			return ProbeLinxiraNPMRegistry(ctx, nil)
		}
	}
	if m.githubAPIURL == "" {
		m.githubAPIURL = DefaultGitHubAPIURL
	}
	if m.terminalReleaseRepo == "" {
		m.terminalReleaseRepo = DefaultTerminalReleaseRepo
	}
	if m.timeout <= 0 {
		m.timeout = defaultVersionCheckTimeout
	}
	if m.client == nil {
		m.client = &http.Client{Timeout: m.timeout}
	}
	if m.currentTerminalVersion == "" {
		m.currentTerminalVersion = strings.TrimSpace(wavebase.WaveVersion)
	}
	if m.currentTerminalVersion == "" {
		m.currentTerminalVersion = "0.0.0"
	}
	if m.terminalExecutable == "" {
		if exe, err := os.Executable(); err == nil {
			m.terminalExecutable = exe
		}
	}
	if m.getenv == nil {
		m.getenv = os.Getenv
	}
	if m.lookPath == nil {
		m.lookPath = exec.LookPath
	}
	if m.probeVersion == nil {
		m.probeVersion = probeExecutableVersion
	}
	return m
}

func normalizeToolName(tool string) (string, error) {
	t := strings.ToLower(strings.TrimSpace(tool))
	switch t {
	case ToolZetcode, ToolZetaide, ToolTerminal:
		return t, nil
	default:
		return "", fmt.Errorf("unsupported tool %q (expected zetcode, zetaide, or terminal)", tool)
	}
}

func normalizeManagedTool(tool string) (string, error) {
	t, err := normalizeToolName(tool)
	if err != nil {
		return "", err
	}
	if t == ToolTerminal {
		return "", fmt.Errorf("Zeta Terminal is updated through its release page, not the managed tool directory")
	}
	return t, nil
}

func toolDisplayName(tool string) string {
	switch tool {
	case ToolZetcode:
		return "Zeta Code"
	case ToolZetaide:
		return "Zeta IDE"
	case ToolTerminal:
		return "Zeta Terminal"
	default:
		return tool
	}
}

var toolVersionPattern = regexp.MustCompile(`^[0-9][0-9A-Za-z._+-]{0,63}$`)

// NormalizeToolVersion strips an optional leading v and rejects versions that
// could escape the managed tool directory or name an implicit runner.
func NormalizeToolVersion(raw string) (string, error) {
	version := strings.TrimSpace(raw)
	if len(version) > 1 && (version[0] == 'v' || version[0] == 'V') && version[1] >= '0' && version[1] <= '9' {
		version = version[1:]
	}
	if version == "" {
		return "", errors.New("version is required")
	}
	if !toolVersionPattern.MatchString(version) || strings.Contains(version, "..") || strings.HasSuffix(version, ".") {
		return "", fmt.Errorf("invalid tool version %q", raw)
	}
	return version, nil
}

func ensureWithinDir(base, target string) error {
	baseClean := filepath.Clean(base)
	targetClean := filepath.Clean(target)
	rel, err := filepath.Rel(baseClean, targetClean)
	if err != nil {
		return err
	}
	if rel == ".." || strings.HasPrefix(rel, ".."+string(os.PathSeparator)) || filepath.IsAbs(rel) {
		return fmt.Errorf("path %q escapes %q", target, base)
	}
	return nil
}

func managedToolVersionDir(root, tool, rawVersion string) (string, string, error) {
	tool, err := normalizeManagedTool(tool)
	if err != nil {
		return "", "", err
	}
	version, err := NormalizeToolVersion(rawVersion)
	if err != nil {
		return "", "", err
	}
	if strings.TrimSpace(root) == "" {
		return "", "", errors.New("managed tools directory is unavailable")
	}
	toolRoot := filepath.Join(root, tool)
	dir := filepath.Join(toolRoot, version)
	if err := ensureWithinDir(toolRoot, dir); err != nil {
		return "", "", err
	}
	return version, dir, nil
}

type managedInstallRecord struct {
	Tool        string `json:"tool"`
	Version     string `json:"version"`
	Source      string `json:"source"`
	Binary      string `json:"binary"`
	InstalledAt string `json:"installedat"`
	SHA256      string `json:"sha256,omitempty"`
}

type activeToolMarker struct {
	Tool        string `json:"tool"`
	Version     string `json:"version"`
	Binary      string `json:"binary"`
	ActivatedAt string `json:"activatedat"`
}

func readInstallRecord(versionDir string) (*managedInstallRecord, bool) {
	data, err := os.ReadFile(filepath.Join(versionDir, managedInstallRecordName))
	if err != nil {
		return nil, false
	}
	var rec managedInstallRecord
	if err := json.Unmarshal(data, &rec); err != nil {
		return nil, false
	}
	if strings.TrimSpace(rec.Tool) == "" || strings.TrimSpace(rec.Version) == "" {
		return nil, false
	}
	return &rec, true
}

func writeJSONAtomic(path string, value any) error {
	dir := filepath.Dir(path)
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return err
	}
	data, err := json.MarshalIndent(value, "", "  ")
	if err != nil {
		return err
	}
	tmp, err := os.CreateTemp(dir, "."+filepath.Base(path)+".tmp-*")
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

func managedBinaryCandidates(tool string) []string {
	names := []string{tool}
	if runtime.GOOS == "windows" {
		names = []string{tool + ".exe", tool + ".cmd", tool + ".bat", tool}
	}
	dirs := []string{"", "bin", filepath.Join("node_modules", ".bin")}
	out := make([]string, 0, len(dirs)*len(names))
	for _, dir := range dirs {
		for _, name := range names {
			out = append(out, filepath.Join(dir, name))
		}
	}
	return out
}

func resolveManagedBinaryRel(versionDir, rel string) (string, bool) {
	clean := filepath.Clean(filepath.FromSlash(strings.TrimSpace(rel)))
	if clean == "" || clean == "." || clean == ".." || filepath.IsAbs(clean) ||
		strings.HasPrefix(clean, ".."+string(os.PathSeparator)) {
		return "", false
	}
	full := filepath.Join(versionDir, clean)
	if err := ensureWithinDir(versionDir, full); err != nil {
		return "", false
	}
	baseEval, err := filepath.EvalSymlinks(versionDir)
	if err != nil {
		return "", false
	}
	fullEval, err := filepath.EvalSymlinks(full)
	if err != nil {
		return "", false
	}
	if err := ensureWithinDir(baseEval, fullEval); err != nil {
		return "", false
	}
	info, err := os.Stat(fullEval)
	if err != nil || !info.Mode().IsRegular() {
		return "", false
	}
	return full, true
}

// resolveManagedBinaryInDir finds the tool's executable inside one version
// directory, preferring the persisted install record and then the standard
// binary locations (root, bin/, node_modules/.bin/).
func resolveManagedBinaryInDir(versionDir, tool string) (rel string, abs string, ok bool) {
	if rec, okRec := readInstallRecord(versionDir); okRec && strings.TrimSpace(rec.Binary) != "" {
		if full, valid := resolveManagedBinaryRel(versionDir, rec.Binary); valid {
			relPath, err := filepath.Rel(versionDir, full)
			if err == nil {
				return filepath.ToSlash(relPath), full, true
			}
		}
	}
	for _, candidate := range managedBinaryCandidates(tool) {
		if full, valid := resolveManagedBinaryRel(versionDir, candidate); valid {
			relPath, err := filepath.Rel(versionDir, full)
			if err == nil {
				return filepath.ToSlash(relPath), full, true
			}
		}
	}
	return "", "", false
}

func (m *VersionManager) installedVersions(tool string) []ToolVersionInfo {
	out := make([]ToolVersionInfo, 0)
	if m.root == "" {
		return out
	}
	toolDir := filepath.Join(m.root, tool)
	entries, err := os.ReadDir(toolDir)
	if err != nil {
		return out
	}
	for _, entry := range entries {
		if !entry.IsDir() {
			continue
		}
		name := entry.Name()
		if strings.HasPrefix(name, ".") {
			continue
		}
		version, err := NormalizeToolVersion(name)
		if err != nil || version != name {
			continue
		}
		versionDir := filepath.Join(toolDir, name)
		_, abs, ok := resolveManagedBinaryInDir(versionDir, tool)
		if !ok {
			continue
		}
		info := ToolVersionInfo{
			Tool:       tool,
			Version:    name,
			BinaryPath: abs,
		}
		if rec, okRec := readInstallRecord(versionDir); okRec {
			info.Source = rec.Source
			info.InstalledAt = rec.InstalledAt
			info.SHA256 = rec.SHA256
		}
		out = append(out, info)
	}
	sort.SliceStable(out, func(i, j int) bool {
		cmp := compareToolVersions(out[i].Version, out[j].Version)
		if cmp != 0 {
			return cmp > 0
		}
		return out[i].Version > out[j].Version
	})
	return out
}

type activeManagedTool struct {
	Version    string
	VersionDir string
	BinaryRel  string
	BinaryPath string
}

func readActiveManagedTool(root, tool string) (activeManagedTool, bool) {
	if strings.TrimSpace(root) == "" {
		return activeManagedTool{}, false
	}
	toolRoot := filepath.Join(root, tool)
	data, err := os.ReadFile(filepath.Join(toolRoot, activeToolMarkerName))
	if err != nil {
		return activeManagedTool{}, false
	}
	var marker activeToolMarker
	if err := json.Unmarshal(data, &marker); err != nil {
		return activeManagedTool{}, false
	}
	if marker.Tool != "" && marker.Tool != tool {
		return activeManagedTool{}, false
	}
	version, err := NormalizeToolVersion(marker.Version)
	if err != nil || version != marker.Version {
		return activeManagedTool{}, false
	}
	versionDir := filepath.Join(toolRoot, version)
	if err := ensureWithinDir(toolRoot, versionDir); err != nil {
		return activeManagedTool{}, false
	}
	if info, err := os.Stat(versionDir); err != nil || !info.IsDir() {
		return activeManagedTool{}, false
	}
	if strings.TrimSpace(marker.Binary) != "" {
		if full, ok := resolveManagedBinaryRel(versionDir, marker.Binary); ok {
			relPath, err := filepath.Rel(versionDir, full)
			if err == nil {
				return activeManagedTool{Version: version, VersionDir: versionDir, BinaryRel: filepath.ToSlash(relPath), BinaryPath: full}, true
			}
		}
	}
	if rel, abs, ok := resolveManagedBinaryInDir(versionDir, tool); ok {
		return activeManagedTool{Version: version, VersionDir: versionDir, BinaryRel: rel, BinaryPath: abs}, true
	}
	return activeManagedTool{}, false
}

func (m *VersionManager) setActiveMarker(tool, version, binaryRel string) error {
	marker := activeToolMarker{
		Tool:        tool,
		Version:     version,
		Binary:      binaryRel,
		ActivatedAt: time.Now().UTC().Format(time.RFC3339),
	}
	path := filepath.Join(m.root, tool, activeToolMarkerName)
	if err := writeJSONAtomic(path, marker); err != nil {
		return fmt.Errorf("recording active %s %s: %w", tool, version, err)
	}
	return nil
}

var versionOutputPattern = regexp.MustCompile(`(?i)(\d+\.\d+(?:\.\d+)?(?:[-+][0-9A-Za-z.-]+)?)`)

func parseVersionFromOutput(output string) string {
	match := versionOutputPattern.FindStringSubmatch(output)
	if len(match) < 2 {
		return ""
	}
	version, err := NormalizeToolVersion(match[1])
	if err != nil {
		return ""
	}
	return version
}

func probeExecutableVersion(ctx context.Context, binary string) (string, error) {
	runCtx, cancel := context.WithTimeout(ctx, 3*time.Second)
	defer cancel()
	cmd := exec.CommandContext(runCtx, binary, "--version")
	cmd.SysProcAttr = processSysProcAttr()
	out, err := cmd.CombinedOutput()
	text := strings.TrimSpace(string(out))
	if version := parseVersionFromOutput(text); version != "" {
		return version, nil
	}
	if err != nil {
		return "", err
	}
	if text == "" {
		return "", errors.New("version output was empty")
	}
	return "", fmt.Errorf("could not parse a version from %q", text)
}

func bundleNameForTool(tool string) []string {
	if runtime.GOOS == "windows" {
		return []string{tool + ".exe", tool + ".cmd", tool}
	}
	return []string{tool}
}

func bundledZetaidePath() string {
	var dirs []string
	if resources := strings.TrimSpace(wavebase.GetWaveAppResourcesPath()); resources != "" {
		dirs = append(dirs, resources)
	}
	if exe, err := os.Executable(); err == nil {
		if resolved, err := filepath.EvalSymlinks(exe); err == nil {
			exe = resolved
		}
		dir := filepath.Dir(exe)
		dirs = append(dirs, filepath.Join(dir, "resources"), dir)
	}
	for _, dir := range dirs {
		if !filepath.IsAbs(dir) {
			continue
		}
		for _, name := range bundleNameForTool(ToolZetaide) {
			candidate := filepath.Join(dir, name)
			if info, err := os.Stat(candidate); err == nil && info.Mode().IsRegular() {
				return candidate
			}
		}
	}
	return ""
}

func (m *VersionManager) probeVersionString(ctx context.Context, binary string) string {
	if strings.TrimSpace(binary) == "" || m.probeVersion == nil {
		return ""
	}
	version, err := m.probeVersion(ctx, binary)
	if err != nil {
		return ""
	}
	normalized, err := NormalizeToolVersion(version)
	if err != nil {
		return strings.TrimSpace(version)
	}
	return normalized
}

func (m *VersionManager) toolStatus(ctx context.Context, tool string) ToolStatus {
	status := ToolStatus{
		Tool:        tool,
		Name:        toolDisplayName(tool),
		Supported:   true,
		Installed:   make([]ToolVersionInfo, 0),
		ManagedRoot: m.root,
	}
	if tool == ToolTerminal {
		status.CurrentSource = "app"
		status.CurrentPath = m.terminalExecutable
		status.CurrentVersion = m.currentTerminalVersion
		status.ManagedByZeta = true
		return status
	}
	status.Installed = m.installedVersions(tool)
	active, activeOK := readActiveManagedTool(m.root, tool)
	if activeOK {
		status.ActiveVersion = active.Version
		status.ActivePath = active.BinaryPath
		for i := range status.Installed {
			if status.Installed[i].Version == active.Version {
				status.Installed[i].Active = true
			}
		}
	}
	if tool == ToolZetcode {
		if custom := strings.TrimSpace(m.getenv("ZETACODE_PATH")); custom != "" {
			status.CurrentPath = custom
			status.CurrentSource = "env"
			status.CurrentVersion = m.probeVersionString(ctx, custom)
			return status
		}
	}
	if activeOK {
		status.CurrentPath = active.BinaryPath
		status.CurrentVersion = active.Version
		status.CurrentSource = "managed"
		return status
	}
	if tool == ToolZetcode {
		if bundled, ok := bundledZetcodeExecutable(); ok {
			status.CurrentPath = bundled
			status.CurrentSource = "bundled"
			status.CurrentVersion = m.probeVersionString(ctx, bundled)
			return status
		}
	}
	if tool == ToolZetaide {
		if bundled := bundledZetaidePath(); bundled != "" {
			status.CurrentPath = bundled
			status.CurrentSource = "bundled"
			status.CurrentVersion = m.probeVersionString(ctx, bundled)
			return status
		}
	}
	for _, candidate := range bundleNameForTool(tool) {
		if path, err := m.lookPath(candidate); err == nil && strings.TrimSpace(path) != "" {
			status.CurrentPath = path
			status.CurrentSource = "path"
			status.CurrentVersion = m.probeVersionString(ctx, path)
			return status
		}
	}
	status.CurrentSource = "missing"
	return status
}

// Status reports all three tools in a stable order.
func (m *VersionManager) Status(ctx context.Context) (ToolVersionsStatus, error) {
	tools := make([]ToolStatus, 0, 3)
	for _, tool := range []string{ToolZetcode, ToolZetaide, ToolTerminal} {
		tools = append(tools, m.toolStatus(ctx, tool))
	}
	return ToolVersionsStatus{Tools: tools, TerminalVersion: m.currentTerminalVersion}, nil
}

// List reports one tool's status.
func (m *VersionManager) List(ctx context.Context, tool string) (*ToolStatus, error) {
	normalized, err := normalizeToolName(tool)
	if err != nil {
		return nil, err
	}
	status := m.toolStatus(ctx, normalized)
	return &status, nil
}

// Activate atomically switches the managed active version for a tool after
// verifying the version is installed and its binary stays inside the version
// directory.
func (m *VersionManager) Activate(ctx context.Context, tool, rawVersion string) (*ToolStatus, error) {
	tool, err := normalizeManagedTool(tool)
	if err != nil {
		return nil, err
	}
	version, versionDir, err := managedToolVersionDir(m.root, tool, rawVersion)
	if err != nil {
		return nil, err
	}
	rel, _, ok := resolveManagedBinaryInDir(versionDir, tool)
	if !ok {
		return nil, fmt.Errorf("%s %s is not installed in %s", toolDisplayName(tool), version, m.root)
	}
	if err := m.setActiveMarker(tool, version, rel); err != nil {
		return nil, err
	}
	status := m.toolStatus(ctx, tool)
	return &status, nil
}

func (m *VersionManager) readVersionMetadata(destDir, tool, version, abs string) managedInstallRecord {
	if rec, ok := readInstallRecord(destDir); ok {
		if rec.Tool != "" {
			tool = rec.Tool
		}
		if rec.Version != "" {
			version = rec.Version
		}
		return *rec
	}
	rel := ""
	if r, err := filepath.Rel(destDir, abs); err == nil {
		rel = filepath.ToSlash(r)
	}
	return managedInstallRecord{
		Tool:        tool,
		Version:     version,
		Source:      "managed",
		Binary:      rel,
		InstalledAt: time.Now().UTC().Format(time.RFC3339),
	}
}

// Install explicitly installs a requested version (or "latest") of Zeta Code
// or Zeta IDE from npm into the managed tool directory. Existing matching
// installations are reused; failed fetches leave the previous install intact.
func (m *VersionManager) Install(ctx context.Context, tool, rawVersion string, confirm bool) (*ToolInstallResult, error) {
	tool, err := normalizeManagedTool(tool)
	if err != nil {
		return nil, err
	}
	if !confirm {
		return nil, fmt.Errorf("installing %s requires explicit confirmation", toolDisplayName(tool))
	}
	version := strings.TrimSpace(rawVersion)
	if version == "" {
		return nil, fmt.Errorf("an explicit version (or \"latest\") is required to install %s", toolDisplayName(tool))
	}
	if strings.EqualFold(version, "latest") {
		check, err := m.Check(ctx, tool)
		if err != nil {
			return nil, fmt.Errorf("resolving latest %s version: %w", toolDisplayName(tool), err)
		}
		if check.LatestVersion == "" {
			return nil, fmt.Errorf("no latest %s version was found", toolDisplayName(tool))
		}
		version = check.LatestVersion
	}
	version, destDir, err := managedToolVersionDir(m.root, tool, version)
	if err != nil {
		return nil, err
	}
	if rel, abs, ok := resolveManagedBinaryInDir(destDir, tool); ok {
		rec := m.readVersionMetadata(destDir, tool, version, abs)
		if err := m.setActiveMarker(tool, version, rel); err != nil {
			return nil, err
		}
		return &ToolInstallResult{
			Tool:         tool,
			Version:      version,
			BinaryPath:   abs,
			Source:       rec.Source,
			InstalledAt:  rec.InstalledAt,
			Active:       true,
			Deduplicated: true,
		}, nil
	}
	registry := m.ResolveNPMRegistry(ctx)
	opts := ToolFetchOptions{
		Tool:        tool,
		Version:     version,
		Source:      ToolSourceNPM,
		DestDir:     destDir,
		NPMRegistry: registry,
		RunNpm:      m.runNpm,
		Verify:      m.verify,
	}
	record, err := FetchTool(ctx, opts)
	if err != nil {
		return nil, fmt.Errorf("installing %s %s: %w", toolDisplayName(tool), version, err)
	}
	if record == nil {
		return nil, fmt.Errorf("installing %s %s returned no installation record", toolDisplayName(tool), version)
	}
	rel, abs, ok := resolveManagedBinaryInDir(destDir, tool)
	if !ok {
		return nil, fmt.Errorf("installed %s %s has no usable binary; previous state preserved", toolDisplayName(tool), version)
	}
	rec := managedInstallRecord{
		Tool:        tool,
		Version:     version,
		Source:      record.Source,
		Binary:      rel,
		InstalledAt: record.InstalledAt,
		SHA256:      record.SHA256,
	}
	if rec.Source == "" {
		rec.Source = string(ToolSourceNPM)
	}
	if rec.InstalledAt == "" {
		rec.InstalledAt = time.Now().UTC().Format(time.RFC3339)
	}
	if err := writeJSONAtomic(filepath.Join(destDir, managedInstallRecordName), rec); err != nil {
		return nil, fmt.Errorf("writing %s install metadata: %w", toolDisplayName(tool), err)
	}
	if err := m.setActiveMarker(tool, version, rel); err != nil {
		return nil, err
	}
	return &ToolInstallResult{
		Tool:        tool,
		Version:     version,
		BinaryPath:  abs,
		Source:      rec.Source,
		InstalledAt: rec.InstalledAt,
		Active:      true,
	}, nil
}

func (m *VersionManager) newRequest(ctx context.Context, method, endpoint string) (*http.Request, context.CancelFunc, error) {
	reqCtx := ctx
	cancel := func() {}
	if m.timeout > 0 {
		reqCtx, cancel = context.WithTimeout(ctx, m.timeout)
	}
	req, err := http.NewRequestWithContext(reqCtx, method, endpoint, nil)
	if err != nil {
		cancel()
		return nil, nil, err
	}
	return req, cancel, nil
}

// ResolveNPMRegistry returns the normalized npm registry used for metadata
// checks and installs. The result is cached for this VersionManager so one
// operation does not probe npm config more than once.
func (m *VersionManager) ResolveNPMRegistry(ctx context.Context) string {
	m.registryOnce.Do(func() {
		m.registryURL = ResolveNPMRegistry(ctx, NPMRegistryOptions{
			Explicit:          m.npmRegistryURL,
			Getenv:            m.getenv,
			DistroRegistry:    m.distroNPMRegistry,
			NPMConfigRegistry: m.npmConfigRegistry,
			Timeout:           m.npmRegistryTimeout,
			Default:           DefaultNPMRegistryURL,
		})
	})
	return m.registryURL
}

func (m *VersionManager) latestNPMVersion(ctx context.Context, tool string) (string, string, error) {
	pkg, err := toolPackageName(tool)
	if err != nil {
		return "", "", err
	}
	endpoint := strings.TrimRight(m.ResolveNPMRegistry(ctx), "/") + "/" + url.PathEscape(pkg)
	req, cancel, err := m.newRequest(ctx, http.MethodGet, endpoint)
	if err != nil {
		return "", "", err
	}
	defer cancel()
	req.Header.Set("Accept", "application/json")
	req.Header.Set("User-Agent", "zeta-terminal-version-manager")
	resp, err := m.client.Do(req)
	if err != nil {
		return "", "", fmt.Errorf("checking %s on npm: %w", pkg, err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return "", "", fmt.Errorf("npm registry returned %s for %s", resp.Status, pkg)
	}
	body, err := io.ReadAll(io.LimitReader(resp.Body, 8<<20))
	if err != nil {
		return "", "", fmt.Errorf("reading npm metadata for %s: %w", pkg, err)
	}
	var doc struct {
		DistTags map[string]string          `json:"dist-tags"`
		Versions map[string]json.RawMessage `json:"versions"`
	}
	if err := json.Unmarshal(body, &doc); err != nil {
		return "", "", fmt.Errorf("parsing npm metadata for %s: %w", pkg, err)
	}
	latest := strings.TrimSpace(doc.DistTags["latest"])
	if latest == "" {
		for version := range doc.Versions {
			if _, err := NormalizeToolVersion(version); err != nil {
				continue
			}
			if latest == "" || compareToolVersions(version, latest) > 0 {
				latest = version
			}
		}
	}
	if latest == "" {
		return "", "", fmt.Errorf("npm registry has no latest version for %s", pkg)
	}
	normalized, err := NormalizeToolVersion(latest)
	if err != nil {
		return "", "", fmt.Errorf("npm registry returned an invalid latest version %q for %s", latest, pkg)
	}
	releaseURL := "https://www.npmjs.com/package/" + pkg + "/v/" + normalized
	return normalized, releaseURL, nil
}

type githubReleaseEntry struct {
	TagName    string `json:"tag_name"`
	HTMLURL    string `json:"html_url"`
	Draft      bool   `json:"draft"`
	Prerelease bool   `json:"prerelease"`
}

func (m *VersionManager) latestTerminalRelease(ctx context.Context) (string, string, error) {
	repo := strings.Trim(strings.TrimSpace(m.terminalReleaseRepo), "/")
	if repo == "" {
		return "", "", errors.New("terminal release repository is not configured")
	}
	endpoint := strings.TrimRight(m.githubAPIURL, "/") + "/repos/" + repo + "/releases?per_page=30"
	req, cancel, err := m.newRequest(ctx, http.MethodGet, endpoint)
	if err != nil {
		return "", "", err
	}
	defer cancel()
	req.Header.Set("Accept", "application/vnd.github+json")
	req.Header.Set("User-Agent", "zeta-terminal-version-manager")
	resp, err := m.client.Do(req)
	if err != nil {
		return "", "", fmt.Errorf("checking Zeta Terminal releases: %w", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return "", "", fmt.Errorf("GitHub releases returned %s for %s", resp.Status, repo)
	}
	body, err := io.ReadAll(io.LimitReader(resp.Body, 4<<20))
	if err != nil {
		return "", "", fmt.Errorf("reading Zeta Terminal releases: %w", err)
	}
	var releases []githubReleaseEntry
	if err := json.Unmarshal(body, &releases); err != nil {
		return "", "", fmt.Errorf("parsing Zeta Terminal releases: %w", err)
	}
	for _, release := range releases {
		if release.Draft || release.Prerelease {
			continue
		}
		tag := strings.TrimSpace(release.TagName)
		lower := strings.ToLower(tag)
		if !strings.HasPrefix(lower, "zeta-terminal-") {
			continue
		}
		raw := tag[len("zeta-terminal-"):]
		raw = strings.TrimPrefix(raw, "v")
		version, err := NormalizeToolVersion(raw)
		if err != nil {
			continue
		}
		releaseURL := strings.TrimSpace(release.HTMLURL)
		if releaseURL == "" {
			releaseURL = "https://github.com/" + repo + "/releases/tag/" + tag
		}
		return version, releaseURL, nil
	}
	return "", "", fmt.Errorf("no Zeta Terminal release was found in %s", repo)
}

// Check asks the npm registry (Zeta Code/Zeta IDE) or the GitHub release feed
// (Zeta Terminal) for the latest version. It never installs anything.
func (m *VersionManager) Check(ctx context.Context, tool string) (*ToolUpdateCheck, error) {
	normalized, err := normalizeToolName(tool)
	if err != nil {
		return nil, err
	}
	status := m.toolStatus(ctx, normalized)
	check := &ToolUpdateCheck{
		Tool:           normalized,
		CurrentVersion: status.CurrentVersion,
		CheckedAt:      time.Now().UTC().Format(time.RFC3339),
	}
	switch normalized {
	case ToolTerminal:
		version, releaseURL, err := m.latestTerminalRelease(ctx)
		if err != nil {
			return nil, err
		}
		check.Source = "github"
		check.LatestVersion = version
		check.ReleaseURL = releaseURL
		check.UpdateAvailable = compareToolVersions(version, status.CurrentVersion) > 0
	case ToolZetcode, ToolZetaide:
		version, releaseURL, err := m.latestNPMVersion(ctx, normalized)
		if err != nil {
			return nil, err
		}
		check.Source = "npm"
		check.LatestVersion = version
		check.ReleaseURL = releaseURL
		if status.CurrentVersion != "" {
			check.UpdateAvailable = compareToolVersions(version, status.CurrentVersion) > 0
		}
	}
	return check, nil
}

// TerminalUpdate requires explicit confirmation and returns the official
// release page for the user to download from. It never replaces the running
// Terminal binary and never reports an installation.
func (m *VersionManager) TerminalUpdate(ctx context.Context, confirm bool) (*TerminalUpdateResult, error) {
	if !confirm {
		return nil, errors.New("opening the Zeta Terminal update requires explicit confirmation")
	}
	check, err := m.Check(ctx, ToolTerminal)
	if err != nil {
		return nil, err
	}
	releaseURL := strings.TrimSpace(check.ReleaseURL)
	if releaseURL == "" {
		return nil, errors.New("no Zeta Terminal release URL is available")
	}
	parsed, err := url.Parse(releaseURL)
	if err != nil || parsed.Host == "" || (parsed.Scheme != "https" && parsed.Scheme != "http") {
		return nil, fmt.Errorf("invalid Zeta Terminal release URL %q", releaseURL)
	}
	return &TerminalUpdateResult{
		CurrentVersion:  check.CurrentVersion,
		LatestVersion:   check.LatestVersion,
		UpdateAvailable: check.UpdateAvailable,
		ReleaseURL:      releaseURL,
		Action:          "open-release",
	}, nil
}

// resolveNodePackageScript starts the bundled CLI entrypoint of an npm-managed
// package tree through bun or node, which works on Windows where the npm .cmd
// shim's relative path cannot be resolved after FetchTool moves the tree.
func resolveNodePackageScript(versionDir string) (string, []string, bool) {
	candidates := []string{
		filepath.Join(versionDir, "node_modules", "@linxiraos", "zeta", "dist", "cli.js"),
		filepath.Join(versionDir, "node_modules", "@linxiraos", "zeta", "src", "cli.ts"),
	}
	script := ""
	for _, candidate := range candidates {
		if info, err := os.Stat(candidate); err == nil && info.Mode().IsRegular() {
			script = candidate
			break
		}
	}
	if script == "" {
		return "", nil, false
	}
	for _, runtime := range []string{"bun", "node"} {
		if path, err := exec.LookPath(runtime); err == nil && path != "" {
			return path, []string{script, "acp"}, true
		}
	}
	return "", nil, false
}

// resolveManagedZetcodeACP resolves the managed active Zeta Code binary that
// ResolveAgentACPCommand should launch. ok is false when no valid active
// version exists, so the caller falls back to the bundled CLI or PATH.
func resolveManagedZetcodeACP(root string) (command string, args []string, ok bool, err error) {
	active, found := readActiveManagedTool(root, ToolZetcode)
	if !found {
		return "", nil, false, nil
	}
	// npm's POSIX .bin launcher has no extension (it is a shell script or
	// symlink), while Windows writes a .cmd/.ps1 wrapper. Both point into the
	// managed node_modules tree; resolve the payload through the package tree
	// when the shim's literal path cannot be parsed.
	isNpmBinLauncher := strings.EqualFold(filepath.Base(filepath.Dir(active.BinaryPath)), ".bin")
	if isScriptLauncher(active.BinaryPath) || isNpmBinLauncher {
		if cmd, resolvedArgs, resolveErr := ResolveScriptCommand(active.BinaryPath); resolveErr == nil {
			return cmd, resolvedArgs, true, nil
		}
		if cmd, resolvedArgs, ok := resolveNodePackageScript(active.VersionDir); ok {
			return cmd, resolvedArgs, true, nil
		}
		return "", nil, true, fmt.Errorf("managed Zeta Code launcher %q could not be resolved; reinstall it or set ZETACODE_PATH", active.BinaryPath)
	}
	return active.BinaryPath, []string{"acp"}, true, nil
}

// ActiveManagedToolBinary returns the executable path of the active managed
// version of a tool, when one exists and its binary is valid.
func ActiveManagedToolBinary(tool string) (string, bool) {
	normalized, err := normalizeManagedTool(tool)
	if err != nil {
		return "", false
	}
	active, ok := readActiveManagedTool(ManagedToolsRoot(), normalized)
	if !ok {
		return "", false
	}
	return active.BinaryPath, true
}

// CompareToolVersions compares two dotted versions, returning -1, 0 or 1.
func CompareToolVersions(a, b string) int {
	return compareToolVersions(a, b)
}

func compareToolVersions(a, b string) int {
	parse := func(raw string) ([]int, string) {
		text := strings.TrimSpace(raw)
		text = strings.TrimPrefix(text, "v")
		text = strings.TrimPrefix(text, "V")
		prerelease := ""
		if idx := strings.IndexAny(text, "-+"); idx >= 0 {
			prerelease = text[idx+1:]
			text = text[:idx]
		}
		parts := strings.Split(text, ".")
		nums := make([]int, 0, len(parts))
		for _, part := range parts {
			n := 0
			for _, r := range part {
				if r < '0' || r > '9' {
					break
				}
				n = n*10 + int(r-'0')
			}
			nums = append(nums, n)
		}
		return nums, prerelease
	}
	aNums, aPre := parse(a)
	bNums, bPre := parse(b)
	length := len(aNums)
	if len(bNums) > length {
		length = len(bNums)
	}
	for i := range length {
		av, bv := 0, 0
		if i < len(aNums) {
			av = aNums[i]
		}
		if i < len(bNums) {
			bv = bNums[i]
		}
		if av < bv {
			return -1
		}
		if av > bv {
			return 1
		}
	}
	if aPre == bPre {
		return 0
	}
	if aPre == "" {
		return 1
	}
	if bPre == "" {
		return -1
	}
	if aPre < bPre {
		return -1
	}
	return 1
}
