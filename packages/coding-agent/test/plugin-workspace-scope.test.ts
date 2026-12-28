/**
 * Workspace-scoped plugin activation (ADR-0227): `manifest.workspacePaths`
 * restricts a plugin's effective enablement to a set of allowed directories
 * for the current session cwd without rewriting persisted install state.
 */
import { afterEach, describe, expect, spyOn, test } from "bun:test";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { logger, removeWithRetries } from "@linxiraos/pi-utils";
import { clearClaudePluginRootsCache } from "@linxiraos/zeta/discovery/helpers";
import { getEnabledPlugins, listInstalledPlugins } from "@linxiraos/zeta/extensibility/plugins/loader";
import {
	createSessionPluginScope,
	runWithSessionPluginScope,
} from "@linxiraos/zeta/extensibility/plugins/session-scope";

const tempRoots: string[] = [];

afterEach(async () => {
	clearClaudePluginRootsCache();
	for (const root of tempRoots.splice(0)) {
		await removeWithRetries(root);
	}
});

async function tempDir(prefix: string): Promise<string> {
	const dir = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
	tempRoots.push(dir);
	return dir;
}

async function writeJson(filePath: string, value: unknown): Promise<void> {
	await Bun.write(filePath, `${JSON.stringify(value)}\n`);
}

async function plantPluginAt(
	pluginsDir: string,
	options: { name?: string; manifest?: Record<string, unknown>; manifestKey?: "zeta" | "pi" } = {},
): Promise<{ name: string; dir: string }> {
	const name = options.name ?? "workspace-plugin";
	const dir = path.join(pluginsDir, "node_modules", name);
	await fs.mkdir(dir, { recursive: true });
	await writeJson(path.join(dir, "package.json"), {
		name,
		version: "1.0.0",
		[options.manifestKey ?? "zeta"]: {
			version: "1.0.0",
			extensions: ["./index.ts"],
			...options.manifest,
		},
	});
	await Bun.write(path.join(dir, "index.ts"), "export default {};\n");
	await writeJson(path.join(pluginsDir, "package.json"), { dependencies: { [name]: "1.0.0" } });
	await writeJson(path.join(pluginsDir, "zeta-plugins.lock.json"), {
		plugins: { [name]: { version: "1.0.0", enabled: true, enabledFeatures: null } },
		settings: {},
	});
	return { name, dir };
}

async function plantUserPlugin(
	home: string,
	options: { name?: string; manifest?: Record<string, unknown>; manifestKey?: "zeta" | "pi" } = {},
): Promise<{ name: string; dir: string }> {
	return plantPluginAt(path.join(home, ".zeta", "plugins"), options);
}

function workspacePathsWarnings(warn: {
	mock: { calls: Array<[message: string, details?: Record<string, unknown>]> };
}): Array<{ message: string; details?: Record<string, unknown> }> {
	return warn.mock.calls
		.filter(([message, details]) => details !== undefined && String(message).includes("workspacePaths"))
		.map(([message, details]) => ({ message: String(message), details }));
}

