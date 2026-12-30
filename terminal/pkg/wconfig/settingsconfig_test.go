// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package wconfig

import (
	"encoding/json"
	"os"
	"path/filepath"
	"reflect"
	"testing"

	"github.com/wavetermdev/waveterm/pkg/util/utilfn"
	"github.com/wavetermdev/waveterm/pkg/wavebase"
	"github.com/wavetermdev/waveterm/pkg/waveobj"
)

// A false terminal:disablewebgl is the explicit WebGL opt-in. The field must
// therefore be a pointer: a plain bool with omitempty is dropped from the
// GetFullConfig JSON payload, making the frontend unable to distinguish
// "user chose false" from "setting absent".
func TestDefaultAgentRendererIsTui(t *testing.T) {
	configDir := t.TempDir()
	oldConfigHome := wavebase.ConfigHome_VarCache
	wavebase.ConfigHome_VarCache = configDir
	t.Cleanup(func() {
		wavebase.ConfigHome_VarCache = oldConfigHome
	})

	fullConfig := ReadFullConfig()
	if fullConfig.Settings.AgentRenderer != "tui" {
		t.Fatalf("default agent:renderer = %q, want tui", fullConfig.Settings.AgentRenderer)
	}
}

func TestDefaultWindowLayoutIsTiled(t *testing.T) {
	configDir := t.TempDir()
	oldConfigHome := wavebase.ConfigHome_VarCache
	wavebase.ConfigHome_VarCache = configDir
	t.Cleanup(func() {
		wavebase.ConfigHome_VarCache = oldConfigHome
	})

	fullConfig := ReadFullConfig()
	if fullConfig.Settings.WindowLayout != "tiled" {
		t.Fatalf("default window:layout = %q, want tiled", fullConfig.Settings.WindowLayout)
	}
}

func TestWindowLayoutValueSurvivesFullConfig(t *testing.T) {
	configDir := t.TempDir()
	oldConfigHome := wavebase.ConfigHome_VarCache
	wavebase.ConfigHome_VarCache = configDir
	t.Cleanup(func() {
		wavebase.ConfigHome_VarCache = oldConfigHome
	})
	if err := os.WriteFile(filepath.Join(configDir, SettingsFile), []byte(`{"window:layout": "studio"}`), 0o600); err != nil {
		t.Fatalf("write settings.json: %v", err)
	}

	fullConfig := ReadFullConfig()
	if fullConfig.Settings.WindowLayout != "studio" {
		t.Fatalf("window:layout = %q, want studio", fullConfig.Settings.WindowLayout)
	}

	data, err := json.Marshal(fullConfig)
	if err != nil {
		t.Fatalf("marshal full config: %v", err)
	}
	var payload struct {
		Settings map[string]any `json:"settings"`
	}
	if err := json.Unmarshal(data, &payload); err != nil {
		t.Fatalf("unmarshal full config: %v", err)
	}
	if got := payload.Settings[ConfigKey_WindowLayout]; got != "studio" {
		t.Fatalf("window:layout payload = %v, want studio", got)
	}
}

func TestTermDisableWebGlFalseSurvivesFullConfig(t *testing.T) {
	configDir := t.TempDir()
	oldConfigHome := wavebase.ConfigHome_VarCache
	wavebase.ConfigHome_VarCache = configDir
	t.Cleanup(func() {
		wavebase.ConfigHome_VarCache = oldConfigHome
	})
	if err := os.WriteFile(filepath.Join(configDir, SettingsFile), []byte(`{"term:disablewebgl": false}`), 0o600); err != nil {
		t.Fatalf("write settings.json: %v", err)
	}

	fullConfig := ReadFullConfig()
	if fullConfig.Settings.TermDisableWebGl == nil {
		t.Fatal("term:disablewebgl is nil after merge; explicit false was lost")
	}
	if *fullConfig.Settings.TermDisableWebGl {
		t.Fatalf("term:disablewebgl = true, want false")
	}

	data, err := json.Marshal(fullConfig)
	if err != nil {
		t.Fatalf("marshal full config: %v", err)
	}
	var payload struct {
		Settings map[string]any `json:"settings"`
	}
	if err := json.Unmarshal(data, &payload); err != nil {
		t.Fatalf("unmarshal full config: %v", err)
	}
	value, ok := payload.Settings["term:disablewebgl"]
	if !ok {
		t.Fatal("term:disablewebgl omitted from full config JSON; frontend cannot see the opt-in")
	}
	if value != false {
		t.Fatalf("term:disablewebgl = %v, want false", value)
	}
}

