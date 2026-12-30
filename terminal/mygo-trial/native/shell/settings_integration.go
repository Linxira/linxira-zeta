// SPDX-License-Identifier: Apache-2.0

package shell

import (
	"context"
	"encoding/json"
	"runtime"
	"strconv"
	"strings"
	"time"

	"github.com/egoist/mygo"
	s "github.com/egoist/mygo/style"
	"github.com/egoist/mygo/ui"

	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/i18n"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/sound"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/theme"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/wavesrv"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/widgets"
)

const settingsDialogStateKey = "__settings_dialog__"

type settingValueKind int

const (
	settingKindString settingValueKind = iota
	settingKindBool
	settingKindNumber
	settingKindList
)

type fullConfigReply struct {
	Settings  map[string]any `json:"settings"`
	Version   string         `json:"version"`
	BuildTime string         `json:"buildtime"`
}

type settingOptionSpec struct {
	Value string
	Label i18n.Key
}

type settingSpec struct {
	Key         string
	Section     string
	Label       i18n.Key
	Description i18n.Key
	Kind        settingValueKind
	Default     string
	Options     []settingOptionSpec
	// DisabledOptions are accepted enum values that stay visible but cannot
	// be selected in this build (window:layout Floating and Dock).
	DisabledOptions []settingOptionSpec
	ReservedNote    i18n.Key
	// Invert displays a bool as the opposite of the stored value (e.g.
	// "Inline images" while wavesrv stores term:disableinlineimages).
	Invert   bool
	IsNumber bool
	// Min and Max bound numeric specs when Max > Min. Out-of-range values
	// are rejected when saving; terminal resolution also falls back to
	// MyGo defaults for untrusted configuration values.
	Min float64
	Max float64
	// DisabledByKey/DisabledByValue keep a dependent control disabled until
	// another setting holds the required display value (for example the
	// plugins:updatecheck/disabled/grants fields require plugins:enabled).
	DisabledByKey   string
	DisabledByValue string
	// HostOnly marks settings consumed by the web/Electron host or backend
	// with no direct effect in the native MyGo shell. The sheet keeps them for
	// parity with settings.json and marks them clearly instead of pretending
	// they work here.
	HostOnly bool
}

