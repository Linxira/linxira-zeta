// Copyright 2026, Linxira OS
// SPDX-License-Identifier: Apache-2.0

import { AgentsSettings } from "@/app/modals/agentssettings";
import { saveAppLanguage } from "@/app/store/app-language";
import { TabRpcClient } from "@/app/store/wshrpcutil";
import type { WaveConfigViewModel } from "@/app/view/waveconfig/waveconfig-model";
import type { WaveConfigEnv } from "@/app/view/waveconfig/waveconfigenv";
import { useWaveEnv } from "@/app/waveenv/waveenv";
import { getApi } from "@/store/global";
import { isWindows } from "@/util/platformutil";
import { useAtomValue, useSetAtom } from "jotai";
import { memo, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { LOCALES, getLocale, localeLabel, t as translate, useI18n, type MessageKey } from "../../../i18n";
import { SettingsModel, type SettingsMap } from "./settings-model";
import {
    SETTINGS_FIELD_BY_KEY,
    SETTINGS_PAGES,
    getSettingDefault,
    getSettingsForPage,
    searchSettings,
    type SettingsFieldSpec,
    type SettingsOptionSpec,
    type SettingsPageId,
} from "./settings-spec";

interface SettingsContentProps {
    model: WaveConfigViewModel;
    /** Injected in tests; production creates one wired to SetConfigCommand. */
    settingsModel?: SettingsModel;
    initialPage?: SettingsPageId;
    initialQuery?: string;
}

const posixShellPresets = [
    { id: "nu", labelKey: "shell.nu" as const, path: "nu" },
    { id: "bash", labelKey: "shell.bash" as const, path: "/bin/bash" },
    { id: "zsh", labelKey: "shell.zsh" as const, path: "/bin/zsh" },
    { id: "fish", labelKey: "shell.fish" as const, path: "fish" },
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
                await env.rpc.SetConfigCommand(TabRpcClient, updates as any);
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

const SettingsFieldRow = memo(
    ({
        field,
        model,
        fullConfig,
        t,
    }: {
        field: SettingsFieldSpec;
        model: SettingsModel;
        fullConfig: FullConfigType | null;
        t: (key: MessageKey, vars?: Record<string, string | number>) => string;
    }) => {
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

        return (
            <div
                className="flex flex-col gap-2 px-4 py-3 rounded-lg border border-border bg-background/60"
                data-setting-key={field.key}
            >
                <div className="flex items-start gap-4">
                    <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                            <label className="text-sm font-medium" htmlFor={`setting-${field.key}`}>
                                {label}
                            </label>
                            <code className="text-[11px] text-muted-foreground font-mono">{field.key}</code>
                            {dirty && !saving && !error && (
                                <span className="text-[11px] text-warning">{t("settings.unsaved")}</span>
                            )}
                            {saving && (
                                <span className="text-[11px] text-muted-foreground">{t("settings.savingField")}</span>
                            )}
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
                    </div>
                    <div className="flex items-start gap-2 shrink-0">
                        <div className="min-w-[220px] flex justify-end">
                            {field.kind === "boolean" ? (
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
                                    className="mt-1 h-4 w-4 accent-accent cursor-pointer disabled:cursor-not-allowed disabled:opacity-40"
                                />
                            ) : field.kind === "select" ? (
                                <select
                                    id={`setting-${field.key}`}
                                    aria-label={label}
                                    value={String(displayValue ?? "")}
                                    disabled={disabled}
                                    onChange={(event) => commit(event.target.value)}
                                    className="w-full px-2 py-1.5 rounded border border-border bg-background text-sm outline-none focus:border-accent/60 disabled:opacity-40 disabled:cursor-not-allowed"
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
                                    onKeyDown={(event) => {
                                        if (event.key === "Enter") {
                                            commitDraft();
                                        } else if (event.key === "Escape") {
                                            setDraft(draftFromValue(field, displayValue));
                                        }
                                    }}
                                    className="w-full px-2 py-1.5 rounded border border-border bg-background text-sm font-mono outline-none focus:border-accent/60 disabled:opacity-40 disabled:cursor-not-allowed"
                                />
                            )}
                        </div>
                        <button
                            type="button"
                            aria-label={t("settings.resetFieldTitle", { label })}
                            title={t("settings.resetFieldTitle", { label })}
                            disabled={isDefault || saving || disabled}
                            onClick={() => void model.resetValue(field)}
                            className="mt-0.5 w-7 h-7 flex items-center justify-center rounded border border-border text-secondary hover:bg-hoverbg hover:text-primary disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer transition-colors"
                        >
                            <i className="fa fa-rotate-left text-xs" />
                        </button>
                    </div>
                </div>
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
                                className={`px-2.5 py-1 rounded border text-xs transition-colors ${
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
);

SettingsFieldRow.displayName = "SettingsFieldRow";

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
        return themes
            .sort((a, b) => a.localeCompare(b))
            .map((name) => ({
                value: name,
                label: fullConfig?.termthemes?.[name]?.["display:name"] ?? name,
            }));
    }
    const options: SettingsOptionSpec[] = field.options ?? [];
    return options.map((option) => ({
        value: option.value,
        label: option.label ?? (option.labelKey ? t(option.labelKey) : option.value),
    }));
}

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

const SettingsContent = memo(({ model, settingsModel, initialPage, initialQuery }: SettingsContentProps) => {
    const { t, locale } = useI18n();
    const env = useWaveEnv<WaveConfigEnv>();
    const { model: settings, fullConfig } = useSettingsModel(env, settingsModel);
    useSyncExternalStore(settings.subscribe, settings.getVersion, settings.getVersion);
    const setActiveTab = useSetAtom(model.activeTabAtom);
    const [page, setPage] = useState<SettingsPageId>(initialPage ?? "general");
    const [query, setQuery] = useState(initialQuery ?? "");

    const results = useMemo(() => searchSettings(query, translate), [query, locale]);
    const searching = query.trim().length > 0;
    const pageSpec = SETTINGS_PAGES.find((candidate) => candidate.id === page) ?? SETTINGS_PAGES[0];
    const pageFields = useMemo(() => getSettingsForPage(page), [page]);
    const dirtyKeys = settings.getDirtyKeys();
    const pending = settings.hasPendingSaves();

    const renderField = (field: SettingsFieldSpec) => (
        <SettingsFieldRow key={field.key} field={field} model={settings} fullConfig={fullConfig} t={t} />
    );

    return (
        <div className="flex h-full min-h-0 w-full" data-testid="settings-content">
            <aside className="w-[210px] shrink-0 border-r border-border flex flex-col min-h-0 bg-background/40">
                <div className="p-3 border-b border-border">
                    <div className="flex items-center gap-2 px-2 py-1.5 rounded border border-border bg-background">
                        <i className="fa fa-magnifying-glass text-xs text-muted-foreground" />
                        <input
                            type="search"
                            aria-label={t("settings.searchPlaceholder")}
                            placeholder={t("settings.searchPlaceholder")}
                            value={query}
                            onChange={(event) => setQuery(event.target.value)}
                            className="w-full bg-transparent text-sm outline-none"
                        />
                    </div>
                </div>
                <nav
                    className="flex-1 min-h-0 overflow-y-auto p-2 flex flex-col gap-0.5"
                    aria-label={t("settings.title")}
                >
                    {SETTINGS_PAGES.map((candidate) => (
                        <button
                            key={candidate.id}
                            type="button"
                            aria-current={!searching && page === candidate.id ? "page" : undefined}
                            onClick={() => {
                                setPage(candidate.id);
                                setQuery("");
                            }}
                            className={`flex items-center gap-2 px-3 py-2 rounded text-sm text-left transition-colors cursor-pointer ${
                                !searching && page === candidate.id
                                    ? "bg-accentbg text-primary font-medium"
                                    : "text-secondary hover:bg-hoverbg hover:text-primary"
                            }`}
                        >
                            <i className={`fa ${candidate.icon} w-4 text-center text-xs`} />
                            <span className="truncate">{t(candidate.labelKey)}</span>
                        </button>
                    ))}
                </nav>
            </aside>
            <div className="flex flex-col flex-1 min-w-0 min-h-0">
                <div className="flex-1 min-h-0 overflow-y-auto p-5">
                    {searching ? (
                        <div className="flex flex-col gap-3 max-w-[760px]">
                            <div>
                                <div className="text-lg font-semibold">{t("settings.searchResults")}</div>
                                <div className="text-xs text-secondary mt-1">
                                    {t("settings.searchCount", { count: results.length })}
                                </div>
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
                        <div className="flex flex-col gap-4 max-w-[760px]">
                            <div>
                                <div className="text-lg font-semibold">{t(pageSpec.labelKey)}</div>
                                <div className="text-xs text-secondary mt-1">{t(pageSpec.descriptionKey)}</div>
                            </div>
                            {page === "agents" ? (
                                <>
                                    {pageFields.map(renderField)}
                                    <div className="rounded-lg border border-border overflow-hidden h-[420px]">
                                        <AgentsSettings />
                                    </div>
                                </>
                            ) : (
                                pageFields.map(renderField)
                            )}
                            {page === "general" && <BrowserEngineCard />}
                            {page === "terminal" && <ShellInstallLinks />}
                            {page === "extensions" && (
                                <div className="px-4 py-3 rounded-lg border border-border bg-background/60 text-xs text-secondary">
                                    {t("settings.extensionsHostNote")}
                                </div>
                            )}
                            {page === "advanced" && (
                                <div className="flex items-center justify-between gap-4 px-4 py-3 rounded-lg border border-border bg-background/60">
                                    <div>
                                        <div className="text-sm font-medium">{t("settings.rawJson")}</div>
                                        <div className="text-xs text-secondary mt-0.5">{t("settings.rawJsonHint")}</div>
                                    </div>
                                    <button
                                        type="button"
                                        onClick={() => setActiveTab("json")}
                                        className="px-3 py-1.5 rounded border border-border text-sm hover:bg-hoverbg cursor-pointer shrink-0"
                                    >
                                        {t("settings.openRawJson")}
                                    </button>
                                </div>
                            )}
                        </div>
                    )}
                </div>
                <div className="flex items-center justify-between gap-3 px-5 py-2 border-t border-border shrink-0 text-xs">
                    <span
                        className={
                            dirtyKeys.length > 0 ? "text-warning" : pending ? "text-secondary" : "text-muted-foreground"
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
});

SettingsContent.displayName = "SettingsContent";

export { SettingsContent };
