// SPDX-License-Identifier: Apache-2.0

package term

import (
	"testing"

	"github.com/egoist/mygo/plugins/terminal"
	s "github.com/egoist/mygo/style"

	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/theme"
)

func TestThemeFromConfigBuildsTerminalPalette(t *testing.T) {
	cfg := theme.DefaultDarkTermTheme()
	th := ThemeFromConfig(cfg)
	if th == nil {
		t.Fatal("ThemeFromConfig returned nil")
	}
	if th.Background != s.Hex("#0f0f12") || th.Foreground != s.Hex("#ededed") {
		t.Fatalf("background/foreground = %v/%v", th.Background, th.Foreground)
	}
	if th.Cursor != s.Hex("#ededed") {
		t.Errorf("cursor = %v, want #ededed", th.Cursor)
	}
	if th.Selection != s.Hex("#5a8cff47") {
		t.Errorf("selection = %v, want #5a8cff47", th.Selection)
	}
	if th.Palette[1] != s.Hex("#ff6166") || th.Palette[2] != s.Hex("#3ecf8e") || th.Palette[15] != s.Hex("#f7f7f8") {
		t.Errorf("palette mismatch: red=%v green=%v brightWhite=%v", th.Palette[1], th.Palette[2], th.Palette[15])
	}
	light := ThemeFromConfig(theme.DefaultLightTermTheme())
	if light.Background != s.Hex("#fbfbfa") || light.Palette[0] != s.Hex("#1f2126") {
		t.Errorf("light theme = %+v", light)
	}
}

func TestThemeBackgroundAppliesTransparencyOnce(t *testing.T) {
	cfg := theme.DefaultDarkTermTheme()
	opaque := ThemeBackground(cfg, 0)
	if opaque.A != 255 || opaque.R != 0x0f || opaque.G != 0x0f || opaque.B != 0x12 {
		t.Fatalf("opaque background = %+v", opaque)
	}
	half := ThemeBackground(cfg, 0.5)
	if half.A < 127 || half.A > 128 {
		t.Errorf("half transparency alpha = %d, want ~128", half.A)
	}
	if full := ThemeBackground(cfg, 1); full.A != 0 {
		t.Errorf("full transparency alpha = %d, want 0", full.A)
	}
	if clamped := ThemeBackground(cfg, 2); clamped.A != 0 {
		t.Errorf("over-range transparency alpha = %d, want 0", clamped.A)
	}
	if clamped := ThemeBackground(cfg, -1); clamped.A != 255 {
		t.Errorf("negative transparency alpha = %d, want 255", clamped.A)
	}
}

func TestSetThemeNilSafety(t *testing.T) {
	var nilBlock *Block
	if nilBlock.SetTheme(ThemeFromConfig(theme.DefaultDarkTermTheme())) {
		t.Fatal("nil SetTheme reported a change")
	}
	block := &Block{opts: BlockOptions{}}
	if block.SetTheme(nil) {
		t.Fatal("SetTheme(nil) reported a change")
	}
	if block.SetTheme(ThemeFromConfig(theme.DefaultDarkTermTheme())) {
		t.Fatal("SetTheme without a terminal reported a change")
	}
	if got := block.Options().Theme; got != nil {
		t.Fatalf("unsafe-terminal SetTheme mutated options: %+v", got)
	}
	var _ *terminal.Theme = ThemeFromConfig(theme.DefaultDarkTermTheme())
}
