// Copyright 2026, Linxira OS
// SPDX-License-Identifier: Apache-2.0

import defaultSettings from "../../../../pkg/wconfig/defaultconfig/settings.json";
import type { MessageKey } from "../../../i18n";

export type SettingsPageId =
    "general" | "appearance" | "terminal" | "notifications" | "agents" | "keyboard" | "extensions" | "tsp" | "advanced";

export type SettingsFieldKind = "boolean" | "string" | "number" | "select" | "stringlist";

/** Interface density shared with Zeta Code: simple shows curated starter surfaces. */
export type SettingsTier = "simple" | "advanced";
export type SettingsMode = SettingsTier;

export interface SettingsOptionSpec {
    value: string;
    labelKey?: MessageKey;
    label?: string;
}

export interface SettingsFieldSpec {
    key: keyof SettingsType & string;
    page: SettingsPageId;
    labelKey: MessageKey;
    descriptionKey: MessageKey;
    kind: SettingsFieldKind;
    /** Discovery tier; omitted means advanced. */
    tier?: SettingsTier;
    options?: SettingsOptionSpec[];
    /** Options filled from runtime data (installed terminal themes or locales). */
    dynamicOptions?: "termthemes" | "locales";
    min?: number;
    max?: number;
    step?: number;
    /** The control displays the opposite of the stored boolean. */
    invert?: boolean;
    placeholder?: string;
    /** The control stays disabled unless another setting holds this raw value. */
    disabledWhen?: { key: keyof SettingsType & string; value: unknown };
    /** Optional visual group heading inside a page. */
    sectionKey?: MessageKey;
}

export interface SettingsPageSpec {
    id: SettingsPageId;
    labelKey: MessageKey;
    descriptionKey: MessageKey;
    icon: string;
    /** Discovery tier; omitted means advanced and hidden in Simple mode. */
    tier?: SettingsTier;
}

export const SETTINGS_PAGES: readonly SettingsPageSpec[] = [
    {
        id: "general",
        labelKey: "settings.page.general",
        descriptionKey: "settings.page.generalDesc",
        icon: "fa-sliders",
        tier: "simple",
    },
    {
        id: "appearance",
        labelKey: "settings.page.appearance",
        descriptionKey: "settings.page.appearanceDesc",
        icon: "fa-palette",
        tier: "simple",
    },
    {
        id: "terminal",
        labelKey: "settings.page.terminal",
        descriptionKey: "settings.page.terminalDesc",
        icon: "fa-terminal",
        tier: "simple",
    },
    {
        id: "notifications",
        labelKey: "settings.page.notifications",
        descriptionKey: "settings.page.notificationsDesc",
        icon: "fa-bell",
        tier: "simple",
    },
    { id: "agents", labelKey: "settings.page.agents", descriptionKey: "settings.page.agentsDesc", icon: "fa-robot" },
    {
        id: "keyboard",
        labelKey: "settings.page.keyboard",
        descriptionKey: "settings.page.keyboardDesc",
        icon: "fa-keyboard",
    },
    {
        id: "extensions",
        labelKey: "settings.page.extensions",
        descriptionKey: "settings.page.extensionsDesc",
        icon: "fa-puzzle-piece",
    },
    {
        id: "tsp",
        labelKey: "settings.page.tsp",
        descriptionKey: "settings.page.tspDesc",
        icon: "fa-comments",
        tier: "simple",
    },
    {
        id: "advanced",
        labelKey: "settings.page.advanced",
        descriptionKey: "settings.page.advancedDesc",
        icon: "fa-wrench",
    },
];

