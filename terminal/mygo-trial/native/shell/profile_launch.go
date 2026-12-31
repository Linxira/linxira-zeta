// SPDX-License-Identifier: Apache-2.0

package shell

import (
	"context"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"

	s "github.com/egoist/mygo/style"
	"github.com/egoist/mygo/ui"

	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/i18n"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/theme"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/wavesrv"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/widgets"
)

// profileMetaKey binds one Terminal tab or block to a named Zeta profile.
// The value is the profile name (`personal` or `work`); absent means the
// ordinary default profile. The binding is explicit metadata, never inferred
// from the working directory: a Work tab stays Work when the user cd's into a
// personal repository, and a personal tab stays personal inside a work tree.
const profileMetaKey = "zeta:profile"

const (
	launchProfilePersonal = "personal"
	launchProfileWork     = "work"
)

var (
	profileLaunchLabelStyle = s.Of(s.FontSize(theme.FontSM), s.SingleLine(true))
	profileLaunchCmdStyle   = s.Of(s.FontSize(theme.FontXS), theme.TextMuted, s.SingleLine(true))
)

// launchProfileName normalizes a short profile selector. Only the two
// everyday profiles exist as launch aliases; the canonical `--profile <name>`
// form still accepts any valid profile name.
func launchProfileName(raw string) string {
	switch strings.ToLower(strings.TrimSpace(raw)) {
	case launchProfilePersonal:
		return launchProfilePersonal
	case launchProfileWork:
		return launchProfileWork
	default:
		return ""
	}
}

func profileLabelKey(profile string) i18n.Key {
	switch launchProfileName(profile) {
	case launchProfileWork:
		return i18n.ProfileWork
	case launchProfilePersonal:
		return i18n.ProfilePersonal
	default:
		return i18n.ProfileDefault
	}
}

// profileLabel is the human badge/title text for a profile.
func (a *App) profileLabel(profile string) string {
	return a.t(profileLabelKey(profile))
}

// tabProfileBadge is the compact tab badge for a bound tab; empty when the tab
// uses the default profile.
func (a *App) tabProfileBadge(tab TabEntry) string {
	if launchProfileName(tab.Profile) == "" {
		return ""
	}
	return a.profileLabel(tab.Profile)
}

func profileTone(profile string) theme.Tone {
	switch launchProfileName(profile) {
	case launchProfileWork:
		return theme.ToneWarning
	case launchProfilePersonal:
		return theme.ToneInfo
	default:
		return theme.ToneAccent
	}
}

// profileFromMeta reads the explicit profile binding from a tab/block meta
// map. Stored bindings are exact lowercase names; an unknown value is ignored
// rather than silently normalized into a different profile.
func profileFromMeta(meta map[string]any) string {
	value, ok := meta[profileMetaKey].(string)
	if !ok {
		return ""
	}
	switch value {
	case launchProfilePersonal, launchProfileWork:
		return value
	default:
		return ""
	}
}

func profileFromTab(tab *wavesrv.Tab) string {
	if tab == nil {
		return ""
	}
	return profileFromMeta(tab.Meta)
}

func profileFromBlock(block *wavesrv.Block) string {
	if block == nil {
		return ""
	}
	return profileFromMeta(block.Meta)
}

// profileFromSnapshot returns the explicit binding for the focused leaf, then
// the active tab. It never looks at cwd.
func profileFromSnapshot(snap *wavesrv.Snapshot) string {
	if snap == nil {
		return ""
	}
	if snap.Layout != nil {
		leaf := focusedLeafNode(snap, "")
		if leaf != nil && leaf.Data != nil {
			if profile := profileFromBlock(snap.Blocks[leaf.Data.BlockID]); profile != "" {
				return profile
			}
		}
	}
	return profileFromTab(snap.Tab)
}

// profileRootDir resolves the profile root the way the CLI does: `work` is a
// sibling root (`~/.zeta-work`, or `<config>-work` when ZETA_CONFIG_DIR names a
// dev root) that ignores XDG; every other named profile stays under
// `<config root>/profiles/<name>`. Terminal creates the directory because it
// is the launch cwd, not because it owns any agent state.
func profileRootDir(profile string) (string, error) {
	name := launchProfileName(profile)
	if name == "" {
		return "", fmt.Errorf("unknown launch profile %q", profile)
	}
	home, err := os.UserHomeDir()
	if err != nil {
		return "", fmt.Errorf("resolve home directory: %w", err)
	}
	configDir := configDirName(os.Getenv)
	var root string
	if name == launchProfileWork {
		root = filepath.Join(home, configDir+"-work")
	} else {
		root = filepath.Join(home, configDir, "profiles", name)
	}
	if err := os.MkdirAll(root, 0o700); err != nil {
		return "", fmt.Errorf("create profile root %s: %w", root, err)
	}
	return root, nil
}

// profileWorkspaceDir is the profile's workspace. The CLI keeps the default
// workspace under the profile root; an explicit ZETA_DEFAULT_WORKSPACE wins, as
// it does for the CLI.
func profileWorkspaceDir(profile string) (string, error) {
	if override := strings.TrimSpace(os.Getenv("ZETA_DEFAULT_WORKSPACE")); override != "" {
		abs, err := filepath.Abs(override)
		if err != nil {
			return "", fmt.Errorf("resolve ZETA_DEFAULT_WORKSPACE: %w", err)
		}
		return abs, nil
	}
	root, err := profileRootDir(profile)
	if err != nil {
		return "", err
	}
	workspace := filepath.Join(root, "workspace")
	if err := os.MkdirAll(workspace, 0o700); err != nil {
		return "", fmt.Errorf("create profile workspace %s: %w", workspace, err)
	}
	return workspace, nil
}

