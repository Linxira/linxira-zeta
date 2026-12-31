// SPDX-License-Identifier: Apache-2.0

package shell

import (
	"os"
	"os/exec"
	"path/filepath"
	"strings"

	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/i18n"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/wavesrv"
)

// Host-native split IDE handoff. The native shell advertises host-ide so a
// hosted TSP guest can ask the host to open or focus zetaide beside the agent
// instead of suspending the agent's terminal. The query is fire-and-forget
// like rail.toggle: the host never replies and never creates or switches an
// L1 tab. Opening the split hides the native sidebars so the agent (left) and
// zetaide (right) own the canvas; the guest can reopen them from their own
// controls.

const (
	ideOpenHostCommand = "ide.open"

	ideModeIDE      = "ide"
	ideModeMarkdown = "markdown"
	ideModeAnswer   = "answer"

	ideFormatHTML     = "html"
	ideFormatMarkdown = "markdown"
)

type zetaIDEHostRequest struct {
	mode   string
	format string
	arg    string
}

// parseZetaIDEHostRequest validates one ide.open host query. Unknown modes,
// missing required arguments, and malformed fields are rejected so older and
// newer guests stay compatible.
func parseZetaIDEHostRequest(fields map[string]any) (zetaIDEHostRequest, bool) {
	req := zetaIDEHostRequest{mode: ideModeIDE}
	if raw, ok := fields["mode"]; ok && raw != nil {
		mode, ok := raw.(string)
		if !ok {
			return req, false
		}
		req.mode = strings.ToLower(strings.TrimSpace(mode))
		if req.mode == "" {
			req.mode = ideModeIDE
		}
	}
	switch req.mode {
	case ideModeIDE, ideModeMarkdown, ideModeAnswer:
	default:
		return req, false
	}
	if raw, ok := fields["arg"]; ok && raw != nil {
		arg, ok := raw.(string)
		if !ok {
			return req, false
		}
		req.arg = strings.TrimSpace(arg)
	}
	if raw, ok := fields["format"]; ok && raw != nil {
		format, ok := raw.(string)
		if !ok {
			return req, false
		}
		req.format = strings.ToLower(strings.TrimSpace(format))
	}
	switch req.mode {
	case ideModeMarkdown:
		if req.arg == "" {
			return req, false
		}
	case ideModeAnswer:
		if req.arg == "" {
			return req, false
		}
		if req.format == "" {
			req.format = zetaIDEFormatForPath(req.arg)
		} else if req.format == "md" {
			req.format = ideFormatMarkdown
		}
		if req.format != ideFormatHTML && req.format != ideFormatMarkdown {
			return req, false
		}
	}
	return req, true
}

func zetaIDEFormatForPath(path string) string {
	switch strings.ToLower(filepath.Ext(strings.TrimSpace(path))) {
	case ".md", ".markdown", ".mdown":
		return ideFormatMarkdown
	default:
		return ideFormatHTML
	}
}

// zetaIDEArgs returns the zetaide argv for one host request, matching the
// guest's /ide, /markdown and answer-artifact argv contracts.
func zetaIDEArgs(req zetaIDEHostRequest) []string {
	switch req.mode {
	case ideModeMarkdown:
		return []string{"--view-markdown=" + req.arg}
	case ideModeAnswer:
		if req.format == ideFormatMarkdown {
			return []string{"--view-markdown=" + req.arg}
		}
		return []string{"--ide", "--no-restore", "--", req.arg}
	default:
		args := []string{"--ide", "--no-restore"}
		if req.arg != "" {
			args = append(args, "--", req.arg)
		}
		return args
	}
}

