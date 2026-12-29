// SPDX-License-Identifier: Apache-2.0

package term

import (
	"github.com/egoist/mygo/plugins/terminal"
	s "github.com/egoist/mygo/style"

	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/theme"
)

func parseHexColor(value string, fallback s.Color) s.Color {
	if value == "" {
		return fallback
	}
	parsed, err := s.ParseHex(value)
	if err != nil {
		return fallback
	}
	return parsed
}

// ThemeFromConfig converts a resolved terminal theme config into MyGo's
// terminal theme: 16 ANSI colors, foreground/background, cursor and selection.
func ThemeFromConfig(cfg theme.TermTheme) *terminal.Theme {
	fallback := theme.DefaultDarkTermTheme()
	fg := parseHexColor(cfg.Foreground, s.Hex(fallback.Foreground))
	bg := parseHexColor(cfg.Background, s.Hex(fallback.Background))
	cursor := parseHexColor(cfg.Cursor, fg)
	selection := parseHexColor(cfg.SelectionBackground, fg.Alpha(0.33))
	return &terminal.Theme{
		Foreground: fg,
		Background: bg,
		Cursor:     cursor,
		CursorText: bg,
		Selection:  selection,
		Palette:    AnsiPalette(cfg),
	}
}

// AnsiPalette returns the 16 ANSI colors of a resolved terminal theme. TSP
// ANSI output and the terminal grid share this palette.
func AnsiPalette(cfg theme.TermTheme) [16]s.Color {
	fallback := theme.DefaultDarkTermTheme()
	return [16]s.Color{
		parseHexColor(cfg.Black, s.Hex(fallback.Black)),
		parseHexColor(cfg.Red, s.Hex(fallback.Red)),
		parseHexColor(cfg.Green, s.Hex(fallback.Green)),
		parseHexColor(cfg.Yellow, s.Hex(fallback.Yellow)),
		parseHexColor(cfg.Blue, s.Hex(fallback.Blue)),
		parseHexColor(cfg.Magenta, s.Hex(fallback.Magenta)),
		parseHexColor(cfg.Cyan, s.Hex(fallback.Cyan)),
		parseHexColor(cfg.White, s.Hex(fallback.White)),
		parseHexColor(cfg.BrightBlack, s.Hex(fallback.BrightBlack)),
		parseHexColor(cfg.BrightRed, s.Hex(fallback.BrightRed)),
		parseHexColor(cfg.BrightGreen, s.Hex(fallback.BrightGreen)),
		parseHexColor(cfg.BrightYellow, s.Hex(fallback.BrightYellow)),
		parseHexColor(cfg.BrightBlue, s.Hex(fallback.BrightBlue)),
		parseHexColor(cfg.BrightMagenta, s.Hex(fallback.BrightMagenta)),
		parseHexColor(cfg.BrightCyan, s.Hex(fallback.BrightCyan)),
		parseHexColor(cfg.BrightWhite, s.Hex(fallback.BrightWhite)),
	}
}

// ThemeBackground returns the terminal's background with pane transparency
// applied once (0..1, where 1 is fully transparent). The block container
// paints this behind a Transparent terminal view.
func ThemeBackground(cfg theme.TermTheme, transparency float64) s.Color {
	fallback := theme.DefaultDarkTermTheme()
	bg := parseHexColor(cfg.Background, s.Hex(fallback.Background))
	if transparency <= 0 {
		return bg
	}
	if transparency >= 1 {
		return bg.Alpha(0)
	}
	return bg.Alpha(float32(1 - transparency))
}
