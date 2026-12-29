// SPDX-License-Identifier: Apache-2.0

package theme

import (
	"strings"

	"github.com/egoist/mygo/plugins/glass"
	s "github.com/egoist/mygo/style"
	"github.com/egoist/mygo/ui"
)

// GlassMode is the window:glass setting. Default off: every surface stays
// solid unless the user opts into glass.
type GlassMode string

const (
	// GlassOff is the zero value so an unset setting or RenderOptions field
	// defaults to off.
	GlassOff     GlassMode = ""
	GlassSubtle  GlassMode = "subtle"
	GlassRegular GlassMode = "regular"
)

// GlassSettingKey is the window config key read for the glass mode.
const GlassSettingKey = "window:glass"

// ParseGlassMode maps a config value onto off|subtle|regular; anything else
// (including unset) is off.
func ParseGlassMode(raw any) GlassMode {
	text, ok := raw.(string)
	if !ok {
		return GlassOff
	}
	switch strings.ToLower(strings.TrimSpace(text)) {
	case "subtle":
		return GlassSubtle
	case "regular":
		return GlassRegular
	default:
		return GlassOff
	}
}

// GlassModeFromSettings reads window:glass from the full-config settings map.
func GlassModeFromSettings(settings map[string]any) GlassMode {
	if settings == nil {
		return GlassOff
	}
	return ParseGlassMode(settings[GlassSettingKey])
}

// Enabled reports whether glass is on at all.
func (m GlassMode) Enabled() bool { return m == GlassSubtle || m == GlassRegular }

// GlassComponent selects one row of the per-component glass audit matrix.
type GlassComponent string

const (
	GlassTopbar       GlassComponent = "topbar"
	GlassTabPill      GlassComponent = "tab-pill"
	GlassMenu         GlassComponent = "menu"
	GlassPicker       GlassComponent = "picker"
	GlassModal        GlassComponent = "modal"
	GlassFindBar      GlassComponent = "find-bar"
	GlassPopover      GlassComponent = "popover"
	GlassSmallPill    GlassComponent = "small-pill"
	GlassScrim        GlassComponent = "scrim"
	GlassScrollEdge   GlassComponent = "scroll-edge"
	GlassMediaOverlay GlassComponent = "media-overlay"
)

// GlassRecipe is the material decision for one component in one mode.
type GlassRecipe struct {
	Enabled        bool
	Style          glass.Style
	Clarity        float32
	Radius         float32
	Interactive    bool
	Blur           bool
	BlurRadius     float32
	ScrollEdge     bool
	ScrollEdgeHard bool
}

// GlassRecipeFor returns the audit matrix entry: floating chrome only, never
// terminal content, TSP cards or the open composer.
//
//	component      subtle                     regular
//	topbar         Regular clarity 0.5        Regular clarity 0.25
//	tab pill       Regular clarity 0.5        Regular clarity 0
//	menu           Regular clarity 0.5        Regular clarity 0.25
//	picker/modal   Regular clarity 0.5        Regular clarity 0.25
//	find bar       Regular clarity 0.5        Regular clarity 0.25
//	popover        Regular clarity 0.5        Regular clarity 0.25
//	small pill     Regular clarity 0 (interactive)
//	scrim          Blur 3                     Blur 6
//	scroll edge    soft ScrollEdge            hard ScrollEdge
//	media overlay  Clear clarity 0.5          Clear clarity 0.5
func GlassRecipeFor(mode GlassMode, component GlassComponent) GlassRecipe {
	if !mode.Enabled() {
		return GlassRecipe{}
	}
	subtle := mode == GlassSubtle
	recipe := GlassRecipe{Enabled: true, Style: glass.Regular}
	switch component {
	case GlassTopbar:
		recipe.Radius = RadiusLG
		recipe.Clarity = clarityFor(subtle, 0.25)
	case GlassTabPill:
		recipe.Radius = RadiusMD
		recipe.Clarity = clarityFor(subtle, 0)
		recipe.Interactive = true
	case GlassMenu:
		recipe.Radius = RadiusLG
		recipe.Clarity = clarityFor(subtle, 0.25)
	case GlassPicker, GlassModal:
		recipe.Radius = RadiusXL
		recipe.Clarity = clarityFor(subtle, 0.25)
	case GlassFindBar:
		recipe.Radius = RadiusLG
		recipe.Clarity = clarityFor(subtle, 0.25)
	case GlassPopover:
		recipe.Radius = RadiusLG
		recipe.Clarity = clarityFor(subtle, 0.25)
	case GlassSmallPill:
		recipe.Radius = RadiusPill
		recipe.Clarity = 0
		recipe.Interactive = true
	case GlassScrim:
		recipe.Blur = true
		recipe.BlurRadius = 6
		if subtle {
			recipe.BlurRadius = 3
		}
	case GlassScrollEdge:
		recipe.ScrollEdge = true
		recipe.ScrollEdgeHard = !subtle
	case GlassMediaOverlay:
		recipe.Style = glass.Clear
		recipe.Radius = RadiusLG
		recipe.Clarity = 0.5
	default:
		return GlassRecipe{}
	}
	return recipe
}

