// SPDX-License-Identifier: Apache-2.0

package theme

import (
	"strings"

	"github.com/egoist/mygo/ui"
)

// ThemeSettingKey is the window config key for the app appearance
// preference: system (default), light or dark.
const ThemeSettingKey = "window:theme"

// ThemePreference is the window:theme value. The zero value follows the
// system appearance.
type ThemePreference string

const (
	ThemeSystem ThemePreference = "system"
	ThemeLight  ThemePreference = "light"
	ThemeDark   ThemePreference = "dark"
)

// ParseThemePreference maps a config value onto system|light|dark; unset,
// unknown or non-string values follow the system appearance.
func ParseThemePreference(raw any) ThemePreference {
	text, ok := raw.(string)
	if !ok {
		return ThemeSystem
	}
	switch strings.ToLower(strings.TrimSpace(text)) {
	case "light":
		return ThemeLight
	case "dark":
		return ThemeDark
	default:
		return ThemeSystem
	}
}

// ResolveDark resolves the preference against the desktop appearance.
func (p ThemePreference) ResolveDark(systemDark bool) bool {
	switch p {
	case ThemeLight:
		return false
	case ThemeDark:
		return true
	default:
		return systemDark
	}
}

// ApplyWindowTheme applies window:theme to a MyGo context. Explicit light or
// dark pins the window theme; system restores following the desktop's
// appearance with the Zeta light/dark themes.
func ApplyWindowTheme(c *ui.Context, raw any) ThemePreference {
	preference := ParseThemePreference(raw)
	if c == nil {
		return preference
	}
	switch preference {
	case ThemeLight:
		c.SetTheme(LightTheme())
	case ThemeDark:
		c.SetTheme(DarkTheme())
	default:
		c.SetThemes(LightTheme(), DarkTheme())
	}
	return preference
}
