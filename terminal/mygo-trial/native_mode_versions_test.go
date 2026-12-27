// SPDX-License-Identifier: Apache-2.0

package main

import (
	"path/filepath"
	"testing"
)

func TestBackendZetcodeOverrideSkipsAutoBundledSidecar(t *testing.T) {
	previousAuto := autoBundledZetcodePath
	autoBundledZetcodePath = ""
	t.Cleanup(func() { autoBundledZetcodePath = previousAuto })

	bundled := filepath.Join(t.TempDir(), "zetacode")
	explicit := filepath.Join(t.TempDir(), "custom-zetacode")

	// Explicit ZETACODE_PATH (or -cli, which sets it) is always forwarded.
	t.Setenv("ZETACODE_PATH", explicit)
	if got := backendZetcodeOverride(); got != explicit {
		t.Fatalf("explicit override = %q, want %q", got, explicit)
	}

	// A bundled path auto-injected by the host stays host-only so wavesrv can
	// resolve managed active versions before the bundled sidecar.
	t.Setenv("ZETACODE_PATH", bundled)
	autoBundledZetcodePath = bundled
	if got := backendZetcodeOverride(); got != "" {
		t.Fatalf("auto-bundled override forwarded to backend: %q", got)
	}

	// Replacing ZETACODE_PATH with a different explicit value wins again.
	t.Setenv("ZETACODE_PATH", explicit)
	if got := backendZetcodeOverride(); got != explicit {
		t.Fatalf("override after bundle injection = %q, want %q", got, explicit)
	}

	t.Setenv("ZETACODE_PATH", "")
	if got := backendZetcodeOverride(); got != "" {
		t.Fatalf("empty ZETACODE_PATH = %q", got)
	}
}

func TestBuildBackendEnvForwardsBundledSidecarSeparately(t *testing.T) {
	userHome := t.TempDir()
	profile := t.TempDir()
	bundled := filepath.Join(userHome, "zetacode.exe")
	base := append(ambientHomeEnv(userHome), "ZETACODE_PATH="+bundled)
	launch := launchFor(profile)
	launch.BundledCLI = bundled
	env, err := buildBackendEnv(base, launch)
	if err != nil {
		t.Fatal(err)
	}
	if got := envValue(env, "ZETACODE_PATH"); got != "" {
		t.Fatalf("ZETACODE_PATH = %q, want empty for bundled sidecar", got)
	}
	if got := envValue(env, "ZETA_TERMINAL_BUNDLED_ZETACODE_PATH"); got != bundled {
		t.Fatalf("bundled sidecar env = %q, want %q", got, bundled)
	}

	// An explicit CLI override replaces the bundled sidecar in ZETACODE_PATH
	// while the bundled path remains a lower-priority fallback.
	explicit := filepath.Join(userHome, "custom-zetacode")
	launch.CLI = explicit
	env, err = buildBackendEnv(ambientHomeEnv(userHome), launch)
	if err != nil {
		t.Fatal(err)
	}
	if got := envValue(env, "ZETACODE_PATH"); got != explicit {
		t.Fatalf("explicit ZETACODE_PATH = %q, want %q", got, explicit)
	}
	if got := envValue(env, "ZETA_TERMINAL_BUNDLED_ZETACODE_PATH"); got != bundled {
		t.Fatalf("bundled fallback env = %q, want %q", got, bundled)
	}
}
