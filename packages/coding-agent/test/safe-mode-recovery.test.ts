import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { runSafeModeCommand } from "@linxiraos/zeta/cli/safe-mode-cli";
import {
	createDiagnosticsBundle,
	createRecoveryPoint,
	listRecoveryPoints,
	quarantinePlugin,
	redactValue,
	type RecoveryPaths,
	restoreRecoveryPoint,
} from "@linxiraos/zeta/recovery";
import { readTar } from "@linxiraos/zeta/skillshare/tar";

function sha256(bytes: Uint8Array): string {
	return new Bun.CryptoHasher("sha256").update(bytes).digest("hex");
}

async function exists(target: string): Promise<boolean> {
	try {
		await fs.stat(target);
		return true;
	} catch {
		return false;
	}
}

function statePaths(root: string): RecoveryPaths {
	return {
		configRoot: path.join(root, ".zeta"),
		agentDir: path.join(root, ".zeta", "agent"),
		pluginsDir: path.join(root, ".zeta", "plugins"),
		cwd: path.join(root, "project"),
		recoveryRoot: path.join(root, ".zeta", "recovery"),
	};
}

async function writePluginState(
	paths: RecoveryPaths,
	lockfileContent = '{"plugins":{"alpha":{"version":"1.0.0","enabled":true,"enabledFeatures":null}},"settings":{}}',
): Promise<string> {
	await fs.mkdir(paths.pluginsDir, { recursive: true });
	await fs.mkdir(paths.agentDir, { recursive: true });
	const lockfile = path.join(paths.pluginsDir, "zeta-plugins.lock.json");
	await Bun.write(lockfile, lockfileContent);
	await Bun.write(path.join(paths.agentDir, "config.yml"), "ui:\n  theme: dark\n");
	return lockfile;
}

