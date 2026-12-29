// SPDX-License-Identifier: Apache-2.0

// Package theme is the shared visual token layer for Zeta Terminal's native
// MyGo UI. Shell chrome, TSP rendering, panels and browser chrome draw from
// these values so Windows and Linux share one visual scale.
package theme

import s "github.com/egoist/mygo/style"

// Layout, spacing, radius and type tokens. The numeric scale is shared with
// the web surfaces (document/agents/surface/design-tokens.md); the palette in
// app_theme.go stays MyGo's selectable terminal palette. New UI should compose
// these values instead of introducing local constants.
const (
	Hairline = 1

	// Shared spacing ladder (px). The T-shirt aliases below preserve the
	// original call sites.
	Space2  = 2
	Space4  = 4
	Space6  = 6
	Space8  = 8
	Space10 = 10
	Space12 = 12
	Space14 = 14
	Space16 = 16
	Space20 = 20
	Space24 = 24
	Space32 = 32

	SpaceTiny = Space2
	SpaceXS   = Space4
	SpaceSM   = Space8
	SpaceMD   = Space12
	SpaceLG   = Space16
	SpaceXL   = Space24

	// Shared radius ladder: small (r-4) 6, control (r-6) 9, card (r-8) 12,
	// modal (r-10) 16, pill 999.
	RadiusSM   = 6
	RadiusMD   = 9
	RadiusLG   = 12
	RadiusXL   = 16
	RadiusPill = 999

	// Shared type ladder (px).
	FontXS  = 11
	FontSM  = 12
	FontMD  = 14
	FontLG  = 16
	FontXL  = 18
	Font2XL = 22

	LineBody = 1.45
	LineMono = 1.45

	IconXS  = 12
	IconSM  = 14
	IconMD  = 16
	DotSize = 6

	ControlXS = 20
	ControlSM = 24
	ControlMD = 28
	ControlLG = 32

	TabBarHeight     = 40
	ChromeBarHeight  = 42
	BigTabHeight     = 34
	SmallTabHeight   = 24
	ToolbarHeight    = 32
	PaneBarHeight    = 30
	BottomBarHeight  = 48
	RightRailWidth   = 64
	RailButtonWidth  = 60
	RailButtonHeight = 46
	RailFontSize     = 10
	SidebarWidth     = 220
	SidebarMinWidth  = 160
	SidebarMaxWidth  = 420
	SidebarRowHeight = 28
	FileRowHeight    = 24
	SettingsMaxWidth = 760
	SplitMinPane     = 80
	ActiveLine       = 2
)

