// Copyright 2026, Linxira OS
// SPDX-License-Identifier: Apache-2.0

import type { Locale } from "../../../i18n";
import { SETTINGS_FIELDS, getSettingDefault, type SettingsFieldSpec } from "./settings-spec";

export type SettingsMap = Record<string, unknown>;

export interface SettingsModelOptions {
    initialSettings?: SettingsMap;
    setConfig: (updates: SettingsMap) => Promise<void>;
    saveLanguage?: (locale: Locale) => Promise<string | null>;
}

function errorText(error: unknown): string {
    if (error instanceof Error && error.message) return error.message;
    return String(error ?? "unknown error");
}

function valuesEqual(a: unknown, b: unknown): boolean {
    if (Array.isArray(a) && Array.isArray(b)) {
        return a.length === b.length && a.every((item, index) => item === b[index]);
    }
    return a === b;
}

function normalizeStoredValue(field: SettingsFieldSpec, value: unknown): unknown {
    switch (field.kind) {
        case "boolean":
            return Boolean(value);
        case "number": {
            const numeric = typeof value === "number" ? value : Number(value);
            if (!Number.isFinite(numeric)) return value;
            let clamped = numeric;
            if (field.min != null && clamped < field.min) clamped = field.min;
            if (field.max != null && clamped > field.max) clamped = field.max;
            return clamped;
        }
        case "stringlist": {
            if (Array.isArray(value)) {
                return value.map((item) => String(item).trim()).filter((item) => item.length > 0);
            }
            return String(value ?? "")
                .split(",")
                .map((item) => item.trim())
                .filter((item) => item.length > 0);
        }
        default:
            return value == null ? "" : String(value);
    }
}

/**
 * Pure, testable state for the structured settings pages. Changes are applied
 * live through setConfig (SetConfigCommand); a failed save stays dirty with an
 * error until retried or discarded, matching the native settings sheet.
 */
export class SettingsModel {
    private confirmed: SettingsMap = {};
    private local: SettingsMap = {};
    private dirtyKeys = new Set<string>();
    private errors = new Map<string, string>();
    private pending = new Map<string, number>();
    private pendingResets = new Set<string>();
    private requestSeq = new Map<string, number>();
    private confirmedSeq = new Map<string, number>();
    private version = 0;
    private listeners = new Set<() => void>();
    private readonly setConfig: (updates: SettingsMap) => Promise<void>;
    private readonly saveLanguage?: (locale: Locale) => Promise<string | null>;

    constructor(options: SettingsModelOptions) {
        this.setConfig = options.setConfig;
        this.saveLanguage = options.saveLanguage;
        this.confirmed = { ...(options.initialSettings ?? {}) };
        this.local = { ...this.confirmed };
    }

    subscribe = (listener: () => void): (() => void) => {
        this.listeners.add(listener);
        return () => {
            this.listeners.delete(listener);
        };
    };

    getVersion = (): number => this.version;

    private emit(): void {
        this.version += 1;
        for (const listener of this.listeners) {
            listener();
        }
    }

    private defaultFor(field: SettingsFieldSpec): unknown {
        return getSettingDefault(field);
    }

    private resolvedValue(source: SettingsMap, field: SettingsFieldSpec): unknown {
        if (Object.prototype.hasOwnProperty.call(source, field.key) && source[field.key] !== undefined) {
            return source[field.key];
        }
        return this.defaultFor(field);
    }

    /** Raw stored value (before invert display handling). */
    getRawValue(field: SettingsFieldSpec): unknown {
        return this.resolvedValue(this.local, field);
    }

    /** Value shown by the control (booleans with invert are flipped). */
    getDisplayValue(field: SettingsFieldSpec): unknown {
        const raw = this.getRawValue(field);
        if (field.kind === "boolean" && field.invert) {
            return !raw;
        }
        return raw;
    }

    getConfirmedValue(field: SettingsFieldSpec): unknown {
        return this.resolvedValue(this.confirmed, field);
    }

    isDefault(field: SettingsFieldSpec): boolean {
        return valuesEqual(this.getRawValue(field), this.defaultFor(field));
    }

    isDirty(key: string): boolean {
        return this.dirtyKeys.has(key);
    }

    isSaving(key: string): boolean {
        return (this.pending.get(key) ?? 0) > 0;
    }

    getError(key: string): string | null {
        return this.errors.get(key) ?? null;
    }

    getDirtyKeys(): string[] {
        return [...this.dirtyKeys];
    }

    hasUnsavedChanges(): boolean {
        return this.dirtyKeys.size > 0;
    }

    hasPendingSaves(): boolean {
        for (const count of this.pending.values()) {
            if (count > 0) return true;
        }
        return false;
    }

