// Copyright 2026, Linxira OS
// SPDX-License-Identifier: Apache-2.0

import { WaveEnvContext, type WaveEnv } from "@/app/waveenv/waveenv";
import type { WaveConfigViewModel } from "@/app/view/waveconfig/waveconfig-model";
import { atom } from "jotai";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import defaultSettings from "../../../../pkg/wconfig/defaultconfig/settings.json";
import { setLocale, t as translate } from "../../../i18n";
import { SettingsModel } from "./settings-model";
import {
    SETTINGS_FIELDS,
    SETTINGS_FIELD_BY_KEY,
    SETTINGS_PAGES,
    countAdvancedSettingsMatches,
    getSettingDefault,
    getSettingsForPage,
    getSettingsPagesForMode,
    searchSettings,
    type SettingsFieldSpec,
    type SettingsPageId,
} from "./settings-spec";
import { SettingsContent } from "./settingscontent";

vi.mock("@/store/global", () => ({ getApi: () => null }));
vi.mock("@/app/store/app-language", () => ({ saveAppLanguage: async () => null }));
vi.mock("@/app/store/wshrpcutil", () => ({ TabRpcClient: {} }));
vi.mock("@/app/modals/agentssettings", () => ({
    AgentsSettings: ({ embedded }: { embedded?: boolean }) =>
        embedded ? <div data-testid="agents-embedded" /> : null,
}));

function field(key: string): SettingsFieldSpec {
    const spec = SETTINGS_FIELD_BY_KEY.get(key);
    if (!spec) throw new Error(`missing setting field ${key}`);
    return spec;
}

type FakeConfigFile = { name: string; path: string; description?: string; visualComponent?: unknown };

function makeFakeConfigModel(files: FakeConfigFile[] = []) {
    return {
        activeTabAtom: atom<"visual" | "json">("visual"),
        getConfigFiles: () => files,
    } as unknown as WaveConfigViewModel;
}

function makeFakeEnv(
    settingsOverrides: Partial<SettingsType> = {},
    termthemes: Record<string, TermThemeType> = {}
) {
    const fullConfig = {
        settings: { ...(defaultSettings as Record<string, unknown>), ...settingsOverrides },
        termthemes,
        configerrors: [],
    };
    return {
        atoms: { fullConfigAtom: atom(fullConfig) },
        rpc: { SetConfigCommand: async () => {} },
        electron: {},
    } as unknown as WaveEnv;
}

function renderSettings(
    model: SettingsModel,
    options: {
        initialPage?: SettingsPageId;
        initialQuery?: string;
        settings?: Partial<SettingsType>;
        termthemes?: Record<string, TermThemeType>;
        configFiles?: FakeConfigFile[];
    } = {}
) {
    const env = makeFakeEnv(options.settings, options.termthemes);
    return renderToStaticMarkup(
        <WaveEnvContext.Provider value={env}>
            <SettingsContent
                model={makeFakeConfigModel(options.configFiles)}
                settingsModel={model}
                initialPage={options.initialPage}
                initialQuery={options.initialQuery}
            />
        </WaveEnvContext.Provider>
    );
}

const sampleTermThemes: Record<string, TermThemeType> = {
    "default-dark": {
        "display:name": "Default Dark",
        "display:order": 1,
        black: "#50525a",
        red: "#ff6166",
        green: "#3ecf8e",
        yellow: "#f5b13d",
        blue: "#5b8dff",
        magenta: "#b98cff",
        cyan: "#35c7e6",
        white: "#c9cad0",
        brightBlack: "#7a7c85",
        brightRed: "#ff8a8e",
        brightGreen: "#6fe3b0",
        brightYellow: "#ffd27a",
        brightBlue: "#8fb6ff",
        brightMagenta: "#d2b3ff",
        brightCyan: "#7fdcf0",
        brightWhite: "#f7f7f8",
        gray: "#8a8a92",
        cmdtext: "#ededed",
        foreground: "#ededed",
        selectionBackground: "#5a8cff47",
        background: "#0f0f12",
        cursor: "#ededed",
    },
    dracula: {
        "display:name": "Dracula",
        "display:order": 5,
        black: "#21222c",
        red: "#ff5555",
        green: "#50fa7b",
        yellow: "#f1fa8c",
        blue: "#bd93f9",
        magenta: "#ff79c6",
        cyan: "#8be9fd",
        white: "#f8f8f2",
        brightBlack: "#6272a4",
        brightRed: "#ff6e6e",
        brightGreen: "#69ff94",
        brightYellow: "#ffffa5",
        brightBlue: "#d6acff",
        brightMagenta: "#ff92df",
        brightCyan: "#a4ffff",
        brightWhite: "#ffffff",
        gray: "#6272a4",
        cmdtext: "#f8f8f2",
        foreground: "#f8f8f2",
        selectionBackground: "#44475a",
        background: "#282a36",
        cursor: "#f8f8f2",
    },
};

