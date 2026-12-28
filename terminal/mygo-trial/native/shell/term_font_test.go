// SPDX-License-Identifier: Apache-2.0

package shell

import (
	"encoding/json"
	"math"
	"strings"
	"testing"

	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/i18n"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/term"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/wavesrv"
)

func TestTermFontAndCursorResolution(t *testing.T) {
	if got := resolveTermFontSize(nil, nil, nil); got != defaultTermFontSize {
		t.Errorf("default font size = %v, want %v", got, defaultTermFontSize)
	}
	if got := resolveTermFontFamily(nil, nil, nil); got != "" {
		t.Errorf("default font family = %q, want empty", got)
	}
	if got := resolveTermCursor(nil, nil, nil); got != term.CursorBlock {
		t.Errorf("default cursor = %v, want block", got)
	}
	if resolveTermCursorBlink(nil, nil, nil) {
		t.Error("default cursor blink = true, want false")
	}

	settings := map[string]any{
		"term:fontfamily":  `  "Iosevka"  `,
		"term:fontsize":    float64(16),
		"term:cursor":      "bar",
		"term:cursorblink": true,
	}
	connections := map[string]map[string]any{
		"ssh://box": {
			"term:fontfamily":  `"Fira Code"`,
			"term:fontsize":    float64(20),
			"term:cursor":      "underline",
			"term:cursorblink": false,
		},
	}
	connBlock := &wavesrv.Block{Meta: map[string]any{"connection": "ssh://box"}}

	// React resolveTermFontFamily checks the global setting before the
	// connection override; font size/cursor/blink use block > connection >
	// global through getOverrideConfigAtom.
	if got := resolveTermFontFamily(settings, connections, connBlock); got != `"Iosevka"` {
		t.Errorf("global font family = %q, want Iosevka", got)
	}
	if got := resolveTermFontSize(settings, connections, connBlock); got != 20 {
		t.Errorf("connection font size = %v, want 20", got)
	}
	if got := resolveTermCursor(settings, connections, connBlock); got != term.CursorUnderline {
		t.Errorf("connection cursor = %v, want underline", got)
	}
	if resolveTermCursorBlink(settings, connections, connBlock) {
		t.Error("connection cursor blink false did not override global true")
	}

	if got := resolveTermFontFamily(map[string]any{"term:fontfamily": "  "}, connections, connBlock); got != `"Fira Code"` {
		t.Errorf("blank global font family did not fall back to connection: %q", got)
	}
	if got := resolveTermFontFamily(map[string]any{"term:fontfamily": 42}, connections, connBlock); got != `"Fira Code"` {
		t.Errorf("non-string global font family did not fall back to connection: %q", got)
	}
	if got := resolveTermFontFamily(settings, connections, &wavesrv.Block{Meta: map[string]any{"term:fontfamily": `"Block"`}}); got != `"Iosevka"` {
		t.Errorf("block meta font family unexpectedly overrode global: %q", got)
	}

	metaBlock := &wavesrv.Block{Meta: map[string]any{
		"connection":       "ssh://box",
		"term:fontsize":    float64(9),
		"term:cursor":      "block",
		"term:cursorblink": true,
	}}
	if got := resolveTermFontSize(settings, connections, metaBlock); got != 9 {
		t.Errorf("block meta font size = %v, want 9", got)
	}
	if got := resolveTermCursor(settings, connections, metaBlock); got != term.CursorBlock {
		t.Errorf("block meta cursor = %v, want block", got)
	}
	if !resolveTermCursorBlink(map[string]any{"term:cursorblink": false}, connections, metaBlock) {
		t.Error("block meta cursor blink true did not override connection/global false")
	}
	nullMeta := &wavesrv.Block{Meta: map[string]any{
		"connection":    "ssh://box",
		"term:fontsize": nil,
	}}
	if got := resolveTermFontSize(settings, connections, nullMeta); got != 20 {
		t.Errorf("null block meta did not fall through to connection: %v", got)
	}

	for _, value := range []any{
		float64(0), float64(3), float64(65), float64(-5),
		math.NaN(), math.Inf(1), math.Inf(-1), "big", true,
	} {
		if got := resolveTermFontSize(map[string]any{"term:fontsize": value}, nil, nil); got != defaultTermFontSize {
			t.Errorf("invalid font size %v = %v, want %v", value, got, defaultTermFontSize)
		}
	}
	for _, tc := range []struct {
		in   any
		want float32
	}{
		{float64(4), 4},
		{float64(64), 64},
		{float64(12.5), 12.5},
		{"18", 18},
	} {
		if got := resolveTermFontSize(map[string]any{"term:fontsize": tc.in}, nil, nil); got != tc.want {
			t.Errorf("font size %v = %v, want %v", tc.in, got, tc.want)
		}
	}
	invalidMeta := &wavesrv.Block{Meta: map[string]any{
		"connection":    "ssh://box",
		"term:fontsize": float64(100),
	}}
	if got := resolveTermFontSize(settings, connections, invalidMeta); got != defaultTermFontSize {
		t.Errorf("invalid block meta font size = %v, want %v (must not fall through)", got, defaultTermFontSize)
	}

	for _, value := range []any{"beam", "", 1, true} {
		if got := resolveTermCursor(map[string]any{"term:cursor": value}, nil, nil); got != term.CursorBlock {
			t.Errorf("invalid cursor %v = %v, want block", value, got)
		}
	}
	if got := resolveTermCursor(map[string]any{"term:cursor": "underline"}, nil, nil); got != term.CursorUnderline {
		t.Errorf("underline cursor = %v, want underline", got)
	}
	if got := resolveTermCursor(map[string]any{"term:cursor": "bar"}, nil, nil); got != term.CursorBar {
		t.Errorf("bar cursor = %v, want bar", got)
	}
}

