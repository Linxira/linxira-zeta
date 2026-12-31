// SPDX-License-Identifier: Apache-2.0

package shell

import (
	"encoding/json"
	"os"
	"path/filepath"
	"runtime"
	"testing"

	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/i18n"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/wavesrv"
)

// installFakeZetaIDE puts a fake zetaide on an isolated PATH and returns its
// path, so ide.open resolves it deterministically on both Linux and Windows.
func installFakeZetaIDE(t *testing.T) string {
	t.Helper()
	t.Setenv("WAVETERM_CONFIG_HOME", t.TempDir())
	binDir := t.TempDir()
	name := "zetaide"
	if runtime.GOOS == "windows" {
		name = "zetaide.exe"
	}
	bin := filepath.Join(binDir, name)
	if err := os.WriteFile(bin, []byte("#!/bin/sh\n"), 0o755); err != nil {
		t.Fatal(err)
	}
	t.Setenv("PATH", binDir)
	return bin
}

func isolateMissingZetaIDE(t *testing.T) {
	t.Helper()
	t.Setenv("WAVETERM_CONFIG_HOME", t.TempDir())
	t.Setenv("PATH", t.TempDir())
}

func ideTestApp(t *testing.T, handler func(cmd string, raw json.RawMessage) (any, error)) (*App, *shellRPCFake) {
	t.Helper()
	if handler == nil {
		handler = func(cmd string, raw json.RawMessage) (any, error) {
			if cmd == "createblock" {
				return "block:ide-1", nil
			}
			return nil, nil
		}
	}
	fake, client, rpc := newShellRPCFake(t, handler)
	app := NewApp(client)
	t.Cleanup(app.Close)
	attachShellRPC(app, client, rpc)
	return app, fake
}

func decodeMetaStringArgs(t *testing.T, raw any) []string {
	t.Helper()
	switch args := raw.(type) {
	case []string:
		return args
	case []any:
		out := make([]string, 0, len(args))
		for _, arg := range args {
			value, ok := arg.(string)
			if !ok {
				t.Fatalf("cmd:args entry = %#v, want string", arg)
			}
			out = append(out, value)
		}
		return out
	default:
		t.Fatalf("cmd:args = %#v, want string slice", raw)
		return nil
	}
}

func assertIDESidebarsClosed(t *testing.T, app *App) {
	t.Helper()
	if app.leftRailOpen.Peek() {
		t.Fatal("ide.open opened the left rail")
	}
	if app.gitPaneOpen.Peek() {
		t.Fatal("ide.open opened the git dock")
	}
	if app.agentPanelOpen.Peek() {
		t.Fatal("ide.open opened the agent dock")
	}
}

func TestHostIdeOpenSplitsRightOfSourceBlock(t *testing.T) {
	bin := installFakeZetaIDE(t)
	app, fake := ideTestApp(t, nil)
	workdir := t.TempDir()
	app.Snapshot.Set(testSnapshot("term", map[string]any{
		"title": "Agent", "view": "term", "controller": "shell", "cmd:cwd": workdir,
	}))
	app.Tabs.Set([]TabEntry{{ID: "tab-1", Name: "Work"}})
	app.Workspaces.Set([]WorkspaceEntry{{ID: "ws-1", Name: "Main", Active: true}})

	if !app.hostQueryFor("block-1", "ide.open", map[string]any{
		"cmd": "ide.open", "mode": "ide", "arg": "src/main.ts:12:4",
	}) {
		t.Fatal("ide.open host query was not handled")
	}
	waitForShellTest(t, "ide.open createblock", func() bool {
		return len(fake.callsOf("createblock")) == 1
	})
	payload := decodeCreateBlockCall(t, fake.callsOf("createblock")[0].Data)
	if payload.TabID != "tab-1" || payload.TargetBlockID != "block-1" || payload.TargetAction != "splitright" {
		t.Fatalf("createblock target = tab=%q block=%q action=%q, want tab-1 block-1 splitright",
			payload.TabID, payload.TargetBlockID, payload.TargetAction)
	}
	meta := payload.BlockDef.Meta
	if meta["view"] != "term" || meta["controller"] != "cmd" || meta["cmd"] != bin || meta["cmd:shell"] != false {
		t.Fatalf("createblock meta = %v", meta)
	}
	if meta["cmd:cwd"] != workdir {
		t.Fatalf("cmd:cwd = %v, want source cwd %q", meta["cmd:cwd"], workdir)
	}
	args := decodeMetaStringArgs(t, meta["cmd:args"])
	wantArgs := []string{"--ide", "--no-restore", "--", "src/main.ts:12:4"}
	if len(args) != len(wantArgs) {
		t.Fatalf("cmd:args = %v, want %v", args, wantArgs)
	}
	for i := range wantArgs {
		if args[i] != wantArgs[i] {
			t.Fatalf("cmd:args = %v, want %v", args, wantArgs)
		}
	}
	// L1 tabs, L2 sessions and chrome stay host-owned: no tab switch, no new
	// tab, and no sidebar opens.
	if calls := fake.callsOf("createtab"); len(calls) != 0 {
		t.Fatalf("ide.open created a terminal tab: %v", calls)
	}
	if calls := fake.callsOf("switchworkspace"); len(calls) != 0 {
		t.Fatalf("ide.open switched workspace: %v", calls)
	}
	if tabs := app.Tabs.Peek(); len(tabs) != 1 || tabs[0].ID != "tab-1" {
		t.Fatalf("terminal tabs changed: %+v", tabs)
	}
	assertIDESidebarsClosed(t, app)
}

