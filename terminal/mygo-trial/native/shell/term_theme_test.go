// SPDX-License-Identifier: Apache-2.0

package shell

import (
	"testing"

	s "github.com/egoist/mygo/style"
	"github.com/egoist/mygo/ui"

	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/theme"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/wavesrv"
)

func TestResolveTermThemeAndTransparency(t *testing.T) {
	themes := theme.BuiltinTermThemes()
	themes["dracula"] = theme.TermTheme{
		DisplayName: "Dracula",
		Background:  "#282a36",
		Foreground:  "#f8f8f2",
		Red:         "#ff5555",
	}
	block := &wavesrv.Block{OID: "block-1", Meta: map[string]any{"view": "term"}}

	if name, cfg := resolveTermThemeName(nil, nil, block, themes, true); name != theme.DefaultDarkTermThemeName || cfg.Background != "#0f0f12" {
		t.Fatalf("default dark = %q %+v", name, cfg)
	}
	if name, cfg := resolveTermThemeName(nil, nil, block, themes, false); name != theme.DefaultLightTermThemeName || cfg.Background != "#fbfbfa" {
		t.Fatalf("default light = %q %+v", name, cfg)
	}
	if name, cfg := resolveTermThemeName(map[string]any{"term:theme": "dracula"}, nil, block, themes, false); name != "dracula" || cfg.Red != "#ff5555" {
		t.Fatalf("global theme = %q %+v", name, cfg)
	}
	connBlock := &wavesrv.Block{OID: "block-2", Meta: map[string]any{"view": "term", "connection": "ssh://box"}}
	connections := map[string]map[string]any{"ssh://box": {"term:theme": "dracula"}}
	if name, _ := resolveTermThemeName(nil, connections, connBlock, themes, false); name != "dracula" {
		t.Fatalf("connection theme = %q, want dracula", name)
	}
	override := &wavesrv.Block{OID: "block-3", Meta: map[string]any{"view": "term", "term:theme": "default-light"}}
	if name, cfg := resolveTermThemeName(map[string]any{"term:theme": "dracula"}, nil, override, themes, true); name != theme.DefaultLightTermThemeName || cfg.Background != "#fbfbfa" {
		t.Fatalf("block override = %q %+v", name, cfg)
	}

	if got := resolveTermTransparency(nil, nil, block); got != 0.5 {
		t.Errorf("default transparency = %v, want 0.5", got)
	}
	if got := resolveTermTransparency(map[string]any{"term:transparency": 0.25}, nil, block); got != 0.25 {
		t.Errorf("global transparency = %v, want 0.25", got)
	}
	if got := resolveTermTransparency(map[string]any{"term:transparency": 2}, nil, block); got != 1 {
		t.Errorf("clamped high transparency = %v, want 1", got)
	}
	if got := resolveTermTransparency(map[string]any{"term:transparency": -1}, nil, block); got != 0 {
		t.Errorf("clamped low transparency = %v, want 0", got)
	}
	if got := resolveTermTransparency(map[string]any{"term:transparency": "nope"}, nil, block); got != 0.5 {
		t.Errorf("invalid transparency = %v, want 0.5", got)
	}
	metaTransparency := &wavesrv.Block{OID: "block-4", Meta: map[string]any{"view": "term", "term:transparency": 0.0}}
	if got := resolveTermTransparency(map[string]any{"term:transparency": 0.8}, nil, metaTransparency); got != 0 {
		t.Errorf("block transparency = %v, want 0", got)
	}
}

func TestTermThemeOptionsDoNotResetTerminal(t *testing.T) {
	base := resolveTermBlockOptionsWithThemes(nil, nil, nil, &wavesrv.Block{Meta: map[string]any{"view": "term"}}, true)
	if base.ThemeName != theme.DefaultDarkTermThemeName || base.Theme.Background != "#0f0f12" || base.Transparency != 0.5 {
		t.Fatalf("base theme options = %+v", base)
	}
	themed := base
	themed.ThemeName = "default-light"
	themed.Theme = theme.DefaultLightTermTheme()
	themed.Transparency = 0
	if termBlockNeedsReset(base, themed) {
		t.Error("theme/transparency change must not rebuild the terminal")
	}
	app := NewApp(nil)
	defer app.Close()
	app.recordTermBlockOptions("block-1", base)
	if !app.termBlockOptionsStale("block-1", themed) {
		t.Error("theme/transparency change must mark options stale for live apply")
	}
}

