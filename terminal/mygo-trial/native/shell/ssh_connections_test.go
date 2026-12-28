// Copyright 2026, Linxira OS contributors.
// SPDX-License-Identifier: Apache-2.0

package shell

import (
	"context"
	"encoding/json"
	"errors"
	"path/filepath"
	"reflect"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/egoist/mygo/ui"

	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/i18n"
)

type sshConnSetPayload struct {
	Host        string         `json:"host"`
	MetaMapType map[string]any `json:"metamaptype"`
}

type sshConnFake struct {
	mu          sync.Mutex
	connections map[string]map[string]any
	connList    []string
	statuses    []map[string]any
	failConfig  bool
	failSet     bool
	failList    bool
	failEnsure  bool
	setCalls    []sshConnSetPayload
	ensureCalls []map[string]any
	blockDefs   []createBlockPayload
}

func (f *sshConnFake) snapshotConnections() map[string]map[string]any {
	out := make(map[string]map[string]any, len(f.connections))
	for name, cfg := range f.connections {
		copied := make(map[string]any, len(cfg))
		for key, val := range cfg {
			copied[key] = val
		}
		out[name] = copied
	}
	return out
}

func (f *sshConnFake) applySet(host string, meta map[string]any) {
	if f.connections == nil {
		f.connections = map[string]map[string]any{}
	}
	next := make(map[string]any)
	for key, val := range f.connections[host] {
		next[key] = val
	}
	for key, val := range meta {
		if val == nil {
			delete(next, key)
		} else {
			next[key] = val
		}
	}
	if len(next) == 0 {
		delete(f.connections, host)
	} else {
		f.connections[host] = next
	}
}

func (f *sshConnFake) handle(cmd string, raw json.RawMessage) (any, error) {
	switch cmd {
	case "getfullconfig":
		f.mu.Lock()
		defer f.mu.Unlock()
		if f.failConfig {
			return nil, errors.New("config read failed")
		}
		return map[string]any{"settings": map[string]any{}, "connections": f.snapshotConnections()}, nil
	case "connlist":
		f.mu.Lock()
		defer f.mu.Unlock()
		if f.failList {
			return nil, errors.New("ssh config unreadable")
		}
		return append([]string(nil), f.connList...), nil
	case "connstatus":
		f.mu.Lock()
		defer f.mu.Unlock()
		return append([]map[string]any(nil), f.statuses...), nil
	case "setconnectionsconfig":
		var payload sshConnSetPayload
		if err := json.Unmarshal(raw, &payload); err != nil {
			return nil, err
		}
		f.mu.Lock()
		defer f.mu.Unlock()
		f.setCalls = append(f.setCalls, payload)
		if f.failSet {
			return nil, errors.New("disk full")
		}
		f.applySet(payload.Host, payload.MetaMapType)
		return nil, nil
	case "connensure":
		var payload map[string]any
		if err := json.Unmarshal(raw, &payload); err != nil {
			return nil, err
		}
		f.mu.Lock()
		defer f.mu.Unlock()
		f.ensureCalls = append(f.ensureCalls, payload)
		if f.failEnsure {
			return nil, errors.New("connection refused")
		}
		return nil, nil
	case "createblock":
		var payload createBlockPayload
		if err := json.Unmarshal(raw, &payload); err != nil {
			return nil, err
		}
		f.mu.Lock()
		f.blockDefs = append(f.blockDefs, payload)
		f.mu.Unlock()
		return "block:new-1", nil
	}
	return nil, nil
}

func (f *sshConnFake) setCallCount() int {
	f.mu.Lock()
	defer f.mu.Unlock()
	return len(f.setCalls)
}

func (f *sshConnFake) lastSetCall() sshConnSetPayload {
	f.mu.Lock()
	defer f.mu.Unlock()
	if len(f.setCalls) == 0 {
		return sshConnSetPayload{}
	}
	return f.setCalls[len(f.setCalls)-1]
}

func (f *sshConnFake) ensureCallCount() int {
	f.mu.Lock()
	defer f.mu.Unlock()
	return len(f.ensureCalls)
}

func (f *sshConnFake) blocks() []createBlockPayload {
	f.mu.Lock()
	defer f.mu.Unlock()
	return append([]createBlockPayload(nil), f.blockDefs...)
}

func newSSHConnTestApp(t *testing.T, state *sshConnFake) (*App, *shellRPCFake) {
	t.Helper()
	t.Setenv("MYGO_GHOSTTY_VT", filepath.Join(t.TempDir(), "missing-ghostty-vt.dll"))
	fake, client, rpc := newShellRPCFake(t, state.handle)
	app := NewApp(client)
	t.Cleanup(func() { app.Close() })
	attachShellRPC(app, client, rpc)
	app.Snapshot.Set(testSnapshot("term", map[string]any{
		"title": "Terminal", "view": "term", "controller": "shell",
	}))
	app.Tabs.Set([]TabEntry{{ID: "tab-1", Name: "Work"}})
	app.Workspaces.Set([]WorkspaceEntry{{ID: "ws-1", Name: "Main", Active: true}})
	return app, fake
}

