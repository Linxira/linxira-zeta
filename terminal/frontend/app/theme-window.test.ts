// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
    applyWindowGlass,
    applyWindowTheme,
    DEFAULT_GLASS_MODE,
    DEFAULT_THEME_PREFERENCE,
    parseGlassMode,
    parseThemePreference,
    resolveThemePreference,
} from "./theme-window";

const appRoot = new URL("./", import.meta.url);
const read = (relative: string) => readFileSync(fileURLToPath(new URL(relative, appRoot)), "utf8");
const themeScss = read("theme.scss");

describe("window appearance settings", () => {
    it("defaults glass off and theme to system", () => {
        expect(DEFAULT_GLASS_MODE).toBe("off");
        expect(DEFAULT_THEME_PREFERENCE).toBe("system");
        expect(parseGlassMode(undefined)).toBe("off");
        expect(parseGlassMode("")).toBe("off");
        expect(parseGlassMode("none")).toBe("off");
        expect(parseThemePreference(undefined)).toBe("system");
        expect(parseThemePreference("auto")).toBe("system");
    });

    it("parses glass and theme values case-insensitively", () => {
        expect(parseGlassMode("subtle")).toBe("subtle");
        expect(parseGlassMode("REGULAR")).toBe("regular");
        expect(parseGlassMode("off")).toBe("off");
        expect(parseThemePreference("Light")).toBe("light");
        expect(parseThemePreference("dark")).toBe("dark");
        expect(parseThemePreference("system")).toBe("system");
    });

    it("resolves system appearance from prefers-color-scheme", () => {
        expect(resolveThemePreference("system", true)).toBe("dark");
        expect(resolveThemePreference("system", false)).toBe("light");
        expect(resolveThemePreference("light", true)).toBe("light");
        expect(resolveThemePreference("dark", false)).toBe("dark");
    });

    it("applies glass to html[data-glass] with off as the safe default", () => {
        const root = { dataset: {} as Record<string, string | undefined> };
        expect(applyWindowGlass(root, undefined)).toBe("off");
        expect(root.dataset.glass).toBe("off");
        expect(applyWindowGlass(root, "subtle")).toBe("subtle");
        expect(root.dataset.glass).toBe("subtle");
        expect(applyWindowGlass(root, "regular")).toBe("regular");
        expect(root.dataset.glass).toBe("regular");
        expect(applyWindowGlass(root, "bogus")).toBe("off");
        expect(root.dataset.glass).toBe("off");
        expect(applyWindowGlass(null, "regular")).toBe("regular");
    });

    it("applies theme, color-scheme and body colorscheme", () => {
        const root = { dataset: {} as Record<string, string | undefined>, style: { colorScheme: "" } };
        const body = { dataset: {} as Record<string, string | undefined> };
        const metaCalls: [string, string][] = [];
        const meta = { setAttribute: (name: string, value: string) => metaCalls.push([name, value]) };

        expect(applyWindowTheme(root, "system", { prefersDark: true, body, meta })).toBe("dark");
        expect(root.dataset.theme).toBe("dark");
        expect(root.dataset.themePreference).toBe("system");
        expect(root.style.colorScheme).toBe("dark");
        expect(body.dataset.colorscheme).toBe("dark");
        expect(metaCalls.at(-1)).toEqual(["content", "dark light"]);

        expect(applyWindowTheme(root, "light", { prefersDark: true, body, meta })).toBe("light");
        expect(root.dataset.theme).toBe("light");
        expect(root.dataset.themePreference).toBe("light");
        expect(root.style.colorScheme).toBe("light");
        expect(body.dataset.colorscheme).toBe("light");
        expect(metaCalls.at(-1)).toEqual(["content", "light dark"]);

        expect(applyWindowTheme(root, "dark", { prefersDark: false })).toBe("dark");
        expect(root.dataset.theme).toBe("dark");
    });
});

