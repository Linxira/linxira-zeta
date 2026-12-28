// Copyright 2026, Linxira OS contributors.
// SPDX-License-Identifier: Apache-2.0

package shell

import (
	"encoding/json"
	"errors"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/egoist/mygo/ui"

	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/i18n"
)

func TestNotesMetaRecoveryAndBounds(t *testing.T) {
	meta := map[string]any{NotesTextMetaKey: "# hello\nworld"}
	text, damaged := notesTextFromMeta(meta)
	if damaged || text != "# hello\nworld" {
		t.Fatalf("notesTextFromMeta = %q damaged=%v", text, damaged)
	}
	meta[NotesTextMetaKey] = 42
	if text, damaged := notesTextFromMeta(meta); text != "" || !damaged {
		t.Fatalf("malformed notes meta = %q damaged=%v, want empty damaged", text, damaged)
	}
	if text, damaged := notesTextFromMeta(map[string]any{}); text != "" || damaged {
		t.Fatalf("missing notes meta = %q damaged=%v", text, damaged)
	}

	oversized := strings.Repeat("界", notesMaxBytes)
	bounded, trimmed := boundNotesText(oversized)
	if !trimmed {
		t.Fatal("oversized note was not reported as trimmed")
	}
	if len(bounded) > notesMaxBytes {
		t.Fatalf("bounded note = %d bytes, limit %d", len(bounded), notesMaxBytes)
	}
	if !strings.HasPrefix(bounded, "界") || strings.ContainsRune(bounded, '\uFFFD') {
		t.Fatal("note truncation split a rune")
	}
}

func TestMetaDraftCoalescesEditsAndMergesSnapshots(t *testing.T) {
	var mu sync.Mutex
	saved := []string{}
	draft := newMetaDraft(time.Hour, func(value string) error {
		mu.Lock()
		saved = append(saved, value)
		mu.Unlock()
		return nil
	}, nil)
	draft.load(1, "server")
	draft.edit("a")
	draft.edit("ab")
	draft.edit("abc")
	mu.Lock()
	if len(saved) != 0 {
		t.Fatalf("save ran before the debounce flush: %v", saved)
	}
	mu.Unlock()
	if state := draft.state(); state.Status != metaSavePending {
		t.Fatalf("status after edits = %q, want pending", state.Status)
	}

	// A dirty local draft wins over an incoming snapshot.
	if value, changed := draft.load(2, "stale server"); changed || value != "abc" {
		t.Fatalf("dirty merge = %q changed=%v, want abc false", value, changed)
	}
	draft.flush()
	mu.Lock()
	if len(saved) != 1 || saved[0] != "abc" {
		t.Fatalf("saved after flush = %v, want [abc]", saved)
	}
	mu.Unlock()
	if state := draft.state(); state.Status != metaSaveSaved {
		t.Fatalf("status after flush = %q, want saved", state.Status)
	}

	// The pre-save snapshot has the same version and must not revert local text.
	if value, changed := draft.load(1, "server"); changed || value != "abc" {
		t.Fatalf("stale same-version merge = %q changed=%v", value, changed)
	}
	// The server echo clears the pending echo guard without changing text.
	if value, changed := draft.load(2, "abc"); changed || value != "abc" {
		t.Fatalf("echo merge = %q changed=%v", value, changed)
	}
	// Once clean, a newer snapshot is authoritative.
	if value, changed := draft.load(3, "remote"); !changed || value != "remote" {
		t.Fatalf("clean remote merge = %q changed=%v", value, changed)
	}
	// Older versions must never replace newer accepted data.
	if value, changed := draft.load(2, "older"); changed || value != "remote" {
		t.Fatalf("older merge = %q changed=%v", value, changed)
	}
}

func TestMetaDraftDebounceFiresAndRetries(t *testing.T) {
	var mu sync.Mutex
	saved := []string{}
	fail := true
	draft := newMetaDraft(10*time.Millisecond, func(value string) error {
		mu.Lock()
		defer mu.Unlock()
		if fail {
			return errors.New("boom")
		}
		saved = append(saved, value)
		return nil
	}, nil)
	draft.load(1, "")
	draft.edit("first")
	deadline := time.Now().Add(2 * time.Second)
	for {
		state := draft.state()
		if state.Status == metaSaveError {
			if state.Err != "boom" {
				t.Fatalf("error state = %q", state.Err)
			}
			break
		}
		if time.Now().After(deadline) {
			t.Fatalf("debounced save did not run, status %q", state.Status)
		}
		time.Sleep(2 * time.Millisecond)
	}
	if !draft.isDirty() {
		t.Fatal("failed save lost the dirty draft")
	}

	fail = false
	draft.retry()
	waitForShellTest(t, "retry save", func() bool {
		return draft.state().Status == metaSaveSaved
	})
	mu.Lock()
	defer mu.Unlock()
	if len(saved) != 1 || saved[0] != "first" {
		t.Fatalf("retry saved = %v, want [first]", saved)
	}
}