func TestNotificationSettingsRoundTrip(t *testing.T) {
	configDir := t.TempDir()
	oldConfigHome := wavebase.ConfigHome_VarCache
	wavebase.ConfigHome_VarCache = configDir
	t.Cleanup(func() {
		wavebase.ConfigHome_VarCache = oldConfigHome
	})

	fullConfig := ReadFullConfig()
	if fullConfig.Settings.TermUpdateNotifications == nil || !*fullConfig.Settings.TermUpdateNotifications {
		t.Fatalf("default term:updatenotifications = %v, want true", fullConfig.Settings.TermUpdateNotifications)
	}
	if fullConfig.Settings.TermNotificationSound != "zeta" {
		t.Fatalf("default term:notificationsound = %q, want zeta", fullConfig.Settings.TermNotificationSound)
	}

	// The setconfig RPC path accepts the new keys and persists explicit false.
	if err := SetBaseConfigValue(waveobj.MetaMapType{
		ConfigKey_TermUpdateNotifications:  false,
		ConfigKey_TermNotificationSound:    "none",
		ConfigKey_TermDesktopNotifications: false,
		ConfigKey_TermBellSound:            true,
	}); err != nil {
		t.Fatalf("set notification settings: %v", err)
	}
	fullConfig = ReadFullConfig()
	if fullConfig.Settings.TermUpdateNotifications == nil || *fullConfig.Settings.TermUpdateNotifications {
		t.Fatalf("term:updatenotifications = %v, want explicit false", fullConfig.Settings.TermUpdateNotifications)
	}
	if fullConfig.Settings.TermNotificationSound != "none" {
		t.Fatalf("term:notificationsound = %q, want none", fullConfig.Settings.TermNotificationSound)
	}
	if fullConfig.Settings.TermDesktopNotifications == nil || *fullConfig.Settings.TermDesktopNotifications {
		t.Fatalf("term:desktopnotifications = %v, want explicit false", fullConfig.Settings.TermDesktopNotifications)
	}
	if fullConfig.Settings.TermBellSound == nil || !*fullConfig.Settings.TermBellSound {
		t.Fatalf("term:bellsound = %v, want explicit true", fullConfig.Settings.TermBellSound)
	}

	data, err := json.Marshal(fullConfig)
	if err != nil {
		t.Fatalf("marshal full config: %v", err)
	}
	var payload struct {
		Settings map[string]any `json:"settings"`
	}
	if err := json.Unmarshal(data, &payload); err != nil {
		t.Fatalf("unmarshal full config: %v", err)
	}
	if got, ok := payload.Settings[ConfigKey_TermUpdateNotifications]; !ok || got != false {
		t.Fatalf("term:updatenotifications payload = %v (present=%v), want false", got, ok)
	}
	if got, ok := payload.Settings[ConfigKey_TermNotificationSound]; !ok || got != "none" {
		t.Fatalf("term:notificationsound payload = %v (present=%v), want none", got, ok)
	}
}

