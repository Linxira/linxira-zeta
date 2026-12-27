// Copyright 2026, Linxira OS
// SPDX-License-Identifier: Apache-2.0

import { AgentService, type AgentCatalogEntry } from "@/store/services";
import { useEffect, useState } from "react";
import { t } from "../../i18n";

interface AgentsSettingsProps {
    onClose?: () => void;
}

/**
 * Agents settings page: lists the agents.json catalog and lets the user
 * explicitly install or uninstall a managed ACP npm component. Nothing is
 * preinstalled and every action asks for confirmation first; the backend
 * performs version/platform validation and rollback-safe atomic replacement.
 */
const AgentsSettings = ({ onClose }: AgentsSettingsProps) => {
    const [agents, setAgents] = useState<AgentCatalogEntry[]>([]);
    const [busy, setBusy] = useState<string | null>(null);
    const [error, setError] = useState<string | null>(null);

    const refresh = () => {
        AgentService.PanelAgents()
            .then(setAgents)
            .catch(err => setError(err instanceof Error ? err.message : String(err)));
    };

    useEffect(() => {
        refresh();
    }, []);

    const install = async (entry: AgentCatalogEntry) => {
        if (!entry.installPackage) return;
        const ok = window.confirm(
            `Install ${entry.installPackage}@${entry.installVersion ?? "latest"} into Terminal's managed ACP directory?`,
        );
        if (!ok) return;
        setBusy(entry.id);
        setError(null);
        try {
            await AgentService.PanelInstallAgentComponent(entry.id, true);
        } catch (err) {
            setError(err instanceof Error ? err.message : String(err));
        } finally {
            setBusy(null);
        }
    };

    const uninstall = async (entry: AgentCatalogEntry) => {
        const ok = window.confirm(`Uninstall ${entry.installPackage ?? entry.name} from Terminal's managed ACP directory?`);
        if (!ok) return;
        setBusy(entry.id);
        setError(null);
        try {
            await AgentService.PanelUninstallAgentComponent(entry.id, true);
        } catch (err) {
            setError(err instanceof Error ? err.message : String(err));
        } finally {
            setBusy(null);
        }
    };

    return (
        <div className="flex flex-col w-full h-full min-h-0" data-testid="agents-settings">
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
            {error && <div className="px-4 py-2 text-error text-sm">{error}</div>}
            <div className="flex-1 min-h-0 overflow-auto px-4 py-3 flex flex-col gap-2">
                {agents.map(entry => (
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
                                    onClick={() => void install(entry)}
                                >
                                    {busy === entry.id ? "Working…" : "Install"}
                                </button>
                                <button
                                    type="button"
                                    className="tsp-button tsp-button-sm"
                                    disabled={busy === entry.id}
                                    onClick={() => void uninstall(entry)}
                                >
                                    Uninstall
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
