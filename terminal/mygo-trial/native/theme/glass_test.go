// SPDX-License-Identifier: Apache-2.0

package theme

import (
	"testing"

	"github.com/egoist/mygo/ui"
)

func TestGlassModeDefaultsOff(t *testing.T) {
	cases := []struct {
		raw  any
		want GlassMode
	}{
		{nil, GlassOff},
		{"", GlassOff},
		{"off", GlassOff},
		{"subtle", GlassSubtle},
		{"regular", GlassRegular},
		{"REGULAR", GlassRegular},
		{"bogus", GlassOff},
		{true, GlassOff},
	}
	for _, tc := range cases {
		if got := ParseGlassMode(tc.raw); got != tc.want {
			t.Errorf("ParseGlassMode(%v) = %q, want %q", tc.raw, got, tc.want)
		}
	}
	if got := GlassModeFromSettings(nil); got != GlassOff {
		t.Errorf("GlassModeFromSettings(nil) = %q, want off", got)
	}
	if got := GlassModeFromSettings(map[string]any{GlassSettingKey: "subtle"}); got != GlassSubtle {
		t.Errorf("GlassModeFromSettings(subtle) = %q, want subtle", got)
	}
	if GlassOff.Enabled() || !GlassSubtle.Enabled() || !GlassRegular.Enabled() {
		t.Error("glass mode Enabled() mismatch")
	}
}

func TestGlassComponentMatrix(t *testing.T) {
	for _, component := range []GlassComponent{
		GlassTopbar, GlassTabPill, GlassMenu, GlassPicker, GlassModal,
		GlassFindBar, GlassPopover, GlassSmallPill, GlassScrim,
		GlassScrollEdge, GlassMediaOverlay,
	} {
		if recipe := GlassRecipeFor(GlassOff, component); recipe.Enabled {
			t.Errorf("%s must be disabled when glass is off", component)
		}
		if MaterialFor(GlassOff, component, false) != nil {
			t.Errorf("%s must have no material when glass is off", component)
		}
		if !GlassRecipeFor(GlassSubtle, component).Enabled || !GlassRecipeFor(GlassRegular, component).Enabled {
			t.Errorf("%s must be enabled in subtle and regular", component)
		}
	}

	checks := []struct {
		name        string
		mode        GlassMode
		component   GlassComponent
		clarity     float32
		interactive bool
		blur        bool
		scroll      bool
	}{
		{"topbar subtle", GlassSubtle, GlassTopbar, 0.5, false, false, false},
		{"topbar regular", GlassRegular, GlassTopbar, 0.25, false, false, false},
		{"tab pill regular", GlassRegular, GlassTabPill, 0, true, false, false},
		{"menu regular", GlassRegular, GlassMenu, 0.25, false, false, false},
		{"picker regular", GlassRegular, GlassPicker, 0.25, false, false, false},
		{"modal subtle", GlassSubtle, GlassModal, 0.5, false, false, false},
		{"find bar regular", GlassRegular, GlassFindBar, 0.25, false, false, false},
		{"popover regular", GlassRegular, GlassPopover, 0.25, false, false, false},
		{"small pill regular", GlassRegular, GlassSmallPill, 0, true, false, false},
		{"scrim subtle", GlassSubtle, GlassScrim, 0, false, true, false},
		{"scrim regular", GlassRegular, GlassScrim, 0, false, true, false},
		{"scroll edge regular", GlassRegular, GlassScrollEdge, 0, false, false, true},
	}
	for _, tc := range checks {
		recipe := GlassRecipeFor(tc.mode, tc.component)
		if recipe.Clarity != tc.clarity {
			t.Errorf("%s clarity = %v, want %v", tc.name, recipe.Clarity, tc.clarity)
		}
		if recipe.Interactive != tc.interactive {
			t.Errorf("%s interactive = %v, want %v", tc.name, recipe.Interactive, tc.interactive)
		}
		if recipe.Blur != tc.blur || recipe.ScrollEdge != tc.scroll {
			t.Errorf("%s blur/scroll = %v/%v, want %v/%v", tc.name, recipe.Blur, recipe.ScrollEdge, tc.blur, tc.scroll)
		}
	}
	if recipe := GlassRecipeFor(GlassRegular, GlassMediaOverlay); recipe.Style == 0 {
		t.Error("media overlay must use Clear glass style")
	}
	if recipe := GlassRecipeFor(GlassSubtle, GlassScrollEdge); recipe.ScrollEdgeHard {
		t.Error("subtle scroll edge must be soft")
	}
	if recipe := GlassRecipeFor(GlassRegular, GlassScrollEdge); !recipe.ScrollEdgeHard {
		t.Error("regular scroll edge must be hard")
	}
	if GlassRadiusFor(GlassModal) != RadiusXL || GlassRadiusFor(GlassTabPill) != RadiusMD {
		t.Error("glass component radius mismatch")
	}
}

func TestAdjacentPillGroup(t *testing.T) {
	if AdjacentPillGroup(GlassOff, GlassTabPill) != nil {
		t.Error("glass off must not build a pill group")
	}
	if AdjacentPillGroup(GlassRegular, GlassScrim) != nil {
		t.Error("scrim has no pill group")
	}
	var built bool
	tt := ui.NewTester(func() {
		built = AdjacentPillGroup(GlassRegular, GlassTabPill) != nil
	}, 100, 100)
	defer tt.Close()
	tt.Frame()
	if !built {
		t.Error("glass regular must build a pill group inside a view")
	}
}

func TestResolveTermThemeDefaultsAndSelection(t *testing.T) {
	if name, cfg := ResolveTermTheme(nil, "", true); name != DefaultDarkTermThemeName || cfg.Background != "#0f0f12" {
		t.Fatalf("dark default = %q %+v", name, cfg)
	}
	if name, cfg := ResolveTermTheme(nil, "", false); name != DefaultLightTermThemeName || cfg.Background != "#fbfbfa" {
		t.Fatalf("light default = %q %+v", name, cfg)
	}
	if name, cfg := ResolveTermTheme(nil, "default", false); name != DefaultLightTermThemeName || cfg.Foreground != "#1f2126" {
		t.Fatalf("default sentinel light = %q %+v", name, cfg)
	}
	themes := BuiltinTermThemes()
	themes["custom"] = TermTheme{Background: "#101010", Foreground: "#eeeeee", Red: "#ff0000"}
	if name, cfg := ResolveTermTheme(themes, "custom", false); name != "custom" || cfg.Red != "#ff0000" {
		t.Fatalf("explicit theme = %q %+v", name, cfg)
	}
	if name, _ := ResolveTermTheme(themes, "missing", true); name != DefaultDarkTermThemeName {
		t.Fatalf("unknown theme = %q, want dark default", name)
	}
	if !DefaultDarkTermTheme().IsDark() {
		t.Error("default dark theme must be dark")
	}
	if DefaultLightTermTheme().IsDark() {
		t.Error("default light theme must not be dark")
	}
}
