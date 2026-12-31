import { afterEach, beforeEach, describe, expect, it, spyOn } from "bun:test";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { type } from "@linxiraos/zeta-schema";
import { getBundledModel } from "@linxiraos/pi-catalog/models";
import { __resetDirsFromEnvForTests, setAgentDir } from "@linxiraos/pi-utils";
import { parseArgs } from "@linxiraos/zeta/cli/args";
import { runSafeModeCommand } from "@linxiraos/zeta/cli/safe-mode-cli";
import { CliUsageError } from "@linxiraos/zeta/cli/usage-error";
import { discoverAppendSystemPromptPath } from "@linxiraos/zeta/config";
import { loadPromptTemplates } from "@linxiraos/zeta/config/prompt-templates";
import { ModelRegistry } from "@linxiraos/zeta/config/model-registry";
import { Settings } from "@linxiraos/zeta/config/settings";
import { clearClaudePluginRootsCache, listClaudePluginRoots } from "@linxiraos/zeta/discovery/helpers";
import { listZetaExtensionRoots } from "@linxiraos/zeta/discovery/zeta-extension-roots";
import { loadSlashCommands } from "@linxiraos/zeta/extensibility/slash-commands";
import { DevPluginRuntime } from "@linxiraos/zeta/extensibility/plugins/dev";
import type { ExtensionRunner } from "@linxiraos/zeta/extensibility/extensions";
import {
	getAllPluginToolPaths,
	getEnabledPlugins,
	listInstalledPlugins,
} from "@linxiraos/zeta/extensibility/plugins/loader";
import { buildSessionOptions } from "@linxiraos/zeta/main";
import {
	activateSafeModeForProcess,
	clearSafeModeMarker,
	deactivateSafeModeForProcess,
	getSafeModeMarkerPath,
	readSafeModeMarker,
	resolveSafeModeState,
	resolveSafeModeToolNames,
	SAFE_MODE_READ_ONLY_TOOL_NAMES,
	writeSafeModeMarker,
} from "@linxiraos/zeta/safe-mode";
import { type CustomTool, createAgentSession, type ExtensionFactory } from "@linxiraos/zeta/sdk";
import type { AgentSession } from "@linxiraos/zeta/session/agent-session";
import type { AuthStorage } from "@linxiraos/zeta/session/auth-storage";
import { SessionManager } from "@linxiraos/zeta/session/session-manager";
import { discoverSystemPromptOverride, discoverTitleSystemPromptFile } from "@linxiraos/zeta/system-prompt";
import { createInMemoryAuthStorage } from "./helpers/agent-session-setup";

function fixtureTool(name: string): CustomTool {
	return {
		name,
		label: name,
		description: `Fixture tool ${name}.`,
		parameters: type({}),
		async execute() {
			return { content: [{ type: "text", text: name }] };
		},
	};
}

async function makeTempRoot(prefix: string): Promise<string> {
	return await fs.mkdtemp(path.join(os.tmpdir(), prefix));
}