func TestSetConnectionsConfigValueMergesAndDeletesEmptyEntry(t *testing.T) {
	configDir := t.TempDir()
	oldConfigHome := wavebase.ConfigHome_VarCache
	wavebase.ConfigHome_VarCache = configDir
	t.Cleanup(func() {
		wavebase.ConfigHome_VarCache = oldConfigHome
	})

	if err := SetConnectionsConfigValue("prod", waveobj.MetaMapType{
		"ssh:hostname":     "prod.example",
		"ssh:user":         "lin",
		"ssh:port":         "2222",
		"ssh:identityfile": []string{"~/.ssh/id_ed25519"},
	}); err != nil {
		t.Fatalf("set connection: %v", err)
	}
	cfg, cerrs := ReadWaveHomeConfigFile(ConnectionsFile)
	if len(cerrs) > 0 {
		t.Fatalf("read connections: %v", cerrs)
	}
	prod := cfg.GetMap("prod")
	if prod == nil || prod["ssh:hostname"] != "prod.example" || prod["ssh:user"] != "lin" || prod["ssh:port"] != "2222" {
		t.Fatalf("stored connection = %+v", prod)
	}

	// nil removes one key while keeping the rest of the entry.
	if err := SetConnectionsConfigValue("prod", waveobj.MetaMapType{"ssh:user": nil}); err != nil {
		t.Fatalf("delete key: %v", err)
	}
	cfg, cerrs = ReadWaveHomeConfigFile(ConnectionsFile)
	if len(cerrs) > 0 {
		t.Fatalf("read connections after key delete: %v", cerrs)
	}
	prod = cfg.GetMap("prod")
	if prod == nil || prod["ssh:hostname"] != "prod.example" || prod["ssh:port"] != "2222" {
		t.Fatalf("connection after key delete = %+v", prod)
	}
	if _, ok := prod["ssh:user"]; ok {
		t.Fatalf("ssh:user survived nil delete: %+v", prod)
	}

	// Removing the remaining keys drops the empty connection entry so the
	// backend no longer lists it in getfullconfig/connlist.
	if err := SetConnectionsConfigValue("prod", waveobj.MetaMapType{
		"ssh:hostname":     nil,
		"ssh:port":         nil,
		"ssh:identityfile": nil,
	}); err != nil {
		t.Fatalf("delete connection: %v", err)
	}
	cfg, cerrs = ReadWaveHomeConfigFile(ConnectionsFile)
	if len(cerrs) > 0 {
		t.Fatalf("read connections after entry delete: %v", cerrs)
	}
	if cfg.GetMap("prod") != nil {
		t.Fatalf("empty connection entry survived: %+v", cfg)
	}
}

func TestTabResourceSettingsRoundTrip(t *testing.T) {
	configDir := t.TempDir()
	oldConfigHome := wavebase.ConfigHome_VarCache
	wavebase.ConfigHome_VarCache = configDir
	t.Cleanup(func() {
		wavebase.ConfigHome_VarCache = oldConfigHome
	})

	fullConfig := ReadFullConfig()
	if fullConfig.Settings.AppTabResourceHoverDelay == nil || *fullConfig.Settings.AppTabResourceHoverDelay != 2000 {
		t.Fatalf("default app:tabresourcehoverdelay = %v, want 2000", fullConfig.Settings.AppTabResourceHoverDelay)
	}
	if fullConfig.Settings.AppTabResourceProcessLimit == nil || *fullConfig.Settings.AppTabResourceProcessLimit != 0 {
		t.Fatalf("default app:tabresourceprocesslimit = %v, want 0", fullConfig.Settings.AppTabResourceProcessLimit)
	}
	if err := SetBaseConfigValue(waveobj.MetaMapType{
		ConfigKey_AppAddMenuHoverDelay:       int64(1200),
		ConfigKey_AppTabResourceHoverDelay:   int64(2500),
		ConfigKey_AppTabResourceProcessLimit: int64(0),
		ConfigKey_AppTabResourceCPUAlert:     float64(80),
		ConfigKey_AppTabResourceMemAlertMB:   int64(2048),
	}); err != nil {
		t.Fatalf("set tab resource settings: %v", err)
	}
	fullConfig = ReadFullConfig()
	if fullConfig.Settings.AppAddMenuHoverDelay == nil || *fullConfig.Settings.AppAddMenuHoverDelay != 1200 {
		t.Fatalf("app:addmenuhoverdelay = %v, want 1200", fullConfig.Settings.AppAddMenuHoverDelay)
	}
	if fullConfig.Settings.AppTabResourceHoverDelay == nil || *fullConfig.Settings.AppTabResourceHoverDelay != 2500 {
		t.Fatalf("app:tabresourcehoverdelay = %v, want 2500", fullConfig.Settings.AppTabResourceHoverDelay)
	}
	if fullConfig.Settings.AppTabResourceProcessLimit == nil || *fullConfig.Settings.AppTabResourceProcessLimit != 0 {
		t.Fatalf("app:tabresourceprocesslimit = %v, want explicit 0", fullConfig.Settings.AppTabResourceProcessLimit)
	}
	if fullConfig.Settings.AppTabResourceCPUAlert == nil || *fullConfig.Settings.AppTabResourceCPUAlert != 80 {
		t.Fatalf("app:tabresourcecpualert = %v, want 80", fullConfig.Settings.AppTabResourceCPUAlert)
	}
	if fullConfig.Settings.AppTabResourceMemAlertMB == nil || *fullConfig.Settings.AppTabResourceMemAlertMB != 2048 {
		t.Fatalf("app:tabresourcememalertmb = %v, want 2048", fullConfig.Settings.AppTabResourceMemAlertMB)
	}
}

