// SPDX-License-Identifier: Apache-2.0

package shell

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/egoist/mygo/ui"

	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/gitops"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/i18n"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/theme"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/wavesrv"
)

func TestWorkspaceDirPrefersFocusedBlockCwd(t *testing.T) {
	app := NewApp(nil)
	defer app.Close()
	snap := testSnapshot("term", map[string]any{"cmd:cwd": "/focused/repo"})
	snap.Blocks["block-2"] = &wavesrv.Block{OID: "block-2", Meta: map[string]any{"view": "term", "cmd:cwd": "/other"}}
	app.Snapshot.Set(snap)
	if got := app.workspaceDir(); got != "/focused/repo" {
		t.Fatalf("workspaceDir = %q, want focused block cwd", got)
	}
}

func TestNativeShellFileTreeOpenPreview(t *testing.T) {
	fake, client, rpc := newShellRPCFake(t, func(cmd string, raw json.RawMessage) (any, error) {
		if cmd == "createblock" {
			return "block:preview-1", nil
		}
		return nil, nil
	})
	app := NewApp(client)
	defer app.Close()
	attachShellRPC(app, client, rpc)
	app.HomeDir = t.TempDir()
	dir := t.TempDir()
	file := filepath.Join(dir, "note.md")
	if err := os.WriteFile(file, []byte("# Note\n"), 0o644); err != nil {
		t.Fatalf("write note: %v", err)
	}
	app.Snapshot.Set(testSnapshot("notes", map[string]any{"cmd:cwd": dir, "title": "Main"}))
	app.Tabs.Set([]TabEntry{{ID: "tab-1", Name: "Work"}})
	tt := ui.NewTester(app.View, 1100, 700)
	defer tt.Close()

	app.openTreeFile(file)
	waitForShellTestUI(t, tt, "file tree preview block", func() bool { return len(fake.callsOf("createblock")) >= 1 })
	calls := fake.callsOf("createblock")
	var payload struct {
		BlockDef struct {
			Meta map[string]any `json:"meta"`
		} `json:"blockdef"`
	}
	if err := json.Unmarshal(calls[0].Data, &payload); err != nil {
		t.Fatalf("decode createblock: %v", err)
	}
	if payload.BlockDef.Meta["view"] != "preview" || payload.BlockDef.Meta["file"] != file {
		t.Fatalf("preview block meta = %v, want file %q", payload.BlockDef.Meta, file)
	}

	pdf := filepath.Join(dir, "report.PDF")
	if err := os.WriteFile(pdf, shellTestPDFBytes(), 0o644); err != nil {
		t.Fatalf("write pdf: %v", err)
	}
	app.openTreeFile(pdf)
	waitForShellTestUI(t, tt, "PDF file tree preview block", func() bool { return len(fake.callsOf("createblock")) >= 2 })
	calls = fake.callsOf("createblock")
	if err := json.Unmarshal(calls[1].Data, &payload); err != nil {
		t.Fatalf("decode PDF createblock: %v", err)
	}
	if payload.BlockDef.Meta["view"] != "preview" || payload.BlockDef.Meta["file"] != pdf {
		t.Fatalf("PDF preview block meta = %v, want file %q", payload.BlockDef.Meta, pdf)
	}
}

func TestNativeShellGitDockReusesRenderers(t *testing.T) {
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, "note.md"), []byte("# Note\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	app := NewApp(nil)
	defer app.Close()
	app.applyFullConfig(map[string]any{"app:language": "en"}, "1.0.0", "")
	snap := testSnapshot("notes", map[string]any{"cmd:cwd": dir, "title": "Main"})
	app.Snapshot.Set(snap)
	app.Tabs.Set([]TabEntry{{ID: "tab-1", Name: "Work"}})
	app.Workspaces.Set([]WorkspaceEntry{{ID: "ws-1", Name: "Main", Active: true}})
	app.gitDir = dir
	app.gitStatus.Set(gitops.Status{
		IsRepo: true, Root: dir, Branch: "main",
		Staged: 1, Unstaged: 1, Untracked: 0,
		Changes: []gitops.Change{
			{Path: "a.go", Status: "M", Staged: true},
			{Path: "b.go", Status: "M", Unstaged: true},
		},
		LastCommit: "abc123 Initial",
	})
	app.gitBranches.Set([]gitops.Branch{
		{Name: "main", Current: true, Subject: "chore: bump version to 1.5.44"},
		{Name: "feat/answer-tui-pin", Subject: "feat(ui): restore live token-rate surfaces and composerTokenRate"},
	})
	app.gitLog.Set([]gitops.Commit{{OID: "abc123", Short: "abc123", Subject: "Initial commit", Author: "Ada", Date: "2026-12-22"}})
	app.gitDiff.Set("diff --git a/a.go b/a.go\n--- a/a.go\n+++ b/a.go\n@@ -1 +1 @@\n-old\n+new\n")
	app.gitSelectedCommit.Set("abc123")

	app.gitPaneOpen.Set(true)
	app.gitPaneTab.Set("changes")
	tt := ui.NewTester(app.View, 1400, 860)
	for _, want := range []string{"Changes", "Branches", "History", "Diff", "main", "a.go", "b.go", "Commit", "Staged 1"} {
		if !tt.HasText(want) {
			t.Fatalf("git changes dock missing %q; texts=%v", want, tt.Texts())
		}
	}
	tt.Close()

	app.gitPaneTab.Set("branches")
	app.gitBranchFilter.Set("")
	tt = ui.NewTester(app.View, 1400, 860)
	for _, want := range []string{"main", "current", "chore: bump version to 1.5.44", "feat/answer-tui-pin"} {
		if !tt.HasText(want) {
			t.Fatalf("git branches dock missing %q; texts=%v", want, tt.Texts())
		}
	}
	nameRect, ok := tt.Find("main")
	if !ok {
		t.Fatal("git branches dock missing main row rect")
	}
	subjectRect, ok := tt.Find("chore: bump version to 1.5.44")
	if !ok {
		t.Fatal("git branches dock missing main subject rect")
	}
	nextRect, ok := tt.Find("feat/answer-tui-pin")
	if !ok {
		t.Fatal("git branches dock missing second branch rect")
	}
	if subjectRect.Y < nameRect.Y+nameRect.H {
		t.Fatalf("branch subject overlaps its name: name=%+v subject=%+v", nameRect, subjectRect)
	}
	if nextRect.Y < subjectRect.Y+subjectRect.H {
		t.Fatalf("branch rows overlap: subject=%+v next=%+v", subjectRect, nextRect)
	}
	tt.Close()

	app.gitPaneTab.Set("history")
	tt = ui.NewTester(app.View, 1400, 860)
	for _, want := range []string{"Initial commit", "+new"} {
		if !tt.HasText(want) {
			t.Fatalf("git history dock missing %q; texts=%v", want, tt.Texts())
		}
	}
	tt.Close()

	app.gitPaneTab.Set("diff")
	tt = ui.NewTester(app.View, 1400, 860)
	for _, want := range []string{"Diff", "a.go", "+new"} {
		if !tt.HasText(want) {
			t.Fatalf("git diff dock missing %q; texts=%v", want, tt.Texts())
		}
	}
	tt.Close()
}

