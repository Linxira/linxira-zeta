/**
 * Default official marketplace (`Linxira/zeta-plugins` → `zeta-official`).
 *
 * Covers catalog parsing for the real zeta-plugins shape (relative sources and
 * the release-style git-subdir shape), source ref handling, default config and
 * opt-out, cache/offline/rate-limit behavior, add-source parity, and
 * session-scoped installs from the official catalog.
 */
import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import * as vcs from "@linxiraos/pi-natives/vcs";
import { removeWithRetries } from "@linxiraos/pi-utils";
import {
	classifySource,
	MarketplaceManager,
	normalizeMarketplaceRef,
	parseMarketplaceCatalog,
	parseMarketplaceSource,
	readInstalledPluginsRegistry,
} from "@linxiraos/zeta/extensibility/plugins/marketplace";
import {
	describeOfficialMarketplaceError,
	isOfficialMarketplaceSource,
	normalizeGitHubRepo,
	OFFICIAL_MARKETPLACE_DISABLE_ENV,
	OFFICIAL_MARKETPLACE_NAME,
	OFFICIAL_MARKETPLACE_REF,
	OFFICIAL_MARKETPLACE_REF_ENV,
	OFFICIAL_MARKETPLACE_SOURCE,
	OFFICIAL_MARKETPLACE_SOURCE_ENV,
	officialMarketplaceRawUrl,
	resolveOfficialMarketplaceConfig,
} from "@linxiraos/zeta/extensibility/plugins/marketplace/official";
import { createSessionPluginScope } from "@linxiraos/zeta/extensibility/plugins/session-scope";

const FIXTURE_DIR = path.join(import.meta.dir, "fixtures", "zeta-plugins");

let tmpDir = "";
let cloneSpy: ReturnType<typeof spyOn> | undefined;
let savedBuiltinDir: string | undefined;

beforeEach(() => {
	tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "zeta-official-test-"));
	savedBuiltinDir = process.env.ZETA_BUILTIN_PLUGINS_DIR;
	// Keep the shipped built-in example out of these official-catalog assertions.
	process.env.ZETA_BUILTIN_PLUGINS_DIR = path.join(tmpDir, "__no_builtin_plugins__");
});

afterEach(async () => {
	if (savedBuiltinDir === undefined) delete process.env.ZETA_BUILTIN_PLUGINS_DIR;
	else process.env.ZETA_BUILTIN_PLUGINS_DIR = savedBuiltinDir;
	cloneSpy?.mockRestore();
	cloneSpy = undefined;
	await removeWithRetries(tmpDir);
});

function copyFixture(dest = path.join(tmpDir, "zeta-plugins-copy")): string {
	fs.cpSync(FIXTURE_DIR, dest, { recursive: true });
	return dest;
}

function managerFor(
	options: {
		pluginScope?: ReturnType<typeof createSessionPluginScope> | null;
		officialMarketplace?: Parameters<typeof resolveOfficialMarketplaceConfig>[0] | false;
	} = {},
): MarketplaceManager {
	const pluginsDir = path.join(tmpDir, "plugins");
	return new MarketplaceManager({
		marketplacesRegistryPath: path.join(tmpDir, "marketplaces.json"),
		installedRegistryPath: path.join(pluginsDir, "installed_plugins.json"),
		projectInstalledRegistryPath: path.join(tmpDir, "project", "installed_plugins.json"),
		marketplacesCacheDir: path.join(pluginsDir, "cache", "marketplaces"),
		pluginsCacheDir: path.join(pluginsDir, "cache", "plugins"),
		...(options.pluginScope !== undefined ? { pluginScope: options.pluginScope } : {}),
		officialMarketplace: options.officialMarketplace ?? false,
	});
}

function mockCloneToFixture(calls: Array<{ url: string; refName?: string; timeoutMs?: number }> = []): void {
	cloneSpy = spyOn(vcs, "clone").mockImplementation(async (url, target, options) => {
		calls.push({ url, refName: options?.refName, timeoutMs: options?.timeoutMs });
		for (const entry of fs.readdirSync(FIXTURE_DIR)) {
			fs.cpSync(path.join(FIXTURE_DIR, entry), path.join(target, entry), { recursive: true });
		}
	});
}

async function writeFixtureCloneCatalog(target: string, name = OFFICIAL_MARKETPLACE_NAME): Promise<void> {
	await Bun.write(
		path.join(target, ".zeta-plugin", "marketplace.json"),
		JSON.stringify({
			name,
			owner: { name: "Linxira" },
			plugins: [{ name: "hello", source: "./plugins/hello", description: "Hello" }],
		}),
	);
}

