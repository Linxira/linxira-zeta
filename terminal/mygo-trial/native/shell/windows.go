// SPDX-License-Identifier: Apache-2.0

package shell

import (
	"context"
	"errors"
	"strings"
	"time"

	"github.com/egoist/mygo/ui"
)

// paneTabDragID identifies a small tab (pane child) dragged in the native UI.
type paneTabDragID struct {
	PaneID  string
	ChildID string
}

// errBackendWindowClosed is returned by actions whose backend window has
// already been closed (for example, closing the last tab or last block). The
// caller must destroy the native window instead of requesting a refresh, which
// would otherwise surface "wavesrv returned no workspace window".
var errBackendWindowClosed = errors.New("backend window closed")

func isBackendWindowGoneError(err error) bool {
	if err == nil {
		return false
	}
	msg := strings.ToLower(err.Error())
	return strings.Contains(msg, "wavesrv returned no workspace window") ||
		strings.Contains(msg, "is not attached to this client") ||
		strings.Contains(msg, "window without a workspace") ||
		strings.Contains(msg, "wavesrv returned no active tab") ||
		strings.Contains(msg, "no workspace window") ||
		(strings.Contains(msg, "workspace") && strings.Contains(msg, "not found")) ||
		(strings.Contains(msg, "window") && strings.Contains(msg, "not found"))
}

func isStaleBackendObjectError(err error) bool {
	if err == nil {
		return false
	}
	msg := strings.ToLower(err.Error())
	return strings.Contains(msg, "tab not found") ||
		strings.Contains(msg, "no tab found for block") ||
		strings.Contains(msg, "not found in workspace") ||
		strings.Contains(msg, "block not found") ||
		strings.Contains(msg, "error getting block")
}

func (a *App) closeWindowAfterBackendClosed() {
	if a == nil {
		return
	}
	a.mu.Lock()
	if a.windowClosed {
		a.mu.Unlock()
		return
	}
	a.windowClosed = true
	a.mu.Unlock()
	if a.Hooks.DestroyWindow != nil {
		a.Hooks.DestroyWindow()
		return
	}
	if a.Win != nil {
		a.Win.Destroy()
	}
}

// backendWindowClosed marks this shell window as gone and schedules the native
// window destroy. It is safe to call from worker goroutines and from multiple
// paths racing to close the same backend window.
func (a *App) backendWindowClosed() error {
	if a == nil {
		return errBackendWindowClosed
	}
	a.mu.Lock()
	already := a.windowClosed
	a.mu.Unlock()
	if already {
		return errBackendWindowClosed
	}
	a.post(a.closeWindowAfterBackendClosed)
	return errBackendWindowClosed
}

func (a *App) pointOutsideWindow(at ui.Point) bool {
	c := a.context()
	if c == nil {
		return false
	}
	size := c.Size().Get()
	return at.X < 0 || at.Y < 0 || at.X > float32(size.Width) || at.Y > float32(size.Height)
}

func (a *App) screenDropPoint(at ui.Point) (int, int) {
	if a.Win == nil {
		return -1, -1
	}
	bounds := a.Win.Bounds()
	return bounds.X + int(at.X), bounds.Y + int(at.Y)
}

// dragMissedBigTab tears a big/workspace tab into a new window when released
// past the edge of this window.
func (a *App) dragMissedBigTab(tabID string, at ui.Point) {
	if tabID == "" || !a.pointOutsideWindow(at) {
		return
	}
	x, y := a.screenDropPoint(at)
	a.detachTabToNewWindow(tabID, x, y)
}

// dragMissedSmallTab tears a small/pane tab into a full new window.
func (a *App) dragMissedSmallTab(paneID, childID string, at ui.Point) {
	if paneID == "" || childID == "" || !a.pointOutsideWindow(at) {
		return
	}
	x, y := a.screenDropPoint(at)
	a.detachPaneChildToNewWindow(paneID, childID, x, y)
}

// detachTabToNewWindow moves a big tab into its own backend workspace/window
// and asks the native host to open a MyGo window bound to it.
func (a *App) detachTabToNewWindow(tabID string, screenX, screenY int) {
	snap := a.currentSnapshot()
	if snap == nil || snap.WorkspaceID == "" || tabID == "" || a.Client == nil {
		return
	}
	workspaceID := snap.WorkspaceID
	go func() {
		ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
		defer cancel()
		res, err := a.Client.MoveTabToNewWindow(ctx, workspaceID, tabID, nil)
		if err != nil {
			a.post(func() { a.setError(err) })
			return
		}
		a.post(func() {
			a.Error.Set("")
			if a.Hooks.OpenWindow != nil {
				a.Hooks.OpenWindow(res.WindowID, screenX, screenY)
			}
			if res.SourceEmpty {
				a.closeWindowAfterBackendClosed()
			}
		})
		a.requestRefresh()
	}()
}

// detachPaneChildToNewWindow moves a small/pane tab into a new backend tab and
// window, preserving its running controller.
func (a *App) detachPaneChildToNewWindow(paneID, childID string, screenX, screenY int) {
	snap := a.currentSnapshot()
	if snap == nil || paneID == "" || childID == "" || a.Client == nil {
		return
	}
	go func() {
		ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
		defer cancel()
		res, err := a.Client.MoveSubBlockToNewWindow(ctx, paneID, childID, nil)
		if err != nil {
			a.post(func() { a.setError(err) })
			return
		}
		a.post(func() {
			a.Error.Set("")
			if a.Hooks.OpenWindow != nil {
				a.Hooks.OpenWindow(res.WindowID, screenX, screenY)
			}
		})
		a.requestRefresh()
	}()
}

// detachTabFromMenu is the menu fallback for tear-out (no drop point).
func (a *App) detachTabFromMenu(tabID string) {
	a.detachTabToNewWindow(tabID, -1, -1)
}

func (a *App) detachPaneChildFromMenu(paneID, childID string) {
	a.detachPaneChildToNewWindow(paneID, childID, -1, -1)
}

func (a *App) minimizeWindow() {
	if a.Win != nil {
		a.Win.Minimize()
	}
}

func (a *App) toggleMaximizeWindow() {
	if a.Win != nil {
		a.Win.ToggleMaximize()
	}
}

func (a *App) closeWindow() {
	if a.Win != nil {
		a.Win.Close()
	}
}