// isZetaIDEExecutable recognizes the zetaide binary and its packaged TermIDE
// executable names. Both path separators are accepted so persisted Windows
// paths still match when inspected on another platform.
func isZetaIDEExecutable(cmd string) bool {
	base := strings.TrimSpace(cmd)
	if i := strings.LastIndexAny(base, `/\`); i >= 0 {
		base = base[i+1:]
	}
	base = strings.ToLower(base)
	if base == "" {
		return false
	}
	for _, prefix := range []string{"zetaide", "termide"} {
		if base == prefix || strings.HasPrefix(base, prefix+".") || strings.HasPrefix(base, prefix+"-") {
			return true
		}
	}
	return false
}

// isZetaIDEBlock reports whether block is a terminal command block already
// running zetaide.
func isZetaIDEBlock(block *wavesrv.Block) bool {
	if block == nil || block.Meta == nil {
		return false
	}
	if view, _ := block.Meta["view"].(string); !strings.EqualFold(strings.TrimSpace(view), "term") {
		return false
	}
	cmd, _ := block.Meta["cmd"].(string)
	return isZetaIDEExecutable(cmd)
}

// zetaIDEBlockInTab returns the zetaide block already present in the current
// tab's layout, in layout order, including inactive pane children.
func zetaIDEBlockInTab(snap *wavesrv.Snapshot) string {
	if snap == nil || snap.Layout == nil || snap.Layout.RootNode == nil {
		return ""
	}
	for _, leaf := range leafNodes(snap.Layout.RootNode) {
		leafID := leafBlockID(leaf)
		block := snap.Blocks[leafID]
		if block == nil {
			continue
		}
		if view, _ := block.Meta["view"].(string); view == "pane" {
			for _, childID := range block.SubBlockIDs {
				if isZetaIDEBlock(snap.Blocks[childID]) {
					return childID
				}
			}
			continue
		}
		if isZetaIDEBlock(block) {
			return leafID
		}
	}
	return ""
}

// zetaIDEBinary resolves the zetaide executable using the same managed,
// bundled, then PATH precedence as file previews.
func (a *App) zetaIDEBinary() string {
	exeDir := ""
	if exe, err := os.Executable(); err == nil {
		exeDir = filepath.Dir(exe)
	}
	return findZetaIDEBinary(exeDir, exec.LookPath)
}

// zetaIDETermMeta builds the terminal command block metadata for a zetaide
// launch. cmd:shell stays false so the binary runs as an argv, not through a
// shell.
func zetaIDETermMeta(bin string, args []string, cwd string) map[string]any {
	meta := map[string]any{
		"view":       "term",
		"controller": "cmd",
		"cmd":        bin,
		"cmd:shell":  false,
		"cmd:args":   args,
	}
	if cwd = strings.TrimSpace(cwd); cwd != "" {
		meta["cmd:cwd"] = cwd
	}
	return meta
}

// hostIdeCommand applies an ide.open host query. It opens zetaide in a right
// split of the source terminal's tab, or focuses the zetaide block already in
// that tab. It never creates or switches terminal tabs; the native sidebars
// close so the left agent pane and the right IDE pane get the canvas.
func (a *App) hostIdeCommand(blockID string, fields map[string]any) bool {
	req, ok := parseZetaIDEHostRequest(fields)
	if !ok {
		return false
	}
	if req.mode == ideModeAnswer {
		// A guest may send the canonical answer:// URL; the host resolves it
		// against the workspace instead of trusting a path.
		if basename, isAnswer := parseAnswerURL(req.arg); isAnswer {
			path, resolved := a.resolveAnswerURL("answer://" + basename)
			if !resolved {
				return false
			}
			req.arg = path
			if req.format == "" {
				req.format = zetaIDEFormatForPath(path)
			}
		}
	}
	a.post(func() { a.openZetaIDEFromHost(blockID, req) })
	return true
}

// closeZetaIDESidebars hides the native sidebars for the split IDE layout:
// the left rail (which would otherwise drop Sidebar/Studio back to Tiled when
// closed), the Git dock and the ACP agent dock. The right widget rail has no
// collapse state and stays as the shell's fixed edge.
func (a *App) closeZetaIDESidebars() {
	a.setLeftRailOpen(false)
	if a.gitPaneOpen != nil {
		a.gitPaneOpen.Set(false)
	}
	if a.agentPanelOpen != nil {
		a.agentPanelOpen.Set(false)
	}
}

func (a *App) openZetaIDEFromHost(blockID string, req zetaIDEHostRequest) {
	snap := a.currentSnapshot()
	if snap == nil || snap.TabID == "" {
		return
	}
	if existing := zetaIDEBlockInTab(snap); existing != "" {
		a.closeZetaIDESidebars()
		a.focusBlockByID(existing)
		return
	}
	bin := a.zetaIDEBinary()
	if bin == "" {
		a.Error.Set(a.t(i18n.IdeNotFound))
		return
	}
	sourceID := strings.TrimSpace(blockID)
	if sourceID == "" {
		sourceID = focusedActiveBlockID(snap, a.focusedNode.Peek())
	}
	targetBlockID := ""
	if leaf, _ := layoutLocationForBlock(snap, sourceID); leaf != nil {
		targetBlockID = leafBlockID(leaf)
	}
	if targetBlockID == "" {
		if leaf := focusedLeafNode(snap, a.focusedNode.Peek()); leaf != nil {
			targetBlockID = leafBlockID(leaf)
		}
	}
	a.closeZetaIDESidebars()
	meta := zetaIDETermMeta(bin, zetaIDEArgs(req), a.zetaIDEHostCwd(snap, sourceID))
	a.createBlockWithTarget(targetBlockID, "splitright", meta)
}

// zetaIDEHostCwd chooses the directory zetaide starts in: the source terminal
// block's reported cwd when present (so relative /ide paths resolve against
// the agent workspace), then the tab's Files root.
func (a *App) zetaIDEHostCwd(snap *wavesrv.Snapshot, sourceID string) string {
	if snap != nil {
		if block := snap.Blocks[sourceID]; block != nil {
			if cwd := strings.TrimSpace(blockMetaCwd(block.Meta)); cwd != "" {
				return cwd
			}
		}
	}
	return strings.TrimSpace(a.workspaceDir())
}
