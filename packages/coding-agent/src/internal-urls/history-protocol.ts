/**
 * Protocol handler for history:// URLs.
 *
 * Exposes agent transcripts as concise markdown. Live refs render from the
 * in-memory message array; parked refs (session disposed, sessionFile
 * retained) load read-only from the JSONL session file — no writer, no lock.
 *
 * Agents that are no longer in the `AgentRegistry` — one-shot helpers
 * unregistered after `finalizeSubagentLifecycle` (`keepAlive: false`, e.g. the
 * `eval` `agent()` bridge), agents released via the Agent Hub / vibe kill, or
 * any agent after a session resume — remain reachable: `resolve`, `complete`,
 * and the index all fall back to scanning artifacts dirs for `<id>.jsonl`,
 * mirroring how `agent://` reads `.md` outputs straight off disk.
 *
 * URL forms:
 * - history:// - Index of all registry + on-disk agents (id, status, kind, last activity)
 * - history://<agentId> - Transcript of that agent (`session/transcript-view.ts`):
 *   complete by default; `?detail=`, `?budget=`, `?turns=`, `?only=user`,
 *   `?group=turn`, and `?since=`/`?until=` compact or narrow it
 * - history://current/full - Full, caller-bound current branch history (experimental);
 *   bare history://current reads the same unless an agent is named `current`
 */
import type { AgentMessage } from "@linxiraos/pi-agent-core";
import type { AssistantMessage } from "@linxiraos/pi-ai";
import * as path from "node:path";
import { LRUCache } from "@linxiraos/pi-utils/lru";
import { readerIncludesThinking, textWithoutThinking } from "@linxiraos/zeta-compact";
import type { AgentRef } from "../registry/agent-registry";
import { AgentRegistry } from "../registry/agent-registry";
import { addressabilityDenial, isDirectlyAddressable } from "../registry/addressability";
import { ensurePersistedRoster } from "../registry/persisted-agents";
import { callingAgentRef } from "./context";
import {
	renderTranscriptMessages,
	TRANSCRIPT_GROUPS,
	TRANSCRIPT_KINDS,
	TRANSCRIPT_LEVELS,
	type TranscriptDetailRequest,
	type TranscriptDetails,
	type TranscriptGroup,
	type TranscriptViewOptions,
} from "../session/transcript-view";
import {
	bashExecutionToText,
	pythonExecutionToText,
	type BashExecutionMessage,
	type BranchSummaryMessage,
	type CompactionSummaryMessage,
	type CustomMessage,
	type FileMentionMessage,
	type HookMessage,
	type PythonExecutionMessage,
} from "../session/messages";
import {
	conversationProvenance,
	describeConversation,
	extendBranchWithPriorSegments,
	findUserMessagesByEntryId,
	findUserMessagesByFingerprint,
	listAllSessionEntrySources,
	loadConversationMessagesReadOnly,
	sortUserMessageMatches,
	withProvenanceAfterHeading,
	type NonUserEntryMatch,
	type SessionEntrySource,
} from "../session/conversation-loader";
import type { SessionEntry } from "../session/session-entries";
import { parseTimeWindowQuery } from "../session/time-window";
import historyPromptDoc from "../prompts/internal-urls/history.md" with { type: "text" };
import { artifactsDirsFromRegistry, sessionFilesFromDisk } from "./registry-helpers";
import {
	nonUserEntryReason,
	parseEntryQuery,
	parseFingerprintQuery,
	renderAmbiguousUserMatches,
	renderUnavailableUserLookup,
	renderUserMessageMatch,
	userLookupCompaction,
	type UserLookupRenderOptions,
} from "./session-protocol";
import type {
	InternalResource,
	InternalUrl,
	ProtocolHandler,
	ResolveContext,
	SchemeSpec,
	UrlCompletion,
} from "./types";

/**
 * On-disk transcript ids for `complete()`, keyed by the scanned dir set.
 * Completion runs per keystroke and the scan is recursive, so a short reuse
 * window replaces a full rescan on every key.
 */
const completionDiskIds = new LRUCache<string, Promise<string[]>>({ max: 8, ttl: 2000 });

function diskIdsForCompletion(): Promise<string[]> {
	const key = artifactsDirsFromRegistry().join("\0");
	const cached = completionDiskIds.get(key);
	if (cached) return cached;
	const ids = sessionFilesFromDisk().then(files => [...files.keys()]);
	completionDiskIds.set(key, ids);
	ids.catch(() => completionDiskIds.delete(key));
	return ids;
}

/**
 * Detail of a bare `history://<id>`: user and assistant text whole, calls one
 * line each, thinking and results left out.
 */
const COMPLETE_DETAIL: TranscriptDetails = {
	user: "full",
	assistant: "full",
	thinking: "omit",
	call: "normal",
	result: "omit",
};
/** Smallest `?budget=`, as for `archive.transcript`. */
const MIN_BUDGET = 500;

/**
 * Transcript view options of a `history://<id>` URL. Bare, the view is
 * {@link COMPLETE_DETAIL} without a budget, so `grep` and line selectors see
 * every turn. `?detail=` (`brief`, or `user:full,call:brief`), `?budget=`
 * (characters; kinds left to `auto` compact until it fits), `?turns=`
 * (`-1`, `3,5`), `?only=user`, and `?since=`/`?until=` work as in
 * `archive.transcript`.
 *
 * @throws {Error} when a parameter is malformed.
 */
