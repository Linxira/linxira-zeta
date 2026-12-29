// SPDX-License-Identifier: Apache-2.0

package shellintegration

import (
	"strings"
	"testing"
)

// TestShellIntegrationPreservesColorEnv pins the color contract of every shell
// startup file: the swap token env (TERM, COLORTERM, TERM_PROGRAM) is sourced
// before user startup files, nothing unsets the color variables, and Nu's
// generated config restores its default palette without overriding user keys.
func TestShellIntegrationPreservesColorEnv(t *testing.T) {
	cases := []struct {
		file      string
		token     string
		userStart string
	}{
		{"bash_bashrc.sh", "wsh token", "~/.bash_profile"},
		{"zsh_zshrc.sh", "wsh token", "~/.zshrc"},
		{"fish_wavefish.sh", "wsh token", "wsh completion"},
		{"pwsh_wavepwsh.sh", "wsh token", "$PSStyle"},
	}
	for _, tc := range cases {
		t.Run(tc.file, func(t *testing.T) {
			body := readScript(t, tc.file)
			tokenAt := strings.Index(body, tc.token)
			userAt := strings.Index(body, tc.userStart)
			if tokenAt < 0 || userAt < 0 {
				t.Fatalf("%s missing token (%d) or user startup (%d)", tc.file, tokenAt, userAt)
			}
			if tokenAt > userAt {
				t.Errorf("%s sources the swap token after %s; colors/env would not reach user config", tc.file, tc.userStart)
			}
			for _, banned := range []string{"unset COLORTERM", "unset TERM_PROGRAM", "NO_COLOR="} {
				if strings.Contains(body, banned) {
					t.Errorf("%s must not clear color env (%q)", tc.file, banned)
				}
			}
		})
	}

	pwsh := readScript(t, "pwsh_wavepwsh.sh")
	if !strings.Contains(pwsh, "$PSStyle.FileInfo.Directory") {
		t.Error("pwsh integration lost its default directory color adjustment")
	}
	if !strings.Contains(pwsh, "$PSStyle.OutputRendering") || !strings.Contains(pwsh, "Ansi") {
		t.Error("pwsh integration must preserve ANSI output colors")
	}

	nu := readScript(t, "nu_config.nu")
	for _, want := range []string{
		"let zeta_nu_default_colors",
		"color_config",
		"use_ansi_coloring",
		"merge $zeta_nu_user_colors",
	} {
		if !strings.Contains(nu, want) {
			t.Errorf("nu_config.nu is missing %q", want)
		}
	}
}
