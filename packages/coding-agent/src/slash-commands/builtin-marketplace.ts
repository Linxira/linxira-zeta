import { errorMessage } from "@linxiraos/pi-utils";
import { M } from "../i18n";
import { clearSubmittedText } from "./helpers/draft";
import { reset as resetCapabilities } from "../capability";
import {
	clearPluginRootsAndCaches,
	resolveActiveProjectRegistryPath,
	resolveOrDefaultProjectRegistryPath,
} from "../discovery/helpers.js";
import type { SessionPluginScope } from "../extensibility/plugins/session-scope";
import type { MarketplaceRegistryEntry } from "../extensibility/plugins/marketplace/types";
import type { InteractiveModeContext } from "../modes/types";
import { commandConsumed, parseSubcommand, usage } from "./helpers/parse";
import { parseMarketplaceInstallArgs, parsePluginScopeArgs } from "./marketplace-install-parser";
import type { SlashCommandSpec } from "./types";

// Lazy loaders: keep marketplace/plugin/MCP-controller modules off interactive-mode startup
// until the user actually invokes `/marketplace`, `/plugins`, or `/reload-plugins`.
async function loadMarketplaceHelper() {
	return await import("./helpers/marketplace-manager");
}
async function loadMarketplaceModule() {
	return await import("../extensibility/plugins/marketplace");
}
async function loadPluginManager() {
	return (await import("../extensibility/plugins")).PluginManager;
}
async function loadPluginToggle() {
	return (await import("../extensibility/plugins/toggle")).setInstalledPluginEnabled;
}

const PLUGIN_RESTART_NOTE =
	"restart-required: new tools/extensions load on the next session (`/reload-plugins` refreshes skills, commands, and task agents only).";

/** Best-effort official marketplace refresh; returns a display warning/error when it failed. */
async function syncOfficialNotice(manager: {
	syncOfficialMarketplace(options?: { force?: boolean }): Promise<{ warning?: string } | null>;
}): Promise<string | undefined> {
	try {
		const result = await manager.syncOfficialMarketplace();
		return result?.warning;
	} catch (error) {
		return error instanceof Error ? error.message : String(error);
	}
}

function formatMarketplaceEntry(entry: MarketplaceRegistryEntry): string {
	const tag = entry.sourceType === "builtin" ? "  (built-in)" : entry.official ? "  (official)" : "";
	const cached = entry.official && !entry.updatedAt ? "  (not cached yet)" : "";
	return `  ${entry.name}  ${entry.sourceUri}${tag}${cached}`;
}

function formatMarketplaceList(entries: readonly MarketplaceRegistryEntry[], warning?: string): string {
	const prefix = warning ? `Warning: ${warning}\n\n` : "";
	if (entries.length === 0) {
		return (
			prefix +
			"No marketplaces available.\n\nGet started:\n  /marketplace add <source> (e.g. Linxira/zeta-plugins)\n\nThen browse with /marketplace discover"
		);
	}
	const lines = entries.map(formatMarketplaceEntry);
	return `${prefix}Marketplaces:\n${lines.join("\n")}\n\nUse /marketplace discover to browse plugins, or /marketplace help for all commands`;
}

function installScopeNote(scope: "session" | "user" | "project", sessionId?: string): string {
	if (scope === "session") {
		return `for this session${sessionId ? ` (session ${sessionId})` : ""}`;
	}
	if (scope === "project") return "for this project (all sessions)";
	return "globally (all sessions)";
}

/**
 * Reload the interactive session's plugin runtime: invalidate fs/plugin-root
 * caches, rediscover skills, file slash commands, and task agents, reset the
 * capability cache, and reconnect MCP servers (rebinding the session's MCP
 * tools). Shared by `/reload-plugins`'s TUI handler and the `handle`-adapter's
 * `reloadPlugins` hook so both honor the command's documented reload scope.
 * Extension hooks, tools, and modules are bound once at session creation and
 * are not rebuilt here; changing them requires restarting omp.
 */
export async function reloadTuiPluginState(ctx: InteractiveModeContext): Promise<void> {
	const projectPath = await resolveActiveProjectRegistryPath(ctx.sessionManager.getCwd());
	clearPluginRootsAndCaches(projectPath ? [projectPath] : undefined);
	const { refreshAgentDiscovery } = await import("../task");
	await refreshAgentDiscovery(ctx.sessionManager.getCwd(), ctx.session.effectiveExtensionRoots);
	await ctx.refreshSkillState();
	await ctx.refreshSlashCommandState();
	resetCapabilities();
	if (ctx.mcpManager) {
		const { MCPCommandController } = await import("../modes/controllers/mcp-command-controller");
		await new MCPCommandController(ctx).reloadServers();
	}
}

