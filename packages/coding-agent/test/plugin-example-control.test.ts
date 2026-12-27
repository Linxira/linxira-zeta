/**
 * Built-in `example-panel@builtin`: visible to the main-agent plugin tools,
 * seeded disabled globally, and enable/disable-able per live session without
 * mutating global state. Also covers the TUI `/marketplace` official catalog
 * visibility (local fixture) and session-scoped slash installs.
 */
import { afterEach, beforeEach, describe, expect, mock, spyOn, test } from "bun:test";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import * as vcs from "@linxiraos/pi-natives/vcs";
import * as piUtils from "@linxiraos/pi-utils";
import { removeWithRetries } from "@linxiraos/pi-utils";
import { clearClaudePluginRootsCache } from "@linxiraos/zeta/discovery/helpers";
import { getEnabledPlugins } from "@linxiraos/zeta/extensibility/plugins/loader";
import { MarketplaceManager, readInstalledPluginsRegistry } from "@linxiraos/zeta/extensibility/plugins/marketplace";
import { createSessionPluginScope, type SessionPluginScope } from "@linxiraos/zeta/extensibility/plugins/session-scope";
import type { InteractiveModeContext } from "@linxiraos/zeta/modes/types";
import { executeBuiltinSlashCommand } from "@linxiraos/zeta/slash-commands/builtin-registry";
import { PluginInspectTool } from "@linxiraos/zeta/tools/plugin-inspect";
import { PluginManagerTool } from "@linxiraos/zeta/tools/plugin-manager";
import type { ToolSession } from "@linxiraos/zeta/tools/registry";

const REPO_PLUGINS_EXAMPLES = path.resolve(import.meta.dir, "../../../plugins/examples");
const OFFICIAL_FIXTURE = path.join(import.meta.dir, "marketplace", "fixtures", "zeta-plugins");

const ENV_KEYS = [
	"ZETA_BUILTIN_PLUGINS_DIR",
	"ZETA_BUILTIN_PLUGINS_EMBED",
	"ZETA_BUILTIN_PLUGINS_SOURCES_EMBED",
	"ZETA_BUILTIN_PLUGINS_SEED_DIR",
	"ZETA_OFFICIAL_MARKETPLACE",
	"ZETA_OFFICIAL_MARKETPLACE_SOURCE",
	"ZETA_OFFICIAL_MARKETPLACE_REF",
	"HOME",
	"USERPROFILE",
] as const;
let savedEnv: Map<string, string | undefined>;
let root = "";
let cwd = "";
let pluginsDir = "";

beforeEach(async () => {
	savedEnv = new Map();
	for (const key of ENV_KEYS) savedEnv.set(key, process.env[key]);
	root = await fs.mkdtemp(path.join(os.tmpdir(), "zeta-example-control-"));
	cwd = path.join(root, "project");
	pluginsDir = path.join(root, "home", ".zeta", "plugins");
	await fs.mkdir(path.join(cwd, ".git"), { recursive: true });
	await fs.mkdir(path.join(pluginsDir, "node_modules"), { recursive: true });

	process.env.ZETA_BUILTIN_PLUGINS_DIR = REPO_PLUGINS_EXAMPLES;
	delete process.env.ZETA_BUILTIN_PLUGINS_EMBED;
	delete process.env.ZETA_BUILTIN_PLUGINS_SOURCES_EMBED;
	delete process.env.ZETA_BUILTIN_PLUGINS_SEED_DIR;
	process.env.ZETA_OFFICIAL_MARKETPLACE = "off";
	delete process.env.ZETA_OFFICIAL_MARKETPLACE_SOURCE;
	delete process.env.ZETA_OFFICIAL_MARKETPLACE_REF;
	process.env.HOME = path.join(root, "home");
	process.env.USERPROFILE = path.join(root, "home");

	spyOn(piUtils, "getPluginsDir").mockReturnValue(pluginsDir);
	spyOn(piUtils, "getPluginsNodeModules").mockReturnValue(path.join(pluginsDir, "node_modules"));
	spyOn(piUtils, "getPluginsPackageJson").mockReturnValue(path.join(pluginsDir, "package.json"));
	spyOn(piUtils, "getPluginsLockfile").mockReturnValue(path.join(pluginsDir, "zeta-plugins.lock.json"));
	spyOn(piUtils, "getProjectPluginOverridesPath").mockReturnValue(path.join(pluginsDir, "plugin-overrides.json"));
	spyOn(piUtils, "getMarketplacesRegistryPath").mockReturnValue(path.join(root, "marketplaces.json"));
	spyOn(piUtils, "getPluginDataDir").mockImplementation(name => path.join(pluginsDir, "data", name));
	spyOn(piUtils, "getPluginCacheDir").mockImplementation(name => path.join(pluginsDir, "cache", name));
	spyOn(piUtils, "getPluginStateDir").mockImplementation(name => path.join(pluginsDir, "state", name));
	spyOn(piUtils, "getProjectDir").mockReturnValue(cwd);
	clearClaudePluginRootsCache();
});