function historyViewOptions(url: InternalUrl, title: string): TranscriptViewOptions {
	const detail = url.searchParams.get("detail");
	const budget = url.searchParams.get("budget");
	const turns = url.searchParams.get("turns");
	const only = url.searchParams.get("only");
	const group = url.searchParams.get("group");
	return {
		budget: budget === null ? Number.POSITIVE_INFINITY : parseBudget(budget),
		detail: detail !== null ? parseDetail(detail) : budget !== null ? "auto" : COMPLETE_DETAIL,
		turns: turns === null ? undefined : parseTurns(turns),
		only: only !== null ? parseOnly(only) : undefined,
		group: group !== null ? parseGroup(group) : undefined,
		window: parseTimeWindowQuery("history", {
			since: url.searchParams.get("since"),
			until: url.searchParams.get("until"),
		}),
		title,
	};
}

function parseGroup(text: string): TranscriptGroup {
	const group = TRANSCRIPT_GROUPS.find(candidate => candidate === text.trim().toLowerCase());
	if (!group) throw new Error(`history:// group must be "turn"; got "${text}"`);
	return group;
}

function parseOnly(text: string): "user" {
	if (text.trim().toLowerCase() === "user") return "user";
	throw new Error(`Invalid history:// only "${text}". Expected "user".`);
}

/** `brief`, `brief,user:full`, or per-kind `user:full,call:brief`. */
function parseDetail(text: string): TranscriptDetailRequest {
	const request: Partial<Record<(typeof TRANSCRIPT_KINDS)[number], (typeof TRANSCRIPT_LEVELS)[number]>> = {};
	let sawPair = false;
	let defaultLevel: (typeof TRANSCRIPT_LEVELS)[number] | undefined;
	for (const part of text.split(",")) {
		const all = TRANSCRIPT_LEVELS.find(level => level === part);
		if (all) {
			defaultLevel = all;
			continue;
		}
		const [name, value] = part.split(":");
		const kind = TRANSCRIPT_KINDS.find(candidate => candidate === name);
		const level = TRANSCRIPT_LEVELS.find(candidate => candidate === value);
		if (!kind || !level) {
			throw new Error(
				`history:// detail takes ${TRANSCRIPT_LEVELS.join(", ")}, or kind:level pairs like user:full,call:brief; got "${text}"`,
			);
		}
		sawPair = true;
		request[kind] = level;
	}
	if (!sawPair && defaultLevel !== undefined) return defaultLevel;
	return defaultLevel === undefined || defaultLevel === "auto" ? request : { ...request, default: defaultLevel };
}

function parseBudget(text: string): number {
	const budget = /^\d+$/.test(text) ? Number(text) : Number.NaN;
	if (!(budget >= MIN_BUDGET)) {
		throw new Error(`history:// budget must be a whole number of characters, at least ${MIN_BUDGET}; got "${text}"`);
	}
	return budget;
}

/** `3` (one turn), `3,5` (inclusive); negatives count back from the last turn. */
function parseTurns(text: string): number | [number, number] {
	const match = /^(-?\d+)(?:,(-?\d+))?$/.exec(text);
	if (!match) throw new Error(`history:// turns takes a turn or a range like 3,5 or -3,-1; got "${text}"`);
	return match[2] === undefined ? Number(match[1]) : [Number(match[1]), Number(match[2])];
}

/** Registry lookup for a `history://<id>` URL, bound to the caller's root. */
interface RefLookup {
	ref?: AgentRef;
	/** Registered, non-advisor refs the caller may address directly. */
	visible: AgentRef[];
	/** Registered refs outside a coordinator caller's first-level boundary. */
	hidden: AgentRef[];
	/** The coordinating caller, when the caller is a top-level main. */
	caller?: AgentRef;
	/** Caller root's artifact dir, scanned first by on-disk fallbacks. */
	preferredArtifactDir?: string;
}

/** In-memory persisted entries of a live agent session, when its manager exposes them. */
function liveEntriesOfRef(ref: AgentRef): SessionEntry[] | undefined {
	const manager = ref.session?.sessionManager as { getEntries?: () => SessionEntry[] } | undefined;
	if (!manager || typeof manager.getEntries !== "function") return undefined;
	try {
		return manager.getEntries();
	} catch {
		return undefined;
	}
}

/** One entry-lookup source for a registered ref: its retained file and/or live entries. */
function historySourceForRef(ref: AgentRef): SessionEntrySource | undefined {
	const liveEntries = liveEntriesOfRef(ref);
	const filePath = ref.sessionFile ?? ref.session?.sessionFile ?? undefined;
	if (!filePath && (!liveEntries || liveEntries.length === 0)) return undefined;
	let sessionId = ref.id;
	try {
		sessionId = ref.session?.sessionManager?.getSessionId?.() ?? ref.id;
	} catch {
		// A proxy handle without a readable session id still resolves by its agent id.
	}
	return {
		id: ref.id,
		session: sessionId,
		kind: "history" as const,
		...(filePath ? { filePath } : {}),
		...(liveEntries ? { liveEntries } : {}),
		liveSegmentId: sessionId,
	};
}