var settingsKnownSpecs = []settingSpec{
	{
		Key: "app:language", Section: "general",
		Label: i18n.SettingsLanguage, Description: i18n.SettingsLanguageDescription,
		Kind: settingKindString, Default: i18n.LocaleEnglish,
		Options: []settingOptionSpec{
			{Value: i18n.LocaleEnglish, Label: i18n.SettingsLanguageEn},
			{Value: i18n.LocaleChinese, Label: i18n.SettingsLanguageZh},
		},
	},
	{
		Key: "app:defaultnewblock", Section: "general",
		Label: i18n.SettingsDefaultNewBlock, Description: i18n.SettingsDefaultNewBlockDesc,
		Kind: settingKindString, Default: "term",
		Options: []settingOptionSpec{
			{Value: "term", Label: i18n.SettingsDefaultNewBlockTerminal},
			{Value: "web", Label: i18n.SettingsDefaultNewBlockBrowser},
			{Value: "preview", Label: i18n.SettingsDefaultNewBlockPreview},
		},
	},
	{
		Key: "app:addmenuhoverdelay", Section: "general",
		Label: i18n.SettingsAddMenuDelay, Description: i18n.SettingsAddMenuDelayDesc,
		Kind: settingKindNumber, Default: "800", IsNumber: true, Min: 0, Max: 5000,
	},
	{
		Key: "app:tabresourcehoverdelay", Section: "general",
		Label: i18n.SettingsTabResourceHoverDelay, Description: i18n.SettingsTabResourceHoverDesc,
		Kind: settingKindNumber, Default: "2000", IsNumber: true, Min: 2000, Max: 15000,
	},
	{
		Key: "app:tabresourceprocesslimit", Section: "general",
		Label: i18n.SettingsTabResourceProcLimit, Description: i18n.SettingsTabResourceProcDesc,
		Kind: settingKindNumber, Default: "0", IsNumber: true, Min: 0, Max: 1000,
	},
	{
		Key: "app:tabresourcecpualert", Section: "general",
		Label: i18n.SettingsTabResourceCPUAlert, Description: i18n.SettingsTabResourceCPUDesc,
		Kind: settingKindNumber, Default: "0", IsNumber: true, Min: 0, Max: 100,
	},
	{
		Key: "app:tabresourcememalertmb", Section: "general",
		Label: i18n.SettingsTabResourceMemAlert, Description: i18n.SettingsTabResourceMemDesc,
		Kind: settingKindNumber, Default: "0", IsNumber: true, Min: 0, Max: 1048576,
	},
	{
		Key: "window:reducedmotion", Section: "general",
		Label: i18n.SettingsReduceMotion, Description: i18n.SettingsReduceMotionDesc,
		Kind: settingKindBool, Default: "false",
	},
	{
		Key: layoutSettingKey, Section: "general",
		Label: i18n.SettingsWindowLayout, Description: i18n.SettingsWindowLayoutDesc,
		Kind: settingKindString, Default: layoutTiled,
		Options: []settingOptionSpec{
			{Value: layoutTiled, Label: i18n.SettingsWindowLayoutTiled},
			{Value: layoutSidebar, Label: i18n.SettingsWindowLayoutSidebar},
			{Value: layoutStudio, Label: i18n.SettingsWindowLayoutStudio},
		},
		DisabledOptions: []settingOptionSpec{
			{Value: layoutFloating, Label: i18n.SettingsWindowLayoutFloating},
			{Value: layoutDock, Label: i18n.SettingsWindowLayoutDock},
		},
		ReservedNote: i18n.SettingsWindowLayoutReserved,
	},
	{
		Key: "term:localshellpath", Section: "terminal",
		Label: i18n.SettingsShellPath, Description: i18n.SettingsShellPathDesc,
		Kind: settingKindString, Default: "",
	},
	{
		Key: "term:fontfamily", Section: "terminal",
		Label: i18n.SettingsFontFamily, Description: i18n.SettingsFontFamilyDesc,
		Kind: settingKindString, Default: "",
	},
	{
		Key: "term:fontsize", Section: "terminal",
		Label: i18n.SettingsFontSize, Description: i18n.SettingsFontSizeDesc,
		Kind: settingKindNumber, Default: "12", IsNumber: true,
		Min: minTermFontSize, Max: maxTermFontSize,
	},
	{
		Key: "term:scrollback", Section: "terminal",
		Label: i18n.SettingsScrollback, Description: i18n.SettingsScrollbackDesc,
		Kind: settingKindNumber, Default: "2000", IsNumber: true,
	},
	{
		Key: "term:copyonselect", Section: "terminal",
		Label: i18n.SettingsCopyOnSelect, Description: i18n.SettingsCopyOnSelectDesc,
		Kind: settingKindBool, Default: "false",
	},
	{
		Key: "term:shiftenternewline", Section: "terminal",
		Label: i18n.SettingsShiftEnterNewline, Description: i18n.SettingsShiftEnterNewlineDesc,
		Kind: settingKindBool, Default: "true",
	},
	{
		Key: "term:disableinlineimages", Section: "terminal",
		Label: i18n.SettingsInlineImages, Description: i18n.SettingsInlineImagesDesc,
		Kind: settingKindBool, Default: "false", Invert: true,
	},
	{
		Key: "term:durable", Section: "terminal",
		Label: i18n.SettingsDurableTerminal, Description: i18n.SettingsDurableTerminalDesc,
		Kind: settingKindBool, Default: "false",
	},
	{
		Key: "app:ctrlvpaste", Section: "terminal",
		Label: i18n.SettingsCtrlVPaste, Description: i18n.SettingsCtrlVPasteDesc,
		Kind: settingKindBool, Default: "false",
	},
	{
		Key: "term:bellsound", Section: "notifications",
		Label: i18n.SettingsBellSound, Description: i18n.SettingsBellSoundDesc,
		Kind: settingKindBool, Default: "false",
	},
	{
		Key: "term:bellindicator", Section: "notifications",
		Label: i18n.SettingsBellIndicator, Description: i18n.SettingsBellIndicatorDesc,
		Kind: settingKindBool, Default: "true",
	},
	{
		Key: "term:desktopnotifications", Section: "notifications",
		Label: i18n.SettingsDesktopNotifications, Description: i18n.SettingsDesktopNotificationsDesc,
		Kind: settingKindBool, Default: "true",
	},
	{
		Key: settingKeyUpdateNotifications, Section: "notifications",
		Label: i18n.SettingsUpdateNotifications, Description: i18n.SettingsUpdateNotificationsDesc,
		Kind: settingKindBool, Default: "true",
	},
	{
		Key: settingKeyNotificationSound, Section: "notifications",
		Label: i18n.SettingsNotificationSound, Description: i18n.SettingsNotificationSoundDesc,
		Kind: settingKindString, Default: notificationSoundPackZeta,
		Options: []settingOptionSpec{
			{Value: notificationSoundPackZeta, Label: i18n.SettingsNotificationSoundZeta},
			{Value: notificationSoundPackNone, Label: i18n.SettingsNotificationSoundNone},
		},
	},
	{
		Key: "term:cursor", Section: "terminal",
		Label: i18n.SettingsCursorShape, Description: i18n.SettingsCursorShapeDesc,
		Kind: settingKindString, Default: "block",
		Options: []settingOptionSpec{
			{Value: "block", Label: i18n.SettingsCursorBlock},
			{Value: "bar", Label: i18n.SettingsCursorBar},
			{Value: "underline", Label: i18n.SettingsCursorUnderline},
		},
	},
	{
		Key: "term:cursorblink", Section: "terminal",
		Label: i18n.SettingsCursorBlink, Description: i18n.SettingsCursorBlinkDesc,
		Kind: settingKindBool, Default: "false",
	},
	{
		Key: "term:trimtrailingwhitespace", Section: "terminal", HostOnly: true,
		Label: i18n.SettingsTrimTrailingWhitespace, Description: i18n.SettingsTrimTrailingWhitespaceDesc,
		Kind: settingKindBool, Default: "true",
	},
	{
		Key: "web:defaulturl", Section: "browser",
		Label: i18n.SettingsBrowserHome, Description: i18n.SettingsBrowserHomeDesc,
		Kind: settingKindString, Default: "https://github.com/Linxira-OS/linxira-zeta",
	},
	{
		Key: "web:defaultsearch", Section: "browser",
		Label: i18n.SettingsBrowserSearch, Description: i18n.SettingsBrowserSearchDesc,
		Kind: settingKindString, Default: "https://www.google.com/search?q={query}",
	},
	{
		Key: "agent:renderer", Section: "agent",
		Label: i18n.SettingsAgentRenderer, Description: i18n.SettingsAgentRendererDesc,
		Kind: settingKindString, Default: "tui",
		Options: []settingOptionSpec{
			{Value: "tui", Label: i18n.SettingsAgentRendererTui},
			{Value: "tsp", Label: i18n.SettingsAgentRendererTsp},
		},
	},
	{
		Key: "app:tabbar", Section: "general", HostOnly: true,
		Label: i18n.SettingsTabBar, Description: i18n.SettingsTabBarDesc,
		Kind: settingKindString, Default: "top",
		Options: []settingOptionSpec{
			{Value: "top", Label: i18n.SettingsTabBarTop},
			{Value: "left", Label: i18n.SettingsTabBarLeft},
		},
	},
	{
		Key: "app:focusfollowscursor", Section: "general", HostOnly: true,
		Label: i18n.SettingsFocusFollowsCursor, Description: i18n.SettingsFocusFollowsDesc,
		Kind: settingKindString, Default: "off",
		Options: []settingOptionSpec{
			{Value: "off", Label: i18n.SettingsFocusOff},
			{Value: "on", Label: i18n.SettingsFocusOn},
			{Value: "term", Label: i18n.SettingsFocusTerm},
		},
	},
	{
		Key: "app:confirmquit", Section: "general", HostOnly: true,
		Label: i18n.SettingsConfirmQuit, Description: i18n.SettingsConfirmQuitDesc,
		Kind: settingKindBool, Default: "true",
	},
	{
		Key: "app:hideaibutton", Section: "general", HostOnly: true,
		Label: i18n.SettingsHideAiButton, Description: i18n.SettingsHideAiButtonDesc,
		Kind: settingKindBool, Default: "true",
	},
	{
		Key: "preview:showhiddenfiles", Section: "general", HostOnly: true,
		Label: i18n.SettingsPreviewShowHidden, Description: i18n.SettingsPreviewShowHiddenDesc,
		Kind: settingKindBool, Default: "true",
	},
	{
		Key: "preview:defaultsort", Section: "general", HostOnly: true,
		Label: i18n.SettingsPreviewSort, Description: i18n.SettingsPreviewSortDesc,
		Kind: settingKindString, Default: "name",
		Options: []settingOptionSpec{
			{Value: "name", Label: i18n.SettingsSortName},
			{Value: "modtime", Label: i18n.SettingsSortModTime},
		},
	},
	{
		Key: "web:openlinksinternally", Section: "browser", HostOnly: true,
		Label: i18n.SettingsWebOpenInternal, Description: i18n.SettingsWebOpenInternalDesc,
		Kind: settingKindBool, Default: "false",
	},
	{
		Key: "window:theme", Section: "appearance",
		Label: i18n.SettingsWindowTheme, Description: i18n.SettingsWindowThemeDesc,
		Kind: settingKindString, Default: "system",
		Options: []settingOptionSpec{
			{Value: "system", Label: i18n.SettingsThemeSystem},
			{Value: "light", Label: i18n.SettingsThemeLight},
			{Value: "dark", Label: i18n.SettingsThemeDark},
		},
	},
	{
		Key: "window:glass", Section: "appearance",
		Label: i18n.SettingsGlass, Description: i18n.SettingsGlassDesc,
		Kind: settingKindString, Default: "off",
		Options: []settingOptionSpec{
			{Value: "off", Label: i18n.SettingsGlassOff},
			{Value: "subtle", Label: i18n.SettingsGlassSubtle},
			{Value: "regular", Label: i18n.SettingsGlassRegular},
		},
	},
	{
		Key: "window:transparent", Section: "appearance", HostOnly: true,
		Label: i18n.SettingsWindowTransparent, Description: i18n.SettingsWindowTransparentDesc,
		Kind: settingKindBool, Default: "false",
	},
	{
		Key: "window:blur", Section: "appearance", HostOnly: true,
		Label: i18n.SettingsWindowBlur, Description: i18n.SettingsWindowBlurDesc,
		Kind: settingKindBool, Default: "false",
	},
	{
		Key: "window:opacity", Section: "appearance", HostOnly: true,
		Label: i18n.SettingsWindowOpacity, Description: i18n.SettingsWindowOpacityDesc,
		Kind: settingKindNumber, Default: "0.8", IsNumber: true, Min: 0, Max: 1,
	},
	{
		Key: "window:bgcolor", Section: "appearance", HostOnly: true,
		Label: i18n.SettingsWindowBgColor, Description: i18n.SettingsWindowBgColorDesc,
		Kind: settingKindString, Default: "",
	},
	{
		Key: "term:theme", Section: "appearance",
		Label: i18n.SettingsTermTheme, Description: i18n.SettingsTermThemeDesc,
		Kind: settingKindString, Default: "default",
	},
	{
		Key: "term:transparency", Section: "appearance",
		Label: i18n.SettingsTermTransparency, Description: i18n.SettingsTermTransparencyDesc,
		Kind: settingKindNumber, Default: "0.5", IsNumber: true, Min: 0, Max: 1,
	},
	{
		Key: "term:localshellopts", Section: "terminal",
		Label: i18n.SettingsShellOpts, Description: i18n.SettingsShellOptsDesc,
		Kind: settingKindList, Default: "",
	},
	{
		Key: "term:gitbashpath", Section: "terminal",
		Label: i18n.SettingsGitBashPath, Description: i18n.SettingsGitBashPathDesc,
		Kind: settingKindString, Default: "",
	},
	{
		Key: "term:osc52", Section: "terminal", HostOnly: true,
		Label: i18n.SettingsTermOsc52, Description: i18n.SettingsTermOsc52Desc,
		Kind: settingKindString, Default: "always",
		Options: []settingOptionSpec{
			{Value: "focus", Label: i18n.SettingsOsc52Focus},
			{Value: "always", Label: i18n.SettingsOsc52Always},
		},
	},
	{
		Key: "term:disablewebgl", Section: "terminal", HostOnly: true,
		Label: i18n.SettingsTermDisableWebGl, Description: i18n.SettingsTermDisableWebGlDesc,
		Kind: settingKindBool, Default: "true",
	},
	{
		Key: "term:showsplitbuttons", Section: "terminal", HostOnly: true,
		Label: i18n.SettingsTermSplitButtons, Description: i18n.SettingsTermSplitButtonsDesc,
		Kind: settingKindBool, Default: "false",
	},
	{
		Key: "app:globalhotkey", Section: "keyboard", HostOnly: true,
		Label: i18n.SettingsGlobalHotkey, Description: i18n.SettingsGlobalHotkeyDesc,
		Kind: settingKindString, Default: "",
	},
	{
		Key: "app:disablectrlshiftarrows", Section: "keyboard",
		Label: i18n.SettingsDisableCtrlShiftArrows, Description: i18n.SettingsDisableCtrlShiftArrowsDesc,
		Kind: settingKindBool, Default: "false",
	},
	{
		Key: "app:disablectrlshiftdisplay", Section: "keyboard", HostOnly: true,
		Label: i18n.SettingsDisableCtrlShiftDisplay, Description: i18n.SettingsDisableCtrlShiftDisplayDesc,
		Kind: settingKindBool, Default: "false",
	},
	{
		Key: "term:macoptionismeta", Section: "keyboard", HostOnly: true,
		Label: i18n.SettingsMacOptionIsMeta, Description: i18n.SettingsMacOptionIsMetaDesc,
		Kind: settingKindBool, Default: "false",
	},
	{
		Key: "term:allowbracketedpaste", Section: "keyboard", HostOnly: true,
		Label: i18n.SettingsAllowBracketedPaste, Description: i18n.SettingsAllowBracketedPasteDesc,
		Kind: settingKindBool, Default: "true",
	},
	{
		Key: "plugins:enabled", Section: "extensions", HostOnly: true,
		Label: i18n.SettingsPluginsEnabled, Description: i18n.SettingsPluginsEnabledDesc,
		Kind: settingKindBool, Default: "true",
	},
	{
		Key: "plugins:updatecheck", Section: "extensions", HostOnly: true,
		Label: i18n.SettingsPluginsUpdateCheck, Description: i18n.SettingsPluginsUpdateCheckDesc,
		Kind: settingKindBool, Default: "true",
		DisabledByKey: "plugins:enabled", DisabledByValue: "true",
	},
	{
		Key: "plugins:disabled", Section: "extensions", HostOnly: true,
		Label: i18n.SettingsPluginsDisabled, Description: i18n.SettingsPluginsDisabledDesc,
		Kind: settingKindList, Default: "",
		DisabledByKey: "plugins:enabled", DisabledByValue: "true",
	},
	{
		Key: "plugins:grants", Section: "extensions", HostOnly: true,
		Label: i18n.SettingsPluginsGrants, Description: i18n.SettingsPluginsGrantsDesc,
		Kind: settingKindList, Default: "",
		DisabledByKey: "plugins:enabled", DisabledByValue: "true",
	},
	{
		Key: "tsp:native", Section: "tsp", HostOnly: true,
		Label: i18n.SettingsTspNative, Description: i18n.SettingsTspNativeDesc,
		Kind: settingKindBool, Default: "true",
	},
	{
		Key: "tsp:foldwork", Section: "tsp", HostOnly: true,
		Label: i18n.SettingsTspFoldWork, Description: i18n.SettingsTspFoldWorkDesc,
		Kind: settingKindBool, Default: "true",
	},
	{
		Key: "tsp:foldfinished", Section: "tsp", HostOnly: true,
		Label: i18n.SettingsTspFoldFinished, Description: i18n.SettingsTspFoldFinishedDesc,
		Kind: settingKindBool, Default: "false",
	},
	{
		Key: "tsp:foldthinking", Section: "tsp", HostOnly: true,
		Label: i18n.SettingsTspFoldThinking, Description: i18n.SettingsTspFoldThinkingDesc,
		Kind: settingKindBool, Default: "false",
	},
	{
		Key: "tsp:wrap", Section: "tsp", HostOnly: true,
		Label: i18n.SettingsTspWrap, Description: i18n.SettingsTspWrapDesc,
		Kind: settingKindString, Default: "word",
		Options: []settingOptionSpec{
			{Value: "word", Label: i18n.SettingsWrapWord},
			{Value: "char", Label: i18n.SettingsWrapChar},
			{Value: "none", Label: i18n.SettingsWrapNone},
		},
	},
	{
		Key: "tsp:chatstyle", Section: "tsp", HostOnly: true,
		Label: i18n.SettingsTspChatStyle, Description: i18n.SettingsTspChatStyleDesc,
		Kind: settingKindString, Default: "reader",
		Options: []settingOptionSpec{
			{Value: "reader", Label: i18n.SettingsChatReader},
			{Value: "spine", Label: i18n.SettingsChatSpine},
			{Value: "console", Label: i18n.SettingsChatConsole},
		},
	},
	{
		Key: "tsp:diffstyle", Section: "tsp", HostOnly: true,
		Label: i18n.SettingsTspDiffStyle, Description: i18n.SettingsTspDiffStyleDesc,
		Kind: settingKindString, Default: "inline",
		Options: []settingOptionSpec{
			{Value: "inline", Label: i18n.SettingsDiffInline},
			{Value: "split", Label: i18n.SettingsDiffSplit},
		},
	},
	{
		Key: "tsp:thoughtlines", Section: "tsp", HostOnly: true,
		Label: i18n.SettingsTspThoughtLines, Description: i18n.SettingsTspThoughtLinesDesc,
		Kind: settingKindBool, Default: "true",
	},
	{
		Key: "tsp:contextbar", Section: "tsp", HostOnly: true,
		Label: i18n.SettingsTspContextBar, Description: i18n.SettingsTspContextBarDesc,
		Kind: settingKindBool, Default: "true",
	},
	{
		Key: "window:disablehardwareacceleration", Section: "advanced", HostOnly: true,
		Label: i18n.SettingsHardwareAcceleration, Description: i18n.SettingsHardwareAccelerationDesc,
		Kind: settingKindBool, Default: "false",
	},
	{
		Key: "window:maxtabcachesize", Section: "advanced", HostOnly: true,
		Label: i18n.SettingsMaxTabCacheSize, Description: i18n.SettingsMaxTabCacheSizeDesc,
		Kind: settingKindNumber, Default: "10", IsNumber: true, Min: 0, Max: 100,
	},
	{
		Key: "window:tilegapsize", Section: "advanced", HostOnly: true,
		Label: i18n.SettingsTileGapSize, Description: i18n.SettingsTileGapSizeDesc,
		Kind: settingKindNumber, Default: "3", IsNumber: true, Min: 0, Max: 32,
	},
	{
		Key: "window:magnifiedblockopacity", Section: "advanced", HostOnly: true,
		Label: i18n.SettingsMagnifiedOpacity, Description: i18n.SettingsMagnifiedOpacityDesc,
		Kind: settingKindNumber, Default: "0.6", IsNumber: true, Min: 0, Max: 1,
	},
	{
		Key: "window:magnifiedblocksize", Section: "advanced", HostOnly: true,
		Label: i18n.SettingsMagnifiedSize, Description: i18n.SettingsMagnifiedSizeDesc,
		Kind: settingKindNumber, Default: "0.95", IsNumber: true, Min: 0.5, Max: 1,
	},
	{
		Key: "window:magnifiedblockblurprimarypx", Section: "advanced", HostOnly: true,
		Label: i18n.SettingsMagnifiedBlurPrimary, Description: i18n.SettingsMagnifiedBlurPrimaryDesc,
		Kind: settingKindNumber, Default: "10", IsNumber: true, Min: 0, Max: 100,
	},
	{
		Key: "window:magnifiedblockblursecondarypx", Section: "advanced", HostOnly: true,
		Label: i18n.SettingsMagnifiedBlurSecondary, Description: i18n.SettingsMagnifiedBlurSecondaryDesc,
		Kind: settingKindNumber, Default: "2", IsNumber: true, Min: 0, Max: 100,
	},
	{
		Key: "window:fullscreenonlaunch", Section: "advanced", HostOnly: true,
		Label: i18n.SettingsFullscreenOnLaunch, Description: i18n.SettingsFullscreenOnLaunchDesc,
		Kind: settingKindBool, Default: "false",
	},
	{
		Key: "window:showmenubar", Section: "advanced", HostOnly: true,
		Label: i18n.SettingsShowMenuBar, Description: i18n.SettingsShowMenuBarDesc,
		Kind: settingKindBool, Default: "false",
	},
	{
		Key: "window:nativetitlebar", Section: "advanced", HostOnly: true,
		Label: i18n.SettingsNativeTitleBar, Description: i18n.SettingsNativeTitleBarDesc,
		Kind: settingKindBool, Default: "true",
	},
	{
		Key: "window:confirmclose", Section: "advanced", HostOnly: true,
		Label: i18n.SettingsConfirmWindowClose, Description: i18n.SettingsConfirmWindowCloseDesc,
		Kind: settingKindBool, Default: "true",
	},
	{
		Key: "window:savelastwindow", Section: "advanced", HostOnly: true,
		Label: i18n.SettingsSaveLastWindow, Description: i18n.SettingsSaveLastWindowDesc,
		Kind: settingKindBool, Default: "true",
	},
	{
		Key: "debug:webglstatus", Section: "advanced", HostOnly: true,
		Label: i18n.SettingsDebugWebGl, Description: i18n.SettingsDebugWebGlDesc,
		Kind: settingKindBool, Default: "false",
	},
	{
		Key: "autoupdate:enabled", Section: "advanced", HostOnly: true,
		Label: i18n.SettingsAutoUpdate, Description: i18n.SettingsAutoUpdateDesc,
		Kind: settingKindBool, Default: "false",
	},
	{
		Key: "autoupdate:channel", Section: "advanced", HostOnly: true,
		Label: i18n.SettingsAutoUpdateChannel, Description: i18n.SettingsAutoUpdateChannelDesc,
		Kind: settingKindString, Default: "latest",
	},
	{
		Key: "telemetry:enabled", Section: "advanced", HostOnly: true,
		Label: i18n.SettingsTelemetry, Description: i18n.SettingsTelemetryDesc,
		Kind: settingKindBool, Default: "false",
	},
}

