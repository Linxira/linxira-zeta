/**
 * Protocol handler for `session://` URLs: read-only access to past conversations
 * (sessions) stored on disk, rendered with the same concise transcript view as
 * `history://`.
 *
 * URL forms:
 * - `session://` — recent sessions for the caller's cwd (id, title, updated, segments).
 *   `?all=1` lists sessions across every project under `getSessionsDir()`
 *   newest first, with project/cwd metadata and segment counts. Listings are
 *   bounded by `?limit=` (default 30, max 200) and accept `?since=`/`?until=`.
 * - `session://<id>` — transcript of that session (full id or unique prefix,
 *   resolved globally across projects). A segment id reads that segment's JSONL;
 *   a conversation id reads every compaction segment in order, oldest first.
 *   Supports `?detail=brief|normal|full|user:full,call:brief`, `?budget=<chars>`,
 *   `?turns=-5|1,3`, `?only=user`, `?group=turn`, and `?since=`/`?until=`.
 */
import * as fs from "node:fs/promises";
import { getSessionsDir } from "@linxiraos/pi-utils/dirs";
import sessionPromptDoc from "../prompts/internal-urls/session.md" with { type: "text" };
import {
	listAllSessionsForPicker,
	listSessionsForPicker,
	sessionDisplayName,
	type SessionInfo,
	type SessionSegment,
} from "../session/session-listing";
import {
	conversationProvenance,
	findUserMessagesByEntryId,
	findUserMessagesByFingerprint,
	listAllSessionEntrySources,
	loadConversationMessagesReadOnly,
	sortUserMessageMatches,
	withProvenanceAfterHeading,
	type NonUserEntryMatch,
	type SessionEntrySource,
	type UserMessageMatch,
} from "../session/conversation-loader";
import { loadSessionMessagesReadOnly, normalizeSha256Fingerprint } from "../session/session-loader";
import { sessionDirForCwd } from "../session/session-paths";
import { FileSessionStorage } from "../session/session-storage";
import { overlapsWindow, parseTimeWindowQuery, type TimeWindow } from "../session/time-window";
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
import type {
	InternalResource,
	InternalUrl,
	ProtocolHandler,
	ResolveContext,
	SchemeSpec,
	UrlCompletion,
} from "./types";

const COMPLETE_DETAIL: TranscriptDetails = {
	user: "full",
	assistant: "full",
	thinking: "omit",
	call: "normal",
	result: "omit",
};
const MIN_BUDGET = 500;
const LIST_CAP = 30;
const LIST_MAX = 200;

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
			throw new Error(`Invalid session:// detail "${text}". Use brief|normal|full or kind:level pairs.`);
		}
		sawPair = true;
		request[kind] = level;
	}
	if (!sawPair && defaultLevel !== undefined) return defaultLevel;
	return defaultLevel === undefined || defaultLevel === "auto" ? request : { ...request, default: defaultLevel };
}

function parseBudget(text: string): number {
	const value = /^\d+$/.test(text) ? Number(text) : Number.NaN;
	if (!(value >= MIN_BUDGET)) {
		throw new Error(`Invalid session:// budget "${text}". Expected a whole number >= ${MIN_BUDGET}.`);
	}
	return value;
}

/** `3` (one turn), `3,5` (inclusive); negatives count back from the last turn. */
function parseTurns(text: string): number | [number, number] {
	const match = /^(-?\d+)(?:,(-?\d+))?$/.exec(text.trim());
	if (!match) {
		throw new Error(`Invalid session:// turns "${text}". Expected a turn or range like 3,5 or -3,-1.`);
	}
	return match[2] === undefined ? Number(match[1]) : [Number(match[1]), Number(match[2])];
}

function parseOnly(text: string): "user" {
	if (text.trim().toLowerCase() === "user") return "user";
	throw new Error(`Invalid session:// only "${text}". Expected "user".`);
}