/** Every registered and on-disk history transcript as entry-lookup sources. */
async function historySourcesFromRoster(roster: RefLookup): Promise<SessionEntrySource[]> {
	const sources: SessionEntrySource[] = [];
	const seenFiles = new Set<string>();
	const hiddenIds = new Set(roster.hidden.map(ref => ref.id.toLowerCase()));
	const hiddenFiles = new Set(roster.hidden.flatMap(ref => (ref.sessionFile ? [path.resolve(ref.sessionFile)] : [])));
	for (const ref of roster.visible) {
		const source = historySourceForRef(ref);
		if (!source) continue;
		if (source.filePath) seenFiles.add(path.resolve(source.filePath));
		sources.push(source);
	}
	let disk: Map<string, string> = new Map();
	try {
		disk = await sessionFilesFromDisk(roster.preferredArtifactDir);
	} catch {
		disk = new Map();
	}
	for (const [id, file] of disk) {
		const resolved = path.resolve(file);
		if (seenFiles.has(resolved) || hiddenIds.has(id.toLowerCase()) || hiddenFiles.has(resolved)) continue;
		seenFiles.add(resolved);
		sources.push({ id, session: id, kind: "history", filePath: file });
	}
	return sources;
}

/** Drop sources that name or point at a ref outside a coordinator caller's boundary. */
function withoutHiddenSources(
	sources: Iterable<SessionEntrySource>,
	hidden: readonly AgentRef[],
): SessionEntrySource[] {
	if (hidden.length === 0) return [...sources];
	const ids = new Set(hidden.map(ref => ref.id.toLowerCase()));
	const files = new Set(hidden.flatMap(ref => (ref.sessionFile ? [path.resolve(ref.sessionFile)] : [])));
	return [...sources].filter(
		source =>
			!ids.has(source.id.toLowerCase()) &&
			!ids.has(source.session.toLowerCase()) &&
			!(source.filePath !== undefined && files.has(path.resolve(source.filePath))),
	);
}

function historyLookupFailureReason(
	targetId: string,
	targetError: string | undefined,
	entryId: string | undefined,
	fingerprint: string | undefined,
	primaryResolved: boolean,
): string {
	const parts: string[] = [];
	if (targetError) parts.push(targetError);
	if (entryId !== undefined) {
		if (targetId && primaryResolved && !targetError) {
			parts.push(`Entry "${entryId}" was not found in history "${targetId}" or in any other transcript.`);
		} else {
			parts.push(`No transcript contains entry "${entryId}".`);
		}
	}
	if (fingerprint !== undefined) {
		if (targetId && primaryResolved && !targetError) {
			parts.push(
				`No persisted user message in history "${targetId}" or any other transcript matched fingerprint ${fingerprint}.`,
			);
		} else {
			parts.push(`No persisted user message matched fingerprint ${fingerprint}.`);
		}
	}
	return parts.length > 0 ? parts.join(" ") : "No persisted user message matched the query.";
}

/**
 * `full` for `history://current/full`, `bare` for `history://current` (which
 * means the same unless an agent is named `current`), undefined for any other
 * id; throws for any other `current/<path>`.
 */
function currentRoute(url: InternalUrl): "full" | "bare" | undefined {
	const agentId = url.rawHost || url.hostname;
	if (agentId.toLowerCase() !== "current") return undefined;
	if (!url.pathname || url.pathname === "/") return "bare";
	if (url.pathname !== "/full" || url.search || url.hash) {
		throw new Error("Invalid history://current route; use exactly history://current/full (selectors may follow it)");
	}
	return "full";
}

/** Humanize a last-activity timestamp as `Ns/Nm/Nh/Nd ago`. */
function formatAgo(timestamp: number): string {
	const diffMs = Math.max(0, Date.now() - timestamp);
	const secs = Math.floor(diffMs / 1000);
	if (secs < 60) return `${secs}s ago`;
	const mins = Math.floor(secs / 60);
	if (mins < 60) return `${mins}m ago`;
	const hours = Math.floor(mins / 60);
	if (hours < 24) return `${hours}h ago`;
	return `${Math.floor(hours / 24)}d ago`;
}

/** One row of the history index — either a registered ref or a disk-only transcript. */
interface IndexEntry {
	id: string;
	status: string;
	kind: string;
	parent: string;
	lastActivity: string;
}

