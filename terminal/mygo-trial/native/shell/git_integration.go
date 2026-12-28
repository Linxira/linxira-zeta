// SPDX-License-Identifier: Apache-2.0

package shell

import (
	"context"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"time"

	s "github.com/egoist/mygo/style"
	"github.com/egoist/mygo/ui"

	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/gitops"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/i18n"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/panels"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/theme"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/wavesrv"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/widgets"
)

func equalGitStatus(a, b gitops.Status) bool {
	if a.IsRepo != b.IsRepo || a.Root != b.Root || a.Branch != b.Branch || a.Upstream != b.Upstream ||
		a.Ahead != b.Ahead || a.Behind != b.Behind || a.Staged != b.Staged || a.Unstaged != b.Unstaged ||
		a.Untracked != b.Untracked || a.LastCommit != b.LastCommit || len(a.Changes) != len(b.Changes) {
		return false
	}
	for i := range a.Changes {
		if a.Changes[i] != b.Changes[i] {
			return false
		}
	}
	return true
}

func equalBranches(a, b []gitops.Branch) bool {
	if len(a) != len(b) {
		return false
	}
	for i := range a {
		if a[i] != b[i] {
			return false
		}
	}
	return true
}

func equalCommits(a, b []gitops.Commit) bool {
	if len(a) != len(b) {
		return false
	}
	for i := range a {
		if a[i].OID != b[i].OID || a[i].Subject != b[i].Subject || len(a[i].Refs) != len(b[i].Refs) {
			return false
		}
		for j := range a[i].Refs {
			if a[i].Refs[j] != b[i].Refs[j] {
				return false
			}
		}
	}
	return true
}

const (
	gitDockDefaultWidth     float32 = 560
	gitDockMinWidth         float32 = 340
	gitDockMaxWidth         float32 = 720
	gitDockMaxFraction      float32 = 0.46
	gitDockHandleWidth      float32 = 12
	gitMainMinWidth         float32 = 320
	gitHistoryDefaultShare  float32 = 40
	gitHistoryListMinWidth  float32 = 160
	gitHistoryDetailMinSize float32 = 200
	gitHistorySplitHandle   float32 = 10
	gitHistoryStackBelow    float32 = 380
)

func clampGitDockWidth(width float32) float32 {
	if !(width > 0) {
		return gitDockDefaultWidth
	}
	if width < gitDockMinWidth {
		return gitDockMinWidth
	}
	if width > gitDockMaxWidth {
		return gitDockMaxWidth
	}
	return width
}

// gitDockSplitLimits keeps the main workspace usable and bounds the Git dock
// to a comfortable share of the room left between the rails and other docks.
func gitDockSplitLimits(room float32) ui.SplitLimits {
	maxWidth := gitDockMaxWidth
	if room > 0 {
		if share := room * gitDockMaxFraction; share > 0 && share < maxWidth {
			maxWidth = share
		}
	}
	return ui.SplitLimits{
		FirstMin:  gitMainMinWidth,
		SecondMin: gitDockMinWidth,
		SecondMax: maxWidth,
	}
}

func (a *App) nextGitRefreshSeq() uint64 {
	a.gitSeqMu.Lock()
	defer a.gitSeqMu.Unlock()
	a.gitRefreshSeq++
	return a.gitRefreshSeq
}

func (a *App) currentGitRefreshSeq() uint64 {
	a.gitSeqMu.Lock()
	defer a.gitSeqMu.Unlock()
	return a.gitRefreshSeq
}

func (a *App) nextGitDiffSeq() uint64 {
	a.gitSeqMu.Lock()
	defer a.gitSeqMu.Unlock()
	a.gitDiffSeq++
	return a.gitDiffSeq
}

func (a *App) currentGitDiffSeq() uint64 {
	a.gitSeqMu.Lock()
	defer a.gitSeqMu.Unlock()
	return a.gitDiffSeq
}

// clearGitDiffState drops the selected working-tree or commit diff whenever
// the repository context changes, and invalidates any in-flight diff load.
func (a *App) clearGitDiffState() {
	if a == nil {
		return
	}
	a.nextGitDiffSeq()
	if a.gitDiffPath != nil {
		a.gitDiffPath.Set("")
	}
	if a.gitDiffStaged != nil {
		a.gitDiffStaged.Set(false)
	}
	if a.gitDiff != nil {
		a.gitDiff.Set("")
	}
	if a.gitDiffError != nil {
		a.gitDiffError.Set("")
	}
	if a.gitSelectedCommit != nil {
		a.gitSelectedCommit.Set("")
	}
}

// workspaceDir resolves the directory the terminal's file tree and git views
// should inspect. It delegates to activeFilesRoot, which uses the first local
// terminal block in the tab's layout order (not the focused block).
func (a *App) workspaceDir() string {
	return a.activeFilesRoot()
}

func paneActiveBlock(block *wavesrv.Block) string {
	if block == nil {
		return ""
	}
	if active, ok := block.Meta["pane:active"].(string); ok && active != "" {
		return active
	}
	if len(block.SubBlockIDs) > 0 {
		return block.SubBlockIDs[0]
	}
	return ""
}

func blockMetaDir(meta map[string]any) string {
	if meta == nil {
		return ""
	}
	for _, key := range []string{"cmd:cwd", "cwd", "path"} {
		if value, ok := meta[key].(string); ok && strings.TrimSpace(value) != "" {
			return strings.TrimSpace(value)
		}
	}
	if value, ok := meta["file"].(string); ok && strings.TrimSpace(value) != "" {
		path := strings.TrimSpace(value)
		if info, err := os.Stat(path); err == nil && info.IsDir() {
			return path
		}
		return filepath.Dir(path)
	}
	return ""
}

func (a *App) setSidebarMode(mode string) {
	if a.sidebarMode == nil {
		return
	}
	a.sidebarMode.Set(mode)
	if a.sidebarCollapsed != nil && a.sidebarCollapsed.Peek() {
		a.sidebarCollapsed.Set(false)
	}
	switch mode {
	case "worktree":
		a.selectGitTab("changes")
	case "branches":
		a.selectGitTab("branches")
	}
	a.ensureSidebarTree()
	a.ensureGitForWorkspace()
}

func (a *App) toggleSidebarMode(mode string) {
	if a.sidebarMode != nil && a.sidebarMode.Peek() == mode && a.sidebarCollapsed != nil && !a.sidebarCollapsed.Peek() {
		a.toggleSidebar()
		return
	}
	a.setSidebarMode(mode)
}