func TestSSHConnValidation(t *testing.T) {
	draft, fieldErr := normalizeSSHConnDraft(sshConnDraft{
		Name: "  prod ", Host: " prod.example ", User: " lin ", Port: " 022 ",
		IdentityFile: " ~/.ssh/id_ed25519 ", Order: " 2.5 ",
	}, true)
	if fieldErr != "" {
		t.Fatalf("valid draft rejected with %q", fieldErr)
	}
	want := sshConnDraft{
		Name: "prod", Host: "prod.example", User: "lin", Port: "22",
		IdentityFile: "~/.ssh/id_ed25519", Order: "2.5",
	}
	if draft != want {
		t.Fatalf("normalized draft = %+v, want %+v", draft, want)
	}
	if _, fieldErr := normalizeSSHConnDraft(sshConnDraft{Name: "prod", Host: "prod.example"}, true); fieldErr != "" {
		t.Fatalf("optional fields rejected: %q", fieldErr)
	}

	cases := []struct {
		name  string
		draft sshConnDraft
		want  i18n.Key
	}{
		{"empty name", sshConnDraft{Host: "h"}, i18n.SSHConnInvalidName},
		{"space name", sshConnDraft{Name: "bad name", Host: "h"}, i18n.SSHConnInvalidName},
		{"dash start", sshConnDraft{Name: "-prod", Host: "h"}, i18n.SSHConnInvalidName},
		{"reserved local", sshConnDraft{Name: "local", Host: "h"}, i18n.SSHConnInvalidName},
		{"scheme prefix", sshConnDraft{Name: "ssh://prod", Host: "h"}, i18n.SSHConnInvalidName},
		{"long name", sshConnDraft{Name: strings.Repeat("a", 101), Host: "h"}, i18n.SSHConnInvalidName},
		{"empty host", sshConnDraft{Name: "prod"}, i18n.SSHConnInvalidHost},
		{"space host", sshConnDraft{Name: "prod", Host: "bad host"}, i18n.SSHConnInvalidHost},
		{"option host", sshConnDraft{Name: "prod", Host: "-oProxyCommand=x"}, i18n.SSHConnInvalidHost},
		{"bad user", sshConnDraft{Name: "prod", Host: "h", User: "-root"}, i18n.SSHConnInvalidUser},
		{"space user", sshConnDraft{Name: "prod", Host: "h", User: "a b"}, i18n.SSHConnInvalidUser},
		{"zero port", sshConnDraft{Name: "prod", Host: "h", Port: "0"}, i18n.SSHConnInvalidPort},
		{"high port", sshConnDraft{Name: "prod", Host: "h", Port: "70000"}, i18n.SSHConnInvalidPort},
		{"text port", sshConnDraft{Name: "prod", Host: "h", Port: "22a"}, i18n.SSHConnInvalidPort},
		{"control path", sshConnDraft{Name: "prod", Host: "h", IdentityFile: "bad\x01path"}, i18n.SSHConnInvalidPath},
		{"long path", sshConnDraft{Name: "prod", Host: "h", IdentityFile: strings.Repeat("x", 4097)}, i18n.SSHConnInvalidPath},
		{"text order", sshConnDraft{Name: "prod", Host: "h", Order: "abc"}, i18n.SSHConnInvalidOrder},
		{"nan order", sshConnDraft{Name: "prod", Host: "h", Order: "NaN"}, i18n.SSHConnInvalidOrder},
		{"inf order", sshConnDraft{Name: "prod", Host: "h", Order: "inf"}, i18n.SSHConnInvalidOrder},
	}
	for _, tc := range cases {
		_, got := normalizeSSHConnDraft(tc.draft, true)
		if got != tc.want {
			t.Errorf("%s: field error = %q, want %q", tc.name, got, tc.want)
		}
	}

	// Editing keeps an existing legacy key fixed even when it predates the
	// stricter add-name validation.
	if _, fieldErr := normalizeSSHConnDraft(sshConnDraft{
		Name: "ssh://legacy", Host: "legacy.example",
	}, false); fieldErr != "" {
		t.Fatalf("edit rejected legacy key: %q", fieldErr)
	}
}

