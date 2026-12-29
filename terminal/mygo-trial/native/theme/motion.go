// SPDX-License-Identifier: Apache-2.0

package theme

import (
	"time"

	s "github.com/egoist/mygo/style"
	"github.com/egoist/mygo/ui"
)

// Motion tokens shared with the web surfaces (document/agents/surface/
// design-tokens.md): a quick press acknowledgement and a short state change.
const (
	MotionTactile = 80 * time.Millisecond
	MotionFast    = 120 * time.Millisecond
	MotionState   = 180 * time.Millisecond
	MotionSlow    = 250 * time.Millisecond
	MotionSlower  = 320 * time.Millisecond
)

// PressScale is the click feedback scale for controls and pickers. It is
// applied under s.Pressed so Reduce Motion lands it at the target at once.
const (
	PressScale      = 0.97
	PressScaleSmall = 0.95
)

var (
	// ControlMotion animates colour/radius/shadow/pose changes on hover/press.
	ControlMotion = ui.Animate(&ui.Transition{
		Animation: ui.Animation{Duration: MotionFast, Ease: ui.EaseOut},
		Colors:    true,
		Radius:    true,
		Shadow:    true,
		Pose:      true,
	})
	// PressMotion gives press scale a short spring-like acknowledgement.
	PressMotion = ui.Animate(&ui.Transition{
		Animation: ui.Animation{Duration: MotionTactile, Ease: ui.EaseOut},
		Colors:    true,
		Pose:      true,
	})
	// PickerMotion settles picker/modal rows with a snappy spring.
	PickerMotion = ui.Animate(&ui.Transition{
		Animation: ui.Snappy,
		Colors:    true,
		Pose:      true,
	})
)

// PressedScale is the style fragment for press scale feedback. Pair it with
// PressMotion (or ControlMotion) on the same element.
func PressedScale(scale float32) s.Attr {
	return s.Pressed(s.Scale(scale))
}
