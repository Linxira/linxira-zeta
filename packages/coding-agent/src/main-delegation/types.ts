/**
 * Task-level main-agent delegation and controlled mode commands (ADR-0226).
 *
 * The assignment and its result travel as ordinary IRC/mesh messages carrying
 * metadata under {@link MAIN_DELEGATION_METADATA_KEY}; the metadata is set only
 * by `delegate_main`/`control_main` (never by room text or an assignment body),
 * and the result message is correlated by {@link MAIN_DELEGATION_RESULT_ID_KEY}.
 * No second scheduler, durable assignment database, or authority layer exists.
 */
import { isRecord } from "@linxiraos/pi-utils";

export const MAIN_DELEGATION_METADATA_KEY = "zeta.mainDelegation";
export const MAIN_DELEGATION_RESULT_ID_KEY = "zeta.mainDelegation.resultId";
export const MAIN_DELEGATION_VERSION = 1 as const;

export const DEFAULT_DELEGATE_TIMEOUT_MS = 5 * 60_000;
export const MAX_DELEGATE_TIMEOUT_MS = 60 * 60_000;
export const DEFAULT_CONTROL_TIMEOUT_MS = 30_000;
/** Maximum delegation nesting depth (A → B → C → D). */
export const MAX_DELEGATE_DEPTH = 4;

export type MainDelegationTransport = "irc" | "mesh";

/** A main peer referenced by an assignment. `address` is the workspace-qualified mesh address when known. */
export interface MainDelegationPeerRef {
	agentId: string;
	sessionId?: string;
	workspaceId?: string;
	address?: string;
}

/** Allowlisted controlled mode commands (ADR-0226 §2). */
export type MainControlCommand = "mode.enter:vibe" | "mode.enter:team" | "mode.exit";

export const MAIN_CONTROL_COMMANDS: readonly MainControlCommand[] = ["mode.enter:vibe", "mode.enter:team", "mode.exit"];

export interface MainAssignmentMetadata {
	version: typeof MAIN_DELEGATION_VERSION;
	recordType: "assignment";
	assignmentId: string;
	kind: "task" | "control";
	from: MainDelegationPeerRef;
	to: MainDelegationPeerRef;
	/** Workspace-qualified keys of every main in this delegation chain, ending with the target. */
	chain: string[];
	depth: number;
	maxDepth: number;
	createdAt: number;
	timeoutMs: number;
	transport: MainDelegationTransport;
	/** Coordinator address for the result reply when `transport` is `mesh`. */
	fromAddress?: string;
	/** Task assignments. */
	task?: string;
	outputSchema?: unknown;
	/** Control assignments. */
	command?: MainControlCommand;
}

export type MainAssignmentStatus = "completed" | "failed" | "timeout" | "cancelled";

/** Reference to the target's session/agent/history transcript for the full output. */
export interface MainDelegationArtifactRef {
	agentId: string;
	sessionId?: string;
	sessionFile?: string;
	address?: string;
	historyUrl: string;
	sessionUrl?: string;
}

export type ControlFailureCode = "unsupported_command" | "forbidden" | "busy" | "conflict" | "failed";

export interface ControlModeSnapshot {
	plan: boolean;
	goal: boolean;
	vibe: boolean;
	team: boolean;
}

export type ControlMainResult =
	| {
			ok: true;
			command: MainControlCommand;
			changed: boolean;
			mode: "vibe" | "team" | "coding";
			message: string;
			state: ControlModeSnapshot;
	  }
	| {
			ok: false;
			command: string;
			code: ControlFailureCode;
			message: string;
			state?: ControlModeSnapshot;
	  };

export interface MainDelegationResultEnvelope {
	version: typeof MAIN_DELEGATION_VERSION;
	recordType: "result";
	assignmentId: string;
	kind: "task" | "control";
	status: MainAssignmentStatus;
	/** Inline final text/summary from the correlated target turn or control execution. */
	summary: string;
	/** Optional structured fields parsed from a fenced JSON block (task) or the control result. */
	structured?: Record<string, unknown>;
	/** Target session/agent/history reference for the full output. */
	artifact: MainDelegationArtifactRef;
	target: MainDelegationPeerRef;
	startedAt: number;
	finishedAt: number;
	error?: string;
	/** Structured control outcome when `kind === "control"`. */
	control?: ControlMainResult;
}

function parsePeerRef(value: unknown): MainDelegationPeerRef | undefined {
	if (!isRecord(value) || typeof value.agentId !== "string" || value.agentId.length === 0) return undefined;
	return {
		agentId: value.agentId,
		...(typeof value.sessionId === "string" ? { sessionId: value.sessionId } : {}),
		...(typeof value.workspaceId === "string" ? { workspaceId: value.workspaceId } : {}),
		...(typeof value.address === "string" ? { address: value.address } : {}),
	};
}