function parseAll(url: InternalUrl): boolean {
	const raw = url.searchParams.get("all");
	if (raw === null) return false;
	const value = raw.trim().toLowerCase();
	if (value === "" || value === "1" || value === "true") return true;
	if (value === "0" || value === "false") return false;
	throw new Error(`Invalid session:// all "${raw}". Use ?all=1 to list sessions across all projects.`);
}

function parseLimit(url: InternalUrl): number {
	const raw = url.searchParams.get("limit");
	if (raw === null) return LIST_CAP;
	const value = /^\d+$/.test(raw) ? Number(raw) : Number.NaN;
	if (!(value >= 1)) {
		throw new Error(`Invalid session:// limit "${raw}". Expected a positive integer (max ${LIST_MAX}).`);
	}
	return Math.min(value, LIST_MAX);
}

/** `?entry=<entryId>` for exact persisted user-message lookup; empty syntax is an error. */
export function parseEntryQuery(url: InternalUrl, scheme: "session" | "history"): string | undefined {
	const raw = url.searchParams.get("entry");
	if (raw === null) return undefined;
	const value = raw.trim();
	if (!value) {
		throw new Error(`Invalid ${scheme}:// entry "${raw}". Expected a persisted entry ID.`);
	}
	return value;
}

/** `?fingerprint=<sha256>` normalized to `sha256:<lowercase hex>`; malformed digests are an error. */
export function parseFingerprintQuery(url: InternalUrl, scheme: "session" | "history"): string | undefined {
	const raw = url.searchParams.get("fingerprint");
	if (raw === null) return undefined;
	const normalized = normalizeSha256Fingerprint(raw);
	if (!normalized) {
		throw new Error(
			`Invalid ${scheme}:// fingerprint "${raw}". Expected a SHA-256 hex digest (64 hex characters), optionally prefixed with sha256:.`,
		);
	}
	return normalized;
}

/** Explicit `?budget=`/`?detail=` compaction for a user-message lookup; absent leaves the text verbatim. */
export function userLookupCompaction(
	url: InternalUrl,
	view: TranscriptViewOptions,
): { budget?: number; detail?: TranscriptDetailRequest } {
	if (!url.searchParams.has("budget") && !url.searchParams.has("detail")) return {};
	return { budget: view.budget, detail: view.detail };
}

/** Why an entry id was found but could not serve as a user-message lookup. */
export function nonUserEntryReason(match: NonUserEntryMatch, scheme: "session" | "history"): string {
	const kind = match.role ? `${match.entryType} (${match.role})` : match.entryType;
	return `Entry "${match.entryId}" in ${scheme}://${match.sourceId} is not a persisted user message (found ${kind}).`;
}

export interface UserLookupRenderOptions {
	scheme: "session" | "history";
	url: string;
	targetId?: string;
	/** Human label of how the match was found (e.g. `exact session + entry`). */
	matchLabel: string;
	note?: string;
	budget?: number;
	detail?: TranscriptDetailRequest;
	preferredCwd?: string;
}

function userLookupNotes(match: UserMessageMatch, options: UserLookupRenderOptions, extra: string[] = []): string[] {
	const kind = match.kind ?? options.scheme;
	const notes = [
		`Source: ${kind}://${match.sourceId}`,
		`Entry: ${match.entryId} (user message)`,
		`Match: ${options.matchLabel}`,
	];
	if (match.sessionFile) notes.push(`Read: ${match.sessionFile}`);
	return [...notes, ...extra];
}