type fakeGitCall struct {
	dir  string
	args []string
}

type fakeGitRunner struct {
	mu          sync.Mutex
	calls       []fakeGitCall
	root        string
	statusRaw   string
	branchesRaw string
	logRaw      string
	diffRaw     string
	override    func(ctx context.Context, dir string, args []string) (string, error, bool)
}

func newFakeGitRunner() *fakeGitRunner {
	return &fakeGitRunner{
		root:        "/repo",
		statusRaw:   "M  staged.go\x00 M work.go\x00",
		branchesRaw: "*\x00main\x00origin/main\x00abc123\x00Initial commit\n \x00feature/x\x00\x00def456\x00Feature branch\n",
		logRaw:      "abc123full\x00abc123\x00Ada\x002026-12-22T00:00:00Z\x00Initial commit\x00HEAD -> main\x1e",
		diffRaw:     "diff --git a/work.go b/work.go\n--- a/work.go\n+++ b/work.go\n@@ -1 +1 @@\n-old\n+new\n",
	}
}

func (f *fakeGitRunner) service() *gitops.Service {
	return gitops.NewWithRunner(f.run)
}

func (f *fakeGitRunner) setOverride(fn func(ctx context.Context, dir string, args []string) (string, error, bool)) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.override = fn
}

func (f *fakeGitRunner) run(ctx context.Context, dir string, args ...string) (string, error) {
	f.mu.Lock()
	f.calls = append(f.calls, fakeGitCall{dir: dir, args: append([]string(nil), args...)})
	override := f.override
	root, statusRaw, branchesRaw, logRaw, diffRaw := f.root, f.statusRaw, f.branchesRaw, f.logRaw, f.diffRaw
	f.mu.Unlock()
	if override != nil {
		if out, err, ok := override(ctx, dir, args); ok {
			return out, err
		}
	}
	if len(args) == 0 {
		return "", errors.New("no git args")
	}
	joined := strings.Join(args, " ")
	switch {
	case args[0] == "rev-parse" && len(args) >= 2 && args[1] == "--show-toplevel":
		return root + "\n", nil
	case args[0] == "rev-parse" && len(args) >= 3 && args[1] == "--abbrev-ref" && args[2] == "HEAD":
		return "main\n", nil
	case args[0] == "rev-parse" && strings.Contains(joined, "--symbolic-full-name"):
		return "", errors.New("no upstream")
	case args[0] == "status":
		return statusRaw, nil
	case args[0] == "log" && len(args) >= 2 && args[1] == "-1":
		return "abc123 Initial commit\n", nil
	case args[0] == "branch":
		return branchesRaw, nil
	case args[0] == "log":
		return logRaw, nil
	case args[0] == "diff" || args[0] == "show":
		return diffRaw, nil
	case args[0] == "add" || args[0] == "reset" || args[0] == "rm" || args[0] == "commit" || args[0] == "checkout":
		return "", nil
	default:
		return "", errors.New("unexpected git args: " + joined)
	}
}

func (f *fakeGitRunner) snapshotCalls() []fakeGitCall {
	f.mu.Lock()
	defer f.mu.Unlock()
	return append([]fakeGitCall(nil), f.calls...)
}

func (f *fakeGitRunner) countCalls(prefix string) int {
	n := 0
	for _, call := range f.snapshotCalls() {
		if strings.HasPrefix(strings.Join(call.args, " "), prefix) {
			n++
		}
	}
	return n
}