describe("settings taxonomy and search", () => {
    afterEach(() => {
        setLocale("en");
    });

    it("exposes the structured pages in the required order", () => {
        expect(SETTINGS_PAGES.map((page) => page.id)).toEqual([
            "general",
            "appearance",
            "terminal",
            "notifications",
            "agents",
            "keyboard",
            "extensions",
            "tsp",
            "advanced",
        ]);
        for (const page of SETTINGS_PAGES) {
            expect(getSettingsForPage(page.id).length).toBeGreaterThan(0);
        }
    });

    it("keeps field keys unique", () => {
        const keys = SETTINGS_FIELDS.map((candidate) => candidate.key);
        expect(new Set(keys).size).toBe(keys.length);
    });

    it("searches keys, labels and descriptions", () => {
        expect(searchSettings("window:glass", translate).map((f) => f.key)).toContain("window:glass");
        expect(searchSettings("glass", translate).map((f) => f.key)).toContain("window:glass");
        expect(searchSettings("glass effect", translate).map((f) => f.key)).toContain("window:glass");
        expect(searchSettings("tsp:foldwork", translate).map((f) => f.key)).toContain("tsp:foldwork");
        expect(searchSettings("chat style", translate).map((f) => f.key)).toContain("tsp:chatstyle");
        expect(searchSettings("no-such-setting-xyz", translate)).toEqual([]);
        expect(searchSettings("", translate)).toHaveLength(SETTINGS_FIELDS.length);
    });

    it("localizes search labels and descriptions", () => {
        setLocale("zh-CN");
        const keys = searchSettings("窗口玻璃", translate).map((f) => f.key);
        expect(keys).toContain("window:glass");
        setLocale("en");
    });
});

describe("settings defaults", () => {
    it("matches defaultconfig/settings.json for glass, theme, TSP and plugins", () => {
        expect(getSettingDefault(field("window:glass"))).toBe("off");
        expect(getSettingDefault(field("window:theme"))).toBe("system");
        expect(getSettingDefault(field("tsp:native"))).toBe(true);
        expect(getSettingDefault(field("tsp:foldwork"))).toBe(true);
        expect(getSettingDefault(field("tsp:foldfinished"))).toBe(false);
        expect(getSettingDefault(field("tsp:foldthinking"))).toBe(false);
        expect(getSettingDefault(field("tsp:wrap"))).toBe("word");
        expect(getSettingDefault(field("tsp:chatstyle"))).toBe("reader");
        expect(getSettingDefault(field("tsp:diffstyle"))).toBe("inline");
        expect(getSettingDefault(field("tsp:thoughtlines"))).toBe(true);
        expect(getSettingDefault(field("tsp:contextbar"))).toBe(true);
        expect(getSettingDefault(field("plugins:enabled"))).toBe(true);
        expect(getSettingDefault(field("plugins:updatecheck"))).toBe(true);
        expect(getSettingDefault(field("plugins:disabled"))).toEqual([]);
        expect(getSettingDefault(field("plugins:grants"))).toEqual([]);
        expect(getSettingDefault(field("term:theme"))).toBe("default");
        expect(getSettingDefault(field("term:fontweight"))).toBe(400);
        expect(getSettingDefault(field("term:lineheight"))).toBe(1);
    });
});