var settingsSpecByKey = func() map[string]settingSpec {
	out := make(map[string]settingSpec, len(settingsKnownSpecs))
	for _, spec := range settingsKnownSpecs {
		out[spec.Key] = spec
	}
	return out
}()

// settingDisabled reports whether a dependent control is gated off by
// another setting's current display value.
func settingDisabled(st *settingsState, spec settingSpec) bool {
	if st == nil || spec.DisabledByKey == "" {
		return false
	}
	parent, ok := settingsSpecByKey[spec.DisabledByKey]
	if !ok {
		return false
	}
	return st.currentValue(parent) != spec.DisabledByValue
}

type settingsNavItem struct {
	ID      string
	Label   i18n.Key
	Section string
}

var (
	settingsTerminalNav = []settingsNavItem{
		{ID: "terminal-general", Label: i18n.SettingsNavTerminalGeneral, Section: "general"},
		{ID: "terminal-appearance", Label: i18n.SettingsNavAppearance, Section: "appearance"},
		{ID: "terminal-terminal", Label: i18n.SettingsNavTerminalTerminal, Section: "terminal"},
		{ID: "terminal-notifications", Label: i18n.SettingsNavNotifications, Section: "notifications"},
		{ID: "terminal-keyboard", Label: i18n.SettingsNavKeyboard, Section: "keyboard"},
		{ID: "terminal-extensions", Label: i18n.SettingsNavExtensions, Section: "extensions"},
		{ID: "terminal-tsp", Label: i18n.SettingsNavTsp, Section: "tsp"},
		{ID: "terminal-browser", Label: i18n.SettingsNavTerminalBrowser, Section: "browser"},
		{ID: "terminal-advanced", Label: i18n.SettingsNavAdvanced, Section: "advanced"},
	}
	settingsZetaNav = []settingsNavItem{
		{ID: "zeta-agent", Label: i18n.SettingsNavZetaAgent, Section: "agent"},
		{ID: "zeta-models", Label: i18n.SettingsNavZetaModels, Section: "models"},
	}
	settingsZetaCoreNav = []settingsNavItem{
		{ID: "zeta-server", Label: i18n.SettingsNavZetaServer, Section: zetaSectionServer},
		{ID: "zeta-2fa", Label: i18n.SettingsNavZeta2FA, Section: zetaSection2FA},
		{ID: "zeta-channels", Label: i18n.SettingsNavZetaChannels, Section: zetaSectionChannels},
	}
	settingsManageNav = []settingsNavItem{
		{ID: "manage-versions", Label: i18n.SettingsNavVersionManager, Section: "versions"},
		{ID: "manage-agents", Label: i18n.SettingsNavZetaAgents, Section: "agents"},
	}
)

type settingsState struct {
	loading    bool
	err        string
	saveErr    string
	saveNotice string
	settings   map[string]any
	locale     string

	values      map[string]*ui.Signal[string]
	bools       map[string]*ui.Signal[bool]
	initial     map[string]string
	resetKeys   map[string]bool
	dirty       *ui.Signal[bool]
	query       *ui.Signal[string]
	section     *ui.Signal[string]
	autostart   *ui.Signal[bool]
	closeToTray *ui.Signal[bool]

	agentLoading bool
	agentLoaded  bool
	agentTab     *ui.Signal[string]
	modelsText   *ui.Signal[string]
	modelsBase   string
	modelsExists bool
	envExists    bool
	env          *envFile
	agentRows    []*agentEnvRow
	newEnvKey    *ui.Signal[string]
	newEnvValue  *ui.Signal[string]
	modelsDirty  *ui.Signal[bool]
	envDirty     *ui.Signal[bool]
	agentErr     string
	agentNotice  string
	modelsPath   string
	envPath      string

	versions *versionManagerState
	agents   *agentsSettingsState
	zetaCore *zetaCoreSettingsState

	// contentScroll is the persistent settings body scroll container; keeping
	// it outside the settingsRev Dynamic preserves the scroll offset across
	// refresh/check-update re-renders.
	contentScroll ui.Element
	scrollState   *ui.ScrollState
	saving        bool
	noticeRev     *ui.Signal[int]
}

func newSettingsState() *settingsState {
	return &settingsState{
		loading:     true,
		values:      make(map[string]*ui.Signal[string]),
		bools:       make(map[string]*ui.Signal[bool]),
		initial:     make(map[string]string),
		resetKeys:   make(map[string]bool),
		dirty:       ui.NewSignal(false),
		query:       ui.NewSignal(""),
		section:     ui.NewSignal("terminal-general"),
		autostart:   ui.NewSignal(false),
		closeToTray: ui.NewSignal(true),
		agentTab:    ui.NewSignal(agentConfigTabModels),
		modelsText:  ui.NewSignal(""),
		newEnvKey:   ui.NewSignal(""),
		newEnvValue: ui.NewSignal(""),
		modelsDirty: ui.NewSignal(false),
		envDirty:    ui.NewSignal(false),
		scrollState: ui.NewScrollState(),
		noticeRev:   ui.NewSignal(0),
		versions:    newVersionManagerState(),
		agents:      newAgentsSettingsState(),
		zetaCore:    newZetaCoreSettingsState(),
	}
}

func (a *App) ensureSettingsState(key string) *settingsState {
	if a.settingsStates == nil {
		a.settingsStates = make(map[string]*settingsState)
	}
	if st := a.settingsStates[key]; st != nil {
		return st
	}
	st := newSettingsState()
	a.settingsStates[key] = st
	go a.loadSettings(key, st)
	return st
}

// renderSettingsBlock keeps old waveconfig blocks useful: settings now lives
// in the unified in-window sheet rather than a pane block.
func (a *App) renderSettingsBlock(snap *wavesrv.Snapshot, block *wavesrv.Block) {
	title := a.blockTitleText(snap, block.OID)
	ui.Column().Style(blockStyle).Children(func() {
		a.blockPageHeader(block, title, "")
		widgets.EmptyState(a.t(i18n.SettingsBlockMovedTitle), a.t(i18n.SettingsBlockMovedDesc))
		ui.Row().Style(s.Width(s.Fill), s.Justify(s.Center), s.Padding(0, 0, theme.SpaceXL, 0)).Children(func() {
			widgets.PrimaryButton(a.t(i18n.SettingsOpen), a.openSettings)
		})
	})
}