/** Render one persisted user message: exact full text by default, or compacted when explicitly asked. */
export function renderUserMessageMatch(match: UserMessageMatch, options: UserLookupRenderOptions): InternalResource {
	if (options.budget !== undefined || options.detail !== undefined) {
		if (match.entry.type === "message" && match.entry.message.role === "user") {
			const title = `# ${match.sourceId} · entry ${match.entryId}`;
			const view = renderTranscriptMessages([match.entry.message], {
				budget: options.budget ?? Number.POSITIVE_INFINITY,
				detail: options.detail ?? (options.budget !== undefined ? "auto" : COMPLETE_DETAIL),
				turns: undefined,
				window: undefined,
				only: "user",
				title,
			});
			const content = `${view.text}\n`;
			return {
				url: options.url,
				content,
				contentType: "text/markdown",
				size: Buffer.byteLength(content, "utf-8"),
				...(match.sessionFile ? { sourcePath: match.sessionFile } : {}),
				notes: userLookupNotes(match, options, [
					`Compacted: budget=${options.budget ?? "none"}, detail=${JSON.stringify(options.detail)}`,
				]),
			};
		}
	}
	const kind = match.kind ?? options.scheme;
	const heading =
		kind === "history"
			? `# History ${match.sourceId} · entry ${match.entryId}`
			: `# ${match.title ? `${match.title} (${match.sourceId})` : match.sourceId} · entry ${match.entryId}`;
	const lines = [heading, "", `- ${kind === "history" ? "History" : "Session"}: ${match.sourceId}`];
	if (match.conversationId && match.conversationId !== match.sourceId)
		lines.push(`- Conversation: ${match.conversationId}`);
	if (match.title && kind === "history") lines.push(`- Title: ${match.title}`);
	if (match.segmentCount > 1) {
		lines.push(`- Segment: ${match.segmentId} (${match.segmentIndex + 1}/${match.segmentCount})`);
	}
	lines.push(`- Entry: ${match.entryId} (user message)`);
	lines.push(`- Timestamp: ${match.entryTimestamp}`);
	if (match.turnIndex !== undefined && match.userTurns !== undefined) {
		lines.push(`- Turn: ${match.turnIndex} of ${match.userTurns}`);
	}
	if (match.cwd) lines.push(`- Project: ${match.cwd}`);
	lines.push(`- Fingerprint: ${match.fingerprint}`);
	lines.push(`- Match: ${options.matchLabel}`);
	if (options.note) lines.push(`- Note: ${options.note}`);
	const content = `${lines.join("\n")}\n\n## User message\n\n${match.text}${match.text.endsWith("\n") ? "" : "\n"}`;
	return {
		url: options.url,
		content,
		contentType: "text/markdown",
		size: Buffer.byteLength(content, "utf-8"),
		...(match.sessionFile ? { sourcePath: match.sessionFile } : {}),
		notes: userLookupNotes(match, options),
	};
}

/** Render every ambiguous match, ordered by same project then newest timestamp; never guess one. */
export function renderAmbiguousUserMatches(
	matches: readonly UserMessageMatch[],
	options: UserLookupRenderOptions,
): InternalResource {
	const ordered = sortUserMessageMatches(matches, options.preferredCwd);
	const lines = [
		`# Ambiguous user message lookup (${ordered.length} candidates)`,
		"",
		`Query matched ${ordered.length} persisted user messages; no single candidate was chosen.`,
	];
	if (options.targetId) lines.push(`- Target: ${options.targetId}`);
	if (options.note) lines.push(`- Note: ${options.note}`);
	lines.push("", "Candidates are ordered by same project first, then newest timestamp.");
	for (const [index, match] of ordered.entries()) {
		const kind = match.kind ?? options.scheme;
		lines.push("", `## Candidate ${index + 1}`, "");
		lines.push(`- ${kind === "history" ? "History" : "Session"}: ${match.sourceId}`);
		if (match.conversationId && match.conversationId !== match.sourceId) {
			lines.push(`- Conversation: ${match.conversationId}`);
		}
		if (match.title) lines.push(`- Title: ${match.title}`);
		if (match.segmentCount > 1) {
			lines.push(`- Segment: ${match.segmentId} (${match.segmentIndex + 1}/${match.segmentCount})`);
		}
		lines.push(`- Entry: ${match.entryId} (user message)`);
		lines.push(`- Timestamp: ${match.entryTimestamp}`);
		if (match.turnIndex !== undefined && match.userTurns !== undefined) {
			lines.push(`- Turn: ${match.turnIndex} of ${match.userTurns}`);
		}
		if (match.cwd) lines.push(`- Project: ${match.cwd}`);
		lines.push(`- Fingerprint: ${match.fingerprint}`);
		if (options.budget !== undefined || options.detail !== undefined) {
			if (match.entry.type === "message" && match.entry.message.role === "user") {
				const view = renderTranscriptMessages([match.entry.message], {
					budget: Math.max(MIN_BUDGET, options.budget ?? Number.POSITIVE_INFINITY),
					detail: options.detail ?? (options.budget !== undefined ? "auto" : COMPLETE_DETAIL),
					turns: undefined,
					window: undefined,
					only: "user",
					title: `# candidate ${index + 1}`,
				});
				const body = view.text.split("\n").slice(2).join("\n");
				lines.push("", "### User message", "", body);
			}
		} else {
			lines.push("", "### User message", "", match.text);
		}
	}
	const content = `${lines.join("\n")}\n`;
	return {
		url: options.url,
		content,
		contentType: "text/markdown",
		size: Buffer.byteLength(content, "utf-8"),
		notes: [`Match: ${options.matchLabel}`, `Ambiguous candidates: ${ordered.length}`],
	};
}