func TestGlassThemeTspAndPluginDefaults(t *testing.T) {
	configDir := t.TempDir()
	oldConfigHome := wavebase.ConfigHome_VarCache
	wavebase.ConfigHome_VarCache = configDir
	t.Cleanup(func() {
		wavebase.ConfigHome_VarCache = oldConfigHome
	})

	fullConfig := ReadFullConfig()
	if fullConfig.Settings.WindowGlass != "off" {
		t.Fatalf("default window:glass = %q, want off", fullConfig.Settings.WindowGlass)
	}
	if fullConfig.Settings.WindowTheme != "system" {
		t.Fatalf("default window:theme = %q, want system", fullConfig.Settings.WindowTheme)
	}
	if fullConfig.Settings.TspNative == nil || !*fullConfig.Settings.TspNative {
		t.Fatalf("default tsp:native = %v, want true", fullConfig.Settings.TspNative)
	}
	if fullConfig.Settings.TspFoldWork == nil || !*fullConfig.Settings.TspFoldWork {
		t.Fatalf("default tsp:foldwork = %v, want true", fullConfig.Settings.TspFoldWork)
	}
	if fullConfig.Settings.TspFoldFinished == nil || *fullConfig.Settings.TspFoldFinished {
		t.Fatalf("default tsp:foldfinished = %v, want false", fullConfig.Settings.TspFoldFinished)
	}
	if fullConfig.Settings.TspFoldThinking == nil || *fullConfig.Settings.TspFoldThinking {
		t.Fatalf("default tsp:foldthinking = %v, want false", fullConfig.Settings.TspFoldThinking)
	}
	if fullConfig.Settings.TspWrap != "word" {
		t.Fatalf("default tsp:wrap = %q, want word", fullConfig.Settings.TspWrap)
	}
	if fullConfig.Settings.TspChatStyle != "reader" {
		t.Fatalf("default tsp:chatstyle = %q, want reader", fullConfig.Settings.TspChatStyle)
	}
	if fullConfig.Settings.TspDiffStyle != "inline" {
		t.Fatalf("default tsp:diffstyle = %q, want inline", fullConfig.Settings.TspDiffStyle)
	}
	if fullConfig.Settings.TspThoughtLines == nil || !*fullConfig.Settings.TspThoughtLines {
		t.Fatalf("default tsp:thoughtlines = %v, want true", fullConfig.Settings.TspThoughtLines)
	}
	if fullConfig.Settings.TspContextBar == nil || !*fullConfig.Settings.TspContextBar {
		t.Fatalf("default tsp:contextbar = %v, want true", fullConfig.Settings.TspContextBar)
	}
	if fullConfig.Settings.PluginsEnabled == nil || !*fullConfig.Settings.PluginsEnabled {
		t.Fatalf("default plugins:enabled = %v, want true", fullConfig.Settings.PluginsEnabled)
	}
	if fullConfig.Settings.PluginsUpdateCheck == nil || !*fullConfig.Settings.PluginsUpdateCheck {
		t.Fatalf("default plugins:updatecheck = %v, want true", fullConfig.Settings.PluginsUpdateCheck)
	}
	if len(fullConfig.Settings.PluginsDisabled) != 0 || len(fullConfig.Settings.PluginsGrants) != 0 {
		t.Fatalf("default plugin lists = %v / %v, want empty", fullConfig.Settings.PluginsDisabled, fullConfig.Settings.PluginsGrants)
	}
}

