import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { spawn, type ChildProcess } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { AsyncJobManager } from "@linxiraos/zeta/async/job-manager";
import { resetSettingsForTest, Settings } from "@linxiraos/zeta/config/settings";
import { authorizeExternalAgentLaunch } from "@linxiraos/zeta/external-agents";
import { VibeSessionRegistry, type ExternalAgentWorkerOptions } from "@linxiraos/zeta/vibe/runtime";
import { VibeSpawnTool } from "@linxiraos/zeta/tools/vibe";
import { parseTeamRole } from "@linxiraos/zeta/team/catalog";
import { parseTeamSpawnArgs } from "@linxiraos/zeta/team/worker-service";
import { SessionManager } from "@linxiraos/zeta/session/session-manager";
import type { ToolSession } from "@linxiraos/zeta/tools";
import { TempDir } from "@linxiraos/pi-utils";

function writeFakeVibeAcpScript(dir: string, logPath: string): string {
	const script = path.join(dir, "fake-vibe-acp.mjs");
	fs.writeFileSync(
		script,
		`
import * as fs from "node:fs";
let buffer = "";
let pendingPrompt = null;
let sessionId = "vibe-sess-1";
const logPath = ${JSON.stringify(logPath)};
function log(event) { fs.appendFileSync(logPath, JSON.stringify({ pid: process.pid, ...event }) + "\\n"); }
function send(value) { process.stdout.write(JSON.stringify(value) + "\\n"); }
function reply(id, text, stopReason) {
  send({ jsonrpc: "2.0", method: "session/update", params: { sessionId, update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text } } } });
  send({ jsonrpc: "2.0", id, result: { stopReason } });
  log({ type: "reply", text, stopReason });
}
function completePrompt(promptText) {
  if (!pendingPrompt) return;
  const { id } = pendingPrompt;
  pendingPrompt = null;
  if (promptText.includes("crash")) process.exit(1);
  const text = "acp:" + promptText;
  if (promptText.includes("slow")) {
    setTimeout(() => reply(id, text, "end_turn"), 80);
  } else {
    reply(id, text, "end_turn");
  }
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
    log({ type: "method", method: msg.method, sessionId: msg.params?.sessionId, prompt: msg.method === "session/prompt" ? (msg.params.prompt ?? []).map(part => part.text ?? "").join("") : undefined, capabilities: msg.method === "initialize" ? msg.params.clientCapabilities : undefined, envKeys: msg.method === "initialize" ? Object.keys(process.env) : undefined });
    if (msg.method === "initialize") {
      send({ jsonrpc: "2.0", id: msg.id, result: { protocolVersion: 1, authMethods: [], agentCapabilities: { loadSession: true } } });
    } else if (msg.method === "session/new") {
      send({ jsonrpc: "2.0", id: msg.id, result: { sessionId, configOptions: [{ id: "model", name: "Model", category: "model", type: "select", currentValue: "m1", options: [{ value: "m1", name: "m1" }, { value: "openai/gpt-5.1-codex", name: "codex" }] }] } });
    } else if (msg.method === "session/load") {
      sessionId = msg.params.sessionId;
      send({ jsonrpc: "2.0", id: msg.id, result: { configOptions: [{ id: "model", name: "Model", category: "model", type: "select", currentValue: "m1", options: [{ value: "m1", name: "m1" }, { value: "openai/gpt-5.1-codex", name: "codex" }] }] } });
    } else if (msg.method === "session/set_config_option") {
      send({ jsonrpc: "2.0", id: msg.id, result: { configOptions: [] } });
    } else if (msg.method === "session/prompt") {
      pendingPrompt = { id: msg.id };
      const promptText = (msg.params.prompt ?? []).map(part => part.text ?? "").join("");
      log({ type: "prompt", prompt: promptText });
      completePrompt(promptText);
    } else if (msg.method === "session/cancel") {
      log({ type: "cancel" });
      if (pendingPrompt) {
        const { id } = pendingPrompt;
        pendingPrompt = null;
        send({ jsonrpc: "2.0", id, result: { stopReason: "cancelled" } });
        log({ type: "cancelled" });
      }
    } else if (msg.method === "session/close") {
      log({ type: "close" });
      send({ jsonrpc: "2.0", id: msg.id, result: {} });
      process.stdout.write("", () => process.exit(0));
    }
  }
});
`,
	);
	return script;
}