describe("window glass CSS contract", () => {
    it("defines off/subtle/regular modes and accessibility fallbacks", () => {
        expect(themeScss).toContain('@mixin glass-solid');
        expect(themeScss).toContain(':root[data-glass="subtle"]');
        expect(themeScss).toContain(':root[data-glass="regular"]');
        expect(themeScss).toContain("prefers-reduced-transparency: reduce");
        expect(themeScss).toContain("prefers-contrast: more");
        expect(themeScss).toContain("forced-colors: active");
        expect(themeScss).toContain('data-perf-tier~="L1"');
        expect(themeScss).toContain("--glass-tabbar-filter: none;");
        expect(themeScss).toContain("--glass-menu-filter: none;");
        expect(themeScss).toContain("--glass-pill-filter: none;");
        expect(themeScss).toContain("--glass-scrim-filter: none;");
        expect(themeScss).toContain(':root[data-theme="light"]');
    });

    it.each([
        ["tab/tabbar.scss", ["--glass-tabbar-bg", "--glass-tabbar-filter"], ["blur(20px)"]],
        ["tab/vtabbar.tsx", ["--glass-tabbar-filter"], ["blur(20px)"]],
        ["workspace/workspace.tsx", ["--glass-workspace-filter"], ["blur(20px)"]],
        [
            "block/block.scss",
            ["--glass-block-backdrop-filter", "--glass-overlay-filter", "--glass-chip-filter"],
            ["blur(50px)", "blur(8px)", "--magnified-block-blur"],
        ],
        ["element/markdown.scss", ["--glass-chip-filter"], ["blur(8px)"]],
        ["view/preview/directorypreview.scss", ["--glass-dirhead-filter"], ["blur(2px)"]],
        [
            "element/flyoutmenu.scss",
            ["--glass-menu-bg", "--glass-menu-filter"],
            ["#212121", "rgba(255, 255, 255, 0.15)"],
        ],
        ["element/popover.scss", ["--glass-popover-bg", "--glass-popover-filter"], ["#212121"]],
        ["modals/modal.scss", ["--glass-modal-bg", "--glass-modal-filter", "--glass-scrim-filter"], []],
        ["modals/typeaheadmodal.scss", ["--glass-menu-bg", "--glass-menu-filter"], []],
        ["element/search.scss", ["--glass-find-bg", "--glass-find-filter"], []],
        ["tab/tab.scss", ["--glass-pill-bg", "--glass-pill-filter"], []],
        ["onboarding/onboarding-layout-term.tsx", ["--glass-chip-filter"], ["backdrop-blur-"]],
    ])("%s consumes glass tokens without hardcoded blur", (file, tokens, forbidden) => {
        const source = read(file);
        for (const token of tokens) {
            expect(source).toContain(token);
        }
        for (const text of forbidden) {
            expect(source).not.toContain(text);
        }
    });

    it("routes overlay TSX surfaces through glass tokens", () => {
        for (const file of ["block/connstatusoverlay.tsx", "view/preview/preview-error-overlay.tsx"]) {
            const source = read(file);
            expect(source).toContain("var(--glass-overlay-bg)");
            expect(source).toContain("var(--glass-overlay-filter)");
            expect(source).not.toContain("backdrop-blur-[50px]");
            expect(source).not.toContain("backdrop-blur-lg");
        }
    });

    it("keeps terminal content and TSP free of glass", () => {
        const termScss = read("view/term/term.scss");
        expect(termScss).not.toContain("--glass-");
        expect(termScss).not.toContain("backdrop-filter");
        const tileScss = readFileSync(fileURLToPath(new URL("../layout/lib/tilelayout.scss", appRoot)), "utf8");
        expect(tileScss).toContain("var(--glass-block-drag-filter)");
        expect(tileScss).toContain("var(--glass-block-backdrop-filter)");
        expect(tileScss).not.toContain("blur(8px)");
        expect(tileScss).not.toContain("blur(var(--block-blur))");
    });
});
