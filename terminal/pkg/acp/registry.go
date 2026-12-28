// Copyright 2026, Linxira OS
// SPDX-License-Identifier: Apache-2.0

package acp

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/url"
	"os"
	"os/exec"
	"runtime"
	"strings"
	"time"
)

const (
	// NPMRegistryEnvVar explicitly overrides npm registry resolution for
	// Terminal's managed tool checks and installs.
	NPMRegistryEnvVar = "ZETA_TERMINAL_NPM_REGISTRY"
	// LinxiraNPMRegistryEnvVar is the system-wide npm mirror preference that
	// Linxira OS's linxira-config records in /etc/profile.d/linxira-env.sh.
	LinxiraNPMRegistryEnvVar = "LINXIRA_NPM_REGISTRY"

	defaultNPMRegistryConfigTimeout = 3 * time.Second
)

// LinxiraConfigRunner runs one read-only linxira-config query. Tests inject a
// fake; production executes the binary without a visible console window and
// with the inherited environment (so HTTPS_PROXY/HTTP_PROXY are respected).
type LinxiraConfigRunner func(ctx context.Context, args ...string) ([]byte, error)

func defaultLinxiraConfigRunner(ctx context.Context, args ...string) ([]byte, error) {
	if runtime.GOOS != "linux" {
		return nil, errors.New("linxira-config is only queried on Linux")
	}
	path, err := exec.LookPath("linxira-config")
	if err != nil {
		return nil, err
	}
	cmd := exec.CommandContext(ctx, path, args...)
	cmd.SysProcAttr = processSysProcAttr()
	return cmd.Output()
}

// normalizeNPMRegistryURL returns a canonical http(s) registry URL without a
// trailing slash, or "" when raw is not a usable registry URL.
func normalizeNPMRegistryURL(raw string) string {
	value := strings.TrimSpace(raw)
	value = strings.Trim(value, "\"'")
	if value == "" {
		return ""
	}
	parsed, err := url.Parse(value)
	if err != nil || parsed.Host == "" || (parsed.Scheme != "https" && parsed.Scheme != "http") {
		return ""
	}
	if parsed.RawQuery != "" || parsed.Fragment != "" {
		return ""
	}
	parsed.Path = strings.TrimRight(parsed.Path, "/")
	parsed.RawPath = ""
	return strings.TrimRight(parsed.String(), "/")
}

// ProbeLinxiraNPMRegistry reads the Linxira OS npm mirror selection through
// only the read-only linxira-config interfaces:
//
//   - linxira-config env get LINXIRA_NPM_REGISTRY --json
//   - linxira-config mirror npm list --json
//
// It never calls mirror set/reset/unset, never writes /etc, and never uses
// sudo/pkexec. When no system selection is configured it returns an error so
// the caller can fall back to the user's npm config and then the official
// registry.
func ProbeLinxiraNPMRegistry(ctx context.Context, run LinxiraConfigRunner) (string, error) {
	if ctx == nil {
		ctx = context.Background()
	}
	if run == nil {
		run = defaultLinxiraConfigRunner
	}
	if out, err := run(ctx, "env", "get", LinxiraNPMRegistryEnvVar, "--json"); err == nil {
		var payload struct {
			Key   string `json:"key"`
			Value string `json:"value"`
		}
		if json.Unmarshal(out, &payload) == nil {
			if value := normalizeNPMRegistryURL(payload.Value); value != "" {
				return value, nil
			}
		}
	}
	if out, err := run(ctx, "mirror", "npm", "list", "--json"); err == nil {
		var payload struct {
			Type    string          `json:"type"`
			Current json.RawMessage `json:"current"`
			Sources []struct {
				ID   string `json:"id"`
				Name string `json:"name"`
				URL  string `json:"url"`
			} `json:"sources"`
		}
		if json.Unmarshal(out, &payload) == nil {
			current := strings.TrimSpace(string(payload.Current))
			if current != "" && current != "null" {
				var urlText string
				if json.Unmarshal(payload.Current, &urlText) == nil {
					if value := normalizeNPMRegistryURL(urlText); value != "" {
						return value, nil
					}
					// Some linxira-config versions report the selected source
					// id/name instead of its URL; resolve it from the same
					// read-only response.
					for _, source := range payload.Sources {
						if strings.EqualFold(urlText, source.ID) || strings.EqualFold(urlText, source.Name) {
							if value := normalizeNPMRegistryURL(source.URL); value != "" {
								return value, nil
							}
						}
					}
				}
			}
		}
	}
	return "", errors.New("no Linxira OS npm mirror is configured")
}

