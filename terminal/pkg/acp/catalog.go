// Copyright 2026, Linxira OS
// SPDX-License-Identifier: Apache-2.0

package acp

import (
	"encoding/json"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"sort"
	"strings"

	"github.com/wavetermdev/waveterm/pkg/wavebase"
)

// AgentEnvRef maps one private environment variable to an existing encrypted
// secretstore entry. The agent process receives only the resolved private env;
// ambient os.Environ is never forwarded.
type AgentEnvRef struct {
	EnvVar     string `json:"envVar"`
	SecretName string `json:"secretName"`
	Optional   bool   `json:"optional,omitempty"`
}

// AgentCatalogEntry is one row in agents.json. ACPCommand is the explicit
// executable + args (never an implicit npx invocation).
type AgentCatalogEntry struct {
	ID                string        `json:"id"`
	Name              string        `json:"name"`
	Tier              string        `json:"tier,omitempty"`
	Description       string        `json:"description,omitempty"`
	ACPCommand        []string      `json:"acpCommand"`
	AuthMethods       []string      `json:"authMethods,omitempty"`
	DefaultAuthMethod string        `json:"defaultAuthMethod,omitempty"`
	Models            []string      `json:"models,omitempty"`
	Platforms         []string      `json:"platforms,omitempty"`
	EnvRefs           []AgentEnvRef `json:"envRefs,omitempty"`
	InstallPackage    string        `json:"installPackage,omitempty"`
	InstallVersion    string        `json:"installVersion,omitempty"`
	Binary            string        `json:"binary,omitempty"`
	PathEnv           string        `json:"pathEnv,omitempty"`
	// Installed is computed after loading: a managed npm component exists
	// under ManagedAgentsRoot for this agent. It is never read from agents.json.
	Installed bool `json:"installed,omitempty"`
}

