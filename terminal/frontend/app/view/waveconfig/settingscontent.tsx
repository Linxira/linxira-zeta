// Copyright 2026, Linxira OS
// SPDX-License-Identifier: Apache-2.0

import { AgentsSettings } from "@/app/modals/agentssettings";
import { saveAppLanguage } from "@/app/store/app-language";
import { TabRpcClient } from "@/app/store/wshrpcutil";
import { applyWindowGlass, applyWindowTheme } from "@/app/theme-window";
import type { ConfigFile, WaveConfigViewModel } from "@/app/view/waveconfig/waveconfig-model";
import type { WaveConfigEnv } from "@/app/view/waveconfig/waveconfigenv";
import { useWaveEnv } from "@/app/waveenv/waveenv";
import { getApi } from "@/store/global";
import { isWindows } from "@/util/platformutil";
import { useAtomValue, useSetAtom } from "jotai";
import {
    memo,
    useEffect,
    useMemo,
    useRef,
    useState,
    useSyncExternalStore,
    type ReactNode,
    type RefObject,
} from "react";
import { LOCALES, getLocale, localeLabel, t as translate, useI18n, type MessageKey } from "../../../i18n";
import { SettingsModel, type SettingsMap } from "./settings-model";
import {
    SETTINGS_FIELD_BY_KEY,
    SETTINGS_PAGES,
    countAdvancedSettingsMatches,
    getSettingDefault,
    getSettingsForPage,
    getSettingsPagesForMode,
    searchSettings,
    type SettingsFieldSpec,
    type SettingsMode,
    type SettingsOptionSpec,
    type SettingsPageId,
} from "./settings-spec";
import { handleSettingsInputKeyDown, nextSettingsPageId } from "./settings-keys";

interface SettingsContentProps {
    model: WaveConfigViewModel;
    /** Injected in tests; production creates one wired to SetConfigCommand. */
    settingsModel?: SettingsModel;
    initialPage?: SettingsPageId;
    initialQuery?: string;
    /** Controlled search query (used by SettingsModal for Escape/Cmd+F). */
    query?: string;
    onQueryChange?: (query: string) => void;
    /** Focus target for Cmd/Ctrl+F and initial focus. */
    searchInputRef?: RefObject<HTMLInputElement | null>;
    autoFocusSearch?: boolean;
}

const posixShellPresets = [
    { id: "nu", labelKey: "shell.nu" as const, path: "nu" },
    { id: "bash", labelKey: "shell.bash" as const, path: "/bin/bash" },
    { id: "zsh", labelKey: "shell.zsh" as const, path: "/bin/zsh" },
    { id: "fish", labelKey: "shell.fish" as const, path: "fish" },
];

const TERM_THEME_VARS: ReadonlyArray<[keyof TermThemeType, string]> = [
    ["background", "--term-background"],
    ["foreground", "--term-foreground"],
    ["cursor", "--term-cursor-accent"],
    ["selectionBackground", "--term-selection-background"],
    ["cmdtext", "--term-cmdtext"],
    ["gray", "--term-gray"],
    ["black", "--term-black"],
    ["red", "--term-red"],
    ["green", "--term-green"],
    ["yellow", "--term-yellow"],
    ["blue", "--term-blue"],
    ["magenta", "--term-magenta"],
    ["cyan", "--term-cyan"],
    ["white", "--term-white"],
    ["brightBlack", "--term-bright-black"],
    ["brightRed", "--term-bright-red"],
    ["brightGreen", "--term-bright-green"],
    ["brightYellow", "--term-bright-yellow"],
    ["brightBlue", "--term-bright-blue"],
    ["brightMagenta", "--term-bright-magenta"],
    ["brightCyan", "--term-bright-cyan"],
    ["brightWhite", "--term-bright-white"],
];

const TERM_ANSI_KEYS: ReadonlyArray<keyof TermThemeType> = [
    "black",
    "red",
    "green",
    "yellow",
    "blue",
    "magenta",
    "cyan",
    "white",
];

const TERM_BRIGHT_ANSI_KEYS: ReadonlyArray<keyof TermThemeType> = [
    "brightBlack",
    "brightRed",
    "brightGreen",
    "brightYellow",
    "brightBlue",
    "brightMagenta",
    "brightCyan",
    "brightWhite",
];

function formatDefault(field: SettingsFieldSpec, t: (key: MessageKey) => string): string {
    const value = getSettingDefault(field);
    if (field.kind === "boolean") {
        const display = field.invert ? !value : value;
        return display ? t("common.on") : t("common.off");
    }
    if (field.kind === "stringlist") {
        return Array.isArray(value) && value.length > 0 ? value.join(", ") : t("settings.opt.none");
    }
    if (value === "" || value == null) {
        return t("settings.opt.none");
    }
    return String(value);
}

function useSettingsModel(
    env: WaveConfigEnv,
    provided?: SettingsModel
): { model: SettingsModel; fullConfig: FullConfigType | null } {
    const fullConfig = useAtomValue(env.atoms.fullConfigAtom) as FullConfigType | null;
    const modelRef = useRef<SettingsModel | null>(provided ?? null);
    if (modelRef.current == null) {
        const initial = { ...((fullConfig?.settings ?? {}) as SettingsMap) };
        if (!initial["app:language"]) {
            initial["app:language"] = getLocale();
        }
        modelRef.current = new SettingsModel({
            initialSettings: initial,
            setConfig: async (updates) => {
                // SettingsMap is the dynamic key/value payload sent over SetConfigCommand.
                await env.rpc.SetConfigCommand(TabRpcClient, updates as unknown as SettingsType);
            },
            saveLanguage: saveAppLanguage,
        });
    }
    const model = modelRef.current;
    const settings = fullConfig?.settings as SettingsMap | undefined;
    useEffect(() => {
        if (settings) {
            const merged = { ...settings };
            if (!merged["app:language"]) {
                merged["app:language"] = getLocale();
            }
            model.applyExternalSettings(merged);
        }
    }, [model, settings]);
    return { model, fullConfig };
}