describe("zeta-plugins catalog parsing", () => {
	test("accepts the committed .zeta-plugin/marketplace.json shape", () => {
		const file = path.join(FIXTURE_DIR, ".zeta-plugin", "marketplace.json");
		const catalog = parseMarketplaceCatalog(fs.readFileSync(file, "utf8"), file);
		expect(catalog.name).toBe("zeta-official");
		expect(catalog.owner.name).toBe("Linxira");
		expect(catalog.metadata?.pluginRoot).toBe("./plugins");
		const names = catalog.plugins.map(plugin => plugin.name);
		expect(names).toContain("voice-realtime");
		expect(names).toContain("memory-layered");
		expect(names).toContain("persona-roleplay");
		expect(names).toHaveLength(9);
		const voice = catalog.plugins.find(plugin => plugin.name === "voice-realtime");
		expect(voice?.source).toBe("./plugins/voice-realtime");
		expect(voice?.category).toBe("media");
		expect(voice?.description).toContain("Realtime");
	});

	test("accepts release-style git-subdir sources with url/ref/path", () => {
		const catalog = parseMarketplaceCatalog(
			JSON.stringify({
				$schema: "https://anthropic.com/claude-code/marketplace.schema.json",
				name: "zeta-official",
				owner: { name: "Linxira" },
				metadata: { version: "0.0.1", pluginRoot: "./plugins" },
				plugins: [
					{
						name: "companion",
						version: "0.0.1",
						category: "companion",
						license: "MIT",
						repository: "https://github.com/Linxira/zeta-plugins",
						source: {
							source: "git-subdir",
							url: "https://github.com/Linxira/zeta-plugins.git",
							path: "plugins/companion",
							ref: "main",
						},
					},
				],
			}),
			"/fake/marketplace.json",
		);
		expect(catalog.name).toBe("zeta-official");
		expect(catalog.plugins[0]).toMatchObject({
			name: "companion",
			version: "0.0.1",
			source: {
				source: "git-subdir",
				url: "https://github.com/Linxira/zeta-plugins.git",
				path: "plugins/companion",
				ref: "main",
			},
		});
	});
});