func TestHostIdeOpenClosesNativeSidebars(t *testing.T) {
	installFakeZetaIDE(t)
	app, fake := ideTestApp(t, nil)
	workdir := t.TempDir()
	app.Snapshot.Set(testSnapshot("term", map[string]any{
		"title": "Agent", "view": "term", "controller": "shell", "cmd:cwd": workdir,
	}))
	app.Tabs.Set([]TabEntry{{ID: "tab-1", Name: "Work"}})
	app.Workspaces.Set([]WorkspaceEntry{{ID: "ws-1", Name: "Main", Active: true}})
	// A structural layout needs its rail; opening the split must close it and
	// fall back to Tiled instead of leaving a rail between the agent and IDE.
	app.layout.Set(layoutStudio)
	app.leftRailOpen.Set(true)
	app.gitPaneOpen.Set(true)
	app.agentPanelOpen.Set(true)

	if !app.hostQueryFor("block-1", "ide.open", map[string]any{"mode": "ide"}) {
		t.Fatal("ide.open host query was not handled")
	}
	waitForShellTest(t, "ide.open createblock", func() bool {
		return len(fake.callsOf("createblock")) == 1
	})
	assertIDESidebarsClosed(t, app)
	if got := app.windowLayout(); got != layoutStudio {
		t.Fatalf("window layout = %q, want the user's studio setting preserved", got)
	}
	if got := app.effectiveLayout(); got != layoutTiled {
		t.Fatalf("effective layout = %q, want tiled with the rail closed", got)
	}
}

func TestHostIdeOpenSplitsPaneLeaf(t *testing.T) {
	installFakeZetaIDE(t)
	app, fake := ideTestApp(t, nil)
	workdir := t.TempDir()
	snap := testSnapshot("term", map[string]any{
		"title": "Agent", "view": "term", "controller": "shell", "cmd:cwd": workdir,
	})
	snap.Blocks["pane-1"] = &wavesrv.Block{
		OID: "pane-1", Meta: map[string]any{"view": "pane"},
		SubBlockIDs: []string{"block-1"},
	}
	snap.Tab.BlockIDs = []string{"pane-1"}
	snap.Layout.RootNode = &wavesrv.LayoutNode{
		ID: "root", FlexDirection: "row", Size: 10,
		Children: []*wavesrv.LayoutNode{{
			ID: "leaf-pane", FlexDirection: "column", Size: 10,
			Data: &wavesrv.LayoutData{BlockID: "pane-1"},
		}},
	}
	app.Snapshot.Set(snap)

	if !app.hostQueryFor("block-1", "ide.open", map[string]any{"mode": "ide"}) {
		t.Fatal("ide.open host query was not handled")
	}
	waitForShellTest(t, "pane ide.open createblock", func() bool {
		return len(fake.callsOf("createblock")) == 1
	})
	payload := decodeCreateBlockCall(t, fake.callsOf("createblock")[0].Data)
	if payload.TargetBlockID != "pane-1" || payload.TargetAction != "splitright" {
		t.Fatalf("pane split target = block=%q action=%q, want pane-1 splitright",
			payload.TargetBlockID, payload.TargetAction)
	}
}

