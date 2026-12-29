// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

/**
 * Window-level appearance and glass preferences shared by the web app chrome
 * and terminal default-theme resolution.
 *
 * Settings live under `window:glass` (`off | subtle | regular`, default off)
 * and `window:theme` (`system | light | dark`, default system). Both are
 * read defensively from the settings map so the app works before/without the
 * settings schema adding them, and applied to `html[data-glass]`,
 * `html[data-theme]` and the `color-scheme` meta.
 */
export type GlassMode = "off" | "subtle" | "regular";
export type ThemePreference = "system" | "light" | "dark";
export type ResolvedTheme = "light" | "dark";

export const DEFAULT_GLASS_MODE: GlassMode = "off";
export const DEFAULT_THEME_PREFERENCE: ThemePreference = "system";

export interface ThemeRootLike {
    dataset: { [key: string]: string | undefined };
    style?: { colorScheme: string };
}

export interface ThemeMetaLike {
    setAttribute(name: string, value: string): void;
}

export function windowSettingsRecord(settings: unknown): Record<string, unknown> {
    if (settings == null || typeof settings !== "object") {
        return {};
    }
    return settings as Record<string, unknown>;
}

export function parseGlassMode(value: unknown): GlassMode {
    if (typeof value !== "string") return DEFAULT_GLASS_MODE;
    switch (value.trim().toLowerCase()) {
        case "subtle":
            return "subtle";
        case "regular":
            return "regular";
        default:
            return DEFAULT_GLASS_MODE;
    }
}

export function parseThemePreference(value: unknown): ThemePreference {
    if (typeof value !== "string") return DEFAULT_THEME_PREFERENCE;
    switch (value.trim().toLowerCase()) {
        case "light":
            return "light";
        case "dark":
            return "dark";
        default:
            return DEFAULT_THEME_PREFERENCE;
    }
}

export function resolveThemePreference(preference: ThemePreference, prefersDark: boolean): ResolvedTheme {
    if (preference === "light") return "light";
    if (preference === "dark") return "dark";
    return prefersDark ? "dark" : "light";
}

export function systemPrefersDark(): boolean {
    try {
        return typeof window !== "undefined" && typeof window.matchMedia === "function"
            ? window.matchMedia("(prefers-color-scheme: dark)").matches
            : true;
    } catch {
        return true;
    }
}

/** Resolve the window theme setting to the effective light/dark appearance. */
export function resolveWindowTheme(value: unknown, prefersDark: boolean = systemPrefersDark()): ResolvedTheme {
    return resolveThemePreference(parseThemePreference(value), prefersDark);
}

/** Write `html[data-glass]`; unset/unknown always resolves to `off`. */
export function applyWindowGlass(root: ThemeRootLike | null | undefined, value: unknown): GlassMode {
    const mode = parseGlassMode(value);
    if (root?.dataset) {
        root.dataset.glass = mode;
    }
    return mode;
}

export interface ApplyWindowThemeOptions {
    prefersDark?: boolean;
    body?: { dataset: { [key: string]: string | undefined } } | null;
    meta?: ThemeMetaLike | null;
}

/** Apply `window:theme` to the root dataset, color-scheme and meta hint. */
export function applyWindowTheme(
    root: ThemeRootLike | null | undefined,
    value: unknown,
    opts: ApplyWindowThemeOptions = {}
): ResolvedTheme {
    const preference = parseThemePreference(value);
    const resolved = resolveThemePreference(preference, opts.prefersDark ?? systemPrefersDark());
    if (root) {
        if (root.dataset) {
            root.dataset.theme = resolved;
            root.dataset.themePreference = preference;
        }
        if (root.style) {
            root.style.colorScheme = resolved;
        }
    }
    if (opts.body?.dataset) {
        opts.body.dataset.colorscheme = resolved;
    }
    opts.meta?.setAttribute("content", resolved === "dark" ? "dark light" : "light dark");
    return resolved;
}

/** Browser convenience: apply the window theme/glass settings to document. */
export function applyWindowChromeSettings(settings: unknown): { theme: ResolvedTheme; glass: GlassMode } {
    const record = windowSettingsRecord(settings);
    if (typeof document === "undefined") {
        return {
            theme: resolveWindowTheme(record["window:theme"]),
            glass: parseGlassMode(record["window:glass"]),
        };
    }
    const root = document.documentElement;
    const glass = applyWindowGlass(root, record["window:glass"]);
    const theme = applyWindowTheme(root, record["window:theme"], {
        body: document.body,
        meta: document.querySelector<HTMLMetaElement>('meta[name="color-scheme"]'),
    });
    return { theme, glass };
}
