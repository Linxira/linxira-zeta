// Copyright 2026, Linxira OS
// SPDX-License-Identifier: Apache-2.0

package acp

import (
	"context"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
)

func TestDefaultAgentCatalogContract(t *testing.T) {
	entries := DefaultAgentCatalog()
	for _, id := range []string{"codex", "claude", "opencode", "antigravity", "omp", "pi", "deepseek-harness", "gemini-cli"} {
		entry, ok := FindAgentCatalogEntry(entries, id)
		if !ok {
			t.Fatalf("missing catalog agent %q", id)
		}
		if len(entry.ACPCommand) == 0 || isImplicitRunner(entry.ACPCommand[0]) {
			t.Fatalf("agent %q must have an explicit non-npx ACP command, got %#v", id, entry.ACPCommand)
		}
	}
	if _, ok := FindAgentCatalogEntry(entries, "orca"); ok {
		t.Fatal("ORCA is a host manager, not an agent")
	}
	if _, ok := FindAgentCatalogEntry(entries, "cc-switch"); ok {
		t.Fatal("CC Switch is a host manager, not an agent")
	}
}

func TestLoadAgentCatalogRejectsNpxAndMergesOverrides(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "agents.json")
	if err := os.WriteFile(path, []byte(`{"agents":[{"id":"codex","acpCommand":["npx","@agentclientprotocol/codex-acp"]}]}`), 0o644); err != nil {
		t.Fatal(err)
	}
	if _, err := LoadAgentCatalog(path); err == nil || !strings.Contains(err.Error(), "implicit package runner") {
		t.Fatalf("expected npx refusal, got %v", err)
	}
	if err := os.WriteFile(path, []byte(`{"agents":[{"id":"codex","acpCommand":["/opt/codex-acp"],"authMethods":["chatgpt"]}]}`), 0o644); err != nil {
		t.Fatal(err)
	}
	entries, err := LoadAgentCatalog(path)
	if err != nil {
		t.Fatalf("LoadAgentCatalog: %v", err)
	}
	entry, ok := FindAgentCatalogEntry(entries, "codex")
	if !ok || entry.ACPCommand[0] != "/opt/codex-acp" || entry.Name != "Codex" {
		t.Fatalf("unexpected merged entry: %#v", entry)
	}
}

func TestSelectAuthMethodNegotiatesAdvertisedMethods(t *testing.T) {
	entry := AgentCatalogEntry{ID: "ext", DefaultAuthMethod: "preferred", AuthMethods: []string{"preferred", "fallback"}}
	if got, err := SelectAuthMethod(entry, nil, "agent"); err != nil || got != nil {
		t.Fatalf("empty authMethods must skip authenticate, got %#v err=%v", got, err)
	}
	methods := []AuthMethod{{Id: "fallback", Name: "Fallback"}, {Id: "preferred", Name: "Preferred"}}
	got, err := SelectAuthMethod(entry, methods, "")
	if err != nil || got == nil || got.Id != "preferred" {
		t.Fatalf("expected preferred advertised method, got %#v err=%v", got, err)
	}
	got, err = SelectAuthMethod(entry, methods, "fallback")
	if err != nil || got == nil || got.Id != "fallback" {
		t.Fatalf("expected requested method, got %#v err=%v", got, err)
	}
	if _, err := SelectAuthMethod(entry, methods, "missing"); err == nil {
		t.Fatal("requested unadvertised method must fail")
	}
}

func TestBuildPrivateAgentEnvNeverForwardsAmbientEnv(t *testing.T) {
	t.Setenv("ZETACODE_SENTINEL_LEAK", "must-not-leak")
	refs := []AgentEnvRef{
		{EnvVar: "CODEX_KEY", SecretName: "EXT_CODEX_KEY"},
		{EnvVar: "OPTIONAL_KEY", SecretName: "MISSING", Optional: true},
	}
	env, err := BuildPrivateAgentEnv(refs, func(name string) (string, bool, error) {
		if name == "EXT_CODEX_KEY" {
			return "secret-value\n", true, nil
		}
		return "", false, nil
	}, map[string]string{"EXTRA_FLAG": "1"})
	if err != nil {
		t.Fatalf("BuildPrivateAgentEnv: %v", err)
	}
	joined := strings.Join(env, "\n")
	if strings.Contains(joined, "ZETACODE_SENTINEL_LEAK") {
		t.Fatalf("ambient env leaked: %v", env)
	}
	if !strings.Contains(joined, "CODEX_KEY=secret-value") || !strings.Contains(joined, "EXTRA_FLAG=1") {
		t.Fatalf("missing private env entries: %v", env)
	}
	if _, err := BuildPrivateAgentEnv([]AgentEnvRef{{EnvVar: "REQ", SecretName: "MISSING"}}, nil, nil); err == nil {
		t.Fatal("required missing secret must fail")
	}
}

func TestFetchToolNPMIsAtomicAndRollsBackOnFailure(t *testing.T) {
	dest := filepath.Join(t.TempDir(), "tools", "zetacode", "1.5.44")
	verify := func(ctx context.Context, binary string, version string) error { return nil }
	record, err := FetchTool(context.Background(), ToolFetchOptions{
		Tool:    ToolZetcode,
		Version: "1.5.44",
		Source:  ToolSourceNPM,
		DestDir: dest,
		Verify:  verify,
		RunNpm: func(ctx context.Context, staging string, spec string) error {
			if spec != "@linxiraos/zeta@1.5.44" {
				t.Fatalf("unexpected npm spec %q", spec)
			}
			bin := filepath.Join(staging, "bin", "zetacode")
			if runtime.GOOS == "windows" {
				bin += ".exe"
			}
			if err := os.MkdirAll(filepath.Dir(bin), 0o755); err != nil {
				return err
			}
			return os.WriteFile(bin, []byte("#!/bin/sh\necho 1.5.44\n"), 0o755)
		},
	})
	if err != nil {
		t.Fatalf("FetchTool: %v", err)
	}
	if _, err := os.Stat(record.BinaryPath); err != nil {
		t.Fatalf("installed binary missing: %v", err)
	}
	// A failed re-fetch must keep the previous binary.
	_, err = FetchTool(context.Background(), ToolFetchOptions{
		Tool:    ToolZetcode,
		Version: "1.5.44",
		Source:  ToolSourceNPM,
		DestDir: dest,
		Verify:  verify,
		RunNpm: func(ctx context.Context, staging string, spec string) error {
			return context.Canceled
		},
	})
	if err == nil {
		t.Fatal("expected failed fetch")
	}
	if _, statErr := os.Stat(record.BinaryPath); statErr != nil {
		t.Fatalf("failed fetch removed previous binary: %v", statErr)
	}
	if matches, _ := filepath.Glob(filepath.Join(filepath.Dir(dest), ".zetacode-staging-*")); len(matches) != 0 {
		t.Fatalf("staging leaked after failure: %v", matches)
	}
}
