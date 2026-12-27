import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import * as fs from "node:fs";
import * as path from "node:path";
import { resetSettingsForTest, Settings } from "@linxiraos/zeta/config/settings";
import {
	authorizeExternalAgentLaunch,
	detectExternalAgent,
	detectExternalAgents,
	EXTERNAL_AGENT_CATALOG,
	EXTERNAL_AGENT_HOSTS,
	externalAgentAcpBinaries,
	externalAgentAuditLog,
	externalAgentConsent,
	externalAgentDefaultConfig,
	getExternalAgentEntry,
	isExternalSubagentSelector,
	isImplicitPackageRunner,
	isRawExternalAgentCli,
	planExternalAgentLaunch,
	resolveExternalAgentEnv,
	resolveExternalAgentModelSelection,
	revokeExternalAgentConsent,
	runExternalAgentPrompt,
	runExternalStructuredSubagent,
	selectExternalAgentAuthMethod,
	setExternalAgentDefaultConfig,
} from "@linxiraos/zeta/external-agents";
import type { StructuredSubagentRequest } from "@linxiraos/zeta/task/structured-subagent";
import type { ToolSession } from "@linxiraos/zeta/tools";
import { TempDir } from "@linxiraos/pi-utils";

interface FakeAcpScriptOptions {
	readonly logPath: string;
	readonly authMethods?: readonly { readonly id: string; readonly name: string }[];
	readonly requireAuthOnNewSession?: boolean;
	readonly replyText?: string;
	readonly stopReason?: string;
	readonly modelValues?: readonly string[];
}

function writeFakeAcpScript(dir: string, options: FakeAcpScriptOptions): string {
	const script = path.join(dir, "fake-acp.mjs");
	fs.writeFileSync(
		script,
		`
import * as fs from "node:fs";
let buffer = "";
let pendingPrompt = null;
let authenticated = false;
const log = { methods: [], capabilities: null, envKeys: Object.keys(process.env), prompts: [] };
const authMethods = ${JSON.stringify(options.authMethods ?? [{ id: "custom-login", name: "Custom" }])};
const requireAuthOnNewSession = ${JSON.stringify(options.requireAuthOnNewSession ?? false)};
const replyText = ${JSON.stringify(options.replyText ?? "Hello from fake ACP")};
const stopReason = ${JSON.stringify(options.stopReason ?? "end_turn")};
const modelOptions = ${JSON.stringify(options.modelValues ?? ["m1", "openai/gpt-5.1-codex"])}.map(value => ({ value, name: value }));
function send(value) { process.stdout.write(JSON.stringify(value) + "\\n"); }
function flush() {
  if (!pendingPrompt) return;
  send({ jsonrpc: "2.0", method: "session/update", params: { sessionId: "sess-1", update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: replyText } } } });
  send({ jsonrpc: "2.0", id: pendingPrompt, result: { stopReason } });
  pendingPrompt = null;
}
process.stdin.on("data", chunk => {
  buffer += chunk.toString();
  let newline;
  while ((newline = buffer.indexOf("\\n")) >= 0) {
    const line = buffer.slice(0, newline).trim();
    buffer = buffer.slice(newline + 1);
    if (!line) continue;
    const msg = JSON.parse(line);
    if (!msg.method) continue;
    log.methods.push(msg.method + (msg.params?.methodId ? ":" + msg.params.methodId : ""));
    if (msg.method === "initialize") {
      log.capabilities = msg.params.clientCapabilities;
      send({ jsonrpc: "2.0", id: msg.id, result: { protocolVersion: 1, authMethods } });
    } else if (msg.method === "authenticate") {
      authenticated = true;
      send({ jsonrpc: "2.0", id: msg.id, result: {} });
    } else if (msg.method === "session/new") {
      if (requireAuthOnNewSession && !authenticated) {
        send({ jsonrpc: "2.0", id: msg.id, error: { code: -32000, message: "Authentication required" } });
      } else {
        send({ jsonrpc: "2.0", id: msg.id, result: { sessionId: "sess-1", configOptions: [{ id: "model", name: "Model", category: "model", type: "select", currentValue: "m1", options: modelOptions }] } });
      }
    } else if (msg.method === "session/set_config_option") {
      send({ jsonrpc: "2.0", id: msg.id, result: { configOptions: [] } });
    } else if (msg.method === "session/prompt") {
      log.prompts.push((msg.params.prompt ?? []).map(part => part.text ?? "").join(""));
      pendingPrompt = msg.id;
      flush();
    } else if (msg.method === "session/close") {
      fs.writeFileSync(${JSON.stringify(options.logPath)}, JSON.stringify(log));
      const raw = JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: {} }) + "\\n";
      process.stdout.write(raw, () => process.exit(0));
    }
  }
});
`,
	);
	return script;
}