func (a *App) ensureSidebarTree() {
	if a.sidebarMode == nil || a.sidebarMode.Peek() != "files" {
		return
	}
	root := a.workspaceDir()
	if root == "" || (a.sidebarTree != nil && a.sidebarTreeRoot == root) {
		return
	}
	a.sidebarTreeRoot = root
	a.sidebarTree = panels.NewFileTree(root, func(selected string, isDir bool) {
		if !isDir {
			a.openTreeFile(selected)
		}
	})
}

// openTreeFile chooses the native MyGo preview for rich formats and opens
// source/text files in zetaide when available, falling back to native preview.
func (a *App) openTreeFile(path string) {
	ext := strings.ToLower(filepath.Ext(path))
	switch ext {
	case ".md", ".markdown", ".mdown", ".diff", ".patch", ".csv", ".tsv", ".png", ".jpg", ".jpeg", ".gif", ".pdf", ".html", ".htm":
		a.openNativePreview(path)
		return
	}
	if a.openInZetaIDE(path) {
		return
	}
	a.openNativePreview(path)
}

func (a *App) openNativePreview(path string) {
	a.createBlockWithTarget("", "", map[string]any{"view": "preview", "file": path})
}

func (a *App) openInZetaIDE(path string) bool {
	exeDir := ""
	if exe, err := os.Executable(); err == nil {
		exeDir = filepath.Dir(exe)
	}
	bin := findZetaIDEBinary(exeDir, exec.LookPath)
	if bin == "" {
		return false
	}
	a.createBlockWithTarget("", "", map[string]any{
		"view":       "term",
		"controller": "cmd",
		"cmd":        bin,
		"cmd:shell":  false,
		"cmd:args":   []string{path},
		"cmd:cwd":    filepath.Dir(path),
	})
	return true
}

// findZetaIDEBinary returns the active managed zetaide first, then the bundled
// zetaide beside the current executable (packaging places zetaide.exe/zetaide
// there), falling back to PATH.
func findZetaIDEBinary(exeDir string, lookPath func(string) (string, error)) string {
	if managed := managedActiveToolPath("zetaide"); managed != "" {
		return managed
	}
	names := []string{"zetaide", "zetaide.exe"}
	if runtime.GOOS == "windows" {
		names = []string{"zetaide.exe", "zetaide"}
	}
	if strings.TrimSpace(exeDir) != "" {
		for _, name := range names {
			candidate := filepath.Join(exeDir, name)
			if info, err := os.Stat(candidate); err == nil && !info.IsDir() {
				return candidate
			}
		}
	}
	if lookPath != nil {
		if bin, err := lookPath("zetaide"); err == nil && strings.TrimSpace(bin) != "" {
			return strings.TrimSpace(bin)
		}
	}
	return ""
}

func (a *App) ensureGitForWorkspace() {
	dir := strings.TrimSpace(a.workspaceDir())
	key := a.gitWorkspaceContextKey(dir)
	if key != "" {
		if a.gitContextKey != "" && key != a.gitContextKey && dir == strings.TrimSpace(a.gitDir) {
			a.clearGitDiffState()
			if a.gitError != nil {
				a.gitError.Set("")
			}
		}
		a.gitContextKey = key
	}
	a.ensureGitDir(dir)
}

func (a *App) gitWorkspaceContextKey(dir string) string {
	snap := a.currentSnapshot()
	if snap == nil {
		return dir
	}
	return snap.WorkspaceID + "|" + snap.TabID + "|" + dir
}

// ensureGitDir points the one git status signal at dir, reading it once when
// the directory changed. The Git dock and the start banner share the signal,
// so neither starts a second git process for the same working tree.
func (a *App) ensureGitDir(dir string) {
	if a.gitStatus == nil {
		return
	}
	dir = strings.TrimSpace(dir)
	if dir == "" || dir == a.gitDir {
		return
	}
	prev := a.gitDir
	a.gitDir = dir
	if prev != "" {
		a.clearGitDiffState()
		if a.gitError != nil {
			a.gitError.Set("")
		}
	}
	a.refreshGit()
}

func (a *App) gitAsync(fn func(ctx context.Context)) {
	go func() {
		ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
		defer cancel()
		fn(ctx)
	}()
}

func (a *App) refreshGit() {
	dir := strings.TrimSpace(a.gitDir)
	if dir == "" {
		return
	}
	seq := a.nextGitRefreshSeq()
	a.gitLoading.Set(true)
	a.gitError.Set("")
	a.gitAsync(func(ctx context.Context) {
		st, err := a.gitService.Status(ctx, dir)
		if err != nil {
			a.post(func() {
				if seq != a.currentGitRefreshSeq() {
					return
				}
				a.gitLoading.Set(false)
				a.gitError.Set(err.Error())
			})
			return
		}
		var branches []gitops.Branch
		var commits []gitops.Commit
		if st.IsRepo {
			branches, _ = a.gitService.Branches(ctx, st.Root)
			commits, _ = a.gitService.Log(ctx, st.Root, 80)
		}
		a.post(func() {
			if seq != a.currentGitRefreshSeq() {
				return
			}
			a.gitLoading.Set(false)
			a.gitError.Set("")
			a.gitStatus.Set(st)
			a.gitBranches.Set(branches)
			a.gitLog.Set(commits)
			if len(commits) > 0 && a.gitSelectedCommit.Peek() == "" {
				a.gitSelectedCommit.Set(commits[0].OID)
			}
		})
	})
}

func (a *App) loadWorkingDiff(path string, staged bool) {
	dir := strings.TrimSpace(a.gitDir)
	if dir == "" {
		return
	}
	seq := a.nextGitDiffSeq()
	selectionChanged := a.gitDiffPath.Peek() != path || a.gitDiffStaged.Peek() != staged || a.gitDiffPath.Peek() == ""
	a.gitDiffPath.Set(path)
	a.gitDiffStaged.Set(staged)
	if selectionChanged {
		a.gitDiff.Set("")
	}
	a.gitDiffError.Set("")
	a.gitPaneTab.Set("diff")
	a.gitPaneOpen.Set(true)
	a.gitAsync(func(ctx context.Context) {
		diff, err := a.gitService.Diff(ctx, dir, path, staged, "")
		a.post(func() {
			if seq != a.currentGitDiffSeq() {
				return
			}
			if err != nil {
				a.gitDiffError.Set(err.Error())
				return
			}
			a.gitDiffError.Set("")
			a.gitDiff.Set(diff)
		})
	})
}