function readEvents(logPath: string): Array<Record<string, unknown>> {
	if (!fs.existsSync(logPath)) return [];
	return fs
		.readFileSync(logPath, "utf8")
		.split("\n")
		.filter(line => line.trim() !== "")
		.map(line => JSON.parse(line) as Record<string, unknown>);
}

// Integration tests spawn real ACP children; their stdio/exit events arrive on
// the platform clock, so condition polling here cannot use fake timers.
function waitFor(predicate: () => boolean, timeoutMs = 2_000): Promise<void> {
	if (predicate()) return Promise.resolve();
	const { promise, resolve, reject } = Promise.withResolvers<void>();
	const started = Date.now();
	const timer = setInterval(() => {
		if (predicate()) {
			clearInterval(timer);
			resolve();
		} else if (Date.now() - started > timeoutMs) {
			clearInterval(timer);
			reject(new Error("Timed out waiting for condition"));
		}
	}, 10);
	return promise;
}

describe("external agents as Vibe/Team workers", () => {
	const cleanups: Array<() => void> = [];
	let manager: AsyncJobManager;
	let ambientLeakBefore: string | undefined;

	beforeEach(() => {
		resetSettingsForTest();
		ambientLeakBefore = process.env.ZETACODE_AMBIENT_LEAK;
		process.env.ZETACODE_AMBIENT_LEAK = "must-not-leak";
		manager = new AsyncJobManager({ onJobComplete: () => {} });
		VibeSessionRegistry.resetGlobalForTests();
	});

	afterEach(async () => {
		await manager.dispose({ timeoutMs: 100 });
		VibeSessionRegistry.resetGlobalForTests();
		for (const cleanup of cleanups.splice(0)) cleanup();
		if (ambientLeakBefore === undefined) delete process.env.ZETACODE_AMBIENT_LEAK;
		else process.env.ZETACODE_AMBIENT_LEAK = ambientLeakBefore;
		resetSettingsForTest();
	});

	function tempDir(prefix: string): string {
		const dir = TempDir.createSync(prefix);
		cleanups.push(() => dir.removeSync());
		return path.resolve(dir.path());
	}

	function parentSession(settings: Settings, cwd: string): ToolSession {
		return {
			cwd,
			settings,
			asyncJobManager: manager,
			getAgentId: () => "Main",
			getSessionId: () => "vibe-ext-parent",
			getSessionFile: () => null,
			getArtifactsDir: () => null,
			taskDepth: 0,
			enableLsp: false,
		} as unknown as ToolSession;
	}

	function externalOptions(script: string, children?: ChildProcess[]): ExternalAgentWorkerOptions {
		return {
			command: process.execPath,
			args: [script],
			detection: {
				env: {},
				platform: process.platform as NodeJS.Platform,
				exists: (candidate: string) => candidate === process.execPath,
			},
			broker: { resolve: async () => undefined },
			restartPolicy: "resume",
			cancelGraceMs: 1_000,
			closeGraceMs: 1_000,
			...(children
				? {
						spawnFn: ((command: string, args: readonly string[], options: never) => {
							const child = spawn(command, [...args], options);
							children.push(child);
							return child;
						}) as typeof spawn,
					}
				: {}),
		};
	}

	it("rejects denied consent and missing binaries before creating a Vibe worker", async () => {
		const dir = tempDir("zeta-vibe-ext-preflight-");
		const logPath = path.join(dir, "events.jsonl");
		const script = writeFakeVibeAcpScript(dir, logPath);
		const settings = Settings.isolated();
		const parent = parentSession(settings, dir);
		await expect(
			VibeSessionRegistry.global().spawn(parent, {
				role: "ext",
				externalAgent: "codex",
				prompt: "hello",
				externalOptions: externalOptions(script),
			}),
		).rejects.toThrow(/consent/);
		expect(VibeSessionRegistry.global().view(VibeSessionRegistry.global().ownerScope(parent))).toHaveLength(0);
		expect(manager.getRunningJobs()).toHaveLength(0);
		expect(readEvents(logPath)).toHaveLength(0);

		authorizeExternalAgentLaunch(settings, "codex", { decision: "always_allow" });
		await expect(
			VibeSessionRegistry.global().spawn(parent, {
				role: "ext-missing",
				externalAgent: "codex",
				prompt: "hello",
				externalOptions: {
					...externalOptions(script),
					command: path.join(dir, "missing-codex-acp"),
					detection: {
						env: {},
						platform: process.platform as NodeJS.Platform,
						exists: () => false,
					},
				},
			}),
		).rejects.toThrow(/not installed|not found/);
		expect(VibeSessionRegistry.global().view(VibeSessionRegistry.global().ownerScope(parent))).toHaveLength(0);
	});

	it("runs a resident external worker through spawn/send/wait/list/kill and shares artifacts", async () => {
		const dir = tempDir("zeta-vibe-ext-run-");
		const logPath = path.join(dir, "events.jsonl");
		const script = writeFakeVibeAcpScript(dir, logPath);
		const settings = Settings.isolated();
		authorizeExternalAgentLaunch(settings, "codex", { decision: "always_allow" });
		const parent = parentSession(settings, dir);
		const registry = VibeSessionRegistry.global();
		const children: ChildProcess[] = [];
		const spawned = await registry.spawn(parent, {
			role: "ext-worker",
			externalAgent: "codex",
			prompt: "first",
			model: "openai/gpt-5.1-codex",
			externalOptions: externalOptions(script, children),
		});
		expect(spawned.externalAgent).toBe("codex");
		const firstJob = manager.getJob(spawned.jobId);
		if (!firstJob) throw new Error("missing external turn job");
		await firstJob.promise;
		expect(firstJob.status, firstJob.errorText ?? firstJob.resultText).toBe("completed");
		const firstText = firstJob.resultText ?? "";
		expect(firstText).toContain("acp:first");
		expect(firstText).toContain(`<artifact kind="output" ref="agent://${spawned.id}" />`);
		expect(firstText).not.toContain("history://");
		expect(firstText).toContain('cli="good"');
		const scope = registry.ownerScope(parent);
		expect(registry.view(scope).find(worker => worker.id === spawned.id)).toMatchObject({
			externalAgent: "codex",
			cli: "good",
			state: "idle",
			model: "openai/gpt-5.1-codex",
		});

		const sent = await registry.send(parent, { session: spawned.id, message: "second" });
		expect(sent.mode).toBe("turn");
		const waited = await registry.wait(parent, { sessions: [spawned.id], timeoutMs: 5_000 });
		expect(waited.settled[0]?.status).toBe("completed");
		expect(waited.settled[0]?.resultText).toContain("acp:second");

		const events = readEvents(logPath);
		expect(events.filter(event => event.type === "method" && event.method === "initialize")).toHaveLength(1);
		expect(events.filter(event => event.type === "method" && event.method === "session/new")).toHaveLength(1);
		expect(events.filter(event => event.type === "method" && event.method === "session/prompt")).toHaveLength(2);
		expect(events.filter(event => event.type === "prompt").map(event => event.prompt)).toEqual(["first", "second"]);
		const initialize = events.find(event => event.type === "method" && event.method === "initialize");
		expect(initialize?.capabilities).toEqual({});
		expect(initialize?.envKeys).not.toContain("ZETACODE_AMBIENT_LEAK");

		const killed = await registry.kill(parent, spawned.id);
		expect(killed).toMatchObject({ id: spawned.id, cancelledTurn: false, externalAgent: "codex" });
		expect(registry.view(scope).find(worker => worker.id === spawned.id)?.state).toBe("dead");
		await waitFor(() => readEvents(logPath).some(event => event.type === "close"));
		await waitFor(() => children.every(child => child.exitCode !== null || child.signalCode !== null));
	});

	it("queues a mid-turn send and drains it automatically into the next turn", async () => {
		const dir = tempDir("zeta-vibe-ext-queue-");
		const logPath = path.join(dir, "events.jsonl");
		const script = writeFakeVibeAcpScript(dir, logPath);
		const settings = Settings.isolated();
		authorizeExternalAgentLaunch(settings, "codex", { decision: "always_allow" });
		const parent = parentSession(settings, dir);
		const registry = VibeSessionRegistry.global();
		const spawned = await registry.spawn(parent, {
			role: "ext-queue",
			externalAgent: "codex",
			prompt: "slow first",
			externalOptions: externalOptions(script),
		});
		const queued = await registry.send(parent, { session: spawned.id, message: "third" });
		expect(queued.mode).toBe("queued");
		const firstJob = manager.getJob(spawned.jobId);
		if (!firstJob) throw new Error("missing first external job");
		await firstJob.promise;
		const waited = await registry.wait(parent, { sessions: [spawned.id], timeoutMs: 5_000 });
		expect(waited.settled[0]?.resultText).toContain("acp:third");
		const events = readEvents(logPath);
		expect(events.filter(event => event.type === "prompt").map(event => event.prompt)).toEqual([
			"slow first",
			"third",
		]);
		await registry.kill(parent, spawned.id);
	});

	it("closes an ephemeral external worker after its accepted turn", async () => {
		const dir = tempDir("zeta-vibe-ext-ephemeral-");
		const logPath = path.join(dir, "events.jsonl");
		const script = writeFakeVibeAcpScript(dir, logPath);
		const settings = Settings.isolated();
		authorizeExternalAgentLaunch(settings, "codex", { decision: "always_allow" });
		const parent = parentSession(settings, dir);
		const registry = VibeSessionRegistry.global();
		const children: ChildProcess[] = [];
		const spawned = await registry.spawn(parent, {
			role: "ext-eph",
			lifecycle: "ephemeral",
			externalAgent: "codex",
			prompt: "short",
			externalOptions: externalOptions(script, children),
		});
		const job = manager.getJob(spawned.jobId);
		if (!job) throw new Error("missing ephemeral external job");
		await job.promise;
		expect(job.status, job.errorText ?? job.resultText).toBe("completed");
		const scope = registry.ownerScope(parent);
		expect(registry.view(scope).find(worker => worker.id === spawned.id)?.state).toBe("dead");
		await waitFor(() => readEvents(logPath).some(event => event.type === "close"));
		await waitFor(() => children.every(child => child.exitCode !== null || child.signalCode !== null));
	});

	it("cancels an in-flight external turn on kill and shuts the child down", async () => {
		const dir = tempDir("zeta-vibe-ext-kill-");
		const logPath = path.join(dir, "events.jsonl");
		const script = writeFakeVibeAcpScript(dir, logPath);
		const settings = Settings.isolated();
		authorizeExternalAgentLaunch(settings, "codex", { decision: "always_allow" });
		const parent = parentSession(settings, dir);
		const registry = VibeSessionRegistry.global();
		const children: ChildProcess[] = [];
		const spawned = await registry.spawn(parent, {
			role: "ext-kill",
			externalAgent: "codex",
			prompt: "slow kill me",
			externalOptions: externalOptions(script, children),
		});
		const job = manager.getJob(spawned.jobId);
		if (!job) throw new Error("missing killable external job");
		await waitFor(() => readEvents(logPath).some(event => event.type === "prompt"));
		const killed = await registry.kill(parent, spawned.id);
		expect(killed.cancelledTurn).toBe(true);
		expect(killed.externalAgent).toBe("codex");
		await Promise.allSettled([job.promise]);
		await waitFor(() => readEvents(logPath).some(event => event.type === "close"));
		await waitFor(() => children.every(child => child.exitCode !== null || child.signalCode !== null));
		expect(
			VibeSessionRegistry.global()
				.view(registry.ownerScope(parent))
				.find(worker => worker.id === spawned.id)?.state,
		).toBe("dead");
	});

	it("honors a Team catalog role's externalAgent and enforces its scope/cwd", async () => {
		const dir = tempDir("zeta-vibe-ext-team-");
		const logPath = path.join(dir, "events.jsonl");
		const script = writeFakeVibeAcpScript(dir, logPath);
		await fs.promises.mkdir(path.join(dir, ".zeta"), { recursive: true });
		await fs.promises.mkdir(path.join(dir, "docs"), { recursive: true });
		await fs.promises.writeFile(
			path.join(dir, ".zeta", "team.json"),
			JSON.stringify({
				schemaVersion: 2,
				kind: "team",
				teamId: "ext-team",
				name: "External Team",
				projects: [
					{
						id: "handbook",
						name: "handbook",
						kind: "dir",
						root: ".",
						inPlace: true,
						modules: [{ id: "docs", paths: ["docs/**"] }],
					},
				],
				roles: [
					{
						id: "writer",
						purpose: "external writer",
						lifecycle: "resident",
						scopes: [{ projectId: "handbook", modules: ["docs"] }],
						write: true,
						externalAgent: "codex",
					},
				],
				policy: {
					defaultLifecycle: "ephemeral",
					maxResidents: 4,
					allowCrossProjectRead: true,
					requireModuleScope: true,
				},
			}),
			"utf8",
		);
		const settings = Settings.isolated();
		authorizeExternalAgentLaunch(settings, "codex", { decision: "always_allow" });
		const parent = parentSession(settings, dir);
		const registry = VibeSessionRegistry.global();
		const spawned = await registry.spawn(parent, {
			role: "writer",
			prompt: "write the docs",
			externalOptions: externalOptions(script),
		});
		expect(spawned.externalAgent).toBe("codex");
		const job = manager.getJob(spawned.jobId);
		if (!job) throw new Error("missing Team external job");
		await job.promise;
		expect(job.status, job.errorText ?? job.resultText).toBe("completed");
		const view = registry.view(registry.ownerScope(parent)).find(worker => worker.id === spawned.id);
		expect(view).toMatchObject({
			externalAgent: "codex",
			projectId: "handbook",
			modules: ["docs"],
		});
		const events = readEvents(logPath);
		const prompt = events.find(event => event.type === "method" && event.method === "session/prompt");
		expect(String(prompt?.prompt)).toContain("Team worker constraints");
		expect(String(prompt?.prompt)).toContain("write the docs");
		await registry.kill(parent, spawned.id);
	});

	it("persists an external worker spawn and rehydrates it for the next turn", async () => {
		const dir = tempDir("zeta-vibe-ext-rehydrate-");
		const logPath = path.join(dir, "events.jsonl");
		const script = writeFakeVibeAcpScript(dir, logPath);
		const settings = Settings.isolated();
		authorizeExternalAgentLaunch(settings, "codex", { decision: "always_allow" });
		const sessionManager = SessionManager.create(dir, path.join(dir, "sessions"));
		cleanups.push(() => void sessionManager.close());
		sessionManager.appendMessage({ role: "user", content: "seed", timestamp: Date.now() });
		await sessionManager.ensureOnDisk();
		await sessionManager.flush();
		const makeParent = (): ToolSession =>
			({
				cwd: dir,
				settings,
				asyncJobManager: manager,
				getAgentId: () => "Main",
				getSessionId: () => sessionManager.getSessionId(),
				getSessionFile: () => sessionManager.getSessionFile() ?? null,
				getArtifactsDir: () => path.join(dir, "artifacts"),
				sessionManager,
				taskDepth: 0,
				enableLsp: false,
			}) as unknown as ToolSession;
		const parent = makeParent();
		const registry = VibeSessionRegistry.global();
		const spawned = await registry.spawn(parent, {
			role: "ext-resident",
			externalAgent: "codex",
			prompt: "before restart",
			externalOptions: externalOptions(script),
		});
		const job = manager.getJob(spawned.jobId);
		if (!job) throw new Error("missing rehydrate external job");
		await job.promise;
		expect(job.status, job.errorText ?? job.resultText).toBe("completed");
		const entries = sessionManager.getEntries();
		const spawnEntry = entries.find(entry => {
			if (entry.type !== "custom" || entry.customType !== "vibe-session-lifecycle") return false;
			const data: unknown = entry.data;
			return (
				typeof data === "object" &&
				data !== null &&
				"action" in data &&
				data.action === "spawn" &&
				"externalAgent" in data &&
				data.externalAgent === "codex"
			);
		});
		expect(spawnEntry).toBeDefined();
		const sessionIdEntry = entries.find(entry => {
			if (entry.type !== "custom" || entry.customType !== "vibe-session-lifecycle") return false;
			const data: unknown = entry.data;
			return (
				typeof data === "object" &&
				data !== null &&
				"action" in data &&
				data.action === "configure" &&
				"externalSessionId" in data &&
				data.externalSessionId === "vibe-sess-1"
			);
		});
		expect(sessionIdEntry).toBeDefined();

		VibeSessionRegistry.resetGlobalForTests();
		const restarted = VibeSessionRegistry.global();
		const restoredCount = await restarted.rehydrate(makeParent());
		expect(restoredCount).toBe(1);
		const scope = restarted.ownerScope(makeParent());
		expect(restarted.view(scope).find(worker => worker.id === spawned.id)).toMatchObject({
			externalAgent: "codex",
			state: "idle",
			identity: { role: "ext-resident", lifecycle: "resident" },
			turns: 1,
		});
		const killed = await restarted.kill(makeParent(), spawned.id);
		expect(killed).toMatchObject({ id: spawned.id, externalAgent: "codex" });
	});

	it("wires vibe_spawn, /team spawn parsing, and Team role parsing to externalAgent", async () => {
		const dir = tempDir("zeta-vibe-ext-tool-");
		const settings = Settings.isolated();
		const parent = parentSession(settings, dir);
		const tool = new VibeSpawnTool(parent);
		await expect(tool.execute("spawn-1", { role: "ext", prompt: "hi" })).rejects.toThrow(
			/requires cli|externalAgent/,
		);
		await expect(tool.execute("spawn-2", { role: "ext", externalAgent: "codex", prompt: "hi" })).rejects.toThrow(
			/consent/,
		);
		await expect(tool.execute("spawn-3", { role: "ext", externalAgent: "orca", prompt: "hi" })).rejects.toThrow(
			/Unknown external agent/,
		);

		const parsed = parseTeamSpawnArgs(["ext", "--external-agent", "codex", "--prompt", "do", "it"]);
		expect(parsed).toMatchObject({ role: "ext", externalAgent: "codex", prompt: "do it" });
		expect(() => parseTeamSpawnArgs(["ext", "--external-agent", "orca"])).toThrow(/Unknown external agent/);

		const role = parseTeamRole({
			id: "external-writer",
			purpose: "external writer",
			lifecycle: "resident",
			scopes: [{ projectId: "handbook", modules: ["docs"] }],
			write: true,
			externalAgent: "codex",
		});
		expect(role.externalAgent).toBe("codex");
		expect(() =>
			parseTeamRole({
				id: "bad-external",
				purpose: "bad",
				lifecycle: "resident",
				scopes: [{ projectId: "handbook", modules: ["docs"] }],
				write: true,
				externalAgent: "orca",
			}),
		).toThrow(/externalAgent/);
	});
});