func TestMetaDraftDefersSerializationUntilWrite(t *testing.T) {
	serialized := 0
	saved := ""
	snapshot := func() string {
		serialized++
		return "snapshot"
	}
	draft := newMetaDraft(time.Hour, func(value string) error {
		saved = value
		return nil
	}, nil)
	draft.load(1, "")
	draft.editDeferred(snapshot)
	draft.editDeferred(snapshot)
	if serialized != 0 {
		t.Fatalf("serialized %d times before the debounce flush", serialized)
	}
	draft.flush()
	if serialized != 1 || saved != "snapshot" {
		t.Fatalf("serialized=%d saved=%q, want one snapshot write", serialized, saved)
	}
}

func TestMetaDraftKeepsEditsMadeDuringSave(t *testing.T) {
	var mu sync.Mutex
	saved := []string{}
	started := make(chan struct{})
	release := make(chan struct{})
	var first sync.Once
	draft := newMetaDraft(time.Hour, func(value string) error {
		mu.Lock()
		saved = append(saved, value)
		mu.Unlock()
		first.Do(func() {
			close(started)
			<-release
		})
		return nil
	}, nil)
	draft.load(1, "")
	draft.edit("first")
	go draft.flush()
	<-started
	if state := draft.state(); state.Status != metaSaveSaving {
		t.Fatalf("in-flight status = %q, want saving", state.Status)
	}
	draft.edit("second")
	if got := draft.current(); got != "second" {
		t.Fatalf("current during save = %q", got)
	}
	close(release)
	waitForShellTest(t, "first save completion", func() bool {
		return draft.state().Status == metaSavePending
	})
	if !draft.isDirty() {
		t.Fatal("edit made during save was treated as saved")
	}
	draft.flush()
	mu.Lock()
	got := append([]string(nil), saved...)
	mu.Unlock()
	if len(got) != 2 || got[0] != "first" || got[1] != "second" {
		t.Fatalf("saved writes = %v, want [first second]", got)
	}
}

func TestNotesStateDamagedRecoveryClearsOnEdit(t *testing.T) {
	app := NewApp(nil)
	defer app.Close()
	state := app.notesState("block-1")
	state.observe(1, "", true, false)
	if !state.damaged.Peek() {
		t.Fatal("non-string notes metadata did not set the damaged flag")
	}
	state.edit("fresh")
	if state.damaged.Peek() {
		t.Fatal("editing did not clear the damaged flag")
	}
	if state.text.Peek() != "fresh" {
		t.Fatalf("editor text = %q", state.text.Peek())
	}
}

func TestNotesPersistenceWritesBlockMeta(t *testing.T) {
	fake, client, rpc := newShellRPCFake(t, func(cmd string, raw json.RawMessage) (any, error) {
		return nil, nil
	})
	app := NewApp(client)
	defer app.Close()
	attachShellRPC(app, client, rpc)
	app.Snapshot.Set(testSnapshot(NotesViewID, nil))

	state := app.notesState("block-1")
	state.observe(1, "", false, false)
	state.edit("draft one")
	state.edit("draft two")
	state.flush()

	calls := testSetMetaCalls(t, fake.callsOf("setmeta"))
	if len(calls) != 1 {
		t.Fatalf("setmeta calls = %v, want exactly one debounced write", calls)
	}
	if calls[0].ORef != "block:block-1" {
		t.Fatalf("oref = %q", calls[0].ORef)
	}
	if got := calls[0].Meta[NotesTextMetaKey]; got != "draft two" {
		t.Fatalf("notes:text = %v, want latest draft", got)
	}
	if state.draft.state().Status != metaSaveSaved {
		t.Fatalf("save status = %q", state.draft.state().Status)
	}
}