export const SETTINGS_FIELDS: readonly SettingsFieldSpec[] = [
    // General
    {
        key: "app:language",
        page: "general",
        labelKey: "terminal.language",
        descriptionKey: "settings.languageDescription",
        kind: "select",
        tier: "simple",
        dynamicOptions: "locales",
    },
    {
        key: "app:uimode",
        page: "general",
        labelKey: "settings.field.interfaceMode",
        descriptionKey: "settings.field.interfaceModeDesc",
        kind: "select",
        tier: "simple",
        options: [
            { value: "simple", labelKey: "settings.opt.simple" },
            { value: "advanced", labelKey: "settings.opt.advanced" },
        ],
    },
    {
        key: "app:defaultnewblock",
        page: "general",
        labelKey: "settings.field.defaultNewBlock",
        descriptionKey: "settings.field.defaultNewBlockDesc",
        kind: "select",
        tier: "simple",
        options: [
            { value: "term", labelKey: "settings.opt.term" },
            { value: "web", labelKey: "settings.opt.web" },
            { value: "preview", labelKey: "settings.opt.preview" },
        ],
    },
    {
        key: "app:tabbar",
        page: "general",
        labelKey: "settings.field.tabBar",
        descriptionKey: "settings.field.tabBarDesc",
        kind: "select",
        tier: "simple",
        options: [
            { value: "top", labelKey: "settings.opt.top" },
            { value: "left", labelKey: "settings.opt.left" },
        ],
    },
    {
        key: "app:focusfollowscursor",
        page: "general",
        labelKey: "settings.field.focusFollowsCursor",
        descriptionKey: "settings.field.focusFollowsCursorDesc",
        kind: "select",
        tier: "simple",
        options: [
            { value: "off", labelKey: "common.off" },
            { value: "on", labelKey: "settings.opt.focusOn" },
            { value: "term", labelKey: "settings.opt.focusTerm" },
        ],
    },
    {
        key: "app:confirmquit",
        page: "general",
        labelKey: "settings.field.confirmQuit",
        descriptionKey: "settings.field.confirmQuitDesc",
        kind: "boolean",
        tier: "simple",
    },
    {
        key: "app:hideaibutton",
        page: "general",
        labelKey: "settings.field.hideAiButton",
        descriptionKey: "settings.field.hideAiButtonDesc",
        kind: "boolean",
        tier: "simple",
    },
    {
        key: "window:layout",
        page: "general",
        labelKey: "settings.field.windowLayout",
        descriptionKey: "settings.field.windowLayoutDesc",
        kind: "select",
        tier: "simple",
        options: [
            { value: "tiled", labelKey: "settings.opt.tiled" },
            { value: "sidebar", labelKey: "settings.opt.sidebar" },
            { value: "studio", labelKey: "settings.opt.studio" },
            { value: "floating", labelKey: "settings.opt.floating" },
            { value: "dock", labelKey: "settings.opt.dock" },
        ],
    },
    {
        key: "window:reducedmotion",
        page: "general",
        labelKey: "settings.field.reducedMotion",
        descriptionKey: "settings.field.reducedMotionDesc",
        kind: "boolean",
        tier: "simple",
    },
    {
        key: "window:confirmclose",
        page: "general",
        labelKey: "settings.field.confirmWindowClose",
        descriptionKey: "settings.field.confirmWindowCloseDesc",
        kind: "boolean",
        tier: "simple",
    },
    {
        key: "window:savelastwindow",
        page: "general",
        labelKey: "settings.field.saveLastWindow",
        descriptionKey: "settings.field.saveLastWindowDesc",
        kind: "boolean",
    },
    {
        key: "tab:confirmclose",
        page: "general",
        labelKey: "settings.field.confirmTabClose",
        descriptionKey: "settings.field.confirmTabCloseDesc",
        kind: "boolean",
        tier: "simple",
    },
    {
        key: "preview:defaultsort",
        page: "general",
        labelKey: "settings.field.previewSort",
        descriptionKey: "settings.field.previewSortDesc",
        kind: "select",
        options: [
            { value: "name", labelKey: "settings.opt.name" },
            { value: "modtime", labelKey: "settings.opt.modtime" },
        ],
    },
    {
        key: "preview:showhiddenfiles",
        page: "general",
        labelKey: "settings.field.previewHidden",
        descriptionKey: "settings.field.previewHiddenDesc",
        kind: "boolean",
    },
    {
        key: "web:defaulturl",
        page: "general",
        labelKey: "settings.field.webHome",
        descriptionKey: "settings.field.webHomeDesc",
        kind: "string",
        placeholder: "https://",
    },
    {
        key: "web:defaultsearch",
        page: "general",
        labelKey: "settings.field.webSearch",
        descriptionKey: "settings.field.webSearchDesc",
        kind: "string",
        placeholder: "https://www.google.com/search?q={query}",
    },
    {
        key: "web:openlinksinternally",
        page: "general",
        labelKey: "settings.field.webOpenInternal",
        descriptionKey: "settings.field.webOpenInternalDesc",
        kind: "boolean",
    },
    {
        key: "app:addmenuhoverdelay",
        page: "general",
        labelKey: "settings.field.menuHoverDelay",
        descriptionKey: "settings.field.menuHoverDelayDesc",
        kind: "number",
        min: 0,
        max: 5000,
        step: 50,
    },
    {
        key: "autoupdate:enabled",
        page: "general",
        labelKey: "settings.field.autoUpdate",
        descriptionKey: "settings.field.autoUpdateDesc",
        kind: "boolean",
        tier: "simple",
    },
    {
        key: "autoupdate:channel",
        page: "general",
        labelKey: "settings.field.autoUpdateChannel",
        descriptionKey: "settings.field.autoUpdateChannelDesc",
        kind: "string",
        tier: "simple",
        placeholder: "latest",
    },
    {
        key: "telemetry:enabled",
        page: "general",
        labelKey: "settings.field.telemetry",
        descriptionKey: "settings.field.telemetryDesc",
        kind: "boolean",
    },

    // Appearance
    {
        key: "window:theme",
        page: "appearance",
        labelKey: "settings.field.windowTheme",
        descriptionKey: "settings.field.windowThemeDesc",
        sectionKey: "settings.section.theme",
        kind: "select",
        tier: "simple",
        options: [
            { value: "system", labelKey: "settings.opt.system" },
            { value: "light", labelKey: "settings.opt.light" },
            { value: "dark", labelKey: "settings.opt.dark" },
        ],
    },
    {
        key: "window:glass",
        page: "appearance",
        labelKey: "settings.field.windowGlass",
        descriptionKey: "settings.field.windowGlassDesc",
        sectionKey: "settings.section.theme",
        kind: "select",
        tier: "simple",
        options: [
            { value: "off", labelKey: "settings.opt.off" },
            { value: "subtle", labelKey: "settings.opt.subtle" },
            { value: "regular", labelKey: "settings.opt.regular" },
        ],
    },
    {
        key: "window:transparent",
        page: "appearance",
        labelKey: "settings.field.windowTransparent",
        descriptionKey: "settings.field.windowTransparentDesc",
        sectionKey: "settings.section.window",
        kind: "boolean",
        tier: "simple",
    },
    {
        key: "window:blur",
        page: "appearance",
        labelKey: "settings.field.windowBlur",
        descriptionKey: "settings.field.windowBlurDesc",
        sectionKey: "settings.section.window",
        kind: "boolean",
        tier: "simple",
    },
    {
        key: "window:opacity",
        page: "appearance",
        labelKey: "settings.field.windowOpacity",
        descriptionKey: "settings.field.windowOpacityDesc",
        sectionKey: "settings.section.window",
        kind: "number",
        tier: "simple",
        min: 0,
        max: 1,
        step: 0.05,
    },
    {
        key: "window:bgcolor",
        page: "appearance",
        labelKey: "settings.field.windowBgColor",
        descriptionKey: "settings.field.windowBgColorDesc",
        sectionKey: "settings.section.window",
        kind: "string",
        placeholder: "#121216",
    },
    {
        key: "term:theme",
        page: "appearance",
        labelKey: "settings.field.termTheme",
        descriptionKey: "settings.field.termThemeDesc",
        sectionKey: "settings.section.theme",
        kind: "select",
        tier: "simple",
        dynamicOptions: "termthemes",
    },
    {
        key: "term:fontfamily",
        page: "appearance",
        labelKey: "settings.field.termFontFamily",
        descriptionKey: "settings.field.termFontFamilyDesc",
        sectionKey: "settings.section.terminal",
        kind: "string",
        tier: "simple",
        placeholder: "monospace",
    },
    {
        key: "term:fontsize",
        page: "appearance",
        labelKey: "settings.field.termFontSize",
        descriptionKey: "settings.field.termFontSizeDesc",
        sectionKey: "settings.section.terminal",
        kind: "number",
        tier: "simple",
        min: 4,
        max: 64,
        step: 1,
    },
    {
        key: "term:fontweight",
        page: "appearance",
        labelKey: "settings.field.termFontWeight",
        descriptionKey: "settings.field.termFontWeightDesc",
        sectionKey: "settings.section.terminal",
        kind: "number",
        min: 100,
        max: 900,
        step: 100,
    },
    {
        key: "term:lineheight",
        page: "appearance",
        labelKey: "settings.field.termLineHeight",
        descriptionKey: "settings.field.termLineHeightDesc",
        sectionKey: "settings.section.terminal",
        kind: "number",
        tier: "simple",
        min: 1,
        max: 2,
        step: 0.05,
    },
    {
        key: "term:cursor",
        page: "appearance",
        labelKey: "settings.field.termCursor",
        descriptionKey: "settings.field.termCursorDesc",
        sectionKey: "settings.section.terminal",
        kind: "select",
        tier: "simple",
        options: [
            { value: "block", labelKey: "settings.opt.block" },
            { value: "bar", labelKey: "settings.opt.bar" },
            { value: "underline", labelKey: "settings.opt.underline" },
        ],
    },
    {
        key: "term:cursorblink",
        page: "appearance",
        labelKey: "settings.field.termCursorBlink",
        descriptionKey: "settings.field.termCursorBlinkDesc",
        sectionKey: "settings.section.terminal",
        kind: "boolean",
        tier: "simple",
    },
    {
        key: "editor:minimapenabled",
        page: "appearance",
        labelKey: "settings.field.editorMinimap",
        descriptionKey: "settings.field.editorMinimapDesc",
        sectionKey: "settings.section.editor",
        kind: "boolean",
        tier: "simple",
    },
    {
        key: "editor:stickyscrollenabled",
        page: "appearance",
        labelKey: "settings.field.editorStickyScroll",
        descriptionKey: "settings.field.editorStickyScrollDesc",
        sectionKey: "settings.section.editor",
        kind: "boolean",
    },
    {
        key: "editor:wordwrap",
        page: "appearance",
        labelKey: "settings.field.editorWordWrap",
        descriptionKey: "settings.field.editorWordWrapDesc",
        sectionKey: "settings.section.editor",
        kind: "boolean",
        tier: "simple",
    },
    {
        key: "editor:fontsize",
        page: "appearance",
        labelKey: "settings.field.editorFontSize",
        descriptionKey: "settings.field.editorFontSizeDesc",
        sectionKey: "settings.section.editor",
        kind: "number",
        tier: "simple",
        min: 6,
        max: 64,
        step: 1,
    },
    {
        key: "editor:inlinediff",
        page: "appearance",
        labelKey: "settings.field.editorInlineDiff",
        descriptionKey: "settings.field.editorInlineDiffDesc",
        sectionKey: "settings.section.editor",
        kind: "boolean",
        tier: "simple",
    },
    {
        key: "markdown:fontsize",
        page: "appearance",
        labelKey: "settings.field.markdownFontSize",
        descriptionKey: "settings.field.markdownFontSizeDesc",
        sectionKey: "settings.section.editor",
        kind: "number",
        tier: "simple",
        min: 6,
        max: 64,
        step: 1,
    },
    {
        key: "markdown:fixedfontsize",
        page: "appearance",
        labelKey: "settings.field.markdownFixedFontSize",
        descriptionKey: "settings.field.markdownFixedFontSizeDesc",
        sectionKey: "settings.section.editor",
        kind: "number",
        tier: "simple",
        min: 6,
        max: 64,
        step: 1,
    },

    // Terminal
    {
        key: "term:localshellpath",
        page: "terminal",
        labelKey: "settings.field.shellPath",
        descriptionKey: "settings.shellHint",
        kind: "string",
        tier: "simple",
        placeholder: "nu",
    },
    {
        key: "term:localshellopts",
        page: "terminal",
        labelKey: "settings.field.shellOpts",
        descriptionKey: "settings.field.shellOptsDesc",
        kind: "stringlist",
        placeholder: "--login",
    },
    {
        key: "term:gitbashpath",
        page: "terminal",
        labelKey: "settings.field.gitBashPath",
        descriptionKey: "settings.field.gitBashPathDesc",
        kind: "string",
    },
    {
        key: "term:scrollback",
        page: "terminal",
        labelKey: "settings.field.scrollback",
        descriptionKey: "settings.field.scrollbackDesc",
        kind: "number",
        tier: "simple",
        min: 0,
        max: 50000,
        step: 100,
    },
    {
        key: "term:copyonselect",
        page: "terminal",
        labelKey: "settings.field.copyOnSelect",
        descriptionKey: "settings.field.copyOnSelectDesc",
        kind: "boolean",
        tier: "simple",
    },
    {
        key: "term:trimtrailingwhitespace",
        page: "terminal",
        labelKey: "settings.field.trimWhitespace",
        descriptionKey: "settings.field.trimWhitespaceDesc",
        kind: "boolean",
        tier: "simple",
    },
    {
        key: "term:durable",
        page: "terminal",
        labelKey: "settings.field.durable",
        descriptionKey: "settings.field.durableDesc",
        kind: "boolean",
    },
    {
        key: "term:disablewebgl",
        page: "terminal",
        labelKey: "settings.field.webGl",
        descriptionKey: "settings.field.webGlDesc",
        kind: "boolean",
        invert: true,
    },
    {
        key: "term:disableinlineimages",
        page: "terminal",
        labelKey: "settings.field.inlineImages",
        descriptionKey: "settings.field.inlineImagesDesc",
        kind: "boolean",
        tier: "simple",
        invert: true,
    },
    {
        key: "term:osc52",
        page: "terminal",
        labelKey: "settings.field.osc52",
        descriptionKey: "settings.field.osc52Desc",
        kind: "select",
        options: [
            { value: "focus", labelKey: "settings.opt.focus" },
            { value: "always", labelKey: "settings.opt.always" },
        ],
    },
    {
        key: "term:showsplitbuttons",
        page: "terminal",
        labelKey: "settings.field.splitButtons",
        descriptionKey: "settings.field.splitButtonsDesc",
        kind: "boolean",
        tier: "simple",
    },
    {
        key: "term:transparency",
        page: "terminal",
        labelKey: "settings.field.termTransparency",
        descriptionKey: "settings.field.termTransparencyDesc",
        kind: "number",
        min: 0,
        max: 1,
        step: 0.05,
    },
    {
        key: "term:allowbracketedpaste",
        page: "terminal",
        labelKey: "settings.field.allowBracketedPaste",
        descriptionKey: "settings.field.allowBracketedPasteDesc",
        kind: "boolean",
        tier: "simple",
    },

    // Notifications
    {
        key: "term:bellsound",
        page: "notifications",
        labelKey: "settings.field.bellSound",
        descriptionKey: "settings.field.bellSoundDesc",
        kind: "boolean",
        tier: "simple",
    },
    {
        key: "term:bellindicator",
        page: "notifications",
        labelKey: "settings.field.bellIndicator",
        descriptionKey: "settings.field.bellIndicatorDesc",
        kind: "boolean",
        tier: "simple",
    },
    {
        key: "term:desktopnotifications",
        page: "notifications",
        labelKey: "settings.field.desktopNotifications",
        descriptionKey: "settings.field.desktopNotificationsDesc",
        kind: "boolean",
        tier: "simple",
    },
    {
        key: "term:updatenotifications",
        page: "notifications",
        labelKey: "settings.field.updateNotifications",
        descriptionKey: "settings.field.updateNotificationsDesc",
        kind: "boolean",
        tier: "simple",
    },
    {
        key: "term:notificationsound",
        page: "notifications",
        labelKey: "settings.field.notificationSound",
        descriptionKey: "settings.field.notificationSoundDesc",
        kind: "select",
        tier: "simple",
        options: [
            { value: "zeta", labelKey: "settings.opt.zeta" },
            { value: "none", labelKey: "settings.opt.none" },
        ],
    },

    // Agents
    {
        key: "agent:renderer",
        page: "agents",
        labelKey: "settings.agentRenderer",
        descriptionKey: "settings.agentRendererDesc",
        kind: "select",
        options: [
            { value: "tui", labelKey: "settings.agentRendererTui" },
            { value: "tsp", labelKey: "settings.agentRendererTsp" },
        ],
    },

    // Keyboard
    {
        key: "app:globalhotkey",
        page: "keyboard",
        labelKey: "settings.field.globalHotkey",
        descriptionKey: "settings.field.globalHotkeyDesc",
        kind: "string",
        placeholder: "Alt+Space",
    },
    {
        key: "app:disablectrlshiftarrows",
        page: "keyboard",
        labelKey: "settings.field.disableCtrlShiftArrows",
        descriptionKey: "settings.field.disableCtrlShiftArrowsDesc",
        kind: "boolean",
    },
    {
        key: "app:disablectrlshiftdisplay",
        page: "keyboard",
        labelKey: "settings.field.disableCtrlShiftDisplay",
        descriptionKey: "settings.field.disableCtrlShiftDisplayDesc",
        kind: "boolean",
    },
    {
        key: "app:ctrlvpaste",
        page: "keyboard",
        labelKey: "settings.field.ctrlVPaste",
        descriptionKey: "settings.field.ctrlVPasteDesc",
        kind: "boolean",
    },
    {
        key: "term:shiftenternewline",
        page: "keyboard",
        labelKey: "settings.field.shiftEnterNewline",
        descriptionKey: "settings.field.shiftEnterNewlineDesc",
        kind: "boolean",
    },
    {
        key: "term:macoptionismeta",
        page: "keyboard",
        labelKey: "settings.field.macOptionIsMeta",
        descriptionKey: "settings.field.macOptionIsMetaDesc",
        kind: "boolean",
    },

    // Extensions
    {
        key: "plugins:enabled",
        page: "extensions",
        labelKey: "settings.field.pluginsEnabled",
        descriptionKey: "settings.field.pluginsEnabledDesc",
        kind: "boolean",
    },
    {
        key: "plugins:updatecheck",
        page: "extensions",
        labelKey: "settings.field.pluginsUpdateCheck",
        descriptionKey: "settings.field.pluginsUpdateCheckDesc",
        kind: "boolean",
        disabledWhen: { key: "plugins:enabled", value: true },
    },
    {
        key: "plugins:disabled",
        page: "extensions",
        labelKey: "settings.field.pluginsDisabled",
        descriptionKey: "settings.field.pluginsDisabledDesc",
        kind: "stringlist",
        placeholder: "plugin-a, plugin-b",
        disabledWhen: { key: "plugins:enabled", value: true },
    },
    {
        key: "plugins:grants",
        page: "extensions",
        labelKey: "settings.field.pluginsGrants",
        descriptionKey: "settings.field.pluginsGrantsDesc",
        kind: "stringlist",
        placeholder: "plugin-a:read",
        disabledWhen: { key: "plugins:enabled", value: true },
    },

    // TSP
    {
        key: "tsp:native",
        page: "tsp",
        labelKey: "settings.field.tspNative",
        descriptionKey: "settings.field.tspNativeDesc",
        kind: "boolean",
        tier: "simple",
    },
    {
        key: "tsp:foldwork",
        page: "tsp",
        labelKey: "settings.field.tspFoldWork",
        descriptionKey: "settings.field.tspFoldWorkDesc",
        kind: "boolean",
        tier: "simple",
    },
    {
        key: "tsp:foldfinished",
        page: "tsp",
        labelKey: "settings.field.tspFoldFinished",
        descriptionKey: "settings.field.tspFoldFinishedDesc",
        kind: "boolean",
        tier: "simple",
    },
    {
        key: "tsp:foldthinking",
        page: "tsp",
        labelKey: "settings.field.tspFoldThinking",
        descriptionKey: "settings.field.tspFoldThinkingDesc",
        kind: "boolean",
        tier: "simple",
    },
    {
        key: "tsp:wrap",
        page: "tsp",
        labelKey: "settings.field.tspWrap",
        descriptionKey: "settings.field.tspWrapDesc",
        kind: "select",
        tier: "simple",
        options: [
            { value: "word", labelKey: "settings.opt.word" },
            { value: "char", labelKey: "settings.opt.char" },
            { value: "none", labelKey: "settings.opt.none" },
        ],
    },
    {
        key: "tsp:chatstyle",
        page: "tsp",
        labelKey: "settings.field.tspChatStyle",
        descriptionKey: "settings.field.tspChatStyleDesc",
        kind: "select",
        tier: "simple",
        options: [
            { value: "reader", labelKey: "settings.opt.reader" },
            { value: "spine", labelKey: "settings.opt.spine" },
            { value: "console", labelKey: "settings.opt.console" },
        ],
    },
    {
        key: "tsp:diffstyle",
        page: "tsp",
        labelKey: "settings.field.tspDiffStyle",
        descriptionKey: "settings.field.tspDiffStyleDesc",
        kind: "select",
        tier: "simple",
        options: [
            { value: "inline", labelKey: "settings.opt.inline" },
            { value: "split", labelKey: "settings.opt.split" },
        ],
    },
    {
        key: "tsp:thoughtlines",
        page: "tsp",
        labelKey: "settings.field.tspThoughtLines",
        descriptionKey: "settings.field.tspThoughtLinesDesc",
        kind: "boolean",
        tier: "simple",
    },
    {
        key: "tsp:contextbar",
        page: "tsp",
        labelKey: "settings.field.tspContextBar",
        descriptionKey: "settings.field.tspContextBarDesc",
        kind: "boolean",
        tier: "simple",
    },

    // Advanced
    {
        key: "window:disablehardwareacceleration",
        page: "advanced",
        labelKey: "settings.field.hardwareAcceleration",
        descriptionKey: "settings.field.hardwareAccelerationDesc",
        kind: "boolean",
    },
    {
        key: "window:maxtabcachesize",
        page: "advanced",
        labelKey: "settings.field.maxTabCacheSize",
        descriptionKey: "settings.field.maxTabCacheSizeDesc",
        kind: "number",
        min: 0,
        max: 100,
        step: 1,
    },
    {
        key: "window:tilegapsize",
        page: "advanced",
        labelKey: "settings.field.tileGapSize",
        descriptionKey: "settings.field.tileGapSizeDesc",
        kind: "number",
        min: 0,
        max: 32,
        step: 1,
    },
    {
        key: "window:magnifiedblockopacity",
        page: "advanced",
        labelKey: "settings.field.magnifiedOpacity",
        descriptionKey: "settings.field.magnifiedOpacityDesc",
        kind: "number",
        min: 0,
        max: 1,
        step: 0.05,
    },
    {
        key: "window:magnifiedblocksize",
        page: "advanced",
        labelKey: "settings.field.magnifiedSize",
        descriptionKey: "settings.field.magnifiedSizeDesc",
        kind: "number",
        min: 0.5,
        max: 1,
        step: 0.01,
    },
    {
        key: "window:magnifiedblockblurprimarypx",
        page: "advanced",
        labelKey: "settings.field.magnifiedBlurPrimary",
        descriptionKey: "settings.field.magnifiedBlurPrimaryDesc",
        kind: "number",
        min: 0,
        max: 100,
        step: 1,
    },
    {
        key: "window:magnifiedblockblursecondarypx",
        page: "advanced",
        labelKey: "settings.field.magnifiedBlurSecondary",
        descriptionKey: "settings.field.magnifiedBlurSecondaryDesc",
        kind: "number",
        min: 0,
        max: 100,
        step: 1,
    },
    {
        key: "window:fullscreenonlaunch",
        page: "advanced",
        labelKey: "settings.field.fullscreenOnLaunch",
        descriptionKey: "settings.field.fullscreenOnLaunchDesc",
        kind: "boolean",
    },
    {
        key: "window:showmenubar",
        page: "advanced",
        labelKey: "settings.field.showMenuBar",
        descriptionKey: "settings.field.showMenuBarDesc",
        kind: "boolean",
    },
    {
        key: "window:nativetitlebar",
        page: "advanced",
        labelKey: "settings.field.nativeTitleBar",
        descriptionKey: "settings.field.nativeTitleBarDesc",
        kind: "boolean",
    },
    {
        key: "debug:webglstatus",
        page: "advanced",
        labelKey: "settings.field.debugWebGl",
        descriptionKey: "settings.field.debugWebGlDesc",
        kind: "boolean",
    },
];

