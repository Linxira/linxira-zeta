/**
 * ADR-0226 task-level main delegation:
 * - sync result + artifact correlation, structured output;
 * - ordinary target turns never auto-report;
 * - async completion through AsyncJobManager;
 * - timeout / cancel / same-target busy;
 * - self/subagent/advisor/offline/ambiguous errors;
 * - loop and depth prevention;
 * - traditional task/agent:// surfaces untouched.
 */
import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { scheduler } from "node:timers/promises";
import type { AgentMessage } from "@linxiraos/pi-agent-core";
import { AsyncJobManager } from "../src/async/job-manager";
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
	formatAssignmentBody,
	MAIN_DELEGATION_METADATA_KEY,
	MAIN_DELEGATION_RESULT_ID_KEY,
	MAIN_DELEGATION_VERSION,
	type MainAssignmentMetadata,
	type MainDelegationResultEnvelope,
} from "../src/main-delegation/types";
import { setMeshNode } from "../src/mesh/global";
import type { MeshNode } from "../src/mesh/mesh-node";
import { AgentLifecycleManager } from "../src/registry/agent-lifecycle";
import { AgentRegistry } from "../src/registry/agent-registry";
import type { AgentSessionEvent } from "../src/session/agent-session-events";
import { Settings } from "../src/config/settings";
import { DelegateMainTool } from "../src/tools/delegate-main";
import type { ToolSession } from "../src/tools/registry";

type WakeFinish = ((error?: unknown) => void | Promise<void>) | undefined;

class FakeSession implements MainDelegationTargetSession {
	readonly agentId: string;
	readonly sessionId: string;
	readonly sessionFile: string;
	cwd = "/tmp/work";
	isStreaming = false;
	isBusyForSnapshot = false;
	plan = false;
	goal = false;
	vibe = false;
	team = false;
	replyText = "Done.";
	autoReply = true;
	pendingReply: PromiseWithResolvers<string> | undefined;
	enterModeError: Error | undefined;
	exitModeError: Error | undefined;
	readonly audit: Array<{ customType: string; data: unknown }> = [];
	readonly delivered: IrcMessage[] = [];
	readonly #listeners: Array<(event: AgentSessionEvent) => void> = [];
	readonly #turns: Promise<void>[] = [];
	#wakeObserver: MainDelegationWakeObserver | undefined;
	#interceptor: ((msg: IrcMessage) => boolean | Promise<boolean>) | undefined;
	onTurn: ((msg: IrcMessage) => Promise<void> | void) | undefined;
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

