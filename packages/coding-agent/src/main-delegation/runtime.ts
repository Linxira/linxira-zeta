/**
 * Process-local runtime for ADR-0226 main-agent delegation and controlled mode
 * commands.
 *
 * Transport is the existing IRC bus (local agents and worker-thread proxies) and
 * the machine-local mesh (workspace-qualified remote mains) — no second
 * scheduler or durable assignment database. Each assignment is a normal IRC
 * message carrying metadata; the target's wake-turn observer correlates only the
 * turn answering that assignmentId and replies with a result message whose
 * metadata is consumed by the caller's bus waiter before it can enter a
 * session. Control commands execute on the target side through the target's own
 * mode controller and are audited in both transcripts.
 */
import type { AgentMessage } from "@linxiraos/pi-agent-core";
import { isRecord, logger, Snowflake } from "@linxiraos/pi-utils";
import { AsyncJobError, type AsyncJobManagerApi } from "../async/job-manager";
import { IrcBus } from "../irc/bus";
import type { IrcMessage } from "../irc/irc-types";
import { getMeshNode } from "../mesh/global";
import type { MeshAgentInfo } from "../mesh/types";
import { AgentRegistry, isRootAgentRef } from "../registry/agent-registry";
import type { AgentSessionEvent } from "../session/agent-session-events";
import { ToolError } from "../tools/tool-errors";
import {
	assistantTurnText,
	assignmentMessageMetadata,
	type ControlFailureCode,
	type ControlMainResult,
	type ControlModeSnapshot,
	DEFAULT_CONTROL_TIMEOUT_MS,
	DEFAULT_DELEGATE_TIMEOUT_MS,
	formatAssignmentBody,
	formatResultEnvelope,
	MAIN_CONTROL_COMMANDS,
	MAIN_DELEGATION_RESULT_ID_KEY,
	MAIN_DELEGATION_VERSION,
	type MainAssignmentMetadata,
	type MainAssignmentStatus,
	type MainControlCommand,
	type MainDelegationArtifactRef,
	type MainDelegationPeerRef,
	type MainDelegationResultEnvelope,
	type MainDelegationTransport,
	mainPeerKey,
	MAX_DELEGATE_DEPTH,
	MAX_DELEGATE_TIMEOUT_MS,
	parseStructuredOutput,
	readAssignmentMetadata,
	readResultEnvelope,
	resultMessageMetadata,
} from "./types";

/** Late result messages are still swallowed for this long after a timeout/cancel. */
const LATE_RESULT_GRACE_MS = 5 * 60_000;

export type MainDelegationWakeObserver = (
	records: AgentMessage[],
) => ((error?: unknown) => void | Promise<void>) | undefined;

/**
 * Structural slice of a target main's AgentSession used by delegation and
 * controlled mode commands. A real AgentSession satisfies it; tests may supply
 * a small fake with the same contract.
 */
export interface MainDelegationTargetSession {
	getAgentId?(): string | undefined;
	sessionManager: {
		getSessionId?(): string;
		getSessionFile?(): string | undefined;
		getCwd?(): string;
		appendCustomEntry?(customType: string, data?: unknown): string;
	};
	readonly isStreaming: boolean;
	readonly isBusyForSnapshot?: boolean;
	getPlanModeState?(): { enabled?: boolean } | undefined;
	getGoalModeState?(): { enabled?: boolean } | undefined;
	getVibeModeState?(): { enabled?: boolean } | undefined;
	getTeamModeState?(): { enabled?: boolean } | undefined;
	enterMode?(mode: "plan" | "goal" | "vibe" | "team", options?: unknown): Promise<void>;
	exitMode?(mode: "plan" | "goal" | "vibe" | "team", options?: unknown): Promise<void>;
	addIrcWakeTurnObserver?(observer: MainDelegationWakeObserver): () => void;
	setIrcMessageInterceptor?(interceptor: ((msg: IrcMessage) => boolean | Promise<boolean>) | undefined): void;
	subscribe?(listener: (event: AgentSessionEvent) => void): () => void;
}

export interface MainDelegationTargetInfo {
	agentId: string;
	sessionId?: string;
	sessionFile?: string;
	workspaceId?: string;
}

export interface MainDelegationCaller {
	agentId: string;
	sessionId?: string;
	workspaceId?: string;
	key: string;
}

export interface ResolvedMainTarget {
	local: boolean;
	key: string;
	agentId: string;
	sessionId?: string;
	sessionFile?: string;
	workspaceId?: string;
	workspaceAlias?: string;
	address?: string;
	transport: MainDelegationTransport;
	status: string;
}

export interface DelegateTaskRequest {
	caller: MainDelegationCaller;
	target: string;
	task: string;
	mode: "sync" | "async";
	timeoutMs?: number;
	outputSchema?: unknown;
	signal?: AbortSignal;
	jobManager?: AsyncJobManagerApi;
	label?: string;
	intent?: string;
	toolCallId?: string;
}

export type DelegateTaskResult =
	| { mode: "sync"; envelope: MainDelegationResultEnvelope; target: ResolvedMainTarget }
	| { mode: "async"; assignmentId: string; jobId: string; target: ResolvedMainTarget };

export interface RunControlRequest {
	caller: MainDelegationCaller;
	target: string;
	command: MainControlCommand;
	timeoutMs?: number;
	signal?: AbortSignal;
}

export interface RunControlOutcome {
	envelope: MainDelegationResultEnvelope;
	target: ResolvedMainTarget;
}

export interface MainControlAuditRecord {
	timestamp: string;
	phase: "decision" | "result";
	actor: MainDelegationPeerRef;
	target: MainDelegationPeerRef;
	command: string;
	assignmentId?: string;
	decision?: "allow-once" | "deny" | "no-ui" | "timeout";
	result?: ControlMainResult;
	error?: string;
}

