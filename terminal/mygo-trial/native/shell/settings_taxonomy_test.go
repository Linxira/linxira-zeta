// SPDX-License-Identifier: Apache-2.0

package shell

import (
	"encoding/json"
	"testing"

	"github.com/egoist/mygo/ui"

	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/i18n"
)

func TestNativeSettingsTaxonomyCoversNewCategoriesAndFields(t *testing.T) {
	navBySection := map[string]settingsNavItem{}
	for _, item := range settingsTerminalNav {
		navBySection[item.Section] = item
		for _, locale := range []string{i18n.LocaleEnglish, i18n.LocaleChinese} {
			label := i18n.T(locale, item.Label)
			if label == "" || label == string(item.Label) {
				t.Fatalf("nav %s label missing for %s", item.Section, locale)
			}
		}
	}
	for _, section := range []string{"general", "appearance", "terminal", "notifications", "keyboard", "extensions", "tsp", "browser", "advanced"} {
		if _, ok := navBySection[section]; !ok {
			t.Fatalf("native settings nav missing section %q", section)
		}
	}

	zetaNavBySection := map[string]settingsNavItem{}
	for _, item := range settingsZetaNav {
		zetaNavBySection[item.Section] = item
		for _, locale := range []string{i18n.LocaleEnglish, i18n.LocaleChinese} {
			label := i18n.T(locale, item.Label)
			if label == "" || label == string(item.Label) {
				t.Fatalf("zeta nav %s label missing for %s", item.Section, locale)
			}
		}
	}
	for _, section := range []string{"agent", "models"} {
		if _, ok := zetaNavBySection[section]; !ok {
			t.Fatalf("native Zeta Code nav missing section %q", section)
		}
	}
	coreNavBySection := map[string]settingsNavItem{}
	for _, item := range settingsZetaCoreNav {
		coreNavBySection[item.Section] = item
		for _, locale := range []string{i18n.LocaleEnglish, i18n.LocaleChinese} {
			label := i18n.T(locale, item.Label)
			if label == "" || label == string(item.Label) {
				t.Fatalf("zeta core nav %s label missing for %s", item.Section, locale)
			}
		}
	}
	for _, section := range []string{zetaSectionServer, zetaSection2FA, zetaSectionChannels} {
		if _, ok := coreNavBySection[section]; !ok {
			t.Fatalf("native Zeta core nav missing section %q", section)
		}
	}

	expected := []struct {
		key     string
		section string
		kind    settingValueKind
		def     string
	}{
		{"window:theme", "appearance", settingKindString, "system"},
		{"window:glass", "appearance", settingKindString, "off"},
		{"window:transparent", "appearance", settingKindBool, "false"},
		{"window:opacity", "appearance", settingKindNumber, "0.8"},
		{"term:theme", "appearance", settingKindString, "default"},
		{"term:transparency", "appearance", settingKindNumber, "0.5"},
		{"tsp:native", "tsp", settingKindBool, "true"},
		{"tsp:foldwork", "tsp", settingKindBool, "true"},
		{"tsp:foldfinished", "tsp", settingKindBool, "false"},
		{"tsp:foldthinking", "tsp", settingKindBool, "false"},
		{"tsp:wrap", "tsp", settingKindString, "word"},
		{"tsp:chatstyle", "tsp", settingKindString, "reader"},
		{"tsp:diffstyle", "tsp", settingKindString, "inline"},
		{"tsp:thoughtlines", "tsp", settingKindBool, "true"},
		{"tsp:contextbar", "tsp", settingKindBool, "true"},
		{"plugins:enabled", "extensions", settingKindBool, "true"},
		{"plugins:updatecheck", "extensions", settingKindBool, "true"},
		{"plugins:disabled", "extensions", settingKindList, ""},
		{"plugins:grants", "extensions", settingKindList, ""},
		{"app:globalhotkey", "keyboard", settingKindString, ""},
		{"app:disablectrlshiftarrows", "keyboard", settingKindBool, "false"},
		{"term:allowbracketedpaste", "keyboard", settingKindBool, "true"},
		{"window:maxtabcachesize", "advanced", settingKindNumber, "10"},
		{"window:tilegapsize", "advanced", settingKindNumber, "3"},
		{"window:disablehardwareacceleration", "advanced", settingKindBool, "false"},
	}
	for _, want := range expected {
		spec, ok := settingsSpecByKey[want.key]
		if !ok {
			t.Fatalf("%s missing from native settings catalog", want.key)
		}
		if spec.Section != want.section || spec.Kind != want.kind || spec.Default != want.def {
			t.Fatalf("%s spec = %+v, want section=%s kind=%d default=%q", want.key, spec, want.section, want.kind, want.def)
		}
		for _, locale := range []string{i18n.LocaleEnglish, i18n.LocaleChinese} {
			if label := i18n.T(locale, spec.Label); label == "" || label == string(spec.Label) {
				t.Fatalf("%s label missing for %s", want.key, locale)
			}
			if desc := i18n.T(locale, spec.Description); desc == "" || desc == string(spec.Description) {
				t.Fatalf("%s description missing for %s", want.key, locale)
			}
		}
	}

	glass := settingsSpecByKey["window:glass"]
	if len(glass.Options) != 3 || glass.Options[0].Value != "off" || glass.Options[1].Value != "subtle" || glass.Options[2].Value != "regular" {
		t.Fatalf("window:glass options = %+v", glass.Options)
	}
	chat := settingsSpecByKey["tsp:chatstyle"]
	if len(chat.Options) != 3 || chat.Options[0].Value != "reader" || chat.Options[1].Value != "spine" || chat.Options[2].Value != "console" {
		t.Fatalf("tsp:chatstyle options = %+v", chat.Options)
	}
}