func TestSSHConnConfigPayloads(t *testing.T) {
	draft := sshConnDraft{
		Name: "prod", Host: "prod.example", User: "lin", Port: "2222",
		IdentityFile: "~/.ssh/id_ed25519", Order: "5",
	}
	add := sshConnConfigPayload(draft, nil)
	wantAdd := map[string]any{
		"ssh:hostname":     "prod.example",
		"ssh:user":         "lin",
		"ssh:port":         "2222",
		"ssh:identityfile": []string{"~/.ssh/id_ed25519"},
		"display:order":    float64(5),
	}
	if !reflect.DeepEqual(add, wantAdd) {
		t.Fatalf("add payload = %+v, want %+v", add, wantAdd)
	}

	raw := map[string]any{
		"ssh:hostname":           "old.example",
		"ssh:user":               "lin",
		"ssh:port":               "2222",
		"ssh:identityfile":       []any{"~/.ssh/id_old"},
		"display:order":          float64(3),
		"term:theme":             "dark",
		"ssh:passwordsecretname": "vault",
	}
	edited := sshConnConfigPayload(sshConnDraft{
		Name: "prod", Host: "new.example",
	}, raw)
	wantEdit := map[string]any{
		"ssh:hostname":     "new.example",
		"ssh:user":         nil,
		"ssh:port":         nil,
		"ssh:identityfile": nil,
		"display:order":    nil,
	}
	if !reflect.DeepEqual(edited, wantEdit) {
		t.Fatalf("edit payload = %+v, want %+v", edited, wantEdit)
	}

	// A legacy multi-key identity list stays intact when its first path is
	// unchanged; changing the path collapses it to the single form value.
	multiRaw := map[string]any{
		"ssh:identityfile": []any{"~/.ssh/a", "~/.ssh/b"},
	}
	unchanged := sshConnConfigPayload(sshConnDraft{
		Name: "prod", Host: "h", IdentityFile: "~/.ssh/a",
	}, multiRaw)
	if _, ok := unchanged["ssh:identityfile"]; ok {
		t.Fatalf("unchanged multi-key list was rewritten: %+v", unchanged)
	}
	changed := sshConnConfigPayload(sshConnDraft{
		Name: "prod", Host: "h", IdentityFile: "~/.ssh/c",
	}, multiRaw)
	if !reflect.DeepEqual(changed["ssh:identityfile"], []string{"~/.ssh/c"}) {
		t.Fatalf("changed identity payload = %+v", changed["ssh:identityfile"])
	}

	remove := sshConnRemovePayload(map[string]any{
		"ssh:hostname": "prod.example",
		"term:theme":   "dark",
	})
	for _, key := range []string{"ssh:hostname", "term:theme", "ssh:user", "ssh:port", "ssh:identityfile", "display:order"} {
		val, ok := remove[key]
		if !ok || val != nil {
			t.Fatalf("remove payload %q = %v (present=%v), want nil", key, val, ok)
		}
	}
	if len(remove) != 6 {
		t.Fatalf("remove payload = %+v", remove)
	}
	if got := sshConnTargetSummary(sshConnProfile{Host: "::1", Port: "22", User: "lin"}); got != "lin@[::1]:22" {
		t.Fatalf("IPv6 target summary = %q", got)
	}
	// The block meta carries the configured connection name verbatim, so a
	// connections.json key such as "ssh://box" stays intact while canonical
	// Wave names ("prod", "lin@host:2222") work with the backend unchanged.
	app := NewApp(nil)
	defer app.Close()
	for _, name := range []string{"prod", "ssh://box"} {
		meta := app.sshConnTerminalBlockMeta(name)
		if meta["view"] != "term" || meta["controller"] != "shell" || meta["connection"] != name {
			t.Fatalf("terminal block meta for %q = %+v", name, meta)
		}
	}
}

func TestSSHConnManagerListsConfiguredAndOpenSSHProfiles(t *testing.T) {
	state := &sshConnFake{
		connections: map[string]map[string]any{
			"prod": {
				"ssh:hostname":           "prod.example",
				"ssh:user":               "lin",
				"ssh:port":               "2222",
				"ssh:identityfile":       []any{"~/.ssh/id_ed25519"},
				"display:order":          float64(2),
				"ssh:passwordsecretname": "vault-secret",
			},
			"alpha": {
				"ssh:hostname":  "alpha.example",
				"display:order": float64(1),
			},
			"hidden": {
				"ssh:hostname":   "hidden.example",
				"display:hidden": true,
			},
		},
		connList: []string{"prod", "alpha", "openssh-box"},
		statuses: []map[string]any{
			{"connection": "prod", "status": "connected", "connected": true},
		},
	}
	app, _ := newSSHConnTestApp(t, state)
	tt := ui.NewTester(app.View, 1100, 800)
	defer tt.Close()

	app.openSSHConnectionsManager()
	waitForShellTestUI(t, tt, "ssh connections loaded", func() bool {
		return !app.sshConnLoading.Peek() && app.sshConnError.Peek() == ""
	})
	tt.Frame()
	texts := strings.Join(tt.Texts(), "\n")
	for _, want := range []string{
		"SSH Connections", "prod", "lin@prod.example:2222", "Connected",
		"alpha", "alpha.example", "openssh-box", "OpenSSH config host",
		"hidden", "Hidden from picker", "Add profile",
	} {
		if !strings.Contains(texts, want) {
			t.Fatalf("SSH manager missing %q; texts=%v", want, tt.Texts())
		}
	}
	for _, secret := range []string{"id_ed25519", "vault-secret", "BEGIN"} {
		if strings.Contains(strings.ToLower(texts), secret) {
			t.Fatalf("manager rows rendered %q: %s", secret, texts)
		}
	}
	if _, ok := tt.Find(app.tf(i18n.SSHConnEditProfileFormat, "openssh-box")); ok {
		t.Fatal("OpenSSH-only host exposed an edit action")
	}
	if _, ok := tt.Find(app.tf(i18n.SSHConnEditProfileFormat, "prod")); !ok {
		t.Fatal("configured profile missing edit action")
	}
}