// DefaultAgentCatalog is the catalog used when no agents.json overrides it.
// ORCA and CC Switch are host managers, not ACP agents, and never appear here.
func DefaultAgentCatalog() []AgentCatalogEntry {
	all := []string{"linux", "win32", "darwin"}
	return []AgentCatalogEntry{
		{
			ID:          "zetacode",
			Name:        "Zeta Code",
			Tier:        "bundled",
			Description: "Zeta's own ACP agent (bundled CLI or self-fetched binary)",
			ACPCommand:  []string{"zetacode", "acp"},
			AuthMethods: []string{"agent"},
			Platforms:   all,
			Binary:      "zetacode",
			PathEnv:     "ZETACODE_PATH",
		},
		{
			ID:                "codex",
			Name:              "Codex",
			Tier:              "first-class-acp",
			Description:       "OpenAI Codex via its ACP adapter",
			ACPCommand:        []string{"codex-acp"},
			AuthMethods:       []string{"chatgpt", "codex-login", "agent"},
			DefaultAuthMethod: "chatgpt",
			Models:            []string{"openai/gpt-5.1-codex", "openai-codex/gpt-5.1-codex"},
			Platforms:         all,
			EnvRefs:           []AgentEnvRef{{EnvVar: "OPENAI_API_KEY", SecretName: "EXTERNAL_CODEX_API_KEY", Optional: true}},
			InstallPackage:    "@agentclientprotocol/codex-acp",
			InstallVersion:    "2.18.0",
			Binary:            "codex-acp",
			PathEnv:           "ZETACODE_EXTERNAL_AGENT_CODEX_PATH",
		},
		{
			ID:                "claude",
			Name:              "Claude",
			Tier:              "first-class-acp",
			Description:       "Anthropic Claude via its ACP adapter",
			ACPCommand:        []string{"claude-agent-acp"},
			AuthMethods:       []string{"claude-login", "anthropic-api-key", "agent"},
			DefaultAuthMethod: "claude-login",
			Models:            []string{"anthropic/claude-sonnet-4-5"},
			Platforms:         all,
			EnvRefs:           []AgentEnvRef{{EnvVar: "ANTHROPIC_API_KEY", SecretName: "EXTERNAL_CLAUDE_API_KEY", Optional: true}},
			InstallPackage:    "@agentclientprotocol/claude-agent-acp",
			InstallVersion:    "0.119.2",
			Binary:            "claude-agent-acp",
			PathEnv:           "ZETACODE_EXTERNAL_AGENT_CLAUDE_PATH",
		},
		{
			ID:          "opencode",
			Name:        "OpenCode",
			Tier:        "first-class-acp",
			Description: "OpenCode's built-in ACP server",
			ACPCommand:  []string{"opencode", "acp"},
			AuthMethods: []string{"opencode", "agent"},
			Models:      []string{"opencode/kimi-k2", "openai/gpt-5", "anthropic/claude-sonnet-4-5"},
			Platforms:   all,
			Binary:      "opencode",
			PathEnv:     "ZETACODE_EXTERNAL_AGENT_OPENCODE_PATH",
		},
		{
			ID:                "antigravity",
			Name:              "Antigravity",
			Tier:              "first-class-acp",
			Description:       "Google Antigravity CLI over ACP",
			ACPCommand:        []string{"antigravity", "acp"},
			AuthMethods:       []string{"google-login", "antigravity", "agent"},
			DefaultAuthMethod: "google-login",
			Models:            []string{"google/gemini-2.5-pro"},
			Platforms:         all,
			EnvRefs:           []AgentEnvRef{{EnvVar: "GEMINI_API_KEY", SecretName: "EXTERNAL_ANTIGRAVITY_API_KEY", Optional: true}},
			Binary:            "antigravity",
			PathEnv:           "ZETACODE_EXTERNAL_AGENT_ANTIGRAVITY_PATH",
		},
		{
			ID:          "omp",
			Name:        "OMP",
			Tier:        "optional-first-class-acp",
			Description: "Oh My Pi optional first-class ACP agent",
			ACPCommand:  []string{"omp", "acp"},
			AuthMethods: []string{"agent"},
			Platforms:   all,
			Binary:      "omp",
			PathEnv:     "ZETACODE_EXTERNAL_AGENT_OMP_PATH",
		},
		{
			ID:             "pi",
			Name:           "Pi",
			Tier:           "adapter-limited",
			Description:    "Pi through the pi-acp adapter (limited surface)",
			ACPCommand:     []string{"pi-acp"},
			AuthMethods:    []string{"agent"},
			Platforms:      all,
			InstallPackage: "pi-acp",
			InstallVersion: "0.0.36",
			Binary:         "pi-acp",
			PathEnv:        "ZETACODE_EXTERNAL_AGENT_PI_PATH",
		},
		{
			ID:          "deepseek-harness",
			Name:        "DeepSeek Harness",
			Tier:        "adapter-limited",
			Description: "DeepSeek Harness through its ACP adapter (limited surface)",
			ACPCommand:  []string{"deepseek-harness", "acp"},
			AuthMethods: []string{"agent"},
			Platforms:   all,
			EnvRefs:     []AgentEnvRef{{EnvVar: "DEEPSEEK_API_KEY", SecretName: "EXTERNAL_DEEPSEEK_API_KEY", Optional: true}},
			Binary:      "deepseek-harness",
			PathEnv:     "ZETACODE_EXTERNAL_AGENT_DEEPSEEK_HARNESS_PATH",
		},
		{
			ID:             "gemini-cli",
			Name:           "Gemini CLI",
			Tier:           "adapter-limited",
			Description:    "Gemini CLI experimental ACP mode (limited surface)",
			ACPCommand:     []string{"gemini", "--experimental-acp"},
			AuthMethods:    []string{"oauth-personal", "gemini-api-key", "agent"},
			Platforms:      all,
			EnvRefs:        []AgentEnvRef{{EnvVar: "GEMINI_API_KEY", SecretName: "EXTERNAL_GEMINI_API_KEY", Optional: true}},
			InstallPackage: "@google/gemini-cli",
			InstallVersion: "0.74.1",
			Binary:         "gemini",
			PathEnv:        "ZETACODE_EXTERNAL_AGENT_GEMINI_CLI_PATH",
		},
	}
}

func currentPlatform() string {
	switch runtime.GOOS {
	case "windows":
		return "win32"
	case "darwin":
		return "darwin"
	default:
		return "linux"
	}
}

func agentSupportsCurrentPlatform(entry AgentCatalogEntry) bool {
	if len(entry.Platforms) == 0 {
		return true
	}
	platform := currentPlatform()
	for _, candidate := range entry.Platforms {
		if strings.EqualFold(candidate, platform) || strings.EqualFold(candidate, runtime.GOOS) {
			return true
		}
	}
	return false
}

func isImplicitRunner(command string) bool {
	base := strings.ToLower(filepath.Base(command))
	base = strings.TrimSuffix(base, filepath.Ext(base))
	switch base {
	case "npx", "pnpx", "bunx", "yarn", "pnpm":
		return true
	}
	return false
}

func validateCatalogEntry(entry AgentCatalogEntry) error {
	if strings.TrimSpace(entry.ID) == "" {
		return fmt.Errorf("agents.json: entry id is required")
	}
	if len(entry.ACPCommand) == 0 || strings.TrimSpace(entry.ACPCommand[0]) == "" {
		return fmt.Errorf("agents.json: agent %q requires a non-empty acpCommand", entry.ID)
	}
	if isImplicitRunner(entry.ACPCommand[0]) {
		return fmt.Errorf("agents.json: agent %q may not use implicit package runner %q", entry.ID, entry.ACPCommand[0])
	}
	return nil
}