func (a *App) loadCommitDiff(oid string) {
	dir := strings.TrimSpace(a.gitDir)
	oid = strings.TrimSpace(oid)
	if dir == "" || oid == "" {
		return
	}
	seq := a.nextGitDiffSeq()
	a.gitSelectedCommit.Set(oid)
	a.gitDiffPath.Set("")
	a.gitDiffStaged.Set(false)
	a.gitDiff.Set("")
	a.gitDiffError.Set("")
	a.gitPaneTab.Set("history")
	a.gitPaneOpen.Set(true)
	a.gitAsync(func(ctx context.Context) {
		diff, err := a.gitService.Diff(ctx, dir, "", false, oid)
		a.post(func() {
			if seq != a.currentGitDiffSeq() {
				return
			}
			if err != nil {
				a.gitDiffError.Set(err.Error())
				return
			}
			a.gitDiffError.Set("")
			a.gitDiff.Set(diff)
		})
	})
}

func (a *App) stagePath(path string) {
	dir := strings.TrimSpace(a.gitDir)
	if dir == "" {
		return
	}
	a.gitAsync(func(ctx context.Context) {
		if err := a.gitService.Stage(ctx, dir, path); err != nil {
			a.post(func() { a.gitError.Set(err.Error()) })
			return
		}
		a.post(func() {
			a.gitError.Set("")
			a.refreshGit()
		})
	})
}

func (a *App) unstagePath(path string) {
	dir := strings.TrimSpace(a.gitDir)
	if dir == "" {
		return
	}
	a.gitAsync(func(ctx context.Context) {
		if err := a.gitService.Unstage(ctx, dir, path); err != nil {
			a.post(func() { a.gitError.Set(err.Error()) })
			return
		}
		a.post(func() {
			a.gitError.Set("")
			a.refreshGit()
		})
	})
}

func (a *App) stageAll() {
	dir := strings.TrimSpace(a.gitDir)
	if dir == "" {
		return
	}
	a.gitAsync(func(ctx context.Context) {
		if err := a.gitService.Stage(ctx, dir); err != nil {
			a.post(func() { a.gitError.Set(err.Error()) })
			return
		}
		a.post(func() {
			a.gitError.Set("")
			a.refreshGit()
		})
	})
}

func (a *App) unstageAll() {
	dir := strings.TrimSpace(a.gitDir)
	if dir == "" {
		return
	}
	a.gitAsync(func(ctx context.Context) {
		if err := a.gitService.Unstage(ctx, dir); err != nil {
			a.post(func() { a.gitError.Set(err.Error()) })
			return
		}
		a.post(func() {
			a.gitError.Set("")
			a.refreshGit()
		})
	})
}

func (a *App) commitChanges() {
	dir := strings.TrimSpace(a.gitDir)
	message := strings.TrimSpace(a.gitCommitMessage.Peek())
	if dir == "" || message == "" {
		a.gitError.Set(a.t(i18n.GitCommitMessageRequired))
		return
	}
	a.gitAsync(func(ctx context.Context) {
		if _, err := a.gitService.Commit(ctx, dir, message); err != nil {
			a.post(func() { a.gitError.Set(err.Error()) })
			return
		}
		a.post(func() {
			a.gitCommitMessage.Set("")
			a.gitError.Set("")
			a.refreshGit()
		})
	})
}

func (a *App) checkoutBranch(name string) {
	dir := strings.TrimSpace(a.gitDir)
	if dir == "" || strings.TrimSpace(name) == "" {
		return
	}
	a.gitAsync(func(ctx context.Context) {
		if err := a.gitService.Checkout(ctx, dir, name); err != nil {
			a.post(func() { a.gitError.Set(err.Error()) })
			return
		}
		a.post(func() {
			a.gitError.Set("")
			a.clearGitDiffState()
			a.gitPaneTab.Set("history")
			a.gitPaneOpen.Set(true)
			a.refreshGit()
		})
	})
}

// selectGitTab opens the Git dock on tab without toggling it, and refreshes
// the workspace directory the dock reads.
func (a *App) selectGitTab(tab string) {
	if tab == "" {
		return
	}
	if a.gitPaneTab != nil {
		if a.gitPaneTab.Peek() != tab && a.gitDiffError != nil {
			a.gitDiffError.Set("")
		}
		a.gitPaneTab.Set(tab)
	}
	if a.gitPaneOpen != nil {
		a.gitPaneOpen.Set(true)
	}
	a.ensureGitForWorkspace()
}

func (a *App) toggleGitPane(tab string) {
	if a.gitPaneOpen.Peek() && a.gitPaneTab.Peek() == tab {
		a.gitPaneOpen.Set(false)
		return
	}
	a.selectGitTab(tab)
}

func (a *App) renderSidebarModes() {
	modes := []struct {
		id   string
		icon *ui.SVG
		key  i18n.Key
	}{
		{"worktree", widgets.Icons.Commit, i18n.ChromeSidebarWorktree},
		{"files", widgets.Icons.File, i18n.ChromeSidebarFiles},
		{"branches", widgets.Icons.Workspace, i18n.ChromeSidebarBranches},
		{"workspaces", widgets.Icons.Folder, i18n.ChromeSidebarWorkspaces},
	}
	ui.Row().Style(
		s.Width(s.Fill), s.Padding(theme.SpaceXS, theme.SpaceSM),
		s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(theme.SpaceXS),
	).Children(func() {
		for _, mode := range modes {
			mode := mode
			ui.Dynamic(func() {
				active := a.sidebarMode.Get() == mode.id
				style := s.Of(
					s.Grow(1), s.Height(theme.ControlMD), s.Radius(theme.RadiusSM),
					s.Direction(s.Horizontal), s.Align(s.Center), s.Justify(s.Center),
					s.Cursor(s.CursorPointer), s.TextColor(s.Palette.TextMuted),
					s.Hover(s.Background(s.Palette.SurfaceHover), s.TextColor(s.Palette.Text)),
				)
				if active {
					style = s.Of(style, s.Background(theme.SmallTabActiveBg), s.TextColor(theme.SmallTabActiveText))
				}
				ui.Row().Style(style).Label(a.t(mode.key)).Tooltip(a.t(mode.key)).OnClick(func() {
					a.setSidebarMode(mode.id)
				}).Children(func() {
					ui.Icon(mode.icon).Style(s.Width(theme.IconSM), s.Height(theme.IconSM))
				})
			})
		}
	})
}