export const BUILTIN_MARKETPLACE_SLASH_COMMANDS: ReadonlyArray<SlashCommandSpec> = [
	{
		name: "marketplace",
		icon: "cart",
		description: "Manage marketplace plugin sources and installed plugins",
		acpDescription: "Manage plugins from marketplaces",
		acpInputHint: "<subcommand>",
		subcommands: [
			{ name: "add", description: "Add a marketplace source", usage: "<source>" },
			{ name: "remove", description: "Remove a marketplace source", usage: "<name>" },
			{ name: "update", description: "Update marketplace catalog(s)", usage: "[name]" },
			{ name: "list", description: "List configured marketplaces" },
			{ name: "discover", description: "Browse available plugins", usage: "[marketplace]" },
			{
				name: "install",
				description: "Install a plugin (interactive browser if no args; default: this session)",
				usage: "[--force] [--scope session|user|project] [name@marketplace]",
			},
			{ name: "uninstall", description: "Uninstall a plugin (selector if no args)", usage: "[name@marketplace]" },
			{ name: "installed", description: "List installed marketplace plugins" },
			{ name: "upgrade", description: "Upgrade outdated plugins", usage: "[name@marketplace]" },
			{ name: "help", description: "Show usage guide" },
		],
		allowArgs: true,
		handle: async (command, runtime) => {
			const { verb, rest } = parseSubcommand(command.args);
			if (!verb) {
				try {
					const { createMarketplaceManager } = await loadMarketplaceHelper();
					const manager = await createMarketplaceManager(runtime);
					const warning = await syncOfficialNotice(manager);
					const marketplaces = await manager.listAvailableMarketplaces();
					await runtime.output(formatMarketplaceList(marketplaces, warning));
					return commandConsumed();
				} catch (err) {
					return usage(`Marketplace error: ${errorMessage(err)}`, runtime);
				}
			}
			if (verb === "help") {
				await runtime.output(
					[
						"Marketplace commands:",
						"  /marketplace                              List available marketplaces",
						"  /marketplace add <source>                  Add a marketplace (e.g. owner/repo, Linxira/zeta-plugins)",
						"  /marketplace remove <name>                 Remove a marketplace",
						"  /marketplace update [name]                 Re-fetch catalog(s) (includes the official catalog)",
						"  /marketplace list                          List available marketplaces",
						"  /marketplace discover [marketplace]        Browse available plugins",
						"  /marketplace install [--scope session|user|project] <name@marketplace>",
						"                                             Install a plugin (default: this session)",
						"  /marketplace uninstall [--scope user|project] <name@marketplace>",
						"                                             Uninstall a plugin",
						"  /marketplace installed                     List installed plugins",
						"  /marketplace upgrade [name@marketplace]    Upgrade plugin(s)",
						"",
						"Quick start:",
						"  /marketplace                               Browse plugins from the official, built-in, and added marketplaces",
						"  /marketplace add Linxira/zeta-plugins      Add the official repository explicitly",
					].join("\n"),
				);
				return commandConsumed();
			}
			if ((verb === "install" || verb === "uninstall") && !rest) {
				return usage(
					"Interactive plugin pickers are TUI-only. Pass an explicit name@marketplace argument.",
					runtime,
				);
			}
			try {
				const { createMarketplaceManager } = await loadMarketplaceHelper();
				const manager = await createMarketplaceManager(runtime);
				switch (verb) {
					case "add": {
						if (!rest) return usage("Usage: /marketplace add <source>", runtime);
						const entry = await manager.addMarketplace(rest);
						await runtime.output(
							entry.official
								? `Official marketplace ready: ${entry.name} (${entry.sourceUri})`
								: `Added marketplace: ${entry.name}`,
						);
						return commandConsumed();
					}
					case "remove":
					case "rm": {
						if (!rest) return usage("Usage: /marketplace remove <name>", runtime);
						await manager.removeMarketplace(rest);
						await runtime.output(`Removed marketplace: ${rest}`);
						return commandConsumed();
					}
					case "update": {
						if (rest) {
							await manager.updateMarketplace(rest);
							await runtime.output(`Updated marketplace: ${rest}`);
						} else {
							const results = await manager.updateAllMarketplaces();
							await runtime.output(`Updated ${results.length} marketplace(s)`);
						}
						return commandConsumed();
					}
					case "list": {
						const warning = await syncOfficialNotice(manager);
						const marketplaces = await manager.listAvailableMarketplaces();
						await runtime.output(formatMarketplaceList(marketplaces, warning));
						return commandConsumed();
					}
					case "discover": {
						const warning = await syncOfficialNotice(manager);
						const plugins = await manager.listAvailablePlugins(rest || undefined);
						const prefix = warning ? `Warning: ${warning}\n` : "";
						if (plugins.length === 0) {
							const marketplaces = await manager.listAvailableMarketplaces();
							await runtime.output(
								prefix +
									(marketplaces.length === 0
										? "No marketplaces available. Try:\n  /marketplace add <source>"
										: "No plugins available in configured marketplaces"),
							);
							return commandConsumed();
						}
						const lines = [`${prefix}Available plugins:`];
						for (const plugin of plugins) {
							lines.push(`  - ${plugin.name}${plugin.version ? `@${plugin.version}` : ""}`);
							if (plugin.description) lines.push(`      ${plugin.description}`);
						}
						await runtime.output(lines.join("\n"));
						return commandConsumed();
					}
					case "install": {
						const parsed = parseMarketplaceInstallArgs(rest);
						if ("error" in parsed) return usage(parsed.error, runtime);
						const atIndex = parsed.installSpec.lastIndexOf("@");
						const pluginName = parsed.installSpec.slice(0, atIndex);
						const marketplace = parsed.installSpec.slice(atIndex + 1);
						const targetManager =
							parsed.scope === "session"
								? manager
								: await createMarketplaceManager(runtime, { pluginScope: null });
						const entry = await targetManager.installPlugin(pluginName, marketplace, {
							force: parsed.force,
							scope: parsed.scope === "session" ? "user" : parsed.scope,
						});
						await runtime.reloadPlugins();
						await runtime.output(
							`Installed ${pluginName} from ${marketplace} ${installScopeNote(parsed.scope, entry.sessionId)}.\n${PLUGIN_RESTART_NOTE}`,
						);
						return commandConsumed();
					}
					case "uninstall": {
						const parsed = parsePluginScopeArgs(
							rest,
							"Usage: /marketplace uninstall [--scope user|project] <name@marketplace>",
						);
						if ("error" in parsed) return usage(parsed.error, runtime);
						await manager.uninstallPlugin(parsed.pluginId, parsed.scope);
						await runtime.reloadPlugins();
						await runtime.output(`Uninstalled ${parsed.pluginId}\n${PLUGIN_RESTART_NOTE}`);
						return commandConsumed();
					}
					case "installed": {
						const installed = await manager.listInstalledPlugins();
						if (installed.length === 0) {
							await runtime.output("No marketplace plugins installed");
						} else {
							const lines = installed.map(
								p => `  ${p.id} [${p.scope}]${p.shadowedBy ? " [shadowed]" : ""} (${p.entries.length} entry)`,
							);
							await runtime.output(`Installed plugins:\n${lines.join("\n")}`);
						}
						return commandConsumed();
					}
					case "upgrade": {
						if (rest) {
							const parsed = parsePluginScopeArgs(
								rest,
								"Usage: /marketplace upgrade [--scope user|project] <name@marketplace>",
							);
							if ("error" in parsed) return usage(parsed.error, runtime);
							const result = await manager.upgradePlugin(parsed.pluginId, parsed.scope);
							await runtime.reloadPlugins();
							await runtime.output(`Upgraded ${parsed.pluginId} to ${result.version}`);
							return commandConsumed();
						}
						const results = await manager.upgradeAllPlugins();
						if (results.length === 0) {
							await runtime.output("All marketplace plugins are up to date");
						} else {
							await runtime.reloadPlugins();
							const lines = results.map(r => `  ${r.pluginId}: ${r.from} -> ${r.to}`);
							await runtime.output(`Upgraded ${results.length} plugin(s):\n${lines.join("\n")}`);
						}
						return commandConsumed();
					}
					default:
						return usage(
							`Unknown /marketplace subcommand: ${verb}. Use /marketplace help for available commands.`,
							runtime,
						);
				}
			} catch (err) {
				return usage(`Marketplace error: ${errorMessage(err)}`, runtime);
			}
		},
		handleTui: async (command, runtime) => {
			clearSubmittedText(runtime);
			const args = command.args.trim().split(/\s+/);
			const sub = args[0] || "install";
			const rest = args.slice(1).join(" ").trim();

			// /marketplace (no args) or /marketplace install (no args) → interactive browser
			if ((sub === "install" && !rest) || (!args[0] && !command.args.trim())) {
				try {
					await runtime.ctx.showPluginSelector("install");
				} catch (err) {
					runtime.ctx.showStatus(`Marketplace error: ${errorMessage(err)}`);
				}
				return;
			}

			const {
				getInstalledPluginsRegistryPath,
				getMarketplacesCacheDir,
				getMarketplacesRegistryPath,
				getPluginsCacheDir,
				MarketplaceManager,
			} = await loadMarketplaceModule();
			const pluginScope = (runtime.ctx.session as { pluginScope?: SessionPluginScope } | undefined)?.pluginScope;
			const cwd = runtime.ctx.sessionManager.getCwd();
			const projectInstalledRegistryPath = await resolveOrDefaultProjectRegistryPath(cwd);
			const makeManager = (scope: SessionPluginScope | null | undefined) =>
				new MarketplaceManager({
					marketplacesRegistryPath: getMarketplacesRegistryPath(),
					installedRegistryPath: getInstalledPluginsRegistryPath(),
					projectInstalledRegistryPath,
					marketplacesCacheDir: getMarketplacesCacheDir(),
					pluginsCacheDir: getPluginsCacheDir(),
					clearPluginRootsCache: clearPluginRootsAndCaches,
					...(scope !== undefined ? { pluginScope: scope } : {}),
				});
			const mgr = makeManager(pluginScope);
			await mgr.ensureBuiltinPluginsInstalled().catch(() => {});

			try {
				switch (sub) {
					case "add": {
						if (!rest) {
							runtime.ctx.showStatus("Usage: /marketplace add <source>");
							return;
						}
						const entry = await mgr.addMarketplace(rest);
						runtime.ctx.showStatus(
							entry.official
								? `Official marketplace ready: ${entry.name} (${entry.sourceUri})`
								: `Added marketplace: ${entry.name}`,
						);
						break;
					}
					case "remove":
					case "rm": {
						if (!rest) {
							runtime.ctx.showStatus("Usage: /marketplace remove <name>");
							return;
						}
						await mgr.removeMarketplace(rest);
						runtime.ctx.showStatus(`Removed marketplace: ${rest}`);
						break;
					}
					case "update": {
						if (rest) {
							await mgr.updateMarketplace(rest);
							runtime.ctx.showStatus(`Updated marketplace: ${rest}`);
						} else {
							const results = await mgr.updateAllMarketplaces();
							runtime.ctx.showStatus(`Updated ${results.length} marketplace(s)`);
						}
						break;
					}
					case "list": {
						const warning = await syncOfficialNotice(mgr);
						const marketplaces = await mgr.listAvailableMarketplaces();
						runtime.ctx.showStatus(formatMarketplaceList(marketplaces, warning));
						break;
					}
					case "discover": {
						const warning = await syncOfficialNotice(mgr);
						const plugins = await mgr.listAvailablePlugins(rest || undefined);
						const prefix = warning ? `Warning: ${warning}\n` : "";
						if (plugins.length === 0) {
							const marketplaces = await mgr.listAvailableMarketplaces();
							runtime.ctx.showStatus(
								prefix +
									(marketplaces.length === 0
										? "No marketplaces available. Try:\n  /marketplace add <source>"
										: "No plugins available in configured marketplaces"),
							);
						} else {
							const lines = plugins.map(
								p =>
									`  ${p.name}${p.version ? `@${p.version}` : ""}${p.description ? ` - ${p.description}` : ""}`,
							);
							runtime.ctx.showStatus(`${prefix}Available plugins:\n${lines.join("\n")}`);
						}
						break;
					}
					case "install": {
						// Parse: /marketplace install [--force] [--scope session|user|project] name@marketplace
						const parsed = parseMarketplaceInstallArgs(rest);
						if ("error" in parsed) {
							runtime.ctx.showStatus(parsed.error);
							return;
						}
						const atIdx = parsed.installSpec.lastIndexOf("@");
						const name = parsed.installSpec.slice(0, atIdx);
						const marketplace = parsed.installSpec.slice(atIdx + 1);
						const targetManager = parsed.scope === "session" ? mgr : makeManager(null);
						const entry = await targetManager.installPlugin(name, marketplace, {
							force: parsed.force,
							scope: parsed.scope === "session" ? "user" : parsed.scope,
						});
						runtime.ctx.showStatus(
							`Installed ${name} from ${marketplace} ${installScopeNote(parsed.scope, entry.sessionId)}.\n${PLUGIN_RESTART_NOTE}`,
						);
						break;
					}
					case "uninstall": {
						if (!rest) {
							// No args → open interactive uninstall selector
							await runtime.ctx.showPluginSelector("uninstall");
							return;
						}
						const uninstArgs = parsePluginScopeArgs(
							rest,
							"Usage: /marketplace uninstall [--scope user|project] <name@marketplace>",
						);
						if ("error" in uninstArgs) {
							runtime.ctx.showStatus(uninstArgs.error);
							return;
						}
						await mgr.uninstallPlugin(uninstArgs.pluginId, uninstArgs.scope);
						runtime.ctx.showStatus(`Uninstalled ${uninstArgs.pluginId}\n${PLUGIN_RESTART_NOTE}`);
						break;
					}
					case "installed": {
						const installed = await mgr.listInstalledPlugins();
						if (installed.length === 0) {
							runtime.ctx.showStatus("No marketplace plugins installed");
						} else {
							const lines = installed.map(
								p => `  ${p.id} [${p.scope}]${p.shadowedBy ? " [shadowed]" : ""} (${p.entries.length} entry)`,
							);
							runtime.ctx.showStatus(`Installed plugins:\n${lines.join("\n")}`);
						}
						break;
					}
					case "upgrade": {
						if (rest) {
							const upArgs = parsePluginScopeArgs(
								rest,
								"Usage: /marketplace upgrade [--scope user|project] <name@marketplace>",
							);
							if ("error" in upArgs) {
								runtime.ctx.showStatus(upArgs.error);
								return;
							}
							const result = await mgr.upgradePlugin(upArgs.pluginId, upArgs.scope);
							runtime.ctx.showStatus(`Upgraded ${upArgs.pluginId} to ${result.version}`);
						} else {
							const results = await mgr.upgradeAllPlugins();
							if (results.length === 0) {
								runtime.ctx.showStatus("All marketplace plugins are up to date");
							} else {
								const lines = results.map(r => `  ${r.pluginId}: ${r.from} -> ${r.to}`);
								runtime.ctx.showStatus(`Upgraded ${results.length} plugin(s):\n${lines.join("\n")}`);
							}
						}
						break;
					}
					case "help": {
						runtime.ctx.showStatus(
							[
								"Marketplace commands:",
								"  /marketplace                              Browse and install plugins",
								"  /marketplace add <source>                  Add a marketplace (e.g. owner/repo, Linxira/zeta-plugins)",
								"  /marketplace remove <name>                 Remove a marketplace",
								"  /marketplace update [name]                 Re-fetch catalog(s) (includes the official catalog)",
								"  /marketplace list                          List available marketplaces",
								"  /marketplace discover [marketplace]        Browse available plugins",
								"  /marketplace install [--scope session|user|project] <name@marketplace>",
								"                                             Install a plugin (default: this session)",
								"  /marketplace uninstall [--scope user|project] <name@marketplace>",
								"                                             Uninstall a plugin",
								"  /marketplace installed                     List installed plugins",
								"  /marketplace upgrade [name@marketplace]    Upgrade plugin(s)",
								"",
								"Quick start:",
								"  /marketplace                               (opens interactive browser with official, built-in, and added marketplaces)",
							].join("\n"),
						);
						break;
					}
					default: {
						const warning = await syncOfficialNotice(mgr);
						const marketplaces = await mgr.listAvailableMarketplaces();
						runtime.ctx.showStatus(formatMarketplaceList(marketplaces, warning));
						break;
					}
				}
			} catch (err) {
				const msg = err instanceof Error ? err.message : String(err);
				runtime.ctx.showStatus(`Marketplace error: ${msg}`);
			}
		},
	},
	{
		name: "plugins",
		aliases: ["plugin"],
		icon: "package",
		description: "View and manage installed plugins",
		acpDescription: "Manage plugins",
		acpInputHint: "[list|enable|disable]",
		subcommands: [
			{ name: "list", description: "List all installed plugins (npm + marketplace)" },
			{ name: "enable", description: "Enable an installed plugin", usage: "<plugin>" },
			{ name: "disable", description: "Disable an installed plugin", usage: "<plugin>" },
		],
		allowArgs: true,
		handle: async (command, runtime) => {
			const { verb, rest } = parseSubcommand(command.args);
			const sessionScope = (runtime.session as { pluginScope?: SessionPluginScope } | undefined)?.pluginScope;
			try {
				if (verb === "enable" || verb === "disable") {
					const parsed = parsePluginScopeArgs(rest, `Usage: /plugins ${verb} [--scope user|project] <plugin>`);
					if ("error" in parsed) return usage(parsed.error, runtime);
					const [{ createMarketplaceManager }, PluginManager, setInstalledPluginEnabled] = await Promise.all([
						loadMarketplaceHelper(),
						loadPluginManager(),
						loadPluginToggle(),
					]);
					// Default: live-session toggle. An explicit --scope targets the
					// persisted user/project state instead.
					const persisted = parsed.scope !== undefined;
					const marketplace = await createMarketplaceManager(runtime, persisted ? { pluginScope: null } : {});
					const marketplaceIds = new Set((await marketplace.listInstalledPlugins()).map(plugin => plugin.id));
					await setInstalledPluginEnabled(parsed.pluginId, {
						enabled: verb === "enable",
						scope: parsed.scope,
						marketplaceIds,
						marketplace,
						npm: new PluginManager(runtime.sessionManager.getCwd(), persisted ? null : sessionScope),
					});
					await runtime.reloadPlugins();
					await runtime.output(
						`${verb === "enable" ? "Enabled" : "Disabled"} ${parsed.pluginId}${persisted ? "" : " for this session"}.${
							persisted ? "" : `\n${PLUGIN_RESTART_NOTE}`
						}`,
					);
					return commandConsumed();
				}
				// Default: list
				const lines: string[] = [];
				const [{ createMarketplaceManager }, PluginManager] = await Promise.all([
					loadMarketplaceHelper(),
					loadPluginManager(),
				]);
				const npmManager = new PluginManager(runtime.sessionManager.getCwd(), sessionScope);
				const npmPlugins = await npmManager.list();
				if (npmPlugins.length > 0) {
					lines.push("npm plugins:");
					for (const plugin of npmPlugins) {
						const status = plugin.enabled === false ? " (disabled)" : "";
						lines.push(`  ${plugin.name}@${plugin.version}${status}`);
					}
				}

				const marketplaceManager = await createMarketplaceManager(runtime);
				const marketplacePlugins = await marketplaceManager.listInstalledPlugins();
				if (marketplacePlugins.length > 0) {
					if (lines.length > 0) lines.push("");
					lines.push("marketplace plugins:");
					for (const plugin of marketplacePlugins) {
						const entry = plugin.entries[0];
						const status = entry?.enabled === false ? " (disabled)" : "";
						const shadowed = plugin.shadowedBy ? " [shadowed]" : "";
						lines.push(`  ${plugin.id} v${entry?.version ?? "?"}${status} [${plugin.scope}]${shadowed}`);
					}
				}

				if (lines.length === 0) await runtime.output("No plugins installed");
				else if (runtime.report) runtime.report("Installed Plugins", lines.join("\n"));
				else await runtime.output(lines.join("\n"));
				return commandConsumed();
			} catch (err) {
				return usage(`Plugin error: ${errorMessage(err)}`, runtime);
			}
		},
	},
	{
		name: "reload-plugins",
		icon: "restart",
		description: () => M.cmdReloadPluginsFull,
		acpDescription: "Reload plugin skills and commands (restart for extension hooks/tools)",
		handle: async (_command, runtime) => {
			await runtime.reloadPlugins();
			await runtime.output(
				"Reloaded plugin skills and slash commands. Extension hooks and tools are unchanged; restart omp to apply their changes.",
			);
			return commandConsumed();
		},
		handleTui: async (_command, runtime) => {
			await reloadTuiPluginState(runtime.ctx);
			runtime.ctx.showStatus(
				"Reloaded skills, slash commands, task agents, and MCP servers. Extension hooks and tools are unchanged; restart omp to apply their changes.",
			);
			clearSubmittedText(runtime);
		},
	},
];