// Adaptive semantic colors beyond MyGo's base palette. Every pair is made
// once here; packages select a Tone or a named color instead of writing hex
// values inline. The chrome palette and hairlines follow Tern's Geist design
// tokens (MIT; values adapted, no Tern code vendored), so Terminal's native
// shell, TSP surfaces and settings share the same quiet neutral ladder.
var (
	// Chrome layers. The opaque ladder is Tern's bg-1..bg-6: sunken fields,
	// page/sidebar/toolbar, pane, card, raised card and overlay. Hairlines are
	// Tern's l1/l2/l3 ink washes, never a solid gray border.
	SidebarBg    = s.LightDark(s.Hex("#efefec"), s.Hex("#09090b"))                    // bg-2
	ToolbarBg    = s.LightDark(s.Hex("#efefec"), s.Hex("#09090b"))                    // bg-2
	PanelBg      = s.LightDark(s.Hex("#fbfbfa"), s.Hex("#0f0f12"))                    // bg-3
	CardBg       = s.LightDark(s.Hex("#f6f6f5"), s.Hex("#17171a"))                    // bg-4
	OverlayBg    = s.LightDark(s.Hex("#f5f5f4"), s.Hex("#232326"))                    // bg-6
	InsetBg      = s.LightDark(s.Hex("#ededeb"), s.Hex("#070709"))                    // bg-1
	RowActiveBg  = s.LightDark(s.RGBA(24, 26, 44, 0.10), s.RGBA(255, 255, 255, 0.10)) // fill-3
	TabActiveBg  = s.LightDark(s.Hex("#fbfbfa"), s.Hex("#17171a"))                    // bg-3/bg-4
	BorderSubtle = s.LightDark(s.RGBA(24, 26, 44, 0.06), s.RGBA(255, 255, 255, 0.07)) // l1
	ShadowColor  = s.LightDark(s.RGBA(0, 0, 0, 0.12), s.RGBA(0, 0, 0, 0.60))

	// Accent roles mirror Tern's split between a bright mark for rings and
	// borders, a readable ink for text/icons and a contrast-safe fill for
	// white text on primary controls.
	AccentMark        = s.LightDark(s.Hex("#3d6fff"), s.Hex("#5a8cff"))
	AccentInk         = s.LightDark(s.Hex("#2448c4"), s.Hex("#9dbcff"))
	AccentFill        = s.LightDark(s.Hex("#2f63f0"), s.Hex("#2a5fe0"))
	AccentFillHover   = s.LightDark(s.Hex("#2957d3"), s.Hex("#3f6fe5"))
	AccentFillPressed = s.LightDark(s.Hex("#224bc2"), s.Hex("#557fe9"))
	AccentTint        = s.LightDark(s.RGBA(61, 111, 255, 0.10), s.RGBA(90, 140, 255, 0.12))
	AccentTintStrong  = s.LightDark(s.RGBA(61, 111, 255, 0.16), s.RGBA(90, 140, 255, 0.20))
	AccentBorder      = s.LightDark(s.RGBA(61, 111, 255, 0.30), s.RGBA(90, 140, 255, 0.32))
	AccentRing        = s.LightDark(s.RGBA(61, 111, 255, 0.55), s.RGBA(90, 140, 255, 0.55))
	DangerFill        = s.LightDark(s.Hex("#bf3038"), s.Hex("#b52c35"))

	SmallTabActiveBg   = AccentTintStrong
	SmallTabActiveText = AccentInk

	ColorInfo    = AccentInk
	ColorPending = s.LightDark(s.Hex("#7540bd"), s.Hex("#a86af4"))
	ColorUser    = s.LightDark(s.Hex("#a63a1d"), s.Hex("#ff9a73"))

	BgInfo    = AccentTint
	BgSuccess = s.LightDark(s.RGBA(47, 174, 116, 0.10), s.RGBA(62, 207, 142, 0.12))
	BgWarning = s.LightDark(s.RGBA(217, 138, 11, 0.10), s.RGBA(245, 165, 36, 0.12))
	BgError   = s.LightDark(s.RGBA(229, 72, 77, 0.10), s.RGBA(255, 97, 102, 0.12))
	BgPending = s.LightDark(s.RGBA(168, 106, 244, 0.10), s.RGBA(168, 106, 244, 0.12))
	BgUser    = AccentTint

	BgAdd   = s.LightDark(s.RGBA(47, 174, 116, 0.10), s.RGBA(62, 207, 142, 0.12))
	TextAdd = s.LightDark(s.Hex("#15784b"), s.Hex("#3ecf8e"))
	BgDel   = s.LightDark(s.RGBA(229, 72, 77, 0.10), s.RGBA(255, 97, 102, 0.12))
	TextDel = s.LightDark(s.Hex("#c4262e"), s.Hex("#ff7b7f"))

	CodeBg     = s.LightDark(s.Hex("#ededeb"), s.Hex("#0d0d11"))
	CodeBorder = s.LightDark(s.RGBA(24, 26, 44, 0.06), s.RGBA(255, 255, 255, 0.07))

	// CardShadow and OverlayShadow keep Tern's light contact shadow under
	// cards and a deeper drop under floating dialogs.
	CardShadow    = s.BoxShadow{Y: 1, Blur: 2, Color: ShadowColor}
	OverlayShadow = s.BoxShadow{Y: 10, Blur: 24, Color: ShadowColor}

	// AnsiColors follows the Tern terminal palette: Light+ for the light
	// appearance and Dark+ for the dark appearance, matching default-light and
	// default-dark in termthemes.json so TSP and native terminal agree.
	AnsiColors = [16]s.Color{
		s.LightDark(s.Hex("#1f2126"), s.Hex("#50525a")), // black
		s.LightDark(s.Hex("#cf3a3f"), s.Hex("#ff6166")), // red
		s.LightDark(s.Hex("#1d8a5a"), s.Hex("#3ecf8e")), // green
		s.LightDark(s.Hex("#a86a00"), s.Hex("#f5b13d")), // yellow
		s.LightDark(s.Hex("#2f5fe0"), s.Hex("#5b8dff")), // blue
		s.LightDark(s.Hex("#8a4fd8"), s.Hex("#b98cff")), // magenta
		s.LightDark(s.Hex("#0f7f93"), s.Hex("#35c7e6")), // cyan
		s.LightDark(s.Hex("#6f727b"), s.Hex("#c9cad0")), // white
		s.LightDark(s.Hex("#80838c"), s.Hex("#7a7c85")), // bright black
		s.LightDark(s.Hex("#e5484d"), s.Hex("#ff8a8e")), // bright red
		s.LightDark(s.Hex("#2fae74"), s.Hex("#6fe3b0")), // bright green
		s.LightDark(s.Hex("#c98a0b"), s.Hex("#ffd27a")), // bright yellow
		s.LightDark(s.Hex("#3d6fff"), s.Hex("#8fb6ff")), // bright blue
		s.LightDark(s.Hex("#a86af4"), s.Hex("#d2b3ff")), // bright magenta
		s.LightDark(s.Hex("#16a3c4"), s.Hex("#7fdcf0")), // bright cyan
		s.LightDark(s.Hex("#9ea1a8"), s.Hex("#f7f7f8")), // bright white
	}
)