func TestNativeSettingsApplyNewFieldsAndLists(t *testing.T) {
	fake, client, rpc := newShellRPCFake(t, func(cmd string, raw json.RawMessage) (any, error) {
		switch cmd {
		case "getfullconfig":
			return map[string]any{"settings": map[string]any{
				"window:glass":     "off",
				"tsp:chatstyle":    "reader",
				"plugins:enabled":  true,
				"plugins:disabled": []any{"alpha", "beta"},
			}}, nil
		case "setconfig":
			return nil, nil
		}
		return nil, nil
	})
	app := NewApp(client)
	defer app.Close()
	attachShellRPC(app, client, rpc)

	st := newSettingsState()
	st.loading = false
	st.settings = map[string]any{
		"window:glass":     "off",
		"tsp:chatstyle":    "reader",
		"plugins:enabled":  true,
		"plugins:disabled": []any{"alpha", "beta"},
	}
	st.initSignals()
	if got := st.currentValue(settingsSpecByKey["plugins:disabled"]); got != "alpha, beta" {
		t.Fatalf("loaded plugin list = %q, want %q", got, "alpha, beta")
	}
	st.values["window:glass"].Set("regular")
	st.values["tsp:chatstyle"].Set("console")
	st.bools["plugins:enabled"].Set(false)
	st.values["plugins:disabled"].Set("alpha, gamma")
	app.saveSettings(st)
	waitForShellTest(t, "new settings setconfig", func() bool {
		return len(fake.callsOf("setconfig")) > 0
	})
	var updates map[string]any
	calls := fake.callsOf("setconfig")
	if err := json.Unmarshal(calls[0].Data, &updates); err != nil {
		t.Fatalf("decode setconfig: %v (%s)", err, calls[0].Data)
	}
	if updates["window:glass"] != "regular" || updates["tsp:chatstyle"] != "console" || updates["plugins:enabled"] != false {
		t.Fatalf("updates = %v", updates)
	}
	disabled, ok := updates["plugins:disabled"].([]any)
	if !ok || len(disabled) != 2 || disabled[0] != "alpha" || disabled[1] != "gamma" {
		t.Fatalf("plugins:disabled update = %#v", updates["plugins:disabled"])
	}
}