func TestGlassModeFromAppConfigDefaultsOff(t *testing.T) {
	app := NewApp(nil)
	defer app.Close()
	if got := app.glassMode(); got != theme.GlassOff {
		t.Fatalf("default glass mode = %q, want off", got)
	}
	app.configMu.Lock()
	app.configSettings[theme.GlassSettingKey] = "subtle"
	app.configMu.Unlock()
	if got := app.glassMode(); got != theme.GlassSubtle {
		t.Fatalf("glass mode = %q, want subtle", got)
	}
	app.configMu.Lock()
	app.configSettings[theme.GlassSettingKey] = "regular"
	app.configMu.Unlock()
	if got := app.glassMode(); got != theme.GlassRegular {
		t.Fatalf("glass mode = %q, want regular", got)
	}
	app.configMu.Lock()
	app.configSettings[theme.GlassSettingKey] = "invalid"
	app.configMu.Unlock()
	if got := app.glassMode(); got != theme.GlassOff {
		t.Fatalf("invalid glass mode = %q, want off", got)
	}
}

func TestTermThemeBackgroundAndAnsiPaletteFromBlock(t *testing.T) {
	app := NewApp(nil)
	defer app.Close()
	snap := testSnapshot("term", map[string]any{"title": "Terminal", "view": "term", "term:theme": "default-light", "term:transparency": 0.5})
	app.Snapshot.Set(snap)
	block := snap.Blocks["block-1"]
	if block == nil {
		t.Fatal("test snapshot missing block-1")
	}
	state := app.termConfigState()
	state.mu.Lock()
	state.termThemes = theme.BuiltinTermThemes()
	state.mu.Unlock()
	bg := app.termThemeBackground("block-1")
	if bg.R != 0xfb || bg.G != 0xfb || bg.B != 0xfa || bg.A < 127 || bg.A > 128 {
		t.Fatalf("theme background = %+v, want half-transparent #fbfbfa", bg)
	}
	colors := app.termAnsiPalette("block-1")
	if colors[1] != s.Hex("#cf3a3f") {
		t.Fatalf("ANSI red = %v, want light palette #cf3a3f", colors[1])
	}
}

func TestWindowThemeFromConfig(t *testing.T) {
	cases := []struct {
		setting    string
		systemDark bool
		wantDark   bool
	}{
		{"light", true, false},
		{"dark", false, true},
		{"system", false, false},
		{"system", true, true},
	}
	for _, tc := range cases {
		app := NewApp(nil)
		app.applyFullConfig(map[string]any{"window:theme": tc.setting}, "", "")
		var gotDark bool
		tt := ui.NewTesterWith(func() {
			app.applyWindowTheme()
			gotDark = ui.Untrack(func() bool { return ui.Current().Theme().Dark })
		}, 100, 100, ui.TesterOptions{Dark: tc.systemDark})
		tt.Frame()
		tt.Close()
		app.Close()
		if gotDark != tc.wantDark {
			t.Errorf("window:theme=%q systemDark=%v: dark=%v, want %v", tc.setting, tc.systemDark, gotDark, tc.wantDark)
		}
	}
}

func TestNativeShellRendersWithGlassModes(t *testing.T) {
	for _, mode := range []string{"off", "subtle", "regular"} {
		app := NewApp(nil)
		app.applyFullConfig(map[string]any{"app:language": "en", "window:glass": mode}, "1.0.0", "")
		snap := testSnapshot("notes", map[string]any{"title": "Scratch"})
		app.Snapshot.Set(snap)
		app.Tabs.Set([]TabEntry{{ID: "tab-1", Name: "Work"}})
		app.Workspaces.Set([]WorkspaceEntry{{ID: "ws-1", Name: "Main", Active: true}})
		tt := ui.NewTester(app.View, 1000, 700)
		tt.Frame()
		if !tt.HasText("Main") || !tt.HasText("Work") {
			tt.Close()
			app.Close()
			t.Fatalf("glass mode %q broke shell chrome: %v", mode, tt.Texts())
		}
		tt.Close()
		app.Close()
	}
}