func TestHostIdeOpenModesAndFormats(t *testing.T) {
	cases := []struct {
		name   string
		fields map[string]any
		args   []string
	}{
		{
			name:   "ide workspace",
			fields: map[string]any{"mode": "ide"},
			args:   []string{"--ide", "--no-restore"},
		},
		{
			name:   "ide file position",
			fields: map[string]any{"mode": "ide", "arg": "src/app.go:7:3"},
			args:   []string{"--ide", "--no-restore", "--", "src/app.go:7:3"},
		},
		{
			name:   "markdown viewer",
			fields: map[string]any{"mode": "markdown", "arg": "docs/My Notes.md"},
			args:   []string{"--view-markdown=docs/My Notes.md"},
		},
		{
			name:   "answer markdown format",
			fields: map[string]any{"mode": "answer", "format": "markdown", "arg": "/work/.zeta/answer/a.md"},
			args:   []string{"--view-markdown=/work/.zeta/answer/a.md"},
		},
		{
			name:   "answer html format",
			fields: map[string]any{"mode": "answer", "format": "html", "arg": "/work/.zeta/answer/a.html"},
			args:   []string{"--ide", "--no-restore", "--", "/work/.zeta/answer/a.html"},
		},
		{
			name:   "answer inferred markdown",
			fields: map[string]any{"mode": "answer", "arg": "/work/.zeta/answer/a.md"},
			args:   []string{"--view-markdown=/work/.zeta/answer/a.md"},
		},
		{
			name:   "answer inferred html",
			fields: map[string]any{"mode": "answer", "arg": "/work/.zeta/answer/a.html"},
			args:   []string{"--ide", "--no-restore", "--", "/work/.zeta/answer/a.html"},
		},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			bin := installFakeZetaIDE(t)
			app, fake := ideTestApp(t, nil)
			workdir := t.TempDir()
			app.Snapshot.Set(testSnapshot("term", map[string]any{
				"title": "Agent", "view": "term", "controller": "shell", "cmd:cwd": workdir,
			}))
			if !app.hostQueryFor("block-1", "ide.open", tc.fields) {
				t.Fatalf("ide.open fields %v were not handled", tc.fields)
			}
			waitForShellTest(t, "ide.open createblock", func() bool {
				return len(fake.callsOf("createblock")) == 1
			})
			payload := decodeCreateBlockCall(t, fake.callsOf("createblock")[0].Data)
			if payload.TabID != "tab-1" || payload.TargetBlockID != "block-1" || payload.TargetAction != "splitright" {
				t.Fatalf("createblock target = tab=%q block=%q action=%q",
					payload.TabID, payload.TargetBlockID, payload.TargetAction)
			}
			meta := payload.BlockDef.Meta
			if meta["view"] != "term" || meta["controller"] != "cmd" || meta["cmd"] != bin ||
				meta["cmd:shell"] != false || meta["cmd:cwd"] != workdir {
				t.Fatalf("createblock meta = %v", meta)
			}
			args := decodeMetaStringArgs(t, meta["cmd:args"])
			if len(args) != len(tc.args) {
				t.Fatalf("cmd:args = %v, want %v", args, tc.args)
			}
			for i := range tc.args {
				if args[i] != tc.args[i] {
					t.Fatalf("cmd:args = %v, want %v", args, tc.args)
				}
			}
			assertIDESidebarsClosed(t, app)
		})
	}
}

