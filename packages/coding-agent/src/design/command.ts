import { M } from "../i18n";
import { describeMcpPreset, setMcpPresetEnabled, type McpManageHost, type McpPresetScope } from "../mcp/management";
import { cfgMcpPresetStylekit } from "../mcp/settings";
import { commandConsumed } from "../slash-commands/helpers/parse";
import type { ParsedSlashCommand, SlashCommandResult, SlashCommandRuntime } from "../slash-commands/types";
import { disableDesignWorkspace, enableDesignWorkspace } from "./lifecycle";
import { formatDesignStatus, probeDesignStatus } from "./status";

function designMcpHost(runtime: SlashCommandRuntime): McpManageHost {
	return {
		settings: runtime.settings,
		cwd: () => runtime.cwd,
		sessionScoped: true,
		...(runtime.mcpManager ? { manager: runtime.mcpManager } : {}),
		refresh: tools => runtime.session.refreshMCPTools(tools),
		isToolEnabled: name => runtime.session.getEnabledToolNames().includes(name),
	};
}

function stylekitScopeProvenance(runtime: SlashCommandRuntime): string {
	const provenance = cfgMcpPresetStylekit.provenance(runtime.settings);
	return provenance === "runtime" ? "session" : provenance;
}

async function handleStylekitCommand(args: string[], runtime: SlashCommandRuntime): Promise<SlashCommandResult> {
	let action: "status" | "enable" | "disable" = "status";
	let scope: McpPresetScope = "session";
	for (let i = 0; i < args.length; i++) {
		const token = args[i]!.toLowerCase();
		if (token === "--scope") {
			const value = args[++i]?.toLowerCase();
			if (value !== "session" && value !== "user" && value !== "project") {
				await runtime.output(M.designStylekitUsage);
				return commandConsumed();
			}
			scope = value;
			continue;
		}
		if (token === "status" || token === "enable" || token === "disable") {
			action = token;
			continue;
		}
		if (token === "on") {
			action = "enable";
			continue;
		}
		if (token === "off") {
			action = "disable";
			continue;
		}
		await runtime.output(M.designStylekitUsage);
		return commandConsumed();
	}
	const host = designMcpHost(runtime);
	try {
		if (action === "status") {
			const detail = await describeMcpPreset(host, "stylekit");
			const state = detail.projectBlocked
				? "blocked by project settings"
				: detail.shadowed
					? `shadowed${detail.shadowedBy ? ` by ${detail.shadowedBy}` : ""}`
					: detail.enabled
						? "enabled"
						: detail.installed
							? "installed (inactive)"
							: "disabled";
			await runtime.output(
				M.designStylekitStatusFmt.replace("%s", state).replace("%s", stylekitScopeProvenance(runtime)),
			);
			return commandConsumed();
		}
		const result = await setMcpPresetEnabled(host, "stylekit", action === "enable", { scope });
		await runtime.output(result.message);
	} catch (error) {
		await runtime.output(M.designErrorFmt.replace("%s", error instanceof Error ? error.message : String(error)));
	}
	return commandConsumed();
}

export async function handleDesignCommand(
	command: ParsedSlashCommand,
	runtime: SlashCommandRuntime,
): Promise<SlashCommandResult> {
	const tokens = command.args.trim().split(/\s+/).filter(Boolean);
	const first = (tokens[0] ?? "").toLowerCase();
	if (first === "stylekit") {
		return await handleStylekitCommand(tokens.slice(1), runtime);
	}
	const arg = tokens.join(" ").toLowerCase();
	if (!arg || arg === "status") {
		const status = await probeDesignStatus(runtime.cwd);
		await runtime.output(formatDesignStatus(status));
		return commandConsumed();
	}

	if (arg === "enable") {
		try {
			const { marker, status } = await enableDesignWorkspace(runtime.cwd, () =>
				runtime.session.reconcileBuiltinTools({ refreshPrompt: true }),
			);
			await runtime.output(
				[
					M.designEnabledFmt.replace("%s", marker.path),
					"",
					formatDesignStatus(status),
					"",
					M.designReconcileHint,
				].join("\n"),
			);
		} catch (error) {
			await runtime.output(M.designErrorFmt.replace("%s", error instanceof Error ? error.message : String(error)));
		}
		return commandConsumed();
	}

	if (arg === "disable") {
		try {
			await disableDesignWorkspace(runtime.cwd, () =>
				runtime.session.reconcileBuiltinTools({ refreshPrompt: true }),
			);
			await runtime.output(M.designDisabledFmt);
		} catch (error) {
			await runtime.output(M.designErrorFmt.replace("%s", error instanceof Error ? error.message : String(error)));
		}
		return commandConsumed();
	}

	await runtime.output(M.designUsage);
	return commandConsumed();
}