describe("SettingsModel live apply, reset and dirty handling", () => {
    it("applies a value live through setConfig and clears dirty on success", async () => {
        const setConfig = vi.fn(async () => {});
        const model = new SettingsModel({
            initialSettings: { "window:glass": "off" },
            setConfig,
        });
        const glass = field("window:glass");
        expect(model.getRawValue(glass)).toBe("off");
        expect(model.isDefault(glass)).toBe(true);

        await model.setValue(glass, "regular");

        expect(setConfig).toHaveBeenCalledTimes(1);
        expect(setConfig).toHaveBeenCalledWith({ "window:glass": "regular" });
        expect(model.getRawValue(glass)).toBe("regular");
        expect(model.isDirty("window:glass")).toBe(false);
        expect(model.hasUnsavedChanges()).toBe(false);
    });

    it("clamps numbers before sending", async () => {
        const setConfig = vi.fn(async () => {});
        const model = new SettingsModel({ initialSettings: {}, setConfig });
        await model.setValue(field("term:fontsize"), 999);
        expect(setConfig).toHaveBeenCalledWith({ "term:fontsize": 64 });
        await model.setValue(field("window:opacity"), -3);
        expect(setConfig).toHaveBeenLastCalledWith({ "window:opacity": 0 });
    });

    it("keeps a failed change dirty with an error until discarded", async () => {
        const setConfig = vi
            .fn<(_: Record<string, unknown>) => Promise<void>>()
            .mockResolvedValueOnce(undefined)
            .mockRejectedValueOnce(new Error("backend rejected"));
        const model = new SettingsModel({
            initialSettings: { "window:glass": "off" },
            setConfig,
        });
        const glass = field("window:glass");
        await model.setValue(glass, "subtle");
        await model.setValue(glass, "regular");

        expect(model.getRawValue(glass)).toBe("regular");
        expect(model.isDirty("window:glass")).toBe(true);
        expect(model.getError("window:glass")).toBe("backend rejected");
        expect(model.hasUnsavedChanges()).toBe(true);

        model.discardValue(glass);
        expect(model.getRawValue(glass)).toBe("subtle");
        expect(model.isDirty("window:glass")).toBe(false);
        expect(model.getError("window:glass")).toBeNull();
    });

    it("resets a field to default by deleting the user override", async () => {
        const setConfig = vi.fn(async () => {});
        const model = new SettingsModel({
            initialSettings: { "window:glass": "regular", "tsp:foldwork": false },
            setConfig,
        });
        const glass = field("window:glass");
        expect(model.isDefault(glass)).toBe(false);

        await model.resetValue(glass);

        expect(setConfig).toHaveBeenCalledWith({ "window:glass": null });
        expect(model.getRawValue(glass)).toBe("off");
        expect(model.isDefault(glass)).toBe(true);
        expect(model.isDirty("window:glass")).toBe(false);
    });

    it("handles inverted boolean display values", () => {
        const model = new SettingsModel({
            initialSettings: { "term:disableinlineimages": false },
            setConfig: async () => {},
        });
        const inlineImages = field("term:disableinlineimages");
        expect(inlineImages.invert).toBe(true);
        expect(model.getRawValue(inlineImages)).toBe(false);
        expect(model.getDisplayValue(inlineImages)).toBe(true);
    });

    it("syncs clean fields from external config without overwriting dirty edits", async () => {
        let resolveSave: (() => void) | null = null;
        const setConfig = vi.fn(
            () =>
                new Promise<void>((resolve) => {
                    resolveSave = resolve;
                })
        );
        const model = new SettingsModel({
            initialSettings: { "window:glass": "off", "tsp:wrap": "word" },
            setConfig,
        });
        const glass = field("window:glass");
        void model.setValue(glass, "subtle");
        expect(model.isSaving("window:glass")).toBe(true);

        model.applyExternalSettings({ "window:glass": "regular", "tsp:wrap": "char" });
        expect(model.getRawValue(glass)).toBe("subtle");
        expect(model.getRawValue(field("tsp:wrap"))).toBe("char");

        resolveSave?.();
        await Promise.resolve();
        await Promise.resolve();
        expect(model.isSaving("window:glass")).toBe(false);
    });

    it("routes language changes through saveLanguage", async () => {
        const setConfig = vi.fn(async () => {});
        const saveLanguage = vi.fn(async () => null);
        const model = new SettingsModel({
            initialSettings: { "app:language": "en" },
            setConfig,
            saveLanguage,
        });
        const language = field("app:language");

        await model.setValue(language, "zh-CN");

        expect(saveLanguage).toHaveBeenCalledWith("zh-CN");
        expect(setConfig).not.toHaveBeenCalled();
        expect(model.getRawValue(language)).toBe("zh-CN");
        expect(model.isDirty("app:language")).toBe(false);
    });
});

