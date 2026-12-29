/**
 * Tool-call macro recording state (ADR-0235).
 *
 * A recording captures top-level tool calls that complete successfully in one
 * session, with start-to-start delays. Operation sources wrap computer control
 * as tool calls; the main agent reads this negotiation draft, simplifies it,
 * and composes a reusable script tool through the existing creation modes.
 */
export interface MacroStep {
	tool: string;
	args: Record<string, unknown>;
	delayMs: number;
}

export interface RecordedMacro {
	version: 1;
	name: string;
	createdAt: string;
	steps: MacroStep[];
}

interface PendingCall {
	tool: string;
	args: Record<string, unknown>;
	startedAt: number;
}

interface CompletedCall {
	tool: string;
	args: Record<string, unknown>;
	startedAt: number;
}

interface RecordingState {
	name: string;
	startedAt: number;
	completed: CompletedCall[];
	pending: Map<string, PendingCall>;
}

export const MACRO_NAME_PATTERN = /^[a-z0-9][a-z0-9._-]{0,63}$/;

/** Tools that must never become macro steps (recursion, interactive control, bookkeeping). */
const IGNORED_TOOLS = new Set(["macro_run", "ask", "yield", "todo", "tracking_update"]);

const recordings = new WeakMap<object, RecordingState>();

export function assertMacroName(name: string): string {
	const normalized = name.trim().toLowerCase();
	if (!MACRO_NAME_PATTERN.test(normalized)) {
		throw new Error(
			`Invalid macro name "${name}": use 1-64 lowercase letters, digits, dots, underscores, or hyphens, starting with a letter or digit.`,
		);
	}
	return normalized;
}

function cloneArgs(args: Record<string, unknown>): Record<string, unknown> | undefined {
	try {
		return structuredClone(args);
	} catch {
		try {
			return JSON.parse(JSON.stringify(args)) as Record<string, unknown>;
		} catch {
			return undefined;
		}
	}
}

/** Start recording tool calls in `session`. One active recording per session. */
export function startMacroRecording(session: object, name: string): void {
	const normalized = assertMacroName(name);
	if (recordings.has(session)) {
		throw new Error(`Already recording macro "${recordings.get(session)!.name}"; stop it first.`);
	}
	recordings.set(session, {
		name: normalized,
		startedAt: Date.now(),
		completed: [],
		pending: new Map(),
	});
}

/** Current recording status, or undefined when not recording. */
export function macroRecordingStatus(session: object): { name: string; steps: number; elapsedMs: number } | undefined {
	const state = recordings.get(session);
	if (!state) return undefined;
	return { name: state.name, steps: state.completed.length, elapsedMs: Date.now() - state.startedAt };
}

/** Stop recording and return the recorded macro, or undefined when nothing was recording. */
export function stopMacroRecording(session: object): RecordedMacro | undefined {
	const state = recordings.get(session);
	if (!state) return undefined;
	recordings.delete(session);
	const completed = [...state.completed].sort((a, b) => a.startedAt - b.startedAt);
	let previousStart: number | undefined;
	const steps: MacroStep[] = completed.map(call => {
		const delayMs = previousStart === undefined ? 0 : Math.max(0, call.startedAt - previousStart);
		previousStart = call.startedAt;
		return { tool: call.tool, args: call.args, delayMs };
	});
	return {
		version: 1,
		name: state.name,
		createdAt: new Date(state.startedAt).toISOString(),
		steps,
	};
}

/** Record a tool call start when recording is active. */
export function recordMacroToolStart(
	session: object,
	toolCallId: string,
	toolName: string,
	args: Record<string, unknown>,
): void {
	const state = recordings.get(session);
	if (!state || IGNORED_TOOLS.has(toolName)) return;
	const cloned = cloneArgs(args);
	if (!cloned) return;
	state.pending.set(toolCallId, { tool: toolName, args: cloned, startedAt: Date.now() });
}

/** Record a tool call completion; only successful calls become macro steps. */
export function recordMacroToolEnd(
	session: object,
	toolCallId: string,
	args: Record<string, unknown>,
	isError: boolean,
): void {
	const state = recordings.get(session);
	if (!state) return;
	const pending = state.pending.get(toolCallId);
	if (!pending) return;
	state.pending.delete(toolCallId);
	if (isError) return;
	const finalArgs = cloneArgs(args) ?? pending.args;
	state.completed.push({ tool: pending.tool, args: finalArgs, startedAt: pending.startedAt });
}
