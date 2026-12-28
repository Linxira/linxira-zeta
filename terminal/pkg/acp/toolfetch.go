// Copyright 2026, Linxira OS
// SPDX-License-Identifier: Apache-2.0

package acp

import (
	"archive/tar"
	"compress/gzip"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"io"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"time"

	"github.com/wavetermdev/waveterm/pkg/wavebase"
)

// Thin Terminal (ADR-0186 amendment / ADR-0215): the host binary bundles only
// itself. Companion CLIs (zetacode, zetaide) are fetched on explicit user
// request from GitHub Release or npm, verified, and atomically installed into
// a managed per-user directory. A failed fetch leaves no half-installed tree.

type ToolFetchSource string

const (
	ToolSourceGitHub ToolFetchSource = "github"
	ToolSourceNPM    ToolFetchSource = "npm"
	ToolZetcode                      = "zetacode"
	ToolZetaide                      = "zetaide"
)

type ToolFetchOptions struct {
	Tool        string
	Version     string
	Source      ToolFetchSource
	DestDir     string
	AssetURL    string
	SHA256      string
	NPMRegistry string
	Client      *http.Client
	RunNpm      func(ctx context.Context, staging string, spec string, registry string) error
	Verify      func(ctx context.Context, binary string, version string) error
	Extractor   func(archive string, staging string) error
}

type ToolInstallRecord struct {
	Tool        string `json:"tool"`
	Version     string `json:"version"`
	Source      string `json:"source"`
	BinaryPath  string `json:"binarypath"`
	InstalledAt string `json:"installedat"`
	SHA256      string `json:"sha256,omitempty"`
}

// ManagedToolsRoot is where self-fetched zetacode/zetaide binaries live.
func ManagedToolsRoot() string {
	configDir := wavebase.GetWaveConfigDir()
	if configDir == "" {
		return ""
	}
	return filepath.Join(configDir, "tools")
}

func toolPackageName(tool string) (string, error) {
	switch strings.ToLower(tool) {
	case ToolZetcode:
		return "@linxiraos/zeta", nil
	case ToolZetaide:
		return "@linxiraos/ide", nil
	default:
		return "", fmt.Errorf("unsupported tool %q (expected zetacode or zetaide)", tool)
	}
}

func defaultToolAssetName(tool string) string {
	goos := runtime.GOOS
	if goos == "windows" {
		goos = "windows"
	}
	goarch := runtime.GOARCH
	if goarch == "amd64" {
		goarch = "x64"
	}
	if goos == "windows" {
		return fmt.Sprintf("%s-%s-%s.zip", tool, goos, goarch)
	}
	return fmt.Sprintf("%s-%s-%s.tar.gz", tool, goos, goarch)
}

func validateFetchedBinary(ctx context.Context, binary string, version string) error {
	cmd := exec.CommandContext(ctx, binary, "--version")
	output, err := cmd.CombinedOutput()
	if err != nil {
		return fmt.Errorf("verifying %s --version: %w (%s)", binary, err, strings.TrimSpace(string(output)))
	}
	normalized := strings.TrimSpace(string(output))
	if version != "" && !strings.Contains(normalized, strings.TrimPrefix(version, "v")) {
		return fmt.Errorf("binary %s reported %q, expected version %s", binary, normalized, version)
	}
	return nil
}

func npmInstallArgs(staging string, spec string, registry string) []string {
	normalizedRegistry := normalizeNPMRegistryURL(registry)
	if normalizedRegistry == "" {
		normalizedRegistry = DefaultNPMRegistryURL
	}
	return []string{
		"install", "--prefix", staging, "--no-save", "--no-audit", "--no-fund",
		"--registry=" + normalizedRegistry, spec,
	}
}