func (a *App) loadSettings(_ string, st *settingsState) {
	if a.Client == nil {
		a.post(func() {
			st.loading = false
			st.err = a.t(i18n.SettingsRPCNotReady)
			a.bumpSettingsRev()
		})
		return
	}
	var rpc *wavesrv.RPC
	for range 50 {
		rpc = a.rpcClient()
		if rpc != nil {
			break
		}
		time.Sleep(100 * time.Millisecond)
	}
	if rpc == nil {
		a.post(func() {
			st.loading = false
			st.err = a.t(i18n.SettingsRPCNotReady)
			a.bumpSettingsRev()
		})
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), 8*time.Second)
	defer cancel()
	reply, err := a.loadFullConfig(ctx, rpc)
	if err != nil {
		a.post(func() {
			st.loading = false
			st.err = err.Error()
			a.bumpSettingsRev()
		})
		return
	}
	a.post(func() {
		st.loading = false
		st.err = ""
		st.saveErr = ""
		a.applyFullConfig(reply.Settings, reply.Version, reply.BuildTime)
		st.settings = cloneSettingsMap(reply.Settings)
		st.initSignals()
		a.syncNativeSettingsSignals(st)
		a.bumpSettingsRev()
	})
}

func cloneSettingsMap(src map[string]any) map[string]any {
	out := make(map[string]any, len(src))
	for key, val := range src {
		out[key] = val
	}
	return out
}

func scalarSettingString(raw any) (string, bool) {
	switch val := raw.(type) {
	case nil:
		return "", true
	case bool:
		return strconv.FormatBool(val), true
	case string:
		return val, true
	case float64:
		return strconv.FormatFloat(val, 'f', -1, 64), true
	case float32:
		return strconv.FormatFloat(float64(val), 'f', -1, 32), true
	case int:
		return strconv.Itoa(val), true
	case int32:
		return strconv.FormatInt(int64(val), 10), true
	case int64:
		return strconv.FormatInt(val, 10), true
	case uint:
		return strconv.FormatUint(uint64(val), 10), true
	case uint32:
		return strconv.FormatUint(uint64(val), 10), true
	case uint64:
		return strconv.FormatUint(val, 10), true
	case json.Number:
		return val.String(), true
	default:
		return "", false
	}
}

func boolSettingString(raw any, fallback bool) bool {
	if value, ok := termBoolValue(raw); ok {
		return value
	}
	return fallback
}

func settingListString(raw any) (string, bool) {
	switch val := raw.(type) {
	case []string:
		return strings.Join(val, ", "), true
	case []any:
		parts := make([]string, 0, len(val))
		for _, item := range val {
			text, ok := scalarSettingString(item)
			if !ok {
				return "", false
			}
			if strings.TrimSpace(text) != "" {
				parts = append(parts, text)
			}
		}
		return strings.Join(parts, ", "), true
	default:
		return scalarSettingString(raw)
	}
}

func splitSettingList(text string) []string {
	parts := strings.Split(text, ",")
	out := make([]string, 0, len(parts))
	for _, part := range parts {
		if trimmed := strings.TrimSpace(part); trimmed != "" {
			out = append(out, trimmed)
		}
	}
	return out
}

func (st *settingsState) displayValue(spec settingSpec, raw any, exists bool) string {
	if spec.Kind == settingKindList {
		if exists {
			if text, ok := settingListString(raw); ok {
				return text
			}
		}
		return spec.Default
	}
	if spec.Kind == settingKindBool {
		stored := boolSettingString(raw, strings.EqualFold(spec.Default, "true"))
		if !exists {
			stored = strings.EqualFold(spec.Default, "true")
		}
		if spec.Invert {
			stored = !stored
		}
		return strconv.FormatBool(stored)
	}
	if exists {
		text, ok := scalarSettingString(raw)
		if !ok {
			text = spec.Default
		}
		if spec.Options != nil {
			valid := false
			for _, opt := range spec.Options {
				if opt.Value == text {
					valid = true
					break
				}
			}
			if !valid {
				text = spec.Default
			}
		}
		return text
	}
	return spec.Default
}

func (st *settingsState) initSignals() {
	if st.settings == nil {
		st.settings = map[string]any{}
	}
	for _, spec := range settingsKnownSpecs {
		raw, exists := st.settings[spec.Key]
		text := st.displayValue(spec, raw, exists)
		st.initial[spec.Key] = text
		if spec.Kind == settingKindBool {
			sig := st.bools[spec.Key]
			if sig == nil {
				sig = ui.NewSignal(false)
				st.bools[spec.Key] = sig
			}
			sig.Set(strings.EqualFold(text, "true"))
		} else {
			sig := st.values[spec.Key]
			if sig == nil {
				sig = ui.NewSignal(text)
				st.values[spec.Key] = sig
			}
			sig.Set(text)
		}
	}
	st.dirty.Set(false)
	st.resetKeys = make(map[string]bool)
	st.locale = ""
}

func (st *settingsState) defaultValueDisplay(spec settingSpec) string {
	return st.displayValue(spec, nil, false)
}

func (st *settingsState) isDefaultField(spec settingSpec) bool {
	return st.currentValue(spec) == st.defaultValueDisplay(spec)
}

// resetField sets a single control to its default display value and records
// the key so Save sends null (deleting the user override), matching the web
// settings reset contract.
func (st *settingsState) resetField(spec settingSpec) {
	def := st.defaultValueDisplay(spec)
	if spec.Kind == settingKindBool {
		if sig := st.bools[spec.Key]; sig != nil {
			sig.Set(strings.EqualFold(def, "true"))
		}
	} else if sig := st.values[spec.Key]; sig != nil {
		sig.Set(def)
	}
	if st.resetKeys == nil {
		st.resetKeys = make(map[string]bool)
	}
	st.resetKeys[spec.Key] = true
	st.updateDirty()
}

// markFieldEdited clears a pending reset when the user edits the control back
// to an explicit value.
func (st *settingsState) markFieldEdited(key string) {
	if st.resetKeys != nil {
		delete(st.resetKeys, key)
	}
	st.updateDirty()
}

func (st *settingsState) currentValue(spec settingSpec) string {
	if spec.Kind == settingKindBool {
		sig := st.bools[spec.Key]
		if sig == nil {
			return "false"
		}
		return strconv.FormatBool(sig.Get())
	}
	sig := st.values[spec.Key]
	if sig == nil {
		return ""
	}
	return sig.Get()
}

func (st *settingsState) updateDirty() {
	if st == nil || st.dirty == nil {
		return
	}
	dirty := false
	for _, spec := range settingsKnownSpecs {
		if st.currentValue(spec) != st.initial[spec.Key] {
			dirty = true
			break
		}
	}
	if dirty != st.dirty.Get() {
		st.dirty.Set(dirty)
	}
}

func (a *App) syncNativeSettingsSignals(st *settingsState) {
	if st == nil {
		return
	}
	if st.autostart != nil && a.Hooks.Autostart != nil {
		st.autostart.Set(a.Hooks.Autostart())
	}
	if st.closeToTray != nil && a.Hooks.CloseToTray != nil {
		st.closeToTray.Set(a.Hooks.CloseToTray())
	}
}

func (a *App) saveSettings(st *settingsState) {
	if st == nil || st.settings == nil || st.saving {
		return
	}
	updates := make(map[string]any)
	savedDisplay := make(map[string]string)
	for _, spec := range settingsKnownSpecs {
		current := st.currentValue(spec)
		reset := st.resetKeys[spec.Key]
		if current == st.initial[spec.Key] && !reset {
			continue
		}
		if reset && current == st.defaultValueDisplay(spec) {
			updates[spec.Key] = nil
			savedDisplay[spec.Key] = current
			continue
		}
		switch spec.Kind {
		case settingKindBool:
			val, _ := strconv.ParseBool(current)
			if spec.Invert {
				val = !val
			}
			updates[spec.Key] = val
		case settingKindNumber:
			trimmed := strings.TrimSpace(current)
			parsed, err := strconv.ParseFloat(trimmed, 64)
			if err != nil {
				a.post(func() {
					st.saveErr = a.tf(i18n.SettingsInvalidNumber, a.t(spec.Label))
					a.bumpSettingsRev()
				})
				return
			}
			if spec.Max > spec.Min && (parsed < spec.Min || parsed > spec.Max) {
				a.post(func() {
					st.saveErr = a.tf(i18n.SettingsInvalidRange, a.t(spec.Label),
						strconv.FormatFloat(spec.Min, 'f', -1, 64),
						strconv.FormatFloat(spec.Max, 'f', -1, 64))
					a.bumpSettingsRev()
				})
				return
			}
			updates[spec.Key] = parsed
		case settingKindList:
			updates[spec.Key] = splitSettingList(current)
		default:
			updates[spec.Key] = current
		}
		savedDisplay[spec.Key] = current
	}
	if len(updates) == 0 {
		return
	}
	rpc := a.rpcClient()
	if rpc == nil {
		st.saveErr = a.t(i18n.SettingsRPCNotReady)
		a.bumpSettingsRev()
		return
	}
	st.saving = true
	st.saveErr = ""
	st.saveNotice = ""
	a.bumpSettingsRev()
	go func() {
		ctx, cancel := context.WithTimeout(context.Background(), 8*time.Second)
		defer cancel()
		err := rpc.Call(ctx, "setconfig", updates, nil)
		a.post(func() {
			st.saving = false
			if err != nil {
				// Keep the user's edited signals and dirty state; the live app
				// was not changed optimistically, so a failed save leaves no
				// half-applied configuration behind.
				st.saveErr = a.tf(i18n.SettingsSaveFailed, err.Error())
				a.bumpSettingsRev()
				return
			}
			// Apply live behavior only after the backend accepted the write.
			if raw, ok := updates["app:language"]; ok {
				if lang, ok := raw.(string); ok {
					a.applyLanguageSetting(lang)
				}
			}
			a.applySavedSettings(updates, st)
			for key, val := range updates {
				spec, ok := settingsSpecByKey[key]
				if !ok {
					continue
				}
				if val == nil {
					delete(st.settings, key)
					st.initial[key] = st.defaultValueDisplay(spec)
					delete(st.resetKeys, key)
					if key == "app:language" {
						a.applyLanguageSetting(i18n.LocaleEnglish)
					}
					continue
				}
				st.settings[key] = val
				normalized := st.displayValue(spec, val, true)
				st.initial[key] = normalized
				delete(st.resetKeys, key)
				// Normalize only the saved field if the user has not edited it
				// again while the RPC was in flight.
				if st.currentValue(spec) == savedDisplay[key] {
					if spec.Kind == settingKindBool {
						if sig := st.bools[key]; sig != nil {
							sig.Set(strings.EqualFold(normalized, "true"))
						}
					} else if sig := st.values[key]; sig != nil {
						sig.Set(normalized)
					}
				}
			}
			st.saveErr = ""
			st.updateDirty()
			if !st.dirty.Peek() {
				st.saveNotice = a.t(i18n.SettingsSaved)
			} else {
				st.saveNotice = ""
			}
			a.bumpSettingsRev()
		})
	}()
}
func (a *App) settingsHasUnsavedChanges(st *settingsState) bool {
	if st == nil {
		return false
	}
	if st.dirty != nil && st.dirty.Peek() {
		return true
	}
	if st.modelsDirty != nil && st.modelsDirty.Peek() {
		return true
	}
	if st.envDirty != nil && st.envDirty.Peek() {
		return true
	}
	return false
}