func TestHostIdeOpenReusesExistingZetaIDEBlock(t *testing.T) {
	t.Run("leaf block", func(t *testing.T) {
		installFakeZetaIDE(t)
		app, fake := ideTestApp(t, nil)
		workdir := t.TempDir()
		snap := testSnapshot("term", map[string]any{
			"title": "Agent", "view": "term", "controller": "shell", "cmd:cwd": workdir,
		})
		snap.Blocks["block-2"] = &wavesrv.Block{OID: "block-2", Meta: map[string]any{
			"view": "term", "controller": "cmd", "cmd": "/opt/zetaide/bin/zetaide",
			"cmd:shell": false, "cmd:args": []string{"--ide"},
		}}
		snap.Tab.BlockIDs = []string{"block-1", "block-2"}
		snap.Layout.RootNode = &wavesrv.LayoutNode{
			ID: "root", FlexDirection: "row", Size: 10,
			Children: []*wavesrv.LayoutNode{
				{ID: "leaf-1", FlexDirection: "column", Size: 10, Data: &wavesrv.LayoutData{BlockID: "block-1"}},
				{ID: "leaf-2", FlexDirection: "column", Size: 10, Data: &wavesrv.LayoutData{BlockID: "block-2"}},
			},
		}
		app.Snapshot.Set(snap)
		app.leftRailOpen.Set(true)
		app.gitPaneOpen.Set(true)
		app.agentPanelOpen.Set(true)

		if !app.hostQueryFor("block-1", "ide.open", map[string]any{"mode": "ide", "arg": "README.md"}) {
			t.Fatal("ide.open host query was not handled")
		}
		if got := app.focusedNode.Peek(); got != "leaf-2" {
			t.Fatalf("focused node = %q, want existing zetaide leaf-2", got)
		}
		if got := len(fake.callsOf("createblock")); got != 0 {
			t.Fatalf("reused zetaide block still issued %d createblock calls", got)
		}
		assertIDESidebarsClosed(t, app)
	})

	t.Run("managed termide binary in pane", func(t *testing.T) {
		installFakeZetaIDE(t)
		app, fake := ideTestApp(t, nil)
		workdir := t.TempDir()
		snap := testSnapshot("term", map[string]any{
			"title": "Agent", "view": "term", "controller": "shell", "cmd:cwd": workdir,
		})
		snap.Blocks["block-2"] = &wavesrv.Block{OID: "block-2", Meta: map[string]any{
			"view": "term", "controller": "cmd",
			"cmd":       "/managed/node_modules/@linxiraos/ide-windows-x64/bin/termide.exe",
			"cmd:shell": false, "cmd:args": []string{"--ide", "--no-restore"},
		}}
		snap.Blocks["pane-1"] = &wavesrv.Block{
			OID: "pane-1", Meta: map[string]any{"view": "pane"},
			SubBlockIDs: []string{"block-1", "block-2"},
		}
		snap.Tab.BlockIDs = []string{"pane-1"}
		snap.Layout.RootNode = &wavesrv.LayoutNode{
			ID: "root", FlexDirection: "row", Size: 10,
			Children: []*wavesrv.LayoutNode{{
				ID: "leaf-pane", FlexDirection: "column", Size: 10,
				Data: &wavesrv.LayoutData{BlockID: "pane-1"},
			}},
		}
		app.Snapshot.Set(snap)

		if !app.hostQueryFor("block-1", "ide.open", map[string]any{"mode": "ide"}) {
			t.Fatal("ide.open host query was not handled")
		}
		if got := app.focusedNode.Peek(); got != "leaf-pane" {
			t.Fatalf("focused node = %q, want pane leaf-pane", got)
		}
		waitForShellTest(t, "pane active setmeta", func() bool {
			return countSetMetaFor(fake.callsOf("setmeta"), "block:pane-1", map[string]any{"pane:active": "block-2"}) == 1
		})
		if got := len(fake.callsOf("createblock")); got != 0 {
			t.Fatalf("reused pane zetaide block still issued %d createblock calls", got)
		}
		assertIDESidebarsClosed(t, app)
	})
}