export interface MainControlAuditSink {
	appendCustomEntry?(customType: string, data?: unknown): string;
}

/** Append one `control_main` audit entry to a session transcript (best-effort). */
export function appendMainControlAudit(sink: MainControlAuditSink | undefined, record: MainControlAuditRecord): void {
	try {
		sink?.appendCustomEntry?.("main-control-audit", record);
	} catch (error) {
		logger.warn("control_main: failed to append audit entry", {
			error: error instanceof Error ? error.message : String(error),
		});
	}
}

/** Resolve the calling agent's main identity from the process registry. */
export function callerFromAgent(agentId: string | null | undefined, sessionId?: string | null): MainDelegationCaller {
	if (!agentId) {
		throw new ToolError("This session has no registered agent identity; main delegation requires a live main agent.");
	}
	const ref = AgentRegistry.global().get(agentId);
	if (!ref) {
		throw new ToolError(
			`Agent "${agentId}" is not registered in this process; main delegation requires a live main agent.`,
		);
	}
	const resolvedSessionId = sessionId ?? ref.session?.sessionManager.getSessionId?.();
	return {
		agentId: ref.id,
		...(resolvedSessionId ? { sessionId: resolvedSessionId } : {}),
		...(ref.workspaceId ? { workspaceId: ref.workspaceId } : {}),
		key: mainPeerKey(ref.id, ref.workspaceId),
	};
}

export function controlModeSnapshot(session: MainDelegationTargetSession): ControlModeSnapshot {
	return {
		plan: session.getPlanModeState?.()?.enabled === true,
		goal: session.getGoalModeState?.()?.enabled === true,
		vibe: session.getVibeModeState?.()?.enabled === true,
		team: session.getTeamModeState?.()?.enabled === true,
	};
}

function clampTimeout(value: number | undefined, fallback: number): number {
	if (value === undefined || !Number.isFinite(value)) return fallback;
	return Math.min(Math.max(1, Math.trunc(value)), MAX_DELEGATE_TIMEOUT_MS);
}