function SettingsFieldRow({
    field,
    model,
    fullConfig,
    t,
    stacked = false,
    controlOverride,
    preview,
}: {
    field: SettingsFieldSpec;
    model: SettingsModel;
    fullConfig: FullConfigType | null;
    t: (key: MessageKey, vars?: Record<string, string | number>) => string;
    stacked?: boolean;
    controlOverride?: ReactNode;
    preview?: ReactNode;
}) {
    const label = t(field.labelKey);
    const description = t(field.descriptionKey);
    const rawValue = model.getRawValue(field);
    const displayValue = model.getDisplayValue(field);
    const dirty = model.isDirty(field.key);
    const saving = model.isSaving(field.key);
    const error = model.getError(field.key);
    const isDefault = model.isDefault(field);
    const [draft, setDraft] = useState<string>(() => draftFromValue(field, displayValue));

    useEffect(() => {
        setDraft(draftFromValue(field, displayValue));
    }, [field, displayValue]);

    const commit = (next: unknown) => {
        void model.setValue(field, next);
    };

    const commitDraft = () => {
        switch (field.kind) {
            case "number": {
                if (draft.trim() === "") {
                    setDraft(draftFromValue(field, displayValue));
                    return;
                }
                const numeric = Number(draft);
                if (!Number.isFinite(numeric)) {
                    setDraft(draftFromValue(field, displayValue));
                    return;
                }
                commit(numeric);
                return;
            }
            case "stringlist": {
                const list = draft
                    .split(",")
                    .map((item) => item.trim())
                    .filter((item) => item.length > 0);
                commit(list);
                return;
            }
            default:
                commit(draft);
        }
    };

    const options = resolveOptions(field, fullConfig, t);
    const shellPresets = field.key === "term:localshellpath" ? resolveShellPresets() : null;
    const dependencyField = field.disabledWhen ? SETTINGS_FIELD_BY_KEY.get(field.disabledWhen.key) : null;
    const disabled =
        field.disabledWhen != null &&
        dependencyField != null &&
        model.getRawValue(dependencyField) !== field.disabledWhen.value;

    const resetButton = (
        <button
            type="button"
            aria-label={t("settings.resetFieldTitle", { label })}
            title={t("settings.resetFieldTitle", { label })}
            disabled={isDefault || saving || disabled}
            onClick={() => void model.resetValue(field)}
            className="w-8 h-8 flex items-center justify-center rounded border border-border text-secondary hover:bg-hoverbg hover:text-primary disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer transition-colors shrink-0"
        >
            <i className="fa fa-rotate-left text-xs" />
        </button>
    );

    const meta = (
        <>
            <div className="flex items-center gap-2 flex-wrap">
                {controlOverride ? (
                    <span className="text-sm font-medium">{label}</span>
                ) : (
                    <label className="text-sm font-medium" htmlFor={`setting-${field.key}`}>
                        {label}
                    </label>
                )}
                <code className="text-[11px] text-muted-foreground font-mono">{field.key}</code>
                {dirty && !saving && !error && (
                    <span className="text-[11px] text-warning">{t("settings.unsaved")}</span>
                )}
                {saving && <span className="text-[11px] text-muted-foreground">{t("settings.savingField")}</span>}
            </div>
            <div className="text-xs text-secondary mt-0.5">{description}</div>
            <div className="text-[11px] text-muted-foreground mt-1">
                {t("settings.defaultValue", { value: formatDefault(field, t) })}
            </div>
            {disabled && dependencyField && (
                <div className="text-[11px] text-warning mt-1">
                    {t("settings.fieldRequires", { label: t(dependencyField.labelKey) })}
                </div>
            )}
        </>
    );

    const defaultControl = (
        <div className={stacked ? "w-full" : "min-w-[220px] flex justify-end"}>
            {field.kind === "boolean" ? (
                <label className="inline-flex items-center justify-center min-w-9 min-h-9 cursor-pointer">
                    <input
                        id={`setting-${field.key}`}
                        type="checkbox"
                        role="switch"
                        aria-checked={Boolean(displayValue)}
                        aria-label={label}
                        checked={Boolean(displayValue)}
                        disabled={disabled}
                        onChange={(event) =>
                            commit(field.invert ? !event.target.checked : event.target.checked)
                        }
                        className="h-5 w-5 accent-accent cursor-pointer disabled:cursor-not-allowed disabled:opacity-40"
                    />
                </label>
            ) : field.kind === "select" ? (
                <select
                    id={`setting-${field.key}`}
                    aria-label={label}
                    value={String(displayValue ?? "")}
                    disabled={disabled}
                    onChange={(event) => commit(event.target.value)}
                    onKeyDown={(event) => {
                        if (event.key === "Escape") {
                            event.stopPropagation();
                        }
                    }}
                    className="w-full px-3 py-2 rounded border border-border bg-background text-sm outline-none focus:border-accent/60 disabled:opacity-40 disabled:cursor-not-allowed"
                >
                    {options.map((option) => (
                        <option key={option.value} value={option.value}>
                            {option.label}
                        </option>
                    ))}
                </select>
            ) : (
                <input
                    id={`setting-${field.key}`}
                    aria-label={label}
                    type={field.kind === "number" ? "number" : "text"}
                    min={field.min}
                    max={field.max}
                    step={field.step}
                    value={draft}
                    placeholder={field.placeholder}
                    disabled={disabled}
                    onChange={(event) => setDraft(event.target.value)}
                    onBlur={commitDraft}
                    onKeyDown={(event) =>
                        handleSettingsInputKeyDown(
                            event,
                            () => setDraft(draftFromValue(field, displayValue)),
                            commitDraft
                        )
                    }
                    className="w-full px-3 py-2 rounded border border-border bg-background text-sm font-mono outline-none focus:border-accent/60 disabled:opacity-40 disabled:cursor-not-allowed"
                />
            )}
        </div>
    );

    const control = controlOverride ?? defaultControl;

    return (
        <div
            className="flex flex-col gap-2 px-4 py-3 rounded-lg border border-border bg-background/60"
            data-setting-key={field.key}
        >
            {stacked ? (
                <>
                    <div className="flex items-start justify-between gap-3">
                        <div className="flex-1 min-w-0">{meta}</div>
                        {resetButton}
                    </div>
                    <div className="@max-w600:w-full w-full">{control}</div>
                    {preview}
                </>
            ) : (
                <div className="flex flex-col @max-w600:flex-col flex-row items-start gap-4">
                    <div className="flex-1 min-w-0">{meta}</div>
                    <div className="flex items-start gap-2 shrink-0 @max-w600:w-full">
                        {control}
                        {resetButton}
                    </div>
                    {preview}
                </div>
            )}
            {shellPresets && (
                <div className="flex flex-wrap gap-2 pt-1">
                    {shellPresets.map((preset) => (
                        <button
                            key={preset.id}
                            type="button"
                            onClick={() => {
                                setDraft(preset.path);
                                commit(preset.path);
                            }}
                            className={`px-3 py-1.5 rounded border text-xs transition-colors cursor-pointer ${
                                rawValue === preset.path
                                    ? "border-accent/70 bg-accent/15 text-primary"
                                    : "border-border hover:bg-hoverbg"
                            }`}
                        >
                            {t(preset.labelKey)}
                        </button>
                    ))}
                </div>
            )}
            {error && (
                <div className="flex items-center justify-between gap-3 px-3 py-2 rounded border border-error/40 bg-error/10 text-error text-xs">
                    <span>{t("settings.fieldError", { error })}</span>
                    <span className="flex gap-2 shrink-0">
                        <button
                            type="button"
                            onClick={() => void model.retryValue(field)}
                            className="underline hover:text-primary cursor-pointer"
                        >
                            {t("settings.retry")}
                        </button>
                        <button
                            type="button"
                            onClick={() => model.discardValue(field)}
                            className="underline hover:text-primary cursor-pointer"
                        >
                            {t("settings.discard")}
                        </button>
                    </span>
                </div>
            )}
        </div>
    );
}

