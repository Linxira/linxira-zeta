// Copyright 2026, Linxira OS
// SPDX-License-Identifier: Apache-2.0

import { memo } from "react";
import { useI18n } from "../../i18n";
import type { AcpAvailableCommand } from "./acp-panel-config";

interface AICommandsBarProps {
    commands: AcpAvailableCommand[];
}

export const AICommandsBar = memo(({ commands }: AICommandsBarProps) => {
    const { t } = useI18n();
    if (!commands || commands.length === 0) {
        return null;
    }

    return (
        <div
            data-testid="ai-commands"
            className="px-2 py-1 border-t border-gray-700/70 bg-zinc-900/40 flex items-start gap-2 text-[11px] min-w-0"
        >
            <div className="text-gray-500 uppercase tracking-wide shrink-0 pt-0.5">
                {t("ai.availableCommands", { count: commands.length })}
            </div>
            <div className="flex flex-wrap gap-1 min-w-0 max-h-16 overflow-y-auto">
                {commands.map((command) => (
                    <span
                        key={command.name}
                        data-command={command.name}
                        title={command.description || `/${command.name}`}
                        className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-zinc-800 border border-gray-700/70 text-gray-300 max-w-full"
                    >
                        <span className="font-mono text-accent/90">/{command.name}</span>
                        {command.hint && <span className="font-mono text-gray-500 truncate">{command.hint}</span>}
                    </span>
                ))}
            </div>
        </div>
    );
});

AICommandsBar.displayName = "AICommandsBar";