describe("official source configuration and source refs", () => {
	test("defaults to Linxira/zeta-plugins main and honors env/option opt-out and overrides", () => {
		expect(resolveOfficialMarketplaceConfig(undefined, {})).toEqual({
			source: OFFICIAL_MARKETPLACE_SOURCE,
			ref: OFFICIAL_MARKETPLACE_REF,
			refreshMs: expect.any(Number),
			fetchTimeoutMs: expect.any(Number),
		});
		expect(officialMarketplaceRawUrl()).toBe(
			"https://raw.githubusercontent.com/Linxira/zeta-plugins/main/.zeta-plugin/marketplace.json",
		);
		for (const value of ["off", "0", "false", "no", "disabled"]) {
			expect(resolveOfficialMarketplaceConfig(undefined, { [OFFICIAL_MARKETPLACE_DISABLE_ENV]: value })).toBeNull();
		}
		expect(resolveOfficialMarketplaceConfig(false, {})).toBeNull();
		expect(
			resolveOfficialMarketplaceConfig(
				{ enabled: true, source: "Linxira/zeta-plugins" },
				{ [OFFICIAL_MARKETPLACE_DISABLE_ENV]: "off" },
			),
		).not.toBeNull();
		expect(
			resolveOfficialMarketplaceConfig(undefined, {
				[OFFICIAL_MARKETPLACE_SOURCE_ENV]: "Linxira/zeta-plugins#dev",
			}),
		).toMatchObject({ source: "Linxira/zeta-plugins", ref: "dev" });
		expect(
			resolveOfficialMarketplaceConfig(undefined, {
				[OFFICIAL_MARKETPLACE_SOURCE_ENV]: "mirror/zeta-plugins",
				[OFFICIAL_MARKETPLACE_REF_ENV]: "v1.2.3",
			}),
		).toMatchObject({ source: "mirror/zeta-plugins", ref: "v1.2.3" });
	});

	test("recognizes the official repository across shorthand, https, and ssh spellings", () => {
		const config = resolveOfficialMarketplaceConfig({ enabled: true });
		expect(config).not.toBeNull();
		expect(normalizeGitHubRepo("Linxira/zeta-plugins")).toBe("linxira/zeta-plugins");
		expect(normalizeGitHubRepo("https://github.com/Linxira/zeta-plugins.git")).toBe("linxira/zeta-plugins");
		expect(normalizeGitHubRepo("git@github.com:Linxira/zeta-plugins.git")).toBe("linxira/zeta-plugins");
		for (const source of [
			"Linxira/zeta-plugins",
			"Linxira/zeta-plugins#main",
			"https://github.com/Linxira/zeta-plugins",
			"https://github.com/Linxira/zeta-plugins.git#dev",
		]) {
			expect(isOfficialMarketplaceSource(source, config!)).toBe(true);
		}
		expect(isOfficialMarketplaceSource("other/zeta-plugins", config!)).toBe(false);
	});

	test("parses #ref on shorthand/git sources and validates refs", async () => {
		expect(classifySource("Linxira/zeta-plugins#dev")).toBe("github");
		expect(classifySource("https://github.com/Linxira/zeta-plugins#dev")).toBe("git");
		expect(parseMarketplaceSource("Linxira/zeta-plugins#dev")).toMatchObject({
			type: "github",
			source: "Linxira/zeta-plugins",
			ref: "dev",
		});
		expect(parseMarketplaceSource("https://github.com/Linxira/zeta-plugins.git#v1.2.3")).toMatchObject({
			type: "git",
			cloneUrl: "https://github.com/Linxira/zeta-plugins.git",
			ref: "v1.2.3",
		});
		expect(normalizeMarketplaceRef("release/1.0")).toBe("release/1.0");
		expect(() => normalizeMarketplaceRef("--upload-pack=evil")).toThrow(/Invalid git ref/);
		expect(() => normalizeMarketplaceRef("bad ref")).toThrow(/Invalid git ref/);
		expect(() => normalizeMarketplaceRef("a..b")).toThrow(/Invalid git ref/);
	});

	test("clones with the parsed/explicit ref and reports rate-limit errors clearly", async () => {
		const calls: Array<{ url: string; refName?: string }> = [];
		mockCloneToFixture(calls);
		const manager = managerFor({
			officialMarketplace: { enabled: true, source: "Linxira/zeta-plugins", ref: "dev", refreshMs: 0 },
		});

		const result = await manager.syncOfficialMarketplace();
		expect(result?.refreshed).toBe(true);
		expect(calls[0]).toMatchObject({
			url: "https://github.com/Linxira/zeta-plugins.git",
			refName: "dev",
		});
		expect(result?.entry.name).toBe(OFFICIAL_MARKETPLACE_NAME);
		expect(result?.entry.official).toBe(true);
		expect(result?.entry.sourceUri).toBe("Linxira/zeta-plugins#dev");

		cloneSpy?.mockRestore();
		cloneSpy = spyOn(vcs, "clone").mockRejectedValue(
			Object.assign(new Error("fatal: unable to access: The requested URL returned error: 429 Too Many Requests"), {
				code: "Cli",
			}),
		);
		const messages: string[] = [];
		const fresh = managerFor({
			officialMarketplace: { enabled: true, source: "Linxira/zeta-plugins", ref: "main", refreshMs: 0 },
		});
		// No cache yet: a clear, actionable error naming the source and opt-out.
		await expect(fresh.syncOfficialMarketplace()).rejects.toThrow(
			/Official marketplace "zeta-official".*Linxira\/zeta-plugins|rate limit/i,
		);
		try {
			await fresh.syncOfficialMarketplace();
		} catch (err) {
			messages.push(err instanceof Error ? err.message : String(err));
		}
		expect(messages[0]).toContain("GitHub rate limit or access denied");
		expect(messages[0]).toContain(OFFICIAL_MARKETPLACE_SOURCE_ENV);
		expect(messages[0]).toContain(OFFICIAL_MARKETPLACE_DISABLE_ENV);

		const config = resolveOfficialMarketplaceConfig({ enabled: true })!;
		const formatted = describeOfficialMarketplaceError(new Error("HTTP 429 rate limit"), config);
		expect(formatted).toContain("rate limit");
		expect(formatted).toContain("ZETA_OFFICIAL_MARKETPLACE=off");
	});
});