func newGitDockRenderApp(t *testing.T, dir string, fake *fakeGitRunner) *App {
	t.Helper()
	app := NewApp(nil)
	t.Cleanup(app.Close)
	app.applyFullConfig(map[string]any{"app:language": "en"}, "1.0.0", "")
	app.Snapshot.Set(testSnapshot("notes", map[string]any{"cmd:cwd": dir, "title": "Main"}))
	app.Tabs.Set([]TabEntry{{ID: "tab-1", Name: "Work"}})
	app.Workspaces.Set([]WorkspaceEntry{{ID: "ws-1", Name: "Main", Active: true}})
	if fake == nil {
		fake = newFakeGitRunner()
	}
	fake.root = dir
	app.gitService = fake.service()
	app.gitDir = dir
	app.gitStatus.Set(gitops.Status{
		IsRepo: true, Root: dir, Branch: "main",
		Staged: 1, Unstaged: 1,
		Changes: []gitops.Change{
			{Path: "staged.go", Status: "M", Staged: true},
			{Path: "work.go", Status: "M", Unstaged: true},
		},
		LastCommit: "abc123 Initial",
	})
	app.gitBranches.Set([]gitops.Branch{
		{Name: "main", Current: true, Subject: "Initial commit"},
		{Name: "feature/x", Subject: "Feature branch"},
	})
	app.gitLog.Set([]gitops.Commit{
		{OID: "abc123", Short: "abc123", Subject: "Initial commit", Author: "Ada", Date: "2026-12-22"},
	})
	app.gitDiff.Set("diff --git a/work.go b/work.go\n--- a/work.go\n+++ b/work.go\n@@ -1 +1 @@\n-old\n+new\n")
	app.gitSelectedCommit.Set("abc123")
	app.gitPaneOpen.Set(true)
	app.gitPaneTab.Set("changes")
	return app
}

func splitterCenter(t *testing.T, tt *ui.Tester, name string) ui.Point {
	t.Helper()
	info, ok := tt.AccessByRole(ui.RoleSplitter, name)
	if !ok {
		t.Fatalf("splitter %q missing; access=%+v", name, tt.AccessAll())
	}
	return ui.Point{X: info.Bounds.X + info.Bounds.W/2, Y: info.Bounds.Y + info.Bounds.H/2}
}

func TestGitDockSplitterResizeClampReset(t *testing.T) {
	dir := t.TempDir()
	app := newGitDockRenderApp(t, dir, newFakeGitRunner())
	tt := ui.NewTester(app.View, 1400, 860)
	defer tt.Close()
	tt.Frame()

	if got := app.gitDockWidth.Peek(); got != gitDockDefaultWidth {
		t.Fatalf("default Git dock width = %v, want %v", got, gitDockDefaultWidth)
	}
	dockBefore, ok := tt.Find("Changes")
	if !ok {
		t.Fatalf("Changes tab missing: %v", tt.Texts())
	}
	settingsBefore, ok := tt.Find("Settings")
	if !ok {
		t.Fatalf("Settings rail button missing: %v", tt.Texts())
	}
	label := app.t(i18n.GitDockResizeLabel)
	center := splitterCenter(t, tt, label)
	tt.Drag(center, ui.Point{X: center.X - 40, Y: center.Y})
	tt.Frame()
	if got := app.gitDockWidth.Peek(); math.Abs(float64(got-600)) > 1 {
		t.Fatalf("after dragging left 40, dock width = %v, want 600", got)
	}
	dockAfter, ok := tt.Find("Changes")
	if !ok {
		t.Fatalf("Changes tab missing after resize: %v", tt.Texts())
	}
	if dockBefore.X-dockAfter.X < 35 {
		t.Fatalf("dock did not enlarge leftward: before=%+v after=%+v", dockBefore, dockAfter)
	}
	if settingsAfter, ok := tt.Find("Settings"); !ok || settingsAfter != settingsBefore {
		t.Fatalf("right rail moved during dock resize: before=%+v after=%+v", settingsBefore, settingsAfter)
	}

	// Dragging toward the right edge shrinks the dock to its minimum.
	center = splitterCenter(t, tt, label)
	tt.Drag(center, ui.Point{X: 1390, Y: center.Y})
	tt.Frame()
	if got := app.gitDockWidth.Peek(); math.Abs(float64(got-gitDockMinWidth)) > 0.5 {
		t.Fatalf("dock width at minimum = %v, want %v", got, gitDockMinWidth)
	}

	// Dragging left stops at min(720, 46% of the room).
	room := float32(1400 - theme.RightRailWidth)
	wantMax := gitDockMaxWidth
	if share := room * gitDockMaxFraction; share < wantMax {
		wantMax = share
	}
	center = splitterCenter(t, tt, label)
	tt.Drag(center, ui.Point{X: 0, Y: center.Y})
	tt.Frame()
	if got := app.gitDockWidth.Peek(); math.Abs(float64(got-wantMax)) > 1 {
		t.Fatalf("dock width at maximum = %v, want %v", got, wantMax)
	}

	// A double click resets the divider to the default DIP width.
	center = splitterCenter(t, tt, label)
	tt.ClickCount(center, 2)
	tt.Frame()
	if got := app.gitDockWidth.Peek(); got != gitDockDefaultWidth {
		t.Fatalf("dock width after double-click reset = %v, want %v", got, gitDockDefaultWidth)
	}

	// The divider label follows the active locale.
	app.applyFullConfig(map[string]any{"app:language": "zh-CN"}, "1.0.0", "")
	tt.Frame()
	if _, ok := tt.AccessByRole(ui.RoleSplitter, "调整 Git 面板宽度"); !ok {
		t.Fatalf("localized splitter label missing; access=%+v", tt.AccessAll())
	}
}