func TestNotesTesterRenderTypesAndReportsState(t *testing.T) {
	fake, client, rpc := newShellRPCFake(t, func(cmd string, raw json.RawMessage) (any, error) {
		return nil, nil
	})
	app := NewApp(client)
	defer app.Close()
	attachShellRPC(app, client, rpc)
	snap := testSnapshot(NotesViewID, nil)
	block := snap.Blocks["block-1"]
	app.Snapshot.Set(snap)
	state := app.notesState("block-1")

	tt := ui.NewTester(func() {
		ui.Dynamic(func() {
			_ = app.locale.Get()
			app.renderNotesBlock(snap, block)
		})
	}, 1000, 700)
	defer tt.Close()
	tt.Frame()
	for _, want := range []string{"Notes", "Saved", "0 / 262144 bytes", "Note mode", "Edit", "Preview"} {
		if !tt.HasText(want) {
			t.Errorf("notes view missing %q; texts=%v", want, tt.Texts())
		}
	}
	if err := tt.Focus("Notes editor"); err != nil {
		t.Fatalf("focus notes editor: %v", err)
	}
	tt.Type("hello")
	if got := state.text.Peek(); got != "hello" {
		t.Fatalf("typed notes = %q, want hello", got)
	}
	tt.Frame()
	if !tt.HasText("Unsaved changes") {
		t.Fatalf("pending state missing; texts=%v", tt.Texts())
	}
	state.flush()
	tt.Frame()
	if !tt.HasText("Saved") {
		t.Fatalf("saved state missing; texts=%v", tt.Texts())
	}
	calls := testSetMetaCalls(t, fake.callsOf("setmeta"))
	if len(calls) != 1 || calls[0].Meta[NotesTextMetaKey] != "hello" {
		t.Fatalf("saved calls = %v", calls)
	}

	app.applyFullConfig(map[string]any{"app:language": i18n.LocaleChinese}, "", "")
	tt.Frame()
	for _, want := range []string{"笔记", "已保存", "笔记模式", "编辑", "预览"} {
		if !tt.HasText(want) {
			t.Errorf("Chinese notes view missing %q; texts=%v", want, tt.Texts())
		}
	}
}

func TestNotesTesterShowsSaveErrorWithoutRPC(t *testing.T) {
	app := NewApp(nil)
	defer app.Close()
	snap := testSnapshot(NotesViewID, nil)
	block := snap.Blocks["block-1"]
	app.Snapshot.Set(snap)
	state := app.notesState("block-1")

	tt := ui.NewTester(func() {
		ui.Dynamic(func() {
			_ = app.locale.Get()
			app.renderNotesBlock(snap, block)
		})
	}, 1000, 700)
	defer tt.Close()
	tt.Frame()
	if err := tt.Focus("Notes editor"); err != nil {
		t.Fatalf("focus notes editor: %v", err)
	}
	tt.Type("offline")
	state.flush()
	tt.Frame()
	if state.draft.state().Status != metaSaveError {
		t.Fatalf("save status = %q, want error", state.draft.state().Status)
	}
	for _, want := range []string{"Couldn't save", "wavesrv connection is not ready"} {
		if !tt.HasText(want) {
			t.Errorf("error state missing %q; texts=%v", want, tt.Texts())
		}
	}
}

