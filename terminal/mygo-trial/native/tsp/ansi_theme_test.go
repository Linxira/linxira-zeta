// SPDX-License-Identifier: Apache-2.0

package tsp

import (
	"testing"

	s "github.com/egoist/mygo/style"
	"github.com/egoist/mygo/ui"

	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/theme"
)

func TestParseANSIExtendedColors(t *testing.T) {
	// 38;5;n (indexed), 38;2;r;g;b (truecolor), 48 variants, and 39/49 resets.
	source := "\x1b[38;5;196mA\x1b[0m\x1b[38;2;12;34;56mB\x1b[48;2;1;2;3mC\x1b[39mD\x1b[49mE\x1b[31mF\x1b[39mG"
	segs := parseANSI(source)
	if len(segs) != 7 {
		t.Fatalf("segments = %d (%+v), want 7", len(segs), segs)
	}
	if segs[0].State.fg.kind != ansiIndexed || segs[0].State.fg.index != 196 {
		t.Errorf("A fg = %+v, want indexed 196", segs[0].State.fg)
	}
	if segs[1].State.fg.kind != ansiRGB || segs[1].State.fg.r != 12 || segs[1].State.fg.g != 34 || segs[1].State.fg.b != 56 {
		t.Errorf("B fg = %+v, want rgb 12,34,56", segs[1].State.fg)
	}
	if segs[2].State.bg.kind != ansiRGB || segs[2].State.bg.r != 1 || segs[2].State.bg.g != 2 || segs[2].State.bg.b != 3 {
		t.Errorf("C bg = %+v, want rgb 1,2,3", segs[2].State.bg)
	}
	if segs[3].State.fg.kind != ansiDefault {
		t.Errorf("D fg = %+v, want default after 39", segs[3].State.fg)
	}
	if segs[4].State.bg.kind != ansiDefault {
		t.Errorf("E bg = %+v, want default after 49", segs[4].State.bg)
	}
	if segs[5].State.fg.kind != ansiIndexed || segs[5].State.fg.index != 1 {
		t.Errorf("F fg = %+v, want indexed 1", segs[5].State.fg)
	}
	if segs[6].State.fg.kind != ansiDefault {
		t.Errorf("G fg = %+v, want default after 39", segs[6].State.fg)
	}
}

func TestParseANSI256ColorCubeAndGrayscale(t *testing.T) {
	segs := parseANSI("\x1b[38;5;16mA\x1b[38;5;231mB\x1b[38;5;232mC\x1b[38;5;255mD")
	if len(segs) != 4 {
		t.Fatalf("segments = %d, want 4", len(segs))
	}
	resolve := func(c ansiColor) s.Color {
		col, ok := resolveAnsiColor(c, [16]s.Color{})
		if !ok {
			t.Fatalf("color %+v did not resolve", c)
		}
		return col
	}
	if got := resolve(segs[0].State.fg); got != s.RGB(0, 0, 0) {
		t.Errorf("index 16 = %v, want black cube", got)
	}
	if got := resolve(segs[1].State.fg); got != s.RGB(255, 255, 255) {
		t.Errorf("index 231 = %v, want white cube", got)
	}
	if got := resolve(segs[2].State.fg); got != s.RGB(8, 8, 8) {
		t.Errorf("index 232 = %v, want gray 8", got)
	}
	if got := resolve(segs[3].State.fg); got != s.RGB(238, 238, 238) {
		t.Errorf("index 255 = %v, want gray 238", got)
	}
}

func TestANSIPaletteFromRenderOptions(t *testing.T) {
	custom := [16]s.Color{}
	for i := range custom {
		custom[i] = s.RGB(uint8(i), uint8(i+1), uint8(i+2))
	}
	rc := &renderContext{opts: RenderOptions{AnsiColors: custom}}
	if got := rc.ansiPalette(); got[1] != custom[1] {
		t.Errorf("custom palette not used: %v vs %v", got[1], custom[1])
	}
	fallback := &renderContext{opts: RenderOptions{}}
	if got := fallback.ansiPalette(); got[1] != theme.AnsiColors[1] {
		t.Errorf("fallback palette = %v, want theme default", got[1])
	}
	// Indexed 0-15 uses the active palette, 39/49 resets draw nothing.
	spans := ansiSpans("\x1b[31mred\x1b[39m plain", custom)
	if len(spans) != 2 || spans[0].Text != "red" || spans[1].Text != " plain" {
		t.Fatalf("spans = %+v", spans)
	}
}

func TestGlassModeDefaultsOffAndRendersAllModes(t *testing.T) {
	if (RenderOptions{}).GlassMode != theme.GlassOff {
		t.Fatal("RenderOptions glass must default off")
	}
	doc := popupSessionDoc(3)
	for _, mode := range []theme.GlassMode{theme.GlassOff, theme.GlassSubtle, theme.GlassRegular} {
		opts := RenderOptions{GlassMode: mode}
		tt := ui.NewTester(guestSurfaceView(doc, opts), 900, 600)
		if _, ok := tt.Find("Switch Model"); !ok {
			tt.Close()
			t.Fatalf("picker title missing in glass mode %q", mode)
		}
		tt.Close()
	}
}
