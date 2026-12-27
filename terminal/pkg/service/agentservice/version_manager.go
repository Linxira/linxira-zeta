// Copyright 2026, Linxira OS
// SPDX-License-Identifier: Apache-2.0

package agentservice

import (
	"context"

	"github.com/wavetermdev/waveterm/pkg/acp"
	"github.com/wavetermdev/waveterm/pkg/tsgen/tsgenmeta"
)

// newVersionManager is the seam tests use to inject offline registries, HTTP
// servers and npm runners. Production builds a manager from the defaults.
var newVersionManager = func() *acp.VersionManager {
	return acp.NewVersionManager(acp.DefaultVersionManagerOptions())
}

func (*AgentService) VersionManagerStatus_Meta() tsgenmeta.MethodMeta {
	return tsgenmeta.MethodMeta{
		Desc:     "list managed and detected versions of Zeta Code, Zeta IDE and Zeta Terminal",
		ArgNames: []string{"ctx"},
	}
}

func (*AgentService) VersionManagerList_Meta() tsgenmeta.MethodMeta {
	return tsgenmeta.MethodMeta{
		Desc:     "list installed managed versions and the detected executable for one tool (zetacode, zetaide, terminal)",
		ArgNames: []string{"ctx", "tool"},
	}
}

func (*AgentService) VersionManagerCheck_Meta() tsgenmeta.MethodMeta {
	return tsgenmeta.MethodMeta{
		Desc:     "check the latest available version of one tool without installing anything",
		ArgNames: []string{"ctx", "tool"},
	}
}

func (*AgentService) VersionManagerInstall_Meta() tsgenmeta.MethodMeta {
	return tsgenmeta.MethodMeta{
		Desc:     "explicitly install a requested or latest Zeta Code/Zeta IDE version into the managed tool directory",
		ArgNames: []string{"ctx", "tool", "version", "confirm"},
	}
}

func (*AgentService) VersionManagerActivate_Meta() tsgenmeta.MethodMeta {
	return tsgenmeta.MethodMeta{
		Desc:     "atomically switch the active managed version of Zeta Code or Zeta IDE",
		ArgNames: []string{"ctx", "tool", "version"},
	}
}

func (*AgentService) VersionManagerTerminalUpdate_Meta() tsgenmeta.MethodMeta {
	return tsgenmeta.MethodMeta{
		Desc:     "confirm a Zeta Terminal update and return the official release page (the running app is never overwritten)",
		ArgNames: []string{"ctx", "confirm"},
	}
}

// VersionManagerStatus returns the version state of all three tools.
func (*AgentService) VersionManagerStatus(ctx context.Context) (*acp.ToolVersionsStatus, error) {
	status, err := newVersionManager().Status(ctx)
	if err != nil {
		return nil, err
	}
	return &status, nil
}

// VersionManagerList returns the status of one tool.
func (*AgentService) VersionManagerList(ctx context.Context, tool string) (*acp.ToolStatus, error) {
	return newVersionManager().List(ctx, tool)
}

// VersionManagerCheck checks the latest version of one tool without installing.
func (*AgentService) VersionManagerCheck(ctx context.Context, tool string) (*acp.ToolUpdateCheck, error) {
	return newVersionManager().Check(ctx, tool)
}

// VersionManagerInstall explicitly installs one requested (or "latest")
// Zeta Code/Zeta IDE version into the managed directory.
func (*AgentService) VersionManagerInstall(ctx context.Context, tool string, version string, confirm bool) (*acp.ToolInstallResult, error) {
	return newVersionManager().Install(ctx, tool, version, confirm)
}

// VersionManagerActivate sets the active managed version of Zeta Code or
// Zeta IDE after validating the installed binary.
func (*AgentService) VersionManagerActivate(ctx context.Context, tool string, version string) (*acp.ToolStatus, error) {
	return newVersionManager().Activate(ctx, tool, version)
}

// VersionManagerTerminalUpdate requires explicit confirmation and returns the
// release page for a manual Terminal update.
func (*AgentService) VersionManagerTerminalUpdate(ctx context.Context, confirm bool) (*acp.TerminalUpdateResult, error) {
	return newVersionManager().TerminalUpdate(ctx, confirm)
}