func (a *App) reloadSettings(st *settingsState) {
	if st == nil || st.loading {
		return
	}
	if a.settingsHasUnsavedChanges(st) {
		st.saveErr = a.t(i18n.SettingsUnsaved)
		st.saveNotice = ""
		if st.noticeRev != nil {
			st.noticeRev.Set(st.noticeRev.Peek() + 1)
		}
		return
	}
	st.loading = true
	st.err = ""
	st.saveErr = ""
	st.saveNotice = ""
	a.bumpSettingsRev()
	go a.loadSettings(settingsDialogStateKey, st)
	if st.zetaCore != nil {
		st.zetaCore.clearTwoFATransient()
		a.reloadLoadedZetaCoreSections(st)
	}
}

// syncSettingsStatesFromConfig updates clean settings fields after an
// external config event so the sheet never shows stale values or lets Save
// overwrite a change made elsewhere. Dirty fields stay untouched.
func (a *App) syncSettingsStatesFromConfig(settings map[string]any) {
	if a == nil || len(a.settingsStates) == 0 {
		return
	}
	for _, st := range a.settingsStates {
		if st == nil || st.loading || st.settings == nil {
			continue
		}
		changed := false
		for _, spec := range settingsKnownSpecs {
			raw, exists := settings[spec.Key]
			display := st.displayValue(spec, raw, exists)
			oldInitial := st.initial[spec.Key]
			if oldInitial == display {
				continue
			}
			if st.currentValue(spec) != oldInitial {
				continue // user has an unsaved edit; leave it alone
			}
			st.initial[spec.Key] = display
			if st.settings != nil {
				if exists {
					st.settings[spec.Key] = raw
				} else {
					delete(st.settings, spec.Key)
				}
			}
			if spec.Kind == settingKindBool {
				if sig := st.bools[spec.Key]; sig != nil {
					sig.Set(strings.EqualFold(display, "true"))
				}
			} else if sig := st.values[spec.Key]; sig != nil {
				sig.Set(display)
			}
			changed = true
		}
		if changed {
			st.updateDirty()
			a.bumpSettingsRev()
		}
	}
}

func (a *App) openSettings() {
	a.openSettingsDialog()
}

// openSettingsSection opens the settings sheet on one navigation item so
// host actions and external entry points land on the relevant section.
func (a *App) openSettingsSection(itemID string) {
	if a == nil {
		return
	}
	a.openSettings()
	st := a.ensureSettingsState(settingsDialogStateKey)
	if st == nil || strings.TrimSpace(itemID) == "" {
		return
	}
	a.selectSettingsSection(st, itemID)
}

// OpenSettings opens the settings sheet from the native host/tray on the UI
// thread.
func (a *App) OpenSettings() {
	a.post(func() { a.openSettings() })
}

// selectSettingsSection switches the settings sheet to one section and
// returns the body to its top. External entry points (notification bell,
// update confirmation, palette) share it so a previously scrolled section
// never hides the new content.
func (a *App) selectSettingsSection(st *settingsState, section string) {
	if st == nil {
		return
	}
	previous := st.section.Get()
	st.section.Set(section)
	st.query.Set("")
	if st.agents != nil {
		st.agents.confirm = nil
	}
	if st.versions != nil {
		st.versions.pendingConfirm = nil
	}
	if z := st.zetaCore; z != nil {
		z.pageErr = ""
		if section != zetaSection2FA {
			z.clearTwoFATransient()
		}
		if previous != section {
			switch previous {
			case zetaSectionServer:
				z.server.actionErr = ""
				z.server.notice = ""
			case zetaSection2FA:
				z.twoFA.actionErr = ""
				z.twoFA.notice = ""
			case zetaSectionChannels:
				z.im.actionErr = ""
				z.im.notice = ""
			}
		}
	}
	if st.scrollState != nil {
		st.scrollState.ScrollTo(0, 0)
	}
	st.contentScroll.ScrollTo(0, 0)
	a.bumpSettingsRev()
}

func (a *App) openSettingsDialog() {
	if a.settingsDialogOpen == nil {
		return
	}
	wasOpen := a.settingsDialogOpen.Peek()
	a.settingsDialogOpen.Set(true)
	st := a.ensureSettingsState(settingsDialogStateKey)
	if !wasOpen && st.scrollState != nil {
		st.scrollState.ScrollTo(0, 0)
	}
	a.syncNativeSettingsSignals(st)
	if !st.loading && st.settings != nil {
		a.bumpSettingsRev()
	}
}

func (a *App) closeSettingsDialog() {
	if st := a.settingsStates[settingsDialogStateKey]; st != nil {
		if st.agents != nil {
			st.agents.confirm = nil
		}
		if st.versions != nil {
			st.versions.pendingConfirm = nil
		}
		if st.zetaCore != nil {
			st.zetaCore.clearTwoFATransient()
			st.zetaCore.pageErr = ""
		}
	}
	if a.settingsDialogOpen != nil {
		a.settingsDialogOpen.Set(false)
	}
}

func (a *App) renderSettingsDialog() {
	ui.Dialog(a.settingsDialogOpen, func(panel ui.Element) {
		st := a.ensureSettingsState(settingsDialogStateKey)
		panel = theme.ApplyGlass(panel, a.glassMode(), theme.GlassModal, false)
		panel.Style(
			s.Width(s.Px(940)), s.MaxWidth(s.Percent(94)),
			s.Height(s.Px(660)), s.MaxHeight(s.Percent(94)),
			s.Padding(0),
			s.Direction(s.Vertical), s.Align(s.Stretch), s.Gap(0),
			s.Background(theme.OverlayBg),
			s.BorderWidth(theme.Hairline), s.BorderColor(s.Palette.Border),
			s.Radius(theme.RadiusXL), s.Overflow(s.Clip),
			s.Shadow(theme.OverlayShadow),
		).Label(a.t(i18n.SettingsTitle))
		ui.Row().Style(
			s.Width(s.Fill), s.Height(theme.BottomBarHeight), s.Padding(0, theme.SpaceLG),
			s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(theme.SpaceSM),
			s.BorderWidth(0, 0, theme.Hairline, 0), s.BorderColor(theme.BorderSubtle),
		).Children(func() {
			ui.Icon(widgets.Icons.Settings).Style(
				s.Width(theme.IconMD), s.Height(theme.IconMD),
				s.TextColor(theme.AccentInk),
			)
			ui.Column().Style(s.Grow(1), s.MinWidth(s.Px(0)), s.Gap(1)).Children(func() {
				ui.Text(a.t(i18n.SettingsTitle)).Style(
					s.FontSize(theme.FontLG), s.FontWeight(s.Semibold), s.SingleLine(true),
				)
				ui.Text(a.t(i18n.SettingsSubtitle)).Style(
					s.FontSize(theme.FontXS), muted, s.SingleLine(true),
				)
			})
			widgets.PrimaryButton(a.t(i18n.SettingsVersionManagerQuick), func() {
				a.selectSettingsSection(st, "manage-versions")
			})
			widgets.CompactIconButton(widgets.Icons.Reload, a.t(i18n.SettingsReload), func() {
				if a.settingsHasUnsavedChanges(st) {
					st.saveErr = a.t(i18n.SettingsUnsaved)
					st.saveNotice = ""
					if st.noticeRev != nil {
						st.noticeRev.Set(st.noticeRev.Peek() + 1)
					}
					return
				}
				a.reloadSettings(st)
				a.reloadAgentConfigFiles(st)
			})
			widgets.CompactIconButton(widgets.Icons.Close, a.t(i18n.CommonClose), a.closeSettingsDialog)
		})
		ui.Row().Style(
			s.Width(s.Fill), s.Grow(1), s.MinHeight(s.Px(0)),
			s.Direction(s.Horizontal), s.Align(s.Stretch),
		).Children(func() {
			a.renderSettingsNav(st)
			ui.Box().Style(s.Width(theme.Hairline), s.Height(s.Fill), s.Background(theme.BorderSubtle))
			ui.Column().Style(
				s.Grow(1), s.MinWidth(s.Px(0)), s.MinHeight(s.Px(0)),
				s.Background(s.Palette.Background),
			).Children(func() {
				scroll := ui.ScrollView().Style(
					s.Grow(1), s.Width(s.Fill), s.MinHeight(s.Px(0)), s.MinWidth(s.Px(0)),
				)
				if st.scrollState != nil {
					scroll = scroll.TrackScroll(st.scrollState)
				}
				st.contentScroll = scroll
				scroll.Children(func() {
					ui.Dynamic(func() {
						_ = a.settingsRev.Get()
						a.renderSettingsContent(st)
					})
				})
			})
		})
		a.renderSettingsFooter(st)
	})
}

func (a *App) renderSettingsNav(st *settingsState) {
	ui.Column().Style(
		s.Width(s.Px(212)), s.Height(s.Fill),
		s.Padding(theme.SpaceMD, theme.SpaceSM),
		s.Gap(theme.SpaceXS), s.Background(theme.PanelBg),
	).Children(func() {
		ui.Row().Style(
			s.Width(s.Fill), s.Height(theme.ControlMD), s.Padding(0, theme.SpaceSM),
			s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(theme.SpaceXS),
			s.Background(theme.InsetBg), s.Radius(theme.RadiusMD),
			s.BorderWidth(theme.Hairline), s.BorderColor(theme.BorderSubtle),
		).Children(func() {
			ui.Icon(widgets.Icons.Search).Style(
				s.Width(theme.IconSM), s.Height(theme.IconSM), theme.TextMuted,
			)
			ui.TextInput(st.query).Placeholder(a.t(i18n.SettingsSearch)).
				Label(a.t(i18n.SettingsSearch)).
				OnChange(func() {
					if st.scrollState != nil {
						st.scrollState.ScrollTo(0, 0)
					}
					st.contentScroll.ScrollTo(0, 0)
				}).
				Style(s.Grow(1), s.FontSize(theme.FontSM))
		})
		ui.ScrollView().Style(s.Grow(1), s.Width(s.Fill), s.MinHeight(s.Px(0))).Children(func() {
			ui.Column().Style(s.Width(s.Fill), s.Gap(theme.SpaceTiny)).Children(func() {
				ui.Dynamic(func() {
					_ = st.section.Get()
					_ = a.locale.Get()
					if strings.TrimSpace(st.query.Get()) != "" {
						return
					}
					widgets.SectionLabel(a.t(i18n.SettingsNavTerminal)).Style(
						s.Padding(theme.SpaceSM, theme.SpaceSM, theme.SpaceXS, theme.SpaceSM),
					)
					for _, item := range settingsTerminalNav {
						a.renderSettingsNavItem(st, item)
					}
					widgets.SectionLabel(a.t(i18n.SettingsNavZeta)).Style(
						s.Padding(theme.SpaceMD, theme.SpaceSM, theme.SpaceXS, theme.SpaceSM),
					)
					for _, item := range settingsZetaNav {
						a.renderSettingsNavItem(st, item)
					}
					widgets.SectionLabel(a.t(i18n.SettingsNavManage)).Style(
						s.Padding(theme.SpaceMD, theme.SpaceSM, theme.SpaceXS, theme.SpaceSM),
					)
					for _, item := range settingsManageNav {
						a.renderSettingsNavItem(st, item)
					}
					widgets.SectionLabel(a.t(i18n.SettingsNavZetaCore)).Style(
						s.Padding(theme.SpaceMD, theme.SpaceSM, theme.SpaceXS, theme.SpaceSM),
					)
					for _, item := range settingsZetaCoreNav {
						a.renderSettingsNavItem(st, item)
					}
				})
			})
		})
	})
}