func runNpmInstallManaged(ctx context.Context, staging string, spec string, registry string) error {
	npmName := "npm"
	if runtime.GOOS == "windows" {
		npmName = "npm.cmd"
	}
	path, err := exec.LookPath(npmName)
	if err != nil {
		return fmt.Errorf("npm is required to fetch %s: %w", spec, err)
	}
	cmd := exec.CommandContext(ctx, path, npmInstallArgs(staging, spec, registry)...)
	// npm is a console program; never flash a window when Terminal is a GUI
	// process. The child inherits the environment, so HTTPS_PROXY/HTTP_PROXY
	// and other standard npm settings are respected.
	cmd.SysProcAttr = processSysProcAttr()
	if output, err := cmd.CombinedOutput(); err != nil {
		detail := strings.TrimSpace(string(output))
		if len(detail) > 4096 {
			detail = detail[:4096] + "..."
		}
		return fmt.Errorf("npm install %s failed: %w: %s", spec, err, detail)
	}
	return nil
}

func extractTarGz(archive string, staging string) error {
	file, err := os.Open(archive)
	if err != nil {
		return err
	}
	defer file.Close()
	gz, err := gzip.NewReader(file)
	if err != nil {
		return err
	}
	defer gz.Close()
	reader := tar.NewReader(gz)
	for {
		header, err := reader.Next()
		if err == io.EOF {
			return nil
		}
		if err != nil {
			return err
		}
		clean := filepath.Clean(header.Name)
		if clean == "." || strings.HasPrefix(clean, "..") || filepath.IsAbs(clean) {
			return fmt.Errorf("unsafe archive member %q", header.Name)
		}
		target := filepath.Join(staging, clean)
		if !strings.HasPrefix(filepath.Clean(target)+string(os.PathSeparator), filepath.Clean(staging)+string(os.PathSeparator)) && filepath.Clean(target) != filepath.Clean(staging) {
			return fmt.Errorf("archive member escapes staging dir: %q", header.Name)
		}
		switch header.Typeflag {
		case tar.TypeDir:
			if err := os.MkdirAll(target, os.FileMode(header.Mode)&0o755); err != nil {
				return err
			}
		case tar.TypeReg:
			if err := os.MkdirAll(filepath.Dir(target), 0o755); err != nil {
				return err
			}
			out, err := os.OpenFile(target, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, os.FileMode(header.Mode)&0o755)
			if err != nil {
				return err
			}
			_, copyErr := io.Copy(out, reader)
			closeErr := out.Close()
			if copyErr != nil {
				return copyErr
			}
			if closeErr != nil {
				return closeErr
			}
		case tar.TypeSymlink:
			// Symlinks in release archives are resolved only when they stay inside staging.
			linkTarget := filepath.Clean(filepath.Join(filepath.Dir(target), header.Linkname))
			if !strings.HasPrefix(linkTarget, filepath.Clean(staging)+string(os.PathSeparator)) {
				continue
			}
			_ = os.Symlink(header.Linkname, target)
		}
	}
}

func findFetchedBinary(staging string, tool string, version string) string {
	names := []string{tool}
	if runtime.GOOS == "windows" {
		names = []string{tool + ".exe", tool + ".cmd", tool}
	}
	candidates := []string{
		filepath.Join(staging, tool, version, tool),
		filepath.Join(staging, "bin"),
		filepath.Join(staging, "node_modules", ".bin"),
		filepath.Join(staging, "node_modules", "@linxiraos", tool),
		staging,
	}
	for _, dir := range candidates {
		for _, name := range names {
			path := filepath.Join(dir, name)
			if info, err := os.Stat(path); err == nil && !info.IsDir() {
				return path
			}
		}
	}
	return ""
}