func catalogFilePath() string {
	if override := strings.TrimSpace(os.Getenv("ZETACODE_AGENTS_JSON")); override != "" {
		return override
	}
	configDir := wavebase.GetWaveConfigDir()
	if configDir == "" {
		return ""
	}
	return filepath.Join(configDir, "agents.json")
}

// LoadAgentCatalog reads agents.json (override path when given, else the Wave
// config dir), merges it over the default catalog by id, and validates every
// entry. A missing file returns the defaults.
func LoadAgentCatalog(path ...string) ([]AgentCatalogEntry, error) {
	catalogPath := ""
	if len(path) > 0 {
		catalogPath = path[0]
	} else {
		catalogPath = catalogFilePath()
	}
	entries := DefaultAgentCatalog()
	byID := make(map[string]int, len(entries))
	for i, entry := range entries {
		byID[entry.ID] = i
	}
	if catalogPath != "" {
		data, err := os.ReadFile(catalogPath)
		if err != nil {
			if !os.IsNotExist(err) {
				return nil, fmt.Errorf("reading %s: %w", catalogPath, err)
			}
		} else {
			var configured struct {
				Agents []AgentCatalogEntry `json:"agents"`
			}
			if err := json.Unmarshal(data, &configured); err != nil {
				return nil, fmt.Errorf("parsing %s: %w", catalogPath, err)
			}
			for _, entry := range configured.Agents {
				if index, ok := byID[entry.ID]; ok {
					merged := entries[index]
					if entry.Name != "" {
						merged.Name = entry.Name
					}
					if entry.Description != "" {
						merged.Description = entry.Description
					}
					if len(entry.ACPCommand) > 0 {
						merged.ACPCommand = entry.ACPCommand
					}
					if len(entry.AuthMethods) > 0 {
						merged.AuthMethods = entry.AuthMethods
					}
					if entry.DefaultAuthMethod != "" {
						merged.DefaultAuthMethod = entry.DefaultAuthMethod
					}
					if len(entry.Models) > 0 {
						merged.Models = entry.Models
					}
					if len(entry.Platforms) > 0 {
						merged.Platforms = entry.Platforms
					}
					if len(entry.EnvRefs) > 0 {
						merged.EnvRefs = entry.EnvRefs
					}
					if entry.InstallPackage != "" {
						merged.InstallPackage = entry.InstallPackage
					}
					if entry.InstallVersion != "" {
						merged.InstallVersion = entry.InstallVersion
					}
					if entry.Binary != "" {
						merged.Binary = entry.Binary
					}
					if entry.PathEnv != "" {
						merged.PathEnv = entry.PathEnv
					}
					entries[index] = merged
				} else {
					entries = append(entries, entry)
					byID[entry.ID] = len(entries) - 1
				}
			}
		}
	}
	sort.SliceStable(entries, func(i, j int) bool { return entries[i].ID < entries[j].ID })
	for i := range entries {
		if err := validateCatalogEntry(entries[i]); err != nil {
			return nil, err
		}
		entries[i].Installed = managedAgentComponentInstalled(entries[i])
	}
	return entries, nil
}

func managedAgentComponentInstalled(entry AgentCatalogEntry) bool {
	if strings.TrimSpace(entry.InstallPackage) == "" {
		return false
	}
	dir := ManagedAgentDir(entry.ID)
	if dir == "" {
		return false
	}
	info, err := os.Stat(dir)
	return err == nil && info.IsDir()
}

// FindAgentCatalogEntry returns one entry by id.
func FindAgentCatalogEntry(catalog []AgentCatalogEntry, id string) (AgentCatalogEntry, bool) {
	normalized := strings.ToLower(strings.TrimSpace(id))
	for _, entry := range catalog {
		if strings.ToLower(entry.ID) == normalized {
			return entry, true
		}
	}
	return AgentCatalogEntry{}, false
}