func TestSSHConnManagerAddOpensTerminalAndEditRemoveFlow(t *testing.T) {
	state := &sshConnFake{}
	app, _ := newSSHConnTestApp(t, state)
	tt := ui.NewTester(app.View, 1100, 800)
	defer tt.Close()
	tt.Frame()

	app.openSSHConnectionsManager()
	waitForShellTestUI(t, tt, "empty manager loaded", func() bool {
		return !app.sshConnLoading.Peek()
	})
	if !tt.HasText("No SSH connections yet") {
		t.Fatalf("empty manager copy missing: %v", tt.Texts())
	}
	if err := tt.Click("Add profile"); err != nil {
		t.Fatalf("click add profile: %v", err)
	}
	tt.Frame()
	if err := tt.Focus(app.t("Connection name / alias")); err != nil {
		t.Fatalf("focus name: %v", err)
	}
	tt.Type("prod")
	if err := tt.Focus(app.t("Host / hostname")); err != nil {
		t.Fatalf("focus host: %v", err)
	}
	tt.Type("prod.example")
	if err := tt.Focus(app.t("SSH user")); err != nil {
		t.Fatalf("focus user: %v", err)
	}
	tt.Type("lin")
	if err := tt.Focus(app.t("SSH port")); err != nil {
		t.Fatalf("focus port: %v", err)
	}
	tt.Type("2222")
	if err := tt.Focus(app.t("Identity file path")); err != nil {
		t.Fatalf("focus identity: %v", err)
	}
	tt.Type("~/.ssh/id_ed25519")
	if err := tt.Focus(app.t("Display order")); err != nil {
		t.Fatalf("focus order: %v", err)
	}
	tt.Type("5")
	if err := tt.Click("Save"); err != nil {
		t.Fatalf("click save: %v", err)
	}
	waitForShellTestUI(t, tt, "add mutation and terminal block", func() bool {
		return state.setCallCount() == 1 && len(state.blocks()) == 1
	})
	set := state.lastSetCall()
	if set.Host != "prod" {
		t.Fatalf("setconnectionsconfig host = %q", set.Host)
	}
	wantMeta := map[string]any{
		"ssh:hostname":     "prod.example",
		"ssh:user":         "lin",
		"ssh:port":         "2222",
		"ssh:identityfile": []any{"~/.ssh/id_ed25519"},
		"display:order":    float64(5),
	}
	if !reflect.DeepEqual(set.MetaMapType, wantMeta) {
		t.Fatalf("setconnectionsconfig meta = %+v, want %+v", set.MetaMapType, wantMeta)
	}
	if state.ensureCallCount() != 1 {
		t.Fatalf("connensure calls = %d, want 1", state.ensureCallCount())
	}
	state.mu.Lock()
	ensure := state.ensureCalls[0]
	state.mu.Unlock()
	if ensure["connname"] != "prod" {
		t.Fatalf("connensure payload = %+v", ensure)
	}
	block := state.blocks()[0]
	if block.TabID != "tab-1" {
		t.Fatalf("createblock tab = %q", block.TabID)
	}
	if block.BlockDef.Meta["view"] != "term" || block.BlockDef.Meta["controller"] != "shell" ||
		block.BlockDef.Meta["connection"] != "prod" || block.BlockDef.Meta["title"] != "SSH: prod" {
		t.Fatalf("new terminal block meta = %+v", block.BlockDef.Meta)
	}
	waitForShellTestUI(t, tt, "manager closes after connect", func() bool { return !app.sshConnOpen.Peek() })

	// Reopen: the in-memory backend state now lists the saved profile.
	app.openSSHConnectionsManager()
	waitForShellTestUI(t, tt, "saved profile listed", func() bool {
		return !app.sshConnLoading.Peek() && len(app.sshConnProfiles.Peek()) == 1
	})
	if !tt.HasText("lin@prod.example:2222") {
		t.Fatalf("saved profile not rendered: %v", tt.Texts())
	}
	if err := tt.Click(app.tf(i18n.SSHConnEditProfileFormat, "prod")); err != nil {
		t.Fatalf("click edit: %v", err)
	}
	tt.Frame()
	if got := app.sshConnName.Peek(); got != "prod" || app.sshConnHost.Peek() != "prod.example" ||
		app.sshConnPort.Peek() != "2222" || app.sshConnIdentity.Peek() != "~/.ssh/id_ed25519" {
		t.Fatalf("edit form prefill = %q/%q/%q/%q", got, app.sshConnHost.Peek(), app.sshConnPort.Peek(), app.sshConnIdentity.Peek())
	}
	if !tt.HasText("Edit SSH connection prod") {
		t.Fatalf("edit form title missing: %v", tt.Texts())
	}
	app.sshConnHost.Set("prod2.example")
	app.sshConnUser.Set("")
	app.sshConnPort.Set("")
	app.sshConnIdentity.Set("")
	app.sshConnOrder.Set("")
	tt.Frame()
	if err := tt.Click("Save"); err != nil {
		t.Fatalf("click save edit: %v", err)
	}
	waitForShellTestUI(t, tt, "edit mutation", func() bool { return state.setCallCount() == 2 })
	editSet := state.lastSetCall()
	if editSet.Host != "prod" || editSet.MetaMapType["ssh:hostname"] != "prod2.example" {
		t.Fatalf("edit payload = %+v", editSet)
	}
	for _, key := range []string{"ssh:user", "ssh:port", "ssh:identityfile", "display:order"} {
		val, ok := editSet.MetaMapType[key]
		if !ok || val != nil {
			t.Fatalf("edit payload %q = %v (present=%v), want nil", key, val, ok)
		}
	}
	if _, ok := editSet.MetaMapType["term:theme"]; ok {
		t.Fatalf("edit payload touched unrelated keywords: %+v", editSet.MetaMapType)
	}
	waitForShellTestUI(t, tt, "edit form closed", func() bool { return !app.sshConnForm.Peek().Open })
	tt.Frame()
	if !tt.HasText("prod2.example") {
		t.Fatalf("edited host not rendered: %v", tt.Texts())
	}

	if err := tt.Click(app.tf(i18n.SSHConnRemoveProfileFormat, "prod")); err != nil {
		t.Fatalf("click remove: %v", err)
	}
	tt.Frame()
	if state.setCallCount() != 2 {
		t.Fatal("remove ran before confirmation")
	}
	if !tt.HasText("Remove SSH connection prod?") {
		t.Fatalf("remove confirmation copy missing: %v", tt.Texts())
	}
	if err := tt.Click("Remove connection"); err != nil {
		t.Fatalf("click confirm remove: %v", err)
	}
	waitForShellTestUI(t, tt, "remove mutation", func() bool { return state.setCallCount() == 3 })
	removeSet := state.lastSetCall()
	if removeSet.Host != "prod" || removeSet.MetaMapType["ssh:hostname"] != nil {
		t.Fatalf("remove payload = %+v", removeSet)
	}
	waitForShellTestUI(t, tt, "remove dialog closes and profile gone", func() bool {
		return app.sshConnRemove.Peek() == "" && len(app.sshConnProfiles.Peek()) == 0
	})
	tt.Frame()
	if !tt.HasText("No SSH connections yet") {
		t.Fatalf("removed profile stayed in list: %v", tt.Texts())
	}
}