func TestHostIdeSplitDividerResizesAgentAndIDE(t *testing.T) {
	installFakeZetaIDE(t)
	app, _ := ideTestApp(t, nil)
	snap := testSnapshot("term", map[string]any{
		"title": "Agent", "view": "term", "controller": "shell",
	})
	snap.Blocks["block-2"] = &wavesrv.Block{OID: "block-2", Meta: map[string]any{
		"view": "term", "controller": "cmd", "cmd": "zetaide",
		"cmd:shell": false, "cmd:args": []string{"--ide", "--no-restore"},
	}}
	snap.Tab.BlockIDs = []string{"block-1", "block-2"}
	snap.Layout.RootNode = &wavesrv.LayoutNode{
		ID: "root", FlexDirection: "row", Size: 10,
		Children: []*wavesrv.LayoutNode{
			{ID: "leaf-agent", FlexDirection: "column", Size: 10, Data: &wavesrv.LayoutData{BlockID: "block-1"}},
			{ID: "leaf-ide", FlexDirection: "column", Size: 10, Data: &wavesrv.LayoutData{BlockID: "block-2"}},
		},
	}
	app.Snapshot.Set(snap)

	// The same divider drag path the native split view wires: the agent stays
	// left, the IDE stays right, and the weights persist through the layout.
	app.applySplitPercent(snap, "root", 0, 60)
	children := snap.Layout.RootNode.Children
	if children[0].Size <= children[1].Size {
		t.Fatalf("divider did not widen the agent: agent=%v ide=%v", children[0].Size, children[1].Size)
	}
	if got := children[0].Data.BlockID; got != "block-1" {
		t.Fatalf("left pane = %q, want the agent block", got)
	}
	if got := children[1].Data.BlockID; got != "block-2" || !isZetaIDEBlock(snap.Blocks[got]) {
		t.Fatalf("right pane = %q, want the zetaide block", got)
	}
}

func TestHostIdeOpenMissingBinaryShowsError(t *testing.T) {
	isolateMissingZetaIDE(t)
	app, fake := ideTestApp(t, nil)
	app.Snapshot.Set(testSnapshot("term", map[string]any{
		"title": "Agent", "view": "term", "controller": "shell",
	}))

	if !app.hostQueryFor("block-1", "ide.open", map[string]any{"mode": "ide"}) {
		t.Fatal("ide.open host query was not handled")
	}
	if got := len(fake.callsOf("createblock")); got != 0 {
		t.Fatalf("missing zetaide still created %d blocks", got)
	}
	if got, want := app.Error.Peek(), i18n.T(i18n.LocaleEnglish, i18n.IdeNotFound); got != want {
		t.Fatalf("error = %q, want %q", got, want)
	}
	assertIDESidebarsClosed(t, app)
}

func TestHostIdeOpenRejectsMalformedQueries(t *testing.T) {
	installFakeZetaIDE(t)
	app, fake := ideTestApp(t, nil)
	app.Snapshot.Set(testSnapshot("term", map[string]any{
		"title": "Agent", "view": "term", "controller": "shell",
	}))
	cases := []struct {
		name    string
		command string
		fields  map[string]any
	}{
		{"unknown command", "sidebar.toggle", map[string]any{}},
		{"unknown mode", "ide.open", map[string]any{"mode": "browser"}},
		{"non-string mode", "ide.open", map[string]any{"mode": 1}},
		{"non-string arg", "ide.open", map[string]any{"mode": "ide", "arg": 1}},
		{"non-string format", "ide.open", map[string]any{"mode": "answer", "format": true, "arg": "a.md"}},
		{"markdown without arg", "ide.open", map[string]any{"mode": "markdown"}},
		{"answer without arg", "ide.open", map[string]any{"mode": "answer", "format": "html"}},
		{"answer unknown format", "ide.open", map[string]any{"mode": "answer", "format": "pdf", "arg": "a.pdf"}},
	}
	for _, tc := range cases {
		if app.hostQueryFor("block-1", tc.command, tc.fields) {
			t.Fatalf("%s was reported as handled", tc.name)
		}
	}
	if got := len(fake.callsOf("createblock")); got != 0 {
		t.Fatalf("malformed queries created %d blocks", got)
	}
	if app.Error.Peek() != "" {
		t.Fatalf("malformed queries set error %q", app.Error.Peek())
	}
	assertIDESidebarsClosed(t, app)
}

func TestHostQueryForKeepsRailToggle(t *testing.T) {
	app := NewApp(nil)
	defer app.Close()
	if app.leftRailOpen.Peek() {
		t.Fatal("rail starts open")
	}
	if !app.hostQueryFor("block-1", "rail.toggle", map[string]any{"side": "left"}) {
		t.Fatal("rail.toggle was not routed")
	}
	if !app.leftRailOpen.Peek() {
		t.Fatal("rail.toggle did not open the left rail")
	}
	if !app.hostQueryFor("block-1", "rail.toggle", map[string]any{"side": "left", "open": false}) {
		t.Fatal("rail.toggle open=false was not routed")
	}
	if app.leftRailOpen.Peek() {
		t.Fatal("rail.toggle open=false did not close the left rail")
	}
}