afterEach(async () => {
	mock.restore();
	clearClaudePluginRootsCache();
	for (const key of ENV_KEYS) {
		const value = savedEnv.get(key);
		if (value === undefined) delete process.env[key];
		else process.env[key] = value;
	}
	await removeWithRetries(root);
});

function toolSession(sessionCwd: string, pluginScope?: SessionPluginScope): ToolSession {
	return {
		cwd: sessionCwd,
		hasUI: false,
		taskDepth: 0,
		...(pluginScope ? { pluginScope } : {}),
	} as ToolSession;
}

function marketplaceManager(pluginScope: SessionPluginScope): MarketplaceManager {
	return new MarketplaceManager({
		marketplacesRegistryPath: path.join(root, "marketplaces.json"),
		installedRegistryPath: path.join(pluginsDir, "installed_plugins.json"),
		projectInstalledRegistryPath: path.join(cwd, ".zeta", "plugins", "installed_plugins.json"),
		marketplacesCacheDir: path.join(pluginsDir, "cache", "marketplaces"),
		pluginsCacheDir: path.join(pluginsDir, "cache", "plugins"),
		pluginScope,
		officialMarketplace: false,
	});
}

async function readUserRegistry() {
	return await readInstalledPluginsRegistry(path.join(pluginsDir, "installed_plugins.json"));
}

async function readLock(): Promise<{ plugins: Record<string, { enabled?: boolean }> }> {
	return (await Bun.file(path.join(pluginsDir, "zeta-plugins.lock.json")).json()) as {
		plugins: Record<string, { enabled?: boolean }>;
	};
}