describe("Safe Mode recovery points", () => {
	let root: string;
	let paths: RecoveryPaths;

	beforeEach(async () => {
		root = await fs.mkdtemp(path.join(os.tmpdir(), "zeta-recovery-"));
		paths = statePaths(root);
	});

	afterEach(async () => {
		await fs.rm(root, { recursive: true, force: true });
	});

	it("writes an explicit manifest with byte-exact, owner-only copies", async () => {
		const lockfile = await writePluginState(paths);
		const result = await createRecoveryPoint({
			paths,
			reason: "unit test",
			now: Date.UTC(2026, 11, 31, 10, 0, 0),
		});

		expect(result.created).toBe(true);
		expect(result.manifest?.id).toBe("20261231T100000Z");
		expect(result.manifest?.files).toHaveLength(2);
		expect(result.skipped).toEqual([]);

		const pointDir = result.path!;
		const manifestOnDisk = JSON.parse(await fs.readFile(path.join(pointDir, "manifest.json"), "utf8")) as {
			version: number;
			kind: string;
			id: string;
			reason: string;
			files: Array<{ target: string; backup: string; bytes: number; sha256: string }>;
		};
		expect(manifestOnDisk).toMatchObject({
			version: 1,
			kind: "backup",
			id: "20261231T100000Z",
			reason: "unit test",
		});
		expect(manifestOnDisk.files.map(entry => path.basename(entry.target)).sort()).toEqual([
			"config.yml",
			"zeta-plugins.lock.json",
		]);

		for (const entry of manifestOnDisk.files) {
			const copy = await fs.readFile(path.join(pointDir, entry.backup));
			expect(entry.bytes).toBe(copy.byteLength);
			expect(sha256(copy)).toBe(entry.sha256);
		}
		const configEntry = manifestOnDisk.files.find(entry => path.basename(entry.target) === "config.yml")!;
		expect(await fs.readFile(path.join(pointDir, configEntry.backup), "utf8")).toContain("theme");
		expect(await fs.readFile(lockfile, "utf8")).toContain('"alpha"');

		const entries = await fs.readdir(paths.recoveryRoot);
		expect(entries).toEqual(["20261231T100000Z"]);
		if (process.platform !== "win32") {
			expect((await fs.stat(pointDir)).mode & 0o777).toBe(0o700);
			expect((await fs.stat(path.join(pointDir, "manifest.json"))).mode & 0o777).toBe(0o600);
			for (const entry of manifestOnDisk.files) {
				expect((await fs.stat(path.join(pointDir, entry.backup))).mode & 0o777).toBe(0o600);
			}
		}
	});

	it("is a pure no-op when there is no recoverable state", async () => {
		const result = await createRecoveryPoint({ paths, now: Date.UTC(2026, 11, 31, 11, 0, 0) });
		expect(result).toMatchObject({ created: false, reason: "no-state" });
		expect(await exists(paths.recoveryRoot)).toBe(false);
	});

	it("refuses a corrupt backup without touching live state", async () => {
		const lockfile = await writePluginState(paths);
		const point = await createRecoveryPoint({ paths, now: Date.UTC(2026, 11, 31, 12, 0, 0) });
		const entry = point.manifest!.files.find(file => file.target === lockfile)!;
		await fs.appendFile(path.join(point.path!, entry.backup), "\ncorrupt");
		await Bun.write(
			lockfile,
			'{"plugins":{"beta":{"version":"2.0.0","enabled":true,"enabledFeatures":null}},"settings":{}}',
		);

		await expect(restoreRecoveryPoint({ paths, id: point.manifest!.id })).rejects.toThrow(/corrupt/i);
		expect(await fs.readFile(lockfile, "utf8")).toContain('"beta"');
	});

	it("restores exact bytes and keeps a pre-restore point", async () => {
		const lockfile = await writePluginState(paths);
		const point = await createRecoveryPoint({ paths, now: Date.UTC(2026, 11, 31, 13, 0, 0) });
		await Bun.write(
			lockfile,
			'{"plugins":{"changed":{"version":"9.9.9","enabled":true,"enabledFeatures":null}},"settings":{}}',
		);
		await Bun.write(path.join(paths.agentDir, "config.yml"), "ui:\n  theme: light\n");

		const restored = await restoreRecoveryPoint({
			paths,
			id: point.manifest!.id,
			now: Date.UTC(2026, 11, 31, 14, 0, 0),
		});
		expect(restored.restoredFiles).toBe(2);
		expect(restored.preRestorePoint).toBeDefined();
		expect(await fs.readFile(lockfile, "utf8")).toContain('"alpha"');
		expect(await fs.readFile(path.join(paths.agentDir, "config.yml"), "utf8")).toBe("ui:\n  theme: dark\n");

		const points = await listRecoveryPoints(paths.recoveryRoot);
		expect(points.map(entry => entry.id)).toEqual(["20261231T140000Z", "20261231T130000Z"]);
		expect(points[0].kind).toBe("pre-restore");
		expect(await fs.readFile(path.join(restored.path, "manifest.json"), "utf8")).toContain('"restoredAt"');
	});

	it("rolls back already-restored files when a later write fails", async () => {
		const lockfile = await writePluginState(paths);
		const point = await createRecoveryPoint({ paths, now: Date.UTC(2026, 11, 31, 15, 0, 0) });

		// The lockfile is restored first. The settings file cannot be written
		// because its parent became a file, so the lockfile must be rolled back.
		const changed = '{"plugins":{"beta":{"version":"2.0.0","enabled":true,"enabledFeatures":null}},"settings":{}}';
		await Bun.write(lockfile, changed);
		await fs.rm(paths.agentDir, { recursive: true, force: true });
		await fs.writeFile(paths.agentDir, "blocker");

		await expect(restoreRecoveryPoint({ paths, id: point.manifest!.id })).rejects.toThrow(/rolled back/i);
		expect(await fs.readFile(lockfile, "utf8")).toBe(changed);
	});

	it("lists and refuses an incomplete point", async () => {
		const incomplete = path.join(paths.recoveryRoot, "20260101T000000Z");
		await fs.mkdir(incomplete, { recursive: true });

		const points = await listRecoveryPoints(paths.recoveryRoot);
		expect(points).toHaveLength(1);
		expect(points[0]).toMatchObject({ id: "20260101T000000Z", kind: "unknown" });
		expect(points[0].error).toMatch(/incomplete/i);

		await expect(restoreRecoveryPoint({ paths, id: "20260101T000000Z" })).rejects.toThrow(/incomplete/i);
		await expect(restoreRecoveryPoint({ paths })).rejects.toThrow(/not usable/i);
	});

	it("refuses a manifest that targets a non-restorable file", async () => {
		await writePluginState(paths);
		const point = await createRecoveryPoint({ paths, now: Date.UTC(2026, 11, 31, 16, 0, 0) });
		const manifestPath = path.join(point.path!, "manifest.json");
		const manifest = JSON.parse(await fs.readFile(manifestPath, "utf8")) as {
			files: Array<{ target: string }>;
		};
		const escaped = path.join(paths.configRoot, "evil.txt");
		manifest.files[0].target = escaped;
		await Bun.write(manifestPath, JSON.stringify(manifest));

		await expect(restoreRecoveryPoint({ paths, id: point.manifest!.id })).rejects.toThrow(/not a restorable/i);
		expect(await exists(escaped)).toBe(false);
	});
});

