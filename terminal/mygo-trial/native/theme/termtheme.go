// SPDX-License-Identifier: Apache-2.0

package theme

import (
	"fmt"
	"strings"
)

// TermTheme mirrors one entry of wconfig.TermThemeType (the termthemes JSON
// map returned by getfullconfig). The native terminal and TSP ANSI palette
// both resolve through it so a selected theme applies to the terminal grid
// and to ANSI-colored TSP output alike.
type TermTheme struct {
	DisplayName         string  `json:"display:name"`
	DisplayOrder        float64 `json:"display:order"`
	Black               string  `json:"black"`
	Red                 string  `json:"red"`
	Green               string  `json:"green"`
	Yellow              string  `json:"yellow"`
	Blue                string  `json:"blue"`
	Magenta             string  `json:"magenta"`
	Cyan                string  `json:"cyan"`
	White               string  `json:"white"`
	BrightBlack         string  `json:"brightBlack"`
	BrightRed           string  `json:"brightRed"`
	BrightGreen         string  `json:"brightGreen"`
	BrightYellow        string  `json:"brightYellow"`
	BrightBlue          string  `json:"brightBlue"`
	BrightMagenta       string  `json:"brightMagenta"`
	BrightCyan          string  `json:"brightCyan"`
	BrightWhite         string  `json:"brightWhite"`
	Gray                string  `json:"gray"`
	CmdText             string  `json:"cmdtext"`
	Foreground          string  `json:"foreground"`
	SelectionBackground string  `json:"selectionBackground"`
	Background          string  `json:"background"`
	Cursor              string  `json:"cursor"`
}

// DefaultTermThemeName is the auto sentinel: follow the app appearance.
const (
	DefaultTermThemeName      = "default"
	DefaultDarkTermThemeName  = "default-dark"
	DefaultLightTermThemeName = "default-light"
)

// DefaultDarkTermTheme returns the built-in Tern dark palette, matching
// termthemes.json default-dark.
func DefaultDarkTermTheme() TermTheme {
	return TermTheme{
		DisplayName:         "Default Dark",
		DisplayOrder:        1,
		Black:               "#50525a",
		Red:                 "#ff6166",
		Green:               "#3ecf8e",
		Yellow:              "#f5b13d",
		Blue:                "#5b8dff",
		Magenta:             "#b98cff",
		Cyan:                "#35c7e6",
		White:               "#c9cad0",
		BrightBlack:         "#7a7c85",
		BrightRed:           "#ff8a8e",
		BrightGreen:         "#6fe3b0",
		BrightYellow:        "#ffd27a",
		BrightBlue:          "#8fb6ff",
		BrightMagenta:       "#d2b3ff",
		BrightCyan:          "#7fdcf0",
		BrightWhite:         "#f7f7f8",
		Gray:                "#8a8a92",
		CmdText:             "#ededed",
		Foreground:          "#ededed",
		SelectionBackground: "#5a8cff47",
		Background:          "#0f0f12",
		Cursor:              "#ededed",
	}
}

// DefaultLightTermTheme returns the built-in Tern light palette, matching
// termthemes.json default-light.
func DefaultLightTermTheme() TermTheme {
	return TermTheme{
		DisplayName:         "Default Light",
		DisplayOrder:        2,
		Black:               "#1f2126",
		Red:                 "#cf3a3f",
		Green:               "#1d8a5a",
		Yellow:              "#a86a00",
		Blue:                "#2f5fe0",
		Magenta:             "#8a4fd8",
		Cyan:                "#0f7f93",
		White:               "#6f727b",
		BrightBlack:         "#80838c",
		BrightRed:           "#e5484d",
		BrightGreen:         "#2fae74",
		BrightYellow:        "#c98a0b",
		BrightBlue:          "#3d6fff",
		BrightMagenta:       "#a86af4",
		BrightCyan:          "#16a3c4",
		BrightWhite:         "#9ea1a8",
		Gray:                "#6a6c74",
		CmdText:             "#1f2126",
		Foreground:          "#1f2126",
		SelectionBackground: "#3d6fff33",
		Background:          "#fbfbfa",
		Cursor:              "#1f2126",
	}
}

// BuiltinTermThemes returns the built-in terminal theme map used when config
// has not supplied termthemes yet.
func BuiltinTermThemes() map[string]TermTheme {
	return map[string]TermTheme{
		DefaultDarkTermThemeName:  DefaultDarkTermTheme(),
		DefaultLightTermThemeName: DefaultLightTermTheme(),
	}
}

// IsDark reports whether the theme's background is dark, using the same
// WCAG relative luminance heuristic as the web host.
func (t TermTheme) IsDark() bool {
	bg := strings.TrimSpace(t.Background)
	if bg == "" {
		bg = DefaultDarkTermTheme().Background
	}
	bg = strings.TrimPrefix(bg, "#")
	if len(bg) == 3 || len(bg) == 4 {
		bg = string([]byte{bg[0], bg[0], bg[1], bg[1], bg[2], bg[2]})
	}
	if len(bg) < 6 {
		return true
	}
	var r, g, b uint8
	if _, err := fmt.Sscanf(bg[:6], "%02x%02x%02x", &r, &g, &b); err != nil {
		return true
	}
	return (0.2126*float64(r)+0.7152*float64(g)+0.0722*float64(b))/255 < 0.5
}

// ResolveTermTheme picks the active theme name and colors. An empty name,
// "default" or an unknown key follows the app appearance; an explicit theme
// key wins. Built-in defaults stand in when config has no termthemes.
func ResolveTermTheme(themes map[string]TermTheme, name string, dark bool) (string, TermTheme) {
	trimmed := strings.TrimSpace(name)
	if trimmed != "" && trimmed != DefaultTermThemeName {
		if cfg, ok := themes[trimmed]; ok {
			return trimmed, cfg
		}
		switch trimmed {
		case DefaultDarkTermThemeName:
			return trimmed, DefaultDarkTermTheme()
		case DefaultLightTermThemeName:
			return trimmed, DefaultLightTermTheme()
		}
	}
	defaultName := DefaultLightTermThemeName
	defaultCfg := DefaultLightTermTheme()
	if dark {
		defaultName = DefaultDarkTermThemeName
		defaultCfg = DefaultDarkTermTheme()
	}
	if cfg, ok := themes[defaultName]; ok {
		return defaultName, cfg
	}
	return defaultName, defaultCfg
}