describe("example-panel built-in control through main-agent tools", () => {
	test("plugin_manager list seeds example-panel@builtin globally disabled and lists it", async () => {
		const scopeA = createSessionPluginScope();
		const scopeB = createSessionPluginScope();
		const tool = new PluginManagerTool(toolSession(cwd, scopeA));

		const listed = await tool.execute("1", { action: "list" });
		const example = listed.details?.plugins?.find(plugin => plugin.name === "example-panel");
		expect(example).toMatchObject({
			name: "example-panel",
			version: "1.0.0",
			source: "example-panel@builtin",
			enabled: false,
			ownership: "global",
		});

		const registry = await readUserRegistry();
		const entry = registry.plugins["example-panel@builtin"]?.[0];
		expect(entry?.enabled).toBe(false);
		expect(entry?.sessionId).toBeUndefined();
		const lock = await readLock();
		expect(lock.plugins["@linxiraos/example-panel"]?.enabled).toBe(false);

		const listedB = await marketplaceManager(scopeB).listInstalledPlugins();
		expect(listedB.map(summary => summary.id)).toEqual(["example-panel@builtin"]);
		expect(listedB[0]?.entries[0]?.enabled).toBe(false);
	});

	test("session-scoped set_enabled isolates example-panel and never mutates global state", async () => {
		const scopeA = createSessionPluginScope();
		const scopeB = createSessionPluginScope();
		const toolA = new PluginManagerTool(toolSession(cwd, scopeA));
		const toolB = new PluginManagerTool(toolSession(cwd, scopeB));
		await toolA.execute("0", { action: "list" });

		const enabled = await toolA.execute("1", {
			action: "set_enabled",
			target: "example-panel",
			enabled: true,
		});
		expect(enabled.details?.scope).toBe("session");
		expect(enabled.details?.sessionId).toBe(scopeA.id);
		expect(enabled.details?.restartRequired).toBe(true);
		expect(enabled.details?.plugin).toMatchObject({
			name: "example-panel",
			enabled: true,
			ownership: "global",
		});
		expect(enabled.details?.note).toContain("this session only");
		expect(enabled.details?.note).toContain("restart-required");

		// Persisted registry/lockfile stay disabled globally.
		expect((await readUserRegistry()).plugins["example-panel@builtin"]?.[0]?.enabled).toBe(false);
		expect((await readLock()).plugins["@linxiraos/example-panel"]?.enabled).toBe(false);
		expect((await marketplaceManager(scopeA).listInstalledPlugins())[0]?.entries[0]?.enabled).toBe(true);
		expect((await marketplaceManager(scopeB).listInstalledPlugins())[0]?.entries[0]?.enabled).toBe(false);
		const home = path.join(root, "home");
		expect((await getEnabledPlugins(cwd, { home, pluginScope: scopeA })).map(plugin => plugin.name)).toContain(
			"@linxiraos/example-panel",
		);
		expect((await getEnabledPlugins(cwd, { home, pluginScope: scopeB })).map(plugin => plugin.name)).not.toContain(
			"@linxiraos/example-panel",
		);

		const listedB = await toolB.execute("2", { action: "list" });
		expect(listedB.details?.plugins?.find(plugin => plugin.name === "example-panel")?.enabled).toBe(false);

		const disabled = await toolA.execute("3", {
			action: "set_enabled",
			target: "example-panel@builtin",
			enabled: false,
		});
		expect(disabled.details?.plugin?.enabled).toBe(false);
		expect(disabled.details?.note).toContain("restart-required");
		expect((await marketplaceManager(scopeA).listInstalledPlugins())[0]?.entries[0]?.enabled).toBe(false);

		// Explicit scope: all persists globally and becomes visible to other sessions.
		const globalEnabled = await toolA.execute("4", {
			action: "set_enabled",
			target: "example-panel@builtin",
			enabled: true,
			scope: "all",
		});
		expect(globalEnabled.details?.scope).toBe("all");
		expect(globalEnabled.details?.plugin?.enabled).toBe(true);
		expect((await readUserRegistry()).plugins["example-panel@builtin"]?.[0]?.enabled).toBe(true);
		expect((await readLock()).plugins["@linxiraos/example-panel"]?.enabled).toBe(true);
		expect((await marketplaceManager(scopeB).listInstalledPlugins())[0]?.entries[0]?.enabled).toBe(true);
	});

	test("plugin_inspect seeds and describes example-panel via qualified and bare names", async () => {
		const scopeA = createSessionPluginScope();
		const scopeB = createSessionPluginScope();
		const inspectA = new PluginInspectTool(toolSession(cwd, scopeA));
		const inspectB = new PluginInspectTool(toolSession(cwd, scopeB));

		const qualified = await inspectA.execute("1", { name: "example-panel@builtin" });
		expect(qualified.details).toMatchObject({
			name: "@linxiraos/example-panel",
			version: "1.0.0",
			enabled: false,
			identity: {
				name: "Example Panel",
				description: expect.stringContaining("Built-in self-evolution example"),
			},
			validation: { valid: true, errors: [] },
		});
		expect(qualified.details?.capabilities.extensions.length).toBe(1);
		expect(qualified.details?.capabilities.panels).toBe(4);
		expect(qualified.details?.capabilities.locales.sort()).toEqual(["en", "zh"]);
		const text = qualified.content[0]?.type === "text" ? qualified.content[0].text : "";
		expect(text).toContain("4 panels");
		expect(text).toContain("Built-in self-evolution example");

		const bare = await inspectA.execute("2", { name: "example-panel" });
		expect(bare.details?.name).toBe("@linxiraos/example-panel");
		expect(bare.details?.capabilities.panels).toBe(4);

		// Session enablement is visible to inspect in that session only.
		const toolA = new PluginManagerTool(toolSession(cwd, scopeA));
		await toolA.execute("3", { action: "set_enabled", target: "example-panel", enabled: true });
		expect((await inspectA.execute("4", { name: "example-panel@builtin" })).details?.enabled).toBe(true);
		expect((await inspectB.execute("5", { name: "example-panel@builtin" })).details?.enabled).toBe(false);
	});
});

