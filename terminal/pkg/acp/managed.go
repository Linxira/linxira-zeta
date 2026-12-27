// Copyright 2026, Linxira OS
// SPDX-License-Identifier: Apache-2.0

package acp

import (
	"path/filepath"

	"github.com/wavetermdev/waveterm/pkg/wavebase"
)

// ManagedAgentsRoot is the per-user directory where explicitly installed ACP
// npm components live. Nothing is preinstalled; uninstall removes only this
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
