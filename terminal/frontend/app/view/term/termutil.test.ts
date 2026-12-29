// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

import termthemesJson from "../../../../pkg/wconfig/defaultconfig/termthemes.json";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/app/store/wshclientapi", () => ({ RpcApi: {} }));
vi.mock("@/app/store/wshrpcutil", () => ({ TabRpcClient: {} }));

import {
    applyTransparencyToColor,
    computeTheme,
    DefaultDarkTermTheme,
    DefaultLightTermTheme,
    resolveDefaultTermTheme,
    resolveTermThemeName,
} from "./termutil";

// Minimal full-config fixture: computeTheme only reads termthemes.
const fullConfig = { termthemes: termthemesJson } as unknown as FullConfigType;

describe("terminal default theme", () => {
    it("ships high-contrast Tern palettes for dark and light", () => {
        const dark = fullConfig.termthemes[DefaultDarkTermTheme];
        expect(dark.background).toBe("#0f0f12");
        expect(dark.foreground).toBe("#ededed");
        expect(dark.green).toBe("#3ecf8e");
        expect(dark.red).toBe("#ff6166");
        expect(dark.blue).toBe("#5b8dff");
        expect(dark.selectionBackground).toBeTruthy();
        const light = fullConfig.termthemes[DefaultLightTermTheme];
        expect(light.background).toBe("#fbfbfa");
        expect(light.foreground).toBe("#1f2126");
        expect(light.green).toBe("#1d8a5a");
        expect(light.selectionBackground).toBeTruthy();
    });

    it("follows the app appearance when no theme is selected", () => {
        expect(resolveDefaultTermTheme(true)).toBe(DefaultDarkTermTheme);
        expect(resolveDefaultTermTheme(false)).toBe(DefaultLightTermTheme);
        expect(resolveTermThemeName(fullConfig, null, true)).toBe(DefaultDarkTermTheme);
        expect(resolveTermThemeName(fullConfig, "", false)).toBe(DefaultLightTermTheme);
        expect(resolveTermThemeName(fullConfig, "default", false)).toBe(DefaultLightTermTheme);
        expect(resolveTermThemeName(fullConfig, "missing", true)).toBe(DefaultDarkTermTheme);
    });

    it("keeps explicit theme selection working", () => {
        expect(resolveTermThemeName(fullConfig, "dracula", false)).toBe("dracula");
        expect(resolveTermThemeName(fullConfig, "onedarkpro", true)).toBe("onedarkpro");
    });

    it("follows window:theme when no per-block theme is selected", () => {
        const withTheme = (theme: string) =>
            ({ termthemes: termthemesJson, settings: { "window:theme": theme } }) as unknown as FullConfigType;
        expect(resolveTermThemeName(withTheme("light"), null)).toBe(DefaultLightTermTheme);
        expect(resolveTermThemeName(withTheme("dark"), null)).toBe(DefaultDarkTermTheme);
        expect(resolveTermThemeName(withTheme("light"), "dracula")).toBe("dracula");
    });

    it("returns an opaque background for chrome/TSP and transparent xterm background", () => {
        const [theme, bg] = computeTheme(fullConfig, "default", 0.5, false);
        expect(bg).toBe("#fbfbfa");
        expect(theme.background).toBe("#00000000");
        expect(theme.selectionBackground).toBe(fullConfig.termthemes[DefaultLightTermTheme].selectionBackground);
    });

    it("applies pane transparency once, clamped", () => {
        const half = applyTransparencyToColor("#0f0f12", 0.5);
        expect(half.toLowerCase()).toBe("#0f0f1280");
        expect(applyTransparencyToColor("#0f0f12", 0)).toBe("#0f0f12");
        expect(applyTransparencyToColor("#0f0f12", 1).toLowerCase()).toBe("#0f0f1200");
        expect(applyTransparencyToColor("#0f0f12", -1)).toBe("#0f0f12");
        expect(applyTransparencyToColor("#0f0f12", 2).toLowerCase()).toBe("#0f0f1200");
        expect(applyTransparencyToColor("not-a-color", 0.5)).toBe("not-a-color");
    });
});