func TestTermBlockOptionsFontAndCursorStaleness(t *testing.T) {
	app := NewApp(nil)
	defer app.Close()
	block := &wavesrv.Block{OID: "block-1", Meta: map[string]any{"view": "term", "controller": "shell"}}
	base := resolveTermBlockOptions(map[string]any{
		"term:fontfamily":  `"Hack"`,
		"term:fontsize":    float64(14),
		"term:cursor":      "bar",
		"term:cursorblink": true,
	}, nil, block)
	if base.FontFamily != `"Hack"` || base.FontSize != 14 || base.Cursor != term.CursorBar || !base.CursorBlink {
		t.Fatalf("resolved options = %+v", base)
	}
	app.recordTermBlockOptions(block.OID, base)
	if app.termBlockOptionsStale(block.OID, base) {
		t.Error("unchanged font/cursor options reported stale")
	}

	fontOnly := base
	fontOnly.FontFamily = `"Consolas"`
	fontOnly.FontSize = 18
	if !app.termBlockOptionsStale(block.OID, fontOnly) {
		t.Error("font change did not mark options stale")
	}
	if termBlockNeedsReset(base, fontOnly) {
		t.Error("font change requires rebuilding the terminal")
	}
	copyOnly := base
	copyOnly.CopyOnSelect = true
	if !app.termBlockOptionsStale(block.OID, copyOnly) {
		t.Error("copy-on-select change did not mark options stale")
	}
	if termBlockNeedsReset(base, copyOnly) {
		t.Error("copy-on-select change requires rebuilding the terminal")
	}

	for name, change := range map[string]func(*termBlockResolved){
		"cursor shape":  func(o *termBlockResolved) { o.Cursor = term.CursorUnderline },
		"cursor blink":  func(o *termBlockResolved) { o.CursorBlink = false },
		"scrollback":    func(o *termBlockResolved) { o.Scrollback = 500 },
		"inline images": func(o *termBlockResolved) { o.DisableInlineImages = true },
		"connection":    func(o *termBlockResolved) { o.Connection = "ssh://box" },
	} {
		next := base
		change(&next)
		if !termBlockNeedsReset(base, next) {
			t.Errorf("%s change does not require rebuilding the terminal", name)
		}
	}
}