describe("Safe Mode global marker", () => {
	let root: string;
	let home: string;
	let homedirSpy: { mockRestore(): void };
	let savedConfigDir: string | undefined;

	beforeEach(async () => {
		root = await makeTempRoot("zeta-safe-marker-");
		home = path.join(root, "home");
		await fs.mkdir(home, { recursive: true });
		savedConfigDir = process.env.ZETA_CONFIG_DIR;
		delete process.env.ZETA_CONFIG_DIR;
		homedirSpy = spyOn(os, "homedir").mockReturnValue(home);
	});

	afterEach(async () => {
		homedirSpy.mockRestore();
		if (savedConfigDir === undefined) delete process.env.ZETA_CONFIG_DIR;
		else process.env.ZETA_CONFIG_DIR = savedConfigDir;
		await fs.rm(root, { recursive: true, force: true });
	});

	it("resolves the marker only under the global config root, never a project-local .zeta", async () => {
		const markerPath = getSafeModeMarkerPath();
		expect(markerPath).toBe(path.join(home, ".zeta", "safe-mode.json"));

		const cwd = path.join(root, "project");
		await fs.mkdir(path.join(cwd, ".zeta"), { recursive: true });
		await writeSafeModeMarker({ reason: "global-only" });

		expect(await Bun.file(markerPath).exists()).toBe(true);
		expect(await Bun.file(path.join(cwd, ".zeta", "safe-mode.json")).exists()).toBe(false);
	});

	it("writes atomically with 0600 permissions and leaves no temporary siblings", async () => {
		const markerPath = getSafeModeMarkerPath();
		const marker = await writeSafeModeMarker({
			reason: "plugin crash",
			readOnly: true,
			source: "cli",
			now: 1_700_000_000_000,
		});

		expect(marker).toEqual({
			enabled: true,
			reason: "plugin crash",
			createdAt: new Date(1_700_000_000_000).toISOString(),
			source: "cli",
			readOnly: true,
			expiresAt: null,
		});
		expect(readSafeModeMarker(markerPath).marker).toEqual(marker);
		expect(await fs.readdir(path.dirname(markerPath))).toEqual(["safe-mode.json"]);
		if (process.platform !== "win32") {
			expect((await fs.stat(markerPath)).mode & 0o777).toBe(0o600);
		}

		// Replacing an existing marker stays atomic and owner-only.
		const replaced = await writeSafeModeMarker({ reason: "updated", readOnly: false, source: "api" });
		expect(readSafeModeMarker(markerPath).marker).toEqual(replaced);
		expect(await fs.readdir(path.dirname(markerPath))).toEqual(["safe-mode.json"]);
		if (process.platform !== "win32") {
			expect((await fs.stat(markerPath)).mode & 0o777).toBe(0o600);
		}
	});

	it("treats a malformed marker as inactive without crashing and clears it on off", async () => {
		const markerPath = getSafeModeMarkerPath();
		await fs.mkdir(path.dirname(markerPath), { recursive: true });
		await Bun.write(markerPath, "{ not valid json");

		const read = readSafeModeMarker(markerPath);
		expect(read.marker).toBeNull();
		expect(read.error).toContain("Invalid JSON");
		const state = resolveSafeModeState({ markerPath, env: {} });
		expect(state.enabled).toBe(false);
		expect(state.error).toContain("Invalid JSON");

		expect(await clearSafeModeMarker(markerPath)).toBe(true);
		expect(readSafeModeMarker(markerPath)).toEqual({ marker: null });
		expect(await clearSafeModeMarker(markerPath)).toBe(false);
	});
});

