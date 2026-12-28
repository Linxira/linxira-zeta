// SPDX-License-Identifier: Apache-2.0

package shell

import (
	"errors"
	"log"
	"strings"
	"time"

	"github.com/egoist/mygo"
	"github.com/egoist/mygo/ui"

	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/sound"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/term"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/wavesrv"
)

const (
	settingKeyDesktopNotifications = "term:desktopnotifications"
	settingKeyBellSound            = "term:bellsound"
	settingKeyBellIndicator        = "term:bellindicator"
	settingKeyNotificationSound    = "term:notificationsound"
	settingKeyUpdateNotifications  = "term:updatenotifications"

	notificationSoundPackZeta = string(sound.PackZeta)
	notificationSoundPackNone = string(sound.PackNone)

	terminalBellIndicatorDuration = 2 * time.Second
)

// Seams so shell tests can exercise notification behavior without a MyGo app
// runtime or an audio device.
var (
	notificationsSupported = mygo.NotificationsSupported
	showSystemNotification = func(opts mygo.NotificationOptions, onClick func()) error {
		notification := mygo.NewNotification(opts)
		if onClick != nil {
			notification.OnClick(onClick)
		}
		return notification.Show()
	}
)

// notificationSoundPack reads term:notificationsound from a terminal config
// snapshot. Missing or unknown values use Zeta's synthesized pack.
func notificationSoundPack(settings map[string]any) sound.Pack {
	raw, ok := settings[settingKeyNotificationSound]
	if !ok {
		return sound.PackZeta
	}
	text, ok := scalarSettingString(raw)
	if !ok {
		return sound.PackZeta
	}
	return sound.ResolvePack(text)
}

// playNotificationCue plays one synthesized tone through the app's playback
// seam. It reports whether a tone was played.
func (a *App) playNotificationCue(cue sound.Cue, pack sound.Pack) bool {
	if a == nil || pack == sound.PackNone || a.soundPlayer == nil {
		return false
	}
	a.soundPlayer.Play(cue)
	return true
}

// showTerminalNotification presents an OSC 9/99 notification. Zeta Code's
// completion, input-required and error events map to Zeta's own synthesized
// tones; while our tone plays, the system notification is sent silent so the
// OS does not play a second sound. Sound: "silent" suppresses both.
func (a *App) showTerminalNotification(block *wavesrv.Block, n term.Notification) {
	if block == nil {
		return
	}
	settings, _ := a.termConfigSnapshot()
	if !boolSettingString(settings[settingKeyDesktopNotifications], true) {
		return
	}
	id, title, body, show := a.resolveTerminalNotification(n)
	if !show {
		return
	}
	pack := notificationSoundPack(settings)
	cue, soundAllowed := sound.CueForNotification(n.Type, n.Urgency, n.Sound)
	ownSound := soundAllowed && a.playNotificationCue(cue, pack)
	if !notificationsSupported() {
		return
	}
	silent := !soundAllowed || ownSound
	err := showSystemNotification(mygo.NotificationOptions{
		ID:     "zeta-terminal:" + block.OID + ":" + id,
		Title:  title,
		Body:   body,
		Group:  "zeta-terminal:" + block.OID,
		Silent: silent,
		Level:  mygo.NotificationActive,
	}, nil)
	if err != nil && !errors.Is(err, mygo.ErrNotificationsDenied) {
		log.Printf("terminal notification: %v", err)
	}
}

// handleTerminalBell runs on the main thread when a terminal program rings
// BEL. The bell indicator and bell sound are independent settings; both use
// the selected notification sound pack for the bell tone.
func (a *App) handleTerminalBell(block *wavesrv.Block) {
	if a == nil || block == nil {
		return
	}
	settings, _ := a.termConfigSnapshot()
	if boolSettingString(settings[settingKeyBellIndicator], true) {
		a.showTerminalBellIndicator(block.OID)
	}
	if !boolSettingString(settings[settingKeyBellSound], false) {
		return
	}
	a.playNotificationCue(sound.CueBell, notificationSoundPack(settings))
}

func (a *App) bellIndicatorSignal(blockID string) *ui.Signal[bool] {
	if a.bellIndicators == nil {
		a.bellIndicators = make(map[string]*ui.Signal[bool])
	}
	sig := a.bellIndicators[blockID]
	if sig == nil {
		sig = ui.NewSignal(false)
		a.bellIndicators[blockID] = sig
	}
	return sig
}

// terminalBellIndicator returns the existing bell indicator signal for a
// block, or nil when the block has never rung.
func (a *App) terminalBellIndicator(blockID string) *ui.Signal[bool] {
	if a == nil || a.bellIndicators == nil {
		return nil
	}
	return a.bellIndicators[blockID]
}

func (a *App) showTerminalBellIndicator(blockID string) {
	if a == nil || strings.TrimSpace(blockID) == "" {
		return
	}
	sig := a.bellIndicatorSignal(blockID)
	sig.Set(true)
	if a.bellTimers == nil {
		a.bellTimers = make(map[string]*time.Timer)
	}
	if timer := a.bellTimers[blockID]; timer != nil {
		timer.Stop()
	}
	a.bellTimers[blockID] = time.AfterFunc(terminalBellIndicatorDuration, func() {
		a.post(func() { sig.Set(false) })
	})
}

func (a *App) stopBellIndicators() {
	a.mu.Lock()
	timers := a.bellTimers
	a.bellTimers = nil
	a.mu.Unlock()
	for _, timer := range timers {
		if timer != nil {
			timer.Stop()
		}
	}
}
