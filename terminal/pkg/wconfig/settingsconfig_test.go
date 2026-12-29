// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package wconfig

import (
	"encoding/json"
	"os"
	"path/filepath"
	"testing"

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