func TestGitDockWidthPersistenceAndClamping(t *testing.T) {
	t.Run("roundtrip preserves welcomeSeen", func(t *testing.T) {
		storage := t.TempDir()
		if err := writeShellPrefs(filepath.Join(storage, "shell-ui.json"), shellPrefs{
			WelcomeSeen:  true,
			GitDockWidth: 640,
		}); err != nil {
			t.Fatal(err)
		}
		app := newGitDockRenderApp(t, t.TempDir(), newFakeGitRunner())
		app.StorageDir = storage
		tt := ui.NewTester(app.View, 1400, 860)
		defer tt.Close()
		tt.Frame()

		if got := app.gitDockWidth.Peek(); got != 640 {
			t.Fatalf("loaded Git dock width = %v, want 640", got)
		}
		if app.welcomeOpen.Peek() || tt.HasText("Welcome to Zeta Terminal") {
			t.Fatal("welcome reopened despite welcomeSeen=true")
		}

		label := app.t(i18n.GitDockResizeLabel)
		center := splitterCenter(t, tt, label)
		tt.Drag(center, ui.Point{X: center.X + 20, Y: center.Y})
		tt.Frame()
		changed := app.gitDockWidth.Peek()
		if changed >= 640 {
			t.Fatalf("dock width did not shrink after drag: %v", changed)
		}
		prefs := readShellPrefsForTest(t, storage)
		if !prefs.WelcomeSeen {
			t.Fatal("drag persistence lost welcomeSeen")
		}
		if math.Abs(float64(prefs.GitDockWidth-changed)) > 0.01 {
			t.Fatalf("persisted Git dock width = %v, want %v", prefs.GitDockWidth, changed)
		}

		center = splitterCenter(t, tt, label)
		tt.ClickCount(center, 2)
		tt.Frame()
		if got := app.gitDockWidth.Peek(); got != gitDockDefaultWidth {
			t.Fatalf("reset Git dock width = %v, want %v", got, gitDockDefaultWidth)
		}
		prefs = readShellPrefsForTest(t, storage)
		if !prefs.WelcomeSeen || prefs.GitDockWidth != gitDockDefaultWidth {
			t.Fatalf("reset persistence = %+v, want welcomeSeen=true width=%v", prefs, gitDockDefaultWidth)
		}

		// A later welcome dismissal keeps the resized width.
		app.gitDockWidth.Set(600)
		tt.Frame()
		app.markWelcomeSeen()
		prefs = readShellPrefsForTest(t, storage)
		if !prefs.WelcomeSeen || prefs.GitDockWidth != 600 {
			t.Fatalf("welcome dismissal lost Git dock width: %+v", prefs)
		}
	})

	t.Run("clamps loaded values", func(t *testing.T) {
		cases := []struct {
			name string
			raw  float32
			want float32
		}{
			{"too wide", 9999, gitDockMaxWidth},
			{"too narrow", 10, gitDockMinWidth},
			{"missing", 0, gitDockDefaultWidth},
			{"negative", -30, gitDockDefaultWidth},
		}
		for _, tc := range cases {
			t.Run(tc.name, func(t *testing.T) {
				storage := t.TempDir()
				if err := writeShellPrefs(filepath.Join(storage, "shell-ui.json"), shellPrefs{
					WelcomeSeen:  false,
					GitDockWidth: tc.raw,
				}); err != nil {
					t.Fatal(err)
				}
				app := NewApp(nil)
				t.Cleanup(app.Close)
				app.StorageDir = storage
				app.ensureShellState()
				if got := app.gitDockWidth.Peek(); got != tc.want {
					t.Fatalf("clamped Git dock width = %v, want %v", got, tc.want)
				}
				app.markWelcomeSeen()
				prefs := readShellPrefsForTest(t, storage)
				if prefs.GitDockWidth != tc.want || !prefs.WelcomeSeen {
					t.Fatalf("saved clamped prefs = %+v, want width=%v welcomeSeen=true", prefs, tc.want)
				}
			})
		}
	})
}