func (a *App) renderFilesSidebar() {
	ui.Dynamic(func() {
		_ = a.Snapshot.Get()
		_ = a.focusedNode.Get()
		a.ensureSidebarTree()
		root := a.workspaceDir()
		if root == "" {
			widgets.EmptyState(a.t(i18n.ChromeFileTree), a.t(i18n.GitNotRepo))
			return
		}
		ui.Column().Style(s.Width(s.Fill), s.Height(s.Fill), s.Grow(1), s.MinHeight(s.Px(0))).Children(func() {
			ui.Text(root).Style(
				s.FontSize(theme.FontXS), muted, s.Padding(theme.SpaceXS, theme.SpaceSM),
				s.SingleLine(true),
			)
			if a.sidebarTree != nil {
				a.sidebarTree.View().Style(s.Grow(1), s.MinWidth(s.Px(0)), s.MinHeight(s.Px(0)))
			}
		})
	})
}

var (
	gitDockHeaderStyle = s.Of(
		s.Width(s.Fill), s.NoShrink(true), s.Background(theme.ToolbarBg),
		s.BorderWidth(0, 0, theme.Hairline, 0), s.BorderColor(theme.BorderSubtle),
	)
	gitDockTitleRowStyle = s.Of(
		s.Width(s.Fill), s.Height(theme.ToolbarHeight), s.Padding(0, theme.SpaceSM),
		s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(theme.SpaceSM),
	)
	gitDockTabRowStyle = s.Of(
		s.Width(s.Fill), s.Padding(0, theme.SpaceXS, theme.SpaceXS, theme.SpaceXS),
		s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(theme.SpaceTiny),
	)
	gitDockTabBaseStyle = s.Of(
		s.Grow(1), s.MinWidth(s.Px(0)), s.Height(theme.ControlMD), s.MinHeight(theme.ControlSM),
		s.Padding(0, theme.SpaceXS), s.Radius(theme.RadiusSM),
		s.Direction(s.Horizontal), s.Align(s.Center), s.Justify(s.Center),
		s.Cursor(s.CursorPointer), s.FontSize(theme.FontSM),
		s.TextColor(s.Palette.TextMuted),
		s.BorderWidth(0, 0, theme.ActiveLine, 0), s.BorderColor(s.Transparent),
		s.Hover(s.Background(s.Palette.SurfaceHover), s.TextColor(s.Palette.Text)),
		s.Pressed(s.Background(s.Palette.SurfacePressed), s.TextColor(s.Palette.Text)),
	)
	gitDockTabActiveStyle = s.Of(
		gitDockTabBaseStyle,
		s.Background(theme.RowActiveBg), s.TextColor(theme.AccentInk), s.FontWeight(s.Semibold),
		s.BorderWidth(0, 0, theme.ActiveLine, 0), s.BorderColor(theme.AccentMark),
	)
	gitDockErrorRowStyle = s.Of(
		s.Width(s.Fill), s.NoShrink(true), s.Padding(theme.SpaceXS, theme.SpaceSM),
		s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(theme.SpaceXS),
		s.Background(theme.BgError),
		s.BorderWidth(0, 0, theme.Hairline, 0), s.BorderColor(theme.ToneBorder(theme.ToneError)),
	)
	gitIconButtonStyle = s.Of(
		s.Width(theme.ControlSM), s.Height(theme.ControlSM),
		s.MinWidth(theme.ControlSM), s.MinHeight(theme.ControlSM),
		s.Radius(theme.RadiusSM), s.NoShrink(true),
		s.Direction(s.Horizontal), s.Align(s.Center), s.Justify(s.Center),
		s.Cursor(s.CursorPointer), s.TextColor(s.Palette.TextMuted),
		s.Hover(s.Background(s.Palette.SurfaceHover), s.TextColor(theme.AccentInk)),
		s.Pressed(s.Background(s.Palette.SurfacePressed), s.TextColor(theme.AccentInk)),
	)
	gitSummaryCardStyle = s.Of(
		s.Width(s.Fill), s.NoShrink(true), s.Padding(theme.SpaceSM), s.Gap(theme.SpaceXS),
		s.Background(theme.CardBg), s.Align(s.Stretch),
		s.BorderWidth(0, 0, theme.Hairline, 0), s.BorderColor(theme.BorderSubtle),
	)
	gitSummaryRowStyle = s.Of(
		s.Width(s.Fill), s.MinHeight(theme.ControlSM), s.MinWidth(s.Px(0)),
		s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(theme.SpaceXS),
	)
	gitSummaryCommitRowStyle = s.Of(
		s.Width(s.Fill), s.MinHeight(theme.ControlSM), s.MinWidth(s.Px(0)),
		s.Padding(theme.SpaceXS, 0), s.Radius(theme.RadiusSM),
		s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(theme.SpaceXS),
		s.Cursor(s.CursorPointer),
		s.Hover(s.Background(s.Palette.SurfaceHover)),
		s.Pressed(s.Background(s.Palette.SurfacePressed)),
	)
	gitChangesCardStyle = s.Of(
		s.Grow(1), s.Width(s.Fill), s.MinWidth(s.Px(0)), s.MinHeight(s.Px(0)),
		s.Background(theme.CardBg), s.Align(s.Stretch), s.Overflow(s.Clip),
		s.BorderWidth(0, 0, theme.Hairline, 0), s.BorderColor(theme.BorderSubtle),
	)
	gitListCardStyle = s.Of(
		s.Grow(1), s.Width(s.Fill), s.MinWidth(s.Px(0)), s.MinHeight(s.Px(0)),
		s.Background(theme.CardBg), s.Align(s.Stretch), s.Overflow(s.Clip),
	)
	gitChangeRowStyle = s.Of(
		s.Width(s.Fill), s.MinHeight(theme.ControlMD), s.MinWidth(s.Px(0)),
		s.Padding(0, theme.SpaceSM, 0, theme.SpaceXS),
		s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(theme.SpaceXS),
		s.Hover(s.Background(s.Palette.SurfaceHover)),
	)
	gitChangeContentStyle = s.Of(
		s.Grow(1), s.MinWidth(s.Px(0)), s.AlignSelf(s.Stretch),
		s.Padding(theme.SpaceXS, 0),
		s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(theme.SpaceXS),
		s.Cursor(s.CursorPointer),
		s.Pressed(s.Background(s.Palette.SurfacePressed)),
	)
	gitCommitFooterStyle = s.Of(
		s.Width(s.Fill), s.NoShrink(true), s.Padding(theme.SpaceSM), s.Gap(theme.SpaceXS),
		s.Background(theme.CardBg), s.Align(s.Stretch),
		s.BorderWidth(theme.Hairline, 0, 0, 0), s.BorderColor(theme.BorderSubtle),
	)
	gitFilterRowStyle = s.Of(
		s.Width(s.Fill), s.NoShrink(true), s.Padding(theme.SpaceSM),
		s.Background(theme.PanelBg),
		s.BorderWidth(0, 0, theme.Hairline, 0), s.BorderColor(theme.BorderSubtle),
	)
	gitBranchRowStyle = s.Of(
		s.Width(s.Fill), s.MinHeight(theme.ControlLG+theme.SpaceMD), s.MinWidth(s.Px(0)),
		s.Padding(theme.SpaceXS, theme.SpaceSM),
		s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(theme.SpaceXS),
		s.Cursor(s.CursorPointer),
		s.BorderWidth(0, 0, 0, theme.ActiveLine), s.BorderColor(s.Transparent),
		s.Hover(s.Background(s.Palette.SurfaceHover)),
		s.Pressed(s.Background(s.Palette.SurfacePressed)),
	)
	gitBranchRowActiveStyle = s.Of(
		gitBranchRowStyle,
		s.Background(theme.RowActiveBg), s.BorderColor(theme.AccentMark),
	)
	gitHistoryListStyle = s.Of(
		s.Width(s.Fill), s.Height(s.Fill), s.MinWidth(s.Px(0)), s.MinHeight(s.Px(0)),
		s.Background(theme.CardBg), s.Align(s.Stretch), s.Overflow(s.Clip),
	)
	gitHistoryDetailStyle = s.Of(
		s.Grow(1), s.Width(s.Fill), s.Height(s.Fill), s.MinWidth(s.Px(0)), s.MinHeight(s.Px(0)),
		s.Background(theme.PanelBg), s.Align(s.Stretch), s.Overflow(s.Clip),
	)
	gitCommitRowStyle = s.Of(
		s.Width(s.Fill), s.MinHeight(theme.ControlMD), s.MinWidth(s.Px(0)),
		s.Padding(theme.SpaceXS, theme.SpaceSM),
		s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(theme.SpaceXS),
		s.Cursor(s.CursorPointer),
		s.BorderWidth(0, 0, 0, theme.ActiveLine), s.BorderColor(s.Transparent),
		s.Hover(s.Background(s.Palette.SurfaceHover)),
		s.Pressed(s.Background(s.Palette.SurfacePressed)),
	)
	gitCommitRowActiveStyle = s.Of(
		gitCommitRowStyle,
		s.Background(theme.RowActiveBg), s.BorderColor(theme.AccentMark),
	)
	gitCommitDetailHeaderStyle = s.Of(
		s.Width(s.Fill), s.NoShrink(true), s.Padding(theme.SpaceSM), s.Gap(theme.SpaceXS),
		s.Background(theme.CardBg), s.Align(s.Stretch), s.Overflow(s.Clip),
		s.BorderWidth(0, 0, theme.Hairline, 0), s.BorderColor(theme.BorderSubtle),
	)
	gitDiffHeaderStyle = s.Of(
		s.Width(s.Fill), s.NoShrink(true), s.Padding(theme.SpaceXS, theme.SpaceSM),
		s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(theme.SpaceSM),
		s.Background(theme.CardBg),
		s.BorderWidth(0, 0, theme.Hairline, 0), s.BorderColor(theme.BorderSubtle),
	)
	gitDiffWellStyle = s.Of(
		s.Grow(1), s.Width(s.Fill), s.MinWidth(s.Px(0)), s.MinHeight(s.Px(0)),
		s.Background(theme.InsetBg),
		s.BorderWidth(theme.Hairline), s.BorderColor(theme.BorderSubtle),
		s.Radius(theme.RadiusMD), s.Overflow(s.Clip), s.Align(s.Stretch),
	)
	gitDiffErrorBodyStyle = s.Of(
		s.Width(s.Fill), s.Padding(theme.SpaceSM), s.MinWidth(s.Px(0)),
		s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(theme.SpaceXS),
		s.Background(theme.BgError),
		s.BorderWidth(0, 0, theme.Hairline, 0), s.BorderColor(theme.ToneBorder(theme.ToneError)),
	)
)