func TestSettingsFontCatalogRoundTripAndRange(t *testing.T) {
	famt, ok := settingsSpecByKey["term:fontfamily"]
	if !ok {
		t.Fatal("term:fontfamily missing from native settings catalog")
	}
	if famt.Kind != settingKindString || famt.Default != "" || famt.Section != "terminal" {
		t.Fatalf("term:fontfamily spec = %+v", famt)
	}
	size, ok := settingsSpecByKey["term:fontsize"]
	if !ok {
		t.Fatal("term:fontsize missing from native settings catalog")
	}
	if size.Kind != settingKindNumber || size.Default != "12" || size.Section != "terminal" ||
		size.Min != minTermFontSize || size.Max != maxTermFontSize || !size.IsNumber {
		t.Fatalf("term:fontsize spec = %+v", size)
	}
	for _, key := range []string{"term:cursor", "term:cursorblink"} {
		if _, ok := settingsSpecByKey[key]; !ok {
			t.Fatalf("%s missing from native settings catalog", key)
		}
	}
	for _, spec := range []settingSpec{famt, size} {
		for _, locale := range []string{i18n.LocaleEnglish, i18n.LocaleChinese} {
			if label := i18n.T(locale, spec.Label); label == "" || label == string(spec.Label) {
				t.Fatalf("%s label missing for %s", spec.Key, locale)
			}
			if desc := i18n.T(locale, spec.Description); desc == "" || desc == string(spec.Description) {
				t.Fatalf("%s description missing for %s", spec.Key, locale)
			}
		}
	}

	fake, client, rpc := newShellRPCFake(t, func(cmd string, raw json.RawMessage) (any, error) {
		return nil, nil
	})
	app := NewApp(client)
	defer app.Close()
	attachShellRPC(app, client, rpc)

	st := newSettingsState()
	st.loading = false
	st.settings = map[string]any{
		"term:fontfamily":  `"Hack"`,
		"term:fontsize":    float64(14),
		"term:cursor":      "bar",
		"term:cursorblink": true,
	}
	st.initSignals()
	if got := st.currentValue(famt); got != `"Hack"` {
		t.Fatalf("loaded font family = %q", got)
	}
	if got := st.currentValue(size); got != "14" {
		t.Fatalf("loaded font size = %q", got)
	}
	if got := st.currentValue(settingsSpecByKey["term:cursor"]); got != "bar" {
		t.Fatalf("loaded cursor = %q", got)
	}
	if !st.bools["term:cursorblink"].Peek() {
		t.Fatal("loaded cursor blink = false, want true")
	}

	st.values["term:fontfamily"].Set(`"Consolas"`)
	st.values["term:fontsize"].Set("18")
	st.values["term:cursor"].Set("underline")
	st.bools["term:cursorblink"].Set(false)
	app.saveSettings(st)
	waitForShellTest(t, "font settings setconfig", func() bool {
		return len(fake.callsOf("setconfig")) > 0
	})
	var updates map[string]any
	calls := fake.callsOf("setconfig")
	if err := json.Unmarshal(calls[0].Data, &updates); err != nil {
		t.Fatalf("decode setconfig: %v (%s)", err, calls[0].Data)
	}
	if updates["term:fontfamily"] != `"Consolas"` || updates["term:fontsize"] != float64(18) ||
		updates["term:cursor"] != "underline" || updates["term:cursorblink"] != false {
		t.Fatalf("font/cursor updates = %v", updates)
	}
	waitForShellTest(t, "font settings saved", func() bool {
		return !st.dirty.Get() && st.saveNotice != ""
	})

	st.values["term:fontsize"].Set("65")
	app.saveSettings(st)
	if !strings.Contains(st.saveErr, "Font size") || !strings.Contains(st.saveErr, "4") || !strings.Contains(st.saveErr, "64") {
		t.Fatalf("out-of-range font size error = %q", st.saveErr)
	}
	if got := len(fake.callsOf("setconfig")); got != 1 {
		t.Fatalf("out-of-range font size called setconfig: %d calls", got)
	}
	st.values["term:fontsize"].Set("4")
	app.saveSettings(st)
	waitForShellTest(t, "boundary font size setconfig", func() bool {
		return len(fake.callsOf("setconfig")) > 1
	})
	calls = fake.callsOf("setconfig")
	updates = nil
	if err := json.Unmarshal(calls[1].Data, &updates); err != nil {
		t.Fatalf("decode boundary setconfig: %v (%s)", err, calls[1].Data)
	}
	if updates["term:fontsize"] != float64(4) {
		t.Fatalf("boundary font size update = %v", updates)
	}
}