// ResolveAgentACPCommand resolves the explicit executable + args for one catalog
// entry. Managed installs and PATH are searched explicitly; a script wrapper is
// unwrapped through ResolveScriptCommand. No shell and no implicit npx.
func ResolveAgentACPCommand(entry AgentCatalogEntry, managedDir string) (string, []string, error) {
	if err := validateCatalogEntry(entry); err != nil {
		return "", nil, err
	}
	if !agentSupportsCurrentPlatform(entry) {
		return "", nil, fmt.Errorf("agent %q is not supported on %s", entry.ID, currentPlatform())
	}
	if entry.ID == "zetacode" {
		if custom := os.Getenv("ZETACODE_PATH"); custom != "" {
			if isScriptLauncher(custom) {
				if command, args, err := ResolveScriptCommand(custom); err == nil {
					return command, args, nil
				}
				return "", nil, fmt.Errorf("ZETACODE_PATH points at %q, which is not a runnable Zeta Code npm launcher", custom)
			}
			return custom, []string{"acp"}, nil
		}
		if command, args, ok, err := resolveManagedZetcodeACP(ManagedToolsRoot()); ok {
			if err != nil {
				return "", nil, err
			}
			return command, args, nil
		}
		if path, ok := bundledZetcodeExecutable(); ok {
			return path, []string{"acp"}, nil
		}
		for _, name := range []string{"zetacode", "zetacode.exe"} {
			if path, err := exec.LookPath(name); err == nil {
				if isScriptLauncher(path) {
					if command, args, err := ResolveScriptCommand(path); err == nil {
						return command, args, nil
					}
				}
				return "", nil, fmt.Errorf("found %q but a native zetacode executable is required (the ACP client never runs commands through a shell)", path)
			}
		}
		for _, name := range []string{"zetacode.cmd", "zetacode.bat"} {
			if path, err := exec.LookPath(name); err == nil {
				if command, args, err := ResolveScriptCommand(path); err == nil {
					return command, args, nil
				}
				return "", nil, fmt.Errorf("found %q but could not resolve its Zeta Code payload", path)
			}
		}
		return "", nil, fmt.Errorf("zetacode CLI not found on PATH; install Zeta Code, fetch it in Terminal, or set ZETACODE_PATH")
	}
	if entry.PathEnv != "" {
		if custom := strings.TrimSpace(os.Getenv(entry.PathEnv)); custom != "" {
			return resolveExplicitExecutable(custom, entry.ACPCommand[1:])
		}
	}
	if managedDir != "" && entry.Binary != "" {
		for _, name := range executableNames(entry.Binary) {
			candidate := filepath.Join(managedDir, entry.ID, name)
			if info, err := os.Stat(candidate); err == nil && !info.IsDir() {
				return candidate, append([]string(nil), entry.ACPCommand[1:]...), nil
			}
		}
	}
	binary := entry.ACPCommand[0]
	for _, name := range executableNames(binary) {
		if path, err := exec.LookPath(name); err == nil {
			return resolveExplicitExecutable(path, entry.ACPCommand[1:])
		}
	}
	return "", nil, fmt.Errorf("agent %q is not installed (%s not found); install it explicitly — Zeta never runs npx implicitly", entry.ID, binary)
}

// BundledZetcodeEnvVar carries the host-injected sidecar path to wavesrv.
// It is a lower-priority bundled fallback, not an explicit ZETACODE_PATH
// override, so a managed active version still resolves first.
const BundledZetcodeEnvVar = "ZETA_TERMINAL_BUNDLED_ZETACODE_PATH"

func bundledZetcodeExecutable() (string, bool) {
	if path := strings.TrimSpace(os.Getenv(BundledZetcodeEnvVar)); path != "" {
		if info, err := os.Stat(path); err == nil && info.Mode().IsRegular() {
			return path, true
		}
	}
	return BundledZetcode()
}

func executableNames(binary string) []string {
	if runtime.GOOS != "windows" {
		return []string{binary}
	}
	if strings.HasSuffix(strings.ToLower(binary), ".exe") || strings.HasSuffix(strings.ToLower(binary), ".cmd") || strings.HasSuffix(strings.ToLower(binary), ".bat") {
		return []string{binary}
	}
	return []string{binary + ".exe", binary + ".cmd", binary + ".bat", binary}
}

func isScriptLauncher(path string) bool {
	switch strings.ToLower(filepath.Ext(path)) {
	case ".cmd", ".bat", ".ps1":
		return true
	}
	return false
}

func resolveExplicitExecutable(path string, args []string) (string, []string, error) {
	if isImplicitRunner(path) {
		return "", nil, fmt.Errorf("refusing implicit package runner %q; use an installed executable path", path)
	}
	if isScriptLauncher(path) {
		command, resolvedArgs, err := ResolveScriptCommand(path)
		if err != nil {
			return "", nil, fmt.Errorf("resolving %q: %w", path, err)
		}
		if len(args) > 0 && len(resolvedArgs) > 0 && args[0] == "acp" {
			return command, resolvedArgs, nil
		}
		// Other npm component launchers expose a .js entry next to the shim.
		entry := strings.TrimSuffix(resolvedArgs[0], filepath.Ext(resolvedArgs[0]))
		_ = entry
		return command, append(resolvedArgs, args...), nil
	}
	return path, append([]string(nil), args...), nil
}