// profileDefaultCwd is the directory a profile launch starts in: the profile's
// workspace, not a directory guessed from the shell's current cwd.
func profileDefaultCwd(profile string) string {
	if launchProfileName(profile) == "" {
		return ""
	}
	workspace, err := profileWorkspaceDir(profile)
	if err != nil {
		return ""
	}
	return workspace
}

// launchCommand is the exact short command the launch buttons show.
func launchCommand(profile string, zetaCode bool) string {
	name := launchProfileName(profile)
	if zetaCode {
		return "zetacode " + name
	}
	return "zeta " + name
}

// launchCommandLong is the canonical script spelling behind the short command.
func launchCommandLong(profile string, zetaCode bool) string {
	name := launchProfileName(profile)
	if zetaCode {
		return "zetacode --profile " + name
	}
	return "zeta --profile " + name
}

// launchButtonLabel labels the launch action, e.g. `Zeta Work` or
// `Zeta Code Work`.
func (a *App) launchButtonLabel(profile string, zetaCode bool) string {
	label := a.profileLabel(profile)
	if zetaCode {
		return "Zeta Code " + label
	}
	return "Zeta " + label
}

// resolveLaunchExecutable resolves the CLI a launch button should run. Zeta
// Code prefers the bundled/managed CLI exactly like Remote SSH does; the
// standalone `zeta` bin must be on PATH because Terminal host-only packages do
// not bundle it.
func resolveLaunchExecutable(zetaCode bool) (string, error) {
	if zetaCode {
		path := strings.TrimSpace(remoteCLIPath())
		if strings.ContainsAny(path, `/\`) {
			if info, err := os.Stat(path); err == nil && info.Mode().IsRegular() {
				return path, nil
			}
			return "", fmt.Errorf("Zeta Code CLI not found at %s", path)
		}
		resolved, err := exec.LookPath(path)
		if err != nil {
			return "", fmt.Errorf("Zeta Code CLI not found on PATH; install Zeta Code or fetch it in Terminal")
		}
		return resolved, nil
	}
	path, err := exec.LookPath("zeta")
	if err != nil {
		return "", fmt.Errorf("`zeta` is not installed on PATH; install Zeta or launch Zeta Code instead")
	}
	return path, nil
}

// launchProfileAction creates a new tab bound to profile and starts the
// profile's CLI command in it. The block carries the same binding so the agent
// panel and badges keep working after a tab is split or restored.
func (a *App) launchProfileAction(profile string, zetaCode bool) {
	snap := a.currentSnapshot()
	if snap == nil || snap.WindowID == "" || snap.WorkspaceID == "" {
		return
	}
	name := launchProfileName(profile)
	if name == "" {
		return
	}
	binary, err := resolveLaunchExecutable(zetaCode)
	if err != nil {
		a.post(func() { a.Error.Set(err.Error()) })
		return
	}
	root, err := profileRootDir(name)
	if err != nil {
		a.post(func() { a.Error.Set(err.Error()) })
		return
	}
	windowID := a.backendWindowID()
	workspaceID := snap.WorkspaceID
	short := launchCommand(name, zetaCode)
	a.runAsync(func(ctx context.Context) error {
		tabID, err := a.Client.CreateTab(ctx, workspaceID, "", true)
		if err != nil {
			return err
		}
		if err := a.Client.UpdateObjectMeta(ctx, windowID, tabID, "tab:"+tabID, map[string]any{
			profileMetaKey: name,
		}); err != nil {
			_, _ = a.Client.CloseTab(ctx, workspaceID, tabID, false)
			return fmt.Errorf("bind %s to the %s profile: %w", short, name, err)
		}
		meta := map[string]any{
			"view":         "term",
			"controller":   "cmd",
			"cmd":          binary,
			"cmd:args":     []any{name},
			"cmd:shell":    false,
			"cmd:cwd":      root,
			"title":        short,
			profileMetaKey: name,
		}
		if _, err := a.Client.CreateBlock(ctx, windowID, tabID, map[string]any{"meta": meta}, nil); err != nil {
			_, _ = a.Client.CloseTab(ctx, workspaceID, tabID, false)
			return fmt.Errorf("launch %s: %w", short, err)
		}
		return nil
	})
}

// renderProfileLaunchItems adds the four profile launch rows to the + menu.
// The row shows the exact short command; the tooltip carries the canonical
// `--profile` spelling.
func (a *App) renderProfileLaunchItems() {
	for _, zetaCode := range []bool{false, true} {
		for _, profile := range []string{launchProfileWork, launchProfilePersonal} {
			profile := profile
			zetaCode := zetaCode
			a.addProfileLaunchItem(profile, zetaCode)
		}
	}
}

// addProfileLaunchItem adds one profile launch row to the + menu. The row shows
// the exact short command; the tooltip carries the canonical `--profile`
// spelling.
func (a *App) addProfileLaunchItem(profile string, zetaCode bool) {
	label := a.launchButtonLabel(profile, zetaCode)
	short := launchCommand(profile, zetaCode)
	tooltip := short + "\n" + launchCommandLong(profile, zetaCode)
	ui.Row().Style(addBlockItemStyle).Role(ui.RoleMenuItem).Label(label).Tooltip(tooltip).
		OnClick(func() {
			if a.addMenuOpen != nil {
				a.addMenuOpen.Set(false)
			}
			a.launchProfileAction(profile, zetaCode)
		}).Children(func() {
		ui.Icon(widgets.Icons.Terminal).Style(
			s.Width(theme.IconSM), s.Height(theme.IconSM),
			s.TextColor(theme.ToneText(profileTone(profile))), s.NoShrink(true),
		)
		ui.Text(label).Style(profileLaunchLabelStyle)
		ui.Box().Style(s.Grow(1))
		ui.Text(short).Style(profileLaunchCmdStyle)
	})
}
