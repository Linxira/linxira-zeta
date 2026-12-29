// Copyright 2026, Linxira OS
// SPDX-License-Identifier: Apache-2.0

package acp

import (
	"io/fs"
	"os"
	"path/filepath"
	"strings"

	"github.com/wavetermdev/waveterm/pkg/wavebase"
)

// ManagedAgentsRoot is the per-user directory where explicitly installed
// agent components live. Nothing is preinstalled; uninstall removes only this
// managed tree and never touches global npm/user installs.
func ManagedAgentsRoot() string {
	configDir := wavebase.GetWaveConfigDir()
	if configDir == "" {
		return ""
	}
	return filepath.Join(configDir, "acp-agents")
}

// ManagedAgentDir is one managed component directory.
func ManagedAgentDir(agentID string) string {
	root := ManagedAgentsRoot()
	if root == "" || agentID == "" {
		return ""
	}
	return filepath.Join(root, agentID)
}

// FindManagedAgentBinary locates an agent's executable inside its managed
// directory. npm installs place it at the root or node_modules/.bin; official
// installers run with a managed HOME and commonly place it under
// home/.local/bin, home/.<agent>/bin, or %LOCALAPPDATA%/<agent>/bin.
func FindManagedAgentBinary(dir string, entry AgentCatalogEntry) string {
	if strings.TrimSpace(dir) == "" {
		return ""
	}
	binary := strings.TrimSpace(entry.Binary)
	if binary == "" && len(entry.ACPCommand) > 0 {
		binary = entry.ACPCommand[0]
	}
	if binary == "" {
		return ""
	}
	names := executableNames(binary)
	baseDirs := []string{
		dir,
		filepath.Join(dir, "bin"),
		filepath.Join(dir, "node_modules", ".bin"),
		filepath.Join(dir, "home", ".local", "bin"),
		filepath.Join(dir, "home", "bin"),
		filepath.Join(dir, "local", "bin"),
		filepath.Join(dir, "home", ".grok", "bin"),
		filepath.Join(dir, "home", ".minimax-code", "bin"),
		filepath.Join(dir, "home", ".minimax-code"),
		filepath.Join(dir, "home", ".openclaw", "bin"),
		filepath.Join(dir, "home", ".kimi", "bin"),
		filepath.Join(dir, "home", ".hermes", "bin"),
		filepath.Join(dir, "home", "AppData", "Local", "agy", "bin"),
		filepath.Join(dir, "appdata", "Local", "agy", "bin"),
		filepath.Join(dir, "appdata", "Roaming", "npm"),
	}
	for _, base := range baseDirs {
		for _, name := range names {
			candidate := filepath.Join(base, name)
			if info, err := os.Stat(candidate); err == nil && !info.IsDir() {
				return candidate
			}
		}
	}
	// Scripts may choose their own home-local layout. Walk a bounded tree,
	// skipping caches and package payloads except node_modules/.bin.
	want := make(map[string]bool, len(names))
	for _, name := range names {
		want[strings.ToLower(name)] = true
	}
	var found string
	_ = filepath.WalkDir(dir, func(path string, d fs.DirEntry, err error) error {
		if err != nil || found != "" {
			return nil
		}
		if d.IsDir() {
			if path != dir {
				name := strings.ToLower(d.Name())
				if name == ".git" || name == "cache" || name == "webview" || name == "node_modules" {
					// Allow node_modules/.bin only.
					if name != "node_modules" || filepath.Base(filepath.Dir(path)) != "" {
						return filepath.SkipDir
					}
				}
				if depth(dir, path) > 6 {
					return filepath.SkipDir
				}
			}
			return nil
		}
		if want[strings.ToLower(d.Name())] {
			found = path
		}
		return nil
	})
	return found
}

func depth(root, path string) int {
	rel, err := filepath.Rel(root, path)
	if err != nil {
		return 0
	}
	if rel == "." {
		return 0
	}
	return strings.Count(rel, string(filepath.Separator)) + 1
}