// FetchTool performs an explicit, atomic install of zetacode or zetaide. It
// validates source/version/platform, stages in a sibling temp dir, verifies
// the resulting binary, then atomically moves it into DestDir. Any failure
// removes the staging tree and preserves the previous installation.
func FetchTool(ctx context.Context, opts ToolFetchOptions) (*ToolInstallRecord, error) {
	tool := strings.ToLower(strings.TrimSpace(opts.Tool))
	packageName, err := toolPackageName(tool)
	if err != nil {
		return nil, err
	}
	version := strings.TrimSpace(opts.Version)
	if version == "" {
		return nil, fmt.Errorf("version is required for %s fetch", tool)
	}
	normalizedVersion, err := NormalizeToolVersion(version)
	if err != nil {
		return nil, fmt.Errorf("%s fetch: %w", tool, err)
	}
	version = normalizedVersion
	source := opts.Source
	if source == "" {
		source = ToolSourceGitHub
	}
	if source != ToolSourceGitHub && source != ToolSourceNPM {
		return nil, fmt.Errorf("unsupported fetch source %q (expected github or npm)", source)
	}
	destDir := opts.DestDir
	if destDir == "" {
		destDir = filepath.Join(ManagedToolsRoot(), tool, version)
	}
	if destDir == "" {
		return nil, fmt.Errorf("destination directory is required")
	}
	parent := filepath.Dir(destDir)
	if err := os.MkdirAll(parent, 0o755); err != nil {
		return nil, fmt.Errorf("creating tools directory: %w", err)
	}
	staging, err := os.MkdirTemp(parent, "."+tool+"-staging-")
	if err != nil {
		return nil, fmt.Errorf("creating staging directory: %w", err)
	}
	defer func() {
		if staging != "" {
			_ = os.RemoveAll(staging)
		}
	}()
	verify := opts.Verify
	if verify == nil {
		verify = validateFetchedBinary
	}
	switch source {
	case ToolSourceNPM:
		registry := strings.TrimSpace(opts.NPMRegistry)
		if registry == "" {
			registry = DefaultNPMRegistryURL
		}
		normalizedRegistry := normalizeNPMRegistryURL(registry)
		if normalizedRegistry == "" {
			return nil, fmt.Errorf("invalid npm registry %q", registry)
		}
		runNpm := opts.RunNpm
		if runNpm == nil {
			runNpm = runNpmInstallManaged
		}
		if err := runNpm(ctx, staging, packageName+"@"+version, normalizedRegistry); err != nil {
			return nil, err
		}
	case ToolSourceGitHub:
		assetURL := opts.AssetURL
		if assetURL == "" {
			repo := strings.TrimSpace(os.Getenv("ZETACODE_RELEASE_REPO"))
			if repo == "" {
				repo = "Linxira/linxira-zeta"
			}
			tag := strings.TrimPrefix(version, "v")
			assetURL = fmt.Sprintf("https://github.com/%s/releases/download/v%s/%s", repo, tag, defaultToolAssetName(tool))
		}
		httpClient := opts.Client
		if httpClient == nil {
			httpClient = &http.Client{Timeout: 2 * time.Minute}
		}
		if err := downloadReleaseAsset(ctx, httpClient, assetURL, staging, opts.SHA256); err != nil {
			return nil, err
		}
		archive := filepath.Join(staging, filepath.Base(assetURL))
		extract := opts.Extractor
		if extract == nil {
			extract = func(archive string, target string) error {
				if strings.HasSuffix(strings.ToLower(archive), ".tar.gz") || strings.HasSuffix(strings.ToLower(archive), ".tgz") {
					return extractTarGz(archive, target)
				}
				return fmt.Errorf("cannot extract %s: unsupported archive format", filepath.Base(archive))
			}
		}
		if err := extract(archive, staging); err != nil {
			return nil, err
		}
	}
	binary := findFetchedBinary(staging, tool, version)
	if binary == "" {
		return nil, fmt.Errorf("%s@%s fetch did not produce a %s binary; rolled back", packageName, version, tool)
	}
	if err := verify(ctx, binary, version); err != nil {
		return nil, fmt.Errorf("%s@%s verification failed: %w; rolled back", packageName, version, err)
	}
	var finalBinary string
	if source == ToolSourceNPM {
		// npm installs are a package tree (.bin shim plus node_modules payload).
		// Copy the verified launcher to the tree root and promote the whole tree
		// atomically so the shim's relative paths still resolve after staging is
		// removed.
		base := filepath.Base(binary)
		stagedRootBinary := filepath.Join(staging, base)
		if filepath.Clean(binary) != filepath.Clean(stagedRootBinary) {
			if err := copyFile(binary, stagedRootBinary); err != nil {
				return nil, fmt.Errorf("staging %s binary: %w", tool, err)
			}
		}
		if err := promoteStagedTree(staging, destDir); err != nil {
			return nil, fmt.Errorf("activating %s: %w", tool, err)
		}
		staging = ""
		finalBinary = filepath.Join(destDir, base)
	} else {
		finalBinary = filepath.Join(destDir, filepath.Base(binary))
		if err := os.MkdirAll(destDir, 0o755); err != nil {
			return nil, fmt.Errorf("creating tool destination: %w", err)
		}
		// Copy binary into destination temp then rename atomically; keep staging
		// cleanup on any failure.
		tmpTarget := finalBinary + fmt.Sprintf(".tmp-%d", time.Now().UnixNano())
		if err := copyFile(binary, tmpTarget); err != nil {
			return nil, fmt.Errorf("staging %s binary: %w", tool, err)
		}
		if err := os.Rename(tmpTarget, finalBinary); err != nil {
			_ = os.Remove(tmpTarget)
			return nil, fmt.Errorf("activating %s binary: %w", tool, err)
		}
	}
	record := &ToolInstallRecord{
		Tool:        tool,
		Version:     version,
		Source:      string(source),
		BinaryPath:  finalBinary,
		InstalledAt: time.Now().UTC().Format(time.RFC3339),
	}
	if opts.SHA256 != "" {
		record.SHA256 = opts.SHA256
	}
	return record, nil
}

