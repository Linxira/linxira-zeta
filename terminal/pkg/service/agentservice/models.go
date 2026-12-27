// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package agentservice

import (
	"context"
	"fmt"
	"os/exec"
	"sync"
	"time"

	"github.com/wavetermdev/waveterm/pkg/acp"
	"github.com/wavetermdev/waveterm/pkg/tsgen/tsgenmeta"
)

const modelsCacheTTL = 30 * time.Second

var modelsCache struct {
	sync.Mutex
	at   time.Time
	data string
}

func (*AgentService) ListModels_Meta() tsgenmeta.MethodMeta {
	return tsgenmeta.MethodMeta{
		Desc:     "list Zeta Code models as the JSON payload of `zetacode models --json`",
		ArgNames: []string{"ctx"},
	}
}

// ListModels returns the catalog JSON the settings page renders. The CLI owns
// provider discovery, credentials and model metadata; wavesrv only caches the
// last answer briefly so opening settings does not spawn a process per render.
func (*AgentService) ListModels(ctx context.Context) (string, error) {
	modelsCache.Lock()
	if modelsCache.data != "" && time.Since(modelsCache.at) < modelsCacheTTL {
		data := modelsCache.data
		modelsCache.Unlock()
		return data, nil
	}
	modelsCache.Unlock()

	entry, ok := acp.FindAgentCatalogEntry(acp.DefaultAgentCatalog(), "zetacode")
	if !ok {
		return "", fmt.Errorf("zetacode agent is missing from the default catalog")
	}
	command, prefixArgs, err := acp.ResolveAgentACPCommand(entry, acp.ManagedAgentsRoot())
	if err != nil {
		return "", err
	}
	if len(prefixArgs) > 0 && prefixArgs[len(prefixArgs)-1] == "acp" {
		prefixArgs = prefixArgs[:len(prefixArgs)-1]
	}
	args := append(append([]string(nil), prefixArgs...), "models", "--json", "--kind", "chat")
	const commandTimeout = 25 * time.Second
	runCtx, cancel := context.WithTimeout(ctx, commandTimeout)
	defer cancel()
	cmd := exec.CommandContext(runCtx, command, args...)
	hideConsoleWindow(cmd)
	out, err := cmd.Output()
	if err != nil {
		if runCtx.Err() == context.DeadlineExceeded {
			return "", fmt.Errorf("zetacode models timed out after %s", commandTimeout)
		}
		if exitErr, ok := err.(*exec.ExitError); ok && len(exitErr.Stderr) > 0 {
			return "", fmt.Errorf("zetacode models failed: %s", string(exitErr.Stderr))
		}
		return "", fmt.Errorf("zetacode models failed: %w", err)
	}
	data := string(out)
	modelsCache.Lock()
	modelsCache.at = time.Now()
	modelsCache.data = data
	modelsCache.Unlock()
	return data, nil
}