func TestNewSettingValidationClampingAndExplicitFalse(t *testing.T) {
	configDir := t.TempDir()
	oldConfigHome := wavebase.ConfigHome_VarCache
	wavebase.ConfigHome_VarCache = configDir
	t.Cleanup(func() {
		wavebase.ConfigHome_VarCache = oldConfigHome
	})

	if err := SetBaseConfigValue(waveobj.MetaMapType{
		ConfigKey_WindowGlass:     "regular",
		ConfigKey_WindowTheme:     "dark",
		ConfigKey_TspNative:       false,
		ConfigKey_TspFoldFinished: true,
		ConfigKey_TspFoldThinking: true,
		ConfigKey_TspWrap:         "char",
		ConfigKey_TspChatStyle:    "console",
		ConfigKey_TspDiffStyle:    "split",
		ConfigKey_TspThoughtLines: false,
		ConfigKey_PluginsDisabled: []interface{}{"alpha", "beta"},
		ConfigKey_PluginsGrants:   []string{"alpha:read"},
		ConfigKey_TermFontSize:    999.0,
		ConfigKey_TermScrollback:  int64(-5),
		ConfigKey_WindowOpacity:   2.5,
	}); err != nil {
		t.Fatalf("set new settings: %v", err)
	}

	fullConfig := ReadFullConfig()
	if fullConfig.Settings.WindowGlass != "regular" || fullConfig.Settings.WindowTheme != "dark" {
		t.Fatalf("theme/glass = %q/%q", fullConfig.Settings.WindowTheme, fullConfig.Settings.WindowGlass)
	}
	if fullConfig.Settings.TspNative == nil || *fullConfig.Settings.TspNative {
		t.Fatalf("tsp:native = %v, want explicit false", fullConfig.Settings.TspNative)
	}
	if fullConfig.Settings.TspThoughtLines == nil || *fullConfig.Settings.TspThoughtLines {
		t.Fatalf("tsp:thoughtlines = %v, want explicit false", fullConfig.Settings.TspThoughtLines)
	}
	if fullConfig.Settings.TspFoldFinished == nil || !*fullConfig.Settings.TspFoldFinished {
		t.Fatalf("tsp:foldfinished = %v, want true", fullConfig.Settings.TspFoldFinished)
	}
	if fullConfig.Settings.TspFoldThinking == nil || !*fullConfig.Settings.TspFoldThinking {
		t.Fatalf("tsp:foldthinking = %v, want true", fullConfig.Settings.TspFoldThinking)
	}
	if fullConfig.Settings.TspWrap != "char" || fullConfig.Settings.TspChatStyle != "console" || fullConfig.Settings.TspDiffStyle != "split" {
		t.Fatalf("tsp wrap/chatstyle/diffstyle = %q/%q/%q", fullConfig.Settings.TspWrap, fullConfig.Settings.TspChatStyle, fullConfig.Settings.TspDiffStyle)
	}
	if len(fullConfig.Settings.PluginsDisabled) != 2 || fullConfig.Settings.PluginsDisabled[0] != "alpha" || fullConfig.Settings.PluginsDisabled[1] != "beta" {
		t.Fatalf("plugins:disabled = %v", fullConfig.Settings.PluginsDisabled)
	}
	if len(fullConfig.Settings.PluginsGrants) != 1 || fullConfig.Settings.PluginsGrants[0] != "alpha:read" {
		t.Fatalf("plugins:grants = %v", fullConfig.Settings.PluginsGrants)
	}
	if fullConfig.Settings.TermFontSize != 64 {
		t.Fatalf("term:fontsize = %v, want clamped 64", fullConfig.Settings.TermFontSize)
	}
	if fullConfig.Settings.TermScrollback == nil || *fullConfig.Settings.TermScrollback != 0 {
		t.Fatalf("term:scrollback = %v, want clamped 0", fullConfig.Settings.TermScrollback)
	}
	if fullConfig.Settings.WindowOpacity == nil || *fullConfig.Settings.WindowOpacity != 1 {
		t.Fatalf("window:opacity = %v, want clamped 1", fullConfig.Settings.WindowOpacity)
	}

	data, err := json.Marshal(fullConfig)
	if err != nil {
		t.Fatalf("marshal full config: %v", err)
	}
	var payload struct {
		Settings map[string]any `json:"settings"`
	}
	if err := json.Unmarshal(data, &payload); err != nil {
		t.Fatalf("unmarshal full config: %v", err)
	}
	if got, ok := payload.Settings[ConfigKey_TspNative]; !ok || got != false {
		t.Fatalf("tsp:native payload = %v (present=%v), want false", got, ok)
	}

	if err := SetBaseConfigValue(waveobj.MetaMapType{
		ConfigKey_PluginsDisabled: []interface{}{" alpha ", "alpha", "", "beta"},
		ConfigKey_PluginsGrants:   []interface{}{"alpha:read", " alpha:read ", "beta:write"},
	}); err != nil {
		t.Fatalf("normalize plugin lists: %v", err)
	}
	fullConfig = ReadFullConfig()
	if len(fullConfig.Settings.PluginsDisabled) != 2 || fullConfig.Settings.PluginsDisabled[0] != "alpha" || fullConfig.Settings.PluginsDisabled[1] != "beta" {
		t.Fatalf("normalized plugins:disabled = %v", fullConfig.Settings.PluginsDisabled)
	}
	if len(fullConfig.Settings.PluginsGrants) != 2 || fullConfig.Settings.PluginsGrants[0] != "alpha:read" || fullConfig.Settings.PluginsGrants[1] != "beta:write" {
		t.Fatalf("normalized plugins:grants = %v", fullConfig.Settings.PluginsGrants)
	}

	if err := SetBaseConfigValue(waveobj.MetaMapType{ConfigKey_WindowGlass: "bogus"}); err == nil {
		t.Fatal("invalid window:glass enum was accepted")
	}
	if err := SetBaseConfigValue(waveobj.MetaMapType{ConfigKey_PluginsDisabled: []interface{}{"ok", 7}}); err == nil {
		t.Fatal("non-string plugins:disabled element was accepted")
	}
	if err := SetBaseConfigValue(waveobj.MetaMapType{ConfigKey_WindowGlass: nil}); err != nil {
		t.Fatalf("reset window:glass: %v", err)
	}
	if got := ReadFullConfig().Settings.WindowGlass; got != "off" {
		t.Fatalf("window:glass after reset = %q, want default off", got)
	}
}