/** Structured non-error notice for a missing session/history/entry/fingerprint lookup. */
export function renderUnavailableUserLookup(options: {
	scheme: "session" | "history";
	url: string;
	reason: string;
	targetId?: string;
	entryId?: string;
	fingerprint?: string;
}): InternalResource {
	const lines = ["# User message lookup unavailable", "", `- Scheme: ${options.scheme}://`, `- Query: ${options.url}`];
	if (options.targetId) lines.push(`- Target: ${options.targetId}`);
	if (options.entryId) lines.push(`- Entry: ${options.entryId}`);
	if (options.fingerprint) lines.push(`- Fingerprint: ${options.fingerprint}`);
	lines.push(
		`- Reason: ${options.reason}`,
		"",
		"No persisted user message was returned. If this lookup came from a tracking requirement, read the requirement's `source.fallback.excerpt` (or `source.fallback.text`) and `text` instead; the full original message is unavailable from this URL.",
	);
	const content = `${lines.join("\n")}\n`;
	return {
		url: options.url,
		content,
		contentType: "text/markdown",
		size: Buffer.byteLength(content, "utf-8"),
		notes: [`Lookup unavailable: ${options.reason}`],
	};
}

function sessionInWindow(info: SessionInfo, window: TimeWindow | undefined): boolean {
	if (!window) return true;
	const modified = info.modified.getTime();
	const created = info.created.getTime();
	return overlapsWindow(Number.isNaN(created) ? modified : created, modified, window);
}

function tableCell(text: string): string {
	return text.replaceAll("|", "\\|").replaceAll(/\r?\n/g, " ");
}

function sessionViewOptions(url: InternalUrl, title: string): TranscriptViewOptions {
	const detail = url.searchParams.get("detail");
	const budget = url.searchParams.get("budget");
	const turns = url.searchParams.get("turns");
	const only = url.searchParams.get("only");
	const group = url.searchParams.get("group");
	return {
		budget: budget === null ? Number.POSITIVE_INFINITY : parseBudget(budget),
		detail: detail !== null ? parseDetail(detail) : budget !== null ? "auto" : COMPLETE_DETAIL,
		turns: turns !== null ? parseTurns(turns) : undefined,
		only: only !== null ? parseOnly(only) : undefined,
		group: group !== null ? parseGroup(group) : undefined,
		window: parseTimeWindowQuery("session", {
			since: url.searchParams.get("since"),
			until: url.searchParams.get("until"),
		}),
		title,
	};
}