func TestSSHConnManagerValidationDuplicateAndErrors(t *testing.T) {
	state := &sshConnFake{
		connections: map[string]map[string]any{
			"prod": {"ssh:hostname": "prod.example"},
		},
	}
	app, _ := newSSHConnTestApp(t, state)
	tt := ui.NewTester(app.View, 1100, 800)
	defer tt.Close()

	app.openSSHConnectionsManager()
	waitForShellTestUI(t, tt, "profiles loaded", func() bool { return !app.sshConnLoading.Peek() })
	app.openSSHConnAddForm()
	tt.Frame()

	// Empty host is rejected before any RPC.
	app.sshConnName.Set("lab")
	if err := tt.Click("Save"); err != nil {
		t.Fatalf("click save empty host: %v", err)
	}
	tt.Frame()
	if state.setCallCount() != 0 {
		t.Fatal("empty host reached setconnectionsconfig")
	}
	if !strings.Contains(app.sshConnFormError.Peek(), "Enter a host name") {
		t.Fatalf("empty host error = %q", app.sshConnFormError.Peek())
	}

	// Invalid port is rejected.
	app.sshConnHost.Set("lab.example")
	app.sshConnPort.Set("70000")
	app.submitSSHConnForm()
	tt.Frame()
	if state.setCallCount() != 0 || !strings.Contains(app.sshConnFormError.Peek(), "1 and 65535") {
		t.Fatalf("port validation failed: calls=%d error=%q", state.setCallCount(), app.sshConnFormError.Peek())
	}

	// Invalid path is rejected.
	app.sshConnPort.Set("")
	app.sshConnIdentity.Set("bad\x02path")
	app.submitSSHConnForm()
	tt.Frame()
	if state.setCallCount() != 0 || !strings.Contains(app.sshConnFormError.Peek(), "control characters") {
		t.Fatalf("path validation failed: calls=%d error=%q", state.setCallCount(), app.sshConnFormError.Peek())
	}

	// Duplicate configured name is rejected.
	app.sshConnIdentity.Set("")
	app.sshConnName.Set("prod")
	app.submitSSHConnForm()
	tt.Frame()
	if state.setCallCount() != 0 || !strings.Contains(app.sshConnFormError.Peek(), "already exists") {
		t.Fatalf("duplicate validation failed: calls=%d error=%q", state.setCallCount(), app.sshConnFormError.Peek())
	}

	// Backend mutation failure stays in the form with the entered values.
	app.sshConnName.Set("lab")
	state.mu.Lock()
	state.failSet = true
	state.mu.Unlock()
	app.submitSSHConnForm()
	waitForShellTestUI(t, tt, "failed mutation", func() bool {
		return state.setCallCount() == 1 && !app.sshConnMutating.Peek() && strings.Contains(app.sshConnFormError.Peek(), "disk full")
	})
	if !app.sshConnForm.Peek().Open || !tt.HasText("Could not update SSH connections") {
		t.Fatalf("failed save did not keep the form open: %+v texts=%v", app.sshConnForm.Peek(), tt.Texts())
	}
	state.mu.Lock()
	state.failSet = false
	state.mu.Unlock()
	app.submitSSHConnForm()
	waitForShellTestUI(t, tt, "retry save opens terminal", func() bool {
		return state.setCallCount() == 2 && len(state.blocks()) == 1
	})
}