	emitTurnEnd(text: string): void {
		const message = { role: "assistant", content: [{ type: "text", text }] };
		for (const listener of Array.from(this.#listeners)) {
			listener({ type: "turn_end", message } as unknown as AgentSessionEvent);
		}
	}

	async deliverIrcMessage(msg: IrcMessage): Promise<"injected" | "woken"> {
		this.delivered.push(msg);
		if (this.#interceptor && (await this.#interceptor(msg))) return "injected";
		this.wakeCalls++;
		const record = {
			role: "custom",
			customType: "irc:incoming",
			content: "assignment",
			details: { id: msg.id, from: msg.from, message: msg.body, metadata: msg.metadata },
		};
		const finish = this.#wakeObserver?.([record as unknown as AgentMessage]);
		const turn = (async () => {
			if (this.onTurn) await this.onTurn(msg);
			if (!this.autoReply) return;
			const text = this.pendingReply ? await this.pendingReply.promise : this.replyText;
			if (text !== undefined) this.emitTurnEnd(text);
			await finish?.();
		})();
		this.#turns.push(turn);
		return "woken";
	}

	/** Start a wake turn directly with crafted assignment metadata (tests target-side admission). */
	startWake(meta: MainAssignmentMetadata): WakeFinish {
		this.wakeCalls++;
		const record = {
			role: "custom",
			customType: "irc:incoming",
			content: "assignment",
			details: {
				id: "manual",
				from: meta.from.agentId,
				message: meta.task ?? "",
				metadata: { [MAIN_DELEGATION_METADATA_KEY]: meta },
			},
		};
		return this.#wakeObserver?.([record as unknown as AgentMessage]);
	}

	async settle(): Promise<void> {
		while (this.#turns.length > 0) {
			const batch = this.#turns.splice(0);
			await Promise.all(batch);
			await Promise.resolve();
		}
	}
}

async function waitFor(predicate: () => boolean, timeoutMs = 1_000): Promise<void> {
	const deadline = Date.now() + timeoutMs;
	while (!predicate()) {
		if (Date.now() >= deadline) throw new Error("Timed out waiting for condition");
		await scheduler.yield();
	}
}

function toolSession(session: FakeSession, extra: Partial<ToolSession> = {}): ToolSession {
	return {
		cwd: session.cwd,
		hasUI: true,
		settings: Settings.isolated(),
		getSessionFile: () => session.sessionFile,
		getSessionSpawns: () => "*",
		getSessionId: () => session.sessionId,
		getAgentId: () => session.agentId,
		...extra,
	};
}

function assignmentMeta(overrides: Partial<MainAssignmentMetadata> = {}): MainAssignmentMetadata {
	return {
		version: MAIN_DELEGATION_VERSION,
		recordType: "assignment",
		assignmentId: "assign-manual",
		kind: "task",
		from: { agentId: "CoordMain" },
		to: { agentId: "WorkerMain" },
		chain: ["CoordMain"],
		depth: 1,
		maxDepth: 4,
		createdAt: Date.now(),
		timeoutMs: 1_000,
		transport: "irc",
		task: "Do work",
		...overrides,
	};
}

function resultEnvelopeFrom(msg: IrcMessage): MainDelegationResultEnvelope | undefined {
	const raw = msg.metadata?.[MAIN_DELEGATION_METADATA_KEY];
	if (!raw || typeof raw !== "object") return undefined;
	const record = raw as Partial<MainDelegationResultEnvelope>;
	return record.recordType === "result" ? (record as MainDelegationResultEnvelope) : undefined;
}

describe("main delegation (delegate_main)", () => {
	let service: MainDelegationService;
	let coordinator: FakeSession;
	let worker: FakeSession;

	beforeEach(() => {
		AgentRegistry.resetGlobalForTests();
		AgentLifecycleManager.resetGlobalForTests();
		IrcBus.resetGlobalForTests();
		MainDelegationService.resetGlobalForTests();
		setMeshNode(undefined);
		service = MainDelegationService.global();
		coordinator = new FakeSession("CoordMain", "session-coord");
		worker = new FakeSession("WorkerMain", "session-worker");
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

	afterEach(async () => {
		await worker.settle();
		await coordinator.settle();
		service.dispose();
		MainDelegationService.resetGlobalForTests();
		AgentRegistry.resetGlobalForTests();
		IrcBus.resetGlobalForTests();
		setMeshNode(undefined);
	});

	it("returns a correlated sync result with structured fields and an artifact reference", async () => {
		worker.replyText = 'The answer is 42.\n```json\n{"answer": 42, "ok": true}\n```';
		const caller = callerFromAgent("CoordMain", coordinator.sessionId);
		const outcome = await service.delegateTask({
			caller,
			target: "WorkerMain",
			task: "Compute the answer.",
			mode: "sync",
		});
		expect(outcome.mode).toBe("sync");
		if (outcome.mode !== "sync") throw new Error("expected sync");
		const envelope = outcome.envelope;
		expect(envelope.status).toBe("completed");
		expect(envelope.kind).toBe("task");
		expect(envelope.summary).toContain("The answer is 42.");
		expect(envelope.structured).toEqual({ answer: 42, ok: true });
		expect(envelope.artifact).toMatchObject({
			agentId: "WorkerMain",
			sessionId: worker.sessionId,
			sessionFile: worker.sessionFile,
			historyUrl: `history://${worker.sessionId}`,
		});
		expect(envelope.assignmentId.length).toBeGreaterThan(0);
		// The assignment message carried the id + chain metadata and the task body.
		const delivered = worker.delivered[0]!;
		const meta = delivered.metadata?.[MAIN_DELEGATION_METADATA_KEY] as MainAssignmentMetadata;
		expect(meta.assignmentId).toBe(envelope.assignmentId);
		expect(meta.chain).toEqual(["CoordMain"]);
		expect(meta.depth).toBe(1);
		expect(delivered.body).toContain("Compute the answer.");
		expect(delivered.body).toContain(envelope.assignmentId);
		// The result was consumed by the caller's waiter, never injected into its transcript.
		expect(coordinator.delivered).toEqual([]);
	});

	it("does not report ordinary target turns and ignores non-assignment wake records", async () => {
		worker.emitTurnEnd("ordinary user answer");
		await worker.settle();
		expect(coordinator.delivered).toEqual([]);
		// No pending assignment was resolved by the ordinary turn.
		worker.replyText = "assignment answer";
		const caller = callerFromAgent("CoordMain", coordinator.sessionId);
		const outcome = await service.delegateTask({
			caller,
			target: "WorkerMain",
			task: "Do the assigned thing.",
			mode: "sync",
		});
		if (outcome.mode !== "sync") throw new Error("expected sync");
		expect(outcome.envelope.status).toBe("completed");
		expect(outcome.envelope.summary).toBe("assignment answer");
		// A later ordinary turn still reports nothing.
		worker.emitTurnEnd("later ordinary answer");
		await worker.settle();
		expect(coordinator.delivered).toEqual([]);
	});

	it("completes async assignments through AsyncJobManager delivery", async () => {
		worker.pendingReply = Promise.withResolvers<string>();
		const jobManager = new AsyncJobManager({});
		const delivered: string[] = [];
		jobManager.registerDeliverySink("CoordMain", (_jobId, text) => {
			delivered.push(text);
		});
		const caller = callerFromAgent("CoordMain", coordinator.sessionId);
		const started = await service.delegateTask({
			caller,
			target: "WorkerMain",
			task: "Slow task",
			mode: "async",
			jobManager,
			label: "slow delegation",
		});
		expect(started.mode).toBe("async");
		if (started.mode !== "async") throw new Error("expected async");
		expect(started.jobId.length).toBeGreaterThan(0);
		expect(started.assignmentId.length).toBeGreaterThan(0);
		expect(jobManager.getJob(started.jobId)?.status).toBe("running");
		worker.pendingReply.resolve("async result text");
		await worker.settle();
		await jobManager.waitForAll();
		await jobManager.drainDeliveries({ timeoutMs: 2_000 });
		expect(jobManager.getJob(started.jobId)?.status).toBe("completed");
		expect(delivered).toHaveLength(1);
		expect(delivered[0]).toContain(started.assignmentId);
		expect(delivered[0]).toContain("completed");
		expect(delivered[0]).toContain("async result text");
	});

	it("cancels an async job and frees the target", async () => {
		worker.pendingReply = Promise.withResolvers<string>();
		const jobManager = new AsyncJobManager({});
		const caller = callerFromAgent("CoordMain", coordinator.sessionId);
		const started = await service.delegateTask({
			caller,
			target: "WorkerMain",
			task: "Cancel me",
			mode: "async",
			jobManager,
		});
		if (started.mode !== "async") throw new Error("expected async");
		expect(jobManager.cancel(started.jobId, { ownerId: "CoordMain" })).toBe(true);
		await jobManager.waitForAll();
		expect(jobManager.getJob(started.jobId)?.status).toBe("cancelled");
		worker.pendingReply.resolve("late reply");
		await worker.settle();
		// Target is free again after cancellation.
		worker.pendingReply = undefined;
		worker.replyText = "second answer";
		const second = await service.delegateTask({
			caller,
			target: "WorkerMain",
			task: "Try again",
			mode: "sync",
		});
		if (second.mode !== "sync") throw new Error("expected sync");
		expect(second.envelope.status).toBe("completed");
		expect(second.envelope.summary).toBe("second answer");
	});

	it("times out with a structured envelope and frees the target", async () => {
		// Deliberately exercises the assignment's real deadline timer; a tiny
		// timeout keeps the test fast without a fixed sleep.
		worker.pendingReply = Promise.withResolvers<string>();
		const caller = callerFromAgent("CoordMain", coordinator.sessionId);
		const outcome = await service.delegateTask({
			caller,
			target: "WorkerMain",
			task: "Too slow",
			mode: "sync",
			timeoutMs: 25,
		});
		if (outcome.mode !== "sync") throw new Error("expected sync");
		expect(outcome.envelope.status).toBe("timeout");
		expect(outcome.envelope.error).toContain("did not answer");
		worker.pendingReply.resolve("late");
		await worker.settle();
		worker.pendingReply = undefined;
		worker.replyText = "after timeout";
		const retry = await service.delegateTask({
			caller,
			target: "WorkerMain",
			task: "Retry",
			mode: "sync",
		});
		if (retry.mode !== "sync") throw new Error("expected sync");
		expect(retry.envelope.status).toBe("completed");
	});

	it("cancels a sync assignment through the caller abort signal", async () => {
		worker.pendingReply = Promise.withResolvers<string>();
		const caller = callerFromAgent("CoordMain", coordinator.sessionId);
		const abort = new AbortController();
		const pending = service.delegateTask({
			caller,
			target: "WorkerMain",
			task: "Abort me",
			mode: "sync",
			signal: abort.signal,
		});
		await waitFor(() => worker.delivered.length === 1);
		abort.abort();
		const outcome = await pending;
		if (outcome.mode !== "sync") throw new Error("expected sync");
		expect(outcome.envelope.status).toBe("cancelled");
		expect(outcome.envelope.error).toContain("Cancelled");
		worker.pendingReply.resolve("late");
		await worker.settle();
	});

	it("rejects a second in-flight assignment to the same target", async () => {
		worker.pendingReply = Promise.withResolvers<string>();
		const caller = callerFromAgent("CoordMain", coordinator.sessionId);
		const first = service.delegateTask({
			caller,
			target: "WorkerMain",
			task: "First",
			mode: "sync",
		});
		await waitFor(() => worker.delivered.length === 1);
		await expect(
			service.delegateTask({
				caller,
				target: "WorkerMain",
				task: "Second",
				mode: "sync",
			}),
		).rejects.toThrow("already has an in-flight assignment");
		worker.pendingReply.resolve("first done");
		const outcome = await first;
		if (outcome.mode !== "sync") throw new Error("expected sync");
		expect(outcome.envelope.status).toBe("completed");
	});

	it("rejects self, subagent, advisor, offline and unknown targets with explicit errors", async () => {
		AgentRegistry.global().register({
			id: "Sub1",
			displayName: "Sub",
			kind: "sub",
			parentId: "CoordMain",
			status: "idle",
			session: null,
		});
		AgentRegistry.global().register({
			id: "Adv1",
			displayName: "Advisor",
			kind: "advisor",
			status: "idle",
			session: null,
		});
		AgentRegistry.global().register({
			id: "OffMain",
			displayName: "Offline",
			kind: "main",
			status: "parked",
			session: null,
		});
		const caller = callerFromAgent("CoordMain", coordinator.sessionId);
		await expect(service.delegateTask({ caller, target: "CoordMain", task: "x", mode: "sync" })).rejects.toThrow(
			"cannot target the calling main agent itself",
		);
		await expect(service.delegateTask({ caller, target: "Sub1", task: "x", mode: "sync" })).rejects.toThrow(
			"is a subagent",
		);
		await expect(service.delegateTask({ caller, target: "Adv1", task: "x", mode: "sync" })).rejects.toThrow(
			"advisor transcript",
		);
		await expect(service.delegateTask({ caller, target: "OffMain", task: "x", mode: "sync" })).rejects.toThrow(
			"offline",
		);
		await expect(service.delegateTask({ caller, target: "Missing", task: "x", mode: "sync" })).rejects.toThrow(
			"Unknown or offline main target",
		);
	});

	it("rejects a bare id matching several workspace mains as ambiguous", async () => {
		const fakeMesh = {
			workspaceId: "ws-local",
			workspaceAlias: "local",
			agents: async () => [
				{
					address: "ws-a/Main",
					id: "Main",
					role: "main",
					status: "idle",
					workspaceId: "ws-a",
					workspaceAlias: "alpha",
					local: false,
				},
				{
					address: "ws-b/Main",
					id: "Main",
					role: "main",
					status: "idle",
					workspaceId: "ws-b",
					workspaceAlias: "beta",
					local: false,
				},
			],
		} as unknown as MeshNode;
		setMeshNode(fakeMesh);
		const caller = callerFromAgent("CoordMain", coordinator.sessionId);
		await expect(service.delegateTask({ caller, target: "Main", task: "x", mode: "sync" })).rejects.toThrow(
			"ambiguous",
		);
		// A workspace-qualified address resolves uniquely (the remote send would need a real mesh; ambiguity is the assertion here).
	});

	it("rejects delegation loops and depth overflow", async () => {
		const caller = callerFromAgent("CoordMain", coordinator.sessionId);
		worker.onTurn = async () => {
			try {
				await service.delegateTask({
					caller: callerFromAgent("WorkerMain", worker.sessionId),
					target: "CoordMain",
					task: "Back to caller",
					mode: "sync",
				});
			} catch (error) {
				worker.replyText = `nested error: ${error instanceof Error ? error.message : String(error)}`;
			}
		};
		const outcome = await service.delegateTask({
			caller,
			target: "WorkerMain",
			task: "Delegate back?",
			mode: "sync",
		});
		if (outcome.mode !== "sync") throw new Error("expected sync");
		expect(outcome.envelope.status).toBe("completed");
		expect(outcome.envelope.summary).toContain("Assignment loop rejected");
		worker.onTurn = undefined;

		// Depth overflow: WorkerMain is already at depth 4 in a crafted chain.
		const worker2 = new FakeSession("WorkerMain2", "session-worker2");
		AgentRegistry.global().register({
			id: "WorkerMain2",
			displayName: "Worker2",
			kind: "main",
			status: "idle",
			session: worker2 as unknown as never,
		});
		const finish = worker.startWake(
			assignmentMeta({
				assignmentId: "assign-deep",
				chain: ["A", "B", "C", "D"],
				depth: 4,
				maxDepth: 4,
			}),
		);
		await expect(
			service.delegateTask({
				caller: callerFromAgent("WorkerMain", worker.sessionId),
				target: "WorkerMain2",
				task: "Too deep",
				mode: "sync",
			}),
		).rejects.toThrow("depth limit");
		await finish?.(new Error("done"));
	});

	it("rejects depth/loop at the target-side admission boundary without starting a turn", async () => {
		const caller = callerFromAgent("CoordMain", coordinator.sessionId);
		await expect(
			service.delegateTask({ caller, target: "WorkerMain", task: "loop", mode: "sync", timeoutMs: 50 }),
		).resolves.toBeDefined();
		// Reset and send a crafted over-depth assignment directly to the target.
		const wakesBefore = worker.wakeCalls;
		await worker.deliverIrcMessage({
			id: "manual-deep",
			from: "CoordMain",
			to: "WorkerMain",
			body: "too deep",
			ts: Date.now(),
			metadata: {
				[MAIN_DELEGATION_METADATA_KEY]: assignmentMeta({
					assignmentId: "assign-deep-admission",
					depth: 5,
					chain: ["A", "B", "C", "D"],
				}),
			},
		});
		expect(worker.wakeCalls).toBe(wakesBefore);
		await waitFor(() => coordinator.delivered.length > 0);
		const envelope = resultEnvelopeFrom(coordinator.delivered[0]!);
		expect(envelope?.status).toBe("failed");
		expect(envelope?.error).toContain("depth limit");
	});

	it("formats the assignment body with no-authority wording and schema instructions", () => {
		const body = formatAssignmentBody(assignmentMeta({ outputSchema: { type: "object", required: ["answer"] } }));
		expect(body).toContain("transfers no authority");
		expect(body).toContain("```json");
		expect(body).toContain("Output schema");
		expect(body).toContain("Do work");
	});

	it("tool returns sync/async details and keeps task/agent:// surfaces untouched", async () => {
		worker.replyText = "tool answer";
		const session = toolSession(coordinator);
		const tool = new DelegateMainTool(session);
		const before = AgentRegistry.global()
			.list()
			.map(ref => `${ref.id}:${ref.kind}:${ref.status}`)
			.sort();
		const result = await tool.execute("call-1", { target: "WorkerMain", task: "From tool" });
		expect(result.isError).toBeUndefined();
		expect(result.content[0]).toMatchObject({ type: "text", text: expect.stringContaining("tool answer") });
		expect(result.details).toMatchObject({ op: "delegate_main", mode: "sync", target: { agentId: "WorkerMain" } });
		expect(result.details?.envelope?.artifact.historyUrl).toContain("history://");
		const after = AgentRegistry.global()
			.list()
			.map(ref => `${ref.id}:${ref.kind}:${ref.status}`)
			.sort();
		expect(after).toEqual(before);
		// Result metadata is only used for correlation, never as a chat turn in the caller.
		expect(coordinator.delivered).toEqual([]);
		expect(MAIN_DELEGATION_RESULT_ID_KEY).toBe("zeta.mainDelegation.resultId");
	});
});
