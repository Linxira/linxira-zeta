import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { spawn, type ChildProcess } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { resetSettingsForTest, Settings } from "@linxiraos/zeta/config/settings";
import {
	authorizeExternalAgentLaunch,
	ExternalAgentSession,
	type ExternalAgentSessionOptions,
} from "@linxiraos/zeta/external-agents";
import { TempDir } from "@linxiraos/pi-utils";

interface FakeAcpOptions {
	readonly logPath: string;
	readonly authMethods?: readonly { readonly id: string; readonly name: string }[];
	readonly authShouldFail?: boolean;
	readonly requireAuthOnNewSession?: boolean;
	readonly advertiseLoadSession?: boolean;
	readonly delayMs?: number;
	readonly crashAfterFirstPrompt?: boolean;
	readonly crashOnFirstPrompt?: boolean;
	readonly holdPromptUntilCancelCount?: number;
	readonly replyPrefix?: string;
}

function writeFakePersistentAcpScript(dir: string, options: FakeAcpOptions): string {
	const script = path.join(dir, "fake-persistent-acp.mjs");
	fs.writeFileSync(
		script,
		`
import * as fs from "node:fs";
let buffer = "";
let pendingPrompt = null;
let authenticated = false;
let sessionId = "sess-1";
let promptCount = 0;
let cancelCount = 0;
const logPath = ${JSON.stringify(options.logPath)};
const authMethods = ${JSON.stringify(options.authMethods ?? [{ id: "custom-login", name: "Custom" }])};
const authShouldFail = ${JSON.stringify(options.authShouldFail ?? false)};
const requireAuthOnNewSession = ${JSON.stringify(options.requireAuthOnNewSession ?? false)};
const advertiseLoadSession = ${JSON.stringify(options.advertiseLoadSession ?? false)};
const delayMs = ${JSON.stringify(options.delayMs ?? 0)};
const crashAfterFirstPrompt = ${JSON.stringify(options.crashAfterFirstPrompt ?? false)};
const crashOnFirstPrompt = ${JSON.stringify(options.crashOnFirstPrompt ?? false)};
const holdPromptUntilCancelCount = ${JSON.stringify(options.holdPromptUntilCancelCount ?? 0)};
const replyPrefix = ${JSON.stringify(options.replyPrefix ?? "reply:")};
const modelOptions = ["m1", "openai/gpt-5.1-codex"].map(value => ({ value, name: value }));
function log(event) {
  fs.appendFileSync(logPath, JSON.stringify({ pid: process.pid, ...event }) + "\\n");
}
function send(value) { process.stdout.write(JSON.stringify(value) + "\\n"); }
function replyPending(promptText, stopReason) {
  if (!pendingPrompt) return;
  const id = pendingPrompt.id;
  pendingPrompt = null;
  send({ jsonrpc: "2.0", method: "session/update", params: { sessionId, update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: replyPrefix + promptText } } } });
  send({ jsonrpc: "2.0", id, result: { stopReason, usage: { totalTokens: 7, inputTokens: 5, outputTokens: 2 } } });
  log({ type: "prompt-replied", prompt: promptText, stopReason });
  if (crashAfterFirstPrompt && promptCount === 1) {
    setTimeout(() => process.exit(1), 25);
  }
}
function finishPrompt(promptText, cancelled) {
  if (delayMs > 0) {
    setTimeout(() => replyPending(promptText, cancelled ? "cancelled" : "end_turn"), delayMs);
    return;
  }
  replyPending(promptText, cancelled ? "cancelled" : "end_turn");
}
log({ type: "start" });
process.stdin.on("data", chunk => {
  buffer += chunk.toString();
  let newline;
  while ((newline = buffer.indexOf("\\n")) >= 0) {
    const line = buffer.slice(0, newline).trim();
    buffer = buffer.slice(newline + 1);
    if (!line) continue;
    const msg = JSON.parse(line);
    if (!msg.method) continue;
    log({ type: "method", method: msg.method + (msg.params?.methodId ? ":" + msg.params.methodId : ""), cwd: msg.params?.cwd, envKeys: msg.method === "initialize" ? Object.keys(process.env) : undefined, capabilities: msg.method === "initialize" ? msg.params.clientCapabilities : undefined, sessionId: msg.params?.sessionId, prompt: msg.method === "session/prompt" ? (msg.params.prompt ?? []).map(p => p.text ?? "").join("") : undefined });
    if (msg.method === "initialize") {
      send({ jsonrpc: "2.0", id: msg.id, result: { protocolVersion: 1, authMethods, agentCapabilities: advertiseLoadSession ? { loadSession: true } : {} } });
    } else if (msg.method === "authenticate") {
      if (authShouldFail) {
        send({ jsonrpc: "2.0", id: msg.id, error: { code: -32001, message: "bad credentials" } });
      } else {
        authenticated = true;
        send({ jsonrpc: "2.0", id: msg.id, result: {} });
      }
    } else if (msg.method === "session/new") {
      if (requireAuthOnNewSession && !authenticated) {
        send({ jsonrpc: "2.0", id: msg.id, error: { code: -32000, message: "Authentication required" } });
      } else {
        send({ jsonrpc: "2.0", id: msg.id, result: { sessionId, configOptions: [{ id: "model", name: "Model", category: "model", type: "select", currentValue: "m1", options: modelOptions }] } });
      }
    } else if (msg.method === "session/load") {
      if (!advertiseLoadSession) {
        send({ jsonrpc: "2.0", id: msg.id, error: { code: -32601, message: "Method not found" } });
      } else {
        sessionId = msg.params.sessionId;
        send({ jsonrpc: "2.0", id: msg.id, result: { configOptions: [{ id: "model", name: "Model", category: "model", type: "select", currentValue: "m1", options: modelOptions }] } });
      }
    } else if (msg.method === "session/set_config_option") {
      send({ jsonrpc: "2.0", id: msg.id, result: { configOptions: [{ id: "model", name: "Model", category: "model", type: "select", currentValue: msg.params.value, options: modelOptions }] } });
    } else if (msg.method === "session/prompt") {
      promptCount += 1;
      const promptText = (msg.params.prompt ?? []).map(part => part.text ?? "").join("");
      if (crashOnFirstPrompt) {
        process.exit(1);
      }
      if (promptCount <= holdPromptUntilCancelCount) {
        pendingPrompt = { id: msg.id, text: promptText };
      } else {
        pendingPrompt = { id: msg.id, text: promptText };
        log({ type: "prompt-started", prompt: promptText });
        finishPrompt(promptText, false);
      }
    } else if (msg.method === "session/cancel") {
      cancelCount += 1;
      log({ type: "cancel", count: cancelCount });
      if (pendingPrompt) {
        const text = pendingPrompt.text;
        replyPending(text, "cancelled");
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

describe("persistent external ACP session", () => {
	let leakBefore: string | undefined;
	const cleanups: Array<() => void> = [];

	beforeEach(() => {
		resetSettingsForTest();
		leakBefore = process.env.ZETACODE_AMBIENT_LEAK;
		process.env.ZETACODE_AMBIENT_LEAK = "must-not-leak";
	});

	afterEach(() => {
		for (const cleanup of cleanups.splice(0)) cleanup();
		if (leakBefore === undefined) delete process.env.ZETACODE_AMBIENT_LEAK;
		else process.env.ZETACODE_AMBIENT_LEAK = leakBefore;
		resetSettingsForTest();
	});

	function tempDir(prefix: string): string {
		const dir = TempDir.createSync(prefix);
		cleanups.push(() => dir.removeSync());
		return path.resolve(dir.path());
	}

	function sessionOptions(
		dir: string,
		script: string,
		settings: Settings,
		overrides: Partial<ExternalAgentSessionOptions> & {
			readonly children?: ChildProcess[];
		} = {},
	): ExternalAgentSessionOptions {
		const { children, ...rest } = overrides;
		return {
			settings,
			agentId: "codex",
			cwd: dir,
			command: process.execPath,
			args: [script],
			detection: {
				env: {},
				platform: process.platform as NodeJS.Platform,
				exists: candidate => candidate === process.execPath,
			},
			broker: { resolve: async provider => (provider === "openai-codex" ? "sk-private" : undefined) },
			...(children
				? {
						spawnFn: ((command: string, args: readonly string[], options: never) => {
							const child = spawn(command, [...args], options);
							children.push(child);
							return child;
						}) as typeof spawn,
					}
				: {}),
			...rest,
		};
	}

	it("keeps one child/session across prompts, serializes the queue, and isolates the private env", async () => {
		const dir = tempDir("zeta-session-persist-");
		const logPath = path.join(dir, "events.jsonl");
		const script = writeFakePersistentAcpScript(dir, { logPath, delayMs: 40 });
		const settings = Settings.isolated();
		authorizeExternalAgentLaunch(settings, "codex", { decision: "always_allow" });
		const session = new ExternalAgentSession(
			sessionOptions(dir, script, settings, { model: "openai/gpt-5.1-codex" }),
		);
		cleanups.push(() => void session.close());
		try {
			const first = session.prompt("first");
			const second = session.prompt("second");
			const [firstResult, secondResult] = await Promise.all([first, second]);
			expect(firstResult.text).toBe("reply:first");
			expect(secondResult.text).toBe("reply:second");
			expect(firstResult.sessionId).toBe("sess-1");
			expect(secondResult.sessionId).toBe("sess-1");
			expect(firstResult.model).toBe("openai/gpt-5.1-codex");
			expect(firstResult.authMethod).toBe("custom-login");
			expect(firstResult.usage?.totalTokens).toBe(7);
			expect(session.isAlive).toBe(true);
			await waitFor(() => readEvents(logPath).filter(event => event.type === "prompt-replied").length === 2);
			const events = readEvents(logPath);
			expect(events.filter(event => event.type === "method" && event.method === "initialize")).toHaveLength(1);
			expect(events.filter(event => event.type === "method" && event.method === "session/new")).toHaveLength(1);
			const promptStarts = events.filter(event => event.type === "prompt-started");
			expect(promptStarts.map(event => event.prompt)).toEqual(["first", "second"]);
			const replied = events.filter(event => event.type === "prompt-replied");
			expect(replied.map(event => event.prompt)).toEqual(["first", "second"]);
			const initialize = events.find(event => event.type === "method" && event.method === "initialize");
			expect(initialize?.capabilities).toEqual({});
			expect(initialize?.envKeys).not.toContain("ZETACODE_AMBIENT_LEAK");
			expect(initialize?.envKeys).toContain("OPENAI_API_KEY");
			expect(events.some(event => event.type === "method" && event.method === "session/set_config_option")).toBe(
				true,
			);
		} finally {
			await session.close();
		}
	});

	it("cancels through ACP session/cancel and keeps the session usable", async () => {
		const dir = tempDir("zeta-session-cancel-");
		const logPath = path.join(dir, "events.jsonl");
		const script = writeFakePersistentAcpScript(dir, { logPath, holdPromptUntilCancelCount: 1 });
		const settings = Settings.isolated();
		authorizeExternalAgentLaunch(settings, "codex", { decision: "always_allow" });
		const session = new ExternalAgentSession(sessionOptions(dir, script, settings));
		const controller = new AbortController();
		const pending = session.prompt("cancel me", { signal: controller.signal });
		await waitFor(() => readEvents(logPath).some(event => event.method === "session/prompt"));
		controller.abort();
		const cancelled = await pending;
		expect(cancelled.stopReason).toBe("cancelled");
		expect(cancelled.text).toBe("reply:cancel me");
		expect(session.isAlive).toBe(true);
		const after = await session.prompt("after cancel");
		expect(after.stopReason).toBe("end_turn");
		expect(after.text).toBe("reply:after cancel");
		const events = readEvents(logPath);
		expect(events.filter(event => event.type === "cancel")).toHaveLength(1);
		await session.close();
		expect(readEvents(logPath).some(event => event.type === "close")).toBe(true);
	});

	it("rejects a pre-aborted prompt without spawning a child", async () => {
		const dir = tempDir("zeta-session-preabort-");
		const logPath = path.join(dir, "events.jsonl");
		const script = writeFakePersistentAcpScript(dir, { logPath });
		const settings = Settings.isolated();
		authorizeExternalAgentLaunch(settings, "codex", { decision: "always_allow" });
		const children: ChildProcess[] = [];
		const session = new ExternalAgentSession(sessionOptions(dir, script, settings, { children }));
		const controller = new AbortController();
		controller.abort();
		await expect(session.prompt("never", { signal: controller.signal })).rejects.toThrow(/cancelled before start/);
		expect(children).toHaveLength(0);
		expect(readEvents(logPath)).toHaveLength(0);
		await session.close();
	});

	it("resumes through session/load after the child crashes when the agent advertises it", async () => {
		const dir = tempDir("zeta-session-resume-");
		const logPath = path.join(dir, "events.jsonl");
		const script = writeFakePersistentAcpScript(dir, {
			logPath,
			advertiseLoadSession: true,
			crashAfterFirstPrompt: true,
		});
		const settings = Settings.isolated();
		authorizeExternalAgentLaunch(settings, "codex", { decision: "always_allow" });
		const children: ChildProcess[] = [];
		const session = new ExternalAgentSession(
			sessionOptions(dir, script, settings, { children, restartPolicy: "resume" }),
		);
		const first = await session.prompt("before crash");
		expect(first.text).toBe("reply:before crash");
		await waitFor(() => children[0]?.exitCode !== null || children[0]?.signalCode !== null);
		expect(session.isAlive).toBe(false);
		const second = await session.prompt("after crash");
		expect(second.text).toBe("reply:after crash");
		expect(second.sessionId).toBe("sess-1");
		expect(second.resumed).toBe(true);
		expect(children).toHaveLength(2);
		const events = readEvents(logPath);
		expect(events.filter(event => event.type === "method" && event.method === "session/load")).toHaveLength(1);
		await session.close();
		await waitFor(() => children.every(child => child.exitCode !== null || child.signalCode !== null));
	});

	it("loads an explicit resumeSessionId when supported and falls back fresh when configured", async () => {
		const dir = tempDir("zeta-session-explicit-resume-");
		const logPath = path.join(dir, "events.jsonl");
		const script = writeFakePersistentAcpScript(dir, { logPath, advertiseLoadSession: true });
		const settings = Settings.isolated();
		authorizeExternalAgentLaunch(settings, "codex", { decision: "always_allow" });
		const resumeSession = new ExternalAgentSession(
			sessionOptions(dir, script, settings, { resumeSessionId: "existing-sess", restartPolicy: "fresh" }),
		);
		const resumed = await resumeSession.prompt("continue");
		expect(resumed.sessionId).toBe("existing-sess");
		expect(resumed.resumed).toBe(true);
		const resumeEvents = readEvents(logPath);
		expect(
			resumeEvents.some(
				event => event.type === "method" && event.method === "session/load" && event.sessionId === "existing-sess",
			),
		).toBe(true);
		expect(resumeEvents.some(event => event.type === "method" && event.method === "session/new")).toBe(false);
		await resumeSession.close();

		const fallbackLogPath = path.join(dir, "fallback-events.jsonl");
		const fallbackScript = writeFakePersistentAcpScript(dir, {
			logPath: fallbackLogPath,
			advertiseLoadSession: false,
		});
		const freshSession = new ExternalAgentSession(
			sessionOptions(dir, fallbackScript, settings, { resumeSessionId: "existing-sess", restartPolicy: "fresh" }),
		);
		const fresh = await freshSession.prompt("fresh");
		expect(fresh.sessionId).toBe("sess-1");
		expect(fresh.resumed).toBe(false);
		const fallbackEvents = readEvents(fallbackLogPath);
		expect(fallbackEvents.some(event => event.type === "method" && event.method === "session/load")).toBe(false);
		expect(fallbackEvents.some(event => event.type === "method" && event.method === "session/new")).toBe(true);
		await freshSession.close();
	});

	it("fails safely when a crash cannot be resumed, and restarts fresh when configured", async () => {
		const dir = tempDir("zeta-session-crash-");
		const logPath = path.join(dir, "events.jsonl");
		const script = writeFakePersistentAcpScript(dir, {
			logPath,
			advertiseLoadSession: false,
			crashAfterFirstPrompt: true,
		});
		const settings = Settings.isolated();
		authorizeExternalAgentLaunch(settings, "codex", { decision: "always_allow" });
		const children: ChildProcess[] = [];
		const resumeSession = new ExternalAgentSession(
			sessionOptions(dir, script, settings, { children, restartPolicy: "resume", cancelGraceMs: 500 }),
		);
		expect((await resumeSession.prompt("one")).text).toBe("reply:one");
		await waitFor(() => children[0]?.exitCode !== null || children[0]?.signalCode !== null);
		await expect(resumeSession.prompt("two")).rejects.toThrow(/does not advertise session\/load/);
		expect(resumeSession.canContinue).toBe(false);
		await resumeSession.close();

		const freshLogPath = path.join(dir, "fresh-events.jsonl");
		const freshScript = writeFakePersistentAcpScript(dir, {
			logPath: freshLogPath,
			advertiseLoadSession: false,
			crashAfterFirstPrompt: true,
		});
		const freshChildren: ChildProcess[] = [];
		const freshSession = new ExternalAgentSession(
			sessionOptions(dir, freshScript, settings, { children: freshChildren, restartPolicy: "fresh" }),
		);
		expect((await freshSession.prompt("one")).text).toBe("reply:one");
		await waitFor(() => freshChildren[0]?.exitCode !== null || freshChildren[0]?.signalCode !== null);
		expect((await freshSession.prompt("two")).text).toBe("reply:two");
		const freshEvents = readEvents(freshLogPath);
		expect(freshEvents.filter(event => event.type === "method" && event.method === "session/new")).toHaveLength(2);
		expect(freshEvents.filter(event => event.type === "method" && event.method === "session/load")).toHaveLength(0);
		await freshSession.close();
		await waitFor(() => freshChildren.every(child => child.exitCode !== null || child.signalCode !== null));
	});

	it("surfaces denied consent, missing binary, auth failure, and child crash without leaking a live child", async () => {
		const dir = tempDir("zeta-session-failures-");
		const settings = Settings.isolated();
		const script = writeFakePersistentAcpScript(dir, { logPath: path.join(dir, "events.jsonl") });
		const children: ChildProcess[] = [];

		const denied = new ExternalAgentSession(sessionOptions(dir, script, settings, { children }));
		await expect(denied.prompt("nope")).rejects.toThrow(/consent/);
		expect(children).toHaveLength(0);
		await denied.close();

		authorizeExternalAgentLaunch(settings, "codex", { decision: "always_allow" });
		const missing = new ExternalAgentSession(
			sessionOptions(dir, script, settings, {
				children,
				command: path.join(dir, "missing-codex-acp"),
				detection: {
					env: {},
					platform: process.platform as NodeJS.Platform,
					exists: () => false,
				},
			}),
		);
		await expect(missing.prompt("nope")).rejects.toThrow(/not installed|not found/);
		expect(children).toHaveLength(0);
		await missing.close();

		const authLog = path.join(dir, "auth-events.jsonl");
		const authScript = writeFakePersistentAcpScript(dir, {
			logPath: authLog,
			authMethods: [{ id: "custom-login", name: "Custom" }],
			authShouldFail: true,
		});
		const authSession = new ExternalAgentSession(sessionOptions(dir, authScript, settings, { children }));
		await expect(authSession.prompt("auth")).rejects.toThrow(/bad credentials/);
		expect(authSession.isAlive).toBe(false);
		await waitFor(() => children.every(child => child.exitCode !== null || child.signalCode !== null));
		await authSession.close();

		const crashLog = path.join(dir, "crash-events.jsonl");
		const crashScript = writeFakePersistentAcpScript(dir, { logPath: crashLog, crashOnFirstPrompt: true });
		const crashSession = new ExternalAgentSession(
			sessionOptions(dir, crashScript, settings, { children, restartPolicy: "fail", cancelGraceMs: 250 }),
		);
		await expect(crashSession.prompt("crash")).rejects.toThrow(/exited unexpectedly|ACP run failed/);
		expect(crashSession.isAlive).toBe(false);
		await waitFor(() => children.every(child => child.exitCode !== null || child.signalCode !== null));
		await expect(crashSession.prompt("again")).rejects.toThrow(/will not restart|unrecoverable|failed/);
		await crashSession.close();
		for (const child of children) {
			expect(child.exitCode !== null || child.signalCode !== null).toBe(true);
		}
	});

	it("rejects queued prompts after close and makes close idempotent", async () => {
		const dir = tempDir("zeta-session-close-");
		const logPath = path.join(dir, "events.jsonl");
		const script = writeFakePersistentAcpScript(dir, { logPath, holdPromptUntilCancelCount: 1 });
		const settings = Settings.isolated();
		authorizeExternalAgentLaunch(settings, "codex", { decision: "always_allow" });
		const session = new ExternalAgentSession(sessionOptions(dir, script, settings));
		const running = session.prompt("hold").then(
			result => ({ ok: true as const, result }),
			(error: unknown) => ({ ok: false as const, error }),
		);
		const queued = session.prompt("queued").then(
			result => ({ ok: true as const, result }),
			(error: unknown) => ({ ok: false as const, error }),
		);
		await waitFor(() => readEvents(logPath).some(event => event.method === "session/prompt"));
		await session.close();
		await session.close();
		const runningOutcome = await running;
		if (runningOutcome.ok) expect(runningOutcome.result.stopReason).toBe("cancelled");
		else
			expect(
				runningOutcome.error instanceof Error ? runningOutcome.error.message : String(runningOutcome.error),
			).toMatch(/cancelled|closed/);
		const queuedOutcome = await queued;
		expect(queuedOutcome.ok).toBe(false);
		if (!queuedOutcome.ok) {
			expect(
				queuedOutcome.error instanceof Error ? queuedOutcome.error.message : String(queuedOutcome.error),
			).toMatch(/closed/);
		}
		expect(session.state).toBe("closed");
		await expect(session.prompt("after close")).rejects.toThrow(/closed/);
	});
});
