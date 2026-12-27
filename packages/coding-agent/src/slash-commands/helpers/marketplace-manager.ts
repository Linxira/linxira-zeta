import { clearPluginRootsAndCaches, resolveOrDefaultProjectRegistryPath } from "../../discovery/helpers";
import {
	getInstalledPluginsRegistryPath,
	getMarketplacesCacheDir,
	getMarketplacesRegistryPath,
	getPluginsCacheDir,
	MarketplaceManager,
} from "../../extensibility/plugins/marketplace";
import { activeSessionPluginScope, type SessionPluginScope } from "../../extensibility/plugins/session-scope";
import type { SlashCommandRuntime } from "../types";

export interface CreateMarketplaceManagerOptions {
	/**
	 * Pin the live session scope. `null` forces persisted/global behavior;
	 * omitted resolves the runtime session's scope (falling back to the active
	 * AsyncLocalStorage scope when no session is attached).
	 */
	pluginScope?: SessionPluginScope | null;
	/** Materialize bundled built-in plugins disabled (default: true). */
	seedBuiltin?: boolean;
}

/**
 * Build a `MarketplaceManager` for an explicit working directory with the
 * shared plugin-root cache invalidator. Shared by slash commands, the TUI
 * plugin selector, and tool-facing helpers.
 */
export async function createMarketplaceManagerAt(
	cwd: string,
	options: CreateMarketplaceManagerOptions = {},
): Promise<MarketplaceManager> {
	const pluginScope = "pluginScope" in options ? options.pluginScope : (activeSessionPluginScope() ?? null);
	const manager = new MarketplaceManager({
		marketplacesRegistryPath: getMarketplacesRegistryPath(),
		installedRegistryPath: getInstalledPluginsRegistryPath(),
		projectInstalledRegistryPath: await resolveOrDefaultProjectRegistryPath(cwd),
		marketplacesCacheDir: getMarketplacesCacheDir(),
		pluginsCacheDir: getPluginsCacheDir(),
		clearPluginRootsCache: clearPluginRootsAndCaches,
		pluginScope,
	});
	if (options.seedBuiltin !== false) {
		try {
			await manager.ensureBuiltinPluginsInstalled();
		} catch {
			// A broken seed must not break the plugin browser; the catalog and any
			// existing install still list.
		}
	}
	return manager;
}

/**
 * Build a `MarketplaceManager` wired up with the active project's registry
 * paths and the shared plugin-root cache invalidator. Reused by both `/plugins`
 * and `/marketplace` handlers so cache invalidation stays consistent.
 *
 * The manager is also where the bundled built-in plugins get materialized
 * (installed, disabled) — the same one-time, offline pass the CLI runs — so the
 * plugin browser shows the built-in set on a fresh install.
 */
export async function createMarketplaceManager(
	runtime: SlashCommandRuntime,
	options: CreateMarketplaceManagerOptions = {},
): Promise<MarketplaceManager> {
	const runtimeScope = (runtime.session as { pluginScope?: SessionPluginScope } | undefined)?.pluginScope;
	if ("pluginScope" in options) {
		return createMarketplaceManagerAt(runtime.cwd, options);
	}
	if (runtimeScope !== undefined) {
		return createMarketplaceManagerAt(runtime.cwd, { ...options, pluginScope: runtimeScope });
	}
	return createMarketplaceManagerAt(runtime.cwd, options);
}

/**
 * Best-effort refresh of the default official marketplace catalog. Returns a
 * warning string for display when the refresh failed but a cached catalog is
 * usable (or an error message when nothing could be loaded); undefined on
 * success or when the official marketplace is disabled.
 */
export async function syncOfficialMarketplaceForCommand(
	manager: MarketplaceManager,
	options?: { force?: boolean },
): Promise<string | undefined> {
	try {
		const result = await manager.syncOfficialMarketplace(options);
		return result?.warning;
	} catch (error) {
		return error instanceof Error ? error.message : String(error);
	}
}