function parseGroup(text: string): TranscriptGroup {
	const group = TRANSCRIPT_GROUPS.find(candidate => candidate === text.trim().toLowerCase());
	if (!group) throw new Error(`session:// group must be "turn"; got "${text}"`);
	return group;
}

function formatAge(date: Date): string {
	const sec = Math.max(0, Math.floor((Date.now() - date.getTime()) / 1000));
	if (sec < 60) return `${sec}s ago`;
	if (sec < 3600) return `${Math.floor(sec / 60)}m ago`;
	if (sec < 86400) return `${Math.floor(sec / 3600)}h ago`;
	return `${Math.floor(sec / 86400)}d ago`;
}

/** A resolved `session://<id>` target: the collapsed row plus a segment when the query named one file. */
interface SessionMatch {
	session: SessionInfo;
	/**
	 * Set when the query named one segment file (exactly or by a unique prefix).
	 * Absent when it named the conversation, whose read stitches every segment.
	 */
	segment?: SessionSegment;
}

/**
 * Resolve an id or unique prefix against the picker's collapsed rows. A
 * conversation id (or a prefix wide enough to name several of its segments)
 * reads the whole conversation; a single segment id reads that segment file.
 */
function matchSession(sessions: readonly SessionInfo[], idQuery: string): SessionMatch | undefined {
	// A conversation id names the whole conversation even if it also prefixes a segment id.
	const conversation = sessions.find(session => session.id === idQuery || session.conversationId === idQuery);
	if (conversation) return { session: conversation };
	for (const session of sessions) {
		const segment = session.segments?.find(candidate => candidate.id === idQuery);
		if (segment) return { session, segment };
	}
	const lower = idQuery.toLowerCase();
	const matched = new Map<SessionInfo, Set<string>>();
	for (const session of sessions) {
		// Every id a query may name: the conversation, its newest segment, and the older segments.
		const keys = [
			...new Set(
				[
					session.id,
					session.conversationId,
					session.segmentId,
					...(session.aliases ?? []),
					...(session.segments ?? []).map(segment => segment.id),
				].filter((id): id is string => id !== undefined),
			),
		].filter(key => key.toLowerCase().startsWith(lower));
		if (keys.length > 0) matched.set(session, new Set(keys));
	}
	if (matched.size !== 1) return undefined;
	const entry = matched.entries().next().value as [SessionInfo, Set<string>] | undefined;
	if (!entry) return undefined;
	const [session, keys] = entry;
	const conversationPrefix = [session.id, session.conversationId].some(
		id => id !== undefined && id.toLowerCase().startsWith(lower),
	);
	if (!conversationPrefix) {
		const segments = [...keys]
			.map(key => session.segments?.find(segment => segment.id.toLowerCase() === key.toLowerCase()))
			.filter((segment): segment is SessionSegment => segment !== undefined);
		if (segments.length === 1) return { session, segment: segments[0] };
	}
	return { session };
}

/** Bare-list cell: the segment count, with every segment id when the conversation rotated. */
function segmentCell(info: SessionInfo): string {
	const segments = info.segments;
	if (!segments || segments.length <= 1) return "1";
	return `${segments.length} (${segments.map(segment => segment.id).join(" ")})`;
}

async function listProjectSessions(cwd: string): Promise<SessionInfo[]> {
	const storage = new FileSessionStorage();
	const dir = sessionDirForCwd(cwd);
	try {
		await fs.access(dir);
	} catch {
		return [];
	}
	const listing = await listSessionsForPicker(dir, storage, new Set());
	const scanned = await listing.complete;
	return scanned.length > 0 ? scanned : listing.sessions;
}

async function listAllSessions(): Promise<SessionInfo[]> {
	const listing = await listAllSessionsForPicker(new FileSessionStorage(), new Set(), getSessionsDir());
	const scanned = await listing.complete;
	return scanned.length > 0 ? scanned : listing.sessions;
}

