/**
 * Helpers shared by the agent-facing plugin tools (`plugin_manager`,
 * `plugin_inspect`).
 *
 * Both tools are main-agent only: they drive the real plugin lifecycle, which
 * belongs to the session the user is talking to, not to subagents whose results
 * feed another model. The plan gate lives in `resolveBuiltinToolPlan`; these
 * helpers add the execute-time half of the same rule.
 */
import * as fs from "node:fs/promises";
import * as path from "node:path";
import { ToolError } from "./tool-errors";
import { getPluginsPackageJson, isEnoent } from "@linxiraos/pi-utils";
import { clearPluginRootsAndCaches, resolveOrDefaultProjectRegistryPath } from "../discovery/helpers";
import {
	getInstalledPluginsRegistryPath,
	getMarketplacesCacheDir,
	getMarketplacesRegistryPath,
	getPluginsCacheDir,
	MarketplaceManager,
	parsePluginId,
} from "../extensibility/plugins/marketplace";
import { activeSessionPluginScope, type SessionPluginScope } from "../extensibility/plugins/session-scope";
import type { InstalledPlugin } from "../extensibility/plugins/types";

/**
 * Appended to every result that changes plugin installation state. The plugin
 * manager writes the lockfile and node_modules, but a running session has
 * already collected its plugin surface: only a new session re-runs the loader.
 * `/reload-plugins` covers the discovery channels (skills, task agents, slash
 * commands), not extension modules.
 */
export const PLUGIN_RESTART_REQUIRED =
	"restart-required: installed, removed, or toggled plugins are applied by the next session; tools/hooks/extensions do not hot-reload (`/reload-plugins` only refreshes skills, task agents, and slash commands).";

/** Reject execution from a subagent session even if a caller somehow exposed the tool. */
export function assertMainAgentSession(toolName: string, taskDepth: number | undefined): void {
	if ((taskDepth ?? 0) > 0) {
		throw new ToolError(`${toolName} is available to the main agent only; subagents cannot manage plugins.`);
	}
}

/** Recorded dependency specs of the user plugin root (`plugins/package.json`). */
export async function readInstalledPluginDependencies(): Promise<Record<string, string>> {
	try {
		const pkg = (await Bun.file(getPluginsPackageJson()).json()) as { dependencies?: Record<string, string> };
		return pkg.dependencies ?? {};
	} catch (err) {
		if (isEnoent(err)) return {};
		throw err;
	}
}

/**
 * Where an installed plugin came from: its recorded dependency spec, or — for
 * linked/marketplace packages that have no dependency record — the symlink
 * target, matching what `zetacode plugin list` shows for the same package.
 */
export async function resolvePluginSource(
	name: string,
	plugin: Pick<InstalledPlugin, "path">,
	dependencies: Record<string, string>,
): Promise<string> {
	const recorded = dependencies[name];
	if (recorded) return recorded;
	try {
		const stat = await fs.lstat(plugin.path);
		if (stat.isSymbolicLink()) {
			const target = await fs.readlink(plugin.path);
			return `link:${path.resolve(path.dirname(plugin.path), target)}`;
		}
	} catch (err) {
		if (!isEnoent(err)) throw err;
	}
	return plugin.path;
}

/** Compact plugin record shared by both tools' `details`. */
export interface PluginSummary {
	name: string;
	version: string;
	source: string;
	enabled: boolean;
	path?: string;
	/** Whether the install is global or owned by one live session. */
	ownership?: "global" | "session";
	/** Owning live session id when ownership is "session". */
	sessionId?: string;
}

/** The live scope a tool session owns (or the tool-call ALS scope when unset). */
export function resolveSessionPluginScope(session: {
	pluginScope?: SessionPluginScope;
}): SessionPluginScope | undefined {
	return session.pluginScope ?? activeSessionPluginScope();
}

/**
 * Build a MarketplaceManager for a main-agent tool with the same paths as the
 * CLI/TUI and an explicit scope (`null` forces global behavior). Built-in
 * plugins are materialized disabled so the agent can inspect/enable them
 * without first opening `/marketplace`.
 */
export async function createScopedMarketplaceManager(
	cwd: string,
	pluginScope: SessionPluginScope | null,
): Promise<MarketplaceManager> {
	const manager = new MarketplaceManager({
		marketplacesRegistryPath: getMarketplacesRegistryPath(),
		installedRegistryPath: getInstalledPluginsRegistryPath(),
		projectInstalledRegistryPath: await resolveOrDefaultProjectRegistryPath(cwd),
		marketplacesCacheDir: getMarketplacesCacheDir(),
		pluginsCacheDir: getPluginsCacheDir(),
		clearPluginRootsCache: clearPluginRootsAndCaches,
		pluginScope,
	});
	try {
		await manager.ensureBuiltinPluginsInstalled();
	} catch {
		// A broken seed must not block listing/inspecting existing installs.
	}
	return manager;
}

/**
 * Resolve a target to an installed marketplace plugin ID. Accepts an exact
 * `name@marketplace` ID or a bare name when exactly one installed marketplace
 * supplies it (matching the CLI's enable/disable precedence). Returns
 * `"ambiguous"` when several marketplaces supply the bare name.
 */
export function resolveInstalledMarketplacePluginId(
	target: string,
	installedIds: ReadonlyArray<string>,
): { id: string; name: string; marketplace: string } | "ambiguous" | undefined {
	const parsed = parsePluginId(target);
	if (parsed) {
		const id = `${parsed.name}@${parsed.marketplace}`;
		return installedIds.includes(id) ? { ...parsed, id } : undefined;
	}
	if (target.includes("@")) return undefined;
	const matches = [...new Set(installedIds.filter(id => parsePluginId(id)?.name === target))];
	if (matches.length > 1) return "ambiguous";
	const id = matches[0];
	if (!id) return undefined;
	const match = parsePluginId(id);
	return match ? { ...match, id } : undefined;
}
