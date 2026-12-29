// SPDX-License-Identifier: Apache-2.0

package shell

import (
	"context"
	"encoding/json"
	"errors"
	"testing"
	"time"
)

func TestCloseLastTabDestroysWindowWithoutRefreshError(t *testing.T) {
	fake, client, rpc := newShellRPCFake(t, nil)
	fake.serviceHandler = func(service, method string, args []json.RawMessage) (any, error) {
		if service == "workspace" && method == "CloseTab" {
			return map[string]any{"closewindow": true}, nil
		}
		return nil, errors.New("unexpected service call " + service + "." + method)
	}
	app := NewApp(client)
	defer app.Close()
	attachShellRPC(app, client, rpc)
	app.Snapshot.Set(testSnapshot("term", nil))
	app.Tabs.Set([]TabEntry{{ID: "tab-1", Name: "Terminal"}})
	destroyed := make(chan struct{}, 1)
	app.Hooks.DestroyWindow = func() { destroyed <- struct{}{} }

	app.closeTab("tab-1")
	select {
	case <-destroyed:
	case <-time.After(2 * time.Second):
		t.Fatal("DestroyWindow hook was not called after closing the last tab")
	}
	if got := app.Error.Peek(); got != "" {
		t.Fatalf("closing the last tab surfaced an error: %q", got)
	}
	// A second close notification must not destroy the window twice.
	app.closeWindowAfterBackendClosed()
	select {
	case <-destroyed:
		t.Fatal("DestroyWindow hook was called twice")
	default:
	}
}

func TestDeleteLastBlockDestroysWindowWithoutRefreshError(t *testing.T) {
	fake, client, rpc := newShellRPCFake(t, func(cmd string, raw json.RawMessage) (any, error) {
		if cmd == "deleteblock" {
			return nil, nil
		}
		return nil, errors.New("unexpected rpc " + cmd)
	})
	app := NewApp(client)
	defer app.Close()
	attachShellRPC(app, client, rpc)
	app.Snapshot.Set(testSnapshot("term", nil))
	destroyed := make(chan struct{}, 1)
	app.Hooks.DestroyWindow = func() { destroyed <- struct{}{} }

	app.deleteBlockByID("block-1")
	select {
	case <-destroyed:
	case <-time.After(2 * time.Second):
		t.Fatal("DestroyWindow hook was not called after deleting the last block")
	}
	if len(fake.callsOf("deleteblock")) != 1 {
		t.Fatalf("deleteblock calls = %d, want 1", len(fake.callsOf("deleteblock")))
	}
	if got := app.Error.Peek(); got != "" {
		t.Fatalf("deleting the last block surfaced an error: %q", got)
	}
}

func TestCreateTabAfterBackendWindowClosedDestroysNativeWindow(t *testing.T) {
	fake, client, rpc := newShellRPCFake(t, nil)
	fake.serviceHandler = func(service, method string, args []json.RawMessage) (any, error) {
		switch service + "." + method {
		case "workspace.CreateTab":
			return nil, errors.New("error creating tab: workspace ws-1 not found: not found")
		case "client.GetClientData":
			return map[string]any{"oid": "client-1", "windowids": []string{}}, nil
		}
		return nil, errors.New("unexpected service call " + service + "." + method)
	}
	app := NewApp(client)
	defer app.Close()
	attachShellRPC(app, client, rpc)
	app.Snapshot.Set(testSnapshot("term", nil))
	destroyed := make(chan struct{}, 1)
	app.Hooks.DestroyWindow = func() { destroyed <- struct{}{} }

	app.createTab()
	select {
	case <-destroyed:
	case <-time.After(2 * time.Second):
		t.Fatal("plus/new-tab on a closed backend window did not destroy the native window")
	}
	if got := app.Error.Peek(); got != "" {
		t.Fatalf("plus/new-tab surfaced an error: %q", got)
	}
}

func TestCreateTabRetriesWithFreshWorkspace(t *testing.T) {
	fake, client, _ := newShellRPCFake(t, nil)
	var seen []string
	fake.serviceHandler = func(service, method string, args []json.RawMessage) (any, error) {
		switch service + "." + method {
		case "workspace.CreateTab":
			var workspaceID string
			if len(args) > 0 {
				_ = json.Unmarshal(args[0], &workspaceID)
			}
			seen = append(seen, workspaceID)
			if workspaceID == "ws-1" {
				return nil, errors.New("error creating tab: workspace ws-1 not found: not found")
			}
			return "tab-2", nil
		case "client.GetClientData":
			return map[string]any{"oid": "client-1", "windowids": []string{"win-1"}}, nil
		case "window.GetWindow":
			return map[string]any{"oid": "win-1", "workspaceid": "ws-2"}, nil
		}
		return nil, errors.New("unexpected service call " + service + "." + method)
	}
	app := NewApp(client)
	defer app.Close()
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer cancel()
	err := app.retryWithFreshWorkspace(ctx, "win-1", "ws-1", func(workspaceID string) error {
		_, err := app.Client.CreateTab(ctx, workspaceID, "", true)
		return err
	})
	if err != nil {
		t.Fatalf("retryWithFreshWorkspace: %v", err)
	}
	if len(seen) != 2 || seen[0] != "ws-1" || seen[1] != "ws-2" {
		t.Fatalf("CreateTab workspaces = %v, want [ws-1 ws-2]", seen)
	}
}

func TestCreateBlockAfterBackendWindowClosedDestroysNativeWindow(t *testing.T) {
	fake, client, rpc := newShellRPCFake(t, func(cmd string, raw json.RawMessage) (any, error) {
		if cmd == "createblock" {
			return nil, errors.New("createblock: error creating block: tab not found: tab-1")
		}
		return nil, errors.New("unexpected rpc " + cmd)
	})
	fake.serviceHandler = func(service, method string, args []json.RawMessage) (any, error) {
		if service == "client" && method == "GetClientData" {
			return map[string]any{"oid": "client-1", "windowids": []string{}}, nil
		}
		return nil, errors.New("unexpected service call " + service + "." + method)
	}
	app := NewApp(client)
	defer app.Close()
	attachShellRPC(app, client, rpc)
	app.Snapshot.Set(testSnapshot("term", nil))
	destroyed := make(chan struct{}, 1)
	app.Hooks.DestroyWindow = func() { destroyed <- struct{}{} }

	app.createBlockWithTarget("", "", map[string]any{"view": "term"})
	select {
	case <-destroyed:
	case <-time.After(2 * time.Second):
		t.Fatal("add block on a closed backend window did not destroy the native window")
	}
	if got := app.Error.Peek(); got != "" {
		t.Fatalf("add block surfaced an error: %q", got)
	}
}
