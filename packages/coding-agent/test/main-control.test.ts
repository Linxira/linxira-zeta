/**
 * ADR-0226 controlled mode commands (`control_main`):
 * - explicit per-call user approval for Vibe / Team / exit;
 * - denial, no-UI, busy and target-conflict structured failures;
 * - target-side allowlist + own mode controller + audit;
 * - ordinary `mode` tool still refuses vibe self-entry.
 */
import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import type { AgentMessage } from "@linxiraos/pi-agent-core";
import type { AgentToolContext } from "@linxiraos/pi-agent-core";
import { Settings } from "@linxiraos/zeta/config/settings";
import { IrcBus } from "../src/irc/bus";
import type { IrcMessage } from "../src/irc/irc-types";
import {
	attachMainDelegationTarget,
	callerFromAgent,
	MainDelegationService,
	type MainDelegationTargetSession,
	type MainDelegationWakeObserver,
} from "../src/main-delegation/runtime";
import {
	MAIN_DELEGATION_METADATA_KEY,
	MAIN_DELEGATION_VERSION,
	type MainAssignmentMetadata,
	type MainDelegationResultEnvelope,
} from "../src/main-delegation/types";
import { setMeshNode } from "../src/mesh/global";
import { AgentLifecycleManager } from "../src/registry/agent-lifecycle";
import { AgentRegistry } from "../src/registry/agent-registry";
import type { AgentSessionEvent } from "../src/session/agent-session-events";
import { ControlMainTool } from "../src/tools/control-main";
import { ModeTool } from "../src/tools/mode";
import type { ToolSession } from "../src/tools/registry";
import { ToolError } from "../src/tools/tool-errors";

class FakeModeSession implements MainDelegationTargetSession {
	readonly agentId: string;
	readonly sessionId: string;
	readonly sessionFile: string;
	cwd = "/tmp/team-project";
	isStreaming = false;
	isBusyForSnapshot = false;
	plan = false;
	goal = false;
	vibe = false;
	team = false;
	enterModeError: Error | undefined;
	exitModeError: Error | undefined;
	readonly audit: Array<{ customType: string; data: unknown }> = [];
	readonly delivered: IrcMessage[] = [];
	readonly #listeners: Array<(event: AgentSessionEvent) => void> = [];
	#wakeObserver: MainDelegationWakeObserver | undefined;
	#interceptor: ((msg: IrcMessage) => boolean | Promise<boolean>) | undefined;
	wakeCalls = 0;

	constructor(agentId: string, sessionId = `session-${agentId}`) {
		this.agentId = agentId;
		this.sessionId = sessionId;
		this.sessionFile = `/tmp/${sessionId}.jsonl`;
	}

	readonly sessionManager = {
		getSessionId: (): string => this.sessionId,
		getSessionFile: (): string => this.sessionFile,
		getCwd: (): string => this.cwd,
		appendCustomEntry: (customType: string, data?: unknown): string => {
			this.audit.push({ customType, data });
			return `entry-${this.audit.length}`;
		},
	};

	getAgentId(): string {
		return this.agentId;
	}

	getPlanModeState(): { enabled: boolean } | undefined {
		return this.plan ? { enabled: true } : undefined;
	}

	getGoalModeState(): { enabled: boolean } | undefined {
		return this.goal ? { enabled: true } : undefined;
	}

	getVibeModeState(): { enabled: boolean } | undefined {
		return this.vibe ? { enabled: true } : undefined;
	}

	getTeamModeState(): { enabled: boolean } | undefined {
		return this.team ? { enabled: true } : undefined;
	}

	async enterMode(mode: "plan" | "goal" | "vibe" | "team"): Promise<void> {
		if (this.enterModeError) throw this.enterModeError;
		if (mode === "vibe") {
			if (this.team) throw new Error("Exit Team mode first.");
			if (this.plan) throw new Error("Exit plan mode first.");
			if (this.goal) throw new Error("Exit goal mode first.");
			this.vibe = true;
		}
		if (mode === "team") {
			if (this.plan) throw new Error("Exit plan mode first.");
			if (this.goal) throw new Error("Exit goal mode first.");
			if (this.vibe) throw new Error("Exit Vibe mode first.");
			this.team = true;
		}
	}

	async exitMode(mode: "plan" | "goal" | "vibe" | "team"): Promise<void> {
		if (this.exitModeError) throw this.exitModeError;
		if (mode === "vibe") this.vibe = false;
		if (mode === "team") this.team = false;
	}

