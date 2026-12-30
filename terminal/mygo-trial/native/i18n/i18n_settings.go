// Copyright 2026, Linxira OS
// SPDX-License-Identifier: Apache-2.0

package i18n

// Keys for the expanded native settings sheet: Appearance, Keyboard,
// Extensions, TSP, Advanced and the additional General/Terminal/Browser
// fields. English is the source of truth; both catalogs carry the same set.
const (
	SettingsNavAppearance Key = "settings.nav.appearance"
	SettingsNavKeyboard   Key = "settings.nav.keyboard"
	SettingsNavExtensions Key = "settings.nav.extensions"
	SettingsNavTsp        Key = "settings.nav.tsp"
	SettingsNavAdvanced   Key = "settings.nav.advanced"

	SettingsAppearanceSectionDesc Key = "settings.appearanceSectionDesc"
	SettingsKeyboardSectionDesc   Key = "settings.keyboardSectionDesc"
	SettingsExtensionsSectionDesc Key = "settings.extensionsSectionDesc"
	SettingsExtensionsHostNote    Key = "settings.extensionsHostNote"
	SettingsFieldRequires         Key = "settings.fieldRequires"
	SettingsTspSectionDesc        Key = "settings.tspSectionDesc"
	SettingsAdvancedSectionDesc   Key = "settings.advancedSectionDesc"

	SettingsTabBar                Key = "settings.tabBar"
	SettingsTabBarDesc            Key = "settings.tabBarDesc"
	SettingsTabBarTop             Key = "settings.tabBarTop"
	SettingsTabBarLeft            Key = "settings.tabBarLeft"
	SettingsFocusFollowsCursor    Key = "settings.focusFollowsCursor"
	SettingsFocusFollowsDesc      Key = "settings.focusFollowsCursorDesc"
	SettingsFocusOff              Key = "settings.focusOff"
	SettingsFocusOn               Key = "settings.focusOn"
	SettingsFocusTerm             Key = "settings.focusTerm"
	SettingsConfirmQuit           Key = "settings.confirmQuit"
	SettingsConfirmQuitDesc       Key = "settings.confirmQuitDesc"
	SettingsHideAiButton          Key = "settings.hideAiButton"
	SettingsHideAiButtonDesc      Key = "settings.hideAiButtonDesc"
	SettingsPreviewShowHidden     Key = "settings.previewShowHidden"
	SettingsPreviewShowHiddenDesc Key = "settings.previewShowHiddenDesc"
	SettingsPreviewSort           Key = "settings.previewSort"
	SettingsPreviewSortDesc       Key = "settings.previewSortDesc"
	SettingsSortName              Key = "settings.sortName"
	SettingsSortModTime           Key = "settings.sortModTime"
	SettingsWebOpenInternal       Key = "settings.webOpenInternal"
	SettingsWebOpenInternalDesc   Key = "settings.webOpenInternalDesc"

	SettingsWindowTheme           Key = "settings.windowTheme"
	SettingsWindowThemeDesc       Key = "settings.windowThemeDesc"
	SettingsThemeSystem           Key = "settings.themeSystem"
	SettingsThemeLight            Key = "settings.themeLight"
	SettingsThemeDark             Key = "settings.themeDark"
	SettingsGlass                 Key = "settings.glass"
	SettingsGlassDesc             Key = "settings.glassDesc"
	SettingsGlassOff              Key = "settings.glassOff"
	SettingsGlassSubtle           Key = "settings.glassSubtle"
	SettingsGlassRegular          Key = "settings.glassRegular"
	SettingsWindowTransparent     Key = "settings.windowTransparent"
	SettingsWindowTransparentDesc Key = "settings.windowTransparentDesc"
	SettingsWindowBlur            Key = "settings.windowBlur"
	SettingsWindowBlurDesc        Key = "settings.windowBlurDesc"
	SettingsWindowOpacity         Key = "settings.windowOpacity"
	SettingsWindowOpacityDesc     Key = "settings.windowOpacityDesc"
	SettingsWindowBgColor         Key = "settings.windowBgColor"
	SettingsWindowBgColorDesc     Key = "settings.windowBgColorDesc"
	SettingsTermTheme             Key = "settings.termTheme"
	SettingsTermThemeDesc         Key = "settings.termThemeDesc"
	SettingsTermTransparency      Key = "settings.termTransparency"
	SettingsTermTransparencyDesc  Key = "settings.termTransparencyDesc"

	SettingsShellOpts            Key = "settings.shellOpts"
	SettingsShellOptsDesc        Key = "settings.shellOptsDesc"
	SettingsGitBashPath          Key = "settings.gitBashPath"
	SettingsGitBashPathDesc      Key = "settings.gitBashPathDesc"
	SettingsTermDisableWebGl     Key = "settings.termDisableWebGl"
	SettingsTermDisableWebGlDesc Key = "settings.termDisableWebGlDesc"
	SettingsTermOsc52            Key = "settings.termOsc52"
	SettingsTermOsc52Desc        Key = "settings.termOsc52Desc"
	SettingsOsc52Focus           Key = "settings.osc52Focus"
	SettingsOsc52Always          Key = "settings.osc52Always"
	SettingsTermSplitButtons     Key = "settings.termSplitButtons"
	SettingsTermSplitButtonsDesc Key = "settings.termSplitButtonsDesc"

	SettingsGlobalHotkey                Key = "settings.globalHotkey"
	SettingsGlobalHotkeyDesc            Key = "settings.globalHotkeyDesc"
	SettingsDisableCtrlShiftArrows      Key = "settings.disableCtrlShiftArrows"
	SettingsDisableCtrlShiftArrowsDesc  Key = "settings.disableCtrlShiftArrowsDesc"
	SettingsDisableCtrlShiftDisplay     Key = "settings.disableCtrlShiftDisplay"
	SettingsDisableCtrlShiftDisplayDesc Key = "settings.disableCtrlShiftDisplayDesc"
	SettingsMacOptionIsMeta             Key = "settings.macOptionIsMeta"
	SettingsMacOptionIsMetaDesc         Key = "settings.macOptionIsMetaDesc"
	SettingsAllowBracketedPaste         Key = "settings.allowBracketedPaste"
	SettingsAllowBracketedPasteDesc     Key = "settings.allowBracketedPasteDesc"

	SettingsPluginsEnabled         Key = "settings.pluginsEnabled"
	SettingsPluginsEnabledDesc     Key = "settings.pluginsEnabledDesc"
	SettingsPluginsUpdateCheck     Key = "settings.pluginsUpdateCheck"
	SettingsPluginsUpdateCheckDesc Key = "settings.pluginsUpdateCheckDesc"
	SettingsPluginsDisabled        Key = "settings.pluginsDisabled"
	SettingsPluginsDisabledDesc    Key = "settings.pluginsDisabledDesc"
	SettingsPluginsGrants          Key = "settings.pluginsGrants"
	SettingsPluginsGrantsDesc      Key = "settings.pluginsGrantsDesc"

	SettingsTspNative           Key = "settings.tspNative"
	SettingsTspNativeDesc       Key = "settings.tspNativeDesc"
	SettingsTspFoldWork         Key = "settings.tspFoldWork"
	SettingsTspFoldWorkDesc     Key = "settings.tspFoldWorkDesc"
	SettingsTspFoldFinished     Key = "settings.tspFoldFinished"
	SettingsTspFoldFinishedDesc Key = "settings.tspFoldFinishedDesc"
	SettingsTspFoldThinking     Key = "settings.tspFoldThinking"
	SettingsTspFoldThinkingDesc Key = "settings.tspFoldThinkingDesc"
	SettingsTspWrap             Key = "settings.tspWrap"
	SettingsTspWrapDesc         Key = "settings.tspWrapDesc"
	SettingsWrapWord            Key = "settings.wrapWord"
	SettingsWrapChar            Key = "settings.wrapChar"
	SettingsWrapNone            Key = "settings.wrapNone"
	SettingsTspChatStyle        Key = "settings.tspChatStyle"
	SettingsTspChatStyleDesc    Key = "settings.tspChatStyleDesc"
	SettingsChatReader          Key = "settings.chatReader"
	SettingsChatSpine           Key = "settings.chatSpine"
	SettingsChatConsole         Key = "settings.chatConsole"
	SettingsTspDiffStyle        Key = "settings.tspDiffStyle"
	SettingsTspDiffStyleDesc    Key = "settings.tspDiffStyleDesc"
	SettingsDiffInline          Key = "settings.diffInline"
	SettingsDiffSplit           Key = "settings.diffSplit"
	SettingsTspThoughtLines     Key = "settings.tspThoughtLines"
	SettingsTspThoughtLinesDesc Key = "settings.tspThoughtLinesDesc"
	SettingsTspContextBar       Key = "settings.tspContextBar"
	SettingsTspContextBarDesc   Key = "settings.tspContextBarDesc"

	SettingsHardwareAcceleration       Key = "settings.hardwareAcceleration"
	SettingsHardwareAccelerationDesc   Key = "settings.hardwareAccelerationDesc"
	SettingsMaxTabCacheSize            Key = "settings.maxTabCacheSize"
	SettingsMaxTabCacheSizeDesc        Key = "settings.maxTabCacheSizeDesc"
	SettingsTileGapSize                Key = "settings.tileGapSize"
	SettingsTileGapSizeDesc            Key = "settings.tileGapSizeDesc"
	SettingsMagnifiedOpacity           Key = "settings.magnifiedOpacity"
	SettingsMagnifiedOpacityDesc       Key = "settings.magnifiedOpacityDesc"
	SettingsMagnifiedSize              Key = "settings.magnifiedSize"
	SettingsMagnifiedSizeDesc          Key = "settings.magnifiedSizeDesc"
	SettingsMagnifiedBlurPrimary       Key = "settings.magnifiedBlurPrimary"
	SettingsMagnifiedBlurPrimaryDesc   Key = "settings.magnifiedBlurPrimaryDesc"
	SettingsMagnifiedBlurSecondary     Key = "settings.magnifiedBlurSecondary"
	SettingsMagnifiedBlurSecondaryDesc Key = "settings.magnifiedBlurSecondaryDesc"
	SettingsFullscreenOnLaunch         Key = "settings.fullscreenOnLaunch"
	SettingsFullscreenOnLaunchDesc     Key = "settings.fullscreenOnLaunchDesc"
	SettingsShowMenuBar                Key = "settings.showMenuBar"
	SettingsShowMenuBarDesc            Key = "settings.showMenuBarDesc"
	SettingsNativeTitleBar             Key = "settings.nativeTitleBar"
	SettingsNativeTitleBarDesc         Key = "settings.nativeTitleBarDesc"
	SettingsConfirmWindowClose         Key = "settings.confirmWindowClose"
	SettingsConfirmWindowCloseDesc     Key = "settings.confirmWindowCloseDesc"
	SettingsSaveLastWindow             Key = "settings.saveLastWindow"
	SettingsSaveLastWindowDesc         Key = "settings.saveLastWindowDesc"
	SettingsDebugWebGl                 Key = "settings.debugWebGl"
	SettingsDebugWebGlDesc             Key = "settings.debugWebGlDesc"
	SettingsAutoUpdate                 Key = "settings.autoUpdate"
	SettingsAutoUpdateDesc             Key = "settings.autoUpdateDesc"
	SettingsAutoUpdateChannel          Key = "settings.autoUpdateChannel"
	SettingsAutoUpdateChannelDesc      Key = "settings.autoUpdateChannelDesc"
	SettingsTelemetry                  Key = "settings.telemetry"
	SettingsTelemetryDesc              Key = "settings.telemetryDesc"

	SettingsHostOnlyBadge             Key = "settings.hostOnlyBadge"
	SettingsResetField                Key = "settings.resetField"
	SettingsResetFieldTitle           Key = "settings.resetFieldTitle"
	SettingsDiscard                   Key = "settings.discard"
	SettingsAppearancePreview         Key = "settings.appearancePreview"
	SettingsAppearancePreviewSummary  Key = "settings.appearancePreviewSummary"
	SettingsTermThemeFollowAppearance Key = "settings.termThemeFollowAppearance"
	SettingsKeyboardHintsTitle        Key = "settings.keyboardHintsTitle"
	SettingsKeyboardHintsHint         Key = "settings.keyboardHintsHint"
	SettingsShortcutOpenSettings      Key = "settings.shortcutOpenSettings"
	SettingsShortcutSearchSettings    Key = "settings.shortcutSearchSettings"
	SettingsShortcutCloseModal        Key = "settings.shortcutCloseModal"
	SettingsShortcutNewBlock          Key = "settings.shortcutNewBlock"
	SettingsShortcutNewTab            Key = "settings.shortcutNewTab"
	SettingsShortcutSplitRight        Key = "settings.shortcutSplitRight"
	SettingsShortcutSplitDown         Key = "settings.shortcutSplitDown"
	SettingsShortcutSwitchTab         Key = "settings.shortcutSwitchTab"
	SettingsShortcutFocusPane         Key = "settings.shortcutFocusPane"
	SettingsShortcutAiPanel           Key = "settings.shortcutAiPanel"
)