describe("workspace-scoped plugin activation", () => {
	test("activates only in allowed directories and nested subdirs, not sibling prefixes or unrelated cwds", async () => {
		const root = await tempDir("zeta-plugin-workspace-paths-");
		const home = path.join(root, "home");
		const allowed = path.join(root, "workspaces", "alpha");
		const nested = path.join(allowed, "packages", "sub");
		const siblingPrefix = path.join(root, "workspaces", "alpha-other");
		const unrelated = path.join(root, "unrelated");
		for (const dir of [allowed, nested, siblingPrefix, unrelated]) {
			await fs.mkdir(dir, { recursive: true });
		}
		await plantUserPlugin(home, {
			name: "scoped-plugin",
			manifest: { workspacePaths: [allowed] },
		});

		expect((await getEnabledPlugins(allowed, { home })).map(plugin => plugin.name)).toEqual(["scoped-plugin"]);
		expect((await getEnabledPlugins(nested, { home })).map(plugin => plugin.name)).toEqual(["scoped-plugin"]);
		expect(await getEnabledPlugins(siblingPrefix, { home })).toEqual([]);
		expect(await getEnabledPlugins(unrelated, { home })).toEqual([]);

		expect((await listInstalledPlugins(allowed, { home })).map(plugin => [plugin.name, plugin.enabled])).toEqual([
			["scoped-plugin", true],
		]);
		expect((await listInstalledPlugins(unrelated, { home })).map(plugin => [plugin.name, plugin.enabled])).toEqual([
			["scoped-plugin", false],
		]);

		// Effective state is per-cwd; persisted enablement is never rewritten.
		const lock = await Bun.file(path.join(home, ".zeta", "plugins", "zeta-plugins.lock.json")).json();
		expect(lock.plugins["scoped-plugin"].enabled).toBe(true);
	});

	test("expands ~-prefixed workspacePaths against the home directory", async () => {
		const root = await tempDir("zeta-plugin-workspace-tilde-");
		const home = path.join(root, "home");
		const system = path.join(home, "Linxira", "system");
		const systemNested = path.join(system, "src");
		const debug = path.join(home, "Linxira", "debug");
		const systemSibling = path.join(home, "Linxira", "system-other");
		const unrelated = path.join(root, "project");
		for (const dir of [system, systemNested, debug, systemSibling, unrelated]) {
			await fs.mkdir(dir, { recursive: true });
		}
		await plantUserPlugin(home, {
			name: "linxira-system",
			manifest: { workspacePaths: ["~/Linxira/system", "~/Linxira/debug"] },
		});

		for (const cwd of [system, systemNested, debug]) {
			expect((await getEnabledPlugins(cwd, { home })).map(plugin => plugin.name)).toEqual(["linxira-system"]);
		}
		for (const cwd of [systemSibling, unrelated]) {
			expect(await getEnabledPlugins(cwd, { home })).toEqual([]);
		}
	});

	test("ignores relative and malformed entries with a warning while keeping valid entries", async () => {
		const root = await tempDir("zeta-plugin-workspace-invalid-");
		const home = path.join(root, "home");
		const allowed = path.join(root, "allowed");
		const unrelated = path.join(root, "unrelated");
		await fs.mkdir(allowed, { recursive: true });
		await fs.mkdir(unrelated, { recursive: true });
		await plantUserPlugin(home, {
			name: "mixed-plugin",
			manifest: { workspacePaths: ["relative/path", 42, allowed] },
		});

		const warn = spyOn(logger, "warn").mockImplementation(() => {});
		try {
			expect(await getEnabledPlugins(unrelated, { home })).toEqual([]);
			const warnings = workspacePathsWarnings(warn);
			expect(warnings.some(warning => warning.details?.entry === "relative/path")).toBe(true);
			expect(warnings.some(warning => warning.details?.entry === 42)).toBe(true);

			expect((await getEnabledPlugins(allowed, { home })).map(plugin => plugin.name)).toEqual(["mixed-plugin"]);
		} finally {
			warn.mockRestore();
		}
	});

	test("treats a declaration with no valid entries as ineligible everywhere", async () => {
		const root = await tempDir("zeta-plugin-workspace-all-invalid-");
		const home = path.join(root, "home");
		const allowed = path.join(root, "allowed");
		const unrelated = path.join(root, "unrelated");
		await fs.mkdir(allowed, { recursive: true });
		await fs.mkdir(unrelated, { recursive: true });
		await plantUserPlugin(home, {
			name: "invalid-plugin",
			manifest: { workspacePaths: ["relative/only"] },
		});

		const warn = spyOn(logger, "warn").mockImplementation(() => {});
		try {
			expect(await getEnabledPlugins(allowed, { home })).toEqual([]);
			expect(await getEnabledPlugins(unrelated, { home })).toEqual([]);
			expect((await listInstalledPlugins(allowed, { home })).map(plugin => [plugin.name, plugin.enabled])).toEqual([
				["invalid-plugin", false],
			]);
			expect(workspacePathsWarnings(warn).length).toBeGreaterThan(0);
		} finally {
			warn.mockRestore();
		}
	});

	test("treats absent and empty workspacePaths as unrestricted", async () => {
		const root = await tempDir("zeta-plugin-workspace-unrestricted-");
		const cwdA = path.join(root, "project-a");
		const cwdB = path.join(root, "project-b");
		await fs.mkdir(cwdA, { recursive: true });
		await fs.mkdir(cwdB, { recursive: true });

		const absentHome = path.join(root, "home-absent");
		await plantUserPlugin(absentHome, { name: "absent-plugin" });
		const emptyHome = path.join(root, "home-empty");
		await plantUserPlugin(emptyHome, { name: "empty-plugin", manifest: { workspacePaths: [] } });

		for (const cwd of [cwdA, cwdB]) {
			expect((await getEnabledPlugins(cwd, { home: absentHome })).map(plugin => plugin.name)).toEqual([
				"absent-plugin",
			]);
			expect((await getEnabledPlugins(cwd, { home: emptyHome })).map(plugin => plugin.name)).toEqual([
				"empty-plugin",
			]);
			expect(
				(await listInstalledPlugins(cwd, { home: absentHome })).map(plugin => [plugin.name, plugin.enabled]),
			).toEqual([["absent-plugin", true]]);
		}
	});

	test("reads workspacePaths under the legacy pi manifest key", async () => {
		const root = await tempDir("zeta-plugin-workspace-pi-key-");
		const home = path.join(root, "home");
		const allowed = path.join(root, "allowed");
		const unrelated = path.join(root, "unrelated");
		await fs.mkdir(allowed, { recursive: true });
		await fs.mkdir(unrelated, { recursive: true });
		await plantUserPlugin(home, {
			name: "pi-key-plugin",
			manifestKey: "pi",
			manifest: { workspacePaths: [allowed] },
		});

		expect((await getEnabledPlugins(allowed, { home })).map(plugin => plugin.name)).toEqual(["pi-key-plugin"]);
		expect(await getEnabledPlugins(unrelated, { home })).toEqual([]);
	});

	test("session-scope overrides cannot enable an ineligible plugin", async () => {
		const root = await tempDir("zeta-plugin-workspace-session-scope-");
		const home = path.join(root, "home");
		const allowed = path.join(root, "allowed");
		const unrelated = path.join(root, "unrelated");
		await fs.mkdir(allowed, { recursive: true });
		await fs.mkdir(unrelated, { recursive: true });
		await plantUserPlugin(home, {
			name: "scoped-plugin",
			manifest: { workspacePaths: [allowed] },
		});

		const scope = createSessionPluginScope();
		scope.setOverride(["scoped-plugin"], true);

		expect(await getEnabledPlugins(unrelated, { home, pluginScope: scope })).toEqual([]);
		expect(
			(await listInstalledPlugins(unrelated, { home, pluginScope: scope })).map(plugin => [
				plugin.name,
				plugin.enabled,
			]),
		).toEqual([["scoped-plugin", false]]);
		expect(await runWithSessionPluginScope(scope, () => getEnabledPlugins(unrelated, { home }))).toEqual([]);

		// In an eligible workspace the session override still applies normally.
		scope.setOverride(["scoped-plugin"], false);
		expect(await getEnabledPlugins(allowed, { home, pluginScope: scope })).toEqual([]);
		scope.setOverride(["scoped-plugin"], true);
		expect((await getEnabledPlugins(allowed, { home, pluginScope: scope })).map(plugin => plugin.name)).toEqual([
			"scoped-plugin",
		]);

		const lock = await Bun.file(path.join(home, ".zeta", "plugins", "zeta-plugins.lock.json")).json();
		expect(lock.plugins["scoped-plugin"].enabled).toBe(true);
	});

	test("project-scope shadowing keeps precedence when the project copy is eligible", async () => {
		const root = await tempDir("zeta-plugin-workspace-project-shadow-");
		const home = path.join(root, "home");
		const projectEligible = path.join(root, "project-eligible");
		const projectIneligible = path.join(root, "project-ineligible");
		const elsewhere = path.join(root, "elsewhere");
		for (const dir of [projectEligible, projectIneligible, elsewhere]) {
			await fs.mkdir(dir, { recursive: true });
		}
		await plantUserPlugin(home, { name: "shadow-plugin" });
		await plantPluginAt(path.join(projectEligible, ".zeta", "plugins"), {
			name: "shadow-plugin",
			manifest: { workspacePaths: [projectEligible] },
		});
		await plantPluginAt(path.join(projectIneligible, ".zeta", "plugins"), {
			name: "shadow-plugin",
			manifest: { workspacePaths: [elsewhere] },
		});

		const eligible = await getEnabledPlugins(projectEligible, { home });
		expect(eligible.map(plugin => [plugin.name, plugin.scope])).toEqual([["shadow-plugin", "project"]]);

		const ineligible = await getEnabledPlugins(projectIneligible, { home });
		expect(ineligible.map(plugin => [plugin.name, plugin.scope])).toEqual([["shadow-plugin", "user"]]);
	});
});