func TestNativeSettingsHostOnlyAndPerFieldReset(t *testing.T) {
	for _, key := range []string{
		"window:transparent", "window:opacity", "tsp:wrap", "tsp:foldwork",
		"plugins:enabled", "debug:webglstatus", "term:osc52", "autoupdate:enabled",
	} {
		spec, ok := settingsSpecByKey[key]
		if !ok {
			t.Fatalf("%s missing from native settings catalog", key)
		}
		if !spec.HostOnly {
			t.Fatalf("%s should be marked HostOnly", key)
		}
	}
	for _, key := range []string{
		"window:theme", "window:glass", "term:theme", "term:fontsize",
		"app:language", "web:defaulturl", "window:reducedmotion",
	} {
		spec, ok := settingsSpecByKey[key]
		if !ok {
			t.Fatalf("%s missing from native settings catalog", key)
		}
		if spec.HostOnly {
			t.Fatalf("%s is native-effective and must not be marked HostOnly", key)
		}
	}

	fake, client, rpc := newShellRPCFake(t, func(cmd string, raw json.RawMessage) (any, error) {
		switch cmd {
		case "getfullconfig":
			return map[string]any{"settings": map[string]any{
				"window:glass": "regular",
				"term:theme":   "dracula",
			}}, nil
		case "setconfig":
			return nil, nil
		}
		return nil, nil
	})
	app := NewApp(client)
	defer app.Close()
	attachShellRPC(app, client, rpc)

	st := newSettingsState()
	st.loading = false
	st.settings = map[string]any{
		"window:glass": "regular",
		"term:theme":   "dracula",
	}
	st.initSignals()
	glass := settingsSpecByKey["window:glass"]
	if st.isDefaultField(glass) {
		t.Fatal("overridden window:glass reported as default")
	}
	st.resetField(glass)
	if got := st.currentValue(glass); got != "off" {
		t.Fatalf("reset window:glass display = %q, want off", got)
	}
	if st.isDefaultField(glass) != true {
		t.Fatal("reset window:glass is not at its default")
	}
	app.saveSettings(st)
	waitForShellTest(t, "per-field reset setconfig", func() bool {
		return len(fake.callsOf("setconfig")) > 0
	})
	calls := fake.callsOf("setconfig")
	var updates map[string]any
	if err := json.Unmarshal(calls[0].Data, &updates); err != nil {
		t.Fatalf("decode setconfig: %v (%s)", err, calls[0].Data)
	}
	value, present := updates["window:glass"]
	if !present || value != nil {
		t.Fatalf("window:glass reset update = %#v (present=%v), want null", value, present)
	}
	if _, ok := updates["term:theme"]; ok {
		t.Fatalf("unchanged term:theme was included in reset update: %v", updates)
	}
	waitForShellTest(t, "per-field reset saved", func() bool {
		return !st.dirty.Get() && st.saveNotice != ""
	})
	if _, exists := st.settings["window:glass"]; exists {
		t.Fatalf("reset field stayed in local settings cache: %v", st.settings)
	}
}

func TestNativeSettingsPerFieldResetButton(t *testing.T) {
	app := NewApp(nil)
	defer app.Close()
	st := newSettingsState()
	st.loading = false
	st.settings = map[string]any{"window:glass": "regular"}
	st.initSignals()
	glass := settingsSpecByKey["window:glass"]
	tt := ui.NewTester(func() {
		app.renderSettingsField(st, glass)
	}, 900, 500)
	defer tt.Close()
	if !tt.HasText("Reset to default") {
		t.Fatalf("overridden field missing reset control: %v", tt.Texts())
	}
	if err := tt.Click("Reset to default"); err != nil {
		t.Fatalf("click per-field reset: %v", err)
	}
	tt.Frame()
	if got := st.currentValue(glass); got != "off" {
		t.Fatalf("window:glass after per-field reset = %q, want off", got)
	}
	if !st.resetKeys["window:glass"] {
		t.Fatal("per-field reset did not record a pending null reset")
	}
}