func init() {
	messages := map[Key][2]string{
		SettingsNavAppearance: {"Appearance", "外观"},
		SettingsNavKeyboard:   {"Keyboard", "键盘"},
		SettingsNavExtensions: {"Extensions", "扩展"},
		SettingsNavTsp:        {"TSP", "TSP"},
		SettingsNavAdvanced:   {"Advanced", "高级"},

		SettingsAppearanceSectionDesc: {"Theme, glass, terminal colors and window surfaces.", "主题、玻璃效果、终端配色与窗口表面。"},
		SettingsKeyboardSectionDesc:   {"Shortcuts, paste, newline and Meta key behavior.", "快捷键、粘贴、换行与 Meta 键行为。"},
		SettingsExtensionsSectionDesc: {"Enable plugins, control updates and manage disabled plugins and grants.", "启用插件、控制更新并管理已禁用插件与授权。"},
		SettingsExtensionsHostNote:    {"Plugin loading is provided by Zeta Code. These settings store Terminal-side extension policy; install and enable plugins from Plugin management.", "插件加载由 Zeta Code 提供。这些设置保存终端侧的扩展策略；请在插件管理页面安装和启用插件。"},
		SettingsFieldRequires:         {"Requires %s", "需要先启用 %s"},
		SettingsTspSectionDesc:        {"Native TSP renderer, folding, wrapping, chat style and context display.", "原生 TSP 渲染器、折叠、换行、聊天样式与上下文显示。"},
		SettingsAdvancedSectionDesc:   {"Window internals, magnified pane tuning and diagnostics.", "窗口内部参数、放大窗格调整与诊断。"},

		SettingsTabBar:                {"Tab bar position", "标签栏位置"},
		SettingsTabBarDesc:            {"Keep terminal tabs along the top or in the left rail.", "将终端标签页放在顶部或左侧栏。"},
		SettingsTabBarTop:             {"Top", "顶部"},
		SettingsTabBarLeft:            {"Left", "左侧"},
		SettingsFocusFollowsCursor:    {"Focus follows cursor", "焦点跟随光标"},
		SettingsFocusFollowsDesc:      {"Move keyboard focus when the pointer enters another pane.", "指针进入其他窗格时移动键盘焦点。"},
		SettingsFocusOff:              {"Off", "关闭"},
		SettingsFocusOn:               {"On", "开启"},
		SettingsFocusTerm:             {"Terminal only", "仅终端"},
		SettingsConfirmQuit:           {"Confirm before quitting", "退出前确认"},
		SettingsConfirmQuitDesc:       {"Ask before closing the application with running sessions.", "在存在运行中的会话时关闭应用前询问。"},
		SettingsHideAiButton:          {"Hide AI button", "隐藏 AI 按钮"},
		SettingsHideAiButtonDesc:      {"Hide the AI shortcut in the tab bar.", "隐藏标签栏中的 AI 快捷按钮。"},
		SettingsPreviewShowHidden:     {"Show hidden files", "显示隐藏文件"},
		SettingsPreviewShowHiddenDesc: {"Show dotfiles in preview directory listings.", "在预览目录列表中显示点文件。"},
		SettingsPreviewSort:           {"Default file sort", "默认文件排序"},
		SettingsPreviewSortDesc:       {"Sort order used by preview directory listings.", "预览目录列表使用的排序方式。"},
		SettingsSortName:              {"Name", "名称"},
		SettingsSortModTime:           {"Modified time", "修改时间"},
		SettingsWebOpenInternal:       {"Open links internally", "在内部打开链接"},
		SettingsWebOpenInternalDesc:   {"Open external links in a browser block instead of the system browser.", "在浏览器区块而非系统浏览器中打开外部链接。"},

		SettingsWindowTheme:           {"Application theme", "应用主题"},
		SettingsWindowThemeDesc:       {"System follows the operating system; Light and Dark force one.", "跟随系统使用系统外观；浅色和深色强制使用对应主题。"},
		SettingsThemeSystem:           {"System", "跟随系统"},
		SettingsThemeLight:            {"Light", "浅色"},
		SettingsThemeDark:             {"Dark", "深色"},
		SettingsGlass:                 {"Window glass", "窗口玻璃效果"},
		SettingsGlassDesc:             {"Glass effect strength for the window chrome and surfaces.", "窗口边框与表面的玻璃效果强度。"},
		SettingsGlassOff:              {"Off", "关闭"},
		SettingsGlassSubtle:           {"Subtle", "轻柔"},
		SettingsGlassRegular:          {"Regular", "标准"},
		SettingsWindowTransparent:     {"Transparent window", "透明窗口"},
		SettingsWindowTransparentDesc: {"Let the desktop show through the window background.", "允许桌面透过窗口背景显示。"},
		SettingsWindowBlur:            {"Blur behind window", "窗口背景模糊"},
		SettingsWindowBlurDesc:        {"Blur content behind a transparent window.", "模糊透明窗口背后的内容。"},
		SettingsWindowOpacity:         {"Window opacity", "窗口不透明度"},
		SettingsWindowOpacityDesc:     {"Opacity of the window background when transparency is enabled.", "启用透明时窗口背景的不透明度。"},
		SettingsWindowBgColor:         {"Window background color", "窗口背景颜色"},
		SettingsWindowBgColorDesc:     {"CSS color used as the main window background.", "用作主窗口背景的 CSS 颜色。"},
		SettingsTermTheme:             {"Terminal theme", "终端主题"},
		SettingsTermThemeDesc:         {"Color theme for terminal panes; default follows the app appearance, default-dark/default-light are built in.", "终端窗格的配色主题；default 跟随应用外观，内置 default-dark/default-light。"},
		SettingsTermTransparency:      {"Terminal transparency", "终端透明度"},
		SettingsTermTransparencyDesc:  {"Background transparency for terminal panes (0–1).", "终端窗格的背景透明度（0–1）。"},

		SettingsShellOpts:            {"Shell arguments", "Shell 参数"},
		SettingsShellOptsDesc:        {"Extra arguments passed when starting the default shell.", "启动默认 Shell 时附加的参数。"},
		SettingsGitBashPath:          {"Git Bash path", "Git Bash 路径"},
		SettingsGitBashPathDesc:      {"Path to bash.exe when using Git Bash on Windows.", "Windows 上使用 Git Bash 时 bash.exe 的路径。"},
		SettingsTermDisableWebGl:     {"Disable WebGL renderer", "禁用 WebGL 渲染器"},
		SettingsTermDisableWebGlDesc: {"Use the default canvas renderer instead of WebGL.", "使用默认画布渲染器而非 WebGL。"},
		SettingsTermOsc52:            {"Clipboard (OSC 52)", "剪贴板（OSC 52）"},
		SettingsTermOsc52Desc:        {"Allow terminal programs to write to the clipboard via OSC 52.", "允许终端程序通过 OSC 52 写入剪贴板。"},
		SettingsOsc52Focus:           {"Focused only", "仅聚焦时"},
		SettingsOsc52Always:          {"Always", "始终"},
		SettingsTermSplitButtons:     {"Show split buttons", "显示分屏按钮"},
		SettingsTermSplitButtonsDesc: {"Show pane split buttons in block headers.", "在区块标题栏显示窗格分屏按钮。"},

		SettingsGlobalHotkey:                {"Global hotkey", "全局快捷键"},
		SettingsGlobalHotkeyDesc:            {"System-wide shortcut that shows or hides the Terminal window.", "显示或隐藏终端窗口的系统级快捷键。"},
		SettingsDisableCtrlShiftArrows:      {"Disable Ctrl+Shift+Arrow shortcuts", "禁用 Ctrl+Shift+方向键快捷键"},
		SettingsDisableCtrlShiftArrowsDesc:  {"Pass Ctrl+Shift+Arrow keys to terminal programs instead of switching panes.", "将 Ctrl+Shift+方向键传给终端程序而不是切换窗格。"},
		SettingsDisableCtrlShiftDisplay:     {"Disable Ctrl+Shift display shortcuts", "禁用 Ctrl+Shift 显示快捷键"},
		SettingsDisableCtrlShiftDisplayDesc: {"Pass Ctrl+Shift display keys to terminal programs.", "将 Ctrl+Shift 显示相关按键传给终端程序。"},
		SettingsMacOptionIsMeta:             {"Option as Meta", "Option 作为 Meta"},
		SettingsMacOptionIsMetaDesc:         {"Treat the macOS Option key as Meta in terminal programs.", "在终端程序中将 macOS Option 键视为 Meta。"},
		SettingsAllowBracketedPaste:         {"Allow bracketed paste", "允许括号粘贴"},
		SettingsAllowBracketedPasteDesc:     {"Send bracketed paste sequences to terminal programs that request them.", "向请求括号粘贴的终端程序发送括号粘贴序列。"},

		SettingsPluginsEnabled:         {"Enable extensions", "启用扩展"},
		SettingsPluginsEnabledDesc:     {"Load local extensions and plugins in Terminal and agent sessions.", "在终端与智能体会话中加载本地扩展和插件。"},
		SettingsPluginsUpdateCheck:     {"Check for plugin updates", "检查插件更新"},
		SettingsPluginsUpdateCheckDesc: {"Check for plugin updates on startup.", "启动时检查插件更新。"},
		SettingsPluginsDisabled:        {"Disabled plugin IDs", "已禁用插件 ID"},
		SettingsPluginsDisabledDesc:    {"Comma-separated plugin IDs that stay disabled even when installed.", "以逗号分隔的插件 ID，即使已安装也保持禁用。"},
		SettingsPluginsGrants:          {"Plugin permission grants", "插件权限授权"},
		SettingsPluginsGrantsDesc:      {"Comma-separated plugin:permission grants approved for plugins.", "以逗号分隔的 plugin:permission 授权条目。"},

		SettingsTspNative:           {"Native TSP renderer", "原生 TSP 渲染器"},
		SettingsTspNativeDesc:       {"Render agent surfaces with the native MyGo TSP renderer.", "使用原生 MyGo TSP 渲染器渲染智能体界面。"},
		SettingsTspFoldWork:         {"Fold agent work", "折叠智能体工作"},
		SettingsTspFoldWorkDesc:     {"Group tool calls and thoughts under a single work summary row.", "将工具调用与思考归组到单个工作摘要行。"},
		SettingsTspFoldFinished:     {"Fold finished work", "折叠已完成工作"},
		SettingsTspFoldFinishedDesc: {"Show a finished work run as its summary head and tool icons.", "将已完成的工作显示为摘要标题与工具图标。"},
		SettingsTspFoldThinking:     {"Fold thoughts", "折叠思考"},
		SettingsTspFoldThinkingDesc: {"Show each thought as a summary row that opens into its steps.", "将每条思考显示为可展开的摘要行。"},
		SettingsTspWrap:             {"Text wrapping", "文本换行"},
		SettingsTspWrapDesc:         {"How TSP text wraps when it reaches the surface edge.", "TSP 文本到达界面边缘时的换行方式。"},
		SettingsWrapWord:            {"Word", "按词"},
		SettingsWrapChar:            {"Character", "按字符"},
		SettingsWrapNone:            {"None", "无"},
		SettingsTspChatStyle:        {"Chat style", "聊天样式"},
		SettingsTspChatStyleDesc:    {"Chat transcript style in TSP surfaces.", "TSP 界面中的聊天记录样式。"},
		SettingsChatReader:          {"Reader", "阅读"},
		SettingsChatSpine:           {"Spine", "时间线"},
		SettingsChatConsole:         {"Console", "控制台"},
		SettingsTspDiffStyle:        {"Diff layout", "差异布局"},
		SettingsTspDiffStyleDesc:    {"Lay out edits inline or side by side in TSP surfaces.", "在 TSP 界面中以内联或并排方式显示编辑差异。"},
		SettingsDiffInline:          {"Inline", "内联"},
		SettingsDiffSplit:           {"Split", "并排"},
		SettingsTspThoughtLines:     {"Show thought lines", "显示思考行"},
		SettingsTspThoughtLinesDesc: {"Show reasoning and thought lines in TSP surfaces.", "在 TSP 界面中显示推理与思考行。"},
		SettingsTspContextBar:       {"Show context bar", "显示上下文栏"},
		SettingsTspContextBarDesc:   {"Show the context usage bar in TSP surfaces.", "在 TSP 界面中显示上下文使用栏。"},

		SettingsHardwareAcceleration:       {"Disable hardware acceleration", "禁用硬件加速"},
		SettingsHardwareAccelerationDesc:   {"Turn off GPU acceleration for the application window.", "关闭应用窗口的 GPU 加速。"},
		SettingsMaxTabCacheSize:            {"Tab cache size", "标签页缓存数量"},
		SettingsMaxTabCacheSizeDesc:        {"Maximum number of tab views kept warm in memory.", "内存中保持活跃的标签页视图数量上限。"},
		SettingsTileGapSize:                {"Pane gap size", "窗格间距"},
		SettingsTileGapSizeDesc:            {"Gap in pixels between tiled panes.", "平铺窗格之间的间距（像素）。"},
		SettingsMagnifiedOpacity:           {"Magnified pane opacity", "放大窗格不透明度"},
		SettingsMagnifiedOpacityDesc:       {"Opacity of the magnified pane backdrop (0–1).", "放大窗格背景的不透明度（0–1）。"},
		SettingsMagnifiedSize:              {"Magnified pane scale", "放大窗格比例"},
		SettingsMagnifiedSizeDesc:          {"Size of a magnified pane relative to the window (0.5–1).", "放大窗格相对窗口的大小（0.5–1）。"},
		SettingsMagnifiedBlurPrimary:       {"Magnified pane blur (primary)", "放大窗格模糊（主）"},
		SettingsMagnifiedBlurPrimaryDesc:   {"Primary background blur radius in pixels for magnified panes.", "放大窗格的主背景模糊半径（像素）。"},
		SettingsMagnifiedBlurSecondary:     {"Magnified pane blur (secondary)", "放大窗格模糊（次）"},
		SettingsMagnifiedBlurSecondaryDesc: {"Secondary background blur radius in pixels for magnified panes.", "放大窗格的次背景模糊半径（像素）。"},
		SettingsFullscreenOnLaunch:         {"Fullscreen on launch", "启动时全屏"},
		SettingsFullscreenOnLaunchDesc:     {"Open new windows in fullscreen mode.", "以全屏模式打开新窗口。"},
		SettingsShowMenuBar:                {"Show menu bar", "显示菜单栏"},
		SettingsShowMenuBarDesc:            {"Show the application menu bar in the window.", "在窗口中显示应用菜单栏。"},
		SettingsNativeTitleBar:             {"Native title bar", "原生标题栏"},
		SettingsNativeTitleBarDesc:         {"Use the operating system title bar instead of the in-window title bar.", "使用操作系统标题栏而非窗口内标题栏。"},
		SettingsConfirmWindowClose:         {"Confirm window close", "关闭窗口前确认"},
		SettingsConfirmWindowCloseDesc:     {"Ask before closing a window with active sessions.", "关闭仍有活动会话的窗口前询问。"},
		SettingsSaveLastWindow:             {"Restore last window", "恢复上次窗口"},
		SettingsSaveLastWindowDesc:         {"Reopen the last window layout on startup.", "启动时恢复上次的窗口布局。"},
		SettingsDebugWebGl:                 {"Log WebGL status", "记录 WebGL 状态"},
		SettingsDebugWebGlDesc:             {"Write terminal WebGL diagnostics to the log.", "将终端 WebGL 诊断信息写入日志。"},
		SettingsAutoUpdate:                 {"Automatic updates", "自动更新"},
		SettingsAutoUpdateDesc:             {"Check for Zeta Terminal updates in the background.", "在后台检查 Zeta Terminal 更新。"},
		SettingsAutoUpdateChannel:          {"Update channel", "更新通道"},
		SettingsAutoUpdateChannelDesc:      {"Release channel used by the updater (for example latest or beta).", "更新器使用的发布通道（例如 latest 或 beta）。"},
		SettingsTelemetry:                  {"Anonymous telemetry", "匿名遥测"},
		SettingsTelemetryDesc:              {"Send anonymous usage statistics to help improve the app.", "发送匿名使用统计以帮助改进应用。"},

		SettingsHostOnlyBadge:             {"Host-only setting — no direct effect in the native window.", "仅宿主生效——在原生窗口中没有直接效果。"},
		SettingsResetField:                {"Reset to default", "恢复默认"},
		SettingsResetFieldTitle:           {"Reset %s to default", "将 %s 恢复默认"},
		SettingsDiscard:                   {"Discard changes", "放弃更改"},
		SettingsAppearancePreview:         {"Appearance preview", "外观预览"},
		SettingsAppearancePreviewSummary:  {"Theme: %s · Glass: %s", "主题：%s · 玻璃：%s"},
		SettingsTermThemeFollowAppearance: {"Follow appearance", "跟随外观"},
		SettingsKeyboardHintsTitle:        {"Keyboard shortcuts", "键盘快捷键"},
		SettingsKeyboardHintsHint:         {"Common app shortcuts. Per-command keybinding recording is not available yet.", "常用应用快捷键。暂不支持按命令录制键位。"},
		SettingsShortcutOpenSettings:      {"Open settings", "打开设置"},
		SettingsShortcutSearchSettings:    {"Focus settings search", "聚焦设置搜索"},
		SettingsShortcutCloseModal:        {"Close settings or dialog", "关闭设置或对话框"},
		SettingsShortcutNewBlock:          {"New block", "新建区块"},
		SettingsShortcutNewTab:            {"New tab", "新建标签页"},
		SettingsShortcutSplitRight:        {"Split right", "向右分屏"},
		SettingsShortcutSplitDown:         {"Split down", "向下分屏"},
		SettingsShortcutSwitchTab:         {"Switch tab", "切换标签页"},
		SettingsShortcutFocusPane:         {"Focus next pane", "聚焦下一个窗格"},
		SettingsShortcutAiPanel:           {"Toggle AI panel", "切换 AI 面板"},
	}
	for key, pair := range messages {
		catalog[LocaleEnglish][key] = pair[0]
		catalog[LocaleChinese][key] = pair[1]
	}
}