func TestNotesTesterPreviewToggleRendersMarkdownLive(t *testing.T) {
	fake, client, rpc := newShellRPCFake(t, func(cmd string, raw json.RawMessage) (any, error) {
		return nil, nil
	})
	app := NewApp(client)
	defer app.Close()
	attachShellRPC(app, client, rpc)
	snap := testSnapshot(NotesViewID, map[string]any{
		NotesTextMetaKey: "# Heading\n\n- alpha\n- beta\n\n```go\nfmt.Println(\"hi\")\n```",
	})
	block := snap.Blocks["block-1"]
	app.Snapshot.Set(snap)
	state := app.notesState("block-1")

	tt := ui.NewTester(func() {
		ui.Dynamic(func() {
			_ = app.locale.Get()
			app.renderNotesBlock(snap, block)
		})
	}, 1000, 700)
	defer tt.Close()
	tt.Frame()
	if !tt.Checked("Edit") || tt.Checked("Preview") {
		t.Fatalf("default notes mode = edit:%v preview:%v, want Edit", tt.Checked("Edit"), tt.Checked("Preview"))
	}
	if err := tt.Focus("Notes editor"); err != nil {
		t.Fatalf("default edit mode editor missing: %v", err)
	}
	if tt.HasText("Nothing to preview") {
		t.Fatalf("empty preview hint shown in edit mode: %v", tt.Texts())
	}

	if err := tt.Click("Preview"); err != nil {
		t.Fatalf("switch to preview: %v", err)
	}
	tt.Frame()
	if !tt.Checked("Preview") || tt.Checked("Edit") {
		t.Fatalf("preview mode not selected: edit=%v preview=%v", tt.Checked("Edit"), tt.Checked("Preview"))
	}
	if _, ok := tt.Find("Note preview"); !ok {
		t.Fatalf("preview region label missing; texts=%v", tt.Texts())
	}
	for _, want := range []string{"Heading", "alpha", "beta", "fmt.Println"} {
		if !tt.HasText(want) {
			t.Errorf("rendered preview missing %q; texts=%v", want, tt.Texts())
		}
	}
	for _, raw := range []string{"# Heading", "- alpha", "```"} {
		if tt.HasText(raw) {
			t.Errorf("preview leaked raw Markdown %q; texts=%v", raw, tt.Texts())
		}
	}
	if err := tt.Focus("Notes editor"); err == nil {
		t.Fatal("editor stayed mounted in preview mode")
	}

	// An unsaved local edit updates the live preview immediately.
	state.edit("# Second\n\n- gamma")
	tt.Frame()
	for _, want := range []string{"Second", "gamma"} {
		if !tt.HasText(want) {
			t.Errorf("live preview missing %q; texts=%v", want, tt.Texts())
		}
	}
	if tt.HasText("Heading") {
		t.Fatalf("live preview kept stale content: %v", tt.Texts())
	}

	if err := tt.Click("Edit"); err != nil {
		t.Fatalf("switch back to edit: %v", err)
	}
	tt.Frame()
	if err := tt.Focus("Notes editor"); err != nil {
		t.Fatalf("editor missing after returning to edit: %v", err)
	}
	if got := state.text.Peek(); got != "# Second\n\n- gamma" {
		t.Fatalf("editor text = %q after mode switches", got)
	}
	waitForShellTest(t, "preview edit save", func() bool {
		return state.draft.state().Status == metaSaveSaved && len(fake.callsOf("setmeta")) == 1
	})
	calls := testSetMetaCalls(t, fake.callsOf("setmeta"))
	if len(calls) != 1 || calls[0].Meta[NotesTextMetaKey] != "# Second\n\n- gamma" {
		t.Fatalf("saved calls = %v, want latest text once", calls)
	}
}

func TestNotesTesterPreviewEmptyStateAndTyping(t *testing.T) {
	app := NewApp(nil)
	defer app.Close()
	snap := testSnapshot(NotesViewID, nil)
	block := snap.Blocks["block-1"]
	app.Snapshot.Set(snap)
	state := app.notesState("block-1")

	tt := ui.NewTester(func() {
		ui.Dynamic(func() {
			_ = app.locale.Get()
			app.renderNotesBlock(snap, block)
		})
	}, 1000, 700)
	defer tt.Close()
	tt.Frame()
	if err := tt.Click("Preview"); err != nil {
		t.Fatalf("switch to preview: %v", err)
	}
	tt.Frame()
	for _, want := range []string{"Nothing to preview", "Write Markdown in Edit mode to see it rendered here."} {
		if !tt.HasText(want) {
			t.Errorf("empty preview missing %q; texts=%v", want, tt.Texts())
		}
	}
	if err := tt.Click("Edit"); err != nil {
		t.Fatalf("switch to edit: %v", err)
	}
	tt.Frame()
	if err := tt.Focus("Notes editor"); err != nil {
		t.Fatalf("focus notes editor: %v", err)
	}
	tt.Type("live **bold**")
	if got := state.text.Peek(); got != "live **bold**" {
		t.Fatalf("typed notes = %q", got)
	}
	if err := tt.Click("Preview"); err != nil {
		t.Fatalf("preview typed note: %v", err)
	}
	tt.Frame()
	for _, want := range []string{"live", "bold"} {
		if !tt.HasText(want) {
			t.Errorf("typed preview missing %q; texts=%v", want, tt.Texts())
		}
	}
	if tt.HasText("Nothing to preview") {
		t.Fatalf("empty hint stayed after typing: %v", tt.Texts())
	}
}