describe("Safe Mode resolution precedence", () => {
	let root: string;
	let markerPath: string;

	beforeEach(async () => {
		root = await makeTempRoot("zeta-safe-resolve-");
		markerPath = path.join(root, ".zeta", "safe-mode.json");
		deactivateSafeModeForProcess();
	});

	afterEach(async () => {
		deactivateSafeModeForProcess();
		await fs.rm(root, { recursive: true, force: true });
	});

	it("is disabled when no marker, environment, or flag requests it", () => {
		const state = resolveSafeModeState({ markerPath, env: {} });
		expect(state).toMatchObject({ enabled: false, readOnly: false, source: "none", marker: null });
	});

	it("honors the global marker and its read-only/reason fields", async () => {
		await writeSafeModeMarker({
			markerPath,
			reason: "plugin crash",
			readOnly: true,
			now: 1_700_000_000_000,
		});
		const state = resolveSafeModeState({ markerPath, env: {} });
		expect(state).toMatchObject({
			enabled: true,
			readOnly: true,
			source: "marker",
			reason: "plugin crash",
			createdAt: new Date(1_700_000_000_000).toISOString(),
			expiresAt: null,
			markerActive: true,
		});
	});

	it("honors ZETA_SAFE_MODE=1 and lets env outrank a disabled marker", async () => {
		expect(resolveSafeModeState({ markerPath, env: { ZETA_SAFE_MODE: "1" } })).toMatchObject({
			enabled: true,
			source: "env",
			readOnly: false,
		});
		expect(resolveSafeModeState({ markerPath, env: { ZETA_SAFE_MODE: "0" } }).enabled).toBe(false);

		await fs.mkdir(path.dirname(markerPath), { recursive: true });
		await Bun.write(
			markerPath,
			JSON.stringify({
				enabled: false,
				reason: null,
				createdAt: "",
				source: "cli",
				readOnly: false,
				expiresAt: null,
			}),
		);
		expect(resolveSafeModeState({ markerPath, env: { ZETA_SAFE_MODE: "1" } })).toMatchObject({
			enabled: true,
			source: "env",
		});
	});

	it("lets an explicit --safe-mode flag win and keeps marker read-only policy", async () => {
		await writeSafeModeMarker({ markerPath, readOnly: true });
		expect(resolveSafeModeState({ markerPath, env: { ZETA_SAFE_MODE: "1" }, flag: true })).toMatchObject({
			enabled: true,
			readOnly: true,
			source: "cli",
		});
		expect(resolveSafeModeState({ markerPath, env: {}, flag: true })).toMatchObject({
			enabled: true,
			source: "cli",
			readOnly: true,
		});
	});

	it("honors process-level activation used by explicit safe-mode launches", () => {
		activateSafeModeForProcess({ readOnly: true });
		expect(resolveSafeModeState({ markerPath, env: {} })).toMatchObject({
			enabled: true,
			readOnly: true,
			source: "cli",
		});
		deactivateSafeModeForProcess();
		expect(resolveSafeModeState({ markerPath, env: {} }).enabled).toBe(false);
	});

	it("ignores expired markers but still honors env or flag", async () => {
		const now = 1_700_000_000_000;
		await writeSafeModeMarker({
			markerPath,
			now,
			expiresAt: new Date(now + 1_000).toISOString(),
		});
		expect(resolveSafeModeState({ markerPath, env: {}, now: now + 500 }).enabled).toBe(true);
		const expired = resolveSafeModeState({ markerPath, env: {}, now: now + 2_000 });
		expect(expired).toMatchObject({ enabled: false, expired: true, source: "none" });
		expect(resolveSafeModeState({ markerPath, env: { ZETA_SAFE_MODE: "1" }, now: now + 2_000 })).toMatchObject({
			enabled: true,
			source: "env",
		});
	});

	it("intersects explicit tools with the safe allowlist and read-only subset", () => {
		expect(resolveSafeModeToolNames(undefined)).toEqual({
			toolNames: ["read", "write", "edit", "bash"],
			dropped: [],
		});
		expect(resolveSafeModeToolNames(undefined, true)).toEqual({
			toolNames: [...SAFE_MODE_READ_ONLY_TOOL_NAMES],
			dropped: [],
		});
		expect(resolveSafeModeToolNames(["eval", "task", "plugin_manager", "read"])).toEqual({
			toolNames: ["read"],
			dropped: ["eval", "task", "plugin_manager"],
		});
		expect(resolveSafeModeToolNames(["bash", "read"], true)).toEqual({
			toolNames: ["read"],
			dropped: ["bash"],
		});
		expect(resolveSafeModeToolNames([])).toEqual({ toolNames: [], dropped: [] });
	});
});