function renderSessionList(
	sessions: readonly SessionInfo[],
	options: { all: boolean; limit: number; window: TimeWindow | undefined },
): string {
	const shown = sessions.slice(0, options.limit);
	const truncated = sessions.length > shown.length;
	const lines = [options.all ? "# Recent Sessions (all projects)" : "# Recent Sessions", ""];
	if (shown.length === 0) {
		const scope = options.all ? "in any project" : "for this project";
		lines.push(
			`No past sessions found ${scope}${options.window ? " in the requested time window" : ""}.`,
			"",
			options.all
				? "Bare `session://` lists recent sessions for the current project."
				: "List sessions across all projects with `read session://?all=1`.",
		);
		return `${lines.join("\n")}\n`;
	}
	if (options.all || truncated) {
		const count =
			options.all && !truncated
				? `${sessions.length} session${sessions.length === 1 ? "" : "s"} across all projects`
				: `Showing ${shown.length} of ${sessions.length} session${sessions.length === 1 ? "" : "s"} ${options.all ? "across all projects" : "for this project"}`;
		lines.push(
			`${count}, newest first${options.window ? " in the requested time window" : ""}${truncated ? ` (raise ?limit= up to ${LIST_MAX} or narrow with ?since=&until=)` : ""}.`,
			"",
		);
	}
	if (options.all) {
		lines.push("| id | project | title | updated | segments |", "|---|---|---|---|---|");
		for (const info of shown) {
			lines.push(
				`| ${info.id} | ${tableCell(info.cwd || "—")} | ${tableCell(sessionDisplayName(info))} | ${formatAge(info.modified)} | ${segmentCell(info)} |`,
			);
		}
	} else {
		lines.push("| id | title | updated | segments |", "|---|---|---|---|");
		for (const info of shown) {
			lines.push(
				`| ${info.id} | ${tableCell(sessionDisplayName(info))} | ${formatAge(info.modified)} | ${segmentCell(info)} |`,
			);
		}
	}
	lines.push(
		"",
		"Read a session transcript with `read session://<id>`: any session resolves globally by full id or unique prefix; a segment id reads that segment file, a conversation id reads every segment in order.",
		options.all
			? "Bare `session://` lists recent sessions for the current project; narrow either listing with `?since=`/`?until=`."
			: "List sessions across all projects with `read session://?all=1`; narrow by time with `?since=`/`?until=`.",
	);
	return `${lines.join("\n")}\n`;
}

function sessionLookupFailureReason(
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
			parts.push(`Entry "${entryId}" was not found in session "${targetId}" or in any other session.`);
		} else {
			parts.push(`No session contains entry "${entryId}".`);
		}
	}
	if (fingerprint !== undefined) {
		if (targetId && primaryResolved && !targetError) {
			parts.push(
				`No persisted user message in session "${targetId}" or any other session matched fingerprint ${fingerprint}.`,
			);
		} else {
			parts.push(`No persisted user message matched fingerprint ${fingerprint}.`);
		}
	}
	return parts.length > 0 ? parts.join(" ") : "No persisted user message matched the query.";
}