describe("Safe Mode plugin quarantine", () => {
	let root: string;
	let paths: RecoveryPaths;

	beforeEach(async () => {
		root = await fs.mkdtemp(path.join(os.tmpdir(), "zeta-quarantine-"));
		paths = statePaths(root);
	});

	afterEach(async () => {
		await fs.rm(root, { recursive: true, force: true });
	});

	async function installPlugin(name: string): Promise<string> {
		const pluginDir = path.join(paths.pluginsDir, "node_modules", name);
		await fs.mkdir(pluginDir, { recursive: true });
		await Bun.write(path.join(pluginDir, "package.json"), JSON.stringify({ name, version: "1.0.0" }));
		await Bun.write(path.join(pluginDir, "index.ts"), "export const broken = true;\n");
		return pluginDir;
	}

	it("moves a broken plugin aside without deleting it and restores it", async () => {
		const pluginDir = await installPlugin("broken-plugin");
		const result = await quarantinePlugin({ paths, plugin: "broken-plugin", reason: "crashes on import" });

		expect(await exists(pluginDir)).toBe(false);
		expect(result.manifest.kind).toBe("quarantine");
		expect(result.quarantined).toHaveLength(1);
		const entry = result.quarantined[0];
		expect(entry.scope).toBe("user");
		expect(await exists(path.join(result.path, entry.quarantinePath, "package.json"))).toBe(true);

		const restored = await restoreRecoveryPoint({ paths, id: result.manifest.id });
		expect(restored.restoredPlugins).toBe(1);
		expect(await fs.readFile(path.join(pluginDir, "index.ts"), "utf8")).toContain("broken");
	});

	it("supports scoped plugin names and refuses to overwrite on restore", async () => {
		const pluginDir = await installPlugin("@scope/thing");
		const result = await quarantinePlugin({ paths, plugin: "@scope/thing" });
		expect(result.quarantined[0].originalPath).toBe(pluginDir);
		expect(await exists(pluginDir)).toBe(false);

		await fs.mkdir(pluginDir, { recursive: true });
		await expect(restoreRecoveryPoint({ paths, id: result.manifest.id })).rejects.toThrow(/already exists/i);
		expect(await exists(path.join(result.path, result.quarantined[0].quarantinePath, "package.json"))).toBe(true);
	});

	it("quarantines a project plugin found above the working directory", async () => {
		const projectRoot = path.join(root, "workspace");
		const pluginDir = path.join(projectRoot, ".zeta", "plugins", "node_modules", "project-broken");
		await fs.mkdir(pluginDir, { recursive: true });
		await Bun.write(
			path.join(pluginDir, "package.json"),
			JSON.stringify({ name: "project-broken", version: "1.0.0" }),
		);
		paths = { ...paths, cwd: path.join(projectRoot, "packages", "app") };

		const result = await quarantinePlugin({ paths, plugin: "project-broken" });
		expect(result.quarantined[0].scope).toBe("project");
		expect(await exists(pluginDir)).toBe(false);

		await restoreRecoveryPoint({ paths, id: result.manifest.id });
		expect(await exists(path.join(pluginDir, "package.json"))).toBe(true);
	});

	it("rejects an unsafe name and a missing plugin without creating a point", async () => {
		await expect(quarantinePlugin({ paths, plugin: "../escape" })).rejects.toThrow(/Invalid plugin name/);
		await expect(quarantinePlugin({ paths, plugin: "missing" })).rejects.toThrow(/was not found/);
		expect(await exists(paths.recoveryRoot)).toBe(false);
	});
});