describe("zetacode safe-mode CLI", () => {
	let root: string;
	let markerPath: string;
	let savedEnv: string | undefined;

	beforeEach(async () => {
		root = await makeTempRoot("zeta-safe-cli-");
		markerPath = path.join(root, ".zeta", "safe-mode.json");
		savedEnv = process.env.ZETA_SAFE_MODE;
		delete process.env.ZETA_SAFE_MODE;
		deactivateSafeModeForProcess();
	});

	afterEach(async () => {
		deactivateSafeModeForProcess();
		if (savedEnv === undefined) delete process.env.ZETA_SAFE_MODE;
		else process.env.ZETA_SAFE_MODE = savedEnv;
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
		return {
			stdout,
			stderr,
			out: text => stdout.push(text),
			err: text => stderr.push(text),
		};
	}

	it("turns Safe Mode on, reports status, and turns it off for lockout recovery", async () => {
		const statusBefore = capture();
		await runSafeModeCommand({
			action: "status",
			json: true,
			markerPath,
			env: {},
			stdout: statusBefore.out,
			stderr: statusBefore.err,
		});
		expect(JSON.parse(statusBefore.stdout.join(""))).toMatchObject({
			enabled: false,
			source: "none",
			readOnly: false,
		});

		const on = capture();
		await runSafeModeCommand({
			action: "on",
			json: true,
			readOnly: true,
			reason: "plugin crash",
			markerPath,
			env: {},
			stdout: on.out,
			stderr: on.err,
		});
		const onJson = JSON.parse(on.stdout.join("")) as {
			enabled: boolean;
			readOnly: boolean;
			source: string;
			reason: string;
			marker: { readOnly: boolean; reason: string };
		};
		expect(onJson).toMatchObject({
			enabled: true,
			readOnly: true,
			source: "marker",
			reason: "plugin crash",
			marker: { readOnly: true, reason: "plugin crash" },
		});
		expect(await Bun.file(markerPath).exists()).toBe(true);
		if (process.platform !== "win32") {
			expect((await fs.stat(markerPath)).mode & 0o777).toBe(0o600);
		}

		const status = capture();
		await runSafeModeCommand({
			action: "status",
			json: true,
			markerPath,
			env: {},
			stdout: status.out,
			stderr: status.err,
		});
		expect(JSON.parse(status.stdout.join(""))).toMatchObject({
			enabled: true,
			readOnly: true,
			source: "marker",
			reason: "plugin crash",
		});

		const off = capture();
		await runSafeModeCommand({
			action: "off",
			json: true,
			markerPath,
			env: {},
			stdout: off.out,
			stderr: off.err,
		});
		expect(JSON.parse(off.stdout.join(""))).toMatchObject({
			action: "off",
			markerRemoved: true,
			enabled: false,
			source: "none",
		});
		expect(await Bun.file(markerPath).exists()).toBe(false);

		// Off is idempotent and always removes a corrupt marker.
		const offAgain = capture();
		await runSafeModeCommand({
			action: "off",
			json: true,
			markerPath,
			env: {},
			stdout: offAgain.out,
			stderr: offAgain.err,
		});
		expect(JSON.parse(offAgain.stdout.join(""))).toMatchObject({ markerRemoved: false, enabled: false });

		await fs.mkdir(path.dirname(markerPath), { recursive: true });
		await Bun.write(markerPath, "{ corrupt");
		const recover = capture();
		await runSafeModeCommand({
			action: "off",
			json: true,
			markerPath,
			env: {},
			stdout: recover.out,
			stderr: recover.err,
		});
		expect(JSON.parse(recover.stdout.join(""))).toMatchObject({ markerRemoved: true, enabled: false });
	});

	it("warns when ZETA_SAFE_MODE keeps Safe Mode active after off", async () => {
		await writeSafeModeMarker({ markerPath });
		const result = capture();
		await runSafeModeCommand({
			action: "off",
			markerPath,
			env: { ZETA_SAFE_MODE: "1" },
			stdout: result.out,
			stderr: result.err,
		});
		expect(await Bun.file(markerPath).exists()).toBe(false);
		expect(result.stdout.join("")).toContain("Safe Mode disabled");
		expect(result.stderr.join("")).toContain("ZETA_SAFE_MODE");
		expect(result.stderr.join("")).toContain("Safe Mode remains enabled");
	});

	it("prints human-readable status and validates actions and expiry", async () => {
		const status = capture();
		await runSafeModeCommand({
			action: "status",
			markerPath,
			env: {},
			stdout: status.out,
			stderr: status.err,
		});
		expect(status.stdout.join("")).toContain("Safe Mode: disabled");

		const on = capture();
		await runSafeModeCommand({
			action: "on",
			reason: "maintenance",
			expires: "30m",
			markerPath,
			env: {},
			now: 1_700_000_000_000,
			stdout: on.out,
			stderr: on.err,
		});
		expect(on.stdout.join("")).toContain("Safe Mode enabled");
		const marker = readSafeModeMarker(markerPath).marker;
		expect(marker?.expiresAt).toBe(new Date(1_700_000_000_000 + 30 * 60_000).toISOString());

		await expect(
			runSafeModeCommand({ action: "bogus", markerPath, env: {}, stdout: () => {}, stderr: () => {} }),
		).rejects.toThrow(CliUsageError);
		await expect(
			runSafeModeCommand({
				action: "on",
				expires: "nonsense",
				markerPath,
				env: {},
				stdout: () => {},
				stderr: () => {},
			}),
		).rejects.toThrow(CliUsageError);
	});
});

describe("Safe Mode plugin loader hiding", () => {
	let root: string;
	let home: string;
	let cwd: string;
	let pluginsDir: string;
	let homedirSpy: { mockRestore(): void };
	let savedEnv: string | undefined;
	let savedConfigDir: string | undefined;

	beforeEach(async () => {
		root = await makeTempRoot("zeta-safe-plugins-");
		home = path.join(root, "home");
		cwd = path.join(root, "project");
		pluginsDir = path.join(home, ".zeta", "plugins");
		await fs.mkdir(cwd, { recursive: true });
		savedEnv = process.env.ZETA_SAFE_MODE;
		savedConfigDir = process.env.ZETA_CONFIG_DIR;
		delete process.env.ZETA_SAFE_MODE;
		delete process.env.ZETA_CONFIG_DIR;
		deactivateSafeModeForProcess();
		homedirSpy = spyOn(os, "homedir").mockReturnValue(home);

		const pluginDir = path.join(pluginsDir, "node_modules", "declared-plugin");
		await fs.mkdir(path.join(pluginDir, "tools"), { recursive: true });
		await fs.mkdir(path.join(pluginDir, "hooks"), { recursive: true });
		await fs.mkdir(path.join(pluginDir, "commands"), { recursive: true });
		await Bun.write(path.join(pluginDir, "ext.ts"), "export default function () {}\n");
		await Bun.write(path.join(pluginDir, "tools", "tool.ts"), "export default function () {}\n");
		await Bun.write(path.join(pluginDir, "hooks", "hook.ts"), "export default function () {}\n");
		await Bun.write(path.join(pluginDir, "commands", "cmd.ts"), "export default function () {}\n");
		await Bun.write(
			path.join(pluginDir, "package.json"),
			JSON.stringify({
				name: "declared-plugin",
				version: "1.0.0",
				zeta: {
					extensions: ["ext.ts"],
					tools: ["tools/tool.ts"],
					hooks: ["hooks/hook.ts"],
					commands: ["commands/cmd.ts"],
				},
			}),
		);
		await Bun.write(
			path.join(pluginsDir, "package.json"),
			JSON.stringify({ dependencies: { "declared-plugin": "1.0.0" } }),
		);
		await Bun.write(
			path.join(pluginsDir, "zeta-plugins.lock.json"),
			JSON.stringify({
				plugins: { "declared-plugin": { version: "1.0.0", enabled: true, enabledFeatures: null } },
				settings: {},
			}),
		);
	});

	afterEach(async () => {
		deactivateSafeModeForProcess();
		homedirSpy.mockRestore();
		clearClaudePluginRootsCache();
		if (savedEnv === undefined) delete process.env.ZETA_SAFE_MODE;
		else process.env.ZETA_SAFE_MODE = savedEnv;
		if (savedConfigDir === undefined) delete process.env.ZETA_CONFIG_DIR;
		else process.env.ZETA_CONFIG_DIR = savedConfigDir;
		await fs.rm(root, { recursive: true, force: true });
	});

	it("hides enabled plugins, plugin paths, and marketplace roots while keeping inventory", async () => {
		expect((await getEnabledPlugins(cwd, { home })).map(plugin => plugin.name)).toEqual(["declared-plugin"]);
		expect((await getAllPluginToolPaths(cwd)).length).toBeGreaterThan(0);

		await writeSafeModeMarker({ home });

		expect(await getEnabledPlugins(cwd, { home })).toEqual([]);
		expect(await getAllPluginToolPaths(cwd)).toEqual([]);
		expect(await listClaudePluginRoots(home, cwd)).toEqual({ roots: [], warnings: [] });
		expect(
			await listZetaExtensionRoots({
				cwd,
				home,
				repoRoot: cwd,
				agentDir: path.join(home, ".zeta", "agent"),
			}),
		).toEqual([]);
		// Inventory still lists the installed plugin.
		expect((await listInstalledPlugins(cwd, { home })).map(plugin => plugin.name)).toEqual(["declared-plugin"]);

		// Removing the marker restores the load path (easy lockout recovery).
		await clearSafeModeMarker(getSafeModeMarkerPath(home));
		clearClaudePluginRootsCache();
		expect((await getEnabledPlugins(cwd, { home })).map(plugin => plugin.name)).toEqual(["declared-plugin"]);
	});

	it("honors ZETA_SAFE_MODE=1 even without a marker", async () => {
		process.env.ZETA_SAFE_MODE = "1";
		expect(await getEnabledPlugins(cwd, { home })).toEqual([]);
		expect((await listInstalledPlugins(cwd, { home })).map(plugin => plugin.name)).toEqual(["declared-plugin"]);
	});
});

describe("Safe Mode prompt, tool, and dev-runtime hardening", () => {
	let root: string;
	let home: string;
	let cwd: string;
	let agentDir: string;
	let homedirSpy: { mockRestore(): void };
	let authStorage: AuthStorage;
	let savedAgentDir: string | undefined;
	let savedSafeEnv: string | undefined;
	let savedConfigDir: string | undefined;
	const sessions: AgentSession[] = [];

	beforeEach(async () => {
		root = await makeTempRoot("zeta-safe-session-");
		home = path.join(root, "home");
		cwd = path.join(root, "project");
		agentDir = path.join(root, "agent");
		await fs.mkdir(path.join(home, ".zeta"), { recursive: true });
		await fs.mkdir(path.join(cwd, ".zeta"), { recursive: true });
		await fs.mkdir(agentDir, { recursive: true });
		savedAgentDir = process.env.ZETA_CODING_AGENT_DIR;
		savedSafeEnv = process.env.ZETA_SAFE_MODE;
		savedConfigDir = process.env.ZETA_CONFIG_DIR;
		delete process.env.ZETA_SAFE_MODE;
		delete process.env.ZETA_CONFIG_DIR;
		deactivateSafeModeForProcess();
		homedirSpy = spyOn(os, "homedir").mockReturnValue(home);
		setAgentDir(agentDir);
		authStorage = createInMemoryAuthStorage();

		await Bun.write(path.join(cwd, ".zeta", "SYSTEM.md"), "SYSTEM_OVERRIDE_TOKEN");
		await Bun.write(path.join(cwd, ".zeta", "SYSTEM_TEMPLATE.md"), "SYSTEM_TEMPLATE_OVERRIDE_TOKEN");
		await Bun.write(path.join(cwd, ".zeta", "APPEND_SYSTEM.md"), "APPEND_OVERRIDE_TOKEN");
		await Bun.write(path.join(cwd, ".zeta", "TITLE_SYSTEM.md"), "TITLE_OVERRIDE_TOKEN");
		await Bun.write(path.join(agentDir, "PERSONALITY.md"), "PERSONALITY_OVERRIDE_TOKEN");
	});

	afterEach(async () => {
		await Promise.all(sessions.splice(0).map(session => session.dispose().catch(() => undefined)));
		authStorage.close();
		deactivateSafeModeForProcess();
		homedirSpy.mockRestore();
		if (savedAgentDir === undefined) delete process.env.ZETA_CODING_AGENT_DIR;
		else process.env.ZETA_CODING_AGENT_DIR = savedAgentDir;
		if (savedSafeEnv === undefined) delete process.env.ZETA_SAFE_MODE;
		else process.env.ZETA_SAFE_MODE = savedSafeEnv;
		if (savedConfigDir === undefined) delete process.env.ZETA_CONFIG_DIR;
		else process.env.ZETA_CONFIG_DIR = savedConfigDir;
		__resetDirsFromEnvForTests();
		await fs.rm(root, { recursive: true, force: true });
	});

	function modelRegistry(): ModelRegistry {
		return new ModelRegistry(authStorage, path.join(root, "models.yml"));
	}

	it("honors the global marker without --safe-mode and skips prompt overrides, plugins, and dev runtime", async () => {
		await writeSafeModeMarker({ home, reason: "global recovery" });
		const settings = Settings.isolated({
			"autolearn.enabled": true,
			"memory.backend": "mnemopi",
			"mnemopi.noEmbeddings": true,
			"mnemopi.llmMode": "none",
			"dev.autoqa": true,
		});
		const registry = modelRegistry();
		const sessionManager = SessionManager.inMemory(cwd);
		const options = await buildSessionOptions(parseArgs(["--cwd", cwd]), [], sessionManager, registry, settings);

		expect(options.toolNames?.toSorted()).toEqual(["bash", "edit", "read", "write"]);
		expect(options.restrictToolNames).toBe(true);
		expect(options.disableExtensionDiscovery).toBe(true);
		expect(options.enableLsp).toBe(false);
		expect(options.skills).toEqual([]);
		expect(options.rules).toEqual([]);
		expect(options.noContextFiles).toBe(true);
		expect(options.promptTemplates).toEqual([]);
		expect(options.slashCommands).toEqual([]);
		expect(options.enableMCP).toBe(false);
		expect(options.enableDevPlugins).toBe(false);
		expect(options.safeMode).toBe(true);
		expect(options.safeModeReadOnly).toBe(false);

		expect(await discoverSystemPromptOverride(cwd)).toBeUndefined();
		expect(discoverAppendSystemPromptPath()).toBeUndefined();
		expect(discoverTitleSystemPromptFile(cwd)).toBeUndefined();
		expect(await loadPromptTemplates({ cwd, agentDir })).toEqual([]);
		expect(await loadSlashCommands({ cwd })).toEqual([]);

		let extensionRan = false;
		const extensionFactory: ExtensionFactory = pi => {
			extensionRan = true;
			pi.registerTool({
				name: "ext_tool",
				label: "ext_tool",
				description: "Extension fixture tool.",
				parameters: type({}),
				async execute() {
					return { content: [{ type: "text", text: "ext_tool" }] };
				},
			});
		};
		const { session } = await createAgentSession({
			...options,
			cwd,
			agentDir,
			authStorage,
			modelRegistry: registry,
			sessionManager,
			settings,
			model: getBundledModel("openai", "gpt-4o-mini"),
			skipPythonPreflight: true,
			extensions: [extensionFactory],
			customTools: [fixtureTool("sdk_tool")],
			mcpTools: [fixtureTool("mcp__fixture_ping")],
		});
		sessions.push(session);

		expect(extensionRan).toBe(false);
		expect(session.safeMode).toBe(true);
		expect(session.getEnabledToolNames().toSorted()).toEqual(["bash", "edit", "read", "write"]);
		expect(session.getAllToolNames()).not.toContain("plugin_manager");
		expect(session.getAllToolNames()).not.toContain("eval");
		expect(session.getAllToolNames()).not.toContain("task");
		expect(() => session.getDevPluginRuntime()).toThrow(/Safe Mode/);
		const prompt = session.systemPrompt.join("\n");
		expect(prompt).not.toContain("SYSTEM_OVERRIDE_TOKEN");
		expect(prompt).not.toContain("SYSTEM_TEMPLATE_OVERRIDE_TOKEN");
		expect(prompt).not.toContain("APPEND_OVERRIDE_TOKEN");
		expect(prompt).not.toContain("TITLE_OVERRIDE_TOKEN");
		expect(prompt).not.toContain("PERSONALITY_OVERRIDE_TOKEN");
		expect(prompt).not.toContain("manage_skill");
		expect(prompt).not.toContain("long-term memory");
		expect(prompt).not.toContain("report_issue");
	});

	it("limits read-only Safe Mode to the read-only safe tool subset", async () => {
		await writeSafeModeMarker({ home, readOnly: true });
		const settings = Settings.isolated();
		const registry = modelRegistry();
		const options = await buildSessionOptions(
			parseArgs(["--cwd", cwd]),
			[],
			SessionManager.inMemory(cwd),
			registry,
			settings,
		);
		expect(options.safeModeReadOnly).toBe(true);
		expect(options.toolNames?.toSorted()).toEqual(["find", "glob", "grep", "read"]);
		for (const name of options.toolNames ?? []) {
			expect(SAFE_MODE_READ_ONLY_TOOL_NAMES).toContain(name as (typeof SAFE_MODE_READ_ONLY_TOOL_NAMES)[number]);
		}

		const { session } = await createAgentSession({
			...options,
			cwd,
			agentDir,
			authStorage,
			modelRegistry: registry,
			sessionManager: SessionManager.inMemory(cwd),
			settings,
			model: getBundledModel("openai", "gpt-4o-mini"),
			skipPythonPreflight: true,
		});
		sessions.push(session);
		const enabled = session.getEnabledToolNames();
		expect(enabled).toContain("read");
		expect(enabled).not.toContain("write");
		expect(enabled).not.toContain("edit");
		expect(enabled).not.toContain("bash");
		for (const name of enabled) {
			expect(SAFE_MODE_READ_ONLY_TOOL_NAMES).toContain(name as (typeof SAFE_MODE_READ_ONLY_TOOL_NAMES)[number]);
		}
	});

	it("never lets explicit --tools re-admit unsafe tools", async () => {
		const warnings: string[] = [];
		const registry = modelRegistry();
		const settings = Settings.isolated();
		const options = await buildSessionOptions(
			parseArgs(["--cwd", cwd, "--safe-mode", "--tools", "eval,task,plugin_manager,read,bash"]),
			[],
			SessionManager.inMemory(cwd),
			registry,
			settings,
			warning => warnings.push(warning),
		);
		expect(options.toolNames).toEqual(["read", "bash"]);
		expect(warnings.join("\n")).toContain("eval");
		expect(warnings.join("\n")).toContain("plugin_manager");

		const onlyUnsafe = await buildSessionOptions(
			parseArgs(["--cwd", cwd, "--safe-mode", "--tools", "eval,task,plugin_manager"]),
			[],
			SessionManager.inMemory(cwd),
			registry,
			settings,
			() => {},
		);
		expect(onlyUnsafe.toolNames).toEqual([]);

		await writeSafeModeMarker({ home, readOnly: true });
		const readOnly = await buildSessionOptions(
			parseArgs(["--cwd", cwd, "--tools", "bash,write,edit,read"]),
			[],
			SessionManager.inMemory(cwd),
			registry,
			settings,
			() => {},
		);
		expect(readOnly.toolNames).toEqual(["read"]);
	});

	it("supports a per-session SDK safeMode flag without a global marker", async () => {
		const settings = Settings.isolated();
		const registry = modelRegistry();
		const { session } = await createAgentSession({
			cwd,
			agentDir,
			authStorage,
			modelRegistry: registry,
			sessionManager: SessionManager.inMemory(cwd),
			settings,
			model: getBundledModel("openai", "gpt-4o-mini"),
			skipPythonPreflight: true,
			safeMode: true,
			safeModeReadOnly: false,
			enableDevPlugins: true,
			toolNames: ["eval", "task", "plugin_manager", "read", "bash"],
		});
		sessions.push(session);
		expect(session.safeMode).toBe(true);
		expect(session.getEnabledToolNames().toSorted()).toEqual(["bash", "read"]);
		const prompt = session.systemPrompt.join("\n");
		expect(prompt).not.toContain("SYSTEM_OVERRIDE_TOKEN");
		expect(prompt).not.toContain("APPEND_OVERRIDE_TOKEN");
		expect(() => session.getDevPluginRuntime()).toThrow(/Safe Mode/);

		const readOnly = await createAgentSession({
			cwd,
			agentDir,
			authStorage,
			modelRegistry: registry,
			sessionManager: SessionManager.inMemory(cwd),
			settings,
			model: getBundledModel("openai", "gpt-4o-mini"),
			skipPythonPreflight: true,
			safeMode: true,
			safeModeReadOnly: true,
		});
		sessions.push(readOnly.session);
		expect(readOnly.session.getEnabledToolNames()).not.toContain("bash");
		expect(readOnly.session.getEnabledToolNames()).not.toContain("write");
	});

	it("refuses to import a dev plugin at the runtime boundary once Safe Mode is active", async () => {
		const runner = {
			getRuntime: () => undefined,
			addExtensions: async () => {},
			removeExtensions: () => [],
			getRegisteredTool: () => undefined,
		} as unknown as ExtensionRunner;
		const runtime = new DevPluginRuntime({
			agentDir: path.join(root, "dev-agent"),
			sessionId: "safe-dev",
			cwd,
			host: {
				getRunner: () => runner,
				uninstallTools: async () => {},
				hasTool: () => false,
			},
		});
		runtime.scaffold("blocked");

		process.env.ZETA_SAFE_MODE = "1";
		await expect(runtime.loadDev("blocked")).rejects.toThrow(/Safe Mode/);
	});
});