async function resolveSessionEntryLookup(
	url: InternalUrl,
	context: ResolveContext | undefined,
	targetId: string,
	entryId: string | undefined,
	fingerprint: string | undefined,
	viewOptions: TranscriptViewOptions,
): Promise<InternalResource> {
	const cwd = context?.cwd ?? process.cwd();
	const compaction = userLookupCompaction(url, viewOptions);
	const renderOptions = (matchLabel: string, note?: string): UserLookupRenderOptions => ({
		url: url.href,
		scheme: "session",
		...(targetId ? { targetId } : {}),
		matchLabel,
		...(note ? { note } : {}),
		...compaction,
		preferredCwd: cwd,
	});

	let primarySource: SessionEntrySource | undefined;
	let targetError: string | undefined;
	if (targetId) {
		let match = matchSession(await listProjectSessions(cwd), targetId);
		if (!match) match = matchSession(await listAllSessions(), targetId);
		if (match) {
			const info = match.session;
			primarySource = {
				id: info.id,
				session: info.id,
				kind: "session",
				...(info.title ? { title: info.title } : {}),
				...(info.cwd ? { cwd: info.cwd } : {}),
				filePath: info.path,
			};
		} else {
			targetError = `Session "${targetId}" was not found (it may have been deleted, moved, or renamed).`;
		}
	}

	let primaryNonUser: NonUserEntryMatch[] = [];
	if (entryId !== undefined) {
		if (primarySource) {
			const result = await findUserMessagesByEntryId([primarySource], entryId);
			if (result.readableSources === 0) {
				targetError = `Session "${targetId}" could not be read (its transcript may have been deleted or moved).`;
			} else if (result.matches.length > 0) {
				return result.matches.length === 1
					? renderUserMessageMatch(result.matches[0]!, renderOptions("exact session + entry"))
					: renderAmbiguousUserMatches(result.matches, renderOptions("exact session + entry"));
			} else {
				primaryNonUser = result.nonUserMatches;
			}
		}

		const globalResult = await findUserMessagesByEntryId(await listAllSessionEntrySources(), entryId);
		if (globalResult.matches.length > 0) {
			const note = targetError
				? `${targetError} Matched by global entry search instead.`
				: targetId && primarySource
					? `Entry "${entryId}" was not found in session "${targetId}"; matched by global entry search.`
					: undefined;
			const label = targetError ? "global entry search (session id unavailable)" : "global entry search";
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
					scheme: "session",
					...(targetId ? { targetId } : {}),
					entryId,
					reason: `${nonUserEntryReason(first, "session")}${nonUser.length > 1 ? ` (${nonUser.length} matching entries were not user messages.)` : ""}`,
				});
			}
			return renderUnavailableUserLookup({
				url: url.href,
				scheme: "session",
				...(targetId ? { targetId } : {}),
				entryId,
				reason: sessionLookupFailureReason(targetId, targetError, entryId, undefined, primarySource !== undefined),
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
		const globalResult = await findUserMessagesByFingerprint(await listAllSessionEntrySources(), fingerprint);
		if (globalResult.matches.length > 0) {
			const note = targetError
				? `${targetError} Matched by global fingerprint search instead.`
				: targetId && primarySource
					? `No user message in session "${targetId}" matched fingerprint ${fingerprint}; matched by global fingerprint search.`
					: undefined;
			const label = targetError ? "global fingerprint search (session id unavailable)" : "global fingerprint search";
			return globalResult.matches.length === 1
				? renderUserMessageMatch(globalResult.matches[0]!, renderOptions(label, note))
				: renderAmbiguousUserMatches(globalResult.matches, renderOptions(label, note));
		}
		return renderUnavailableUserLookup({
			url: url.href,
			scheme: "session",
			...(targetId ? { targetId } : {}),
			...(entryId !== undefined ? { entryId } : {}),
			fingerprint,
			reason: sessionLookupFailureReason(targetId, targetError, entryId, fingerprint, primarySource !== undefined),
		});
	}

	return renderUnavailableUserLookup({
		url: url.href,
		scheme: "session",
		...(targetId ? { targetId } : {}),
		...(entryId !== undefined ? { entryId } : {}),
		reason: sessionLookupFailureReason(targetId, targetError, entryId, undefined, primarySource !== undefined),
	});
}

/** Read-only protocol handler for past conversation transcripts (`session://`). */
export class SessionProtocolHandler implements ProtocolHandler {
	readonly scheme = "session";
	readonly spec: SchemeSpec = {
		backing: "virtual",
		selectors: "lines",
		immutable: false,
	};

	promptDoc(): string {
		return sessionPromptDoc.trim();
	}