export const SETTINGS_FIELD_BY_KEY: ReadonlyMap<string, SettingsFieldSpec> = new Map(
    SETTINGS_FIELDS.map((field) => [field.key, field])
);

const rawDefaults = defaultSettings as Record<string, unknown>;

/** Default for a field, read from the same defaultconfig/settings.json the backend embeds. */
export function getSettingDefault(field: SettingsFieldSpec): unknown {
    if (Object.prototype.hasOwnProperty.call(rawDefaults, field.key)) {
        return rawDefaults[field.key];
    }
    if (field.key === "app:language") {
        return "en";
    }
    if (field.key === "app:uimode") {
        return "advanced";
    }
    switch (field.kind) {
        case "boolean":
            return false;
        case "number":
            return field.min ?? 0;
        case "stringlist":
            return [];
        default:
            return "";
    }
}

/** Discovery tier for a field or page; omitted means advanced. */
export function settingsTierOf(spec: { tier?: SettingsTier }): SettingsTier {
    return spec.tier ?? "advanced";
}

/** Whether a tiered entry is visible in the given interface mode. */
export function settingsVisibleInMode(tier: SettingsTier | undefined, mode: SettingsMode): boolean {
    return mode === "advanced" || tier === "simple";
}

/** Pages shown for a mode; Simple hides pages with no simple tier. */
export function getSettingsPagesForMode(mode: SettingsMode = "advanced"): SettingsPageSpec[] {
    return SETTINGS_PAGES.filter((page) => settingsVisibleInMode(page.tier, mode));
}