func clarityFor(subtle bool, regular float32) float32 {
	if subtle {
		return 0.5
	}
	return regular
}

// MaterialFor builds the MyGo material for a component, or nil when glass is
// off for it. ReduceTransparency, HighContrast and ReduceMotion are honored by
// MyGo's glass materials at paint time.
func MaterialFor(mode GlassMode, component GlassComponent, interactive bool) ui.Material {
	recipe := GlassRecipeFor(mode, component)
	if !recipe.Enabled {
		return nil
	}
	if recipe.ScrollEdge {
		return glass.ScrollEdge{Hard: recipe.ScrollEdgeHard}
	}
	if recipe.Blur {
		return glass.Blur{Radius: recipe.BlurRadius}
	}
	return glass.Glass{
		Style:       recipe.Style,
		Clarity:     recipe.Clarity,
		Interactive: interactive || recipe.Interactive,
	}
}

// ApplyGlass attaches the component's material when the mode enables it.
func ApplyGlass(el ui.Element, mode GlassMode, component GlassComponent, interactive bool) ui.Element {
	if material := MaterialFor(mode, component, interactive); material != nil {
		return el.Material(material)
	}
	return el
}

// GlassRadiusFor returns the corner radius of the component's glass pane.
func GlassRadiusFor(component GlassComponent) float32 {
	return GlassRecipeFor(GlassRegular, component).Radius
}

// AdjacentPillGroup builds a MyGo glass.NewGroup for adjacent small pills
// (tab pills, segmented controls) so they merge into one surface when close.
func AdjacentPillGroup(mode GlassMode, component GlassComponent) *glass.GroupElement {
	recipe := GlassRecipeFor(mode, component)
	if !recipe.Enabled || recipe.Blur || recipe.ScrollEdge {
		return nil
	}
	return glass.NewGroup(glass.Group{
		Style:   recipe.Style,
		Clarity: recipe.Clarity,
		Radius:  recipe.Radius,
		Merge:   12,
	})
}

// GlassTint returns a neutral tint for a glass pane: the theme's overlay hue
// at low alpha, never the brand accent (the single accent exception is a
// primary action painted by its caller).
func GlassTint() s.Color {
	return s.LightDark(s.RGBA(245, 245, 244, 0.55), s.RGBA(35, 35, 38, 0.55))
}

// GlassMenuSurface is the translucent face used for shell menus, whose MyGo
// drawn-menu API has no material hook. TSP menus and popovers use real glass.
func GlassMenuSurface() s.Color {
	return s.LightDark(s.RGBA(245, 245, 244, 0.86), s.RGBA(35, 35, 38, 0.86))
}

// ApplyScrim blurs and dims a modal backdrop when glass is enabled; callers
// keep their plain background color when glass is off.
func ApplyScrim(el ui.Element, mode GlassMode, color s.Color) ui.Element {
	if !mode.Enabled() {
		return el
	}
	return el.Material(glass.ScrollEdge{Hard: true, Background: color})
}