	async resolve(url: InternalUrl, context?: ResolveContext): Promise<InternalResource> {
		const cwd = context?.cwd ?? process.cwd();
		const targetId = decodeURIComponent(url.rawHost || url.hostname).trim();
		const entryId = parseEntryQuery(url, "session");
		const fingerprint = parseFingerprintQuery(url, "session");
		if (entryId !== undefined || fingerprint !== undefined) {
			const viewOptions = sessionViewOptions(url, "");
			return resolveSessionEntryLookup(url, context, targetId, entryId, fingerprint, viewOptions);
		}

		if (!targetId) {
			const all = parseAll(url);
			const limit = parseLimit(url);
			const window = parseTimeWindowQuery("session", {
				since: url.searchParams.get("since"),
				until: url.searchParams.get("until"),
			});
			const sessions = (all ? await listAllSessions() : await listProjectSessions(cwd)).filter(info =>
				sessionInWindow(info, window),
			);
			const content = renderSessionList(sessions, { all, limit, window });
			return {
				url: url.href,
				content,
				contentType: "text/markdown",
				size: Buffer.byteLength(content, "utf-8"),
			};
		}

		const local = await listProjectSessions(cwd);
		let match = matchSession(local, targetId);
		if (!match) match = matchSession(await listAllSessions(), targetId);
		if (!match) {
			throw new Error(
				`Session not found: ${targetId}. List recent project sessions with session:// or all sessions with session://?all=1`,
			);
		}

		const found = match.session;
		const title = sessionDisplayName(found);
		const segments = found.segments ?? [];
		if (match.segment) {
			// An explicit segment id reads that segment file, even when a newer
			// segment of the same conversation retains only its tail.
			const segment = match.segment;
			const index = Math.max(
				0,
				segments.findIndex(candidate => candidate.id === segment.id),
			);
			const view = renderTranscriptMessages(
				await loadSessionMessagesReadOnly(segment.path),
				sessionViewOptions(
					url,
					`# ${title} (${found.id}) · segment ${index + 1}/${segments.length} · ${segment.id}`,
				),
			).text;
			const content = withProvenanceAfterHeading(
				view,
				conversationProvenance(
					{ session: found.id, segments },
					{ mode: "segment", index },
					`session://${found.id}`,
				),
			);
			return {
				url: url.href,
				content,
				contentType: "text/markdown",
				size: Buffer.byteLength(content, "utf-8"),
				sourcePath: segment.path,
				notes: [
					`Session: ${found.id} (${formatAge(found.modified)})`,
					`Read: ${segment.id} (segment ${index + 1}/${segments.length})`,
				],
			};
		}

		// A conversation id reads every segment in order; the newest file alone
		// holds only its retained tail after compaction.
		const transcript = await loadConversationMessagesReadOnly(found.path);
		const multiSegment = transcript.segments.length > 1;
		const view = renderTranscriptMessages(
			transcript.messages,
			sessionViewOptions(
				url,
				`# ${title} (${found.id})${multiSegment ? ` · ${transcript.segments.length} segments` : ""}`,
			),
		).text;
		const content = withProvenanceAfterHeading(
			view,
			conversationProvenance(
				transcript,
				{ mode: "stitched" },
				multiSegment ? `session://${transcript.session}` : undefined,
			),
		);
		return {
			url: url.href,
			content,
			contentType: "text/markdown",
			size: Buffer.byteLength(content, "utf-8"),
			sourcePath: found.path,
			notes: [
				`Session: ${found.id} (${formatAge(found.modified)})`,
				multiSegment ? `Read: whole conversation, ${transcript.segments.length} segments` : "Read: single segment",
			],
		};
	}

	async complete(_query: string, context?: ResolveContext): Promise<UrlCompletion[]> {
		const cwd = context?.cwd ?? process.cwd();
		const sessions = await listProjectSessions(cwd);
		return sessions.slice(0, LIST_CAP).map(info => ({
			value: info.id,
			label: sessionDisplayName(info),
			description: formatAge(info.modified),
		}));
	}
}