function draftFromValue(field: SettingsFieldSpec, value: unknown): string {
    if (field.kind === "stringlist") {
        return Array.isArray(value) ? value.join(", ") : "";
    }
    if (value == null) return "";
    return String(value);
}

function resolveShellPresets() {
    if (!isWindows()) return posixShellPresets;
    return [
        { id: "nu", labelKey: "shell.nu" as const, path: "nu" },
        { id: "pwsh", labelKey: "shell.pwsh" as const, path: "pwsh" },
    ];
}

function resolveOptions(
    field: SettingsFieldSpec,
    fullConfig: FullConfigType | null,
    t: (key: MessageKey) => string
): { value: string; label: string }[] {
    if (field.dynamicOptions === "locales") {
        return LOCALES.map((locale) => ({ value: locale, label: localeLabel(locale) }));
    }
    if (field.dynamicOptions === "termthemes") {
        const themes = Object.keys(fullConfig?.termthemes ?? {});
        if (!themes.includes("default-dark")) themes.unshift("default-dark");
        const sorted = themes.sort((a, b) => a.localeCompare(b));
        return [
            { value: "default", label: t("settings.opt.followAppearance") },
            ...sorted.map((name) => ({
                value: name,
                label: fullConfig?.termthemes?.[name]?.["display:name"] ?? name,
            })),
        ];
    }
    const options: SettingsOptionSpec[] = field.options ?? [];
    return options.map((option) => ({
        value: option.value,
        label: option.label ?? (option.labelKey ? t(option.labelKey) : option.value),
    }));
}

function applyThemePreviewToDocument(value: string) {
    if (typeof document === "undefined" || !document.documentElement) return;
    applyWindowTheme(document.documentElement, value, {
        body: document.body,
        meta: document.querySelector<HTMLMetaElement>('meta[name="color-scheme"]'),
    });
}

function applyGlassPreviewToDocument(value: string) {
    if (typeof document === "undefined" || !document.documentElement) return;
    applyWindowGlass(document.documentElement, value);
}

function resolveThemePreviewConfig(fullConfig: FullConfigType | null, key: string): TermThemeType | null {
    const themes = fullConfig?.termthemes ?? {};
    if (key === "default") {
        let dark = true;
        if (typeof document !== "undefined") {
            const datasetTheme = document.documentElement?.dataset?.theme;
            if (datasetTheme === "light") dark = false;
            else if (datasetTheme === "dark") dark = true;
        }
        const preferred = dark ? "default-dark" : "default-light";
        return themes[preferred] ?? themes["default-dark"] ?? null;
    }
    return themes[key] ?? null;
}

function applyTermThemePreviewToDocument(fullConfig: FullConfigType | null, key: string) {
    if (typeof document === "undefined" || !document.documentElement?.style) return;
    const theme = resolveThemePreviewConfig(fullConfig, key);
    if (!theme) return;
    const style = document.documentElement.style;
    for (const [field, cssVar] of TERM_THEME_VARS) {
        const value = theme[field];
        if (typeof value === "string" && value.trim().length > 0) {
            style.setProperty(cssVar, value);
        }
    }
}

const ThemePreferenceSelector = memo(
    ({
        field,
        model,
        t,
    }: {
        field: SettingsFieldSpec;
        model: SettingsModel;
        t: (key: MessageKey) => string;
    }) => {
        const current = String(model.getRawValue(field) ?? "system");
        const restore = () => applyThemePreviewToDocument(String(model.getRawValue(field) ?? "system"));
        useEffect(
            () => () => applyThemePreviewToDocument(String(model.getRawValue(field) ?? "system")),
            [field, model]
        );
        const options: {
            value: string;
            label: string;
            background: string;
            foreground: string;
            accent: string;
        }[] = [
            {
                value: "system",
                label: t("settings.opt.system"),
                background: "linear-gradient(135deg, #fbfbfa 0 50%, #0f0f12 50% 100%)",
                foreground: "#6b7280",
                accent: "#5a8cff",
            },
            {
                value: "light",
                label: t("settings.opt.light"),
                background: "#fbfbfa",
                foreground: "#1b1c20",
                accent: "#3d6fff",
            },
            {
                value: "dark",
                label: t("settings.opt.dark"),
                background: "#0f0f12",
                foreground: "#ededed",
                accent: "#5a8cff",
            },
        ];
        return (
            <div className="grid grid-cols-3 gap-2" data-theme-preview-group="true">
                {options.map((option) => {
                    const selected = current === option.value;
                    return (
                        <button
                            key={option.value}
                            type="button"
                            aria-pressed={selected}
                            data-theme-option={option.value}
                            onClick={() => void model.setValue(field, option.value)}
                            onMouseEnter={() => applyThemePreviewToDocument(option.value)}
                            onMouseLeave={restore}
                            onFocus={() => applyThemePreviewToDocument(option.value)}
                            onBlur={restore}
                            className={`flex flex-col gap-2 p-2.5 rounded-lg border text-left transition-colors cursor-pointer ${
                                selected
                                    ? "border-accent bg-accentbg"
                                    : "border-border hover:bg-hoverbg"
                            }`}
                        >
                            <div
                                className="h-12 rounded border border-border relative overflow-hidden"
                                style={{ background: option.background }}
                            >
                                <div
                                    className="absolute left-2 top-2 h-2 w-10 rounded-sm"
                                    style={{ background: option.accent }}
                                />
                                <div
                                    className="absolute left-2 top-6 h-1.5 w-16 rounded-sm opacity-70"
                                    style={{ background: option.foreground }}
                                />
                                <div
                                    className="absolute left-2 bottom-2 h-1.5 w-8 rounded-sm opacity-50"
                                    style={{ background: option.foreground }}
                                />
                            </div>
                            <div className="flex items-center justify-between gap-2 text-sm">
                                <span className={selected ? "font-medium text-primary" : "text-secondary"}>
                                    {option.label}
                                </span>
                                {selected && <i className="fa fa-check text-xs text-accent" />}
                            </div>
                        </button>
                    );
                })}
            </div>
        );
    }
);
ThemePreferenceSelector.displayName = "ThemePreferenceSelector";