func gitIconButton(icon *ui.SVG, label string, onClick func()) ui.Element {
	el := ui.ButtonBase().Role(ui.RoleButton).Label(label).Tooltip(label).OnClick(onClick).Style(gitIconButtonStyle)
	return el.Children(func() {
		ui.Icon(icon).Style(s.Width(theme.IconSM), s.Height(theme.IconSM), s.NoShrink(true))
	})
}

func (a *App) renderGitDockHeader(tab string) {
	ui.Column().Style(gitDockHeaderStyle).Role(ui.RoleToolbar).Label(a.t(i18n.GitDockTitle)).Children(func() {
		ui.Row().Style(gitDockTitleRowStyle).Children(func() {
			ui.Icon(widgets.Icons.Commit).Style(
				s.Width(theme.IconSM), s.Height(theme.IconSM),
				s.TextColor(theme.AccentInk), s.NoShrink(true),
			)
			ui.Text(a.t(i18n.GitDockTitle)).Style(
				s.Grow(1), s.FontSize(theme.FontSM), s.FontWeight(s.Semibold),
				s.SingleLine(true), s.Ellipsis("…"), s.MinWidth(s.Px(0)),
			)
			gitIconButton(widgets.Icons.Reload, a.t(i18n.GitRefresh), a.refreshGit)
			gitIconButton(widgets.Icons.Close, a.t(i18n.CommonClose), func() { a.gitPaneOpen.Set(false) })
		})
		ui.Row().Style(gitDockTabRowStyle).Role(ui.RoleTabList).Label(a.t(i18n.GitDockTitle)).Children(func() {
			tabs := []struct {
				id  string
				key i18n.Key
			}{
				{"changes", i18n.GitChangesTab},
				{"branches", i18n.GitBranchesTab},
				{"history", i18n.GitHistoryTab},
				{"diff", i18n.GitDiffTab},
			}
			for _, entry := range tabs {
				entry := entry
				label := a.t(entry.key)
				active := tab == entry.id
				style := gitDockTabBaseStyle
				if active {
					style = gitDockTabActiveStyle
				}
				ui.ButtonBase().Role(ui.RoleTab).Label(label).Tooltip(label).Selected(active).
					OnClick(func() { a.selectGitTab(entry.id) }).
					Style(style).Children(func() {
					ui.Text(label).Style(
						s.SingleLine(true), s.Ellipsis("…"), s.MinWidth(s.Px(0)), s.TextAlign(s.Center),
					)
				})
			}
		})
	})
}