describe("SettingsContent rendering", () => {
    it("renders the page navigation, search box and live-apply footer", () => {
        const model = new SettingsModel({
            initialSettings: { "window:glass": "subtle" },
            setConfig: async () => {},
        });
        const markup = renderSettings(model);
        expect(markup).toContain('data-testid="settings-content"');
        for (const label of [
            "General",
            "Appearance",
            "Terminal",
            "Notifications",
            "Agents",
            "Keyboard",
            "Extensions",
            "TSP",
            "Advanced",
        ]) {
            expect(markup).toContain(label);
        }
        expect(markup).toContain("Search settings by name, key, or description");
        expect(markup).toContain("Changes apply immediately");
    });

    it("renders search results across pages and an empty state", () => {
        const model = new SettingsModel({ initialSettings: {}, setConfig: async () => {} });
        const glassMarkup = renderSettings(model, { initialQuery: "glass" });
        expect(glassMarkup).toContain("Search results");
        expect(glassMarkup).toContain("Window glass");
        expect(glassMarkup).toContain("window:glass");
        expect(glassMarkup).not.toContain("Fold agent work");

        const emptyMarkup = renderSettings(model, { initialQuery: "no-such-setting-xyz" });
        expect(emptyMarkup).toContain("No settings match your search.");
    });

    it("renders TSP fields including fold and diff settings", () => {
        const model = new SettingsModel({ initialSettings: {}, setConfig: async () => {} });
        const markup = renderSettings(model, { initialPage: "tsp" });
        for (const label of [
            "Native TSP renderer",
            "Fold agent work",
            "Fold finished work",
            "Fold thoughts",
            "Text wrapping",
            "Chat style",
            "Diff layout",
            "Show thought lines",
            "Show context bar",
        ]) {
            expect(markup).toContain(label);
        }
        expect(markup).toContain("tsp:foldwork");
        expect(markup).toContain("tsp:diffstyle");
    });

    it("disables plugin dependent controls until extensions are enabled and explains the host", () => {
        const disabledModel = new SettingsModel({
            initialSettings: { "plugins:enabled": false },
            setConfig: async () => {},
        });
        const disabledMarkup = renderSettings(disabledModel, { initialPage: "extensions" });
        expect(disabledMarkup).toContain("Requires Enable extensions");
        const updateCheckInput = disabledMarkup.match(/<input[^>]*aria-label="Check for plugin updates"[^>]*>/)?.[0];
        expect(updateCheckInput).toContain('disabled=""');
        const disabledListInput = disabledMarkup.match(/<input[^>]*aria-label="Disabled plugin IDs"[^>]*>/)?.[0];
        expect(disabledListInput).toContain('disabled=""');
        expect(disabledMarkup).toContain("Plugin loading is provided by Zeta Code");

        const enabledModel = new SettingsModel({
            initialSettings: { "plugins:enabled": true },
            setConfig: async () => {},
        });
        const enabledMarkup = renderSettings(enabledModel, { initialPage: "extensions" });
        const enabledUpdateCheck = enabledMarkup.match(/<input[^>]*aria-label="Check for plugin updates"[^>]*>/)?.[0];
        expect(enabledUpdateCheck).not.toContain('disabled=""');
    });

    it("offers per-field reset only when the value differs from default", () => {
        const overridden = new SettingsModel({
            initialSettings: { "window:glass": "regular" },
            setConfig: async () => {},
        });
        const overriddenMarkup = renderSettings(overridden, { initialPage: "appearance" });
        expect(overriddenMarkup).toContain('aria-label="Reset Window glass to default"');

        const defaultModel = new SettingsModel({
            initialSettings: { "window:glass": "off" },
            setConfig: async () => {},
        });
        const defaultMarkup = renderSettings(defaultModel, { initialPage: "appearance" });
        expect(defaultMarkup).toContain('aria-label="Reset Window glass to default"');
        expect(defaultMarkup).toMatch(
            /disabled=""[^>]*aria-label="Reset Window glass to default"|aria-label="Reset Window glass to default"[^>]*disabled=""/
        );
    });

    it("filters pages, fields and search in Simple mode and hints at advanced matches", () => {
        expect(getSettingsPagesForMode("simple").map((page) => page.id)).toEqual([
            "general",
            "appearance",
            "terminal",
            "notifications",
            "tsp",
        ]);
        expect(getSettingsForPage("general", "simple").map((field) => field.key)).toContain("app:uimode");
        expect(getSettingsForPage("general", "simple").map((field) => field.key)).not.toContain(
            "app:addmenuhoverdelay"
        );
        expect(searchSettings("menu hover", translate, "simple")).toEqual([]);
        expect(countAdvancedSettingsMatches("menu hover", translate)).toBeGreaterThan(0);

        const model = new SettingsModel({
            initialSettings: { "app:uimode": "simple" },
            setConfig: async () => {},
        });
        const markup = renderSettings(model, { initialPage: "general" });
        expect(markup).toContain("Interface mode");
        expect(markup).toContain('aria-pressed="true"');
        expect(markup).toContain("app:uimode");
        expect(markup).not.toContain("Keyboard");
        expect(markup).not.toContain("Extensions");

        const searchMarkup = renderSettings(model, { initialQuery: "menu hover" });
        expect(searchMarkup).toContain("more settings match in Advanced mode");
    });

    it("keeps the raw JSON escape hatch on the Advanced page", () => {
        const model = new SettingsModel({ initialSettings: {}, setConfig: async () => {} });
        const markup = renderSettings(model, { initialPage: "advanced" });
        expect(markup).toContain("Open raw JSON");
        expect(markup).toContain("Edit settings.json directly");
    });

    it("exposes config files and embedded agents in the unified surface", () => {
        const model = new SettingsModel({ initialSettings: {}, setConfig: async () => {} });
        const advancedMarkup = renderSettings(model, {
            initialPage: "advanced",
            configFiles: [
                { name: "General", path: "settings.json" },
                { name: "Connections", path: "connections.json", description: "SSH hosts" },
                { name: "Secrets", path: "secrets" },
            ],
        });
        expect(advancedMarkup).toContain("Configuration files");
        expect(advancedMarkup).toContain("Connections");
        expect(advancedMarkup).toContain("Secrets");

        const agentsMarkup = renderSettings(model, { initialPage: "agents" });
        expect((agentsMarkup.match(/data-testid="agents-embedded"/g) ?? []).length).toBe(1);
    });

    it("renders one navigation sidebar and keyboard shortcut hints", () => {
        const model = new SettingsModel({ initialSettings: {}, setConfig: async () => {} });
        const markup = renderSettings(model, { initialPage: "keyboard" });
        expect((markup.match(/<aside/g) ?? []).length).toBe(1);
        expect(markup).toContain("Keyboard shortcuts");
        expect(markup).toContain("Open settings");
        expect(markup).toContain("Cmd/Ctrl + ,");
        expect(markup).toContain("Per-command keybinding recording is not available yet");
    });

    it("offers the default sentinel for terminal themes in search results", () => {
        const model = new SettingsModel({
            initialSettings: { "term:theme": "default" },
            setConfig: async () => {},
        });
        const markup = renderSettings(model, {
            initialQuery: "term:theme",
            termthemes: sampleTermThemes,
        });
        expect(markup).toMatch(/<option[^>]*value="default"[^>]*>Follow appearance<\/option>/);
        expect(markup).toMatch(/<option[^>]*value="dracula"[^>]*>Dracula<\/option>/);
    });

    it("renders appearance galleries, glass previews, cursor and font previews", () => {
        const model = new SettingsModel({
            initialSettings: {
                "window:theme": "dark",
                "window:glass": "subtle",
                "term:theme": "default",
                "term:cursor": "bar",
            },
            setConfig: async () => {},
        });
        const markup = renderSettings(model, {
            initialPage: "appearance",
            termthemes: sampleTermThemes,
        });
        expect(markup).toContain('data-theme-preview-group="true"');
        expect(markup).toContain('data-theme-option="system"');
        expect(markup).toContain('data-theme-option="light"');
        expect(markup).toContain('data-theme-option="dark"');
        expect(markup).toContain('aria-pressed="true" data-theme-option="dark"');
        expect(markup).toContain('data-glass-preview="off"');
        expect(markup).toContain('data-glass-preview="subtle"');
        expect(markup).toContain('data-glass-preview="regular"');
        expect(markup).toContain("blur(18px) saturate(140%)");
        expect(markup).toContain("blur(28px) saturate(160%)");
        expect(markup).toContain('data-term-theme-gallery="true"');
        expect(markup).toContain('data-theme-key="default"');
        expect(markup).toContain('data-theme-key="dracula"');
        expect(markup).toContain("Dracula");
        expect(markup).toContain("Follow appearance");
        expect(markup).toContain("#282a36");
        expect(markup).toContain("#ff5555");
        expect(markup).toContain("Theme &amp; glass");
        expect(markup).toContain("Window");
        expect(markup).toContain("Editor &amp; Markdown");
        expect(markup).toContain('data-cursor-option="block"');
        expect(markup).toContain('data-cursor-option="bar"');
        expect(markup).toContain('data-cursor-option="underline"');
        expect(markup).toContain("Font preview");
        expect(markup).toContain("The quick brown fox");
        expect(markup).toContain("Terminal font weight");
        expect(markup).toContain("Terminal line height");
        expect(markup).toContain("term:fontweight");
        expect(markup).toContain("term:lineheight");
        expect(markup).toContain("font-weight:400");
        expect(markup).toContain("line-height:1.5");
    });
});
