// SPDX-License-Identifier: Apache-2.0

package theme

import (
	"testing"

	"github.com/egoist/mygo/ui"
)

func TestParseThemePreference(t *testing.T) {
	cases := []struct {
		raw  any
		want ThemePreference
	}{
		{nil, ThemeSystem},
		{"", ThemeSystem},
		{"system", ThemeSystem},
		{"light", ThemeLight},
		{"DARK", ThemeDark},
		{"  Light ", ThemeLight},
		{"bogus", ThemeSystem},
		{true, ThemeSystem},
	}
	for _, tc := range cases {
		if got := ParseThemePreference(tc.raw); got != tc.want {
			t.Errorf("ParseThemePreference(%v) = %q, want %q", tc.raw, got, tc.want)
		}
	}
	if ThemeLight.ResolveDark(true) || !ThemeDark.ResolveDark(false) {
		t.Error("explicit theme preference must override system appearance")
	}
	if !ThemeSystem.ResolveDark(true) || ThemeSystem.ResolveDark(false) {
		t.Error("system preference must follow system appearance")
	}
}

func TestApplyWindowTheme(t *testing.T) {
	cases := []struct {
		name       string
		raw        any
		systemDark bool
		wantDark   bool
	}{
		{"light overrides dark system", "light", true, false},
		{"dark overrides light system", "dark", false, true},
		{"system follows dark", "system", true, true},
		{"system follows light", "system", false, false},
		{"default follows system", nil, false, false},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			var gotDark bool
			var gotPref ThemePreference
			tt := ui.NewTesterWith(func() {
				gotPref = ApplyWindowTheme(ui.Current(), tc.raw)
				gotDark = ui.Untrack(func() bool { return ui.Current().Theme().Dark })
			}, 100, 100, ui.TesterOptions{Dark: tc.systemDark})
			defer tt.Close()
			tt.Frame()
			if gotDark != tc.wantDark {
				t.Fatalf("theme dark = %v, want %v (pref %q)", gotDark, tc.wantDark, gotPref)
			}
		})
	}
}