// NPMRegistryOptions injects every external dependency of npm registry
// resolution.
type NPMRegistryOptions struct {
	// Explicit is a caller-supplied override (for example a test server).
	Explicit string
	// Getenv reads ZETA_TERMINAL_NPM_REGISTRY and LINXIRA_NPM_REGISTRY.
	Getenv func(string) string
	// DistroRegistry is the clean seam for a read-only Linxira OS mirror
	// helper. Production uses ProbeLinxiraNPMRegistry; tests can inject fakes.
	DistroRegistry func(ctx context.Context) (string, error)
	// NPMConfigRegistry runs the user's npm config (npm config get registry).
	NPMConfigRegistry func(ctx context.Context) (string, error)
	// Timeout bounds both the distro probe and npm config command.
	Timeout time.Duration
	// Default is the final fallback; empty means DefaultNPMRegistryURL.
	Default string
}

// ResolveNPMRegistry returns the normalized npm registry URL to use.
//
// Precedence: explicit option, ZETA_TERMINAL_NPM_REGISTRY, the Linxira OS
// system selection (LINXIRA_NPM_REGISTRY or the read-only linxira-config
// probe), npm config get registry (bounded by Timeout), then
// https://registry.npmjs.org. No third-party mirror is hardcoded.
func ResolveNPMRegistry(ctx context.Context, opts NPMRegistryOptions) string {
	if ctx == nil {
		ctx = context.Background()
	}
	if value := normalizeNPMRegistryURL(opts.Explicit); value != "" {
		return value
	}
	getenv := opts.Getenv
	if getenv == nil {
		getenv = os.Getenv
	}
	if value := normalizeNPMRegistryURL(getenv(NPMRegistryEnvVar)); value != "" {
		return value
	}
	if value := normalizeNPMRegistryURL(getenv(LinxiraNPMRegistryEnvVar)); value != "" {
		return value
	}
	timeout := opts.Timeout
	if timeout <= 0 {
		timeout = defaultNPMRegistryConfigTimeout
	}
	probe := func(fn func(context.Context) (string, error)) string {
		if fn == nil {
			return ""
		}
		probeCtx, cancel := context.WithTimeout(ctx, timeout)
		defer cancel()
		value, err := fn(probeCtx)
		if err != nil {
			return ""
		}
		return normalizeNPMRegistryURL(value)
	}
	if value := probe(opts.DistroRegistry); value != "" {
		return value
	}
	if value := probe(opts.NPMConfigRegistry); value != "" {
		return value
	}
	if value := normalizeNPMRegistryURL(opts.Default); value != "" {
		return value
	}
	return DefaultNPMRegistryURL
}

func defaultNPMConfigRegistry(ctx context.Context) (string, error) {
	npmName := "npm"
	if runtime.GOOS == "windows" {
		npmName = "npm.cmd"
	}
	path, err := exec.LookPath(npmName)
	if err != nil {
		return "", err
	}
	cmd := exec.CommandContext(ctx, path, "config", "get", "registry")
	cmd.SysProcAttr = processSysProcAttr()
	out, err := cmd.Output()
	if err != nil {
		return "", fmt.Errorf("npm config get registry: %w", err)
	}
	return strings.TrimSpace(string(out)), nil
}