func (a *App) renderGitDockErrorRow() {
	ui.Show(func() bool { return a.gitError != nil && a.gitError.Get() != "" }, func() {
		ui.Row().Style(gitDockErrorRowStyle).Children(func() {
			ui.Icon(widgets.Icons.Warning).Style(
				s.Width(theme.IconSM), s.Height(theme.IconSM),
				s.TextColor(s.Palette.Danger), s.NoShrink(true),
			)
			ui.Text(func() string { return a.gitError.Get() }).Style(
				s.Grow(1), s.FontSize(theme.FontXS), s.TextColor(s.Palette.Danger),
				s.SingleLine(true), s.Ellipsis("…"), s.MinWidth(s.Px(0)),
			).Tooltip(func() string { return a.gitError.Get() })
		})
	})
}

func (a *App) renderWorktreeSidebar() {
	ui.Dynamic(func() {
		a.ensureGitForWorkspace()
		st := a.gitStatus.Get()
		ui.Column().Style(
			s.Width(s.Fill), s.Grow(1), s.MinWidth(s.Px(0)), s.MinHeight(s.Px(0)), s.Align(s.Stretch),
		).Children(func() {
			if !st.IsRepo {
				ui.Column().Style(
					s.Grow(1), s.Width(s.Fill), s.MinWidth(s.Px(0)), s.MinHeight(s.Px(0)),
					s.Align(s.Center), s.Justify(s.Center), s.Padding(theme.SpaceSM), s.Gap(theme.SpaceSM),
				).Children(func() {
					widgets.EmptyState(a.t(i18n.GitWorktreeTitle), a.t(i18n.GitNotRepo))
					widgets.PrimaryButton(a.t(i18n.GitRefresh), a.refreshGit)
				})
				return
			}
			branch := st.Branch
			if branch == "" {
				branch = a.t(i18n.GitDetachedHead)
			}
			ui.Column().Style(gitSummaryCardStyle).Children(func() {
				ui.Row().Style(gitSummaryRowStyle).Children(func() {
					ui.Icon(widgets.Icons.Commit).Style(
						s.Width(theme.IconSM), s.Height(theme.IconSM),
						s.TextColor(theme.AccentInk), s.NoShrink(true),
					)
					ui.Text(branch).Style(
						s.Grow(1), s.FontSize(theme.FontSM), s.FontWeight(s.Semibold),
						s.SingleLine(true), s.Ellipsis("…"), s.MinWidth(s.Px(0)),
					).Tooltip(branch)
					gitIconButton(widgets.Icons.Workspace, a.t(i18n.GitBranchSwitch), func() {
						a.selectGitTab("branches")
					})
					gitIconButton(widgets.Icons.Reload, a.t(i18n.GitRefresh), a.refreshGit)
				})
				if st.LastCommit != "" {
					ui.Row().Style(gitSummaryCommitRowStyle).OnClick(func() {
						commits := a.gitLog.Peek()
						if len(commits) > 0 {
							a.loadCommitDiff(commits[0].OID)
						} else {
							a.toggleGitPane("history")
						}
					}).Children(func() {
						ui.Text(st.LastCommit).Style(
							s.Grow(1), s.FontSize(theme.FontXS), muted,
							s.SingleLine(true), s.Ellipsis("…"), s.MinWidth(s.Px(0)),
						).Tooltip(st.LastCommit)
					})
				}
				ui.Row().Style(gitSummaryRowStyle).Children(func() {
					ui.Text(a.tf(i18n.GitCountsFmt, st.Staged, st.Unstaged, st.Untracked)).Style(
						s.Grow(1), s.FontSize(theme.FontXS), muted,
						s.SingleLine(true), s.Ellipsis("…"), s.MinWidth(s.Px(0)),
					)
					gitIconButton(widgets.Icons.Check, a.t(i18n.GitStageAll), a.stageAll)
					gitIconButton(widgets.Icons.Close, a.t(i18n.GitUnstageAll), a.unstageAll)
				})
			})
			ui.Column().Style(gitChangesCardStyle).Children(func() {
				if len(st.Changes) == 0 {
					ui.Text(a.t(i18n.GitNoChanges)).Style(
						s.Padding(theme.SpaceSM), s.FontSize(theme.FontXS), muted,
						s.SingleLine(true), s.Ellipsis("…"), s.MinWidth(s.Px(0)),
					)
					return
				}
				ui.ScrollView().Style(
					s.Grow(1), s.MinWidth(s.Px(0)), s.MinHeight(s.Px(0)), s.Width(s.Fill),
				).Children(func() {
					ui.Column().Style(s.Width(s.Fill), s.MinWidth(s.Px(0)), s.Align(s.Stretch)).Children(func() {
						for _, change := range st.Changes {
							change := change
							a.renderGitChangeRow(change)
						}
					})
				})
			})
			ui.Column().Style(gitCommitFooterStyle).Children(func() {
				area := ui.TextArea(a.gitCommitMessage).
					Placeholder(a.t(i18n.GitCommitPlaceholder)).
					Lines(2, 5)
				area.Label(a.t(i18n.GitCommitPlaceholder))
				area.OnChange(func() { a.gitError.Set("") })
				area.Style(
					s.Width(s.Fill), s.MinWidth(s.Px(0)), s.FontSize(theme.FontSM),
					s.Padding(theme.SpaceXS), s.Radius(theme.RadiusSM),
					s.Background(theme.InsetBg), s.BorderWidth(theme.Hairline), s.BorderColor(s.Palette.Border),
				)
				ui.Row().Style(
					s.Width(s.Fill), s.Direction(s.Horizontal), s.Align(s.Center),
					s.Justify(s.End), s.Gap(theme.SpaceSM),
				).Children(func() {
					widgets.PrimaryButton(a.t(i18n.GitCommit), a.commitChanges)
				})
			})
		})
	})
}