    /** Apply settings received from the config event; dirty fields stay untouched. */
    applyExternalSettings(settings: SettingsMap): void {
        let changed = false;
        for (const field of SETTINGS_FIELDS) {
            const nextConfirmed = this.resolvedValue(settings, field);
            const nextLocal = this.resolvedValue(settings, field);
            if (!valuesEqual(this.confirmed[field.key], nextConfirmed)) {
                this.confirmed[field.key] = nextConfirmed;
                changed = true;
            }
            if (this.isDirty(field.key) || this.isSaving(field.key)) {
                continue;
            }
            if (!valuesEqual(this.local[field.key], nextLocal)) {
                this.local[field.key] = nextLocal;
                changed = true;
            }
        }
        if (changed) {
            this.emit();
        }
    }

    private beginRequest(key: string): number {
        const seq = (this.requestSeq.get(key) ?? 0) + 1;
        this.requestSeq.set(key, seq);
        this.pending.set(key, (this.pending.get(key) ?? 0) + 1);
        return seq;
    }

    private finishRequest(key: string, seq: number): boolean {
        const remaining = (this.pending.get(key) ?? 1) - 1;
        if (remaining <= 0) {
            this.pending.delete(key);
        } else {
            this.pending.set(key, remaining);
        }
        return this.requestSeq.get(key) === seq;
    }

    async setValue(field: SettingsFieldSpec, value: unknown): Promise<void> {
        const stored = normalizeStoredValue(field, value);
        this.local[field.key] = stored;
        this.pendingResets.delete(field.key);
        this.errors.delete(field.key);
        this.dirtyKeys.add(field.key);
        const seq = this.beginRequest(field.key);
        this.emit();
        try {
            await this.persist(field, stored, false);
            if (seq >= (this.confirmedSeq.get(field.key) ?? 0)) {
                this.confirmed[field.key] = stored;
                this.confirmedSeq.set(field.key, seq);
            }
            const latest = this.finishRequest(field.key, seq);
            if (latest) {
                if (valuesEqual(this.local[field.key], stored)) {
                    this.dirtyKeys.delete(field.key);
                }
                this.errors.delete(field.key);
            }
        } catch (error) {
            const latest = this.finishRequest(field.key, seq);
            if (latest) {
                this.errors.set(field.key, errorText(error));
            }
        }
        this.emit();
    }

    async resetValue(field: SettingsFieldSpec): Promise<void> {
        const defaultValue = this.defaultFor(field);
        this.local[field.key] = defaultValue;
        this.pendingResets.add(field.key);
        this.errors.delete(field.key);
        this.dirtyKeys.add(field.key);
        const seq = this.beginRequest(field.key);
        this.emit();
        try {
            await this.persist(field, null, true);
            if (seq >= (this.confirmedSeq.get(field.key) ?? 0)) {
                this.confirmed[field.key] = defaultValue;
                this.confirmedSeq.set(field.key, seq);
            }
            const latest = this.finishRequest(field.key, seq);
            if (latest) {
                if (valuesEqual(this.local[field.key], defaultValue)) {
                    this.dirtyKeys.delete(field.key);
                }
                this.pendingResets.delete(field.key);
                this.errors.delete(field.key);
            }
        } catch (error) {
            const latest = this.finishRequest(field.key, seq);
            if (latest) {
                this.errors.set(field.key, errorText(error));
            }
        }
        this.emit();
    }

    async retryValue(field: SettingsFieldSpec): Promise<void> {
        if (this.pendingResets.has(field.key)) {
            await this.resetValue(field);
            return;
        }
        await this.setValue(field, this.getRawValue(field));
    }

    discardValue(field: SettingsFieldSpec): void {
        if (this.isSaving(field.key)) return;
        const confirmed = this.resolvedValue(this.confirmed, field);
        this.local[field.key] = confirmed;
        this.dirtyKeys.delete(field.key);
        this.errors.delete(field.key);
        this.pendingResets.delete(field.key);
        this.emit();
    }

    discardAll(): void {
        for (const key of [...this.dirtyKeys]) {
            if (this.isSaving(key)) continue;
            const field = SETTINGS_FIELDS.find((candidate) => candidate.key === key);
            if (field) {
                this.discardValue(field);
            }
        }
    }

    private async persist(field: SettingsFieldSpec, value: unknown, isReset: boolean): Promise<void> {
        if (field.key === "app:language" && this.saveLanguage) {
            const locale = String(isReset ? this.defaultFor(field) : value) as Locale;
            const error = await this.saveLanguage(locale);
            if (error) {
                throw new Error(error);
            }
            return;
        }
        if (isReset) {
            await this.setConfig({ [field.key]: null });
            return;
        }
        await this.setConfig({ [field.key]: value });
    }
}
