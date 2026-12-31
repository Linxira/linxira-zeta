// SPDX-License-Identifier: Apache-2.0

package shell

import (
	"path/filepath"
	"testing"

	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/wavesrv"
)

func TestProfileLaunchRootsFollowCLIProfileRoots(t *testing.T) {
	home := t.TempDir()
	t.Setenv("HOME", home)
	t.Setenv("USERPROFILE", home)
	t.Setenv("ZETA_CONFIG_DIR", ".zeta-dev")
	t.Setenv("ZETA_DEFAULT_WORKSPACE", "")

	workRoot, err := profileRootDir(launchProfileWork)
	if err != nil {
		t.Fatalf("work root: %v", err)
	}
	if want := filepath.Join(home, ".zeta-dev-work"); workRoot != want {
		t.Fatalf("work root = %q, want %q", workRoot, want)
	}
	personalRoot, err := profileRootDir(launchProfilePersonal)
	if err != nil {
		t.Fatalf("personal root: %v", err)
	}
	if want := filepath.Join(home, ".zeta-dev", "profiles", launchProfilePersonal); personalRoot != want {
		t.Fatalf("personal root = %q, want %q", personalRoot, want)
	}
	if got := profileDefaultCwd(launchProfileWork); got != filepath.Join(workRoot, "workspace") {
		t.Fatalf("work launch cwd = %q", got)
	}
	if got := profileDefaultCwd(launchProfilePersonal); got != filepath.Join(personalRoot, "workspace") {
		t.Fatalf("personal launch cwd = %q", got)
	}
	if got := profileDefaultCwd(""); got != "" {
		t.Fatalf("default profile cwd = %q, want empty", got)
	}

	if got := launchCommand(launchProfileWork, false); got != "zeta work" {
		t.Fatalf("zeta short command = %q", got)
	}
	if got := launchCommand(launchProfilePersonal, true); got != "zetacode personal" {
		t.Fatalf("zetacode short command = %q", got)
	}
	if got := launchCommandLong(launchProfileWork, true); got != "zetacode --profile work" {
		t.Fatalf("long command = %q", got)
	}
}

func TestProfileFromSnapshotUsesExplicitBindingNotCwd(t *testing.T) {
	snap := &wavesrv.Snapshot{
		Tab: &wavesrv.Tab{Meta: map[string]any{profileMetaKey: launchProfileWork}},
		Layout: &wavesrv.LayoutState{
			RootNode:      &wavesrv.LayoutNode{ID: "leaf", Data: &wavesrv.LayoutData{BlockID: "block-1"}},
			FocusedNodeID: "leaf",
		},
		Blocks: map[string]*wavesrv.Block{
			"block-1": {OID: "block-1", Meta: map[string]any{"cmd:cwd": "/some/personal/repo"}},
		},
	}
	if got := profileFromSnapshot(snap); got != launchProfileWork {
		t.Fatalf("tab binding = %q, want work", got)
	}
	snap.Blocks["block-1"].Meta[profileMetaKey] = launchProfilePersonal
	if got := profileFromSnapshot(snap); got != launchProfilePersonal {
		t.Fatalf("block binding = %q, want personal", got)
	}
	snap.Blocks["block-1"].Meta[profileMetaKey] = "WORK"
	if got := profileFromBlock(snap.Blocks["block-1"]); got != "" {
		t.Fatalf("uppercase profile = %q, want rejected", got)
	}
}