func TestGitDockNarrowHeaderControlsInBoundsAndClickable(t *testing.T) {
	dir := t.TempDir()
	fake := newFakeGitRunner()
	fake.root = dir
	app := newGitDockRenderApp(t, dir, fake)
	tt := ui.NewTester(app.View, 760, 620)
	defer tt.Close()
	tt.Frame()

	dockSplit := app.t(i18n.GitDockResizeLabel)
	splitInfo, ok := tt.AccessByRole(ui.RoleSplitter, dockSplit)
	if !ok {
		t.Fatalf("Git dock splitter missing; access=%+v", tt.AccessAll())
	}
	if splitInfo.Bounds.W < 10 || splitInfo.Bounds.W > 12 {
		t.Fatalf("Git dock handle width = %v, want 10–12 DIP", splitInfo.Bounds.W)
	}
	dockLeft := splitInfo.Bounds.X + splitInfo.Bounds.W/2
	rightEdge := float32(760 - theme.RightRailWidth)

	for _, tab := range []string{
		app.t(i18n.GitChangesTab),
		app.t(i18n.GitBranchesTab),
		app.t(i18n.GitHistoryTab),
		app.t(i18n.GitDiffTab),
	} {
		info, ok := tt.AccessByRole(ui.RoleTab, tab)
		if !ok {
			t.Fatalf("tab %q missing; access=%+v", tab, tt.AccessAll())
		}
		if info.Bounds.W < 24 || info.Bounds.H < 24 {
			t.Fatalf("tab %q hit area = %vx%v, want at least 24x24", tab, info.Bounds.W, info.Bounds.H)
		}
		if info.Bounds.X < dockLeft-1 || info.Bounds.X+info.Bounds.W > rightEdge+1 {
			t.Fatalf("tab %q outside dock bounds: tab=%+v dockLeft=%v rightEdge=%v", tab, info.Bounds, dockLeft, rightEdge)
		}
	}
	for _, name := range []string{app.t(i18n.GitRefresh), app.t(i18n.CommonClose)} {
		info, ok := tt.AccessByRole(ui.RoleButton, name)
		if !ok {
			t.Fatalf("header button %q missing; access=%+v", name, tt.AccessAll())
		}
		if info.Bounds.W < 24 || info.Bounds.H < 24 {
			t.Fatalf("header button %q hit area = %vx%v, want at least 24x24", name, info.Bounds.W, info.Bounds.H)
		}
		if info.Bounds.X < dockLeft-1 || info.Bounds.X+info.Bounds.W > rightEdge+1 {
			t.Fatalf("header button %q outside dock bounds: %+v dockLeft=%v rightEdge=%v", name, info.Bounds, dockLeft, rightEdge)
		}
	}

	for _, tc := range []struct {
		label string
		tab   string
	}{
		{app.t(i18n.GitBranchesTab), "branches"},
		{app.t(i18n.GitHistoryTab), "history"},
		{app.t(i18n.GitDiffTab), "diff"},
		{app.t(i18n.GitChangesTab), "changes"},
	} {
		if err := tt.Click(tc.label); err != nil {
			t.Fatalf("click tab %q: %v", tc.label, err)
		}
		tt.Frame()
		if got := app.gitPaneTab.Peek(); got != tc.tab {
			t.Fatalf("tab click %q selected %q, want %q", tc.label, got, tc.tab)
		}
	}

	if _, ok := tt.AccessNamed(app.t(i18n.GitCommitPlaceholder)); !ok {
		t.Fatalf("commit textarea accessible label missing; access=%+v", tt.AccessAll())
	}
	if err := tt.Click(app.t(i18n.GitBranchesTab)); err != nil {
		t.Fatalf("open branches tab: %v", err)
	}
	tt.Frame()
	if _, ok := tt.AccessNamed(app.t(i18n.GitBranchFilterPlaceholder)); !ok {
		t.Fatalf("branch filter accessible label missing; access=%+v", tt.AccessAll())
	}

	// Header refresh remains clickable at the minimum dock width.
	if err := tt.Click(app.t(i18n.GitChangesTab)); err != nil {
		t.Fatalf("return to changes: %v", err)
	}
	tt.Frame()
	beforeRefresh := fake.countCalls("status")
	if err := tt.Click(app.t(i18n.GitRefresh)); err != nil {
		t.Fatalf("click header refresh: %v", err)
	}
	waitForShellTestUI(t, tt, "header refresh", func() bool {
		return fake.countCalls("status") > beforeRefresh
	})

	if err := tt.Click(app.t(i18n.CommonClose)); err != nil {
		t.Fatalf("click dock close: %v", err)
	}
	tt.Frame()
	if app.gitPaneOpen.Peek() {
		t.Fatal("dock close button did not close the Git dock")
	}
	if _, ok := tt.AccessByRole(ui.RoleTab, app.t(i18n.GitChangesTab)); ok {
		t.Fatal("dock tabs remain accessible after closing the dock")
	}
}

func TestGitStageButtonClickIsolation(t *testing.T) {
	dir := t.TempDir()
	fake := newFakeGitRunner()
	fake.root = dir
	fake.statusRaw = " M a.go\x00M  b.go\x00"
	fake.diffRaw = "diff --git a/a.go b/a.go\n--- a/a.go\n+++ b/a.go\n@@ -1 +1 @@\n-old\n+new\n"
	app := newGitDockRenderApp(t, dir, fake)
	app.gitStatus.Set(gitops.Status{
		IsRepo: true, Root: dir, Branch: "main", Staged: 1, Unstaged: 1,
		Changes: []gitops.Change{
			{Path: "a.go", Status: "M", Unstaged: true},
			{Path: "b.go", Status: "M", Staged: true},
		},
		LastCommit: "abc123 Initial",
	})
	tt := ui.NewTester(app.View, 1400, 860)
	defer tt.Close()
	tt.Frame()

	stageA := app.t(i18n.GitStageAll) + " a.go"
	if err := tt.Click(stageA); err != nil {
		t.Fatalf("click stage %q: %v", stageA, err)
	}
	waitForShellTestUI(t, tt, "stage a.go call", func() bool {
		return fake.countCalls("add -- a.go") >= 1
	})
	if got := app.gitPaneTab.Peek(); got != "changes" {
		t.Fatalf("stage click switched Git tab to %q, want changes", got)
	}
	if got := app.gitDiffPath.Peek(); got != "" {
		t.Fatalf("stage click selected diff path %q", got)
	}
	for _, call := range fake.snapshotCalls() {
		if len(call.args) > 0 && call.args[0] == "diff" {
			t.Fatalf("stage click unexpectedly loaded a diff: %v", call.args)
		}
	}

	unstageB := app.t(i18n.GitUnstageAll) + " b.go"
	if err := tt.Click(unstageB); err != nil {
		t.Fatalf("click unstage %q: %v", unstageB, err)
	}
	waitForShellTestUI(t, tt, "unstage b.go call", func() bool {
		return fake.countCalls("reset -q HEAD -- b.go") >= 1
	})
	if got := app.gitPaneTab.Peek(); got != "changes" {
		t.Fatalf("unstage click switched Git tab to %q, want changes", got)
	}
	if got := app.gitDiffPath.Peek(); got != "" {
		t.Fatalf("unstage click selected diff path %q", got)
	}

	// Clicking the path itself still opens the working diff.
	waitForShellTestUI(t, tt, "post-stage refresh settled", func() bool {
		return !app.gitLoading.Peek() && app.gitStatus.Peek().IsRepo
	})
	if err := tt.Click("a.go"); err != nil {
		t.Fatalf("click change path: %v", err)
	}
	waitForShellTestUI(t, tt, "working diff for a.go", func() bool {
		return app.gitPaneTab.Peek() == "diff" && app.gitDiffPath.Peek() == "a.go" && strings.Contains(app.gitDiff.Peek(), "+new")
	})
}

