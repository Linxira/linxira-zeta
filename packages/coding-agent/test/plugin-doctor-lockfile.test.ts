import { afterEach, beforeEach, describe, expect, test, vi } from "bun:test";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { __resetDirsFromEnvForTests, removeWithRetries } from "@linxiraos/pi-utils";
import * as piUtils from "@linxiraos/pi-utils";
import { PluginManager } from "@linxiraos/zeta/extensibility/plugins/manager";

// Safe Mode and a malformed lockfile both make the plugin load path look empty.
// `plugin doctor` is the repair surface, so it must distinguish "nothing
// installed" from "Safe Mode is on" and from "the lockfile could not be read".
describe("PluginManager.doctor lockfile and Safe Mode checks", () => {
	let tmpRoot: string;
	let pluginsDir: string;
	let pluginsNodeModules: string;
	let lockfile: string;
	let home: string;
	let savedSafeEnv: string | undefined;
	let savedConfigDir: string | undefined;

	beforeEach(async () => {
		tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), "zeta-plugin-doctor-lock-"));
		pluginsDir = path.join(tmpRoot, "plugins");
		pluginsNodeModules = path.join(pluginsDir, "node_modules");
		lockfile = path.join(pluginsDir, "zeta-plugins.lock.json");
		home = path.join(tmpRoot, "home");
		await fs.mkdir(home, { recursive: true });
		savedSafeEnv = process.env.ZETA_SAFE_MODE;
		savedConfigDir = process.env.ZETA_CONFIG_DIR;
		delete process.env.ZETA_SAFE_MODE;
		delete process.env.ZETA_CONFIG_DIR;
		__resetDirsFromEnvForTests();
		vi.spyOn(os, "homedir").mockReturnValue(home);

		vi.spyOn(piUtils, "getPluginsDir").mockReturnValue(pluginsDir);
		vi.spyOn(piUtils, "getPluginsNodeModules").mockReturnValue(pluginsNodeModules);
		vi.spyOn(piUtils, "getPluginsPackageJson").mockReturnValue(path.join(pluginsDir, "package.json"));
		vi.spyOn(piUtils, "getPluginsLockfile").mockReturnValue(lockfile);
		vi.spyOn(piUtils, "getProjectDir").mockReturnValue(tmpRoot);
		vi.spyOn(piUtils, "getProjectPluginOverridesPath").mockReturnValue(path.join(tmpRoot, "plugin-overrides.json"));
	});

	afterEach(async () => {
		vi.restoreAllMocks();
		if (savedSafeEnv === undefined) delete process.env.ZETA_SAFE_MODE;
		else process.env.ZETA_SAFE_MODE = savedSafeEnv;
		if (savedConfigDir === undefined) delete process.env.ZETA_CONFIG_DIR;
		else process.env.ZETA_CONFIG_DIR = savedConfigDir;
		__resetDirsFromEnvForTests();
		await removeWithRetries(tmpRoot);
	});

	test("reports a readable runtime lockfile", async () => {
		await fs.mkdir(pluginsDir, { recursive: true });
		await Bun.write(
			lockfile,
			JSON.stringify({
				plugins: { alpha: { version: "1.0.0", enabled: true, enabledFeatures: null } },
				settings: {},
			}),
		);

		const checks = await new PluginManager(tmpRoot).doctor();
		expect(checks.find(check => check.name === "plugin_lockfile")).toEqual({
			name: "plugin_lockfile",
			status: "ok",
			message: "Readable (1 plugin, 0 settings)",
		});
	});

	test("reports malformed JSON with the lockfile path instead of a healthy empty set", async () => {
		await fs.mkdir(pluginsDir, { recursive: true });
		await Bun.write(lockfile, "{ not valid json");

		const check = (await new PluginManager(tmpRoot).doctor()).find(candidate => candidate.name === "plugin_lockfile");
		expect(check?.status).toBe("error");
		expect(check?.message).toContain(lockfile);
		expect(check?.message).toContain("plugin state is unavailable");
	});

	test("reports a wrong-shaped lockfile", async () => {
		await fs.mkdir(pluginsDir, { recursive: true });
		await Bun.write(lockfile, JSON.stringify({ plugins: { alpha: "enabled" } }));

		const check = (await new PluginManager(tmpRoot).doctor()).find(candidate => candidate.name === "plugin_lockfile");
		expect(check?.status).toBe("error");
		expect(check?.message).toContain('"plugins.alpha" must be an object');
	});

	test("reports a malformed project lockfile separately", async () => {
		const projectLockfile = path.join(tmpRoot, ".zeta", "plugins", "zeta-plugins.lock.json");
		await fs.mkdir(path.dirname(projectLockfile), { recursive: true });
		await Bun.write(projectLockfile, "{ not valid json");

		const check = (await new PluginManager(tmpRoot).doctor()).find(
			candidate => candidate.name === "plugin_lockfile:project",
		);
		expect(check?.status).toBe("error");
		expect(check?.message).toContain(projectLockfile);
	});

	test("reports Safe Mode state, including read-only and corrupt markers", async () => {
		process.env.ZETA_SAFE_MODE = "1";
		let checks = await new PluginManager(tmpRoot).doctor();
		let check = checks.find(candidate => candidate.name === "safe_mode");
		expect(check?.status).toBe("warning");
		expect(check?.message).toContain("On (env, read-write)");
		expect(checks.map(candidate => candidate.name)).toEqual(expect.arrayContaining(["git", "sd", "sg"]));

		process.env.ZETA_SAFE_MODE = "read-only";
		check = (await new PluginManager(tmpRoot).doctor()).find(candidate => candidate.name === "safe_mode");
		expect(check?.status).toBe("warning");
		expect(check?.message).toContain("On (env, read-only)");

		delete process.env.ZETA_SAFE_MODE;
		checks = await new PluginManager(tmpRoot).doctor();
		check = checks.find(candidate => candidate.name === "safe_mode");
		expect(check).toEqual({ name: "safe_mode", status: "ok", message: "Off" });
		expect(checks.map(candidate => candidate.name)).not.toContain("git");

		const markerPath = path.join(home, ".zeta", "safe-mode.json");
		await fs.mkdir(path.dirname(markerPath), { recursive: true });
		await Bun.write(markerPath, "{ corrupt");
		check = (await new PluginManager(tmpRoot).doctor()).find(candidate => candidate.name === "safe_mode");
		expect(check?.status).toBe("error");
		expect(check?.message).toContain("Invalid JSON");
	});
});
