// SPDX-License-Identifier: Apache-2.0

// This VT-backed test lives in a file ordered after the tests that force
// MYGO_GHOSTTY_VT to a missing library path: once the pinned MyGo plugin
// loads its native library, later tests in the same package process reuse it.

package shell

import (
	"strings"
	"testing"
	"time"

	"github.com/egoist/mygo/ui"

	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/term"
)

func TestTerminalShiftEnterAndCopyOnSelectWiring(t *testing.T) {
	srv, fake := newTermRPCFake(t)
	fake.setFullConfig(map[string]any{
		"settings": map[string]any{"term:copyonselect": true},
	})
	app := newShellTestApp(t, srv.URL)
	rpc := dialTermRPC(t, srv.URL)
	defer rpc.Close()
	app.mu.Lock()
	app.rpc = rpc
	app.mu.Unlock()

	snap := testSnapshot("term", map[string]any{"title": "Terminal", "view": "term", "controller": "shell"})
	block := snap.Blocks["block-1"]
	tb, _, _, err := app.ensureTerminal(snap, block)
	if err != nil {
		lower := strings.ToLower(err.Error())
		if strings.Contains(lower, "ghostty") || strings.Contains(lower, "natives") || strings.Contains(lower, "not supported") {
			t.Skipf("native VT library unavailable: %v", err)
		}
		t.Fatalf("ensureTerminal: %v", err)
	}
	if opts := tb.Options(); !opts.CopyOnSelect || len(opts.Keybinds) == 0 || opts.OnKey == nil {
		t.Fatalf("terminal options did not receive keyboard/copy-on-select config: %+v", opts)
	}
	before := 0
	if !app.handleTerminalKey(block, tb, ui.Shift, ui.KeyEnter) {
		t.Fatal("Shift+Enter was not consumed with default term:shiftenternewline")
	}
	waitForTermRPC(t, "Shift+Enter newline input", func() bool {
		return fake.has("input:block-1=\n")
	})
	block.Meta["term:shiftenternewline"] = false
	if app.handleTerminalKey(block, tb, ui.Shift, ui.KeyEnter) {
		t.Fatal("Shift+Enter was consumed despite term:shiftenternewline=false")
	}
	time.Sleep(20 * time.Millisecond)
	fake.mu.Lock()
	after := 0
	for _, event := range fake.events {
		if strings.HasPrefix(event, "input:block-1=") {
			after++
		}
	}
	fake.mu.Unlock()
	if after != before+1 {
		t.Fatalf("terminal input events = %d, want exactly one newline event", after)
	}
}

func TestTerminalLiveFontUpdateAndCursorRebuildWithVT(t *testing.T) {
	srv, fake := newTermRPCFake(t)
	fake.setFullConfig(map[string]any{
		"settings": map[string]any{
			"term:fontfamily":   "monospace",
			"term:fontsize":     float64(12),
			"term:copyonselect": false,
			"term:cursor":       "block",
			"term:cursorblink":  false,
		},
		"connections": map[string]any{},
	})
	app := newShellTestApp(t, srv.URL)
	rpc := dialTermRPC(t, srv.URL)
	defer rpc.Close()
	app.mu.Lock()
	app.rpc = rpc
	app.mu.Unlock()

	snap := testSnapshot("term", map[string]any{"title": "Terminal", "view": "term", "controller": "shell"})
	app.Snapshot.Set(snap)
	block := snap.Blocks["block-1"]
	tb, host, _, err := app.ensureTerminal(snap, block)
	if err != nil {
		lower := strings.ToLower(err.Error())
		if strings.Contains(lower, "ghostty") || strings.Contains(lower, "natives") || strings.Contains(lower, "not supported") {
			t.Skipf("native VT library unavailable: %v", err)
		}
		t.Fatalf("ensureTerminal: %v", err)
	}
	opts := tb.Options()
	if opts.Font.Family != "monospace" || opts.Font.Size != 12 ||
		opts.Cursor != term.CursorBlock || opts.CursorBlink {
		t.Fatalf("initial terminal options = %+v", opts)
	}
	used, ok := app.termBlockOptions(block.OID)
	if !ok || used != app.resolveTermBlock(block) {
		t.Fatalf("recorded options = %+v ok=%v, resolved=%+v", used, ok, app.resolveTermBlock(block))
	}

	termBefore, connBefore, hostBefore := tb.Terminal(), tb.Conn(), host
	app.applySavedSettings(map[string]any{
		"term:fontfamily":   `"JetBrains Mono"`,
		"term:fontsize":     float64(18),
		"term:copyonselect": true,
	}, nil)

	if app.termBlocks[block.OID] != tb {
		t.Fatal("live font update rebuilt the terminal block")
	}
	if app.tspHosts[block.OID] != hostBefore {
		t.Fatal("live font update replaced the TSP host")
	}
	if tb.Terminal() != termBefore || tb.Conn() != connBefore {
		t.Fatal("live font update replaced the terminal or connection")
	}
	opts = tb.Options()
	if opts.Font.Family != `"JetBrains Mono"` || opts.Font.Size != 18 || !opts.CopyOnSelect {
		t.Fatalf("options after live font update = %+v", opts)
	}
	if app.hasStaleTermBlockOptions() {
		t.Fatal("live-applied font options are still marked stale")
	}

	// Pinned MyGo has no live cursor setter, so cursor shape/blink changes
	// use the existing view rebuild path without destroying the controller.
	state := app.termConfigState()
	state.mu.Lock()
	state.settings = map[string]any{
		"term:fontfamily":   `"JetBrains Mono"`,
		"term:fontsize":     float64(18),
		"term:copyonselect": true,
		"term:cursor":       "bar",
		"term:cursorblink":  true,
	}
	state.mu.Unlock()
	app.applyTermConfig()
	if !app.hasStaleTermBlockOptions() {
		t.Fatal("cursor shape/blink change did not mark terminal options stale")
	}
	tb2, host2, _, err := app.ensureTerminal(snap, block)
	if err != nil {
		t.Fatalf("ensureTerminal after cursor change: %v", err)
	}
	if tb2 == tb {
		t.Fatal("cursor change reused the old terminal block")
	}
	if host2 == hostBefore {
		t.Fatal("cursor rebuild kept the old TSP host")
	}
	opts2 := tb2.Options()
	if opts2.Cursor != term.CursorBar || !opts2.CursorBlink ||
		opts2.Font.Family != `"JetBrains Mono"` || opts2.Font.Size != 18 {
		t.Fatalf("options after cursor rebuild = %+v", opts2)
	}
	if app.hasStaleTermBlockOptions() {
		t.Fatal("cursor rebuild left options stale")
	}
}