func TestHostIdeFeatureRequiresLocalZetaIDE(t *testing.T) {
	installFakeZetaIDE(t)
	app, _ := ideTestApp(t, nil)
	workdir := t.TempDir()

	local := testSnapshot("term", map[string]any{
		"title": "Agent", "view": "term", "controller": "shell", "cmd:cwd": workdir,
	})
	app.Snapshot.Set(local)
	host, _, conn, err := app.newTerminalTransport(local.Blocks["block-1"], true)
	if err != nil {
		t.Fatalf("local newTerminalTransport: %v", err)
	}
	if !hasFeature(host.Snapshot().Features, hostFeatureIde) {
		t.Fatalf("local hello features %v missing %q", host.Snapshot().Features, hostFeatureIde)
	}
	conn.Close()

	remote := testSnapshot("term", map[string]any{
		"title": "Agent", "view": "term", "controller": "shell", "connection": "ssh://build-box",
		"cmd:cwd": workdir,
	})
	app.Snapshot.Set(remote)
	host, _, conn, err = app.newTerminalTransport(remote.Blocks["block-1"], true)
	if err != nil {
		t.Fatalf("remote newTerminalTransport: %v", err)
	}
	if hasFeature(host.Snapshot().Features, hostFeatureIde) {
		t.Fatalf("remote hello features %v advertise %q", host.Snapshot().Features, hostFeatureIde)
	}
	conn.Close()

	isolateMissingZetaIDE(t)
	app.Snapshot.Set(local)
	host, _, conn, err = app.newTerminalTransport(local.Blocks["block-1"], true)
	if err != nil {
		t.Fatalf("missing-binary newTerminalTransport: %v", err)
	}
	if hasFeature(host.Snapshot().Features, hostFeatureIde) {
		t.Fatalf("hello features %v advertise %q without zetaide", host.Snapshot().Features, hostFeatureIde)
	}
	conn.Close()
}

func TestTerminalTransportDispatchesHostIdeQuery(t *testing.T) {
	bin := installFakeZetaIDE(t)
	app, fake := ideTestApp(t, nil)
	workdir := t.TempDir()
	snap := testSnapshot("term", map[string]any{
		"title": "Agent", "view": "term", "controller": "shell", "cmd:cwd": workdir,
	})
	app.Snapshot.Set(snap)
	app.Tabs.Set([]TabEntry{{ID: "tab-1", Name: "Work"}})

	host, _, conn, err := app.newTerminalTransport(snap.Blocks["block-1"], true)
	if err != nil {
		t.Fatalf("newTerminalTransport: %v", err)
	}
	defer conn.Close()

	if !hasFeature(host.Snapshot().Features, hostFeatureIde) {
		t.Fatalf("hello features %v missing %q", host.Snapshot().Features, hostFeatureIde)
	}
	acceptTSP(t, host, "q", map[string]any{
		"q": "host", "cmd": "ide.open", "mode": "markdown", "arg": "docs/Guide.md",
	})
	waitForShellTest(t, "transport host ide createblock", func() bool {
		return len(fake.callsOf("createblock")) == 1
	})
	payload := decodeCreateBlockCall(t, fake.callsOf("createblock")[0].Data)
	if payload.TabID != "tab-1" || payload.TargetBlockID != "block-1" || payload.TargetAction != "splitright" {
		t.Fatalf("createblock target = tab=%q block=%q action=%q",
			payload.TabID, payload.TargetBlockID, payload.TargetAction)
	}
	meta := payload.BlockDef.Meta
	if meta["cmd"] != bin || meta["cmd:cwd"] != workdir {
		t.Fatalf("createblock meta = %v", meta)
	}
	args := decodeMetaStringArgs(t, meta["cmd:args"])
	if len(args) != 1 || args[0] != "--view-markdown=docs/Guide.md" {
		t.Fatalf("cmd:args = %v, want [--view-markdown=docs/Guide.md]", args)
	}
	assertIDESidebarsClosed(t, app)
}
