// SPDX-License-Identifier: Apache-2.0

package shell

import (
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"strings"
)

// Workspace answer artifacts (`answer://<slug>.{html,md}`) live under
// `<workspace>/.zeta/answer/`, written by the agent's answer handler. A TSP
// Markdown link or `web` node pointing at one opens the native preview block
// (HTML in the guarded WebView, Markdown in the Markdown preview) instead of
// the external browser; the guest never supplies a path and nothing outside
// that directory is reachable.

const (
	answerURLPrefix = "answer://"
	answerDirName   = ".zeta"
	answerSubdir    = "answer"
)

var (
	answerBasenamePattern = regexp.MustCompile(`^[a-z0-9][a-z0-9-]{0,63}\.(?:html|md)$`)
	answerLineSuffix      = regexp.MustCompile(`^(.*?)(?::\d+)(?::\d+)?$`)
)

// parseAnswerURL returns the single lowercase basename of an answer:// URL.
// Queries, fragments, nested paths, traversal and other extensions are
// refused, mirroring the host writer's grammar.
func parseAnswerURL(raw string) (string, bool) {
	trimmed := strings.TrimSpace(raw)
	if len(trimmed) < len(answerURLPrefix) || !strings.EqualFold(trimmed[:len(answerURLPrefix)], answerURLPrefix) {
		return "", false
	}
	rest := trimmed[len(answerURLPrefix):]
	if strings.ContainsAny(rest, "?#") {
		return "", false
	}
	decoded, err := url.PathUnescape(rest)
	if err != nil || decoded == "" {
		return "", false
	}
	decoded = strings.ReplaceAll(decoded, `\`, "/")
	if strings.Contains(decoded, "/") || strings.Contains(decoded, "..") {
		return "", false
	}
	if match := answerLineSuffix.FindStringSubmatch(decoded); match != nil {
		decoded = match[1]
	}
	if !answerBasenamePattern.MatchString(decoded) {
		return "", false
	}
	return decoded, true
}

// resolveAnswerURL resolves an answer:// URL to the existing workspace file,
// after realpath containment. Relative or empty workspaces and files outside
// `<workspace>/.zeta/answer/` are refused.
func (a *App) resolveAnswerURL(raw string) (string, bool) {
	basename, ok := parseAnswerURL(raw)
	if !ok {
		return "", false
	}
	workspace := strings.TrimSpace(a.workspaceDir())
	if workspace == "" {
		return "", false
	}
	root := filepath.Join(workspace, answerDirName, answerSubdir)
	realRoot, err := filepath.EvalSymlinks(root)
	if err != nil {
		return "", false
	}
	target := filepath.Join(realRoot, basename)
	realTarget, err := filepath.EvalSymlinks(target)
	if err != nil {
		return "", false
	}
	rel, err := filepath.Rel(realRoot, realTarget)
	if err != nil || rel == "." || rel == ".." || strings.HasPrefix(rel, ".."+string(filepath.Separator)) {
		return "", false
	}
	info, err := os.Stat(realTarget)
	if err != nil || !info.Mode().IsRegular() {
		return "", false
	}
	return realTarget, true
}

// openAnswerPreview opens one answer:// URL in the native preview block.
// True when the link named an existing answer and a block was requested; false
// leaves the caller's fallback (or ignores the link).
func (a *App) openAnswerPreview(raw string) bool {
	path, ok := a.resolveAnswerURL(raw)
	if !ok {
		return false
	}
	snap := a.currentSnapshot()
	if snap == nil || snap.TabID == "" {
		return false
	}
	a.createBlockWithTarget("", "", answerPreviewMeta(path))
	return true
}

// answerPreviewMeta is the block metadata an answer preview creates; kept
// separate so tests and follow-up routes assert one shape.
func answerPreviewMeta(path string) map[string]any {
	return map[string]any{"view": "preview", "file": path}
}
