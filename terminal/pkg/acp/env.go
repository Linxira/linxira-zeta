// Copyright 2026, Linxira OS
// SPDX-License-Identifier: Apache-2.0

package acp

import (
	"fmt"
	"os"
	"regexp"
	"runtime"
	"sort"
	"strings"
)

var envVarNamePattern = regexp.MustCompile(`^[A-Za-z_][A-Za-z0-9_]*$`)

// SecretLookup resolves an encrypted secretstore entry by name.
type SecretLookup func(name string) (string, bool, error)

// BuildPrivateAgentEnv returns exactly the environment an agent launch needs:
// catalog env references resolved from secretstore plus explicit extra entries.
// It never returns os.Environ(); ambient variables cannot leak into a child.
func BuildPrivateAgentEnv(refs []AgentEnvRef, lookup SecretLookup, extra map[string]string) ([]string, error) {
	env := make(map[string]string)
	for _, ref := range refs {
		if ref.EnvVar == "" || !envVarNamePattern.MatchString(ref.EnvVar) {
			return nil, fmt.Errorf("invalid env var name %q", ref.EnvVar)
		}
		if ref.SecretName == "" || !envVarNamePattern.MatchString(ref.SecretName) {
			return nil, fmt.Errorf("invalid secret name %q for %s", ref.SecretName, ref.EnvVar)
		}
		if lookup == nil {
			if ref.Optional {
				continue
			}
			return nil, fmt.Errorf("secret %s is required for %s but no secretstore is available", ref.SecretName, ref.EnvVar)
		}
		value, ok, err := lookup(ref.SecretName)
		if err != nil {
			return nil, fmt.Errorf("reading secret %s: %w", ref.SecretName, err)
		}
		if !ok || value == "" {
			if ref.Optional {
				continue
			}
			return nil, fmt.Errorf("secret %s is required for %s; add it in Settings → Secrets", ref.SecretName, ref.EnvVar)
		}
		env[ref.EnvVar] = value
	}
	for key, value := range extra {
		if !envVarNamePattern.MatchString(key) {
			return nil, fmt.Errorf("invalid extra env var name %q", key)
		}
		env[key] = value
	}
	// Windows process creation/CRT initialization needs the system root; it is
	// fixed system metadata, never the full ambient environment.
	if runtime.GOOS == "windows" {
		for _, key := range []string{"SystemRoot", "WINDIR"} {
			if _, ok := env[key]; ok {
				continue
			}
			if value := os.Getenv(key); value != "" {
				env[key] = value
			}
		}
	}
	keys := make([]string, 0, len(env))
	for key := range env {
		keys = append(keys, key)
	}
	sort.Strings(keys)
	result := make([]string, 0, len(keys))
	for _, key := range keys {
		value := strings.TrimRight(env[key], "\r\n")
		result = append(result, key+"="+value)
	}
	return result, nil
}

// HasInjectedEnv reports whether env contains any entry beyond the fixed
// Windows system metadata (SystemRoot/WINDIR). Such entries are process
// scaffolding, not credentials.
func HasInjectedEnv(env []string) bool {
	for _, item := range env {
		key, _, ok := strings.Cut(item, "=")
		if !ok {
			continue
		}
		if runtime.GOOS == "windows" && (strings.EqualFold(key, "SystemRoot") || strings.EqualFold(key, "WINDIR")) {
			continue
		}
		return true
	}
	return false
}