describe("TUI /marketplace official catalog visibility and scope", () => {
	function slashContext(scope: SessionPluginScope, statuses: string[]): InteractiveModeContext {
		return {
			session: { pluginScope: scope },
			sessionManager: { getCwd: () => cwd },
			composer: { setText: () => {} },
			showStatus: (message: string) => statuses.push(message),
			showWarning: (message: string) => statuses.push(`warning: ${message}`),
		} as unknown as InteractiveModeContext;
	}

	test("lists the default official marketplace and installs its plugins for the current session", async () => {
		process.env.ZETA_OFFICIAL_MARKETPLACE = "1";
		process.env.ZETA_OFFICIAL_MARKETPLACE_SOURCE = OFFICIAL_FIXTURE;
		delete process.env.ZETA_OFFICIAL_MARKETPLACE_REF;
		const scopeA = createSessionPluginScope();
		const scopeB = createSessionPluginScope();
		const statuses: string[] = [];
		const ctx = slashContext(scopeA, statuses);

		await executeBuiltinSlashCommand("/marketplace list", { ctx });
		expect(statuses.at(-1)).toContain("zeta-official");
		expect(statuses.at(-1)).toContain("(official)");

		statuses.length = 0;
		await executeBuiltinSlashCommand("/marketplace discover", { ctx });
		expect(statuses.at(-1)).toContain("voice-realtime");
		expect(statuses.at(-1)).toContain("memory-layered");

		statuses.length = 0;
		await executeBuiltinSlashCommand("/marketplace install voice-realtime@zeta-official", { ctx });
		expect(statuses.at(-1)).toContain("Installed voice-realtime from zeta-official for this session");
		expect(statuses.at(-1)).toContain("restart-required");
		const registry = await readUserRegistry();
		expect(registry.plugins["voice-realtime@zeta-official"]?.[0]?.sessionId).toBe(scopeA.id);

		const managerA = new MarketplaceManager({
			marketplacesRegistryPath: path.join(root, "marketplaces.json"),
			installedRegistryPath: path.join(pluginsDir, "installed_plugins.json"),
			projectInstalledRegistryPath: path.join(cwd, ".zeta", "plugins", "installed_plugins.json"),
			marketplacesCacheDir: path.join(pluginsDir, "cache", "marketplaces"),
			pluginsCacheDir: path.join(pluginsDir, "cache", "plugins"),
			pluginScope: scopeA,
			officialMarketplace: { enabled: true, source: OFFICIAL_FIXTURE },
		});
		const managerB = new MarketplaceManager({
			marketplacesRegistryPath: path.join(root, "marketplaces.json"),
			installedRegistryPath: path.join(pluginsDir, "installed_plugins.json"),
			projectInstalledRegistryPath: path.join(cwd, ".zeta", "plugins", "installed_plugins.json"),
			marketplacesCacheDir: path.join(pluginsDir, "cache", "marketplaces"),
			pluginsCacheDir: path.join(pluginsDir, "cache", "plugins"),
			pluginScope: scopeB,
			officialMarketplace: { enabled: true, source: OFFICIAL_FIXTURE },
		});
		expect((await managerA.listInstalledPlugins()).map(summary => summary.id)).toContain(
			"voice-realtime@zeta-official",
		);
		expect((await managerB.listInstalledPlugins()).map(summary => summary.id)).not.toContain(
			"voice-realtime@zeta-official",
		);

		// Explicit --scope all persists globally (no sessionId) and is visible to other sessions.
		statuses.length = 0;
		await executeBuiltinSlashCommand("/marketplace install memory-layered@zeta-official --scope all", {
			ctx,
		});
		expect(statuses.at(-1)).toContain("globally (all sessions)");
		expect(statuses.at(-1)).toContain("restart-required");
		const afterGlobal = await readUserRegistry();
		const globalEntries = afterGlobal.plugins["memory-layered@zeta-official"] ?? [];
		expect(globalEntries).toHaveLength(1);
		expect(globalEntries[0]?.sessionId).toBeUndefined();
		expect(globalEntries[0]?.enabled).not.toBe(false);
		// scopeB sees the global copy (and never scopeA's private voice-realtime install).
		const scopeBEntries = (await managerB.listInstalledPlugins()).flatMap(s => s.entries);
		expect(scopeBEntries.some(entry => entry.sessionId === scopeA.id)).toBe(false);
		expect(scopeBEntries.some(entry => entry.sessionId === undefined)).toBe(true);
		expect((await managerB.listInstalledPlugins()).map(s => s.id)).toContain("memory-layered@zeta-official");
	});

	test("offline with no official cache shows a clear warning and still lists available marketplaces", async () => {
		process.env.ZETA_OFFICIAL_MARKETPLACE = "1";
		process.env.ZETA_OFFICIAL_MARKETPLACE_SOURCE = path.join(root, "missing-official-mirror");
		delete process.env.ZETA_OFFICIAL_MARKETPLACE_REF;
		const statuses: string[] = [];
		const ctx = slashContext(createSessionPluginScope(), statuses);

		await executeBuiltinSlashCommand("/marketplace list", { ctx });
		const output = statuses.at(-1) ?? "";
		expect(output).toContain("Warning:");
		expect(output).toContain("zeta-official");
		expect(output).toContain("(not cached yet)");
		expect(output).toContain("ZETA_OFFICIAL_MARKETPLACE_SOURCE");
	});
});

