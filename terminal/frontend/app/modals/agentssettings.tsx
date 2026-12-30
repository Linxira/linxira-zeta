// Copyright 2026, Linxira OS
// SPDX-License-Identifier: Apache-2.0

import { AgentService, type AgentCatalogEntry } from "@/store/services";
import { useEffect, useRef, useSyncExternalStore } from "react";
import { t } from "../../i18n";

interface AgentsSettingsProps {
    onClose?: () => void;
    model?: AgentsSettingsModel;
    /** Embedded in the settings page: the page already renders the title/header. */
    embedded?: boolean;
}

function errorMessage(value: unknown): string {
    return value instanceof Error ? value.message : String(value);
}

type ConfirmFn = (message: string) => boolean;

function defaultConfirm(message: string): boolean {
    return window.confirm(message);
}

/**
 * State and explicit install/uninstall actions for the Agents settings page.
 * Kept separate from the view so catalog loading, confirmation, and error
 * handling are testable without a DOM.
 */
export class AgentsSettingsModel {
    private agents: AgentCatalogEntry[] = [];
    private busyId: string | null = null;
    private error: string | null = null;
    private listeners = new Set<() => void>();

    subscribe = (listener: () => void): (() => void) => {
        this.listeners.add(listener);
        return () => {
            this.listeners.delete(listener);
        };
    };

    getAgents = (): AgentCatalogEntry[] => this.agents;

    getBusyId = (): string | null => this.busyId;

    getError = (): string | null => this.error;

    load = async (): Promise<void> => {
        this.error = null;
        this.emit();
        try {
            const list = await AgentService.PanelAgents();
            this.agents = Array.isArray(list) ? list : [];
        } catch (err) {
            this.error = errorMessage(err);
        }
        this.emit();
    };

    install = async (entry: AgentCatalogEntry, confirm: ConfirmFn = defaultConfirm): Promise<void> => {
        if (!entry.installPackage) return;
        const packageSpec = `${entry.installPackage}@${entry.installVersion ?? "latest"}`;
        const ok = confirm(t("settings.agents.confirmInstall", { package: packageSpec }));
        if (!ok) return;
        this.busyId = entry.id;
        this.error = null;
        this.emit();
        try {
            await AgentService.PanelInstallAgentComponent(entry.id, true);
        } catch (err) {
            this.error = errorMessage(err);
        } finally {
            this.busyId = null;
            this.emit();
        }
    };

    uninstall = async (entry: AgentCatalogEntry, confirm: ConfirmFn = defaultConfirm): Promise<void> => {
        const ok = confirm(t("settings.agents.confirmUninstall", { name: entry.installPackage ?? entry.name }));
        if (!ok) return;
        this.busyId = entry.id;
        this.error = null;
        this.emit();
        try {
            await AgentService.PanelUninstallAgentComponent(entry.id, true);
        } catch (err) {
            this.error = errorMessage(err);
        } finally {
            this.busyId = null;
            this.emit();
        }
    };

    private emit(): void {
        for (const listener of this.listeners) {
            listener();
        }
    }
}

/**
 * Agents settings page: lists the agents.json catalog and lets the user
 * explicitly install or uninstall a managed ACP npm component. Nothing is
 * preinstalled and every action asks for confirmation first; the backend
 * performs version/platform validation and rollback-safe atomic replacement.
 */
const AgentsSettings = ({ onClose, model: providedModel, embedded = false }: AgentsSettingsProps) => {
    const modelRef = useRef<AgentsSettingsModel | null>(null);
    if (!modelRef.current) {
        modelRef.current = providedModel ?? new AgentsSettingsModel();
    }
    const model = modelRef.current;
    const agents = useSyncExternalStore(model.subscribe, model.getAgents, model.getAgents);
    const busy = useSyncExternalStore(model.subscribe, model.getBusyId, model.getBusyId);
    const error = useSyncExternalStore(model.subscribe, model.getError, model.getError);

    useEffect(() => {
        void model.load();
    }, [model]);

    return (
        <div className="flex flex-col w-full h-full min-h-0" data-testid="agents-settings">
            {!embedded && (
                <div className="flex items-center justify-between px-4 py-2 border-b border-border shrink-0">
                    <div className="font-semibold">{t("settings.agents.title")}</div>
                    {onClose && (
                        <button
                            type="button"
                            aria-label={t("common.close")}
                            title={t("common.close")}
                            className="absolute right-3 top-3 w-7 h-7 flex items-center justify-center rounded text-secondary hover:bg-hoverbg hover:text-primary"
                            onClick={onClose}
                        >
                            <i className="fa fa-xmark" />
                        </button>
                    )}
                </div>
            )}
            {error && (
                <div role="alert" className="px-4 py-2 text-error text-sm">
                    {error}
                </div>
            )}
            <div className="flex-1 min-h-0 overflow-auto px-4 py-3 flex flex-col gap-2">
                {agents.map((entry) => (
                    <div
                        key={entry.id}
                        className="flex items-center justify-between gap-3 rounded border border-border px-3 py-2"
                        data-agent-id={entry.id}
                    >
                        <div className="min-w-0">
                            <div className="font-medium text-primary">
                                {entry.name} <span className="text-secondary text-xs">{entry.tier}</span>
                            </div>
                            <div className="text-secondary text-xs truncate">{entry.description}</div>
                            {entry.installPackage && (
                                <div className="text-secondary text-xs">
                                    {entry.installPackage}@{entry.installVersion ?? "latest"}
                                </div>
                            )}
                        </div>
                        {entry.installPackage && (
                            <div className="flex gap-2 shrink-0">
                                <button
                                    type="button"
                                    className="tsp-button tsp-button-sm"
                                    disabled={busy === entry.id}
                                    onClick={() => void model.install(entry)}
                                >
                                    {busy === entry.id ? t("settings.agents.working") : t("settings.agents.install")}
                                </button>
                                <button
                                    type="button"
                                    className="tsp-button tsp-button-sm"
                                    disabled={busy === entry.id}
                                    onClick={() => void model.uninstall(entry)}
                                >
                                    {t("settings.agents.uninstall")}
                                </button>
                            </div>
                        )}
                    </div>
                ))}
            </div>
        </div>
    );
};

AgentsSettings.displayName = "AgentsSettings";

export { AgentsSettings };