describe("Safe Mode diagnostics redaction", () => {
	let root: string;
	let paths: RecoveryPaths;

	beforeEach(async () => {
		root = await fs.mkdtemp(path.join(os.tmpdir(), "zeta-bundle-"));
		paths = statePaths(root);
	});

	afterEach(async () => {
		await fs.rm(root, { recursive: true, force: true });
	});

	it("drops secret-looking values and collapses the home directory", () => {
		const home = path.join(root, "home");
		const { value } = redactValue(
			{
				apiKey: "sk-live-abcdefghijklmnopqrstuv",
				authorization: "Bearer abcdefghijklmnop",
				note: `token sk-live-abcdefghijklmnopqrstuv at ${path.join(home, ".zeta")}`,
				url: "https://user:pass@example.com/x",
				safe: "hello",
			},
			{ home },
		);

		expect(value.apiKey).toBe("[REDACTED]");
		expect(value.authorization).toBe("[REDACTED]");
		expect(value.note).not.toContain("sk-live");
		expect(value.note).toContain("~");
		expect(value.url).toContain("[REDACTED]@");
		expect(value.safe).toBe("hello");
	});

	it("exports a redacted bundle and repair notes for a user-launched agent", async () => {
		await writePluginState(
			paths,
			JSON.stringify({
				plugins: { alpha: { version: "1.0.0", enabled: true, enabledFeatures: null } },
				settings: { alpha: { apiKey: "super-secret-plugin-value" } },
			}),
		);
		await Bun.write(
			path.join(paths.agentDir, "config.yml"),
			"providers:\n  openai:\n    api_key: sk-live-abcdefghijklmnopqrstuv\n",
		);
		await fs.mkdir(paths.configRoot, { recursive: true });
		await Bun.write(
			path.join(paths.configRoot, "safe-mode.json"),
			JSON.stringify({
				enabled: true,
				reason: "crash after token=sk-live-abcdefghijklmnopqrstuv",
				createdAt: "2026-12-31T10:00:00.000Z",
				source: "cli",
				readOnly: false,
				expiresAt: null,
			}),
		);
		const logsDir = path.join(root, "logs");
		await fs.mkdir(logsDir, { recursive: true });
		await Bun.write(
			path.join(logsDir, "zeta.log"),
			"boot ok\nplugin failed with bearer ghp_abcdefghijklmnopqrstuvwxyz\n",
		);

		const bundle = await createDiagnosticsBundle({
			paths,
			now: Date.UTC(2026, 11, 31, 17, 0, 0),
			env: {},
			home: root,
			logsDir,
			includeDoctor: false,
		});

		expect(bundle.id).toBe("20261231T170000Z");
		expect(bundle.redactions).toBeGreaterThan(0);
		const diagnostics = await fs.readFile(bundle.diagnosticsPath, "utf8");
		const notes = await fs.readFile(bundle.notesPath, "utf8");
		const manifest = JSON.parse(await fs.readFile(bundle.manifestPath, "utf8")) as {
			redactions: number;
			contents: Array<{ path: string; sha256: string }>;
		};
		expect(manifest.redactions).toBe(bundle.redactions);
		expect(manifest.contents.map(entry => entry.path)).toEqual(["diagnostics.json", "repair-notes.md"]);

		for (const text of [diagnostics, notes]) {
			expect(text).not.toContain("sk-live");
			expect(text).not.toContain("super-secret-plugin-value");
			expect(text).not.toContain("ghp_");
			expect(text.replace(/\\\\/g, "\\")).not.toContain(root);
		}
		expect(diagnostics).toContain('"safeMode"');
		expect(diagnostics).toContain('"pluginState"');
		expect(diagnostics).toContain('"settingsKeys"');
		expect(notes).toContain("start it yourself");
		expect(notes).toContain("does not launch");
		expect(notes).toContain("zetacode safe-mode quarantine");

		const archive = Bun.gunzipSync(new Uint8Array(await fs.readFile(bundle.tarPath)));
		const entries = readTar(archive);
		expect(entries.map(entry => entry.path).sort()).toEqual([
			"bundle-manifest.json",
			"diagnostics.json",
			"repair-notes.md",
		]);
		const decoder = new TextDecoder();
		const tarText = entries.map(entry => decoder.decode(entry.content)).join("\n");
		expect(tarText).not.toContain("sk-live");
		expect(tarText).not.toContain("super-secret-plugin-value");
		expect(tarText).not.toContain("ghp_");

		const listed = await listRecoveryPoints(paths.recoveryRoot);
		expect(listed).toEqual([]);
	});

	it("places --out bundles under the requested directory", async () => {
		await writePluginState(paths);
		const outDir = path.join(root, "export");
		const bundle = await createDiagnosticsBundle({
			paths,
			outDir,
			now: Date.UTC(2026, 11, 31, 18, 0, 0),
			env: {},
			home: root,
			logsDir: path.join(root, "logs"),
			includeDoctor: false,
		});
		expect(bundle.dir).toBe(path.join(outDir, "20261231T180000Z"));
		expect(await exists(bundle.tarPath)).toBe(true);
	});
});