describe("official marketplace sync/cache/offline behavior", () => {
	test("is visible by default (uncached) and lists plugins after syncing a local mirror", async () => {
		await writeFixtureCloneCatalog(path.join(tmpDir, "unused"));
		const fixture = copyFixture();
		const manager = managerFor({
			officialMarketplace: { enabled: true, source: fixture, ref: "main", refreshMs: 60_000 },
		});

		const before = await manager.listAvailableMarketplaces();
		const officialBefore = before.find(entry => entry.name === OFFICIAL_MARKETPLACE_NAME);
		expect(officialBefore).toMatchObject({
			official: true,
			sourceUri: fixture,
			updatedAt: "",
		});
		// Listing all plugins without a cache does not throw or hit the network.
		expect(await manager.listAvailablePlugins()).toEqual([]);

		const synced = await manager.syncOfficialMarketplace();
		expect(synced).toMatchObject({ refreshed: true, fromCache: false });
		expect(synced?.entry.updatedAt).not.toBe("");
		expect(fs.existsSync(synced!.entry.catalogPath)).toBe(true);
		expect(
			fs.existsSync(path.join(path.dirname(synced!.entry.catalogPath), "plugins", "voice-realtime", "package.json")),
		).toBe(true);

		const after = await manager.listAvailableMarketplaces();
		expect(after.filter(entry => entry.name === OFFICIAL_MARKETPLACE_NAME)).toHaveLength(1);
		const plugins = await manager.listAvailablePlugins(OFFICIAL_MARKETPLACE_NAME);
		expect(plugins.map(plugin => plugin.name)).toContain("voice-realtime");
		expect(plugins.map(plugin => plugin.name)).toHaveLength(9);
		expect((await manager.listAvailablePlugins()).map(plugin => plugin.name)).toContain("voice-realtime");

		// Fresh cache avoids the source entirely.
		fs.rmSync(fixture, { recursive: true, force: true });
		const fresh = await manager.syncOfficialMarketplace();
		expect(fresh).toMatchObject({ refreshed: false, fromCache: true });
		expect(fresh?.warning).toBeUndefined();
	});

	test("falls back to the cached catalog offline/rate-limited and errors clearly when no cache exists", async () => {
		const fixture = copyFixture();
		const manager = managerFor({
			officialMarketplace: { enabled: true, source: fixture, ref: "main", refreshMs: 0 },
		});
		const first = await manager.syncOfficialMarketplace();
		expect(first?.refreshed).toBe(true);
		const cachedCatalog = await Bun.file(first!.entry.catalogPath).text();

		// Remove the mirror: stale refresh fails but the cached catalog remains readable.
		fs.rmSync(fixture, { recursive: true, force: true });
		const fallback = await manager.syncOfficialMarketplace({ force: true });
		expect(fallback).toMatchObject({ refreshed: false, fromCache: true });
		expect(fallback?.entry.updatedAt).toBe(first!.entry.updatedAt);
		expect(fallback?.warning).toContain("using cached catalog");
		expect(await Bun.file(first!.entry.catalogPath).text()).toBe(cachedCatalog);
		expect((await manager.listAvailablePlugins(OFFICIAL_MARKETPLACE_NAME)).map(p => p.name)).toContain(
			"voice-realtime",
		);

		// No cache at all: clear error naming the source, mirror env, and opt-out env.
		const broken = managerFor({
			officialMarketplace: {
				enabled: true,
				source: path.join(tmpDir, "missing-mirror"),
				ref: "main",
				refreshMs: 0,
			},
		});
		await expect(broken.syncOfficialMarketplace()).rejects.toThrow(
			/Official marketplace "zeta-official".*missing-mirror.*ZETA_OFFICIAL_MARKETPLACE_SOURCE.*ZETA_OFFICIAL_MARKETPLACE=off/s,
		);
		await expect(broken.listAvailablePlugins(OFFICIAL_MARKETPLACE_NAME)).rejects.toThrow(
			/Official marketplace "zeta-official"/,
		);
		// Listing all plugins tolerates an unavailable official catalog.
		expect(await broken.listAvailablePlugins()).toEqual([]);
		expect((await broken.listAvailableMarketplaces()).some(entry => entry.name === OFFICIAL_MARKETPLACE_NAME)).toBe(
			true,
		);
	});
});