function matchesSetting(field: SettingsFieldSpec, needle: string, translate: (key: MessageKey) => string): boolean {
    const haystack = [field.key, translate(field.labelKey), translate(field.descriptionKey)]
        .join(" ")
        .toLowerCase();
    return haystack.includes(needle);
}

/** Search fields by key, translated label and translated description, narrowed to a mode. */
export function searchSettings(
    query: string,
    translate: (key: MessageKey) => string,
    mode: SettingsMode = "advanced"
): SettingsFieldSpec[] {
    const needle = query.trim().toLowerCase();
    if (!needle) {
        return SETTINGS_FIELDS.filter((field) => settingsVisibleInMode(field.tier, mode));
    }
    return SETTINGS_FIELDS.filter(
        (field) => settingsVisibleInMode(field.tier, mode) && matchesSetting(field, needle, translate)
    );
}

/** Count advanced-only fields matching the query, for the Simple search hint. */
export function countAdvancedSettingsMatches(
    query: string,
    translate: (key: MessageKey) => string
): number {
    const needle = query.trim().toLowerCase();
    if (!needle) return 0;
    return SETTINGS_FIELDS.filter(
        (field) =>
            !settingsVisibleInMode(field.tier, "simple") && matchesSetting(field, needle, translate)
    ).length;
}

export function getSettingsForPage(page: SettingsPageId, mode: SettingsMode = "advanced"): SettingsFieldSpec[] {
    return SETTINGS_FIELDS.filter(
        (field) => field.page === page && settingsVisibleInMode(field.tier, mode)
    );
}