func (a *App) renderGitChangeRow(change gitops.Change) {
	stagedOnly := change.Staged && !change.Unstaged
	actionKey := i18n.GitStageAll
	if stagedOnly {
		actionKey = i18n.GitUnstageAll
	}
	actionLabel := a.t(actionKey) + " " + change.Path
	ui.Row().Style(gitChangeRowStyle).Children(func() {
		gitIconButton(widgets.Icons.Check, actionLabel, func() {
			if stagedOnly {
				a.unstagePath(change.Path)
			} else {
				a.stagePath(change.Path)
			}
		})
		ui.Row().Style(gitChangeContentStyle).OnClick(func() {
			a.loadWorkingDiff(change.Path, stagedOnly)
		}).Children(func() {
			ui.Text(change.Status).Style(
				s.Width(14), s.NoShrink(true), s.FontSize(theme.FontXS), s.FontWeight(s.Semibold),
				s.TextColor(func() s.Color {
					if change.Untracked {
						return s.Palette.Success
					}
					if change.Staged {
						return theme.AccentInk
					}
					return s.Palette.Warning
				}()),
			)
			ui.Text(change.Path).Style(
				s.Grow(1), s.FontSize(theme.FontSM), s.SingleLine(true),
				s.Ellipsis("…"), s.MinWidth(s.Px(0)),
			).Tooltip(change.Path)
		})
	})
}

func (a *App) renderBranchesSidebar() {
	ui.Dynamic(func() {
		a.ensureGitForWorkspace()
		branches := a.gitBranches.Get()
		filter := strings.ToLower(strings.TrimSpace(a.gitBranchFilter.Get()))
		shown := make([]gitops.Branch, 0, len(branches))
		for _, branch := range branches {
			if filter == "" || strings.Contains(strings.ToLower(branch.Name+" "+branch.Subject+" "+branch.Upstream), filter) {
				shown = append(shown, branch)
			}
		}
		ui.Column().Style(
			s.Width(s.Fill), s.Grow(1), s.MinWidth(s.Px(0)), s.MinHeight(s.Px(0)), s.Align(s.Stretch),
		).Children(func() {
			ui.Row().Style(gitFilterRowStyle).Children(func() {
				input := ui.TextInput(a.gitBranchFilter).
					Placeholder(a.t(i18n.GitBranchFilterPlaceholder))
				input.Label(a.t(i18n.GitBranchFilterPlaceholder))
				input.Style(
					s.Width(s.Fill), s.MinWidth(s.Px(0)), s.Height(theme.ControlMD), s.FontSize(theme.FontSM),
				)
			})
			ui.Column().Style(gitListCardStyle).Children(func() {
				ui.ScrollView().Style(
					s.Grow(1), s.MinWidth(s.Px(0)), s.MinHeight(s.Px(0)), s.Width(s.Fill),
				).Children(func() {
					ui.Column().Style(s.Width(s.Fill), s.MinWidth(s.Px(0)), s.Align(s.Stretch)).Children(func() {
						if len(shown) == 0 {
							ui.Text(a.t(i18n.GitNoBranches)).Style(
								s.Padding(theme.SpaceSM), s.FontSize(theme.FontXS), muted,
								s.SingleLine(true), s.Ellipsis("…"), s.MinWidth(s.Px(0)),
							)
							return
						}
						for _, branch := range shown {
							branch := branch
							a.renderGitBranchRow(branch)
						}
					})
				})
			})
		})
	})
}

func (a *App) renderGitBranchRow(branch gitops.Branch) {
	style := gitBranchRowStyle
	iconColor := s.Palette.TextMuted
	if branch.Current {
		style = gitBranchRowActiveStyle
		iconColor = theme.AccentInk
	}
	ui.Row().Style(style).OnClick(func() {
		if branch.Current {
			if commits := a.gitLog.Peek(); len(commits) > 0 {
				a.loadCommitDiff(commits[0].OID)
			} else {
				a.toggleGitPane("history")
			}
			return
		}
		a.checkoutBranch(branch.Name)
	}).Children(func() {
		ui.Icon(widgets.Icons.Commit).Style(
			s.Width(theme.IconSM), s.Height(theme.IconSM),
			s.TextColor(iconColor), s.NoShrink(true),
		)
		ui.Column().Style(s.Grow(1), s.MinWidth(s.Px(0)), s.Gap(1)).Children(func() {
			ui.Row().Style(
				s.Width(s.Fill), s.MinWidth(s.Px(0)), s.Direction(s.Horizontal),
				s.Align(s.Center), s.Gap(theme.SpaceXS),
			).Children(func() {
				ui.Text(branch.Name).Style(
					s.Grow(1), s.FontSize(theme.FontSM), s.FontWeight(s.Semibold),
					s.SingleLine(true), s.Ellipsis("…"), s.MinWidth(s.Px(0)),
				).Tooltip(branch.Name)
				if branch.Current {
					ui.Text(a.t(i18n.GitBranchCurrent)).Style(
						s.FontSize(theme.FontXS), s.TextColor(theme.AccentInk), s.NoShrink(true),
					)
				}
			})
			if branch.Subject != "" {
				ui.Text(branch.Subject).Style(
					s.FontSize(theme.FontXS), muted, s.SingleLine(true),
					s.Ellipsis("…"), s.MinWidth(s.Px(0)),
				).Tooltip(branch.Subject)
			}
		})
	})
}

// renderGitPane keeps the older dock entry point for callers that used it
// directly; the live shell renders renderGitDock inside the resizable split.
func (a *App) renderGitPane() {
	a.renderGitDock()
}

func (a *App) renderGitHistory(st gitops.Status) {
	commits := a.gitLog.Get()
	selected := a.gitSelectedCommit.Get()
	if len(commits) == 0 {
		widgets.EmptyState(a.t(i18n.GitHistoryTab), a.t(i18n.GitNoCommits))
		return
	}
	if selected == "" {
		selected = commits[0].OID
	}
	var host ui.Element
	ui.Column().Ref(&host).Style(
		s.Width(s.Fill), s.Grow(1), s.MinWidth(s.Px(0)), s.MinHeight(s.Px(0)), s.Align(s.Stretch),
	).Children(func() {
		size := host.Size()
		ui.Show(func() bool {
			width := size.Get().Width
			if width <= 0 {
				width = a.gitDockWidth.Peek()
			}
			if width <= 0 {
				width = gitDockDefaultWidth
			}
			return width >= gitHistoryStackBelow
		}, func() {
			split := ui.SplitPercent(a.gitHistorySplit,
				func() { a.renderGitCommitList(commits, selected) },
				func() { a.renderGitCommitDetail(commits, selected) },
			)
			split.Label(func() string { return a.t(i18n.GitHistoryResizeLabel) }).
				Handle(gitHistorySplitHandle).
				Reset(gitHistoryDefaultShare).
				Limits(ui.SplitLimits{FirstMin: gitHistoryListMinWidth, SecondMin: gitHistoryDetailMinSize}).
				Style(s.Width(s.Fill), s.Height(s.Fill), s.MinWidth(s.Px(0)), s.MinHeight(s.Px(0)))
		}, func() {
			split := ui.SplitVerticalPercent(a.gitHistorySplit,
				func() { a.renderGitCommitList(commits, selected) },
				func() { a.renderGitCommitDetail(commits, selected) },
			)
			split.Label(func() string { return a.t(i18n.GitHistoryResizeLabel) }).
				Handle(gitHistorySplitHandle).
				Reset(gitHistoryDefaultShare).
				Limits(ui.SplitLimits{FirstMin: gitHistoryListMinWidth, SecondMin: gitHistoryDetailMinSize}).
				Style(s.Width(s.Fill), s.Height(s.Fill), s.MinWidth(s.Px(0)), s.MinHeight(s.Px(0)))
		})
	})
}