describe("official marketplace default GitHub sync and add-source parity", () => {
	test("clones Linxira/zeta-plugins main into the zeta-official cache slot", async () => {
		const calls: Array<{ url: string; refName?: string }> = [];
		mockCloneToFixture(calls);
		const manager = managerFor({
			officialMarketplace: {
				enabled: true,
				source: OFFICIAL_MARKETPLACE_SOURCE,
				ref: OFFICIAL_MARKETPLACE_REF,
				refreshMs: 0,
			},
		});

		const result = await manager.syncOfficialMarketplace();
		expect(calls).toEqual([
			expect.objectContaining({
				url: "https://github.com/Linxira/zeta-plugins.git",
				refName: "main",
			}),
		]);
		expect(result?.entry.name).toBe(OFFICIAL_MARKETPLACE_NAME);
		expect(result?.entry.sourceType).toBe("github");
		expect(result?.entry.sourceUri).toBe("Linxira/zeta-plugins");
		const cacheRoot = path.dirname(result!.entry.catalogPath);
		expect(cacheRoot).toBe(path.join(tmpDir, "plugins", "cache", "marketplaces", OFFICIAL_MARKETPLACE_NAME));
		expect(fs.existsSync(path.join(cacheRoot, "marketplace.json"))).toBe(true);
		expect(fs.existsSync(path.join(cacheRoot, "plugins", "voice-realtime", "package.json"))).toBe(true);
	});

	test("marketplace add Linxira/zeta-plugins adopts the default official slot without duplicating it", async () => {
		const calls: Array<{ url: string; refName?: string }> = [];
		mockCloneToFixture(calls);
		const manager = managerFor({
			officialMarketplace: {
				enabled: true,
				source: OFFICIAL_MARKETPLACE_SOURCE,
				ref: OFFICIAL_MARKETPLACE_REF,
				refreshMs: 0,
			},
		});

		const entry = await manager.addMarketplace(OFFICIAL_MARKETPLACE_SOURCE);
		expect(entry).toMatchObject({
			name: OFFICIAL_MARKETPLACE_NAME,
			official: true,
			sourceUri: "Linxira/zeta-plugins",
		});
		expect(await manager.listMarketplaces()).toEqual([]);
		const available = await manager.listAvailableMarketplaces();
		expect(available.filter(item => item.name === OFFICIAL_MARKETPLACE_NAME)).toHaveLength(1);
		expect((await manager.listAvailablePlugins(OFFICIAL_MARKETPLACE_NAME)).map(plugin => plugin.name)).toContain(
			"voice-realtime",
		);
		// Adding the official source again is idempotent and still leaves one slot.
		await expect(manager.addMarketplace(OFFICIAL_MARKETPLACE_SOURCE)).resolves.toMatchObject({
			name: OFFICIAL_MARKETPLACE_NAME,
			official: true,
		});
		expect(
			(await manager.listAvailableMarketplaces()).filter(item => item.name === OFFICIAL_MARKETPLACE_NAME),
		).toHaveLength(1);
		await expect(manager.removeMarketplace(OFFICIAL_MARKETPLACE_NAME)).rejects.toThrow(
			/default official marketplace/,
		);
	});

	test("rejects a different catalog claiming the reserved zeta-official name", async () => {
		cloneSpy = spyOn(vcs, "clone").mockImplementation(async (_url, target) => {
			await writeFixtureCloneCatalog(target, OFFICIAL_MARKETPLACE_NAME);
		});
		const manager = managerFor({
			officialMarketplace: { enabled: true, source: OFFICIAL_MARKETPLACE_SOURCE, refreshMs: 0 },
		});
		await expect(manager.addMarketplace("someone/fork")).rejects.toThrow(/reserved for the official marketplace/);
	});

	test("installs official plugins session-scoped from the cached clone root", async () => {
		const fixture = copyFixture();
		const scopeA = createSessionPluginScope();
		const scopeB = createSessionPluginScope();
		const mktA = managerFor({
			pluginScope: scopeA,
			officialMarketplace: { enabled: true, source: fixture, refreshMs: 60_000 },
		});
		const mktB = managerFor({
			pluginScope: scopeB,
			officialMarketplace: { enabled: true, source: fixture, refreshMs: 60_000 },
		});

		await mktA.syncOfficialMarketplace();
		const entry = await mktA.installPlugin("voice-realtime", OFFICIAL_MARKETPLACE_NAME);
		expect(entry.sessionId).toBe(scopeA.id);
		expect(entry.scope).toBe("user");
		expect(fs.existsSync(entry.installPath)).toBe(true);
		expect(fs.existsSync(path.join(entry.installPath, "package.json"))).toBe(true);

		expect((await mktA.listInstalledPlugins()).map(summary => summary.id)).toEqual([
			`voice-realtime@${OFFICIAL_MARKETPLACE_NAME}`,
		]);
		expect(await mktB.listInstalledPlugins()).toEqual([]);
		const userRegistry = await readInstalledPluginsRegistry(path.join(tmpDir, "plugins", "installed_plugins.json"));
		expect(userRegistry.plugins[`voice-realtime@${OFFICIAL_MARKETPLACE_NAME}`]?.[0]?.sessionId).toBe(scopeA.id);
	});
});