describe("safe-mode CLI recovery actions", () => {
	let root: string;
	let paths: RecoveryPaths;

	beforeEach(async () => {
		root = await fs.mkdtemp(path.join(os.tmpdir(), "zeta-recovery-cli-"));
		paths = statePaths(root);
	});

	afterEach(async () => {
		await fs.rm(root, { recursive: true, force: true });
	});

	function capture(): {
		stdout: string[];
		stderr: string[];
		out: (text: string) => void;
		err: (text: string) => void;
	} {
		const stdout: string[] = [];
		const stderr: string[] = [];
		return { stdout, stderr, out: text => stdout.push(text), err: text => stderr.push(text) };
	}

	function overrides() {
		return {
			markerPath: path.join(paths.configRoot, "safe-mode.json"),
			configRoot: paths.configRoot,
			agentDir: paths.agentDir,
			pluginsDir: paths.pluginsDir,
			cwd: paths.cwd,
			recoveryRoot: paths.recoveryRoot,
			env: {},
		};
	}

	it("backs up, reports the point in status, and restores it", async () => {
		const lockfile = await writePluginState(paths);
		const backup = capture();
		await runSafeModeCommand({
			action: "backup",
			reason: "cli test",
			json: true,
			now: Date.UTC(2026, 11, 31, 19, 0, 0),
			...overrides(),
			stdout: backup.out,
			stderr: backup.err,
		});
		const created = JSON.parse(backup.stdout.join("")) as { action: string; created: boolean; id: string };
		expect(created).toMatchObject({ action: "backup", created: true, id: "20261231T190000Z" });

		const status = capture();
		await runSafeModeCommand({
			action: "status",
			json: true,
			...overrides(),
			stdout: status.out,
			stderr: status.err,
		});
		const state = JSON.parse(status.stdout.join("")) as { recovery: { points: Array<{ id: string }> } };
		expect(state.recovery.points).toHaveLength(1);
		expect(state.recovery.points[0].id).toBe("20261231T190000Z");

		await Bun.write(lockfile, '{"plugins":{},"settings":{}}');
		const restore = capture();
		await runSafeModeCommand({
			action: "restore",
			target: "20261231T190000Z",
			json: true,
			now: Date.UTC(2026, 11, 31, 20, 0, 0),
			...overrides(),
			stdout: restore.out,
			stderr: restore.err,
		});
		const restored = JSON.parse(restore.stdout.join("")) as { action: string; restoredFiles: number };
		expect(restored).toMatchObject({ action: "restore", restoredFiles: 2 });
		expect(await fs.readFile(lockfile, "utf8")).toContain('"alpha"');

		const list = capture();
		await runSafeModeCommand({
			action: "restore",
			list: true,
			json: true,
			...overrides(),
			stdout: list.out,
			stderr: list.err,
		});
		const points = JSON.parse(list.stdout.join("")) as { points: Array<{ id: string; kind: string }> };
		expect(points.points.map(point => point.kind)).toEqual(["pre-restore", "backup"]);
	});

	it("reports an expected recovery failure without a stack trace", async () => {
		const result = capture();
		await expect(
			runSafeModeCommand({
				action: "quarantine",
				target: "missing-plugin",
				...overrides(),
				stdout: result.out,
				stderr: result.err,
			}),
		).rejects.toThrow(/was not found/);
	});

	it("quarantines a plugin through the command and reports it in status", async () => {
		const pluginDir = path.join(paths.pluginsDir, "node_modules", "broken-plugin");
		await fs.mkdir(pluginDir, { recursive: true });
		await Bun.write(
			path.join(pluginDir, "package.json"),
			JSON.stringify({ name: "broken-plugin", version: "1.0.0" }),
		);

		const result = capture();
		await runSafeModeCommand({
			action: "quarantine",
			target: "broken-plugin",
			json: true,
			...overrides(),
			stdout: result.out,
			stderr: result.err,
		});
		const parsed = JSON.parse(result.stdout.join("")) as { action: string; quarantined: Array<{ scope: string }> };
		expect(parsed.action).toBe("quarantine");
		expect(parsed.quarantined[0].scope).toBe("user");
		expect(await exists(pluginDir)).toBe(false);

		const status = capture();
		await runSafeModeCommand({
			action: "status",
			...overrides(),
			stdout: status.out,
			stderr: status.err,
		});
		expect(status.stdout.join("")).toContain("Recovery:");
	});
});