function errorMessage(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

function classifyControlFailure(message: string): ControlFailureCode {
	if (
		/exit .* first|already active|taken over|requires a stable parent session id|belongs to|already belongs/i.test(
			message,
		)
	) {
		return "conflict";
	}
	return "failed";
}

interface ActiveTargetAssignment {
	assignmentId: string;
	meta: MainAssignmentMetadata;
	startedAt: number;
	text?: string;
}

interface TargetRuntime {
	session: MainDelegationTargetSession;
	info: MainDelegationTargetInfo;
	key: string;
	active?: ActiveTargetAssignment;
}

interface PendingAssignment {
	assignmentId: string;
	kind: "task" | "control";
	target: ResolvedMainTarget;
	caller: MainDelegationCaller;
	metadata: MainAssignmentMetadata;
	deferred: PromiseWithResolvers<MainDelegationResultEnvelope>;
	startedAt: number;
	settled: boolean;
	timer?: NodeJS.Timeout;
	graceTimer?: NodeJS.Timeout;
	waiterAbort: AbortController;
}

interface ActiveCallerChain {
	assignmentId: string;
	chain: string[];
	depth: number;
	key: string;
}

export class MainDelegationService {
	static #global: MainDelegationService | undefined;

	static global(): MainDelegationService {
		return (MainDelegationService.#global ??= new MainDelegationService());
	}

	static resetGlobalForTests(): void {
		MainDelegationService.#global?.dispose();
		MainDelegationService.#global = undefined;
	}

	readonly #pending = new Map<string, PendingAssignment>();
	/** Target key → in-flight task assignment id (per-target concurrency = 1). */
	readonly #busyTargets = new Map<string, string>();
	/** Target agent id → the assignment context its current turn is answering (for loop prevention). */
	readonly #activeByAgent = new Map<string, ActiveCallerChain>();
	readonly #targets = new Map<string, TargetRuntime>();
	readonly #targetDetaches = new Map<string, () => void>();
	readonly #waiterAborts = new Set<AbortController>();

	#assertCallerMain(caller: MainDelegationCaller, toolName: string): void {
		const ref = AgentRegistry.global().get(caller.agentId);
		if (!ref) {
			throw new ToolError(
				`${toolName} caller "${caller.agentId}" is not registered; only a live main coordinator can use ${toolName}.`,
			);
		}
		if (!isRootAgentRef(ref)) {
			const description =
				ref.kind === "advisor"
					? "an advisor transcript"
					: ref.parentId !== undefined
						? `a subagent (parent ${ref.parentId})`
						: `a ${ref.kind} agent`;
			throw new ToolError(
				`${toolName} is only available to a main coordinator session; "${caller.agentId}" is ${description}.`,
			);
		}
	}

	/** Resolve one exact live main peer; rejects self, subagent, advisor, ambiguous and offline targets. */
	async resolveTarget(selector: string, caller: MainDelegationCaller, toolName: string): Promise<ResolvedMainTarget> {
		let normalized = selector.trim();
		if (normalized.startsWith("agent://")) normalized = normalized.slice("agent://".length);
		if (normalized.endsWith("/")) normalized = normalized.slice(0, -1);
		if (normalized.length === 0) {
			throw new ToolError(
				`${toolName} requires a target main agent (exact agent id, live session id, or workspace-qualified main address).`,
			);
		}
		const registry = AgentRegistry.global();
		const refs = registry.list();
		const mesh = getMeshNode();
		let meshAgents: MeshAgentInfo[] = [];
		if (mesh) {
			try {
				meshAgents = await mesh.agents();
			} catch (error) {
				logger.warn("main delegation: mesh roster read failed", { error: errorMessage(error) });
			}
		}
		const localAlias = mesh?.workspaceAlias;
		const matches: ResolvedMainTarget[] = [];
		for (const ref of refs) {
			const sessionId = ref.session?.sessionManager.getSessionId?.();
			const addresses = new Set<string>([ref.id]);
			if (ref.workspaceId) addresses.add(`${ref.workspaceId}/${ref.id}`);
			if (localAlias && ref.workspaceId === mesh?.workspaceId) addresses.add(`${localAlias}/${ref.id}`);
			const matched = addresses.has(normalized) || (sessionId !== undefined && sessionId === normalized);
			if (!matched) continue;
			if (!isRootAgentRef(ref)) {
				if (ref.kind === "advisor") {
					throw new ToolError(
						`Target "${selector}" is an advisor transcript (observability-only) and cannot be delegated to.`,
					);
				}
				throw new ToolError(
					`Target "${selector}" is a subagent${ref.parentId ? ` (parent ${ref.parentId})` : ""}; ${toolName} targets main agents only. Use the task tool for subagents.`,
				);
			}
			if (!ref.session) {
				throw new ToolError(
					`Target main ${mainPeerKey(ref.id, ref.workspaceId)} is offline (no live session); ${toolName} does not queue offline work.`,
				);
			}
			if (ref.status === "running" || ref.session.isStreaming) {
				throw new ToolError(
					`Target main ${mainPeerKey(ref.id, ref.workspaceId)} is busy with an active turn; retry when it is idle.`,
				);
			}
			if (ref.status !== "idle") {
				throw new ToolError(
					`Target main ${mainPeerKey(ref.id, ref.workspaceId)} is offline (${ref.status}); ${toolName} does not queue offline work.`,
				);
			}
			matches.push({
				local: true,
				key: mainPeerKey(ref.id, ref.workspaceId),
				agentId: ref.id,
				...(sessionId ? { sessionId } : {}),
				...(ref.sessionFile ? { sessionFile: ref.sessionFile } : {}),
				...(ref.workspaceId ? { workspaceId: ref.workspaceId } : {}),
				...(localAlias && ref.workspaceId === mesh?.workspaceId ? { workspaceAlias: localAlias } : {}),
				address: ref.id,
				transport: "irc",
				status: ref.status,
			});
		}
		for (const agent of meshAgents) {
			if (agent.local) continue;
			const addresses = new Set<string>([agent.address, agent.id]);
			if (agent.workspaceAlias) addresses.add(`${agent.workspaceAlias}/${agent.id}`);
			if (!addresses.has(normalized)) continue;
			if (agent.role !== "main") {
				throw new ToolError(
					`Target "${selector}" is a ${agent.role} agent (${agent.address}); ${toolName} targets main agents only.`,
				);
			}
			if (agent.status === "running") {
				throw new ToolError(`Target main ${agent.address} is busy with an active turn; retry when it is idle.`);
			}
			if (agent.status !== "idle") {
				throw new ToolError(
					`Target main ${agent.address} is offline (${agent.status}); ${toolName} does not queue offline work.`,
				);
			}
			matches.push({
				local: false,
				key: agent.address,
				agentId: agent.id,
				...(agent.workspaceId ? { workspaceId: agent.workspaceId } : {}),
				...(agent.workspaceAlias ? { workspaceAlias: agent.workspaceAlias } : {}),
				address: agent.address,
				transport: "mesh",
				status: agent.status,
			});
		}
		const unique = [...new Map(matches.map(match => [match.key, match])).values()];
		if (unique.length > 1) {
			throw new ToolError(
				`Target "${selector}" is ambiguous: matches ${unique.map(match => match.address ?? match.key).join(", ")}. Use a workspace-qualified main address.`,
			);
		}
		const target = unique[0];
		if (!target) {
			const available = [
				...refs
					.filter(isRootAgentRef)
					.filter(ref => ref.session !== null && ref.status === "idle")
					.map(ref => mainPeerKey(ref.id, ref.workspaceId)),
				...meshAgents
					.filter(agent => !agent.local && agent.role === "main" && agent.status === "idle")
					.map(agent => agent.address),
			];
			throw new ToolError(
				`Unknown or offline main target "${selector}". Available live mains: ${available.length > 0 ? [...new Set(available)].join(", ") : "none"}.`,
			);
		}
		if (
			target.agentId === caller.agentId ||
			target.key === caller.key ||
			(target.sessionId !== undefined && target.sessionId === caller.sessionId)
		) {
			throw new ToolError(
				`${toolName} cannot target the calling main agent itself (self-delegation is not allowed).`,
			);
		}
		return target;
	}

	#buildAssignmentMetadata(input: {
		assignmentId: string;
		kind: "task" | "control";
		caller: MainDelegationCaller;
		target: ResolvedMainTarget;
		chain: string[];
		depth: number;
		timeoutMs: number;
		task?: string;
		outputSchema?: unknown;
		command?: MainControlCommand;
	}): MainAssignmentMetadata {
		const { caller, target } = input;
		let fromAddress: string | undefined;
		if (target.transport === "mesh") {
			const mesh = getMeshNode();
			fromAddress = mesh?.addressFor(caller.agentId) ?? caller.key;
		}
		const from: MainDelegationPeerRef = {
			agentId: caller.agentId,
			...(caller.sessionId ? { sessionId: caller.sessionId } : {}),
			...(caller.workspaceId ? { workspaceId: caller.workspaceId } : {}),
			...(fromAddress ? { address: fromAddress } : {}),
		};
		const to: MainDelegationPeerRef = {
			agentId: target.agentId,
			...(target.sessionId ? { sessionId: target.sessionId } : {}),
			...(target.workspaceId ? { workspaceId: target.workspaceId } : {}),
			...(target.address ? { address: target.address } : {}),
		};
		return {
			version: MAIN_DELEGATION_VERSION,
			recordType: "assignment",
			assignmentId: input.assignmentId,
			kind: input.kind,
			from,
			to,
			chain: input.chain,
			depth: input.depth,
			maxDepth: MAX_DELEGATE_DEPTH,
			createdAt: Date.now(),
			timeoutMs: input.timeoutMs,
			transport: target.transport,
			...(fromAddress ? { fromAddress } : {}),
			...(input.task !== undefined ? { task: input.task } : {}),
			...(input.outputSchema !== undefined ? { outputSchema: input.outputSchema } : {}),
			...(input.command !== undefined ? { command: input.command } : {}),
		};
	}

	#artifactForTarget(target: ResolvedMainTarget): MainDelegationArtifactRef {
		const sessionId = target.sessionId;
		return {
			agentId: target.agentId,
			...(sessionId ? { sessionId, sessionUrl: `session://${sessionId}` } : {}),
			...(target.sessionFile ? { sessionFile: target.sessionFile } : {}),
			...(target.address ? { address: target.address } : {}),
			historyUrl: sessionId ? `history://${sessionId}` : `history://${target.agentId}`,
		};
	}

	#peerRefForTarget(target: ResolvedMainTarget): MainDelegationPeerRef {
		return {
			agentId: target.agentId,
			...(target.sessionId ? { sessionId: target.sessionId } : {}),
			...(target.workspaceId ? { workspaceId: target.workspaceId } : {}),
			...(target.address ? { address: target.address } : {}),
		};
	}

	#failureEnvelope(
		pending: PendingAssignment,
		status: MainAssignmentStatus,
		error: string,
	): MainDelegationResultEnvelope {
		return {
			version: MAIN_DELEGATION_VERSION,
			recordType: "result",
			assignmentId: pending.assignmentId,
			kind: pending.kind,
			status,
			summary: "",
			artifact: this.#artifactForTarget(pending.target),
			target: this.#peerRefForTarget(pending.target),
			startedAt: pending.startedAt,
			finishedAt: Date.now(),
			error,
		};
	}

	#startPending(input: {
		assignmentId: string;
		kind: "task" | "control";
		target: ResolvedMainTarget;
		caller: MainDelegationCaller;
		metadata: MainAssignmentMetadata;
		timeoutMs: number;
		startedAt: number;
	}): PendingAssignment {
		const deferred = Promise.withResolvers<MainDelegationResultEnvelope>();
		const waiterAbort = new AbortController();
		const pending: PendingAssignment = {
			assignmentId: input.assignmentId,
			kind: input.kind,
			target: input.target,
			caller: input.caller,
			metadata: input.metadata,
			deferred,
			startedAt: input.startedAt,
			settled: false,
			waiterAbort,
		};
		this.#pending.set(pending.assignmentId, pending);
		if (pending.kind === "task") this.#busyTargets.set(pending.target.key, pending.assignmentId);
		this.#waiterAborts.add(waiterAbort);
		void this.#waitForResult(pending);
		pending.timer = setTimeout(() => {
			if (pending.settled) return;
			const envelope = this.#failureEnvelope(
				pending,
				"timeout",
				`Target ${pending.target.key} did not answer assignment ${pending.assignmentId} within ${input.timeoutMs} ms.`,
			);
			this.#settle(pending, envelope, false);
		}, input.timeoutMs);
		pending.timer.unref?.();
		return pending;
	}

	async #waitForResult(pending: PendingAssignment): Promise<void> {
		try {
			const message = await IrcBus.global().wait(
				pending.caller.agentId,
				{ metadataEquals: { key: MAIN_DELEGATION_RESULT_ID_KEY, value: pending.assignmentId } },
				0,
				pending.waiterAbort.signal,
				{ drainPending: false },
			);
			this.#waiterAborts.delete(pending.waiterAbort);
			if (!message || pending.settled) return;
			const envelope = readResultEnvelope(message.metadata);
			if (!envelope || envelope.assignmentId !== pending.assignmentId) return;
			this.#settle(pending, envelope, true);
		} catch {
			this.#waiterAborts.delete(pending.waiterAbort);
		}
	}

	#settle(pending: PendingAssignment, envelope: MainDelegationResultEnvelope, resultReceived: boolean): void {
		if (pending.settled) return;
		pending.settled = true;
		if (pending.timer) clearTimeout(pending.timer);
		pending.timer = undefined;
		if (this.#pending.get(pending.assignmentId) === pending) this.#pending.delete(pending.assignmentId);
		if (pending.kind === "task" && this.#busyTargets.get(pending.target.key) === pending.assignmentId) {
			this.#busyTargets.delete(pending.target.key);
		}
		pending.deferred.resolve(envelope);
		if (resultReceived) {
			pending.waiterAbort.abort();
			this.#waiterAborts.delete(pending.waiterAbort);
			return;
		}
		// A timed-out/cancelled assignment may still answer; keep its waiter alive
		// briefly so the late result is consumed instead of entering the transcript.
		pending.graceTimer = setTimeout(() => {
			pending.waiterAbort.abort();
			this.#waiterAborts.delete(pending.waiterAbort);
		}, LATE_RESULT_GRACE_MS);
		pending.graceTimer.unref?.();
	}

	async #awaitWithSignal(
		pending: PendingAssignment,
		signal: AbortSignal | undefined,
	): Promise<MainDelegationResultEnvelope> {
		if (!signal) return pending.deferred.promise;
		if (signal.aborted) {
			this.cancelAssignment(pending.assignmentId, "Cancelled before completion.");
			return pending.deferred.promise;
		}
		const onAbort = () => this.cancelAssignment(pending.assignmentId, "Cancelled by caller.");
		signal.addEventListener("abort", onAbort, { once: true });
		try {
			return await pending.deferred.promise;
		} finally {
			signal.removeEventListener("abort", onAbort);
		}
	}

	async #sendAssignment(
		metadata: MainAssignmentMetadata,
		target: ResolvedMainTarget,
		caller: MainDelegationCaller,
	): Promise<void> {
		const body = formatAssignmentBody(metadata);
		const metadataBag = assignmentMessageMetadata(metadata);
		if (target.transport === "mesh") {
			const mesh = getMeshNode();
			if (!mesh) {
				throw new ToolError(`No machine-local mesh is running; cannot reach ${target.address ?? target.key}.`);
			}
			const result = await mesh.send({
				from: caller.agentId,
				to: target.address ?? target.key,
				body,
				metadata: metadataBag,
				noQueue: true,
			});
			if (result.outcome === "failed" || result.outcome === "queued") {
				throw new ToolError(
					`Delegation to ${target.key} failed: ${result.error ?? "the target is offline and offline queueing is disabled."}`,
				);
			}
			return;
		}
		const receipt = await IrcBus.global().send({
			from: caller.agentId,
			to: target.agentId,
			body,
			metadata: metadataBag,
		});
		if (receipt.outcome === "failed") {
			throw new ToolError(`Delegation to ${target.key} failed: ${receipt.error ?? "unknown delivery failure"}`);
		}
	}

	/** Create and send one bounded task assignment; sync waits for its result, async registers an AsyncJobManager job. */
	async delegateTask(request: DelegateTaskRequest): Promise<DelegateTaskResult> {
		this.#assertCallerMain(request.caller, "delegate_main");
		if (request.task.trim().length === 0) throw new ToolError("delegate_main requires a non-empty task.");
		const target = await this.resolveTarget(request.target, request.caller, "delegate_main");
		const existing = this.#busyTargets.get(target.key);
		if (existing) {
			throw new ToolError(
				`Target main ${target.key} already has an in-flight assignment (${existing}); wait for it to finish or cancel it.`,
			);
		}
		const active = this.#activeByAgent.get(request.caller.agentId);
		const chain = active ? [...active.chain] : [request.caller.key];
		const depth = active ? active.depth + 1 : 1;
		if (depth > MAX_DELEGATE_DEPTH) {
			throw new ToolError(
				`Assignment depth limit reached (max ${MAX_DELEGATE_DEPTH}); refusing to delegate further from this chain.`,
			);
		}
		const targetKeys = [target.key, target.sessionId].filter(
			(key): key is string => typeof key === "string" && key.length > 0,
		);
		const loopKey = targetKeys.find(key => chain.includes(key));
		if (loopKey) {
			throw new ToolError(
				`Assignment loop rejected: target ${target.key} is already in this delegation chain (${chain.join(" -> ")}).`,
			);
		}
		const timeoutMs = clampTimeout(request.timeoutMs, DEFAULT_DELEGATE_TIMEOUT_MS);
		const assignmentId = Snowflake.next();
		const startedAt = Date.now();
		const metadata = this.#buildAssignmentMetadata({
			assignmentId,
			kind: "task",
			caller: request.caller,
			target,
			chain,
			depth,
			timeoutMs,
			task: request.task,
			outputSchema: request.outputSchema,
		});
		const pending = this.#startPending({
			assignmentId,
			kind: "task",
			target,
			caller: request.caller,
			metadata,
			timeoutMs,
			startedAt,
		});
		try {
			await this.#sendAssignment(metadata, target, request.caller);
		} catch (error) {
			this.#settle(pending, this.#failureEnvelope(pending, "failed", errorMessage(error)), true);
			throw error instanceof ToolError ? error : new ToolError(errorMessage(error));
		}
		if (request.mode === "sync") {
			const envelope = await this.#awaitWithSignal(pending, request.signal);
			return { mode: "sync", envelope, target };
		}
		const jobManager = request.jobManager;
		if (!jobManager) {
			this.cancelAssignment(assignmentId, "Async mode requires an async job manager.");
			throw new ToolError("delegate_main async mode requires an async job manager in this session.");
		}
		const jobId = jobManager.register(
			"task",
			request.label?.trim() || `delegate_main:${target.key}`,
			async ({ signal, reportProgress }) => {
				const onAbort = () => this.cancelAssignment(assignmentId, "Cancelled by job cancellation.");
				if (signal.aborted) onAbort();
				else signal.addEventListener("abort", onAbort, { once: true });
				try {
					await reportProgress(`Waiting for delegated assignment ${assignmentId} on ${target.key}...`).catch(
						() => {},
					);
					const envelope = await pending.deferred.promise;
					if (envelope.status === "completed") return formatResultEnvelope(envelope);
					throw new AsyncJobError(formatResultEnvelope(envelope));
				} finally {
					signal.removeEventListener("abort", onAbort);
				}
			},
			{
				ownerId: request.caller.agentId,
				...(request.intent ? { intent: request.intent } : {}),
				...(request.toolCallId ? { toolCallId: request.toolCallId } : {}),
			},
		);
		return { mode: "async", assignmentId, jobId, target };
	}

	/** Send one controlled mode command to a target main and wait for its local execution/ack. */
	async runControl(request: RunControlRequest): Promise<RunControlOutcome> {
		this.#assertCallerMain(request.caller, "control_main");
		if (!MAIN_CONTROL_COMMANDS.includes(request.command)) {
			throw new ToolError(
				`control_main command "${request.command}" is not allowlisted. Allowed: ${MAIN_CONTROL_COMMANDS.join(", ")}.`,
			);
		}
		const target = await this.resolveTarget(request.target, request.caller, "control_main");
		const timeoutMs = clampTimeout(request.timeoutMs, DEFAULT_CONTROL_TIMEOUT_MS);
		const assignmentId = Snowflake.next();
		const startedAt = Date.now();
		const metadata = this.#buildAssignmentMetadata({
			assignmentId,
			kind: "control",
			caller: request.caller,
			target,
			chain: [request.caller.key],
			depth: 1,
			timeoutMs,
			command: request.command,
		});
		const pending = this.#startPending({
			assignmentId,
			kind: "control",
			target,
			caller: request.caller,
			metadata,
			timeoutMs,
			startedAt,
		});
		try {
			await this.#sendAssignment(metadata, target, request.caller);
		} catch (error) {
			this.#settle(pending, this.#failureEnvelope(pending, "failed", errorMessage(error)), true);
			throw error instanceof ToolError ? error : new ToolError(errorMessage(error));
		}
		const envelope = await this.#awaitWithSignal(pending, request.signal);
		return { envelope, target };
	}

	/** Cancel one in-flight assignment by id; resolves it with a `cancelled` envelope. */
	cancelAssignment(assignmentId: string, reason?: string): boolean {
		const pending = this.#pending.get(assignmentId);
		if (!pending || pending.settled) return false;
		const envelope = this.#failureEnvelope(pending, "cancelled", reason ?? "Cancelled by caller.");
		this.#settle(pending, envelope, false);
		return true;
	}

	/**
	 * Install target-side delegation support on a main session: wake-turn
	 * correlation for task assignments, pre-delivery admission checks, and
	 * out-of-band execution of control commands through the session's own mode
	 * controller. Returns the detach function.
	 */
	attachTarget(session: MainDelegationTargetSession, info: MainDelegationTargetInfo): () => void {
		const key = mainPeerKey(info.agentId, info.workspaceId);
		const runtime: TargetRuntime = { session, info, key };
		this.#targets.set(info.agentId, runtime);
		const removeObserver = session.addIrcWakeTurnObserver?.(records => this.#onTargetWake(runtime, records));
		session.setIrcMessageInterceptor?.(msg => this.#onTargetIrc(runtime, msg));
		const unsubscribeEvents = session.subscribe?.(event => {
			if (event.type === "turn_end") this.#onTargetTurnEnd(runtime, event.message);
		});
		const detach = (): void => {
			removeObserver?.();
			session.setIrcMessageInterceptor?.(undefined);
			unsubscribeEvents?.();
			if (this.#targets.get(info.agentId) === runtime) this.#targets.delete(info.agentId);
			this.#clearTargetActive(runtime);
			this.#targetDetaches.delete(info.agentId);
		};
		this.#targetDetaches.set(info.agentId, detach);
		return detach;
	}

	#clearTargetActive(runtime: TargetRuntime, assignmentId?: string): void {
		if (runtime.active && (assignmentId === undefined || runtime.active.assignmentId === assignmentId)) {
			runtime.active = undefined;
		}
		const active = this.#activeByAgent.get(runtime.info.agentId);
		if (active && (assignmentId === undefined || active.assignmentId === assignmentId)) {
			this.#activeByAgent.delete(runtime.info.agentId);
		}
	}

	#buildTargetEnvelope(
		runtime: TargetRuntime,
		meta: MainAssignmentMetadata,
		fields: {
			status: MainAssignmentStatus;
			summary: string;
			error?: string;
			structured?: Record<string, unknown>;
			control?: ControlMainResult;
			startedAt: number;
			finishedAt: number;
		},
	): MainDelegationResultEnvelope {
		const sessionId = runtime.info.sessionId ?? runtime.session.sessionManager.getSessionId?.();
		const sessionFile = runtime.info.sessionFile ?? runtime.session.sessionManager.getSessionFile?.();
		return {
			version: MAIN_DELEGATION_VERSION,
			recordType: "result",
			assignmentId: meta.assignmentId,
			kind: meta.kind,
			status: fields.status,
			summary: fields.summary,
			...(fields.structured ? { structured: fields.structured } : {}),
			artifact: {
				agentId: runtime.info.agentId,
				...(sessionId ? { sessionId, sessionUrl: `session://${sessionId}` } : {}),
				...(sessionFile ? { sessionFile } : {}),
				...(runtime.info.workspaceId ? { address: runtime.key } : {}),
				historyUrl: sessionId ? `history://${sessionId}` : `history://${runtime.info.agentId}`,
			},
			target: {
				agentId: runtime.info.agentId,
				...(sessionId ? { sessionId } : {}),
				...(runtime.info.workspaceId ? { workspaceId: runtime.info.workspaceId } : {}),
				...(runtime.info.workspaceId ? { address: runtime.key } : {}),
			},
			startedAt: fields.startedAt,
			finishedAt: fields.finishedAt,
			...(fields.error ? { error: fields.error } : {}),
			...(fields.control ? { control: fields.control } : {}),
		};
	}

	async #sendResult(
		runtime: TargetRuntime,
		meta: MainAssignmentMetadata,
		envelope: MainDelegationResultEnvelope,
	): Promise<void> {
		const metadata = resultMessageMetadata(envelope);
		const body = formatResultEnvelope(envelope);
		if (meta.transport === "mesh" && meta.fromAddress) {
			const mesh = getMeshNode();
			if (!mesh) {
				logger.warn("main delegation: mesh unavailable for result delivery", {
					assignmentId: meta.assignmentId,
				});
				return;
			}
			const result = await mesh.send({
				from: runtime.info.agentId,
				to: meta.fromAddress,
				body,
				metadata,
				noQueue: true,
			});
			if (result.outcome === "failed" || result.outcome === "queued") {
				logger.warn("main delegation: result delivery failed", {
					assignmentId: meta.assignmentId,
					to: meta.fromAddress,
					error: result.error,
				});
			}
			return;
		}
		const receipt = await IrcBus.global().send({
			from: runtime.info.agentId,
			to: meta.from.agentId,
			body,
			metadata,
		});
		if (receipt.outcome === "failed") {
			logger.warn("main delegation: result delivery failed", {
				assignmentId: meta.assignmentId,
				to: meta.from.agentId,
				error: receipt.error,
			});
		}
	}

	#admitTargetTask(runtime: TargetRuntime, meta: MainAssignmentMetadata): string | undefined {
		const chainKeys = [runtime.key, runtime.info.sessionId].filter(
			(key): key is string => typeof key === "string" && key.length > 0,
		);
		if (meta.chain.some(entry => chainKeys.includes(entry))) {
			return `Assignment loop rejected: ${runtime.key} is already in the delegation chain (${meta.chain.join(" -> ")}).`;
		}
		if (meta.depth > meta.maxDepth || meta.depth > MAX_DELEGATE_DEPTH) {
			return `Assignment depth limit exceeded (depth ${meta.depth}, max ${Math.min(meta.maxDepth, MAX_DELEGATE_DEPTH)}).`;
		}
		if (runtime.active) {
			return `Target already has an in-flight assignment (${runtime.active.assignmentId}); retry after it finishes.`;
		}
		if (runtime.session.isStreaming) {
			return "Target is busy with an active turn; retry when it is idle.";
		}
		if (runtime.session.getPlanModeState?.()?.enabled === true) {
			return "Target is in plan mode and cannot run a delegated assignment turn; exit plan mode first.";
		}
		return undefined;
	}

	async #onTargetIrc(runtime: TargetRuntime, msg: IrcMessage): Promise<boolean> {
		const meta = readAssignmentMetadata(msg.metadata);
		if (!meta) return false;
		if (meta.kind === "control") {
			const startedAt = Date.now();
			const control = await this.#executeControl(runtime.session, meta.command ?? "");
			const finishedAt = Date.now();
			const sessionId = runtime.info.sessionId ?? runtime.session.sessionManager.getSessionId?.();
			const envelope = this.#buildTargetEnvelope(runtime, meta, {
				status: control.ok ? "completed" : "failed",
				summary: control.message,
				...(control.ok ? {} : { error: control.message }),
				structured: { ...control } as unknown as Record<string, unknown>,
				control,
				startedAt,
				finishedAt,
			});
			appendMainControlAudit(runtime.session.sessionManager, {
				timestamp: new Date().toISOString(),
				phase: "result",
				actor: meta.from,
				target: {
					agentId: runtime.info.agentId,
					...(sessionId ? { sessionId } : {}),
					...(runtime.info.workspaceId ? { workspaceId: runtime.info.workspaceId, address: runtime.key } : {}),
				},
				command: meta.command ?? "",
				assignmentId: meta.assignmentId,
				result: control,
			});
			await this.#sendResult(runtime, meta, envelope);
			return true;
		}
		const rejection = this.#admitTargetTask(runtime, meta);
		if (rejection) {
			const now = Date.now();
			const envelope = this.#buildTargetEnvelope(runtime, meta, {
				status: "failed",
				summary: rejection,
				error: rejection,
				startedAt: now,
				finishedAt: now,
			});
			await this.#sendResult(runtime, meta, envelope);
			return true;
		}
		return false;
	}

	#onTargetWake(runtime: TargetRuntime, records: AgentMessage[]): ((error?: unknown) => Promise<void>) | undefined {
		const assignments: MainAssignmentMetadata[] = [];
		for (const record of records) {
			if (!isRecord(record) || record.role !== "custom" || !("details" in record)) continue;
			const details = record.details;
			if (!isRecord(details)) continue;
			const meta = readAssignmentMetadata(details.metadata);
			if (meta?.kind === "task") assignments.push(meta);
		}
		const meta = assignments[0];
		if (!meta) return undefined;
		const startedAt = Date.now();
		runtime.active = { assignmentId: meta.assignmentId, meta, startedAt };
		this.#activeByAgent.set(runtime.info.agentId, {
			assignmentId: meta.assignmentId,
			chain: [...meta.chain, runtime.key],
			depth: meta.depth,
			key: runtime.key,
		});
		for (const extra of assignments.slice(1)) {
			const rejection = `Target already has an in-flight assignment (${meta.assignmentId}).`;
			const now = Date.now();
			void this.#sendResult(
				runtime,
				extra,
				this.#buildTargetEnvelope(runtime, extra, {
					status: "failed",
					summary: rejection,
					error: rejection,
					startedAt: now,
					finishedAt: now,
				}),
			);
		}
		return async (error?: unknown): Promise<void> => {
			const active = runtime.active?.assignmentId === meta.assignmentId ? runtime.active : undefined;
			this.#clearTargetActive(runtime, meta.assignmentId);
			if (!active) return;
			const finishedAt = Date.now();
			const text = active.text;
			if (error !== undefined || text === undefined || text.length === 0) {
				const failure =
					error !== undefined
						? `Assignment turn failed: ${errorMessage(error)}`
						: "Assignment turn finished without a final text response.";
				const envelope = this.#buildTargetEnvelope(runtime, meta, {
					status: "failed",
					summary: text ?? "",
					error: failure,
					startedAt,
					finishedAt,
				});
				await this.#sendResult(runtime, meta, envelope);
				return;
			}
			const structured = parseStructuredOutput(text);
			const envelope = this.#buildTargetEnvelope(runtime, meta, {
				status: "completed",
				summary: text,
				...(structured ? { structured } : {}),
				startedAt,
				finishedAt,
			});
			await this.#sendResult(runtime, meta, envelope);
		};
	}

	#onTargetTurnEnd(runtime: TargetRuntime, message: unknown): void {
		const active = runtime.active;
		if (!active || active.text !== undefined) return;
		const text = assistantTurnText(message);
		if (text.length > 0) active.text = text;
	}

	async #executeControl(session: MainDelegationTargetSession, rawCommand: string): Promise<ControlMainResult> {
		const command = rawCommand as MainControlCommand;
		if (!MAIN_CONTROL_COMMANDS.includes(command)) {
			return {
				ok: false,
				command: rawCommand,
				code: "unsupported_command",
				message: `Unsupported control command "${rawCommand}". Allowlist: ${MAIN_CONTROL_COMMANDS.join(", ")}.`,
			};
		}
		const snapshot = controlModeSnapshot(session);
		const agentId = session.getAgentId?.();
		const ref = agentId ? AgentRegistry.global().get(agentId) : undefined;
		if (!ref || !isRootAgentRef(ref)) {
			return {
				ok: false,
				command,
				code: "forbidden",
				message: "control_main targets main agents only; this session is not a registered main root.",
				state: snapshot,
			};
		}
		if (session.isBusyForSnapshot === true || session.isStreaming) {
			return {
				ok: false,
				command,
				code: "busy",
				message: "Target session is busy with a turn or compaction; retry once it is idle.",
				state: snapshot,
			};
		}
		if (!session.enterMode || !session.exitMode) {
			return {
				ok: false,
				command,
				code: "failed",
				message: "This target session has no mode controller attached.",
				state: snapshot,
			};
		}
		const failure = (error: unknown): ControlMainResult => {
			const message = errorMessage(error);
			return {
				ok: false,
				command,
				code: classifyControlFailure(message),
				message,
				state: controlModeSnapshot(session),
			};
		};
		switch (command) {
			case "mode.enter:vibe": {
				if (snapshot.team) {
					return { ok: false, command, code: "conflict", message: "Exit Team mode first.", state: snapshot };
				}
				if (snapshot.plan) {
					return { ok: false, command, code: "conflict", message: "Exit plan mode first.", state: snapshot };
				}
				if (snapshot.goal) {
					return { ok: false, command, code: "conflict", message: "Exit goal mode first.", state: snapshot };
				}
				if (snapshot.vibe) {
					return {
						ok: true,
						command,
						changed: false,
						mode: "vibe",
						message: "Vibe mode is already active.",
						state: snapshot,
					};
				}
				try {
					await session.enterMode("vibe");
				} catch (error) {
					return failure(error);
				}
				return {
					ok: true,
					command,
					changed: true,
					mode: "vibe",
					message: "Vibe mode enabled on the target.",
					state: controlModeSnapshot(session),
				};
			}
			case "mode.enter:team": {
				if (snapshot.plan) {
					return { ok: false, command, code: "conflict", message: "Exit plan mode first.", state: snapshot };
				}
				if (snapshot.goal) {
					return { ok: false, command, code: "conflict", message: "Exit goal mode first.", state: snapshot };
				}
				if (snapshot.vibe) {
					return { ok: false, command, code: "conflict", message: "Exit Vibe mode first.", state: snapshot };
				}
				if (snapshot.team) {
					return {
						ok: true,
						command,
						changed: false,
						mode: "team",
						message: "Team mode is already active.",
						state: snapshot,
					};
				}
				if (!session.sessionManager.getCwd?.()) {
					return {
						ok: false,
						command,
						code: "failed",
						message: "Team mode requires a project working directory.",
						state: snapshot,
					};
				}
				try {
					await session.enterMode("team");
				} catch (error) {
					return failure(error);
				}
				return {
					ok: true,
					command,
					changed: true,
					mode: "team",
					message: "Team mode enabled on the target.",
					state: controlModeSnapshot(session),
				};
			}
			case "mode.exit": {
				if (snapshot.plan) {
					return {
						ok: false,
						command,
						code: "conflict",
						message: "Plan mode is active; only the user can exit Plan mode.",
						state: snapshot,
					};
				}
				if (snapshot.goal) {
					return {
						ok: false,
						command,
						code: "conflict",
						message: "Goal mode is active; only the user can exit Goal mode.",
						state: snapshot,
					};
				}
				if (!snapshot.vibe && !snapshot.team) {
					return {
						ok: true,
						command,
						changed: false,
						mode: "coding",
						message: "Target is already in Coding mode.",
						state: snapshot,
					};
				}
				try {
					if (snapshot.vibe) await session.exitMode("vibe");
					if (snapshot.team) await session.exitMode("team");
				} catch (error) {
					return failure(error);
				}
				return {
					ok: true,
					command,
					changed: true,
					mode: "coding",
					message: "Target returned to Coding mode.",
					state: controlModeSnapshot(session),
				};
			}
		}
	}

	/** Stop all pending assignments/waiters and detach target observers (dispose/tests). */
	dispose(): void {
		for (const pending of this.#pending.values()) {
			clearTimeout(pending.timer);
			clearTimeout(pending.graceTimer);
			pending.waiterAbort.abort();
		}
		for (const abort of this.#waiterAborts) abort.abort();
		for (const detach of Array.from(this.#targetDetaches.values())) detach();
		this.#pending.clear();
		this.#busyTargets.clear();
		this.#activeByAgent.clear();
		this.#waiterAborts.clear();
		this.#targets.clear();
		this.#targetDetaches.clear();
	}
}

/** Attach target-side delegation support to a main session using the process-global service. */
export function attachMainDelegationTarget(
	session: MainDelegationTargetSession,
	info: MainDelegationTargetInfo,
): () => void {
	return MainDelegationService.global().attachTarget(session, info);
}