func (a *App) renderSettingsNavItem(st *settingsState, item settingsNavItem) {
	active := st.section.Get() == item.ID
	rowStyle := s.Of(
		s.Width(s.Fill), s.Height(theme.ControlMD), s.Padding(0, theme.SpaceMD),
		s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(theme.SpaceSM),
		s.Radius(theme.RadiusMD), s.Cursor(s.CursorPointer),
		s.FontSize(theme.FontSM), s.TextColor(s.Palette.TextMuted),
		s.Hover(s.Background(s.Palette.SurfaceHover), s.TextColor(s.Palette.Text)),
	)
	if active {
		rowStyle = s.Of(
			s.Width(s.Fill), s.Height(theme.ControlMD), s.Padding(0, theme.SpaceMD),
			s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(theme.SpaceSM),
			s.Radius(theme.RadiusMD), s.Cursor(s.CursorPointer),
			s.FontSize(theme.FontSM), s.FontWeight(s.Semibold),
			s.Background(theme.RowActiveBg), s.TextColor(s.Palette.Text),
		)
	}
	ui.Row().Style(rowStyle).Role(ui.RoleButton).OnClick(func() {
		a.selectSettingsSection(st, item.ID)
	}).Children(func() {
		ui.Box().Style(
			s.Width(theme.DotSize), s.Height(theme.DotSize), s.Radius(theme.RadiusPill),
			s.Background(func() s.Color {
				if active {
					return theme.AccentMark
				}
				return s.Transparent
			}()),
		)
		ui.Text(a.t(item.Label)).Style(s.SingleLine(true))
	})
}

func (a *App) renderSettingsContent(st *settingsState) {
	if st.err != "" {
		ui.Column().Style(
			s.Width(s.Fill), s.Height(s.Fill), s.Padding(theme.SpaceXL),
			s.Gap(theme.SpaceMD), s.Align(s.Center), s.Justify(s.Center),
		).Children(func() {
			ui.Icon(widgets.Icons.Warning).Style(
				s.Width(theme.IconMD), s.Height(theme.IconMD), s.TextColor(s.Palette.Danger),
			)
			ui.Text(a.t(i18n.SettingsUnavailable)).Style(
				s.FontSize(theme.FontLG), s.FontWeight(s.Semibold),
			)
			ui.Text(st.err).Selectable().Style(s.FontSize(theme.FontSM), muted, s.Wrap(true))
			ui.Button(a.t(i18n.CommonRetry)).OnClick(func() { a.reloadSettings(st); a.reloadAgentConfigFiles(st) })
		})
		return
	}
	if st.loading && st.settings == nil {
		ui.Column().Style(
			s.Width(s.Fill), s.Height(s.Fill), s.Padding(theme.SpaceXL),
			s.Align(s.Center), s.Justify(s.Center),
		).Children(func() {
			ui.Text(a.t(i18n.SettingsLoading)).Style(s.FontSize(theme.FontSM), muted)
		})
		return
	}
	query := strings.ToLower(strings.TrimSpace(st.query.Get()))
	if query != "" {
		a.renderSettingsSearchResults(st, query)
		return
	}
	section := st.section.Get()
	allNav := make([]settingsNavItem, 0, len(settingsTerminalNav)+len(settingsZetaNav)+len(settingsManageNav)+len(settingsZetaCoreNav))
	allNav = append(allNav, settingsTerminalNav...)
	allNav = append(allNav, settingsZetaNav...)
	allNav = append(allNav, settingsManageNav...)
	allNav = append(allNav, settingsZetaCoreNav...)
	for _, item := range allNav {
		if item.ID != section {
			continue
		}
		a.renderSettingsSection(st, item)
		return
	}
	a.renderSettingsSection(st, settingsTerminalNav[0])
}

func (a *App) renderSettingsSection(st *settingsState, item settingsNavItem) {
	title := a.t(item.Label)
	groupLabel := a.t(i18n.SettingsNavZeta)
	subtitle := a.t(i18n.SettingsZetaSectionDesc)
	if strings.HasPrefix(item.ID, "terminal-") {
		groupLabel = a.t(i18n.SettingsNavTerminal)
		subtitle = a.t(i18n.SettingsTerminalSectionDesc)
		switch item.Section {
		case "notifications":
			subtitle = a.t(i18n.SettingsNotificationsSectionDesc)
		case "appearance":
			subtitle = a.t(i18n.SettingsAppearanceSectionDesc)
		case "keyboard":
			subtitle = a.t(i18n.SettingsKeyboardSectionDesc)
		case "extensions":
			subtitle = a.t(i18n.SettingsExtensionsSectionDesc)
		case "tsp":
			subtitle = a.t(i18n.SettingsTspSectionDesc)
		case "advanced":
			subtitle = a.t(i18n.SettingsAdvancedSectionDesc)
		}
	} else if item.Section == "versions" || item.Section == "agents" {
		groupLabel = a.t(i18n.SettingsNavManage)
		if item.Section == "versions" {
			subtitle = a.t(i18n.SettingsVersionManagerDesc)
		} else {
			subtitle = a.t(i18n.SettingsAgentsDescription)
		}
	} else {
		switch item.Section {
		case zetaSectionServer:
			groupLabel = a.t(i18n.SettingsNavZetaCore)
			subtitle = a.t(i18n.SettingsZetaServerDesc)
		case zetaSection2FA:
			groupLabel = a.t(i18n.SettingsNavZetaCore)
			subtitle = a.t(i18n.SettingsZeta2FADesc)
		case zetaSectionChannels:
			groupLabel = a.t(i18n.SettingsNavZetaCore)
			subtitle = a.t(i18n.SettingsZetaIMDesc)
		}
	}
	ui.Column().Style(
		s.Width(s.Fill), s.MaxWidth(s.Px(760)),
		s.Padding(theme.SpaceXL, theme.SpaceXL, theme.SpaceLG, theme.SpaceXL),
		s.Gap(theme.SpaceMD), s.Align(s.Stretch),
	).Children(func() {
		widgets.SectionLabel(strings.ToUpper(groupLabel + " · " + title))
		ui.Text(title).Style(
			s.FontSize(theme.Font2XL), s.FontWeight(s.Semibold), s.SingleLine(true),
		)
		ui.Text(subtitle).Style(s.FontSize(theme.FontSM), muted, s.Wrap(true))
		switch item.Section {
		case "versions":
			a.renderVersionManager(st)
			return
		case "agents":
			a.renderAgentsSettings(st)
			return
		case "models":
			a.renderAgentConfigFiles(st)
			return
		case zetaSectionServer:
			a.renderZetaServerSettings(st)
			return
		case zetaSection2FA:
			a.renderZeta2FASettings(st)
			return
		case zetaSectionChannels:
			a.renderZetaIMSettings(st)
			return
		case "general":
			a.renderNativeToggle(st, a.t(i18n.SettingsStartAtLogin), a.t(i18n.SettingsStartAtLoginDesc), st.autostart, func(v bool) {
				a.setStartAtLogin(st, v)
			})
			a.renderNativeToggle(st, a.t(i18n.SettingsCloseToTray), a.t(i18n.SettingsCloseToTrayDesc), st.closeToTray, func(v bool) {
				a.setCloseToTray(st, v)
			})
		case "browser":
			a.renderBrowserEngineCard()
		case "appearance":
			a.renderAppearancePreview(st)
		case "keyboard":
			a.renderKeyboardShortcutsHints()
		case "notifications":
			a.renderNotificationSettingsIntro(st)
		case "extensions":
			a.renderExtensionsHostNote()
		}
		for _, spec := range settingsKnownSpecs {
			if spec.Section != item.Section {
				continue
			}
			a.renderSettingsField(st, spec)
		}
	})
}

func (a *App) renderSettingsSearchResults(st *settingsState, query string) {
	ui.Column().Style(
		s.Width(s.Fill), s.MaxWidth(s.Px(760)),
		s.Padding(theme.SpaceXL, theme.SpaceXL, theme.SpaceLG, theme.SpaceXL),
		s.Gap(theme.SpaceSM), s.Align(s.Stretch),
	).Children(func() {
		matched := 0
		for _, spec := range settingsKnownSpecs {
			haystack := strings.ToLower(spec.Key + " " + a.t(spec.Label) + " " + a.t(spec.Description))
			if !strings.Contains(haystack, query) {
				continue
			}
			matched++
			a.renderSettingsField(st, spec)
		}
		if matched == 0 {
			ui.Text(a.t(i18n.SettingsNoMatches)).Style(s.FontSize(theme.FontSM), muted)
		}
	})
}