/** Read and validate an assignment metadata record from an IRC message metadata bag. */
export function readAssignmentMetadata(metadata: unknown): MainAssignmentMetadata | undefined {
	if (!isRecord(metadata)) return undefined;
	const raw = metadata[MAIN_DELEGATION_METADATA_KEY];
	if (!isRecord(raw) || raw.recordType !== "assignment" || raw.version !== MAIN_DELEGATION_VERSION) return undefined;
	if (typeof raw.assignmentId !== "string" || raw.assignmentId.length === 0) return undefined;
	if (raw.kind !== "task" && raw.kind !== "control") return undefined;
	const from = parsePeerRef(raw.from);
	const to = parsePeerRef(raw.to);
	if (!from || !to) return undefined;
	if (!Array.isArray(raw.chain) || !raw.chain.every(entry => typeof entry === "string")) return undefined;
	if (typeof raw.depth !== "number" || typeof raw.maxDepth !== "number" || typeof raw.timeoutMs !== "number") {
		return undefined;
	}
	if (raw.transport !== "irc" && raw.transport !== "mesh") return undefined;
	if (raw.kind === "control" && typeof raw.command !== "string") return undefined;
	if (raw.kind === "task" && typeof raw.task !== "string") return undefined;
	return {
		version: MAIN_DELEGATION_VERSION,
		recordType: "assignment",
		assignmentId: raw.assignmentId,
		kind: raw.kind,
		from,
		to,
		chain: raw.chain,
		depth: raw.depth,
		maxDepth: raw.maxDepth,
		createdAt: typeof raw.createdAt === "number" ? raw.createdAt : Date.now(),
		timeoutMs: raw.timeoutMs,
		transport: raw.transport,
		...(typeof raw.fromAddress === "string" ? { fromAddress: raw.fromAddress } : {}),
		...(typeof raw.task === "string" ? { task: raw.task } : {}),
		...(raw.outputSchema !== undefined ? { outputSchema: raw.outputSchema } : {}),
		...(typeof raw.command === "string" ? { command: raw.command as MainControlCommand } : {}),
	};
}

/** Read and validate a result envelope from an IRC message metadata bag. */
export function readResultEnvelope(metadata: unknown): MainDelegationResultEnvelope | undefined {
	if (!isRecord(metadata)) return undefined;
	const raw = metadata[MAIN_DELEGATION_METADATA_KEY];
	if (!isRecord(raw) || raw.recordType !== "result" || raw.version !== MAIN_DELEGATION_VERSION) return undefined;
	if (typeof raw.assignmentId !== "string" || raw.assignmentId.length === 0) return undefined;
	if (raw.kind !== "task" && raw.kind !== "control") return undefined;
	if (
		raw.status !== "completed" &&
		raw.status !== "failed" &&
		raw.status !== "timeout" &&
		raw.status !== "cancelled"
	) {
		return undefined;
	}
	if (typeof raw.summary !== "string") return undefined;
	const artifact = isRecord(raw.artifact) ? raw.artifact : undefined;
	if (
		!artifact ||
		typeof artifact.agentId !== "string" ||
		typeof artifact.historyUrl !== "string" ||
		artifact.agentId.length === 0
	) {
		return undefined;
	}
	const target = parsePeerRef(raw.target);
	if (!target) return undefined;
	return {
		version: MAIN_DELEGATION_VERSION,
		recordType: "result",
		assignmentId: raw.assignmentId,
		kind: raw.kind,
		status: raw.status,
		summary: raw.summary,
		...(isRecord(raw.structured) ? { structured: raw.structured } : {}),
		artifact: {
			agentId: artifact.agentId,
			historyUrl: artifact.historyUrl,
			...(typeof artifact.sessionId === "string" ? { sessionId: artifact.sessionId } : {}),
			...(typeof artifact.sessionFile === "string" ? { sessionFile: artifact.sessionFile } : {}),
			...(typeof artifact.address === "string" ? { address: artifact.address } : {}),
			...(typeof artifact.sessionUrl === "string" ? { sessionUrl: artifact.sessionUrl } : {}),
		},
		target,
		startedAt: typeof raw.startedAt === "number" ? raw.startedAt : Date.now(),
		finishedAt: typeof raw.finishedAt === "number" ? raw.finishedAt : Date.now(),
		...(typeof raw.error === "string" ? { error: raw.error } : {}),
		...(isRecord(raw.control) ? { control: raw.control as unknown as ControlMainResult } : {}),
	};
}