func TestGitBranchSwitchAfterLegacyTabSwitch(t *testing.T) {
	dir := t.TempDir()
	app := newGitDockRenderApp(t, dir, newFakeGitRunner())
	tt := ui.NewTester(app.View, 1400, 860)
	defer tt.Close()
	tt.Frame()

	// The legacy sidebar-mode bridge switches to branches once, leaving the
	// sidebarMode signal equal to "branches" afterwards.
	app.sidebarMode.Set("branches")
	tt.Frame()
	if got := app.gitPaneTab.Peek(); got != "branches" {
		t.Fatalf("legacy bridge did not open branches: %q", got)
	}
	if err := tt.Click(app.t(i18n.GitChangesTab)); err != nil {
		t.Fatalf("switch to changes tab: %v", err)
	}
	tt.Frame()
	if got := app.gitPaneTab.Peek(); got != "changes" {
		t.Fatalf("changes tab click selected %q", got)
	}
	if app.sidebarMode.Peek() != "branches" {
		t.Fatalf("sidebarMode = %q, want stale branches", app.sidebarMode.Peek())
	}

	if err := tt.Click(app.t(i18n.GitBranchSwitch)); err != nil {
		t.Fatalf("click branch switch: %v", err)
	}
	tt.Frame()
	if got := app.gitPaneTab.Peek(); got != "branches" {
		t.Fatalf("branch switch selected %q, want branches", got)
	}
	if !app.gitPaneOpen.Peek() {
		t.Fatal("branch switch closed the Git dock")
	}
}