func TestTermFontWeightAndLineHeightClamp(t *testing.T) {
	configDir := t.TempDir()
	oldConfigHome := wavebase.ConfigHome_VarCache
	wavebase.ConfigHome_VarCache = configDir
	t.Cleanup(func() {
		wavebase.ConfigHome_VarCache = oldConfigHome
	})

	fullConfig := ReadFullConfig()
	if fullConfig.Settings.TermFontWeight == nil || *fullConfig.Settings.TermFontWeight != 400 {
		t.Fatalf("default term:fontweight = %v, want 400", fullConfig.Settings.TermFontWeight)
	}
	if fullConfig.Settings.TermLineHeight == nil || *fullConfig.Settings.TermLineHeight != 1 {
		t.Fatalf("default term:lineheight = %v, want 1", fullConfig.Settings.TermLineHeight)
	}
	if err := SetBaseConfigValue(waveobj.MetaMapType{
		ConfigKey_TermFontWeight: int64(950),
		ConfigKey_TermLineHeight: 3.5,
	}); err != nil {
		t.Fatalf("set font weight/line height: %v", err)
	}
	fullConfig = ReadFullConfig()
	if fullConfig.Settings.TermFontWeight == nil || *fullConfig.Settings.TermFontWeight != 900 {
		t.Fatalf("clamped term:fontweight = %v, want 900", fullConfig.Settings.TermFontWeight)
	}
	if fullConfig.Settings.TermLineHeight == nil || *fullConfig.Settings.TermLineHeight != 2 {
		t.Fatalf("clamped term:lineheight = %v, want 2", fullConfig.Settings.TermLineHeight)
	}
	if err := SetBaseConfigValue(waveobj.MetaMapType{ConfigKey_TermFontWeight: nil, ConfigKey_TermLineHeight: nil}); err != nil {
		t.Fatalf("reset font weight/line height: %v", err)
	}
	fullConfig = ReadFullConfig()
	if fullConfig.Settings.TermFontWeight == nil || *fullConfig.Settings.TermFontWeight != 400 {
		t.Fatalf("reset term:fontweight = %v, want default 400", fullConfig.Settings.TermFontWeight)
	}
	if fullConfig.Settings.TermLineHeight == nil || *fullConfig.Settings.TermLineHeight != 1 {
		t.Fatalf("reset term:lineheight = %v, want default 1", fullConfig.Settings.TermLineHeight)
	}
}