func (a *App) renderSettingsField(st *settingsState, spec settingSpec) {
	label := a.t(spec.Label)
	ui.Effect(func() {
		_ = st.query.Get()
		for _, s := range settingsKnownSpecs {
			_ = st.currentValue(s)
		}
		st.updateDirty()
	})
	ui.Column().Style(
		s.Width(s.Fill), s.Padding(theme.SpaceMD, theme.SpaceLG),
		s.Radius(theme.RadiusLG), s.Background(theme.CardBg),
		s.BorderWidth(theme.Hairline), s.BorderColor(theme.BorderSubtle),
		s.Gap(theme.SpaceSM), s.Align(s.Stretch),
	).Children(func() {
		ui.Row().Style(
			s.Width(s.Fill), s.Direction(s.Horizontal), s.Align(s.Center),
			s.Gap(theme.SpaceLG), s.MinWidth(s.Px(0)),
		).Children(func() {
			ui.Column().Style(s.Grow(1), s.MinWidth(s.Px(0)), s.Gap(theme.SpaceXS)).Children(func() {
				ui.Text(label).Style(s.FontSize(theme.FontSM), s.FontWeight(s.Medium), s.Wrap(true))
				if spec.Description != "" {
					ui.Text(a.t(spec.Description)).Style(s.FontSize(theme.FontXS), muted, s.Wrap(true))
				}
				if spec.HostOnly {
					ui.Text(a.t(i18n.SettingsHostOnlyBadge)).Style(
						s.FontSize(theme.FontXS), s.TextColor(s.Palette.Warning), s.Wrap(true),
					)
				}
				ui.Dynamic(func() {
					if !settingDisabled(st, spec) {
						return
					}
					parent, ok := settingsSpecByKey[spec.DisabledByKey]
					if !ok {
						return
					}
					ui.Text(a.tf(i18n.SettingsFieldRequires, a.t(parent.Label))).Style(
						s.FontSize(theme.FontXS), s.TextColor(s.Palette.Warning), s.Wrap(true),
					)
				})
			})
			ui.Column().Style(s.MinWidth(s.Px(220)), s.Align(s.End), s.Gap(theme.SpaceXS)).Children(func() {
				switch spec.Kind {
				case settingKindBool:
					sig := st.bools[spec.Key]
					ui.Checkbox(sig, "").Label(label).Disabled(func() bool {
						return settingDisabled(st, spec)
					}).OnChange(func() {
						st.markFieldEdited(spec.Key)
					})
				case settingKindNumber, settingKindString, settingKindList:
					if len(spec.Options) > 0 {
						options := make([]string, 0, len(spec.Options))
						labels := make([]string, 0, len(spec.Options))
						for _, opt := range spec.Options {
							options = append(options, opt.Value)
							labels = append(labels, a.t(opt.Label))
						}
						sig := st.values[spec.Key]
						idx := ui.NewSignal(optionIndex(options, sig.Peek()))
						ui.Segmented(idx, labels...).Label(label).Disabled(func() bool {
							return settingDisabled(st, spec)
						}).OnChange(func() {
							i := idx.Peek()
							if i >= 0 && i < len(options) {
								sig.Set(options[i])
								st.markFieldEdited(spec.Key)
							}
						})
						if len(spec.DisabledOptions) > 0 {
							ui.Row().Style(
								s.Direction(s.Horizontal), s.Align(s.Center), s.Justify(s.End),
								s.Gap(theme.SpaceXS), s.Wrap(true), s.Width(s.Fill), s.MinWidth(s.Px(0)),
							).Children(func() {
								for _, opt := range spec.DisabledOptions {
									ui.Button(a.t(opt.Label)).Disabled(func() bool { return true }).Style(
										s.FontSize(theme.FontXS), s.TextColor(s.Palette.TextMuted),
									)
								}
							})
						}
						if spec.ReservedNote != "" {
							ui.Text(a.t(spec.ReservedNote)).Style(
								s.FontSize(theme.FontXS), muted, s.TextAlign(s.End), s.Wrap(true),
							)
						}
					} else {
						sig := st.values[spec.Key]
						var input *ui.TextInputElement
						if spec.Key == "term:localshellpath" {
							input = ui.TextInput(sig).Placeholder(a.defaultShellPlaceholder())
						} else {
							input = ui.TextInput(sig)
						}
						input.Label(label).
							Style(s.Width(s.Px(240)), s.FontSize(theme.FontSM)).
							Disabled(func() bool { return settingDisabled(st, spec) }).
							OnChange(func() { st.markFieldEdited(spec.Key) })
					}
				}
			})
			ui.Dynamic(func() {
				if st.isDefaultField(spec) {
					return
				}
				ui.Column().Style(s.Align(s.End), s.Justify(s.Center)).Children(func() {
					ui.Button(a.t(i18n.SettingsResetField)).
						Label(a.tf(i18n.SettingsResetFieldTitle, label)).
						Disabled(func() bool {
							return st.saving || settingDisabled(st, spec)
						}).
						Style(s.FontSize(theme.FontXS), s.TextColor(s.Palette.TextMuted)).
						OnClick(func() {
							st.resetField(spec)
							st.saveErr = ""
							st.saveNotice = ""
							a.bumpSettingsRev()
						})
				})
			})
		})
	})
}

func (a *App) defaultShellPlaceholder() string {
	if runtime.GOOS == "windows" {
		return "pwsh"
	}
	return "nu"
}

func (a *App) renderNativeToggle(st *settingsState, label, description string, sig *ui.Signal[bool], onChange func(bool)) {
	if sig == nil {
		return
	}
	ui.Column().Style(
		s.Width(s.Fill), s.Padding(theme.SpaceMD, theme.SpaceLG),
		s.Radius(theme.RadiusLG), s.Background(theme.CardBg),
		s.BorderWidth(theme.Hairline), s.BorderColor(theme.BorderSubtle),
	).Children(func() {
		ui.Row().Style(
			s.Width(s.Fill), s.Direction(s.Horizontal), s.Align(s.Center),
			s.Gap(theme.SpaceLG), s.MinWidth(s.Px(0)),
		).Children(func() {
			ui.Column().Style(s.Grow(1), s.MinWidth(s.Px(0)), s.Gap(theme.SpaceXS)).Children(func() {
				ui.Text(label).Style(s.FontSize(theme.FontSM), s.FontWeight(s.Medium), s.Wrap(true))
				ui.Text(description).Style(s.FontSize(theme.FontXS), muted, s.Wrap(true))
			})
			ui.Checkbox(sig, "").Label(label).OnChange(func() {
				onChange(sig.Peek())
			})
		})
	})
}

func (a *App) setStartAtLogin(st *settingsState, enabled bool) {
	if a.Hooks.SetAutostart == nil {
		if st != nil && st.autostart != nil {
			st.autostart.Set(false)
		}
		return
	}
	if err := a.Hooks.SetAutostart(enabled); err != nil {
		if st != nil {
			st.saveErr = a.tf(i18n.SettingsSaveFailed, err.Error())
			if st.autostart != nil {
				st.autostart.Set(a.Hooks.Autostart())
			}
			if st.noticeRev != nil {
				st.noticeRev.Set(st.noticeRev.Peek() + 1)
			}
		}
		return
	}
	if st != nil {
		st.saveErr = ""
		st.saveNotice = a.t(i18n.SettingsSaved)
		if st.noticeRev != nil {
			st.noticeRev.Set(st.noticeRev.Peek() + 1)
		}
	}
}

func (a *App) setCloseToTray(st *settingsState, enabled bool) {
	if a.Hooks.SetCloseToTray == nil {
		if st != nil && st.closeToTray != nil {
			st.closeToTray.Set(true)
		}
		return
	}
	if err := a.Hooks.SetCloseToTray(enabled); err != nil {
		if st != nil {
			st.saveErr = a.tf(i18n.SettingsSaveFailed, err.Error())
			if st.closeToTray != nil {
				st.closeToTray.Set(a.Hooks.CloseToTray())
			}
			if st.noticeRev != nil {
				st.noticeRev.Set(st.noticeRev.Peek() + 1)
			}
		}
		return
	}
	if st != nil {
		st.saveErr = ""
		st.saveNotice = a.t(i18n.SettingsSaved)
		if st.noticeRev != nil {
			st.noticeRev.Set(st.noticeRev.Peek() + 1)
		}
	}
}

func (a *App) settingOptionLabel(spec settingSpec, value string) string {
	for _, opt := range spec.Options {
		if opt.Value == value {
			return a.t(opt.Label)
		}
	}
	if spec.Key == "term:theme" && value == theme.DefaultTermThemeName {
		return a.t(i18n.SettingsTermThemeFollowAppearance)
	}
	return value
}

// renderAppearancePreview shows the currently selected window theme, glass
// mode and terminal theme together so appearance choices have a visible,
// labeled preview before saving.
func (a *App) renderAppearancePreview(st *settingsState) {
	if st == nil {
		return
	}
	themeSpec := settingsSpecByKey["window:theme"]
	glassSpec := settingsSpecByKey["window:glass"]
	termSpec := settingsSpecByKey["term:theme"]
	themeValue := st.currentValue(themeSpec)
	glassValue := st.currentValue(glassSpec)
	termValue := st.currentValue(termSpec)
	dark := appDarkForTheme()
	switch themeValue {
	case "light":
		dark = false
	case "dark":
		dark = true
	}
	palette := theme.DarkTheme()
	if !dark {
		palette = theme.LightTheme()
	}
	glassMode := theme.ParseGlassMode(glassValue)
	ui.Column().Style(
		s.Width(s.Fill), s.Padding(theme.SpaceMD, theme.SpaceLG),
		s.Radius(theme.RadiusLG), s.Background(theme.CardBg),
		s.BorderWidth(theme.Hairline), s.BorderColor(theme.BorderSubtle),
		s.Gap(theme.SpaceSM), s.Align(s.Stretch),
	).Children(func() {
		ui.Row().Style(
			s.Width(s.Fill), s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(theme.SpaceSM),
		).Children(func() {
			ui.Icon(widgets.Icons.Eye).Style(
				s.Width(theme.IconSM), s.Height(theme.IconSM), theme.TextMuted,
			)
			ui.Text(a.t(i18n.SettingsAppearancePreview)).Style(
				s.FontSize(theme.FontSM), s.FontWeight(s.Medium), s.Grow(1), s.SingleLine(true),
			)
			ui.Text(a.tf(i18n.SettingsAppearancePreviewSummary,
				a.settingOptionLabel(themeSpec, themeValue),
				a.settingOptionLabel(glassSpec, glassValue))).Style(
				s.FontSize(theme.FontXS), muted, s.SingleLine(true),
			)
		})
		ui.Row().Style(
			s.Width(s.Fill), s.Direction(s.Horizontal), s.Align(s.Stretch), s.Gap(theme.SpaceSM),
		).Children(func() {
			ui.Column().Style(
				s.Grow(1), s.Height(s.Px(58)), s.Padding(theme.SpaceSM), s.Gap(theme.SpaceXS),
				s.Background(palette.Background), s.Radius(theme.RadiusMD),
				s.BorderWidth(theme.Hairline), s.BorderColor(palette.Border),
			).Children(func() {
				ui.Row().Style(
					s.Width(s.Fill), s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(theme.SpaceXS),
				).Children(func() {
					ui.Box().Style(
						s.Width(s.Px(8)), s.Height(s.Px(8)), s.Radius(theme.RadiusPill), s.Background(palette.Accent),
					)
					ui.Text(a.t(i18n.SettingsWindowTheme)).Style(
						s.FontSize(theme.FontXS), s.TextColor(palette.TextMuted), s.SingleLine(true),
					)
				})
				ui.Box().Style(s.Width(s.Fill), s.Height(s.Px(6)), s.Radius(theme.RadiusPill), s.Background(palette.Surface))
				ui.Box().Style(s.Width(s.Px(56)), s.Height(s.Px(6)), s.Radius(theme.RadiusPill), s.Background(palette.Accent))
			})
			glassPane := ui.Column().Style(
				s.Grow(1), s.Height(s.Px(58)), s.Padding(theme.SpaceSM), s.Gap(theme.SpaceXS),
				s.Background(theme.AccentTint), s.Radius(theme.RadiusMD),
				s.BorderWidth(theme.Hairline), s.BorderColor(theme.BorderSubtle),
			).Children(func() {
				ui.Text(a.t(i18n.SettingsGlass)).Style(
					s.FontSize(theme.FontXS), s.TextColor(palette.TextMuted), s.SingleLine(true),
				)
				ui.Box().Style(s.Width(s.Fill), s.Height(s.Px(6)), s.Radius(theme.RadiusPill), s.Background(palette.Accent))
			})
			_ = theme.ApplyGlass(glassPane, glassMode, theme.GlassModal, false)
			ui.Column().Style(
				s.Grow(1), s.Height(s.Px(58)), s.Padding(theme.SpaceSM), s.Gap(theme.SpaceXS),
				s.Background(palette.Background), s.Radius(theme.RadiusMD),
				s.BorderWidth(theme.Hairline), s.BorderColor(palette.Border),
			).Children(func() {
				ui.Text(a.settingOptionLabel(termSpec, termValue)).Style(
					s.FontSize(theme.FontXS), s.TextColor(palette.Text), s.SingleLine(true),
				)
				ui.Row().Style(s.Direction(s.Horizontal), s.Gap(theme.SpaceTiny)).Children(func() {
					for _, color := range []s.Color{
						theme.AnsiColors[1], theme.AnsiColors[2], theme.AnsiColors[3],
						theme.AnsiColors[4], theme.AnsiColors[5], theme.AnsiColors[6],
					} {
						ui.Box().Style(
							s.Width(s.Px(8)), s.Height(s.Px(8)), s.Radius(theme.RadiusSM), s.Background(color),
						)
					}
				})
			})
		})
	})
}