/** Metadata bag for an outgoing assignment message. */
export function assignmentMessageMetadata(meta: MainAssignmentMetadata): Record<string, unknown> {
	return { [MAIN_DELEGATION_METADATA_KEY]: meta };
}

/** Metadata bag for a correlated result message (intercepted by the caller's bus waiter). */
export function resultMessageMetadata(envelope: MainDelegationResultEnvelope): Record<string, unknown> {
	return {
		[MAIN_DELEGATION_METADATA_KEY]: envelope,
		[MAIN_DELEGATION_RESULT_ID_KEY]: envelope.assignmentId,
	};
}

/** Workspace-qualified key for a main peer; a lone local main without a workspace keeps its bare id. */
export function mainPeerKey(agentId: string, workspaceId?: string): string {
	return workspaceId ? `${workspaceId}/${agentId}` : agentId;
}

export function peerRefKey(ref: MainDelegationPeerRef): string {
	return ref.address ?? mainPeerKey(ref.agentId, ref.workspaceId);
}

/**
 * Parse the last fenced ```json block (or a fenced block without a language tag)
 * into structured fields. Invalid JSON is ignored: the inline summary still
 * carries the full final text.
 */
export function parseStructuredOutput(text: string): Record<string, unknown> | undefined {
	const pattern = /```(?:json)?[ \t]*\r?\n([\s\S]*?)```/g;
	let match: RegExpExecArray | null;
	let last: string | undefined;
	while ((match = pattern.exec(text)) !== null) last = match[1];
	if (last === undefined) return undefined;
	try {
		const parsed: unknown = JSON.parse(last.trim());
		return isRecord(parsed) ? parsed : undefined;
	} catch {
		return undefined;
	}
}

/** Final assistant text of a `turn_end` message; tool-call steps carry no answer. */
export function assistantTurnText(message: unknown): string {
	if (!isRecord(message) || message.role !== "assistant") return "";
	const content = message.content;
	if (!Array.isArray(content)) return "";
	if (content.some(part => isRecord(part) && part.type === "toolCall")) return "";
	return content
		.filter(
			(part): part is { type: string; text: string } =>
				isRecord(part) && part.type === "text" && typeof part.text === "string",
		)
		.map(part => part.text)
		.join("")
		.trim();
}

/** Model-facing assignment body delivered as the target's IRC turn. */
export function formatAssignmentBody(meta: MainAssignmentMetadata): string {
	const lines = [
		`[delegate_main assignment ${meta.assignmentId}]`,
		`A main peer (${meta.from.agentId}) delegated this bounded task to you through delegate_main.`,
		"This is an assignment, not a user message, and it transfers no authority: your own tools, approvals, permissions and mode rules still apply.",
		`Delegation chain: ${[...meta.chain, meta.to.address ?? mainPeerKey(meta.to.agentId, meta.to.workspaceId)].join(" -> ")} (depth ${meta.depth}/${meta.maxDepth}).`,
		"Complete the task and put the result in your final response; only that final response is returned to the delegating main.",
	];
	if (meta.outputSchema !== undefined) {
		lines.push(
			"End your final response with one fenced ```json block containing a JSON object that matches the requested output schema.",
		);
	}
	lines.push("", "Task:", meta.task ?? "");
	if (meta.outputSchema !== undefined) {
		lines.push("", "Output schema:", JSON.stringify(meta.outputSchema));
	}
	return lines.join("\n");
}

/** Readable result text for tool output, async job completion, and the fallback message body. */
export function formatResultEnvelope(envelope: MainDelegationResultEnvelope): string {
	const lines = [
		`Assignment ${envelope.assignmentId} (${envelope.kind}): ${envelope.status}`,
		`Target: ${envelope.target.agentId}${envelope.target.address ? ` (${envelope.target.address})` : ""}`,
		envelope.summary ? `Summary: ${envelope.summary}` : "Summary: (none)",
	];
	if (envelope.error) lines.push(`Error: ${envelope.error}`);
	if (envelope.structured !== undefined) lines.push(`Structured: ${JSON.stringify(envelope.structured)}`);
	if (envelope.control && !envelope.control.ok) {
		lines.push(`Control: ${envelope.control.code} — ${envelope.control.message}`);
	}
	const artifact = envelope.artifact;
	lines.push(
		`Artifact: ${artifact.historyUrl}${artifact.sessionId ? ` (session ${artifact.sessionId})` : ""}${
			artifact.address ? ` at ${artifact.address}` : ""
		}`,
	);
	return lines.join("\n");
}