// Common text and surface attrs built from palette tokens.
var (
	TextMuted   = s.TextColor(s.Palette.TextMuted)
	TextPrimary = s.TextColor(s.Palette.Text)
	TextStrong  = s.Of(s.FontWeight(s.Semibold), s.TextColor(s.Palette.Text))
)

// Tone is the semantic chrome colour shared by shells, badges and TSP nodes.
type Tone string

const (
	ToneNeutral Tone = "neutral"
	ToneAccent  Tone = "accent"
	ToneInfo    Tone = "info"
	ToneSuccess Tone = "success"
	ToneWarning Tone = "warning"
	ToneError   Tone = "error"
	TonePending Tone = "pending"
	ToneMuted   Tone = "muted"
	ToneUser    Tone = "user"
)

// ToneText returns the semantic foreground colour of a tone.
func ToneText(tone Tone) s.Color {
	switch tone {
	case ToneAccent:
		return AccentInk
	case ToneInfo:
		return ColorInfo
	case ToneSuccess:
		return s.Palette.Success
	case ToneWarning:
		return s.Palette.Warning
	case ToneError:
		return s.Palette.Danger
	case TonePending:
		return ColorPending
	case ToneMuted:
		return s.Palette.TextMuted
	case ToneUser:
		return ColorUser
	default:
		return s.Palette.Text
	}
}

// ToneSoftBg returns the subtle tinted background of a tone.
func ToneSoftBg(tone Tone) s.Color {
	switch tone {
	case ToneAccent:
		return AccentTint
	case ToneInfo:
		return BgInfo
	case ToneSuccess:
		return BgSuccess
	case ToneWarning:
		return BgWarning
	case ToneError:
		return BgError
	case TonePending:
		return BgPending
	case ToneUser:
		return BgUser
	default:
		return s.Palette.Surface
	}
}

// ToneBorder returns the border colour matching a tone.
func ToneBorder(tone Tone) s.Color {
	switch tone {
	case ToneAccent:
		return AccentMark
	case ToneInfo:
		return ColorInfo
	case ToneSuccess:
		return s.Palette.Success
	case ToneWarning:
		return s.Palette.Warning
	case ToneError:
		return s.Palette.Danger
	case TonePending:
		return ColorPending
	case ToneUser:
		return ColorUser
	case ToneMuted:
		return s.Palette.Border
	default:
		return s.Palette.Border
	}
}

// StatusTone maps a status string used by tools, agents and cards to a
// semantic chrome tone.
func StatusTone(status string) Tone {
	switch status {
	case "error", "failed", "fail", "blocked":
		return ToneError
	case "running", "pending", "active":
		return TonePending
	case "done", "success", "ok", "ready":
		return ToneSuccess
	case "warning", "warn":
		return ToneWarning
	case "idle", "muted", "dropped":
		return ToneMuted
	default:
		return ToneAccent
	}
}