func TestGitRefreshAndDiffLoadsIgnoreStaleCompletions(t *testing.T) {
	t.Run("refresh", func(t *testing.T) {
		dir := t.TempDir()
		fake := newFakeGitRunner()
		fake.root = dir
		firstStarted := make(chan struct{})
		releaseFirst := make(chan struct{})
		firstReturned := make(chan struct{})
		var mu sync.Mutex
		statusCalls := 0
		fake.setOverride(func(_ context.Context, _ string, args []string) (string, error, bool) {
			if len(args) == 0 || args[0] != "status" {
				return "", nil, false
			}
			mu.Lock()
			statusCalls++
			n := statusCalls
			mu.Unlock()
			if n == 1 {
				close(firstStarted)
				<-releaseFirst
				close(firstReturned)
				return "", errors.New("stale status failure"), true
			}
			return " M fresh.go\x00", nil, true
		})
		app := newGitDockRenderApp(t, dir, fake)
		tt := ui.NewTester(app.View, 1200, 800)
		defer tt.Close()
		tt.Frame()

		app.refreshGit()
		select {
		case <-firstStarted:
		case <-time.After(2 * time.Second):
			t.Fatal("first refresh did not start")
		}
		app.refreshGit()
		waitForShellTestUI(t, tt, "second refresh to land", func() bool {
			st := app.gitStatus.Peek()
			return len(st.Changes) == 1 && st.Changes[0].Path == "fresh.go"
		})
		if app.gitLoading.Peek() {
			t.Fatal("git loading stayed true after newer refresh landed")
		}
		close(releaseFirst)
		select {
		case <-firstReturned:
		case <-time.After(2 * time.Second):
			t.Fatal("first refresh did not return")
		}
		deadline := time.Now().Add(250 * time.Millisecond)
		for time.Now().Before(deadline) {
			tt.Frame()
			st := app.gitStatus.Peek()
			if len(st.Changes) != 1 || st.Changes[0].Path != "fresh.go" {
				t.Fatalf("stale refresh overwrote status: %+v", st)
			}
			if got := app.gitError.Peek(); got != "" {
				t.Fatalf("stale refresh error leaked: %q", got)
			}
			time.Sleep(5 * time.Millisecond)
		}
	})

	t.Run("working diff", func(t *testing.T) {
		dir := t.TempDir()
		fake := newFakeGitRunner()
		fake.root = dir
		firstStarted := make(chan struct{})
		releaseFirst := make(chan struct{})
		firstReturned := make(chan struct{})
		var mu sync.Mutex
		diffCalls := 0
		fake.setOverride(func(_ context.Context, _ string, args []string) (string, error, bool) {
			if len(args) == 0 || args[0] != "diff" {
				return "", nil, false
			}
			mu.Lock()
			diffCalls++
			n := diffCalls
			mu.Unlock()
			if n == 1 {
				close(firstStarted)
				<-releaseFirst
				close(firstReturned)
				return "diff --git a/a.go b/a.go\n--- a/a.go\n+++ b/a.go\n@@ -1 +1 @@\n-old\n+stale\n", nil, true
			}
			return "diff --git a/b.go b/b.go\n--- a/b.go\n+++ b/b.go\n@@ -1 +1 @@\n-old\n+fresh\n", nil, true
		})
		app := newGitDockRenderApp(t, dir, fake)
		tt := ui.NewTester(app.View, 1200, 800)
		defer tt.Close()
		tt.Frame()

		app.loadWorkingDiff("a.go", false)
		select {
		case <-firstStarted:
		case <-time.After(2 * time.Second):
			t.Fatal("first working diff did not start")
		}
		app.loadWorkingDiff("b.go", true)
		waitForShellTestUI(t, tt, "newer working diff to land", func() bool {
			return app.gitDiffPath.Peek() == "b.go" && strings.Contains(app.gitDiff.Peek(), "+fresh")
		})
		close(releaseFirst)
		select {
		case <-firstReturned:
		case <-time.After(2 * time.Second):
			t.Fatal("first working diff did not return")
		}
		deadline := time.Now().Add(250 * time.Millisecond)
		for time.Now().Before(deadline) {
			tt.Frame()
			if app.gitDiffPath.Peek() != "b.go" || !app.gitDiffStaged.Peek() {
				t.Fatalf("stale working diff changed selection: path=%q staged=%v", app.gitDiffPath.Peek(), app.gitDiffStaged.Peek())
			}
			if diff := app.gitDiff.Peek(); strings.Contains(diff, "+stale") || !strings.Contains(diff, "+fresh") {
				t.Fatalf("stale working diff overwrote newer diff: %q", diff)
			}
			if got := app.gitDiffError.Peek(); got != "" {
				t.Fatalf("working diff error leaked: %q", got)
			}
			time.Sleep(5 * time.Millisecond)
		}
	})

	t.Run("commit diff", func(t *testing.T) {
		dir := t.TempDir()
		fake := newFakeGitRunner()
		fake.root = dir
		firstStarted := make(chan struct{})
		releaseFirst := make(chan struct{})
		firstReturned := make(chan struct{})
		var mu sync.Mutex
		showCalls := 0
		fake.setOverride(func(_ context.Context, _ string, args []string) (string, error, bool) {
			if len(args) == 0 || args[0] != "show" {
				return "", nil, false
			}
			mu.Lock()
			showCalls++
			n := showCalls
			mu.Unlock()
			if n == 1 {
				close(firstStarted)
				<-releaseFirst
				close(firstReturned)
				return "diff --git a/old.go b/old.go\n--- a/old.go\n+++ b/old.go\n@@ -1 +1 @@\n-old\n+stale\n", nil, true
			}
			return "diff --git a/new.go b/new.go\n--- a/new.go\n+++ b/new.go\n@@ -1 +1 @@\n-old\n+fresh\n", nil, true
		})
		app := newGitDockRenderApp(t, dir, fake)
		app.gitDiffPath.Set("stale.go")
		app.gitDiffStaged.Set(true)
		tt := ui.NewTester(app.View, 1200, 800)
		defer tt.Close()
		tt.Frame()

		app.loadCommitDiff("old-oid")
		select {
		case <-firstStarted:
		case <-time.After(2 * time.Second):
			t.Fatal("first commit diff did not start")
		}
		if app.gitDiffPath.Peek() != "" || app.gitDiffStaged.Peek() || app.gitSelectedCommit.Peek() != "old-oid" {
			t.Fatalf("commit transition left stale state: path=%q staged=%v selected=%q",
				app.gitDiffPath.Peek(), app.gitDiffStaged.Peek(), app.gitSelectedCommit.Peek())
		}
		app.loadCommitDiff("new-oid")
		waitForShellTestUI(t, tt, "newer commit diff to land", func() bool {
			return app.gitSelectedCommit.Peek() == "new-oid" && strings.Contains(app.gitDiff.Peek(), "+fresh")
		})
		close(releaseFirst)
		select {
		case <-firstReturned:
		case <-time.After(2 * time.Second):
			t.Fatal("first commit diff did not return")
		}
		deadline := time.Now().Add(250 * time.Millisecond)
		for time.Now().Before(deadline) {
			tt.Frame()
			if app.gitSelectedCommit.Peek() != "new-oid" {
				t.Fatalf("stale commit diff changed selection: %q", app.gitSelectedCommit.Peek())
			}
			if diff := app.gitDiff.Peek(); strings.Contains(diff, "+stale") || !strings.Contains(diff, "+fresh") {
				t.Fatalf("stale commit diff overwrote newer diff: %q", diff)
			}
			if got := app.gitDiffError.Peek(); got != "" {
				t.Fatalf("commit diff error leaked: %q", got)
			}
			time.Sleep(5 * time.Millisecond)
		}
	})
}

func TestGitDockLayoutWithLeftRailStudioAndAgentDock(t *testing.T) {
	dir := t.TempDir()
	app := newGitDockRenderApp(t, dir, newFakeGitRunner())
	app.applyFullConfig(map[string]any{"app:language": "en", "window:layout": layoutStudio}, "1.0.0", "")
	tt := ui.NewTester(app.View, 1500, 900)
	defer tt.Close()
	for range 2 {
		tt.Frame()
	}
	if app.effectiveLayout() != layoutStudio {
		t.Fatalf("effective layout = %q, want studio", app.effectiveLayout())
	}
	if !tt.HasText("Studio") || !tt.HasText("Terminal stage") {
		t.Fatalf("Studio stage missing: %v", tt.Texts())
	}
	settings, ok := tt.Find("Settings")
	if !ok {
		t.Fatalf("Settings rail button missing: %v", tt.Texts())
	}
	changes, ok := tt.Find("Changes")
	if !ok {
		t.Fatalf("Git dock missing beside Studio stage: %v", tt.Texts())
	}
	if changes.X >= settings.X {
		t.Fatalf("Git dock overlaps right rail: dock=%+v settings=%+v", changes, settings)
	}

	app.agentPanelOpen.Set(true)
	for range 2 {
		tt.Frame()
	}
	if !tt.HasText("No agent panel") {
		t.Fatalf("agent dock missing: %v", tt.Texts())
	}
	settingsAfter, ok := tt.Find("Settings")
	if !ok || settingsAfter.X != settings.X {
		t.Fatalf("right rail moved when agent dock opened: before=%+v after=%+v", settings, settingsAfter)
	}
	changesAfter, ok := tt.Find("Changes")
	if !ok || changesAfter.X >= settingsAfter.X {
		t.Fatalf("Git dock overlaps right rail with agent dock open: dock=%+v settings=%+v", changesAfter, settingsAfter)
	}
}