describe("external agents", () => {
	let originalLeak: string | undefined;
	const cleanups: Array<() => void> = [];
	beforeEach(() => {
		resetSettingsForTest();
		originalLeak = process.env.ZETACODE_AMBIENT_LEAK;
		process.env.ZETACODE_AMBIENT_LEAK = "must-not-leak";
	});
	afterEach(() => {
		for (const run of cleanups.splice(0)) run();
		if (originalLeak === undefined) delete process.env.ZETACODE_AMBIENT_LEAK;
		else process.env.ZETACODE_AMBIENT_LEAK = originalLeak;
		resetSettingsForTest();
	});

	function tempDir(prefix: string): string {
		const dir = TempDir.createSync(prefix);
		cleanups.push(() => dir.removeSync());
		return path.resolve(dir.path());
	}

	it("keeps first-class ACP agents, optional OMP, limited adapters, and excludes hosts", () => {
		const ids: string[] = EXTERNAL_AGENT_CATALOG.map(entry => entry.id);
		for (const id of ["codex", "claude", "opencode", "antigravity"]) {
			expect(getExternalAgentEntry(id)?.tier).toBe("first-class-acp");
			expect(ids).toContain(id);
		}
		expect(getExternalAgentEntry("omp")?.tier).toBe("optional-first-class-acp");
		for (const id of ["pi", "deepseek-harness", "gemini-cli"]) {
			expect(getExternalAgentEntry(id)?.tier).toBe("adapter-limited");
		}
		expect(ids).not.toContain("orca");
		expect(ids).not.toContain("cc-switch");
		expect(EXTERNAL_AGENT_HOSTS.map(host => host.id)).toEqual(["orca", "cc-switch", "dsh-go"]);
		for (const entry of EXTERNAL_AGENT_CATALOG) {
			expect(entry.acpArgs.every(arg => !isImplicitPackageRunner(arg))).toBe(true);
			expect(isImplicitPackageRunner(entry.binaries[0] ?? "")).toBe(false);
			expect(externalAgentAcpBinaries(entry).every(binary => !isRawExternalAgentCli(entry, binary))).toBe(true);
		}
		const codex = getExternalAgentEntry("codex")!;
		expect(codex.binaries).toContain("codex");
		expect(externalAgentAcpBinaries(codex)).toEqual(["codex-acp"]);
		expect(codex.preferredAuthMethods).toEqual(expect.arrayContaining(["api-key", "chat-gpt"]));
		expect(isRawExternalAgentCli(codex, path.join("tools", "codex.cmd"))).toBe(true);
		expect(isRawExternalAgentCli(codex, path.join("tools", "codex-acp.cmd"))).toBe(false);
		const claude = getExternalAgentEntry("claude")!;
		expect(claude.binaries).toContain("claude");
		expect(externalAgentAcpBinaries(claude)).toEqual(["claude-agent-acp"]);
		expect(claude.preferredAuthMethods).toEqual(expect.arrayContaining(["claude-login", "console-login"]));
		expect(isRawExternalAgentCli(claude, path.join("tools", "claude"))).toBe(true);
		expect(isExternalSubagentSelector("external:codex")).toBe(true);
		expect(isExternalSubagentSelector("codex")).toBe(true);
		expect(isExternalSubagentSelector("orca")).toBe(false);
		expect(isExternalSubagentSelector("worker")).toBe(false);
	});

	it("detects installed agents from an explicit PATH/env without spawning", () => {
		const dir = tempDir("zeta-ext-detect-");
		const binary = path.join(dir, process.platform === "win32" ? "codex.cmd" : "codex-acp");
		fs.writeFileSync(binary, "stub");
		const detections = detectExternalAgents({
			env: { PATH: dir },
			platform: process.platform as NodeJS.Platform,
			exists: candidate => candidate === binary,
		});
		const codex = detections.find(entry => entry.id === "codex");
		expect(codex).toMatchObject({ installed: true, command: binary, source: "path" });
		expect(codex?.acpCommand).toBe(process.platform === "win32" ? undefined : binary);
		const claude = detections.find(entry => entry.id === "claude");
		expect(claude?.installed).toBe(false);
	});

	it("prefers the ACP adapter over a raw CLI and keeps raw CLI detection separate", () => {
		const rawDir = tempDir("zeta-ext-raw-");
		const adapterDir = tempDir("zeta-ext-adapter-");
		const raw = path.join(rawDir, process.platform === "win32" ? "codex.cmd" : "codex");
		const adapter = path.join(adapterDir, process.platform === "win32" ? "codex-acp.cmd" : "codex-acp");
		fs.writeFileSync(raw, "stub");
		fs.writeFileSync(adapter, "stub");
		const entry = getExternalAgentEntry("codex")!;
		const rawOnly = detectExternalAgent(entry, {
			env: { PATH: rawDir },
			platform: process.platform as NodeJS.Platform,
			exists: candidate => candidate === raw,
		});
		expect(rawOnly).toMatchObject({ installed: true, command: raw, source: "path" });
		expect(rawOnly.acpCommand).toBeUndefined();
		const pinnedRaw = detectExternalAgent(entry, {
			env: { ZETACODE_EXTERNAL_AGENT_CODEX_PATH: raw },
			platform: process.platform as NodeJS.Platform,
			exists: candidate => candidate === raw,
		});
		expect(pinnedRaw).toMatchObject({ installed: true, command: raw, source: "env" });
		expect(pinnedRaw.acpCommand).toBeUndefined();

		const both = detectExternalAgents({
			env: { PATH: `${rawDir}${path.delimiter}${adapterDir}` },
			platform: process.platform as NodeJS.Platform,
			exists: candidate => candidate === raw || candidate === adapter,
		});
		const codex = both.find(entry => entry.id === "codex")!;
		expect(codex).toMatchObject({
			installed: true,
			command: adapter,
			source: "path",
			acpCommand: adapter,
			acpSource: "path",
		});
	});

	it("requires explicit consent, supports allow once/always, audits and revokes", () => {
		const settings = Settings.isolated();
		expect(authorizeExternalAgentLaunch(settings, "codex").allowed).toBe(false);
		const once = authorizeExternalAgentLaunch(settings, "codex", { decision: "allow_once", actor: "user" });
		expect(once).toMatchObject({ allowed: true, mode: "once" });
		expect(externalAgentConsent(settings, "codex")).toBeUndefined();
		expect(authorizeExternalAgentLaunch(settings, "codex").allowed).toBe(false);

		const always = authorizeExternalAgentLaunch(settings, "codex", {
			decision: "always_allow",
			actor: "user",
			at: "2026-12-27T00:00:00.000Z",
		});
		expect(always).toMatchObject({ allowed: true, mode: "always" });
		expect(externalAgentConsent(settings, "codex")?.decision).toBe("always");
		expect(authorizeExternalAgentLaunch(settings, "codex").allowed).toBe(true);

		expect(revokeExternalAgentConsent(settings, "codex", "user", "2026-12-27T00:01:00.000Z")).toBe(true);
		expect(externalAgentConsent(settings, "codex")).toBeUndefined();
		expect(authorizeExternalAgentLaunch(settings, "codex").allowed).toBe(false);
		const audit = externalAgentAuditLog(settings, "codex");
		expect(audit.map(entry => entry.decision)).toEqual(["allow_once", "always_allow", "revoke"]);

		const denied = authorizeExternalAgentLaunch(settings, "claude", { decision: "deny" });
		expect(denied.allowed).toBe(false);
		expect(externalAgentConsent(settings, "claude")?.decision).toBe("deny");
		expect(authorizeExternalAgentLaunch(settings, "claude").mode).toBe("deny");
	});

	it("normalizes external:<id> selectors for consent, audit, and defaults", () => {
		const settings = Settings.isolated();
		const granted = authorizeExternalAgentLaunch(settings, "external:codex", {
			decision: "always_allow",
			actor: "user",
		});
		expect(granted).toMatchObject({ allowed: true, mode: "always", agentId: "codex" });
		expect(externalAgentConsent(settings, "codex")?.decision).toBe("always");
		expect(externalAgentConsent(settings, "external:codex")?.decision).toBe("always");
		expect(externalAgentAuditLog(settings, "external:codex").map(entry => entry.decision)).toEqual(["always_allow"]);
		setExternalAgentDefaultConfig(settings, "external:codex", {
			authMethod: "api-key",
			model: "openai/gpt-5.1-codex",
		});
		expect(externalAgentDefaultConfig(settings, "codex")).toMatchObject({
			authMethod: "api-key",
			model: "openai/gpt-5.1-codex",
		});
		expect(revokeExternalAgentConsent(settings, "external:codex")).toBe(true);
		expect(externalAgentConsent(settings, "codex")).toBeUndefined();
	});

	it("resolves credentials by provider reference and rejects literal secrets/gateway leaks", async () => {
		const entry = getExternalAgentEntry("codex")!;
		const broker = {
			resolve: async (provider: string) => (provider === "openai-codex" ? "sk-broker" : undefined),
		};
		const resolved = await resolveExternalAgentEnv(entry, { broker });
		expect(resolved.env).toEqual({ OPENAI_API_KEY: "sk-broker" });
		expect(resolved.resolvedProviders).toEqual(["openai-codex"]);

		const gateway = await resolveExternalAgentEnv(entry, {
			broker,
			gateway: { url: "http://127.0.0.1:9999", token: "gw-token" },
		});
		expect(gateway.env).toEqual({
			OPENAI_API_KEY: "gw-token",
			OPENAI_BASE_URL: "http://127.0.0.1:9999",
		});

		await expect(resolveExternalAgentEnv(entry, { broker, envRefs: { CODEX_TOKEN: "sk-literal" } })).rejects.toThrow(
			"not a literal secret",
		);
		const viaRef = await resolveExternalAgentEnv(entry, {
			broker: { resolve: async provider => (provider === "custom" ? "custom-key" : undefined) },
			envRefs: { CUSTOM_KEY: "auth:custom" },
		});
		expect(viaRef.env.CUSTOM_KEY).toBe("custom-key");
	});

	it("negotiates authMethods, selects models only when supported, and builds a private launch env", async () => {
		const entry = getExternalAgentEntry("codex")!;
		expect(selectExternalAgentAuthMethod(entry, undefined, {})).toBeUndefined();
		const methods = [{ id: "chatgpt", name: "ChatGPT" }];
		expect(selectExternalAgentAuthMethod(entry, methods, {})?.id).toBe("chatgpt");
		expect(selectExternalAgentAuthMethod(entry, undefined, { requested: "api-key" })).toBeUndefined();
		const advertised = [
			{ id: "api-key", name: "API Key" },
			{ id: "chat-gpt", name: "ChatGPT" },
		];
		expect(selectExternalAgentAuthMethod(entry, advertised, {})?.id).toBe("api-key");
		expect(selectExternalAgentAuthMethod(entry, advertised, { defaultMethod: "chat-gpt" })?.id).toBe("chat-gpt");
		expect(() => selectExternalAgentAuthMethod(entry, advertised, { requested: "agent" })).toThrow(/not advertised/);
		const claude = getExternalAgentEntry("claude")!;
		const terminalOnly = [{ id: "claude-login", name: "Log in with Claude", type: "terminal" as const }];
		expect(selectExternalAgentAuthMethod(claude, terminalOnly, {})).toBeUndefined();
		expect(() => selectExternalAgentAuthMethod(claude, terminalOnly, { requested: "claude-login" })).toThrow(
			/terminal login/,
		);
		expect(resolveExternalAgentModelSelection(entry, "openai/gpt-5.1-codex")).toBe("openai/gpt-5.1-codex");
		expect(resolveExternalAgentModelSelection(entry, "anthropic/claude")).toBeUndefined();

		const dir = tempDir("zeta-ext-plan-");
		const fakeCommand = path.join(dir, "codex-acp");
		fs.writeFileSync(fakeCommand, "stub");
		const settings = Settings.isolated();
		expect(
			await planExternalAgentLaunch({ settings, agentId: "codex", command: fakeCommand }).catch(
				error => error.message,
			),
		).toContain("consent");
		authorizeExternalAgentLaunch(settings, "codex", { decision: "always_allow" });
		const plan = await planExternalAgentLaunch({
			settings,
			agentId: "codex",
			command: fakeCommand,
			detection: {
				env: {},
				platform: process.platform as NodeJS.Platform,
				exists: candidate => candidate === fakeCommand,
			},
			broker: { resolve: async provider => (provider === "openai-codex" ? "sk-private" : undefined) },
		});
		expect(plan.command).toBe(fakeCommand);
		expect(plan.env).toEqual({ OPENAI_API_KEY: "sk-private" });
		expect(JSON.stringify(plan.env)).not.toContain("must-not-leak");
		await expect(
			planExternalAgentLaunch({
				settings,
				agentId: "codex",
				command: "npx",
				detection: { exists: () => true },
			}),
		).rejects.toThrow("package-runner");
	});

	it("refuses raw CLI fallbacks for ACP launch and unwraps installed npm JS launchers", async () => {
		const settings = Settings.isolated();
		authorizeExternalAgentLaunch(settings, "codex", { decision: "always_allow" });
		authorizeExternalAgentLaunch(settings, "opencode", { decision: "always_allow" });
		const rawDir = tempDir("zeta-ext-raw-launch-");
		const raw = path.join(rawDir, process.platform === "win32" ? "codex.cmd" : "codex");
		fs.writeFileSync(raw, "stub");
		const rawExists = {
			env: { PATH: rawDir },
			platform: process.platform as NodeJS.Platform,
			exists: (candidate: string) => candidate === raw,
		};
		await expect(planExternalAgentLaunch({ settings, agentId: "codex", detection: rawExists })).rejects.toThrow(
			/not an ACP adapter/,
		);
		await expect(
			planExternalAgentLaunch({ settings, agentId: "codex", command: raw, detection: rawExists }),
		).rejects.toThrow(/not an ACP adapter/);
		await expect(
			planExternalAgentLaunch({
				settings,
				agentId: "codex",
				detection: { ...rawExists, env: { ZETACODE_EXTERNAL_AGENT_CODEX_PATH: raw } },
			}),
		).rejects.toThrow(/not an ACP adapter/);

		const shimRoot = tempDir("zeta-ext-shim-");
		const binDir = path.join(shimRoot, "node_modules", ".bin");
		const packageDir = path.join(shimRoot, "node_modules", "opencode-acp", "dist");
		const scriptPath = path.join(packageDir, "cli.mjs");
		const runtimeDir = tempDir("zeta-ext-node-");
		const runtimePath = path.join(runtimeDir, process.platform === "win32" ? "node.exe" : "node");
		fs.mkdirSync(binDir, { recursive: true });
		fs.mkdirSync(packageDir, { recursive: true });
		fs.writeFileSync(scriptPath, "#!/usr/bin/env node\nconsole.log('acp');\n");
		fs.writeFileSync(runtimePath, "stub");
		const launcherPath = path.join(binDir, process.platform === "win32" ? "opencode.cmd" : "opencode");
		if (process.platform === "win32") {
			fs.writeFileSync(
				launcherPath,
				`@ECHO off\r\nGOTO start\r\n:start\r\nSETLOCAL\r\nCALL :find_dp0\r\n:find_dp0\r\nSET dp0=%~dp0\r\nEXIT /b\r\nIF EXIST "%dp0%\\node.exe" (\r\n  SET "_prog=%dp0%\\node.exe"\r\n) ELSE (\r\n  SET "_prog=node"\r\n)\r\nendLocal & "%_prog%" "%dp0%\\..\\opencode-acp\\dist\\cli.mjs" %*\r\n`,
			);
		} else {
			fs.writeFileSync(launcherPath, "#!/usr/bin/env node\nconsole.log('acp');\n");
			fs.chmodSync(launcherPath, 0o755);
		}
		const exists = (candidate: string) =>
			candidate === launcherPath || candidate === scriptPath || candidate === runtimePath;
		const plan = await planExternalAgentLaunch({
			settings,
			agentId: "opencode",
			command: launcherPath,
			detection: { env: { PATH: runtimeDir }, platform: process.platform as NodeJS.Platform, exists },
		});
		expect(plan.command).toBe(runtimePath);
		expect(plan.args).toEqual(process.platform === "win32" ? [scriptPath, "acp"] : [launcherPath, "acp"]);
		const badLauncher = path.join(shimRoot, "mystery.cmd");
		fs.writeFileSync(badLauncher, "stub");
		await expect(
			planExternalAgentLaunch({
				settings,
				agentId: "opencode",
				command: badLauncher,
				detection: {
					env: {},
					platform: process.platform as NodeJS.Platform,
					exists: candidate => candidate === badLauncher,
				},
			}),
		).rejects.toThrow(/not a recognized npm JS shim/);
	});

	it("runs an external ACP agent with negotiated auth, empty capabilities, private env, and streamed text", async () => {
		const dir = tempDir("zeta-ext-acp-");
		const logPath = path.join(dir, "handshake.json");
		const script = writeFakeAcpScript(dir, { logPath });
		const settings = Settings.isolated();
		authorizeExternalAgentLaunch(settings, "codex", { decision: "always_allow" });
		const result = await runExternalAgentPrompt({
			settings,
			agentId: "codex",
			command: process.execPath,
			args: [script],
			prompt: "say hello",
			model: "openai/gpt-5.1-codex",
			broker: { resolve: async provider => (provider === "openai-codex" ? "sk-private" : undefined) },
			detection: {
				env: {},
				platform: process.platform as NodeJS.Platform,
				exists: candidate => candidate === process.execPath,
			},
		});
		expect(result.text).toBe("Hello from fake ACP");
		expect(result.authMethod).toBe("custom-login");
		expect(result.model).toBe("openai/gpt-5.1-codex");
		const handshake = JSON.parse(fs.readFileSync(logPath, "utf8")) as {
			methods: string[];
			capabilities: Record<string, unknown>;
			envKeys: string[];
		};
		expect(handshake.methods).toContain("authenticate:custom-login");
		expect(handshake.capabilities).toEqual({});
		expect(handshake.envKeys).not.toContain("ZETACODE_AMBIENT_LEAK");
		expect(handshake.envKeys).toContain("OPENAI_API_KEY");
	});

	it("reuses an adapter's stored login when no credential was injected", async () => {
		const dir = tempDir("zeta-ext-stored-login-");
		const logPath = path.join(dir, "handshake.json");
		const script = writeFakeAcpScript(dir, {
			logPath,
			authMethods: [{ id: "api-key", name: "API Key" }],
		});
		const settings = Settings.isolated();
		authorizeExternalAgentLaunch(settings, "codex", { decision: "always_allow" });
		const result = await runExternalAgentPrompt({
			settings,
			agentId: "codex",
			command: process.execPath,
			args: [script],
			prompt: "say hello",
			broker: { resolve: async () => undefined },
			detection: {
				env: {},
				platform: process.platform as NodeJS.Platform,
				exists: candidate => candidate === process.execPath,
			},
		});
		expect(result.text).toBe("Hello from fake ACP");
		expect(result.authMethod).toBeUndefined();
		const handshake = JSON.parse(fs.readFileSync(logPath, "utf8")) as { methods: string[] };
		expect(handshake.methods.some(method => method.startsWith("authenticate"))).toBe(false);
		expect(handshake.methods).toContain("session/new");
	});

	it("authenticates and retries session creation when the adapter requires it", async () => {
		const dir = tempDir("zeta-ext-auth-required-");
		const logPath = path.join(dir, "handshake.json");
		const script = writeFakeAcpScript(dir, {
			logPath,
			authMethods: [{ id: "custom-login", name: "Custom" }],
			requireAuthOnNewSession: true,
		});
		const settings = Settings.isolated();
		authorizeExternalAgentLaunch(settings, "codex", { decision: "always_allow" });
		const result = await runExternalAgentPrompt({
			settings,
			agentId: "codex",
			command: process.execPath,
			args: [script],
			prompt: "say hello",
			broker: { resolve: async () => undefined },
			detection: {
				env: {},
				platform: process.platform as NodeJS.Platform,
				exists: candidate => candidate === process.execPath,
			},
		});
		expect(result.text).toBe("Hello from fake ACP");
		expect(result.authMethod).toBe("custom-login");
		const handshake = JSON.parse(fs.readFileSync(logPath, "utf8")) as { methods: string[] };
		expect(handshake.methods.slice(0, 4)).toEqual([
			"initialize",
			"session/new",
			"authenticate:custom-login",
			"session/new",
		]);
	});

	it("matches provider-prefixed model selectors to bare adapter config values", async () => {
		const dir = tempDir("zeta-ext-model-");
		const logPath = path.join(dir, "handshake.json");
		const script = writeFakeAcpScript(dir, { logPath, modelValues: ["gpt-5.1-codex"] });
		const settings = Settings.isolated();
		authorizeExternalAgentLaunch(settings, "codex", { decision: "always_allow" });
		const result = await runExternalAgentPrompt({
			settings,
			agentId: "codex",
			command: process.execPath,
			args: [script],
			prompt: "say hello",
			model: "openai/gpt-5.1-codex",
			detection: {
				env: {},
				platform: process.platform as NodeJS.Platform,
				exists: candidate => candidate === process.execPath,
			},
		});
		expect(result.model).toBe("openai/gpt-5.1-codex");
		const handshake = JSON.parse(fs.readFileSync(logPath, "utf8")) as { methods: string[] };
		expect(handshake.methods).toContain("session/set_config_option");
	});

	it("rejects before spawning when the signal is already aborted", async () => {
		const settings = Settings.isolated();
		authorizeExternalAgentLaunch(settings, "codex", { decision: "always_allow" });
		const controller = new AbortController();
		controller.abort();
		await expect(
			runExternalAgentPrompt({
				settings,
				agentId: "codex",
				prompt: "say hello",
				command: path.join(process.cwd(), "missing-external-agent-binary"),
				signal: controller.signal,
			}),
		).rejects.toThrow(/aborted before start/);
	});

	it("runs external agents through the task/Team structured result with context, steps, and consent", async () => {
		const dir = tempDir("zeta-ext-task-");
		const logPath = path.join(dir, "handshake.json");
		const script = writeFakeAcpScript(dir, {
			logPath,
			authMethods: [],
			replyText: "Task result text",
		});
		const settings = Settings.isolated();
		const artifactsDir = path.join(dir, "artifacts");
		const session = {
			cwd: dir,
			hasUI: false,
			settings,
			getArtifactsDir: () => artifactsDir,
		} as unknown as ToolSession;
		const request: StructuredSubagentRequest = {
			session,
			invocationKind: "task",
			assignment: "Summarize the audit.",
			context: "Context block",
			steps: ["Step one", "Step two"],
			identity: { id: "ext-task", label: "External audit" },
			index: 2,
			agent: "external:codex",
		};
		const overrides = {
			command: process.execPath,
			args: [script],
			broker: { resolve: async () => undefined },
			detection: {
				env: {},
				platform: process.platform as NodeJS.Platform,
				exists: (candidate: string) => candidate === process.execPath,
			},
		};
		await expect(runExternalStructuredSubagent(request, "external:codex", overrides)).rejects.toThrow(/consent/);
		authorizeExternalAgentLaunch(settings, "codex", { decision: "always_allow", actor: "user" });
		const structured = await runExternalStructuredSubagent(request, "external:codex", overrides);
		expect(structured.result).toMatchObject({
			index: 2,
			id: "ext-task",
			agent: "codex",
			agentSource: "bundled",
			task: "Summarize the audit.",
			assignment: "Summarize the audit.",
			description: "External audit",
			exitCode: 0,
			output: "Task result text",
			stderr: "",
			truncated: false,
			tokens: 0,
			requests: 1,
		});
		expect(structured.result.resolvedModelRoute).toBeUndefined();
		expect(structured.policy.agentName).toBe("codex");
		expect(structured.policy.agent.displayName).toBe("Codex");
		expect(structured.policy.discovery.agents.map(agent => agent.name)).toEqual(["codex"]);
		expect(structured.artifactsDir).toBe(artifactsDir);
		const handshake = JSON.parse(fs.readFileSync(logPath, "utf8")) as {
			methods: string[];
			envKeys: string[];
			prompts: string[];
		};
		expect(handshake.prompts).toEqual(["Context block\n\nStep one\n\nStep two"]);
		expect(handshake.methods.some(method => method.startsWith("authenticate"))).toBe(false);
		expect(handshake.envKeys).not.toContain("ZETACODE_AMBIENT_LEAK");
	});
});