// promoteStagedTree atomically replaces destDir with staging. A previous
// installation is moved aside first and restored when the swap fails, so a
// failed npm fetch never leaves a half-installed tree.
func promoteStagedTree(staging string, destDir string) error {
	parent := filepath.Dir(destDir)
	if err := os.MkdirAll(parent, 0o755); err != nil {
		return fmt.Errorf("creating tools directory: %w", err)
	}
	backup := filepath.Join(parent, "."+filepath.Base(destDir)+".backup-"+fmt.Sprintf("%d", time.Now().UnixNano()))
	hadDest := false
	if _, err := os.Stat(destDir); err == nil {
		if err := os.Rename(destDir, backup); err != nil {
			return fmt.Errorf("backing up previous installation: %w", err)
		}
		hadDest = true
	} else if !os.IsNotExist(err) {
		return fmt.Errorf("checking previous installation: %w", err)
	}
	if err := os.Rename(staging, destDir); err != nil {
		if hadDest {
			_ = os.Rename(backup, destDir)
		}
		return err
	}
	if hadDest {
		_ = os.RemoveAll(backup)
	}
	return nil
}

func copyFile(source string, target string) error {
	in, err := os.Open(source)
	if err != nil {
		return err
	}
	defer in.Close()
	info, err := in.Stat()
	if err != nil {
		return err
	}
	out, err := os.OpenFile(target, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, info.Mode()&0o755)
	if err != nil {
		return err
	}
	if _, err := io.Copy(out, in); err != nil {
		_ = out.Close()
		return err
	}
	return out.Close()
}

func downloadReleaseAsset(ctx context.Context, client *http.Client, url string, staging string, expectedSHA256 string) error {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
	if err != nil {
		return err
	}
	resp, err := client.Do(req)
	if err != nil {
		return fmt.Errorf("downloading %s: %w", url, err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return fmt.Errorf("downloading %s: HTTP %s", url, resp.Status)
	}
	target := filepath.Join(staging, filepath.Base(req.URL.Path))
	out, err := os.Create(target)
	if err != nil {
		return err
	}
	hasher := sha256.New()
	_, copyErr := io.Copy(io.MultiWriter(out, hasher), resp.Body)
	closeErr := out.Close()
	if copyErr != nil {
		return copyErr
	}
	if closeErr != nil {
		return closeErr
	}
	if expectedSHA256 != "" {
		got := hex.EncodeToString(hasher.Sum(nil))
		if !strings.EqualFold(got, strings.TrimPrefix(expectedSHA256, "sha256:")) {
			return fmt.Errorf("checksum mismatch for %s: got %s, expected %s", filepath.Base(target), got, expectedSHA256)
		}
	}
	return nil
}