func TestSSHConnManagerLoadErrorRetryAndUnavailable(t *testing.T) {
	state := &sshConnFake{
		connections: map[string]map[string]any{
			"prod": {"ssh:hostname": "prod.example"},
		},
		failConfig: true,
	}
	app, _ := newSSHConnTestApp(t, state)
	tt := ui.NewTester(app.View, 1100, 800)
	defer tt.Close()

	app.openSSHConnectionsManager()
	waitForShellTestUI(t, tt, "config error shown", func() bool {
		return !app.sshConnLoading.Peek() && strings.Contains(app.sshConnError.Peek(), "config read failed")
	})
	tt.Frame()
	if !tt.HasText("Could not load SSH connections") || !tt.HasText("Retry") {
		t.Fatalf("manager error state missing copy: %v", tt.Texts())
	}
	state.mu.Lock()
	state.failConfig = false
	state.mu.Unlock()
	if err := tt.Click("Retry"); err != nil {
		t.Fatalf("click retry: %v", err)
	}
	waitForShellTestUI(t, tt, "profiles load after retry", func() bool {
		return !app.sshConnLoading.Peek() && !strings.Contains(app.sshConnError.Peek(), "config read failed")
	})
	tt.Frame()
	if !tt.HasText("prod") {
		t.Fatalf("retry did not render profiles: %v", tt.Texts())
	}

	// Backend unavailable when no RPC exists.
	offline := NewApp(nil)
	defer offline.Close()
	offline.openSSHConnectionsManager()
	if offline.sshConnLoading.Peek() || !strings.Contains(offline.sshConnError.Peek(), "backend is not connected") {
		t.Fatalf("offline error = %q loading=%v", offline.sshConnError.Peek(), offline.sshConnLoading.Peek())
	}

	// Connect failure is shown in the manager and keeps it open.
	state.mu.Lock()
	state.failEnsure = true
	state.mu.Unlock()
	if err := tt.Click("prod"); err != nil {
		t.Fatalf("click prod: %v", err)
	}
	waitForShellTestUI(t, tt, "connect error shown", func() bool {
		return strings.Contains(app.sshConnActionErr.Peek(), "connection refused") && app.sshConnBusy.Peek() == ""
	})
	tt.Frame()
	if !app.sshConnOpen.Peek() || !tt.HasText("Could not connect") {
		t.Fatalf("connect failure state open=%v texts=%v", app.sshConnOpen.Peek(), tt.Texts())
	}
}

func TestSSHConnManagerLoadingAndBlockingLoad(t *testing.T) {
	started := make(chan struct{})
	release := make(chan struct{})
	var once sync.Once
	_, client, rpc := newShellRPCFake(t, func(cmd string, raw json.RawMessage) (any, error) {
		switch cmd {
		case "getfullconfig":
			once.Do(func() { close(started) })
			<-release
			return map[string]any{"settings": map[string]any{}, "connections": map[string]any{}}, nil
		case "connlist":
			return []string{}, nil
		case "connstatus":
			return []map[string]any{}, nil
		}
		return nil, nil
	})
	app := NewApp(client)
	defer app.Close()
	attachShellRPC(app, client, rpc)
	t.Setenv("MYGO_GHOSTTY_VT", filepath.Join(t.TempDir(), "missing-ghostty-vt.dll"))
	tt := ui.NewTester(app.View, 1100, 800)
	defer tt.Close()

	app.openSSHConnectionsManager()
	select {
	case <-started:
	case <-time.After(3 * time.Second):
		t.Fatal("load never started")
	}
	tt.Frame()
	if !app.sshConnLoading.Peek() || !tt.HasText("Loading SSH connections") {
		t.Fatalf("loading state missing: loading=%v texts=%v", app.sshConnLoading.Peek(), tt.Texts())
	}
	close(release)
	waitForShellTestUI(t, tt, "load finishes", func() bool { return !app.sshConnLoading.Peek() })
	if app.sshConnError.Peek() != "" {
		t.Fatalf("load error = %q", app.sshConnError.Peek())
	}
}