func TestGitDiffStateClearsOnWorkspaceAndTabTransitions(t *testing.T) {
	dir := t.TempDir()
	app := newGitDockRenderApp(t, dir, newFakeGitRunner())
	tt := ui.NewTester(app.View, 1200, 800)
	defer tt.Close()
	tt.Frame()

	app.gitDiffPath.Set("work.go")
	app.gitDiffStaged.Set(true)
	app.gitDiff.Set("old diff")
	app.gitSelectedCommit.Set("abc123")
	tt.Frame()

	snap := *app.Snapshot.Peek()
	snap.TabID = "tab-2"
	app.Snapshot.Set(&snap)
	tt.Frame()
	if app.gitDiffPath.Peek() != "" || app.gitDiffStaged.Peek() || app.gitDiff.Peek() != "" {
		t.Fatalf("tab transition kept stale diff state: path=%q staged=%v diff=%q",
			app.gitDiffPath.Peek(), app.gitDiffStaged.Peek(), app.gitDiff.Peek())
	}
	if app.gitSelectedCommit.Peek() != "" {
		t.Fatalf("tab transition kept stale selected commit %q", app.gitSelectedCommit.Peek())
	}
}

func TestGitHistoryInnerSplitAndDiffViewScrolling(t *testing.T) {
	dir := t.TempDir()
	app := newGitDockRenderApp(t, dir, newFakeGitRunner())
	var diff strings.Builder
	diff.WriteString("diff --git a/long.go b/long.go\n--- a/long.go\n+++ b/long.go\n@@ -1,60 +1,60 @@\n")
	for i := range 60 {
		fmt.Fprintf(&diff, "+line %02d\n", i)
	}
	app.gitDiff.Set(diff.String())
	app.gitDiffPath.Set("long.go")
	app.gitPaneTab.Set("history")
	tt := ui.NewTester(app.View, 1400, 860)
	defer tt.Close()
	tt.Frame()
	tt.Frame()

	historySplit := app.t(i18n.GitHistoryResizeLabel)
	splitInfo, ok := tt.AccessByRole(ui.RoleSplitter, historySplit)
	if !ok {
		t.Fatalf("history inner splitter missing; access=%+v", tt.AccessAll())
	}
	commitRect, ok := tt.Find("Initial commit")
	if !ok {
		t.Fatalf("commit row missing: %v", tt.Texts())
	}
	lineRect, ok := tt.Find("+line 00")
	if !ok {
		t.Fatalf("diff line missing: %v", tt.Texts())
	}
	if commitRect.X >= lineRect.X {
		t.Fatalf("history list and detail are not side by side: commit=%+v diff=%+v", commitRect, lineRect)
	}
	if splitInfo.Bounds.W < 10 || splitInfo.Bounds.W > 12 {
		t.Fatalf("history splitter handle width = %v, want 10–12 DIP", splitInfo.Bounds.W)
	}

	// The embedded DiffView owns scrolling and fills the remaining height;
	// there is no outer ScrollView around it.
	point := ui.Point{X: lineRect.X + lineRect.W/2, Y: lineRect.Y + lineRect.H/2}
	if !tt.SurfaceScrollsAt(point, -100) {
		t.Fatal("diff view does not accept scroll input")
	}
	before := lineRect
	tt.Scroll(point, 0, 2000)
	tt.Frame()
	afterFirst, okFirst := tt.Find("+line 00")
	if okFirst && afterFirst.Y >= before.Y {
		t.Fatalf("diff did not scroll: before=%+v after=%+v", before, afterFirst)
	}
	lastRect, okLast := tt.Find("+line 59")
	if !okLast || lastRect.H <= 0 {
		t.Fatalf("last diff line not reachable after scroll: %+v", lastRect)
	}
	rightEdge := float32(1400 - theme.RightRailWidth)
	if lastRect.X < splitInfo.Bounds.X || lastRect.X+lastRect.W > rightEdge+1 || lastRect.Y+lastRect.H > 861 {
		t.Fatalf("last diff line outside dock: %+v splitter=%+v rightEdge=%v", lastRect, splitInfo.Bounds, rightEdge)
	}

	// Below the usable width threshold the list stacks above the detail.
	tt.Resize(760, 860)
	tt.Frame()
	stackedCommit, ok := tt.Find("Initial commit")
	if !ok {
		t.Fatalf("stacked commit row missing: %v", tt.Texts())
	}
	stackedLine, ok := tt.Find("+line 59")
	if !ok {
		t.Fatalf("stacked diff line missing: %v", tt.Texts())
	}
	if stackedCommit.Y >= stackedLine.Y {
		t.Fatalf("history list did not stack above detail: commit=%+v diff=%+v", stackedCommit, stackedLine)
	}
}