function glassPreviewStyle(mode: string): { background: string; backdropFilter: string } {
    switch (mode) {
        case "subtle":
            return {
                background: "rgb(from var(--modal-bg-color) r g b / 0.82)",
                backdropFilter: "blur(18px) saturate(140%)",
            };
        case "regular":
            return {
                background: "rgb(from var(--modal-bg-color) r g b / 0.68)",
                backdropFilter: "blur(28px) saturate(160%)",
            };
        default:
            return { background: "var(--modal-bg-color)", backdropFilter: "none" };
    }
}

const GlassModeSelector = memo(
    ({
        field,
        model,
        t,
    }: {
        field: SettingsFieldSpec;
        model: SettingsModel;
        t: (key: MessageKey) => string;
    }) => {
        const current = String(model.getRawValue(field) ?? "off");
        const restore = () => applyGlassPreviewToDocument(String(model.getRawValue(field) ?? "off"));
        useEffect(
            () => () => applyGlassPreviewToDocument(String(model.getRawValue(field) ?? "off")),
            [field, model]
        );
        const options = [
            { value: "off", label: t("settings.opt.off") },
            { value: "subtle", label: t("settings.opt.subtle") },
            { value: "regular", label: t("settings.opt.regular") },
        ];
        return (
            <div className="flex flex-col gap-2" data-glass-preview-group="true">
                <div className="grid grid-cols-3 gap-2">
                    {options.map((option) => {
                        const selected = current === option.value;
                        const preview = glassPreviewStyle(option.value);
                        return (
                            <button
                                key={option.value}
                                type="button"
                                aria-pressed={selected}
                                data-glass-preview={option.value}
                                onClick={() => void model.setValue(field, option.value)}
                                onMouseEnter={() => applyGlassPreviewToDocument(option.value)}
                                onMouseLeave={restore}
                                onFocus={() => applyGlassPreviewToDocument(option.value)}
                                onBlur={restore}
                                className={`flex flex-col gap-2 p-2.5 rounded-lg border text-left transition-colors cursor-pointer ${
                                    selected
                                        ? "border-accent bg-accentbg"
                                        : "border-border hover:bg-hoverbg"
                                }`}
                            >
                                <div className="h-12 rounded border border-border relative overflow-hidden bg-[linear-gradient(135deg,#5a8cff_0%,#b98cff_45%,#3ecf8e_100%)]">
                                    <div
                                        className="absolute inset-2 rounded border border-white/25"
                                        style={preview}
                                    />
                                </div>
                                <div className="flex items-center justify-between gap-2 text-sm">
                                    <span className={selected ? "font-medium text-primary" : "text-secondary"}>
                                        {option.label}
                                    </span>
                                    {selected && <i className="fa fa-check text-xs text-accent" />}
                                </div>
                            </button>
                        );
                    })}
                </div>
                <div className="text-[11px] text-muted-foreground">{t("settings.glassPreviewHint")}</div>
            </div>
        );
    }
);
GlassModeSelector.displayName = "GlassModeSelector";