func (a *App) renderKeyboardShortcutsHints() {
	rows := []struct {
		label i18n.Key
		keys  string
	}{
		{i18n.SettingsShortcutOpenSettings, "Cmd/Ctrl + ,"},
		{i18n.SettingsShortcutSearchSettings, "Cmd/Ctrl + F"},
		{i18n.SettingsShortcutCloseModal, "Esc"},
		{i18n.SettingsShortcutNewBlock, "Cmd/Ctrl + N"},
		{i18n.SettingsShortcutNewTab, "Cmd/Ctrl + T"},
		{i18n.SettingsShortcutSplitRight, "Cmd/Ctrl + D"},
		{i18n.SettingsShortcutSplitDown, "Cmd/Ctrl + Shift + D"},
		{i18n.SettingsShortcutSwitchTab, "Cmd/Ctrl + [ / ]"},
		{i18n.SettingsShortcutFocusPane, "Ctrl + Shift + Arrow"},
		{i18n.SettingsShortcutAiPanel, "Cmd/Ctrl + Shift + A"},
	}
	ui.Column().Style(
		s.Width(s.Fill), s.Padding(theme.SpaceMD, theme.SpaceLG),
		s.Radius(theme.RadiusLG), s.Background(theme.CardBg),
		s.BorderWidth(theme.Hairline), s.BorderColor(theme.BorderSubtle),
		s.Gap(theme.SpaceXS), s.Align(s.Stretch),
	).Children(func() {
		ui.Text(a.t(i18n.SettingsKeyboardHintsTitle)).Style(
			s.FontSize(theme.FontSM), s.FontWeight(s.Medium),
		)
		ui.Text(a.t(i18n.SettingsKeyboardHintsHint)).Style(
			s.FontSize(theme.FontXS), muted, s.Wrap(true),
		)
		for _, row := range rows {
			ui.Row().Style(
				s.Width(s.Fill), s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(theme.SpaceSM),
			).Children(func() {
				ui.Text(a.t(row.label)).Style(s.FontSize(theme.FontXS), muted, s.Grow(1), s.SingleLine(true))
				ui.Text(row.keys).Style(
					s.FontSize(theme.FontXS), s.FontWeight(s.Medium), s.TextColor(s.Palette.Text), s.SingleLine(true),
				)
			})
		}
	})
}

func (a *App) renderBrowserEngineCard() {
	engine := "WebView"
	platform := runtime.GOOS
	switch platform {
	case "windows":
		engine = a.t(i18n.SettingsBrowserEngineWindows)
	case "linux":
		engine = a.t(i18n.SettingsBrowserEngineLinux)
	}
	available := true
	if a.Win != nil {
		available = mygo.WebViewAvailable()
	}
	status := a.t(i18n.SettingsBrowserUnavailable)
	tone := s.Palette.Danger
	if available {
		status = a.t(i18n.SettingsBrowserAvailable)
		tone = s.Palette.Success
	}
	ui.Column().Style(
		s.Width(s.Fill), s.Padding(theme.SpaceMD, theme.SpaceLG),
		s.Radius(theme.RadiusLG), s.Background(theme.CardBg),
		s.BorderWidth(theme.Hairline), s.BorderColor(theme.BorderSubtle),
		s.Gap(theme.SpaceXS),
	).Children(func() {
		ui.Row().Style(
			s.Width(s.Fill), s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(theme.SpaceSM),
		).Children(func() {
			ui.Icon(widgets.Icons.Globe).Style(
				s.Width(theme.IconSM), s.Height(theme.IconSM), theme.TextMuted,
			)
			ui.Text(a.t(i18n.SettingsBrowserEngine)).Style(
				s.FontSize(theme.FontSM), s.FontWeight(s.Medium), s.Grow(1),
			)
			ui.Text(status).Style(s.FontSize(theme.FontXS), s.FontWeight(s.Medium), s.TextColor(tone))
		})
		ui.Text(engine).Style(s.FontSize(theme.FontSM))
		ui.Text(a.t(i18n.SettingsBrowserEngineDesc)).Style(s.FontSize(theme.FontXS), muted, s.Wrap(true))
	})
}

func (a *App) renderExtensionsHostNote() {
	ui.Column().Style(
		s.Width(s.Fill), s.Padding(theme.SpaceMD, theme.SpaceLG),
		s.Radius(theme.RadiusLG), s.Background(theme.CardBg),
		s.BorderWidth(theme.Hairline), s.BorderColor(theme.BorderSubtle),
		s.Gap(theme.SpaceXS),
	).Children(func() {
		ui.Text(a.t(i18n.SettingsExtensionsHostNote)).Style(
			s.FontSize(theme.FontXS), muted, s.Wrap(true),
		)
	})
}

func (a *App) renderNotificationSettingsIntro(st *settingsState) {
	ui.Column().Style(
		s.Width(s.Fill), s.Padding(theme.SpaceMD, theme.SpaceLG),
		s.Radius(theme.RadiusLG), s.Background(theme.ToneSoftBg(theme.ToneInfo)),
		s.BorderWidth(theme.Hairline), s.BorderColor(theme.ToneBorder(theme.ToneInfo)),
		s.Gap(theme.SpaceSM), s.Align(s.Stretch),
	).Children(func() {
		ui.Row().Style(
			s.Width(s.Fill), s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(theme.SpaceSM),
		).Children(func() {
			ui.Icon(widgets.Icons.Bell).Style(
				s.Width(theme.IconSM), s.Height(theme.IconSM),
				s.TextColor(theme.ToneText(theme.ToneInfo)),
			)
			ui.Text(a.t(i18n.SettingsNotificationsIntroTitle)).Style(
				s.FontSize(theme.FontSM), s.FontWeight(s.Semibold),
				s.TextColor(theme.ToneText(theme.ToneInfo)), s.Grow(1), s.SingleLine(true),
			)
		})
		ui.Text(a.t(i18n.SettingsNotificationsIntroBody)).Style(
			s.FontSize(theme.FontXS), s.TextColor(s.Palette.Text), s.Wrap(true),
		)
		ui.Row().Style(
			s.Width(s.Fill), s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(theme.SpaceSM),
		).Children(func() {
			ui.Button(a.t(i18n.SettingsNotificationSoundTest)).
				Label(a.t(i18n.SettingsNotificationSoundTest)).
				Disabled(func() bool {
					spec := settingsSpecByKey[settingKeyNotificationSound]
					return st.currentValue(spec) == notificationSoundPackNone
				}).
				OnClick(func() { a.testNotificationSound(st) })
			ui.Text(a.t(i18n.SettingsNotificationSoundTestHint)).Style(
				s.FontSize(theme.FontXS), muted, s.Wrap(true),
			)
		})
	})
}

// testNotificationSound plays the completion cue using the sound pack
// currently selected in the settings sheet, without waiting for Save.
func (a *App) testNotificationSound(st *settingsState) {
	if st == nil {
		return
	}
	spec := settingsSpecByKey[settingKeyNotificationSound]
	pack := sound.ResolvePack(st.currentValue(spec))
	a.playNotificationCue(sound.CueCompletion, pack)
}

func optionIndex(options []string, value string) int {
	for i, opt := range options {
		if opt == value {
			return i
		}
	}
	return 0
}

func (a *App) renderSettingsFooter(st *settingsState) {
	ui.Row().Style(
		s.Width(s.Fill), s.Height(theme.BottomBarHeight), s.Padding(0, theme.SpaceLG),
		s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(theme.SpaceSM),
		s.Background(theme.PanelBg),
		s.BorderWidth(theme.Hairline, 0, 0, 0), s.BorderColor(theme.BorderSubtle),
	).Children(func() {
		ui.Dynamic(func() {
			_ = a.settingsRev.Get()
			if st.noticeRev != nil {
				_ = st.noticeRev.Get()
			}
			if st.saveErr != "" {
				ui.Text(st.saveErr).Style(
					s.FontSize(theme.FontXS), s.TextColor(s.Palette.Danger),
					s.Grow(1), s.MinWidth(s.Px(0)), s.SingleLine(true),
				)
				return
			}
			if st.saveNotice != "" {
				ui.Text(st.saveNotice).Style(
					s.FontSize(theme.FontXS), s.TextColor(s.Palette.Success),
					s.Grow(1), s.SingleLine(true),
				)
				return
			}
			if st.dirty.Get() {
				ui.Text(a.t(i18n.SettingsUnsaved)).Style(
					s.FontSize(theme.FontXS), s.TextColor(s.Palette.Warning),
					s.Grow(1), s.SingleLine(true),
				)
				return
			}
			ui.Box().Style(s.Grow(1))
		})
		ui.Button(a.t(i18n.SettingsDiscard)).Disabled(func() bool { return st.saving || !st.dirty.Get() }).OnClick(func() {
			st.initSignals()
			st.saveErr = ""
			st.saveNotice = ""
			a.bumpSettingsRev()
		})
		ui.PrimaryButton(a.t(i18n.SettingsSave)).Disabled(func() bool { return st.saving || !st.dirty.Get() }).OnClick(func() {
			a.saveSettings(st)
		})
	})
}