	addIrcWakeTurnObserver(observer: MainDelegationWakeObserver): () => void {
		this.#wakeObserver = observer;
		return () => {
			if (this.#wakeObserver === observer) this.#wakeObserver = undefined;
		};
	}

	setIrcMessageInterceptor(interceptor: ((msg: IrcMessage) => boolean | Promise<boolean>) | undefined): void {
		this.#interceptor = interceptor;
	}

	subscribe(listener: (event: AgentSessionEvent) => void): () => void {
		this.#listeners.push(listener);
		return () => {
			const index = this.#listeners.indexOf(listener);
			if (index >= 0) this.#listeners.splice(index, 1);
		};
	}

	async deliverIrcMessage(msg: IrcMessage): Promise<"injected" | "woken"> {
		this.delivered.push(msg);
		if (this.#interceptor && (await this.#interceptor(msg))) return "injected";
		this.wakeCalls++;
		const record = {
			role: "custom",
			customType: "irc:incoming",
			content: "message",
			details: { id: msg.id, from: msg.from, message: msg.body, metadata: msg.metadata },
		};
		const finish = this.#wakeObserver?.([record as unknown as AgentMessage]);
		const text = { role: "assistant", content: [{ type: "text", text: "Done." }] };
		for (const listener of Array.from(this.#listeners)) {
			listener({ type: "turn_end", message: text } as unknown as AgentSessionEvent);
		}
		await finish?.();
		return "woken";
	}
}

function toolSession(
	agent: { agentId: string; sessionId: string; cwd: string; sessionFile: string },
	audit: Array<{ customType: string; data: unknown }>,
	extra: Partial<ToolSession> = {},
): ToolSession {
	return {
		cwd: agent.cwd,
		hasUI: true,
		settings: Settings.isolated(),
		getSessionFile: () => agent.sessionFile,
		getSessionSpawns: () => "*",
		getSessionId: () => agent.sessionId,
		getAgentId: () => agent.agentId,
		sessionManager: {
			appendCustomEntry: (customType: string, data?: unknown) => {
				audit.push({ customType, data });
				return `entry-${audit.length}`;
			},
		} as unknown as ToolSession["sessionManager"],
		...extra,
	};
}

function uiContext(
	choice: string | undefined,
	calls: Array<{ title: string; options: readonly string[] }>,
): AgentToolContext {
	return {
		hasUI: true,
		ui: {
			async select(title: string, options: readonly string[]) {
				calls.push({ title, options });
				return choice;
			},
		},
	} as unknown as AgentToolContext;
}

function controlAudit(entries: Array<{ customType: string; data: unknown }>): Array<Record<string, unknown>> {
	return entries
		.filter(entry => entry.customType === "main-control-audit")
		.map(entry => entry.data as Record<string, unknown>);
}

function assignmentMeta(overrides: Partial<MainAssignmentMetadata> = {}): MainAssignmentMetadata {
	return {
		version: MAIN_DELEGATION_VERSION,
		recordType: "assignment",
		assignmentId: "control-manual",
		kind: "control",
		from: { agentId: "CoordMain" },
		to: { agentId: "WorkerMain" },
		chain: ["CoordMain"],
		depth: 1,
		maxDepth: 4,
		createdAt: Date.now(),
		timeoutMs: 1_000,
		transport: "irc",
		command: "mode.enter:vibe",
		...overrides,
	};
}

describe("controlled mode commands (control_main)", () => {
	let service: MainDelegationService;
	let coordinator: FakeModeSession;
	let worker: FakeModeSession;
	let coordinatorAudit: Array<{ customType: string; data: unknown }>;

	beforeEach(() => {
		AgentRegistry.resetGlobalForTests();
		AgentLifecycleManager.resetGlobalForTests();
		IrcBus.resetGlobalForTests();
		MainDelegationService.resetGlobalForTests();
		setMeshNode(undefined);
		service = MainDelegationService.global();
		coordinator = new FakeModeSession("CoordMain", "session-coord");
		worker = new FakeModeSession("WorkerMain", "session-worker");
		coordinatorAudit = [];
		AgentRegistry.global().register({
			id: "CoordMain",
			displayName: "Coord",
			kind: "main",
			status: "idle",
			session: coordinator as unknown as never,
		});
		AgentRegistry.global().register({
			id: "WorkerMain",
			displayName: "Worker",
			kind: "main",
			status: "idle",
			session: worker as unknown as never,
		});
		attachMainDelegationTarget(worker, {
			agentId: "WorkerMain",
			sessionId: worker.sessionId,
			sessionFile: worker.sessionFile,
		});
	});

	afterEach(() => {
		service.dispose();
		MainDelegationService.resetGlobalForTests();
		AgentRegistry.resetGlobalForTests();
		IrcBus.resetGlobalForTests();
		setMeshNode(undefined);
	});

	function tool(): ControlMainTool {
		return new ControlMainTool(
			toolSession(coordinator, coordinatorAudit, {
				getAgentId: () => coordinator.agentId,
				getSessionId: () => coordinator.sessionId,
			}),
			service,
		);
	}

	it("applies user-approved mode.enter:vibe through the target mode controller and audits both sides", async () => {
		const prompts: Array<{ title: string; options: readonly string[] }> = [];
		const result = await tool().execute(
			"call-1",
			{ target: "WorkerMain", command: "mode.enter:vibe", reason: "run workers" },
			undefined,
			undefined,
			uiContext("Allow once", prompts),
		);
		expect(prompts).toHaveLength(1);
		expect(prompts[0]!.options).toEqual(["Allow once", "Deny"]);
		expect(prompts[0]!.title).toContain("From: CoordMain");
		expect(prompts[0]!.title).toContain("To: WorkerMain");
		expect(prompts[0]!.title).toContain("Command: mode.enter:vibe");
		expect(prompts[0]!.title).toContain("Reason: run workers");
		expect(result.isError).toBeUndefined();
		expect(result.details).toMatchObject({
			op: "control_main",
			command: "mode.enter:vibe",
			status: "completed",
			result: { ok: true, changed: true, mode: "vibe" },
		});
		expect(worker.vibe).toBe(true);
		expect(worker.team).toBe(false);
		// Target executed out-of-band: no model wake turn was started.
		expect(worker.wakeCalls).toBe(0);
		const targetAudit = controlAudit(worker.audit);
		expect(targetAudit).toHaveLength(1);
		expect(targetAudit[0]).toMatchObject({
			phase: "result",
			command: "mode.enter:vibe",
			actor: { agentId: "CoordMain" },
			target: { agentId: "WorkerMain" },
			result: { ok: true, mode: "vibe" },
		});
		const coordAudit = controlAudit(coordinatorAudit);
		expect(coordAudit.map(entry => entry.phase)).toEqual(["decision", "result"]);
		expect(coordAudit[0]).toMatchObject({ decision: "allow-once", command: "mode.enter:vibe" });
		expect(coordAudit[1]).toMatchObject({ command: "mode.enter:vibe", result: { ok: true } });
	});

	it("applies mode.enter:team and mode.exit back to Coding", async () => {
		const prompts: Array<{ title: string; options: readonly string[] }> = [];
		const entered = await tool().execute(
			"call-1",
			{ target: "WorkerMain", command: "mode.enter:team" },
			undefined,
			undefined,
			uiContext("Allow once", prompts),
		);
		expect(entered.isError).toBeUndefined();
		expect(worker.team).toBe(true);
		expect(entered.details?.result).toMatchObject({ ok: true, changed: true, mode: "team" });

		const exited = await tool().execute(
			"call-2",
			{ target: "WorkerMain", command: "mode.exit" },
			undefined,
			undefined,
			uiContext("Allow once", prompts),
		);
		expect(exited.isError).toBeUndefined();
		expect(worker.team).toBe(false);
		expect(exited.details?.result).toMatchObject({ ok: true, changed: true, mode: "coding" });
	});

	it("returns structured conflict failures and leaves the target unchanged", async () => {
		worker.vibe = true;
		const prompts: Array<{ title: string; options: readonly string[] }> = [];
		const result = await tool().execute(
			"call-1",
			{ target: "WorkerMain", command: "mode.enter:team" },
			undefined,
			undefined,
			uiContext("Allow once", prompts),
		);
		expect(result.isError).toBe(true);
		expect(result.details?.result).toMatchObject({
			ok: false,
			code: "conflict",
			message: "Exit Vibe mode first.",
		});
		expect(worker.team).toBe(false);
		expect(worker.vibe).toBe(true);

		// Plan/Goal block mode.exit: only the user may end them.
		worker.vibe = false;
		worker.plan = true;
		const exitPlan = await tool().execute(
			"call-2",
			{ target: "WorkerMain", command: "mode.exit" },
			undefined,
			undefined,
			uiContext("Allow once", prompts),
		);
		expect(exitPlan.isError).toBe(true);
		expect(exitPlan.details?.result).toMatchObject({ ok: false, code: "conflict" });
		expect(worker.plan).toBe(true);
	});

	it("surfaces target-side mode-controller errors as structured failures", async () => {
		worker.enterModeError = new Error("Team scope was taken over by another live session.");
		const prompts: Array<{ title: string; options: readonly string[] }> = [];
		const result = await tool().execute(
			"call-1",
			{ target: "WorkerMain", command: "mode.enter:team" },
			undefined,
			undefined,
			uiContext("Allow once", prompts),
		);
		expect(result.isError).toBe(true);
		expect(result.details?.result).toMatchObject({
			ok: false,
			code: "conflict",
			message: "Team scope was taken over by another live session.",
		});
		expect(worker.team).toBe(false);
	});

	it("reports busy targets as structured failures", async () => {
		worker.isBusyForSnapshot = true;
		const prompts: Array<{ title: string; options: readonly string[] }> = [];
		const result = await tool().execute(
			"call-1",
			{ target: "WorkerMain", command: "mode.enter:vibe" },
			undefined,
			undefined,
			uiContext("Allow once", prompts),
		);
		expect(result.isError).toBe(true);
		expect(result.details?.result).toMatchObject({ ok: false, code: "busy" });
		expect(worker.vibe).toBe(false);
	});

	it("denies without sending or changing the target and records the denial", async () => {
		const prompts: Array<{ title: string; options: readonly string[] }> = [];
		await expect(
			tool().execute(
				"call-1",
				{ target: "WorkerMain", command: "mode.enter:vibe" },
				undefined,
				undefined,
				uiContext("Deny", prompts),
			),
		).rejects.toBeInstanceOf(ToolError);
		expect(worker.vibe).toBe(false);
		expect(worker.delivered).toEqual([]);
		expect(controlAudit(coordinatorAudit)).toMatchObject([{ phase: "decision", decision: "deny" }]);
	});

	it("refuses a headless session before any command is sent", async () => {
		const headless = new ControlMainTool(toolSession(coordinator, coordinatorAudit, { hasUI: false }), service);
		await expect(
			headless.execute("call-1", { target: "WorkerMain", command: "mode.enter:vibe" }, undefined, undefined, {
				hasUI: false,
			} as unknown as AgentToolContext),
		).rejects.toThrow("no UI");
		expect(worker.vibe).toBe(false);
		expect(worker.delivered).toEqual([]);
		expect(controlAudit(coordinatorAudit)).toMatchObject([{ phase: "decision", decision: "no-ui" }]);
	});

	it("enforces the allowlist at the coordinator and at the target interceptor", async () => {
		const caller = callerFromAgent("CoordMain", coordinator.sessionId);
		await expect(
			service.runControl({
				caller,
				target: "WorkerMain",
				command: "mode.enter:goal" as never,
			}),
		).rejects.toThrow("not allowlisted");

		// A forged metadata command reaching the target directly is refused there too.
		await worker.deliverIrcMessage({
			id: "manual-forged",
			from: "CoordMain",
			to: "WorkerMain",
			body: "forged",
			ts: Date.now(),
			metadata: {
				[MAIN_DELEGATION_METADATA_KEY]: assignmentMeta({ command: "mode.enter:goal" as never }),
			},
		});
		expect(worker.wakeCalls).toBe(0);
		expect(worker.goal).toBe(false);
		const envelope = coordinator.delivered
			.map(msg => msg.metadata?.[MAIN_DELEGATION_METADATA_KEY] as MainDelegationResultEnvelope | undefined)
			.find(record => record?.recordType === "result");
		expect(envelope?.status).toBe("failed");
		expect(envelope?.control).toMatchObject({ ok: false, code: "unsupported_command" });
	});

	it("keeps the ordinary mode tool restricted: agents still cannot enter vibe", async () => {
		const modeTool = new ModeTool(
			toolSession(coordinator, coordinatorAudit, {
				consumePlanModeConsent: () => false,
				getLastUserPromptText: () => undefined,
			}),
		);
		await expect(modeTool.execute("call-1", { op: "enter", mode: "vibe" })).rejects.toThrow(
			"You cannot enter vibe mode on your own",
		);
	});
});