func TestSSHConnSelectorListsProfilesAndOpenSSHHosts(t *testing.T) {
	t.Setenv("MYGO_GHOSTTY_VT", filepath.Join(t.TempDir(), "missing-ghostty-vt.dll"))
	settings := map[string]any{}
	connections := map[string]map[string]any{
		"prod": {
			"ssh:hostname":  "prod.example",
			"ssh:user":      "lin",
			"ssh:port":      "2222",
			"display:order": float64(2),
		},
		"alpha":  {"display:order": float64(1)},
		"hidden": {"display:hidden": true},
	}
	state := &sshConnFake{
		connections: connections,
		connList:    []string{"alpha", "prod", "openssh-lab"},
		statuses: []map[string]any{
			{"connection": "prod", "status": "connected", "connected": true},
		},
	}
	fake, client, rpc := newShellRPCFake(t, state.handle)
	app := NewApp(client)
	defer app.Close()
	attachShellRPC(app, client, rpc)
	seedTermConfigForTest(app, rpc, settings, connections)
	app.Snapshot.Set(testSnapshot("term", map[string]any{
		"title": "Terminal", "view": "term", "controller": "shell",
	}))
	app.Tabs.Set([]TabEntry{{ID: "tab-1", Name: "Work"}})
	app.Workspaces.Set([]WorkspaceEntry{{ID: "ws-1", Name: "Main", Active: true}})
	tt := ui.NewTester(app.View, 1100, 800)
	defer tt.Close()
	tt.Frame()
	waitForShellRPCIdle(t, fake)
	resyncBefore := len(fake.callsOf("controllerresync"))

	tt.Key(ui.Cmd, ui.KeyG)
	tt.Frame()
	waitForShellTestUI(t, tt, "connlist hosts loaded into selector", func() bool {
		return tt.HasText("openssh-lab")
	})
	texts := strings.Join(tt.Texts(), "\n")
	for _, want := range []string{"alpha", "prod", "lin@prod.example:2222", "openssh-lab", "OpenSSH config host", "Connected", "Manage SSH connections"} {
		if !strings.Contains(texts, want) {
			t.Fatalf("connection selector missing %q; texts=%s", want, texts)
		}
	}
	if strings.Contains(texts, "hidden") {
		t.Fatalf("hidden connection was listed: %s", texts)
	}
	if err := tt.Click("prod"); err != nil {
		t.Fatalf("choose prod connection: %v", err)
	}
	waitForShellTest(t, "connection switch RPCs", func() bool {
		return len(fake.callsOf("setmeta")) > 0 &&
			len(fake.callsOf("connensure")) > 0 &&
			len(fake.callsOf("controllerdestroy")) > 0 &&
			len(fake.callsOf("controllerresync")) > resyncBefore
	})
	oref, meta := decodeSetMetaPayload(t, fake)
	if oref != "block:block-1" || meta["connection"] != "prod" {
		t.Fatalf("setmeta payload oref=%q meta=%v", oref, meta)
	}
	var ensure struct {
		ConnName   string `json:"connname"`
		LogBlockID string `json:"logblockid"`
	}
	if err := json.Unmarshal(fake.callsOf("connensure")[0].Data, &ensure); err != nil {
		t.Fatalf("decode connensure: %v", err)
	}
	if ensure.ConnName != "prod" || ensure.LogBlockID != "block-1" {
		t.Fatalf("connensure payload = %+v", ensure)
	}
	order := recordCallOrder(fake, "setmeta", "setmeta", "connensure", "controllerdestroy", "controllerresync")
	if len(order) != 4 || order[0] != "setmeta" || order[1] != "connensure" || order[2] != "controllerdestroy" || order[3] != "controllerresync" {
		t.Fatalf("connection switch order = %v", order)
	}

	// Switching back to Local must not ensure a remote connection.
	ensureBefore := len(fake.callsOf("connensure"))
	tt.Key(ui.Cmd, ui.KeyG)
	tt.Frame()
	if err := tt.Click("Local"); err != nil {
		t.Fatalf("choose local: %v", err)
	}
	waitForShellTest(t, "local connection setmeta", func() bool {
		return len(fake.callsOf("setmeta")) >= 2
	})
	_, localMeta := decodeSetMetaPayload(t, fake)
	if val, ok := localMeta["connection"]; !ok || val != nil {
		t.Fatalf("local connection meta = %v (present=%v), want explicit nil", val, ok)
	}
	if got := len(fake.callsOf("connensure")); got != ensureBefore {
		t.Fatalf("local switch issued connensure: %d -> %d", ensureBefore, got)
	}

	// The manage button moves from the selector to the direct SSH manager.
	tt.Key(ui.Cmd, ui.KeyG)
	tt.Frame()
	if err := tt.Click("Manage SSH connections…"); err != nil {
		t.Fatalf("click manage from selector: %v", err)
	}
	tt.Frame()
	if !app.sshConnOpen.Peek() || app.connectionDialogSignal("block-1").Peek() {
		t.Fatalf("manage from selector state manager=%v selector=%v", app.sshConnOpen.Peek(), app.connectionDialogSignal("block-1").Peek())
	}
}