func TestNativeSettingsSearchMatchesKeysAndNewSectionsRender(t *testing.T) {
	_, client, rpc := newShellRPCFake(t, func(cmd string, raw json.RawMessage) (any, error) {
		switch cmd {
		case "getfullconfig":
			return map[string]any{"settings": map[string]any{"app:language": "en"}}, nil
		}
		return nil, nil
	})
	app := NewApp(client)
	defer app.Close()
	attachShellRPC(app, client, rpc)
	app.Snapshot.Set(testSnapshot("notes", nil))
	app.Tabs.Set([]TabEntry{{ID: "tab-1", Name: "Work"}})
	app.Workspaces.Set([]WorkspaceEntry{{ID: "ws-1", Name: "Main", Active: true}})
	tt := ui.NewTester(app.View, 1200, 900)
	defer tt.Close()
	tt.Key(ui.Cmd, ui.KeyComma)
	tt.Frame()
	var st *settingsState
	waitForShellTestUI(t, tt, "settings load", func() bool {
		st = app.settingsStates[settingsDialogStateKey]
		return st != nil && !st.loading && len(st.initial) > 0
	})
	tt.Frame()

	for _, tc := range []struct {
		section string
		want    []string
	}{
		{"appearance", []string{"Appearance preview", "Application theme", "Window glass", "Window opacity", "Terminal theme", "Follow appearance"}},
		{"tsp", []string{"Native TSP renderer", "Fold agent work", "Fold finished work", "Fold thoughts", "Chat style", "Diff layout", "Show context bar"}},
		{"extensions", []string{"Enable extensions", "Check for plugin updates", "Disabled plugin IDs", "Plugin permission grants"}},
		{"keyboard", []string{"Global hotkey", "Disable Ctrl+Shift+Arrow shortcuts", "Option as Meta", "Keyboard shortcuts", "Open settings"}},
		{"advanced", []string{"Disable hardware acceleration", "Tab cache size", "Pane gap size", "Log WebGL status", "Host-only setting"}},
	} {
		app.selectSettingsSection(st, "terminal-"+tc.section)
		tt.Frame()
		for _, want := range tc.want {
			if !tt.HasText(want) {
				t.Errorf("section %s missing %q; texts=%v", tc.section, want, tt.Texts())
			}
		}
	}

	// Search matches raw keys as well as labels/descriptions.
	st.query.Set("tsp:foldwork")
	tt.Frame()
	if !tt.HasText("Fold agent work") {
		t.Fatalf("search by key did not find Fold agent work: %v", tt.Texts())
	}
	st.query.Set("glass")
	tt.Frame()
	if !tt.HasText("Window glass") {
		t.Fatalf("search did not find Window glass: %v", tt.Texts())
	}
	if tt.HasText("window:glass") {
		t.Fatalf("search result leaked raw key: %v", tt.Texts())
	}
	st.query.Set("no-such-setting")
	tt.Frame()
	if !tt.HasText("No settings match") {
		t.Fatalf("empty search state missing: %v", tt.Texts())
	}
}

func TestNativeSettingsPluginMasterSwitchGatesDependents(t *testing.T) {
	st := newSettingsState()
	st.settings = map[string]any{"plugins:enabled": true}
	st.initSignals()
	for _, key := range []string{"plugins:updatecheck", "plugins:disabled", "plugins:grants"} {
		spec := settingsSpecByKey[key]
		if spec.DisabledByKey != "plugins:enabled" || spec.DisabledByValue != "true" {
			t.Fatalf("%s dependency = %q/%q, want plugins:enabled/true", key, spec.DisabledByKey, spec.DisabledByValue)
		}
		if settingDisabled(st, spec) {
			t.Fatalf("%s disabled while plugins:enabled is true", key)
		}
	}
	if settingDisabled(st, settingsSpecByKey["plugins:enabled"]) {
		t.Fatal("plugins:enabled should never be gated by itself")
	}
	st.bools["plugins:enabled"].Set(false)
	for _, key := range []string{"plugins:updatecheck", "plugins:disabled", "plugins:grants"} {
		if !settingDisabled(st, settingsSpecByKey[key]) {
			t.Fatalf("%s stayed enabled while plugins:enabled is false", key)
		}
	}

	app := NewApp(nil)
	defer app.Close()
	tt := ui.NewTester(func() {
		app.renderSettingsField(st, settingsSpecByKey["plugins:updatecheck"])
	}, 800, 400)
	defer tt.Close()
	before := st.bools["plugins:updatecheck"].Peek()
	if err := tt.Click("Check for plugin updates"); err == nil {
		tt.Frame()
		if st.bools["plugins:updatecheck"].Peek() != before {
			t.Fatal("disabled plugin update-check control toggled")
		}
	}
}
