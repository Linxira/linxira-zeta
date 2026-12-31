import { isPageTargetId, PAGE_TARGET_IDS, type PageTargetId } from "../../server/page-targets";
import { isPageName, openPageTarget } from "../../cli/pages-cli";
import type { PluginManagerOpenResult, PluginSettingsHost } from "../../modes/view-model/overlays/plugin-settings";
import { clearPluginRootsAndCaches, resolveOrDefaultProjectRegistryPath } from "../../discovery/helpers";
import { M } from "../../i18n";
import { PluginManager } from "./manager";
import {
	getInstalledPluginsRegistryPath,
	getMarketplacesCacheDir,
	getMarketplacesRegistryPath,
	getPluginsCacheDir,
	MarketplaceManager,
	parsePluginId,
} from "./marketplace";
import type { SessionPluginScope } from "./session-scope";

/** Page IDs the Terminal `page.open` bridge accepts — the shared target registry. */
export const HOST_PAGE_IDS: readonly HostPageId[] = PAGE_TARGET_IDS;
export type HostPageId = PageTargetId;

function isHostPageId(value: string): value is HostPageId {
	return isPageTargetId(value);
}

/**
 * The TSP host-command channel a Terminal host exposes for `host-pages`: a
 * `feature` probe and the fire-and-forget `hostCommand` sender. Structural so
 * the TUI `Host` passes as-is and tests need no live session.
 */
export interface HostPageChannel {
	readonly feature: (name: string) => boolean;
	readonly hostCommand?: (cmd: string, fields?: Readonly<Record<string, unknown>>) => boolean;
}

/**
 * Ask a Terminal host that advertises `host-pages` to open one allowlisted
 * page. Returns false when the bridge is unavailable or the query did not
 * leave this process, so callers keep their browser fallback.
 */
export function requestHostPage(host: HostPageChannel | undefined, page: string): boolean {
	if (!isHostPageId(page)) return false;
	if (!host?.feature("host-pages")) return false;
	return host.hostCommand?.("page.open", { page }) === true;
}

/** Open the full plugin manager in the Terminal when it can host the page, else in the system browser. */
export async function openPluginManagerPage(
	host: HostPageChannel | undefined,
	openBrowserPage: () => Promise<{ url: string }>,
): Promise<PluginManagerOpenResult> {
	if (requestHostPage(host, "plugins")) return { target: "terminal" };
	const { url } = await openBrowserPage();
	return { target: "browser", url };
}

/** Open the full plugin manager through the registered local serve. */
async function openBrowserManagerPage(): Promise<{ url: string }> {
	if (!isPageName("plugins")) {
		throw new Error(M.pluginSettingsOpenManagerUnavailable);
	}
	const result = await openPageTarget("plugins", { open: true });
	return { url: result.url };
}

/** Optional session scope and overrides for the plugin settings host. */
export interface PluginSettingsHostOptions {
	/** Live session scope for session-only enablement overrides. */
	pluginScope?: SessionPluginScope;
	/** Terminal TSP channel for `host-pages`; absent or without the feature keeps the browser opener. */
	hostChannel?: HostPageChannel;
	/** Override for opening the full plugin manager page (defaults to the host bridge, then the local serve page). */
	openManager?: () => Promise<PluginManagerOpenResult>;
}

/** Creates host-owned plugin managers for the settings overlay. */
export function createPluginSettingsHost(cwd: string, options: PluginSettingsHostOptions = {}): PluginSettingsHost {
	return {
		manager: new PluginManager(cwd),
		...(options.pluginScope ? { pluginScope: options.pluginScope } : {}),
		openManager: options.openManager ?? (() => openPluginManagerPage(options.hostChannel, openBrowserManagerPage)),
		async createMarketplaceManager() {
			return new MarketplaceManager({
				marketplacesRegistryPath: getMarketplacesRegistryPath(),
				installedRegistryPath: getInstalledPluginsRegistryPath(),
				projectInstalledRegistryPath: await resolveOrDefaultProjectRegistryPath(cwd),
				marketplacesCacheDir: getMarketplacesCacheDir(),
				pluginsCacheDir: getPluginsCacheDir(),
				clearPluginRootsCache: clearPluginRootsAndCaches,
			});
		},
		parsePluginId,
	};
}
