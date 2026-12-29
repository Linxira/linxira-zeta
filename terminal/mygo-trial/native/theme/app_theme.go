// SPDX-License-Identifier: Apache-2.0

package theme

import (
	s "github.com/egoist/mygo/style"
	"github.com/egoist/mygo/ui"
)

// LightTheme and DarkTheme implement Tern's Geist-style chrome palette:
// a clear surface ladder (page → cards/controls → hover → pressed), ink-wash
// hairlines, one blue accent split into a bright mark and a contrast-safe
// fill, and muted semantic colors. Every surface, panel and TSP node reads
// these tokens through s.Palette or the adaptive tokens in tokens.go, so both
// appearances stay consistent without local hex values.
func LightTheme() *ui.Theme {
	t := *ui.LightTheme()
	t.Background = s.Hex("#fbfbfa")
	t.Surface = s.Hex("#f2f2ef")
	t.SurfaceHover = s.Hex("#e8e8e4")
	t.SurfacePressed = s.Hex("#ddddda")
	t.Border = s.RGBA(24, 26, 44, 0.10)
	t.Text = s.Hex("#1b1c20")
	t.TextMuted = s.Hex("#5c5e66")
	t.Accent = s.Hex("#2f63f0")
	t.AccentHover = s.Hex("#2957d3")
	t.AccentPressed = s.Hex("#224bc2")
	t.AccentText = s.Hex("#ffffff")
	t.InactiveAccent = s.Hex("#b3b5bb")
	t.Danger = s.Hex("#c4262e")
	t.Warning = s.Hex("#9a5a00")
	t.Success = s.Hex("#15784b")
	t.Selection = s.RGBA(61, 111, 255, 0.18)
	t.Focus = s.RGBA(61, 111, 255, 0.55)
	t.Scrollbar = s.RGBA(24, 26, 44, 0.22)
	t.BorderStrong = s.RGBA(24, 26, 44, 0.14)
	t.Inverse = s.Hex("#1b1c20")
	t.InverseText = s.Hex("#ffffff")
	return &t
}

func DarkTheme() *ui.Theme {
	t := *ui.DarkTheme()
	// A lifted charcoal ladder instead of pure-black panes: page 121216,
	// cards/controls 1a1a1f, hover 222228, pressed 2a2a31. This keeps Tern's
	// hierarchy readable without turning every card and field into a black hole.
	t.Background = s.Hex("#121216")
	t.Surface = s.Hex("#1a1a1f")
	t.SurfaceHover = s.Hex("#222228")
	t.SurfacePressed = s.Hex("#2a2a31")
	t.Border = s.RGBA(255, 255, 255, 0.10)
	t.Text = s.Hex("#ededed")
	t.TextMuted = s.Hex("#a1a1a1")
	t.Accent = s.Hex("#2a5fe0")
	t.AccentHover = s.Hex("#3f6fe5")
	t.AccentPressed = s.Hex("#557fe9")
	t.AccentText = s.Hex("#ffffff")
	t.InactiveAccent = s.Hex("#55555c")
	t.Danger = s.Hex("#ff7b7f")
	t.Warning = s.Hex("#f5a524")
	t.Success = s.Hex("#3ecf8e")
	t.Selection = s.RGBA(90, 140, 255, 0.24)
	t.Focus = s.RGBA(90, 140, 255, 0.55)
	t.Scrollbar = s.RGBA(255, 255, 255, 0.18)
	t.BorderStrong = s.RGBA(255, 255, 255, 0.15)
	t.Inverse = s.Hex("#ededed")
	t.InverseText = s.Hex("#121216")
	return &t
}