function jsonFence(text: string): string {
	let longestBacktickRun = 0;
	for (const match of text.matchAll(/`+/g)) {
		longestBacktickRun = Math.max(longestBacktickRun, match[0].length);
	}
	const fence = "`".repeat(Math.max(3, longestBacktickRun + 1));
	return `${fence}json\n${text}\n${fence}`;
}

function appendTextContent(lines: string[], content: string | readonly { type: string; text?: string }[]): void {
	if (typeof content === "string") {
		lines.push(content);
		return;
	}
	for (const block of content) {
		if (block.type === "text" && typeof block.text === "string") lines.push(block.text);
		else if (block.type === "image") lines.push("[image]");
	}
}

/** A summary as the reader may see it: snapcompact `¶think:` sections go when it excludes reasoning. */
function summaryText(text: string, includeThinking: boolean): string {
	return includeThinking ? text : textWithoutThinking(text);
}

function appendRawMessage(lines: string[], message: AgentMessage, includeThinking: boolean): void {
	switch (message.role) {
		case "user":
		case "developer":
			lines.push(`### ${message.role}`);
			appendTextContent(lines, message.content);
			return;
		case "assistant": {
			const assistantMessage = message as AssistantMessage;
			lines.push("### assistant");
			for (const block of assistantMessage.content) {
				if (block.type === "text") lines.push(block.text);
				else if (block.type === "thinking") {
					if (includeThinking) lines.push("<thinking>", block.thinking, "</thinking>");
				} else if (block.type === "toolCall") {
					lines.push(`#### tool call: ${block.name} (${block.id})`);
					lines.push(jsonFence(JSON.stringify(block.arguments, null, 2) ?? "null"));
				} else if (block.type === "redactedThinking") {
					// Opaque provider-encrypted reasoning: keep a marker for the
					// block's presence, not the undecipherable blob.
					lines.push(`[redacted thinking: ${block.data.length} chars omitted]`);
				} else if (block.type === "anthropicServerTool") {
					// Serialize the complete retained server block. Reconstructing a
					// projected subset silently drops metadata (e.g. `caller`) that
					// recovery may need, and server-side search results can hold the
					// only copy of research from before the rollover.
					lines.push(`#### server tool: ${block.block.type}`);
					lines.push(jsonFence(JSON.stringify(block.block, null, 2) ?? "null"));
				} else if (block.type === "image") {
					// Metadata only: base64 bytes are not recoverable text and would
					// dominate the rendered history.
					lines.push(`[image: ${block.mimeType}, ${block.data.length} base64 chars omitted]`);
				} else if (block.type === "fallback") {
					lines.push(`[provider fallback: ${block.from.model} to ${block.to.model}]`);
				}
			}
			return;
		}
		case "toolResult":
			lines.push(`### tool result: ${message.toolName} (${message.toolCallId})${message.isError ? " [error]" : ""}`);
			appendTextContent(lines, message.content);
			return;
		case "bashExecution": {
			const bashMessage = message as BashExecutionMessage;
			lines.push(
				"### bash execution",
				bashExecutionToText(bashMessage),
				jsonFence(
					JSON.stringify(
						{
							exitCode: bashMessage.exitCode,
							cancelled: bashMessage.cancelled,
							truncated: bashMessage.truncated,
							meta: bashMessage.meta,
							imageCount: bashMessage.images?.length ?? 0,
						},
						null,
						2,
					) ?? "null",
				),
			);
			return;
		}
		case "pythonExecution": {
			const pythonMessage = message as PythonExecutionMessage;
			lines.push(
				"### python execution",
				pythonExecutionToText(pythonMessage),
				jsonFence(
					JSON.stringify(
						{
							exitCode: pythonMessage.exitCode,
							cancelled: pythonMessage.cancelled,
							truncated: pythonMessage.truncated,
							meta: pythonMessage.meta,
						},
						null,
						2,
					) ?? "null",
				),
			);
			return;
		}
		case "custom":
		case "hookMessage": {
			const customMessage = message as CustomMessage | HookMessage;
			lines.push(`### ${customMessage.role} (${customMessage.customType})`);
			appendTextContent(lines, customMessage.content);
			return;
		}
		case "branchSummary": {
			const branchSummary = message as BranchSummaryMessage;
			lines.push(
				`### branch summary (from ${branchSummary.fromId})`,
				summaryText(branchSummary.summary, includeThinking),
			);
			return;
		}
		case "compactionSummary": {
			const compactionSummary = message as CompactionSummaryMessage;
			lines.push(
				`### compaction summary (${compactionSummary.tokensBefore} tokens before)`,
				summaryText(compactionSummary.summary, includeThinking),
			);
			return;
		}
		case "fileMention": {
			const fileMention = message as FileMentionMessage;
			lines.push("### file mention");
			for (const file of fileMention.files) {
				lines.push(`<file path="${file.path}">`);
				if (file.content) lines.push(file.content);
				if (file.image) lines.push("[image]");
				lines.push("</file>");
			}
			return;
		}
		default:
			lines.push(jsonFence(JSON.stringify(message, null, 2) ?? "null"));
			return;
	}
}

function renderRawEntry(lines: string[], entry: SessionEntry, includeThinking: boolean): void {
	lines.push(
		`## Entry ${entry.id} · ${entry.type}`,
		"",
		`Parent: ${entry.parentId ?? "root"}`,
		`Timestamp: ${entry.timestamp}`,
		"",
	);
	if (entry.type === "message") {
		appendRawMessage(lines, entry.message, includeThinking);
		return;
	}
	if (entry.type === "compaction") {
		lines.push(
			"> Context window boundary: compaction",
			"",
			`First kept entry: ${entry.firstKeptEntryId}`,
			`Tokens before: ${entry.tokensBefore}`,
			"",
			summaryText(entry.summary, includeThinking),
		);
		return;
	}
	if (entry.type === "reset_boundary") {
		lines.push("> Context window boundary: reset");
		return;
	}
	if (entry.type === "branch_summary") {
		lines.push(`From entry: ${entry.fromId}`, "", summaryText(entry.summary, includeThinking));
		return;
	}
	lines.push(jsonFence(JSON.stringify(entry, null, 2) ?? "null"));
}

/**
 * Render every persisted entry on the caller's live branch without the
 * compaction filters that shape model context. Each block begins with the
 * durable session-entry id, making references unambiguous across compactions
 * and branch rewinds. `includeThinking: false` leaves assistant reasoning out,
 * for a reader whose classifier refuses its own reasoning quoted back as text
 * (`classifier-cot-extraction`, Claude's `reasoning_extraction`).
 *
 * `source` and `provenance` annotate a view whose live branch was extended
 * with the conversation's earlier on-disk segments; the defaults describe a
 * purely in-memory branch.
 */
export function formatCurrentBranchFullHistory(
	entries: readonly SessionEntry[],
	options: {
		includeThinking: boolean;
		/** Overrides the source sentence under the heading. */
		source?: string;
		/** Extra provenance lines printed after the source sentence. */
		provenance?: readonly string[];
	} = { includeThinking: true },
): string {
	const lines = [
		"# Current branch — full history",
		"",
		`Source: ${options.source ?? "caller-bound live session branch. Context-window boundaries are retained below; this view never uses a registry or on-disk fallback."}`,
		"",
	];
	if (options.provenance && options.provenance.length > 0) lines.push(...options.provenance, "");
	for (const entry of entries) {
		renderRawEntry(lines, entry, options.includeThinking);
		lines.push("");
	}
	return `${lines.join("\n").trim()}\n`;
}

/**
 * Handler for history:// URLs.
 *
 * Resolves agent ids against the global AgentRegistry, then falls back to
 * on-disk `.jsonl` transcripts, serving read-only history for live, parked,
 * and unregistered agents alike.
 */
export class HistoryProtocolHandler implements ProtocolHandler {
	readonly scheme = "history";
	readonly spec: SchemeSpec = { backing: "virtual", selectors: "lines", immutable: false, linkable: true };

	promptDoc(): string {
		return historyPromptDoc.trim();
	}

	/**
	 * The JSONL session file the transcript is rendered from. The index and
	 * `history://current/full` render from memory, so they locate to null, as
	 * do live agents without a session file and unknown ids.
	 */
	async locate(url: InternalUrl, context?: ResolveContext): Promise<string | null> {
		const current = currentRoute(url);
		if (current === "full") return null;
		const agentId = url.rawHost || url.hostname;
		if (!agentId) return null;
		const { ref, hidden, preferredArtifactDir } = await this.#lookup(agentId, context);
		const lower = agentId.toLowerCase();
		// A nested descendant has no direct history endpoint for its coordinator;
		// returning null lets resolve() report the boundary instead of leaking a
		// transcript path through the read tool's fast path.
		if (hidden.some(candidate => candidate.id.toLowerCase() === lower)) return null;
		if (!ref && current === "bare") return null;
		if (ref?.sessionFile) return ref.sessionFile;
		if (ref?.session) return null;
		return (await this.#findOnDisk(ref?.id ?? agentId, preferredArtifactDir))?.file ?? null;
	}

	/**
	 * The registry roster as the caller sees it: the caller root's persisted
	 * roster is refreshed first, and its artifact dir leads every on-disk scan.
	 * Both the bare index and `history://<id>` lookups read this one source.
	 */
	async #roster(context: ResolveContext | undefined): Promise<Omit<RefLookup, "ref">> {
		const registry = AgentRegistry.global();
		// A caller resolving a possibly-parked id refreshes its own root's
		// persisted roster first: a same-named parked ref restored by another
		// root's scan must not be served (or listed as known) in its place.
		// The refresh is latched per root, so a settled roster never re-scans.
		const rootSessionFile = context?.sessionFile
			? await ensurePersistedRoster(registry, context.sessionFile)
			: undefined;
		// On-disk fallbacks scan the caller root's artifact directory first, so a
		// same-named transcript restored by another root's scan never shadows
		// this caller's own on-disk transcript.
		const preferredArtifactDir = rootSessionFile?.slice(0, -".jsonl".length);
		// Advisor transcripts are observability-only — surfaced in the Agent Hub, never
		// in the agent-facing roster. Hide them from the index, lookup, and completions.
		// A coordinating caller sees peer mains and its own direct first-level
		// workers; deeper descendants stay in the Team aggregate surfaces only.
		const caller = callingAgentRef(registry, context);
		const hidden: AgentRef[] = [];
		const visible: AgentRef[] = [];
		for (const ref of registry.list()) {
			if (ref.kind === "advisor") continue;
			if (caller && !isDirectlyAddressable(caller, ref)) hidden.push(ref);
			else visible.push(ref);
		}
		return { visible, hidden, caller, preferredArtifactDir };
	}

	/**
	 * Find the registry ref for `agentId` (exact, then case-insensitive),
	 * skipping advisor transcripts.
	 */
	async #lookup(agentId: string, context: ResolveContext | undefined): Promise<RefLookup> {
		const { visible, hidden, caller, preferredArtifactDir } = await this.#roster(context);
		let ref = AgentRegistry.global().get(agentId);
		if (ref?.kind === "advisor") ref = undefined;
		if (ref && hidden.some(candidate => candidate.id === agentId)) ref = undefined;
		if (!ref) {
			// Case-insensitive fallback: agent ids are human-typed (e.g. AuthLoader).
			const lower = agentId.toLowerCase();
			ref = visible.find(candidate => candidate.id.toLowerCase() === lower);
		}
		return { ref, visible, hidden, caller, preferredArtifactDir };
	}

	/** Reject a direct read of a registered ref outside a coordinator's boundary. */
	async #assertAddressable(agentId: string, context: ResolveContext | undefined): Promise<void> {
		const { hidden, caller } = await this.#roster(context);
		if (!caller) return;
		const lower = agentId.toLowerCase();
		const blocked = hidden.find(ref => ref.id === agentId || ref.id.toLowerCase() === lower);
		if (blocked) throw new Error(addressabilityDenial(caller, blocked));
	}

	async #resolveCurrentFull(url: InternalUrl, context: ResolveContext | undefined): Promise<InternalResource> {
		if (!context?.experimentalContextManagement) {
			throw new Error(
				"history://current/full is available only when compaction.experimentalContextManagement is enabled; " +
					"list agent transcripts with history://",
			);
		}
		const branch = context.getSessionBranch?.();
		if (!branch) {
			throw new Error("history://current/full requires a bound live session branch");
		}
		// The caller reads its own branch: reasoning goes back to the model that wrote it.
		const reader = context.session?.getActiveModel?.();
		// The live branch starts at the current segment; extend it with the
		// conversation's earlier segments so a rotated conversation stays
		// readable through this URI, as its callers were promised.
		const extended = await extendBranchWithPriorSegments(branch, context.sessionFile);
		const conversation = extended.conversation;
		const content = formatCurrentBranchFullHistory(extended.entries, {
			includeThinking: reader !== undefined && readerIncludesThinking(reader),
			...(conversation
				? {
						source:
							"caller-bound live session branch extended with the conversation's earlier on-disk segments (read-only). Context-window boundaries are retained below.",
						provenance: [
							`Conversation ${conversation.session} segments (oldest → newest): ${conversation.segments.map(segment => segment.id).join(", ")}`,
						],
					}
				: {}),
		});
		return {
			url: url.href,
			content,
			contentType: "text/markdown",
			size: Buffer.byteLength(content, "utf-8"),
			notes: [
				conversation
					? `Source: caller-bound live session branch (full, uncompacted) · ${conversation.segments.length} segments`
					: "Source: caller-bound live session branch (full, uncompacted)",
			],
		};
	}
	async #resolveEntryLookup(
		url: InternalUrl,
		context: ResolveContext | undefined,
		agentId: string,
		current: "full" | "bare" | undefined,
		entryId: string | undefined,
		fingerprint: string | undefined,
		viewOptions: TranscriptViewOptions,
	): Promise<InternalResource> {
		const cwd = context?.cwd ?? process.cwd();
		const compaction = userLookupCompaction(url, viewOptions);
		const renderOptions = (matchLabel: string, note?: string): UserLookupRenderOptions => ({
			url: url.href,
			scheme: "history",
			...(agentId ? { targetId: agentId } : {}),
			matchLabel,
			...(note ? { note } : {}),
			...compaction,
			preferredCwd: cwd,
		});

		let primarySource: SessionEntrySource | undefined;
		let targetError: string | undefined;
		if (agentId) {
			const { ref, preferredArtifactDir } = await this.#lookup(agentId, context);
			if (ref) {
				primarySource = historySourceForRef(ref);
				if (!primarySource) {
					let disk: { id: string; file: string } | undefined;
					try {
						disk = await this.#findOnDisk(ref.id, preferredArtifactDir);
					} catch {
						disk = undefined;
					}
					if (disk) {
						primarySource = { id: disk.id, session: disk.id, kind: "history", filePath: disk.file };
					} else {
						targetError = `Agent ${ref.id} has no transcript: session is gone and no session file was retained.`;
					}
				}
			} else if (current === "bare" && agentId.toLowerCase() === "current") {
				const branch = context?.getSessionBranch?.();
				if (branch && branch.length > 0) {
					const sessionId = context?.sessionId ?? "current";
					primarySource = {
						id: "current",
						session: sessionId,
						kind: "history",
						...(context?.sessionFile ? { filePath: context.sessionFile } : {}),
						liveEntries: branch,
						liveSegmentId: sessionId,
					};
				} else {
					targetError = "Current session branch is unavailable (no bound live session).";
				}
			} else {
				let disk: { id: string; file: string } | undefined;
				try {
					disk = await this.#findOnDisk(agentId, preferredArtifactDir);
				} catch {
					disk = undefined;
				}
				if (disk) {
					primarySource = { id: disk.id, session: disk.id, kind: "history", filePath: disk.file };
				} else {
					targetError = `History id "${agentId}" was not found (the agent or its transcript may have been deleted, moved, or renamed).`;
				}
			}
		}

		let primaryNonUser: NonUserEntryMatch[] = [];
		if (entryId !== undefined) {
			if (primarySource) {
				const result = await findUserMessagesByEntryId([primarySource], entryId);
				if (result.readableSources === 0) {
					targetError = `History transcript "${agentId}" could not be read (it may have been deleted or moved).`;
				} else if (result.matches.length > 0) {
					return result.matches.length === 1
						? renderUserMessageMatch(result.matches[0]!, renderOptions("history + entry"))
						: renderAmbiguousUserMatches(result.matches, renderOptions("history + entry"));
				} else {
					primaryNonUser = result.nonUserMatches;
				}
			}

			const roster = await this.#roster(context);
			const historySources = await historySourcesFromRoster(roster);
			const sessionSources = withoutHiddenSources(await listAllSessionEntrySources(), roster.hidden);
			const globalResult = await findUserMessagesByEntryId([...sessionSources, ...historySources], entryId);
			if (globalResult.matches.length > 0) {
				const note = targetError
					? `${targetError} Matched by global entry search instead.`
					: agentId && primarySource
						? `Entry "${entryId}" was not found in history "${agentId}"; matched by global entry search.`
						: undefined;
				const label = targetError ? "global entry search (history id unavailable)" : "global entry search";
				return globalResult.matches.length === 1
					? renderUserMessageMatch(globalResult.matches[0]!, renderOptions(label, note))
					: renderAmbiguousUserMatches(globalResult.matches, renderOptions(label, note));
			}

			const nonUser = primaryNonUser.length > 0 ? primaryNonUser : globalResult.nonUserMatches;
			if (fingerprint === undefined) {
				if (nonUser.length > 0) {
					const first = nonUser[0]!;
					return renderUnavailableUserLookup({
						url: url.href,
						scheme: "history",
						...(agentId ? { targetId: agentId } : {}),
						entryId,
						reason: `${nonUserEntryReason(first, "history")}${nonUser.length > 1 ? ` (${nonUser.length} matching entries were not user messages.)` : ""}`,
					});
				}
				return renderUnavailableUserLookup({
					url: url.href,
					scheme: "history",
					...(agentId ? { targetId: agentId } : {}),
					entryId,
					reason: historyLookupFailureReason(
						agentId,
						targetError,
						entryId,
						undefined,
						primarySource !== undefined,
					),
				});
			}
		}

		if (fingerprint !== undefined) {
			if (primarySource) {
				const result = await findUserMessagesByFingerprint([primarySource], fingerprint);
				if (result.matches.length > 0) {
					return result.matches.length === 1
						? renderUserMessageMatch(result.matches[0]!, renderOptions("fingerprint search"))
						: renderAmbiguousUserMatches(result.matches, renderOptions("fingerprint search"));
				}
			}
			const roster = await this.#roster(context);
			const historySources = await historySourcesFromRoster(roster);
			const sessionSources = withoutHiddenSources(await listAllSessionEntrySources(), roster.hidden);
			const globalResult = await findUserMessagesByFingerprint([...sessionSources, ...historySources], fingerprint);
			if (globalResult.matches.length > 0) {
				const note = targetError
					? `${targetError} Matched by global fingerprint search instead.`
					: agentId && primarySource
						? `No user message in history "${agentId}" matched fingerprint ${fingerprint}; matched by global fingerprint search.`
						: undefined;
				const label = targetError
					? "global fingerprint search (history id unavailable)"
					: "global fingerprint search";
				const ordered = sortUserMessageMatches(globalResult.matches, cwd);
				return ordered.length === 1
					? renderUserMessageMatch(ordered[0]!, renderOptions(label, note))
					: renderAmbiguousUserMatches(ordered, renderOptions(label, note));
			}
			return renderUnavailableUserLookup({
				url: url.href,
				scheme: "history",
				...(agentId ? { targetId: agentId } : {}),
				...(entryId !== undefined ? { entryId } : {}),
				fingerprint,
				reason: historyLookupFailureReason(agentId, targetError, entryId, fingerprint, primarySource !== undefined),
			});
		}

		return renderUnavailableUserLookup({
			url: url.href,
			scheme: "history",
			...(agentId ? { targetId: agentId } : {}),
			...(entryId !== undefined ? { entryId } : {}),
			reason: historyLookupFailureReason(agentId, targetError, entryId, undefined, primarySource !== undefined),
		});
	}

	async resolve(url: InternalUrl, context?: ResolveContext): Promise<InternalResource> {
		const current = currentRoute(url);
		if (current === "full") return this.#resolveCurrentFull(url, context);
		const agentId = url.rawHost || url.hostname;
		// `current` is the caller's own route, not an addressable id; everything
		// else must stay inside a coordinator's first-level boundary.
		if (agentId && agentId.toLowerCase() !== "current") await this.#assertAddressable(agentId, context);
		const entryId = parseEntryQuery(url, "history");
		const fingerprint = parseFingerprintQuery(url, "history");
		if (entryId !== undefined || fingerprint !== undefined) {
			const viewOptions = historyViewOptions(url, "");
			return this.#resolveEntryLookup(url, context, agentId, current, entryId, fingerprint, viewOptions);
		}
		if (!agentId) {
			const { visible, hidden, preferredArtifactDir } = await this.#roster(context);
			const content = await this.#renderIndex(visible, preferredArtifactDir, hidden);
			return {
				url: url.href,
				content,
				contentType: "text/markdown",
				size: Buffer.byteLength(content, "utf-8"),
			};
		}

		const { ref, visible, preferredArtifactDir } = await this.#lookup(agentId, context);
		// No agent is named `current`: the caller means its own session's history.
		if (!ref && current === "bare") return this.#resolveCurrentFull(url, context);
		if (!ref) {
			// Registry miss — the agent may have been unregistered or lost on resume.
			// Serve its transcript straight from disk if the session file persists.
			const disk = await this.#resolveFromDisk(url, agentId, preferredArtifactDir);
			if (disk) return { ...disk, url: url.href };

			const known = visible.map(candidate => candidate.id);
			const knownStr = known.length > 0 ? known.join(", ") : "none";
			throw new Error(`Unknown agent: ${agentId}\nKnown agents: ${knownStr}\nList all with history://`);
		}

		const notes: string[] = [];
		let messages: readonly AgentMessage[];
		/** Segment provenance when the transcript covers one segment of a rotated conversation. */
		let provenance = "";
		if (ref.session) {
			messages = ref.session.messages;
			notes.push("Source: live session");
			// The live array is the current segment's model context. Name the
			// conversation's other segments rather than passing it off as all of it.
			if (ref.sessionFile) {
				const conversation = await describeConversation(ref.sessionFile);
				if (conversation) {
					provenance = conversationProvenance(
						conversation,
						{ mode: "live", path: path.resolve(ref.sessionFile) },
						`session://${conversation.session}`,
					);
				}
			}
		} else if (ref.sessionFile) {
			// A retained file may be the retained tail of a rotated conversation:
			// stitch its segments instead of reading only the newest file.
			const transcript = await loadConversationMessagesReadOnly(ref.sessionFile);
			messages = transcript.messages;
			notes.push(`Source: session file (read-only, ${ref.status})`);
			provenance = conversationProvenance(
				transcript,
				{ mode: "stitched" },
				transcript.segments.length > 1 ? `session://${transcript.session}` : undefined,
			);
		} else {
			// No live session and no retained sessionFile — try the disk scan before
			// giving up, in case the transcript lingers under an artifacts dir.
			const disk = await this.#resolveFromDisk(url, ref.id, preferredArtifactDir);
			if (disk) return { ...disk, url: url.href };
			if (ref.status === "running") {
				// Registered before its session or JSONL exists: the worker is alive,
				// its transcript just has not been written yet.
				const content = [
					`# ${ref.id} (${ref.status})`,
					"",
					"No transcript has been written yet.",
					`Started ${formatAgo(ref.createdAt)}.`,
					"",
				].join("\n");
				return {
					url: url.href,
					content,
					contentType: "text/markdown",
					size: Buffer.byteLength(content, "utf-8"),
					notes: ["Source: agent registry (no transcript yet)"],
				};
			}
			throw new Error(`Agent ${ref.id} has no transcript: session is gone and no session file was retained`);
		}

		const content = withProvenanceAfterHeading(
			renderTranscriptMessages(messages, historyViewOptions(url, `# ${ref.id} (${ref.status})`)).text,
			provenance,
		);
		if (provenance) notes.push("Scope: a rotated conversation's segments are listed above the transcript");
		return {
			url: url.href,
			content,
			contentType: "text/markdown",
			size: Buffer.byteLength(content, "utf-8"),
			sourcePath: ref.sessionFile ?? undefined,
			notes,
		};
	}

	/**
	 * Load a transcript for `agentId` from an on-disk `.jsonl` session file,
	 * matched case-insensitively. Returns `undefined` when no file is found.
	 * `preferredArtifactDir` — the caller root's artifact directory, when
	 * known — is scanned before every registry-derived dir, so a same-id
	 * transcript from another root cannot shadow the caller's own.
	 */
	async #resolveFromDisk(
		url: InternalUrl,
		agentId: string,
		preferredArtifactDir?: string,
	): Promise<InternalResource | undefined> {
		const match = await this.#findOnDisk(agentId, preferredArtifactDir);
		if (!match) return undefined;
		const transcript = await loadConversationMessagesReadOnly(match.file);
		const content = withProvenanceAfterHeading(
			renderTranscriptMessages(transcript.messages, historyViewOptions(url, `# ${match.id} (on disk)`)).text,
			conversationProvenance(
				transcript,
				{ mode: "stitched" },
				transcript.segments.length > 1 ? `session://${transcript.session}` : undefined,
			),
		);
		return {
			url: "",
			content,
			contentType: "text/markdown",
			size: Buffer.byteLength(content, "utf-8"),
			sourcePath: match.file,
			notes: ["Source: session file (read-only, unregistered)"],
		};
	}

	/** On-disk `<id>.jsonl` for `agentId`: exact id wins, else the last case-insensitive match. */
	async #findOnDisk(
		agentId: string,
		preferredArtifactDir?: string,
	): Promise<{ id: string; file: string } | undefined> {
		const files = await sessionFilesFromDisk(preferredArtifactDir);
		const lower = agentId.toLowerCase();
		let match: { id: string; file: string } | undefined;
		for (const [id, file] of files) {
			if (id === agentId || id.toLowerCase() === lower) {
				match = { id, file };
				if (id === agentId) break;
			}
		}
		return match;
	}

	async #renderIndex(
		refs: AgentRef[],
		preferredArtifactDir: string | undefined,
		hidden: readonly AgentRef[],
	): Promise<string> {
		const entries: IndexEntry[] = refs.map(ref => ({
			id: ref.id,
			status: ref.status,
			kind: ref.kind,
			parent: ref.parentId ?? "—",
			lastActivity: formatAgo(ref.lastActivity),
		}));
		// Merge on-disk transcripts for agents absent from the registry, never for
		// a registered nested descendant outside the caller's boundary.
		const registered = new Set(refs.map(ref => ref.id));
		const hiddenIds = new Set(hidden.map(ref => ref.id.toLowerCase()));
		const disk = await sessionFilesFromDisk(preferredArtifactDir);
		for (const id of disk.keys()) {
			if (registered.has(id) || hiddenIds.has(id.toLowerCase())) continue;
			entries.push({ id, status: "on disk", kind: "—", parent: "—", lastActivity: "—" });
		}

		const lines: string[] = ["# Agents", ""];
		if (entries.length === 0) {
			lines.push("No agents registered.");
			return `${lines.join("\n")}\n`;
		}
		lines.push("| id | status | kind | parent | last activity |", "|---|---|---|---|---|");
		for (const entry of entries) {
			lines.push(`| ${entry.id} | ${entry.status} | ${entry.kind} | ${entry.parent} | ${entry.lastActivity} |`);
		}
		lines.push("", "Read a transcript with `read history://<id>`.");
		return `${lines.join("\n")}\n`;
	}

	async complete(_query?: string, context?: ResolveContext): Promise<UrlCompletion[]> {
		const registry = AgentRegistry.global();
		const caller = callingAgentRef(registry, context);
		const hidden = new Set(
			caller
				? registry
						.list()
						.filter(ref => ref.kind !== "advisor" && !isDirectlyAddressable(caller, ref))
						.map(ref => ref.id.toLowerCase())
				: [],
		);
		const completions: UrlCompletion[] = [];
		const seen = new Set<string>();
		for (const ref of registry.list()) {
			if (ref.kind === "advisor" || hidden.has(ref.id.toLowerCase())) continue;
			seen.add(ref.id);
			completions.push({
				value: ref.id,
				description: `${ref.status} · ${ref.kind}${ref.parentId ? ` · parent ${ref.parentId}` : ""}`,
			});
		}
		for (const id of await diskIdsForCompletion()) {
			if (seen.has(id) || hidden.has(id.toLowerCase())) continue;
			seen.add(id);
			completions.push({ value: id, description: "on disk" });
		}
		return completions;
	}
}