func TestSettingsSchemaCoversNewKeysAndConstraints(t *testing.T) {
	data, err := os.ReadFile(filepath.Join("..", "..", "schema", "settings.json"))
	if err != nil {
		t.Fatalf("read settings schema: %v", err)
	}
	var schemaDoc struct {
		Defs map[string]struct {
			Properties map[string]struct {
				Type    string   `json:"type"`
				Enum    []string `json:"enum"`
				Minimum *float64 `json:"minimum"`
				Maximum *float64 `json:"maximum"`
			} `json:"properties"`
		} `json:"$defs"`
	}
	if err := json.Unmarshal(data, &schemaDoc); err != nil {
		t.Fatalf("parse settings schema: %v", err)
	}
	props := schemaDoc.Defs["SettingsType"].Properties
	for _, key := range []string{
		"window:theme", "window:glass",
		"tsp:native", "tsp:foldwork", "tsp:foldfinished", "tsp:foldthinking",
		"tsp:wrap", "tsp:chatstyle", "tsp:diffstyle", "tsp:thoughtlines", "tsp:contextbar",
		"plugins:enabled", "plugins:updatecheck", "plugins:disabled", "plugins:grants",
	} {
		if _, ok := props[key]; !ok {
			t.Fatalf("schema missing key %q", key)
		}
	}
	glass := props["window:glass"]
	if glass.Type != "string" || len(glass.Enum) != 3 || glass.Enum[0] != "off" || glass.Enum[1] != "subtle" || glass.Enum[2] != "regular" {
		t.Fatalf("window:glass schema = %+v", glass)
	}
	theme := props["window:theme"]
	if theme.Type != "string" || len(theme.Enum) != 3 || theme.Enum[0] != "system" {
		t.Fatalf("window:theme schema = %+v", theme)
	}
	if props["tsp:native"].Type != "boolean" || props["tsp:wrap"].Type != "string" || len(props["tsp:wrap"].Enum) != 3 {
		t.Fatalf("tsp schema mismatch")
	}
	if len(props["tsp:chatstyle"].Enum) != 3 || props["tsp:chatstyle"].Enum[0] != "reader" {
		t.Fatalf("tsp:chatstyle schema = %+v", props["tsp:chatstyle"])
	}
	if len(props["tsp:diffstyle"].Enum) != 2 || props["tsp:diffstyle"].Enum[0] != "inline" {
		t.Fatalf("tsp:diffstyle schema = %+v", props["tsp:diffstyle"])
	}
	if props["plugins:disabled"].Type != "array" || props["plugins:enabled"].Type != "boolean" {
		t.Fatalf("plugins schema mismatch")
	}
	fontSize := props["term:fontsize"]
	if fontSize.Minimum == nil || *fontSize.Minimum != 4 || fontSize.Maximum == nil || *fontSize.Maximum != 64 {
		t.Fatalf("term:fontsize schema = %+v", fontSize)
	}
}

func TestSettingsSchemaMatchesSettingsTypeKeys(t *testing.T) {
	data, err := os.ReadFile(filepath.Join("..", "..", "schema", "settings.json"))
	if err != nil {
		t.Fatalf("read settings schema: %v", err)
	}
	var schemaDoc struct {
		Defs map[string]struct {
			Properties map[string]json.RawMessage `json:"properties"`
		} `json:"$defs"`
	}
	if err := json.Unmarshal(data, &schemaDoc); err != nil {
		t.Fatalf("parse settings schema: %v", err)
	}
	props := schemaDoc.Defs["SettingsType"].Properties
	ctype := reflect.TypeOf(SettingsType{})
	for i := 0; i < ctype.NumField(); i++ {
		key := utilfn.GetJsonTag(ctype.Field(i))
		if key == "" || key == "-" {
			continue
		}
		if _, ok := props[key]; !ok {
			t.Errorf("schema missing SettingsType key %q", key)
		}
	}
	if len(props) != ctype.NumField() {
		t.Errorf("schema has %d properties, SettingsType has %d fields", len(props), ctype.NumField())
	}
}