func TestNotesModeToggleFlushesOnceWithoutDuplicates(t *testing.T) {
	fake, client, rpc := newShellRPCFake(t, func(cmd string, raw json.RawMessage) (any, error) {
		return nil, nil
	})
	app := NewApp(client)
	defer app.Close()
	attachShellRPC(app, client, rpc)
	snap := testSnapshot(NotesViewID, nil)
	block := snap.Blocks["block-1"]
	app.Snapshot.Set(snap)
	state := app.notesState("block-1")

	tt := ui.NewTester(func() {
		ui.Dynamic(func() {
			_ = app.locale.Get()
			app.renderNotesBlock(snap, block)
		})
	}, 1000, 700)
	defer tt.Close()
	tt.Frame()
	if err := tt.Focus("Notes editor"); err != nil {
		t.Fatalf("focus notes editor: %v", err)
	}
	tt.Type("# draft")
	if calls := fake.callsOf("setmeta"); len(calls) != 0 {
		t.Fatalf("saved before debounce or mode switch: %v", calls)
	}
	if err := tt.Click("Preview"); err != nil {
		t.Fatalf("switch to preview: %v", err)
	}
	waitForShellTest(t, "mode switch flush", func() bool {
		return state.draft.state().Status == metaSaveSaved && len(fake.callsOf("setmeta")) == 1
	})
	tt.Frame()
	if !tt.HasText("draft") {
		t.Fatalf("preview lost draft text after mode switch: %v", tt.Texts())
	}
	if err := tt.Click("Edit"); err != nil {
		t.Fatalf("switch to edit: %v", err)
	}
	if err := tt.Click("Preview"); err != nil {
		t.Fatalf("switch back to preview: %v", err)
	}
	waitForShellRPCIdle(t, fake)
	tt.Frame()
	if got := state.text.Peek(); got != "# draft" {
		t.Fatalf("text after toggling = %q, want draft preserved", got)
	}
	calls := testSetMetaCalls(t, fake.callsOf("setmeta"))
	if len(calls) != 1 || calls[0].Meta[NotesTextMetaKey] != "# draft" {
		t.Fatalf("saved calls after toggles = %v, want one write", calls)
	}
	if err := tt.Click("Edit"); err != nil {
		t.Fatalf("return to edit: %v", err)
	}
	tt.Frame()
	if err := tt.Focus("Notes editor"); err != nil {
		t.Fatalf("editor missing after toggle: %v", err)
	}
	if got := state.text.Peek(); got != "# draft" {
		t.Fatalf("editor text after toggling = %q", got)
	}
}

func TestNotesCloseFlushesPendingDraft(t *testing.T) {
	fake, client, rpc := newShellRPCFake(t, func(cmd string, raw json.RawMessage) (any, error) {
		return nil, nil
	})
	app := NewApp(client)
	defer app.Close()
	attachShellRPC(app, client, rpc)
	var refreshOnce sync.Once
	refreshStarted := make(chan struct{})
	fake.mu.Lock()
	fake.serviceHandler = func(service, method string, args []json.RawMessage) (any, error) {
		refreshOnce.Do(func() { close(refreshStarted) })
		return nil, errors.New("unexpected service call")
	}
	fake.mu.Unlock()
	app.Snapshot.Set(testSnapshot(NotesViewID, nil))
	state := app.notesState("block-1")
	state.observe(1, "", false, false)
	state.edit("close draft")
	if calls := fake.callsOf("setmeta"); len(calls) != 0 {
		t.Fatalf("saved before close flush: %v", calls)
	}

	app.closeBlockByID("block-1")
	waitForShellTest(t, "close flush and delete", func() bool {
		return len(fake.callsOf("setmeta")) == 1 && len(fake.callsOf("deleteblock")) == 1
	})
	calls := testSetMetaCalls(t, fake.callsOf("setmeta"))
	if calls[0].Meta[NotesTextMetaKey] != "close draft" {
		t.Fatalf("close flush saved %v, want close draft", calls[0].Meta)
	}
	cmds := fake.callCommands()
	setMeta, deleteBlock := -1, -1
	for index, cmd := range cmds {
		switch cmd {
		case "setmeta":
			if setMeta < 0 {
				setMeta = index
			}
		case "deleteblock":
			if deleteBlock < 0 {
				deleteBlock = index
			}
		}
	}
	if setMeta < 0 || deleteBlock < 0 || setMeta > deleteBlock {
		t.Fatalf("calls = %v, want setmeta before deleteblock", cmds)
	}
	// Wait for the post-delete refresh so its UI-thread post cannot race the
	// deferred Close (there is no window context in this headless test).
	waitForShellTest(t, "close refresh settle", func() bool {
		select {
		case <-refreshStarted:
		default:
			return false
		}
		app.mu.Lock()
		defer app.mu.Unlock()
		return !app.refreshing
	})
}