describe("CLI marketplace install scope default", () => {
	test("defaults to the workspace project registry and keeps --scope user explicit", async () => {
		const { runPluginCommand } = await import("@linxiraos/zeta/cli/plugin-cli");
		spyOn(console, "log").mockImplementation(() => {});
		spyOn(console, "error").mockImplementation(() => {});
		const marketplaceDir = path.join(root, "local-marketplace");
		const pluginDir = path.join(marketplaceDir, "plugins", "hello");
		await fs.mkdir(path.join(marketplaceDir, ".zeta-plugin"), { recursive: true });
		await fs.mkdir(pluginDir, { recursive: true });
		await Bun.write(
			path.join(marketplaceDir, ".zeta-plugin", "marketplace.json"),
			JSON.stringify({
				name: "local-mkt",
				owner: { name: "Test" },
				plugins: [{ name: "hello", source: "./plugins/hello", version: "1.0.0" }],
			}),
		);
		await Bun.write(
			path.join(pluginDir, "package.json"),
			JSON.stringify({ name: "hello", version: "1.0.0", zeta: { extensions: ["./index.ts"] } }),
		);
		await Bun.write(path.join(pluginDir, "index.ts"), "export default {};\n");

		await runPluginCommand({ action: "marketplace", args: ["add", marketplaceDir], flags: {} });
		await runPluginCommand({ action: "install", args: ["hello@local-mkt"], flags: {} });

		const projectRegistry = await readInstalledPluginsRegistry(
			path.join(cwd, ".zeta", "plugins", "installed_plugins.json"),
		);
		expect(projectRegistry.plugins["hello@local-mkt"]?.[0]).toMatchObject({ scope: "project" });
		expect(projectRegistry.plugins["hello@local-mkt"]?.[0]?.sessionId).toBeUndefined();
		const userAfterDefault = await readInstalledPluginsRegistry(path.join(pluginsDir, "installed_plugins.json"));
		expect(userAfterDefault.plugins["hello@local-mkt"]).toBeUndefined();

		await runPluginCommand({ action: "install", args: ["hello@local-mkt"], flags: { scope: "user" } });
		const userAfterExplicit = await readUserRegistry();
		expect(userAfterExplicit.plugins["hello@local-mkt"]?.[0]).toMatchObject({ scope: "user" });
	});

	test("CLI marketplace add Linxira/zeta-plugins syncs the official catalog slot", async () => {
		process.env.ZETA_OFFICIAL_MARKETPLACE = "1";
		delete process.env.ZETA_OFFICIAL_MARKETPLACE_SOURCE;
		delete process.env.ZETA_OFFICIAL_MARKETPLACE_REF;
		const { runPluginCommand } = await import("@linxiraos/zeta/cli/plugin-cli");
		spyOn(console, "log").mockImplementation(() => {});
		spyOn(console, "error").mockImplementation(() => {});
		const calls: Array<{ url: string; refName?: string }> = [];
		spyOn(vcs, "clone").mockImplementation(async (url, target, options) => {
			calls.push({ url, refName: options?.refName });
			for (const entry of await fs.readdir(OFFICIAL_FIXTURE)) {
				await fs.cp(path.join(OFFICIAL_FIXTURE, entry), path.join(target, entry), { recursive: true });
			}
		});

		await runPluginCommand({ action: "marketplace", args: ["add", "Linxira/zeta-plugins"], flags: {} });

		expect(calls).toEqual([{ url: "https://github.com/Linxira/zeta-plugins.git", refName: "main" }]);
		const cacheCatalog = path.join(pluginsDir, "cache", "marketplaces", "zeta-official", "marketplace.json");
		expect(await Bun.file(cacheCatalog).exists()).toBe(true);
		expect((await Bun.file(cacheCatalog).json()).name).toBe("zeta-official");
		// Official catalog stays out of the persisted registry (no duplicate entry).
		expect(await Bun.file(path.join(root, "marketplaces.json")).exists()).toBe(false);
	});

	test("CLI enable resolves the bare example-panel name to example-panel@builtin", async () => {
		const { runPluginCommand } = await import("@linxiraos/zeta/cli/plugin-cli");
		spyOn(console, "log").mockImplementation(() => {});
		spyOn(console, "error").mockImplementation(() => {});

		await runPluginCommand({ action: "enable", args: ["example-panel"], flags: { json: true } });

		const registry = await readUserRegistry();
		expect(registry.plugins["example-panel@builtin"]?.[0]?.enabled).toBe(true);
		expect((await readLock()).plugins["@linxiraos/example-panel"]?.enabled).toBe(true);
	});
});