func TestSSHConnSelectorListErrorKeepsConfiguredChoices(t *testing.T) {
	t.Setenv("MYGO_GHOSTTY_VT", filepath.Join(t.TempDir(), "missing-ghostty-vt.dll"))
	settings := map[string]any{}
	connections := map[string]map[string]any{"prod": {"ssh:hostname": "prod.example"}}
	state := &sshConnFake{connections: connections, failList: true}
	_, client, rpc := newShellRPCFake(t, state.handle)
	app := NewApp(client)
	defer app.Close()
	attachShellRPC(app, client, rpc)
	seedTermConfigForTest(app, rpc, settings, connections)
	app.Snapshot.Set(testSnapshot("term", map[string]any{"title": "Terminal", "view": "term", "controller": "shell"}))
	tt := ui.NewTester(app.View, 1000, 700)
	defer tt.Close()
	tt.Frame()

	tt.Key(ui.Cmd, ui.KeyG)
	tt.Frame()
	waitForShellTestUI(t, tt, "connlist error shown", func() bool {
		return strings.Contains(app.sshConnListErr.Peek(), "ssh config unreadable")
	})
	tt.Frame()
	if !tt.HasText("prod") || !tt.HasText("OpenSSH config hosts unavailable") {
		t.Fatalf("list error hid configured choices or warning: %v", tt.Texts())
	}
}

func TestSSHConnMenuPaletteAndRemoteSSHPreserved(t *testing.T) {
	origList := runRemoteListCLI
	t.Cleanup(func() { runRemoteListCLI = origList })
	runRemoteListCLI = func(ctx context.Context, dir string) ([]byte, error) {
		return []byte(`{"hosts":[]}`), nil
	}
	app, _ := newSSHConnTestApp(t, &sshConnFake{})
	app.applyFullConfig(map[string]any{"app:addmenuhoverdelay": float64(0)}, "", "")

	menu := app.buildMenu()
	file := findMenuItem(menu.Items(), "File")
	if file == nil {
		t.Fatal("File menu missing")
	}
	remoteItem := findMenuItem(file.Submenu, "Remote SSH")
	sshItem := findMenuItem(file.Submenu, "SSH Connections")
	if remoteItem == nil || sshItem == nil {
		t.Fatalf("File menu missing SSH entries: remote=%v direct=%v", remoteItem != nil, sshItem != nil)
	}
	sshItem.Click(nil, nil)
	if !app.sshConnOpen.Peek() {
		t.Fatal("File > SSH Connections did not open the manager")
	}
	app.sshConnOpen.Set(false)
	remoteItem.Click(nil, nil)
	if !app.remoteSSHOpen.Peek() {
		t.Fatal("File > Remote SSH did not open the Remote SSH dialog")
	}
	if app.sshConnOpen.Peek() {
		t.Fatal("Remote SSH opened the direct SSH manager")
	}

	// Command palette keeps both distinct entries reachable.
	ids := map[string]bool{}
	for _, item := range app.paletteCommands() {
		ids[item.ID] = true
	}
	if !ids["remote.ssh"] || !ids["ssh.connections"] {
		t.Fatalf("command palette entries = %v", ids)
	}
	app.remoteSSHOpen.Set(false)
	app.sshConnOpen.Set(false)
	app.runPaletteCommand("ssh.connections")
	if !app.sshConnOpen.Peek() {
		t.Fatal("palette ssh.connections did not open the direct SSH manager")
	}
	app.sshConnOpen.Set(false)
	app.runPaletteCommand("remote.ssh")
	if !app.remoteSSHOpen.Peek() || app.sshConnOpen.Peek() {
		t.Fatalf("palette remote.ssh state remote=%v direct=%v", app.remoteSSHOpen.Peek(), app.sshConnOpen.Peek())
	}

	// The add-panel lists both flows.
	app.remoteSSHOpen.Set(false)
	tt := ui.NewTester(app.View, 1100, 800)
	defer tt.Close()
	openAddMenu(t, tt)
	if !tt.HasText("Remote SSH") || !tt.HasText("SSH Connections") {
		t.Fatalf("add panel missing SSH entries: %v", tt.Texts())
	}
	if err := tt.Click("SSH Connections"); err != nil {
		t.Fatalf("click add-panel SSH Connections: %v", err)
	}
	tt.Frame()
	if !app.sshConnOpen.Peek() {
		t.Fatal("add-panel SSH Connections did not open the manager")
	}
}