function themeSwatchColors(
    theme: TermThemeType | null | undefined
): { background: string; foreground: string; accent: string; ansi: string[]; bright: string[] } {
    const fallback = {
        background: "var(--term-background)",
        foreground: "var(--term-foreground)",
        accent: "var(--term-blue)",
    };
    if (!theme) {
        return {
            ...fallback,
            ansi: TERM_ANSI_KEYS.map((key) => `var(--term-${key})`),
            bright: TERM_BRIGHT_ANSI_KEYS.map((key) => `var(--term-${key.replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`)})`),
        };
    }
    return {
        background: theme.background || fallback.background,
        foreground: theme.foreground || fallback.foreground,
        accent: theme.cursor || theme.blue || fallback.accent,
        ansi: TERM_ANSI_KEYS.map((key) => (theme[key] as string) || fallback.foreground),
        bright: TERM_BRIGHT_ANSI_KEYS.map((key) => (theme[key] as string) || fallback.foreground),
    };
}

const TermThemeGallery = memo(
    ({
        field,
        model,
        fullConfig,
        t,
    }: {
        field: SettingsFieldSpec;
        model: SettingsModel;
        fullConfig: FullConfigType | null;
        t: (key: MessageKey) => string;
    }) => {
        const selected = String(model.getRawValue(field) ?? "default");
        const restore = () => applyTermThemePreviewToDocument(fullConfig, String(model.getRawValue(field) ?? "default"));
        useEffect(
            () => () => applyTermThemePreviewToDocument(fullConfig, String(model.getRawValue(field) ?? "default")),
            [field, fullConfig, model]
        );
        const themeKeys = Object.keys(fullConfig?.termthemes ?? {}).sort((a, b) => {
            const orderA = fullConfig?.termthemes?.[a]?.["display:order"] ?? 0;
            const orderB = fullConfig?.termthemes?.[b]?.["display:order"] ?? 0;
            return orderA - orderB || a.localeCompare(b);
        });
        const entries: { key: string; label: string; theme: TermThemeType | null }[] = [
            {
                key: "default",
                label: t("settings.opt.followAppearance"),
                theme:
                    fullConfig?.termthemes?.["default-dark"] ??
                    fullConfig?.termthemes?.["default-light"] ??
                    null,
            },
            ...themeKeys.map((key) => ({
                key,
                label: fullConfig?.termthemes?.[key]?.["display:name"] ?? key,
                theme: fullConfig?.termthemes?.[key] ?? null,
            })),
        ];
        return (
            <div className="flex flex-col gap-2" data-term-theme-gallery="true">
                <div className="grid grid-cols-2 @max-w600:grid-cols-1 gap-2">
                    {entries.map((entry) => {
                        const isSelected = selected === entry.key;
                        const swatches = themeSwatchColors(entry.theme);
                        return (
                            <button
                                key={entry.key}
                                type="button"
                                aria-pressed={isSelected}
                                data-theme-key={entry.key}
                                onClick={() => void model.setValue(field, entry.key)}
                                onMouseEnter={() => applyTermThemePreviewToDocument(fullConfig, entry.key)}
                                onMouseLeave={restore}
                                onFocus={() => applyTermThemePreviewToDocument(fullConfig, entry.key)}
                                onBlur={restore}
                                className={`flex flex-col gap-2 p-2.5 rounded-lg border text-left transition-colors cursor-pointer ${
                                    isSelected
                                        ? "border-accent bg-accentbg"
                                        : "border-border hover:bg-hoverbg"
                                }`}
                            >
                                <div className="flex items-center justify-between gap-2 min-w-0">
                                    <span className="text-sm font-medium truncate">{entry.label}</span>
                                    {isSelected && <i className="fa fa-check text-xs text-accent shrink-0" />}
                                </div>
                                <div className="text-[10px] font-mono text-muted-foreground truncate">
                                    {entry.key}
                                </div>
                                <div
                                    className="h-9 rounded border border-border p-1.5 flex items-center gap-1.5"
                                    style={{ background: swatches.background }}
                                >
                                    <div
                                        className="h-4 w-4 rounded-sm shrink-0"
                                        style={{ background: swatches.foreground }}
                                        title="Foreground"
                                    />
                                    <div
                                        className="h-4 w-4 rounded-sm shrink-0"
                                        style={{ background: swatches.accent }}
                                        title="Accent"
                                    />
                                    <div className="grid grid-cols-8 gap-0.5 flex-1 min-w-0">
                                        {swatches.ansi.map((color, index) => (
                                            <span
                                                key={`ansi-${index}`}
                                                className="h-1.5 rounded-sm"
                                                style={{ background: color }}
                                            />
                                        ))}
                                        {swatches.bright.map((color, index) => (
                                            <span
                                                key={`bright-${index}`}
                                                className="h-1.5 rounded-sm"
                                                style={{ background: color }}
                                            />
                                        ))}
                                    </div>
                                </div>
                            </button>
                        );
                    })}
                </div>
                <div className="text-[11px] text-muted-foreground">{t("settings.themeGalleryHint")}</div>
            </div>
        );
    }
);
TermThemeGallery.displayName = "TermThemeGallery";

function CursorShapePreview({ shape, blink }: { shape: string; blink: boolean }) {
    const cursorClass = blink ? "animate-pulse" : "";
    return (
        <div className="h-7 px-2 rounded border border-border bg-background flex items-center gap-1 font-mono text-xs">
            <span className="text-muted-foreground">$</span>
            <span className="text-secondary">ls</span>
            {shape === "block" && (
                <span className={`inline-block w-2 h-4 bg-primary ${cursorClass}`} data-cursor-shape="block" />
            )}
            {shape === "bar" && (
                <span className={`inline-block w-0.5 h-4 bg-primary ${cursorClass}`} data-cursor-shape="bar" />
            )}
            {shape === "underline" && (
                <span
                    className={`inline-block w-2 h-0.5 bg-primary self-end mb-0.5 ${cursorClass}`}
                    data-cursor-shape="underline"
                />
            )}
        </div>
    );
}

const CursorPreviewSelector = memo(
    ({
        field,
        model,
        t,
    }: {
        field: SettingsFieldSpec;
        model: SettingsModel;
        t: (key: MessageKey) => string;
    }) => {
        const current = String(model.getRawValue(field) ?? "block");
        const blink = Boolean(model.getRawValue(SETTINGS_FIELD_BY_KEY.get("term:cursorblink")!));
        const options = [
            { value: "block", label: t("settings.opt.block") },
            { value: "bar", label: t("settings.opt.bar") },
            { value: "underline", label: t("settings.opt.underline") },
        ];
        return (
            <div className="flex flex-col gap-2" data-cursor-preview-group="true">
                <div className="grid grid-cols-3 gap-2">
                    {options.map((option) => {
                        const selected = current === option.value;
                        return (
                            <button
                                key={option.value}
                                type="button"
                                aria-pressed={selected}
                                data-cursor-option={option.value}
                                onClick={() => void model.setValue(field, option.value)}
                                className={`flex flex-col gap-2 p-2 rounded-lg border text-left transition-colors cursor-pointer ${
                                    selected
                                        ? "border-accent bg-accentbg"
                                        : "border-border hover:bg-hoverbg"
                                }`}
                            >
                                <CursorShapePreview shape={option.value} blink={blink} />
                                <span className={selected ? "text-sm font-medium text-primary" : "text-sm text-secondary"}>
                                    {option.label}
                                </span>
                            </button>
                        );
                    })}
                </div>
            </div>
        );
    }
);
CursorPreviewSelector.displayName = "CursorPreviewSelector";

const FontPreview = memo(
    ({ model, t }: { model: SettingsModel; t: (key: MessageKey) => string }) => {
        const familyField = SETTINGS_FIELD_BY_KEY.get("term:fontfamily")!;
        const sizeField = SETTINGS_FIELD_BY_KEY.get("term:fontsize")!;
        const weightField = SETTINGS_FIELD_BY_KEY.get("term:fontweight")!;
        const lineHeightField = SETTINGS_FIELD_BY_KEY.get("term:lineheight")!;
        const family = String(model.getRawValue(familyField) ?? "").trim();
        const sizeValue = Number(model.getRawValue(sizeField));
        const size = Number.isFinite(sizeValue) && sizeValue >= 4 && sizeValue <= 64 ? sizeValue : 12;
        const weightValue = Number(model.getRawValue(weightField));
        const weight = Number.isFinite(weightValue) ? Math.min(900, Math.max(100, Math.round(weightValue))) : 400;
        const lineHeightValue = Number(model.getRawValue(lineHeightField));
        const lineHeight =
            Number.isFinite(lineHeightValue) && lineHeightValue >= 1 && lineHeightValue <= 2 ? lineHeightValue : 1;
        return (
            <div className="flex flex-col gap-1 px-4 py-3 rounded-lg border border-border bg-background/60">
                <div className="text-xs font-medium text-secondary">{t("settings.fontPreview")}</div>
                <div
                    className="text-primary truncate"
                    style={{
                        fontFamily: family || "var(--fixed-font)",
                        fontSize: `${size}px`,
                        fontWeight: weight,
                        lineHeight: lineHeight * 1.5,
                    }}
                >
                    {t("settings.fontPreviewSample")}
                </div>
            </div>
        );
    }
);
FontPreview.displayName = "FontPreview";

const KeyboardShortcutsCard = memo(({ t }: { t: (key: MessageKey) => string }) => {
    const shortcuts: { keys: string; labelKey: MessageKey }[] = [
        { keys: "Cmd/Ctrl + ,", labelKey: "settings.shortcut.openSettings" },
        { keys: "Cmd/Ctrl + F", labelKey: "settings.shortcut.searchSettings" },
        { keys: "Esc", labelKey: "settings.shortcut.closeModal" },
        { keys: "Cmd/Ctrl + N", labelKey: "settings.shortcut.newBlock" },
        { keys: "Cmd/Ctrl + T", labelKey: "settings.shortcut.newTab" },
        { keys: "Cmd/Ctrl + D", labelKey: "settings.shortcut.splitRight" },
        { keys: "Cmd/Ctrl + Shift + D", labelKey: "settings.shortcut.splitDown" },
        { keys: "Cmd/Ctrl + [ / ]", labelKey: "settings.shortcut.switchTab" },
        { keys: "Ctrl + Shift + Arrow", labelKey: "settings.shortcut.focusPane" },
        { keys: "Cmd/Ctrl + Shift + A", labelKey: "settings.shortcut.aiPanel" },
        { keys: "Cmd/Ctrl + F (terminal)", labelKey: "settings.shortcut.terminalSearch" },
        { keys: "Cmd/Ctrl + W", labelKey: "settings.shortcut.closeBlock" },
    ];
    return (
        <div className="flex flex-col gap-2 px-4 py-3 rounded-lg border border-border bg-background/60">
            <div className="text-sm font-medium">{t("settings.keyboardShortcuts")}</div>
            <div className="text-xs text-secondary">{t("settings.keyboardShortcutsHint")}</div>
            <div className="grid grid-cols-2 @max-w600:grid-cols-1 gap-x-6 gap-y-1.5 mt-1">
                {shortcuts.map((shortcut) => (
                    <div key={shortcut.labelKey} className="flex items-center justify-between gap-3 text-xs">
                        <span className="text-secondary">{t(shortcut.labelKey)}</span>
                        <kbd className="px-1.5 py-0.5 rounded border border-border bg-background font-mono text-[11px] text-primary whitespace-nowrap">
                            {shortcut.keys}
                        </kbd>
                    </div>
                ))}
            </div>
        </div>
    );
});
KeyboardShortcutsCard.displayName = "KeyboardShortcutsCard";

const BrowserEngineCard = memo(() => {
    const { t } = useI18n();
    const [engineInfo, setEngineInfo] = useState<BrowserEngineInfo | null>(null);

    useEffect(() => {
        const api = getApi();
        if (!api?.isMyGoHost?.()) {
            setEngineInfo({ engine: "electron", name: "Electron webview", available: true, platform: "" });
            return;
        }
        if (!api.browserEngineInfo) return;
        let cancelled = false;
        api.browserEngineInfo()
            .then((info) => {
                if (!cancelled) setEngineInfo(info);
            })
            .catch((err) => {
                if (!cancelled) {
                    setEngineInfo({ engine: "unknown", name: String(err), available: false, platform: "" });
                }
            });
        return () => {
            cancelled = true;
        };
    }, []);

    return (
        <div className="flex flex-col gap-1 px-4 py-3 rounded-lg border border-border bg-background/60">
            <div className="text-sm font-medium">{t("settings.browserEngine")}</div>
            <div className="text-xs text-secondary">{t("settings.browserEngineDesc")}</div>
            {engineInfo && (
                <div className="text-xs flex items-center gap-2 mt-1">
                    <span>{engineInfo.name}</span>
                    <span className={engineInfo.available ? "text-success" : "text-error"}>
                        {engineInfo.available
                            ? t("settings.browserEngineAvailable")
                            : t("settings.browserEngineUnavailable")}
                    </span>
                </div>
            )}
        </div>
    );
});
BrowserEngineCard.displayName = "BrowserEngineCard";

const ShellInstallLinks = memo(() => {
    const { t } = useI18n();
    return (
        <div className="flex flex-col gap-1.5 px-4 py-3 rounded-lg border border-border bg-background/60 text-xs">
            <div className="text-sm font-medium">{t("settings.installShell")}</div>
            <div className="text-secondary">{t("settings.shellDescription")}</div>
            <a
                className="text-accent hover:underline"
                href="https://www.nushell.sh/"
                target="_blank"
                rel="noopener noreferrer"
            >
                Nushell — https://www.nushell.sh/
            </a>
            <a
                className="text-accent hover:underline"
                href="https://learn.microsoft.com/powershell/scripting/install/installing-powershell-on-windows"
                target="_blank"
                rel="noopener noreferrer"
            >
                {t("settings.pwshGuide")}
            </a>
            <div className="text-muted-foreground">{t("shell.unsupported")}</div>
        </div>
    );
});
ShellInstallLinks.displayName = "ShellInstallLinks";

const SettingsContent = memo(
    ({
        model,
        settingsModel,
        initialPage,
        initialQuery,
        query: controlledQuery,
        onQueryChange,
        searchInputRef,
        autoFocusSearch = false,
    }: SettingsContentProps) => {
        const { t, locale } = useI18n();
        const env = useWaveEnv<WaveConfigEnv>();
        const { model: settings, fullConfig } = useSettingsModel(env, settingsModel);
        useSyncExternalStore(settings.subscribe, settings.getVersion, settings.getVersion);
        const setActiveTab = useSetAtom(model.activeTabAtom);
        const [page, setPage] = useState<SettingsPageId>(initialPage ?? "general");
        const [internalQuery, setInternalQuery] = useState(initialQuery ?? "");
        const localSearchRef = useRef<HTMLInputElement>(null);
        const resolvedSearchRef = searchInputRef ?? localSearchRef;
        const navRefs = useRef<Record<string, HTMLButtonElement | null>>({});
        const query = controlledQuery ?? internalQuery;

        const updateQuery = (next: string) => {
            if (onQueryChange) {
                onQueryChange(next);
            } else {
                setInternalQuery(next);
            }
        };

        const modeField = SETTINGS_FIELD_BY_KEY.get("app:uimode");
        const rawMode = modeField ? settings.getRawValue(modeField) : "advanced";
        const mode: SettingsMode = rawMode === "simple" ? "simple" : "advanced";
        const pages = useMemo(() => getSettingsPagesForMode(mode), [mode]);
        const activePage = pages.some((candidate) => candidate.id === page)
            ? page
            : (pages[0]?.id ?? "general");
        const results = useMemo(() => searchSettings(query, translate, mode), [query, locale, mode]);
        const advancedMatches = useMemo(
            () => (mode === "simple" ? countAdvancedSettingsMatches(query, translate) : 0),
            [query, locale, mode]
        );
        const searching = query.trim().length > 0;
        const pageSpec = pages.find((candidate) => candidate.id === activePage) ?? pages[0] ?? SETTINGS_PAGES[0];
        const pageFields = useMemo(() => getSettingsForPage(activePage, mode), [activePage, mode]);
        const dirtyKeys = settings.getDirtyKeys();
        const pending = settings.hasPendingSaves();

        const groupedFields = useMemo(() => {
            const groups: { key: MessageKey | null; fields: SettingsFieldSpec[] }[] = [];
            for (const field of pageFields) {
                const key = field.sectionKey ?? null;
                let group = groups.find((candidate) => candidate.key === key);
                if (!group) {
                    group = { key, fields: [] };
                    groups.push(group);
                }
                group.fields.push(field);
            }
            return groups;
        }, [pageFields]);

        const renderField = (field: SettingsFieldSpec) => (
            <SettingsFieldRow key={field.key} field={field} model={settings} fullConfig={fullConfig} t={t} />
        );

        const renderAppearanceField = (field: SettingsFieldSpec) => {
            switch (field.key) {
                case "window:theme":
                    return (
                        <SettingsFieldRow
                            key={field.key}
                            field={field}
                            model={settings}
                            fullConfig={fullConfig}
                            t={t}
                            stacked
                            controlOverride={
                                <ThemePreferenceSelector field={field} model={settings} t={t} />
                            }
                        />
                    );
                case "window:glass":
                    return (
                        <SettingsFieldRow
                            key={field.key}
                            field={field}
                            model={settings}
                            fullConfig={fullConfig}
                            t={t}
                            stacked
                            controlOverride={<GlassModeSelector field={field} model={settings} t={t} />}
                        />
                    );
                case "term:theme":
                    return (
                        <SettingsFieldRow
                            key={field.key}
                            field={field}
                            model={settings}
                            fullConfig={fullConfig}
                            t={t}
                            stacked
                            controlOverride={
                                <TermThemeGallery
                                    field={field}
                                    model={settings}
                                    fullConfig={fullConfig}
                                    t={t}
                                />
                            }
                        />
                    );
                case "term:cursor":
                    return (
                        <SettingsFieldRow
                            key={field.key}
                            field={field}
                            model={settings}
                            fullConfig={fullConfig}
                            t={t}
                            stacked
                            controlOverride={<CursorPreviewSelector field={field} model={settings} t={t} />}
                        />
                    );
                default:
                    return renderField(field);
            }
        };

        const openConfigFile = (file: ConfigFile) => {
            if (typeof model.confirmDiscardChanges === "function" && !model.confirmDiscardChanges()) return;
            if (typeof model.loadFile === "function") {
                void model.loadFile(file);
            }
            setActiveTab(file.visualComponent ? "visual" : "json");
        };

        const openRawSettings = () => {
            const files =
                typeof model.getConfigFiles === "function" ? model.getConfigFiles() : [];
            const settingsFile = files.find((file) => file.path === "settings.json");
            if (settingsFile && typeof model.loadFile === "function") {
                if (typeof model.confirmDiscardChanges === "function" && !model.confirmDiscardChanges()) return;
                void model.loadFile(settingsFile);
            }
            setActiveTab("json");
        };

        const handleNavKeyDown = (event: React.KeyboardEvent<HTMLElement>) => {
            const next = nextSettingsPageId(
                activePage,
                event.key,
                pages.map((candidate) => candidate.id)
            );
            if (!next) return;
            event.preventDefault();
            event.stopPropagation();
            setPage(next as SettingsPageId);
            updateQuery("");
            navRefs.current[next]?.focus();
        };

        const configFiles =
            typeof model.getConfigFiles === "function"
                ? model.getConfigFiles().filter((file) => file.path !== "settings.json")
                : [];

        return (
            <div className="@container flex h-full min-h-0 w-full" data-testid="settings-content">
                <aside className="w-[200px] @max-w600:w-[156px] shrink-0 border-r border-border flex flex-col min-h-0 bg-background/40">
                    <div className="p-3 border-b border-border">
                        <div className="flex items-center gap-2 px-2 py-1.5 rounded border border-border bg-background focus-within:border-accent/60">
                            <i className="fa fa-magnifying-glass text-xs text-muted-foreground" />
                            <input
                                ref={resolvedSearchRef}
                                type="search"
                                autoFocus={autoFocusSearch}
                                aria-label={t("settings.searchPlaceholder")}
                                placeholder={t("settings.searchPlaceholder")}
                                value={query}
                                onChange={(event) => updateQuery(event.target.value)}
                                className="w-full min-w-0 bg-transparent text-sm outline-none"
                            />
                            {query.length > 0 && (
                                <button
                                    type="button"
                                    aria-label={t("settings.clearSearch")}
                                    title={t("settings.clearSearch")}
                                    onClick={() => {
                                        updateQuery("");
                                        resolvedSearchRef.current?.focus();
                                    }}
                                    className="w-5 h-5 flex items-center justify-center rounded text-muted-foreground hover:text-primary hover:bg-hoverbg cursor-pointer shrink-0"
                                >
                                    <i className="fa fa-xmark text-[11px]" />
                                </button>
                            )}
                        </div>
                        <div
                            role="group"
                            aria-label={t("settings.mode.label")}
                            className="mt-2 flex rounded border border-border overflow-hidden text-xs"
                        >
                            {(["simple", "advanced"] as const).map((option) => (
                                <button
                                    key={option}
                                    type="button"
                                    aria-pressed={mode === option}
                                    onClick={() => {
                                        if (modeField) void settings.setValue(modeField, option);
                                    }}
                                    className={`flex-1 px-2 py-1 cursor-pointer transition-colors ${
                                        mode === option
                                            ? "bg-accentbg text-primary font-medium"
                                            : "text-secondary hover:bg-hoverbg hover:text-primary"
                                    }`}
                                >
                                    {option === "simple"
                                        ? t("settings.mode.simple")
                                        : t("settings.mode.advanced")}
                                </button>
                            ))}
                        </div>
                    </div>
                    <nav
                        className="flex-1 min-h-0 overflow-y-auto p-2 flex flex-col gap-0.5"
                        aria-label={t("settings.title")}
                        onKeyDown={handleNavKeyDown}
                    >
                        {pages.map((candidate, index) => {
                            const active = !searching && activePage === candidate.id;
                            const tabIndex = active || (searching && index === 0) ? 0 : -1;
                            return (
                                <button
                                    key={candidate.id}
                                    ref={(el) => {
                                        navRefs.current[candidate.id] = el;
                                    }}
                                    type="button"
                                    tabIndex={tabIndex}
                                    aria-current={active ? "page" : undefined}
                                    onClick={() => {
                                        setPage(candidate.id);
                                        updateQuery("");
                                    }}
                                    className={`flex items-center gap-2 px-3 py-2.5 rounded text-sm text-left transition-colors cursor-pointer ${
                                        active
                                            ? "bg-accentbg text-primary font-medium"
                                            : "text-secondary hover:bg-hoverbg hover:text-primary"
                                    }`}
                                >
                                    <i className={`fa ${candidate.icon} w-4 text-center text-xs`} />
                                    <span className="truncate">{t(candidate.labelKey)}</span>
                                </button>
                            );
                        })}
                    </nav>
                </aside>
                <div className="flex flex-col flex-1 min-w-0 min-h-0">
                    <div className="flex-1 min-h-0 overflow-y-auto p-5 @max-w600:p-3">
                        {searching ? (
                            <div className="flex flex-col gap-3 max-w-[780px]">
                                <div>
                                    <div className="text-lg font-semibold">{t("settings.searchResults")}</div>
                                    <div className="text-xs text-secondary mt-1">
                                        {t("settings.searchCount", { count: results.length })}
                                    </div>
                                    {mode === "simple" && advancedMatches > 0 && (
                                        <div className="text-xs text-warning mt-1" role="status">
                                            {t("settings.advancedMatchesHint", { count: advancedMatches })}
                                        </div>
                                    )}
                                </div>
                                {results.length === 0 ? (
                                    <div className="text-sm text-muted-foreground py-8">{t("settings.noMatches")}</div>
                                ) : (
                                    results.map((field) => (
                                        <div key={field.key} className="flex flex-col gap-1">
                                            <div className="text-[11px] uppercase tracking-wide text-muted-foreground">
                                                {t(
                                                    SETTINGS_PAGES.find((candidate) => candidate.id === field.page)
                                                        ?.labelKey ?? "settings.page.general"
                                                )}
                                            </div>
                                            {renderField(field)}
                                        </div>
                                    ))
                                )}
                            </div>
                        ) : (
                            <div className="flex flex-col gap-4 max-w-[780px]">
                                <div>
                                    <div className="text-lg font-semibold">{t(pageSpec.labelKey)}</div>
                                    <div className="text-xs text-secondary mt-1">{t(pageSpec.descriptionKey)}</div>
                                </div>
                                {groupedFields.map((group) => (
                                    <div key={group.key ?? "all"} className="flex flex-col gap-3">
                                        {group.key && (
                                            <div className="flex items-center gap-2 pt-1">
                                                <div className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                                                    {t(group.key)}
                                                </div>
                                                <div className="h-px flex-1 bg-border" />
                                            </div>
                                        )}
                                        {group.fields.map((field) =>
                                            activePage === "appearance" ? (
                                                <div key={field.key}>{renderAppearanceField(field)}</div>
                                            ) : (
                                                renderField(field)
                                            )
                                        )}
                                        {activePage === "appearance" && group.key === "settings.section.terminal" && (
                                            <FontPreview model={settings} t={t} />
                                        )}
                                    </div>
                                ))}
                                {activePage === "agents" && (
                                    <div className="rounded-lg border border-border overflow-hidden min-h-[360px]">
                                        <AgentsSettings embedded />
                                    </div>
                                )}
                                {activePage === "general" && <BrowserEngineCard />}
                                {activePage === "terminal" && <ShellInstallLinks />}
                                {activePage === "keyboard" && <KeyboardShortcutsCard t={t} />}
                                {activePage === "extensions" && (
                                    <div className="px-4 py-3 rounded-lg border border-border bg-background/60 text-xs text-secondary">
                                        {t("settings.extensionsHostNote")}
                                    </div>
                                )}
                                {activePage === "advanced" && (
                                    <>
                                        <div className="flex items-center justify-between gap-4 px-4 py-3 rounded-lg border border-border bg-background/60">
                                            <div>
                                                <div className="text-sm font-medium">{t("settings.rawJson")}</div>
                                                <div className="text-xs text-secondary mt-0.5">
                                                    {t("settings.rawJsonHint")}
                                                </div>
                                            </div>
                                            <button
                                                type="button"
                                                onClick={openRawSettings}
                                                className="px-3 py-1.5 rounded border border-border text-sm hover:bg-hoverbg cursor-pointer shrink-0"
                                            >
                                                {t("settings.openRawJson")}
                                            </button>
                                        </div>
                                        {configFiles.length > 0 && (
                                            <div className="flex flex-col gap-2 px-4 py-3 rounded-lg border border-border bg-background/60">
                                                <div>
                                                    <div className="text-sm font-medium">{t("settings.configFiles")}</div>
                                                    <div className="text-xs text-secondary mt-0.5">
                                                        {t("settings.configFilesHint")}
                                                    </div>
                                                </div>
                                                <div className="flex flex-col gap-1.5">
                                                    {configFiles.map((file) => (
                                                        <button
                                                            key={file.path}
                                                            type="button"
                                                            onClick={() => openConfigFile(file)}
                                                            className="flex items-center justify-between gap-3 px-3 py-2 rounded border border-border text-left hover:bg-hoverbg cursor-pointer transition-colors"
                                                        >
                                                            <span className="min-w-0">
                                                                <span className="block text-sm text-primary truncate">
                                                                    {file.name}
                                                                </span>
                                                                {file.description && (
                                                                    <span className="block text-xs text-muted-foreground truncate">
                                                                        {file.description}
                                                                    </span>
                                                                )}
                                                            </span>
                                                            <span className="text-xs text-secondary shrink-0">
                                                                {t("settings.openFile")}
                                                            </span>
                                                        </button>
                                                    ))}
                                                </div>
                                            </div>
                                        )}
                                    </>
                                )}
                            </div>
                        )}
                    </div>
                    <div className="flex items-center justify-between gap-3 px-5 py-2 border-t border-border shrink-0 text-xs">
                        <span
                            className={
                                dirtyKeys.length > 0
                                    ? "text-warning"
                                    : pending
                                      ? "text-secondary"
                                      : "text-muted-foreground"
                            }
                        >
                            {dirtyKeys.length > 0
                                ? t("settings.unsavedCount", { count: dirtyKeys.length })
                                : pending
                                  ? t("settings.savingField")
                                  : t("settings.applyLive")}
                        </span>
                        {dirtyKeys.length > 0 && (
                            <button
                                type="button"
                                onClick={() => settings.discardAll()}
                                className="underline text-secondary hover:text-primary cursor-pointer"
                            >
                                {t("settings.discardAll")}
                            </button>
                        )}
                    </div>
                </div>
            </div>
        );
    }
);

SettingsContent.displayName = "SettingsContent";

export { SettingsContent };