func (a *App) renderGitCommitList(commits []gitops.Commit, selected string) {
	ui.Column().Style(gitHistoryListStyle).Children(func() {
		ui.ScrollView().Style(
			s.Grow(1), s.MinWidth(s.Px(0)), s.MinHeight(s.Px(0)), s.Width(s.Fill),
		).Children(func() {
			ui.Column().Style(s.Width(s.Fill), s.MinWidth(s.Px(0)), s.Align(s.Stretch)).Children(func() {
				for _, commit := range commits {
					commit := commit
					a.renderGitCommitRow(commit, commit.OID == selected)
				}
			})
		})
	})
}

func (a *App) renderGitCommitRow(commit gitops.Commit, selected bool) {
	style := gitCommitRowStyle
	iconColor := s.Palette.TextMuted
	if selected {
		style = gitCommitRowActiveStyle
		iconColor = theme.AccentInk
	}
	ui.Row().Style(style).OnClick(func() {
		a.loadCommitDiff(commit.OID)
	}).Children(func() {
		ui.Icon(widgets.Icons.Commit).Style(
			s.Width(theme.IconXS), s.Height(theme.IconXS),
			s.TextColor(iconColor), s.NoShrink(true),
		)
		ui.Column().Style(s.Grow(1), s.MinWidth(s.Px(0)), s.Gap(1)).Children(func() {
			ui.Text(commit.Subject).Style(
				s.FontSize(theme.FontSM), s.SingleLine(true),
				s.Ellipsis("…"), s.MinWidth(s.Px(0)),
			).Tooltip(commit.Subject)
			refs := ""
			if len(commit.Refs) > 0 {
				refs = strings.Join(commit.Refs, " · ") + " · "
			}
			meta := refs + commit.Short + " · " + commit.Author
			ui.Text(meta).Style(
				s.FontSize(theme.FontXS), muted, s.SingleLine(true),
				s.Ellipsis("…"), s.MinWidth(s.Px(0)),
			).Tooltip(meta)
		})
	})
}

func (a *App) renderGitCommitDetail(commits []gitops.Commit, selected string) {
	ui.Column().Style(gitHistoryDetailStyle).Children(func() {
		var current *gitops.Commit
		for i := range commits {
			if commits[i].OID == selected {
				current = &commits[i]
				break
			}
		}
		if current != nil {
			ui.Column().Style(gitCommitDetailHeaderStyle).Children(func() {
				ui.Text(current.Subject).Style(
					s.FontSize(theme.FontSM), s.FontWeight(s.Semibold),
					s.Wrap(true), s.MinWidth(s.Px(0)),
				).Tooltip(current.Subject)
				detail := current.Short + " · " + current.Author + " · " + current.Date
				if len(current.Refs) > 0 {
					detail += " · " + strings.Join(current.Refs, ", ")
				}
				ui.Text(detail).Style(
					s.FontSize(theme.FontXS), muted, s.SingleLine(true),
					s.Ellipsis("…"), s.MinWidth(s.Px(0)),
				).Tooltip(detail)
			})
		}
		a.renderGitDiffWell(i18n.GitSelectCommit)
	})
}

func (a *App) renderGitDiffWell(placeholder i18n.Key) {
	ui.Column().Style(gitDiffWellStyle).Children(func() {
		if a.gitDiffError != nil {
			if msg := a.gitDiffError.Get(); msg != "" {
				ui.Row().Style(gitDiffErrorBodyStyle).Children(func() {
					ui.Icon(widgets.Icons.Warning).Style(
						s.Width(theme.IconSM), s.Height(theme.IconSM),
						s.TextColor(s.Palette.Danger), s.NoShrink(true),
					)
					ui.Text(msg).Style(
						s.Grow(1), s.FontSize(theme.FontXS), s.TextColor(s.Palette.Danger),
						s.SingleLine(true), s.Ellipsis("…"), s.MinWidth(s.Px(0)),
					).Tooltip(msg)
				})
				return
			}
		}
		diff := a.gitDiff.Get()
		if strings.TrimSpace(diff) == "" {
			ui.Text(a.t(placeholder)).Style(
				s.Padding(theme.SpaceSM), s.FontSize(theme.FontXS), muted,
				s.SingleLine(true), s.Ellipsis("…"), s.MinWidth(s.Px(0)),
			)
			return
		}
		panels.NewDiffView(truncateDiff(diff)).View().Style(
			s.Width(s.Fill), s.Grow(1), s.MinWidth(s.Px(0)), s.MinHeight(s.Px(0)),
		)
	})
}

func (a *App) renderGitDiff(st gitops.Status) {
	ui.Column().Style(
		s.Width(s.Fill), s.Grow(1), s.MinWidth(s.Px(0)), s.MinHeight(s.Px(0)), s.Align(s.Stretch),
	).Children(func() {
		path := a.gitDiffPath.Get()
		if path == "" && len(st.Changes) > 0 {
			path = st.Changes[0].Path
		}
		if path != "" {
			staged := a.gitDiffStaged.Get()
			label := path
			if staged {
				label += " · " + a.t(i18n.GitStagedLabel)
			}
			ui.Row().Style(gitDiffHeaderStyle).Children(func() {
				ui.Text(label).Style(
					s.Grow(1), s.FontSize(theme.FontSM), s.FontWeight(s.Medium),
					s.SingleLine(true), s.Ellipsis("…"), s.MinWidth(s.Px(0)),
				).Tooltip(label)
			})
		}
		a.renderGitDiffWell(i18n.GitSelectFile)
	})
}

func truncateDiff(diff string) string {
	const maxLines = 4000
	if strings.Count(diff, "\n") <= maxLines {
		return diff
	}
	lines := strings.Split(diff, "\n")
	return strings.Join(lines[:maxLines], "\n") + "\n… diff truncated"
}