func TestNotesAppCloseFlushesPendingDraft(t *testing.T) {
	fake, client, rpc := newShellRPCFake(t, func(cmd string, raw json.RawMessage) (any, error) {
		return nil, nil
	})
	app := NewApp(client)
	attachShellRPC(app, client, rpc)
	app.Snapshot.Set(testSnapshot(NotesViewID, nil))
	state := app.notesState("block-1")
	state.observe(1, "", false, false)
	state.edit("shutdown draft")

	app.Close()
	calls := testSetMetaCalls(t, fake.callsOf("setmeta"))
	if len(calls) != 1 || calls[0].Meta[NotesTextMetaKey] != "shutdown draft" {
		t.Fatalf("app close calls = %v, want pending draft flushed", calls)
	}
}

func TestNotesTesterWarningsAndSaveErrorAcrossModes(t *testing.T) {
	app := NewApp(nil)
	defer app.Close()
	snap := testSnapshot(NotesViewID, nil)
	block := snap.Blocks["block-1"]
	app.Snapshot.Set(snap)
	state := app.notesState("block-1")

	tt := ui.NewTester(func() {
		ui.Dynamic(func() {
			_ = app.locale.Get()
			app.renderNotesBlock(snap, block)
		})
	}, 1000, 700)
	defer tt.Close()
	tt.Frame()
	state.observe(2, "", true, true)
	tt.Frame()
	for _, want := range []string{
		i18n.T(i18n.LocaleEnglish, i18n.NotesDamaged),
		i18n.T(i18n.LocaleEnglish, i18n.NotesTrimmed),
	} {
		if !tt.HasText(want) {
			t.Errorf("edit mode missing warning %q; texts=%v", want, tt.Texts())
		}
	}
	if err := tt.Click("Preview"); err != nil {
		t.Fatalf("switch to preview: %v", err)
	}
	tt.Frame()
	for _, want := range []string{
		"Nothing to preview",
		i18n.T(i18n.LocaleEnglish, i18n.NotesDamaged),
		i18n.T(i18n.LocaleEnglish, i18n.NotesTrimmed),
	} {
		if !tt.HasText(want) {
			t.Errorf("preview mode missing warning/empty hint %q; texts=%v", want, tt.Texts())
		}
	}
	state.edit("recovered")
	tt.Frame()
	if !tt.HasText("recovered") {
		t.Fatalf("preview missing recovered text: %v", tt.Texts())
	}
	if tt.HasText(i18n.T(i18n.LocaleEnglish, i18n.NotesDamaged)) {
		t.Fatalf("damage warning stayed after editing: %v", tt.Texts())
	}
	if !tt.HasText(i18n.T(i18n.LocaleEnglish, i18n.NotesTrimmed)) {
		t.Fatalf("trim warning disappeared after editing: %v", tt.Texts())
	}
}

func TestNotesStateIsolationAcrossBlocksAndApps(t *testing.T) {
	app1 := NewApp(nil)
	defer app1.Close()
	app2 := NewApp(nil)
	defer app2.Close()

	first := app1.notesState("block-1")
	second := app1.notesState("block-2")
	other := app2.notesState("block-1")
	if first == second || first == other || second == other {
		t.Fatal("notes state was shared across blocks or app instances")
	}
	if first.mode.Peek() != notesModeEdit {
		t.Fatalf("default mode = %d, want edit", first.mode.Peek())
	}
	first.mode.Set(notesModePreview)
	first.edit("app1 block1")
	if second.text.Peek() != "" || other.text.Peek() != "" {
		t.Fatalf("notes text leaked: second=%q other=%q", second.text.Peek(), other.text.Peek())
	}
	if second.mode.Peek() != notesModeEdit || other.mode.Peek() != notesModeEdit {
		t.Fatalf("notes mode leaked: second=%d other=%d", second.mode.Peek(), other.mode.Peek())
	}
}

func TestMetaDraftDiscardsSnapshotChangedWhileMaterializing(t *testing.T) {
	var saved []string
	draft := newMetaDraft(time.Hour, func(value string) error {
		saved = append(saved, value)
		return nil
	}, nil)
	draft.load(1, "")
	first := true
	draft.editDeferred(func() string {
		if first {
			first = false
			draft.edit("newer")
		}
		return "stale"
	})
	draft.flush()
	if len(saved) != 0 {
		t.Fatalf("stale snapshot was written: %v", saved)
	}
	if state := draft.state(); state.Status != metaSavePending {
		t.Fatalf("status after discarding stale snapshot = %q, want pending", state.Status)
	}
	draft.flush()
	if len(saved) != 1 || saved[0] != "newer" {
		t.Fatalf("saved after recovery = %v, want [newer]", saved)
	}
}
