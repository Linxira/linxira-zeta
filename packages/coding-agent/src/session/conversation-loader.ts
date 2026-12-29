/**
 * Read-only whole-conversation transcript across compaction segments
 * (ADR-0095): a conversation that rotated into `continuationOf` siblings holds
 * only its retained tail in the newest file, so reading that file alone loses
 * every earlier turn. This stitches every segment instead: entries are merged
 * oldest to newest with the newest copy of a copied entry winning, and the
 * newest segment's leaf selects the active branch.
 *
 * The segment chain is the same walk `archive.replay` uses
 * ({@link findConversationSegments}); the message builder is the one the
 * single-file read-only loader uses. No new session parser lives here.
 */
import type { AgentMessage } from "@linxiraos/pi-agent-core";
import { getSessionsDir } from "@linxiraos/pi-utils/dirs";
import * as path from "node:path";
import { findConversationSegments, readSegmentHeader } from "../archive/replay";
import { resolveSessionLeafId, type SessionEntry, type SessionHeader } from "./session-entries";
import { listAllSessionsReadOnly, collapseSessionContinuations, type SessionInfo } from "./session-listing";
import {
	loadSessionMessagesReadOnly,
	loadTranscriptEntries,
	transcriptMessagesFromEntries,
	normalizeSha256Fingerprint,
	userMessageFingerprint,
	userMessageMatchesFingerprint,
	userMessageText,
} from "./session-loader";
import { FileSessionStorage } from "./session-storage";

/** One file of a conversation that rotated into sibling segments. */
export interface ConversationSegment {
	/** Segment id (`header.id`); what `session://<segmentId>` accepts. */
	id: string;
	/** Absolute path of the segment's JSONL file. */
	path: string;
	/** Header creation time, when the segment records one. */
	createdAt?: string;
}

/** A conversation's segment chain, before or after its transcript is read. */
export interface ConversationDescription {
	/** Canonical conversation id, or the earliest segment's id for a legacy chain. */
	session: string;
	/** Segment files in continuation order, oldest → newest. */
	segments: ConversationSegment[];
}

/** A conversation's stitched display transcript. */
export interface ConversationTranscript extends ConversationDescription {
	messages: AgentMessage[];
}

/** One persisted entry plus the segment file it was read from. */
export interface ConversationEntryRef {
	entry: SessionEntry;
	segment: ConversationSegment;
	/** Zero-based segment order (oldest → newest). */
	segmentIndex: number;
	segmentCount: number;
	/** 1-based user-message ordinal in merged conversation order, when the entry is a user message. */
	userTurn?: number;
	/** Total user messages in the merged conversation. */
	userTurns: number;
}

/** Every persisted entry of a conversation across all its segments, oldest → newest. */
export interface ConversationEntries extends ConversationDescription {
	/** Header of the start file, when readable. */
	header?: SessionHeader;
	entries: ConversationEntryRef[];
}

/** A place that can hold persisted session entries: a conversation file, a live session, or both. */
export interface SessionEntrySource {
	/** Session or history id used in labels (conversation id for sessions, agent id for history). */
	id: string;
	/** Canonical conversation id when known. */
	session: string;
	/** Whether this source is a session conversation or a history/agent transcript. */
	kind?: "session" | "history";
	title?: string;
	cwd?: string;
	/** Start/newest file of the conversation; all continuation segments are loaded through it. */
	filePath?: string;
	/** In-memory entries merged over the file entries (newest copy of an id wins). */
	liveEntries?: readonly SessionEntry[];
	/** Segment id reported for live entries when no file exists. */
	liveSegmentId?: string;
}

/** A persisted user message found by exact-entry or fingerprint lookup. */
export interface UserMessageMatch {
	/** Source id: session conversation id for `session://`, agent/history id for `history://`. */
	sourceId: string;
	/** Whether the match came from a session conversation or a history/agent transcript. */
	kind?: "session" | "history";
	conversationId?: string;
	title?: string;
	cwd?: string;
	sessionFile?: string;
	segmentId: string;
	segmentIndex: number;
	segmentCount: number;
	entryId: string;
	entryTimestamp: string;
	/** Full original user-authored text. */
	text: string;
	/** `sha256:<hex>` of {@link text}. */
	fingerprint: string;
	turnIndex?: number;
	userTurns?: number;
	entry: SessionEntry;
}

/** An entry id found in a transcript that is not a persisted user message. */
export interface NonUserEntryMatch {
	sourceId: string;
	conversationId?: string;
	sessionFile?: string;
	segmentId?: string;
	entryId: string;
	entryType: string;
	role?: string;
	timestamp?: string;
}

/** Result of scanning one or more sources for a user message. */
export interface UserMessageSearchResult {
	matches: UserMessageMatch[];
	nonUserMatches: NonUserEntryMatch[];
	/** Sources whose file or live entries were readable (0 means the target conversation was missing/deleted). */
	readableSources: number;
}

/**
 * Every persisted entry of a conversation, stitched across its compaction
 * segments (newest copy of a copied entry wins), with each entry's segment and
 * user-turn ordinal. Returns `undefined` when the start file is not a readable
 * session; a deleted segment is skipped.
 */
export async function loadConversationEntriesReadOnly(filePath: string): Promise<ConversationEntries | undefined> {
	const start = path.resolve(filePath);
	const description = await describeConversation(start);
	if (!description) return undefined;
	const header = await readSegmentHeader(start);
	const merged = new Map<string, ConversationEntryRef>();
	const segmentCount = description.segments.length;
	for (const [segmentIndex, segment] of description.segments.entries()) {
		let entries: SessionEntry[];
		try {
			entries = await loadTranscriptEntries(segment.path);
		} catch {
			continue;
		}
		for (const entry of entries) {
			merged.set(entry.id, { entry, segment, segmentIndex, segmentCount, userTurns: 0 });
		}
	}
	const entries = [...merged.values()];
	let userTurns = 0;
	for (const ref of entries) {
		if (ref.entry.type === "message" && ref.entry.message.role === "user") {
			userTurns++;
			ref.userTurn = userTurns;
		}
	}
	for (const ref of entries) ref.userTurns = userTurns;
	return { ...description, header, entries };
}

function isUserMessageEntry(entry: SessionEntry): boolean {
	return entry.type === "message" && entry.message.role === "user";
}

function matchFromRef(
	source: SessionEntrySource,
	conversation: ConversationDescription,
	header: SessionHeader | undefined,
	ref: ConversationEntryRef,
): UserMessageMatch | undefined {
	const text = userMessageText(ref.entry);
	if (text === undefined) return undefined;
	return {
		sourceId: source.id,
		...(source.kind ? { kind: source.kind } : {}),
		conversationId: header?.conversationId ?? conversation.session,
		...((source.title ?? header?.title) ? { title: source.title ?? header?.title } : {}),
		...((source.cwd ?? header?.cwd) ? { cwd: source.cwd ?? header?.cwd } : {}),
		...(source.filePath || ref.segment.path ? { sessionFile: source.filePath ?? ref.segment.path } : {}),
		segmentId: ref.segment.id,
		segmentIndex: ref.segmentIndex,
		segmentCount: ref.segmentCount,
		entryId: ref.entry.id,
		entryTimestamp: ref.entry.timestamp,
		text,
		fingerprint: userMessageFingerprint(text),
		...(ref.userTurn !== undefined ? { turnIndex: ref.userTurn } : {}),
		userTurns: ref.userTurns,
		entry: ref.entry,
	};
}

function nonUserFromRef(
	source: SessionEntrySource,
	conversation: ConversationDescription,
	header: SessionHeader | undefined,
	ref: ConversationEntryRef,
): NonUserEntryMatch {
	const role = ref.entry.type === "message" ? ref.entry.message.role : undefined;
	return {
		sourceId: source.id,
		conversationId: header?.conversationId ?? conversation.session,
		...(source.filePath ? { sessionFile: source.filePath } : {}),
		segmentId: ref.segment.id,
		entryId: ref.entry.id,
		entryType: ref.entry.type,
		...(role ? { role } : {}),
		timestamp: ref.entry.timestamp,
	};
}

interface LoadedSource {
	entries: ConversationEntryRef[];
	conversation: ConversationDescription;
	header?: SessionHeader;
}

async function loadEntrySource(source: SessionEntrySource): Promise<LoadedSource | undefined> {
	let loaded: ConversationEntries | undefined;
	if (source.filePath) {
		try {
			loaded = await loadConversationEntriesReadOnly(source.filePath);
		} catch {
			loaded = undefined;
		}
	}
	let entries = loaded ? [...loaded.entries] : [];
	let conversation: ConversationDescription | undefined = loaded
		? { session: loaded.session, segments: loaded.segments }
		: undefined;
	const header = loaded?.header;
	if (source.liveEntries && source.liveEntries.length > 0) {
		const segments = conversation?.segments ?? [];
		const liveSegment: ConversationSegment = segments.at(-1) ?? {
			id: source.liveSegmentId ?? source.session,
			path: source.filePath ?? "",
		};
		const liveSegmentIndex = Math.max(0, segments.length - 1);
		const byId = new Map(entries.map(ref => [ref.entry.id, ref]));
		for (const entry of source.liveEntries) {
			const existing = byId.get(entry.id);
			if (existing) byId.set(entry.id, { ...existing, entry });
			else
				byId.set(entry.id, {
					entry,
					segment: liveSegment,
					segmentIndex: liveSegmentIndex,
					segmentCount: Math.max(1, segments.length),
					userTurns: 0,
				});
		}
		entries = [...byId.values()];
	}
	if (!loaded && entries.length === 0) return undefined;
	if (!conversation) {
		const segment = entries[0]?.segment ?? {
			id: source.liveSegmentId ?? source.session,
			path: source.filePath ?? "",
		};
		conversation = { session: source.session, segments: [segment] };
	}
	const segmentCount = Math.max(1, conversation.segments.length);
	for (const ref of entries) {
		ref.segmentIndex = Math.min(Math.max(0, ref.segmentIndex), segmentCount - 1);
		ref.segmentCount = segmentCount;
	}
	let userTurns = 0;
	for (const ref of entries) {
		if (isUserMessageEntry(ref.entry)) {
			userTurns++;
			ref.userTurn = userTurns;
		} else {
			delete ref.userTurn;
		}
	}
	for (const ref of entries) ref.userTurns = userTurns;
	return { entries, conversation, header };
}

function matchKey(match: UserMessageMatch): string {
	return `${match.sourceId}\0${match.sessionFile ?? ""}\0${match.entryId}\0${match.segmentId}`;
}

function nonUserKey(match: NonUserEntryMatch): string {
	return `${match.sourceId}\0${match.sessionFile ?? ""}\0${match.entryId}\0${match.segmentId ?? ""}`;
}

/**
 * Find persisted user messages with exactly `entryId` across `sources`.
 * Non-user entries with that id are reported separately so callers can name
 * the mismatch instead of throwing.
 */
export async function findUserMessagesByEntryId(
	sources: readonly SessionEntrySource[],
	entryId: string,
): Promise<UserMessageSearchResult> {
	const matches: UserMessageMatch[] = [];
	const nonUserMatches: NonUserEntryMatch[] = [];
	const seenMatches = new Set<string>();
	const seenNonUser = new Set<string>();
	let readableSources = 0;
	for (const source of sources) {
		const loaded = await loadEntrySource(source);
		if (!loaded) continue;
		readableSources++;
		for (const ref of loaded.entries) {
			if (ref.entry.id !== entryId) continue;
			if (isUserMessageEntry(ref.entry)) {
				const match = matchFromRef(source, loaded.conversation, loaded.header, ref);
				if (!match) continue;
				const key = matchKey(match);
				if (!seenMatches.has(key)) {
					seenMatches.add(key);
					matches.push(match);
				}
			} else {
				const nonUser = nonUserFromRef(source, loaded.conversation, loaded.header, ref);
				const key = nonUserKey(nonUser);
				if (!seenNonUser.has(key)) {
					seenNonUser.add(key);
					nonUserMatches.push(nonUser);
				}
			}
		}
	}
	return { matches, nonUserMatches, readableSources };
}

/**
 * Find persisted user messages whose exact text hashes to `fingerprint`
 * (`sha256:<hex>` or bare hex) across `sources`.
 */
export async function findUserMessagesByFingerprint(
	sources: readonly SessionEntrySource[],
	fingerprint: string,
): Promise<UserMessageSearchResult> {
	const normalized = normalizeSha256Fingerprint(fingerprint);
	if (!normalized) return { matches: [], nonUserMatches: [], readableSources: 0 };
	const matches: UserMessageMatch[] = [];
	const seen = new Set<string>();
	let readableSources = 0;
	for (const source of sources) {
		const loaded = await loadEntrySource(source);
		if (!loaded) continue;
		readableSources++;
		for (const ref of loaded.entries) {
			if (!userMessageMatchesFingerprint(ref.entry, normalized)) continue;
			const match = matchFromRef(source, loaded.conversation, loaded.header, ref);
			if (!match) continue;
			const key = matchKey(match);
			if (!seen.has(key)) {
				seen.add(key);
				matches.push(match);
			}
		}
	}
	return { matches, nonUserMatches: [], readableSources };
}

/**
 * Prefer the caller's project, then the newest entry timestamp, while keeping
 * every candidate so ambiguity is never resolved by guessing.
 */
export function sortUserMessageMatches(
	matches: readonly UserMessageMatch[],
	preferredCwd?: string,
): UserMessageMatch[] {
	const normalized = (value: string): string => {
		const resolved = path.resolve(value);
		return process.platform === "win32" ? resolved.toLowerCase() : resolved;
	};
	const preferred = preferredCwd ? normalized(preferredCwd) : undefined;
	const sameProject = (match: UserMessageMatch): number =>
		preferred !== undefined && match.cwd !== undefined && normalized(match.cwd) === preferred ? 0 : 1;
	const timestamp = (match: UserMessageMatch): number => {
		const at = Date.parse(match.entryTimestamp);
		return Number.isNaN(at) ? 0 : at;
	};
	return [...matches].sort(
		(a, b) =>
			sameProject(a) - sameProject(b) ||
			timestamp(b) - timestamp(a) ||
			a.sourceId.localeCompare(b.sourceId) ||
			a.entryId.localeCompare(b.entryId),
	);
}

/** All persisted sessions under the sessions root, as entry-lookup sources (newest first). */
export async function listAllSessionEntrySources(
	sessionsRoot: string = getSessionsDir(),
): Promise<SessionEntrySource[]> {
	let sessions: SessionInfo[];
	try {
		sessions = collapseSessionContinuations(await listAllSessionsReadOnly(new FileSessionStorage(), sessionsRoot));
	} catch {
		return [];
	}
	return sessions.map(info => ({
		id: info.id,
		session: info.id,
		kind: "session" as const,
		...(info.title ? { title: info.title } : {}),
		...(info.cwd ? { cwd: info.cwd } : {}),
		filePath: info.path,
	}));
}

/**
 * Whether `header` can have an earlier segment to stitch. A root segment with
 * no recorded conversation id has no parent, and a later sibling continued
 * from it is not on its parent chain: a read of this file is a read of its own
 * branch. Only a recorded continuation (or a v4 sibling whose conversation id
 * differs from its own) needs the directory walk.
 */
function canHavePriorSegments(header: SessionHeader): boolean {
	return (
		header.continuationOf !== undefined ||
		(header.conversationId !== undefined && header.conversationId !== header.id)
	);
}

/** Segment ref of one file and its already-read header. */
function segmentRef(file: string, header: SessionHeader | undefined): ConversationSegment {
	const createdAt = header?.createdAt ?? header?.timestamp;
	return {
		id: header?.id ?? path.basename(file, ".jsonl"),
		path: file,
		...(typeof createdAt === "string" ? { createdAt } : {}),
	};
}

/** The segment chain of `filePath`'s conversation without reading transcripts; undefined for a non-session file. */
export async function describeConversation(filePath: string): Promise<ConversationDescription | undefined> {
	const start = path.resolve(filePath);
	const header = await readSegmentHeader(start);
	if (!header) return undefined;
	// A single-file conversation answers from its own header; the directory
	// walk is only needed when the file records an earlier segment.
	if (!canHavePriorSegments(header)) {
		return { session: header.conversationId ?? header.id, segments: [segmentRef(start, header)] };
	}
	let chain;
	try {
		chain = await findConversationSegments(start);
	} catch {
		return undefined;
	}
	return {
		session: chain.session,
		segments: chain.files.map(file => segmentRef(file, chain.headers.get(file))),
	};
}

/**
 * Display transcript of the whole conversation `filePath` belongs to. A single
 * file reads through {@link loadSessionMessagesReadOnly} unchanged; a rotated
 * conversation merges every segment's entries and follows the newest
 * segment's leaf. A file without a readable session header still reads as one
 * file, as it did before.
 */
export async function loadConversationMessagesReadOnly(filePath: string): Promise<ConversationTranscript> {
	const start = path.resolve(filePath);
	const header = await readSegmentHeader(start);
	// Only a file that records an earlier segment needs the directory walk;
	// everything else reads its own branch, as before.
	if (!header || !canHavePriorSegments(header)) {
		return {
			session: header?.conversationId ?? header?.id ?? path.basename(start, ".jsonl"),
			segments: [segmentRef(start, header)],
			messages: await loadSessionMessagesReadOnly(start),
		};
	}
	let chain;
	try {
		chain = await findConversationSegments(start);
	} catch {
		return {
			session: header.conversationId ?? header.id,
			segments: [segmentRef(start, header)],
			messages: await loadSessionMessagesReadOnly(start),
		};
	}
	const segments = chain.files.map(file => segmentRef(file, chain.headers.get(file)));
	if (segments.length === 1) {
		return { session: chain.session, segments, messages: await loadSessionMessagesReadOnly(start) };
	}
	const merged = new Map<string, SessionEntry>();
	let leafId: string | null = null;
	for (const segment of segments) {
		let entries: SessionEntry[];
		try {
			entries = await loadTranscriptEntries(segment.path);
		} catch (error) {
			// A segment removed between the header scan and the read keeps the rest readable.
			if (segment.path === start) throw error;
			continue;
		}
		for (const entry of entries) merged.set(entry.id, entry);
		if (entries.length > 0) leafId = resolveSessionLeafId(entries);
	}
	return {
		session: chain.session,
		segments,
		messages: await transcriptMessagesFromEntries([...merged.values()], leafId),
	};
}

/**
 * The live branch extended with the conversation's earlier on-disk segments:
 * the branch keeps its own leaf (unflushed turns stay visible), while a parent
 * missing from it resolves through the persisted segments. Returns the branch
 * unchanged when the conversation is a single file or has no readable header.
 */
export async function extendBranchWithPriorSegments(
	branch: readonly SessionEntry[],
	sessionFile: string | undefined,
): Promise<{ entries: SessionEntry[]; conversation?: ConversationDescription }> {
	if (!sessionFile || branch.length === 0) return { entries: [...branch] };
	const conversation = await describeConversation(sessionFile);
	if (!conversation || conversation.segments.length <= 1) return { entries: [...branch] };
	const start = path.resolve(sessionFile);
	const merged = new Map<string, SessionEntry>();
	for (const segment of conversation.segments) {
		let entries: SessionEntry[];
		try {
			entries = await loadTranscriptEntries(segment.path);
		} catch (error) {
			if (segment.path === start) throw error;
			continue;
		}
		for (const entry of entries) merged.set(entry.id, entry);
	}
	for (const entry of branch) merged.set(entry.id, entry);
	const entries: SessionEntry[] = [];
	const seen = new Set<string>();
	let current: SessionEntry | undefined = branch.at(-1);
	while (current && !seen.has(current.id)) {
		seen.add(current.id);
		entries.push(current);
		current = current.parentId ? merged.get(current.parentId) : undefined;
	}
	return { entries: entries.reverse(), conversation };
}

/**
 * Insert a provenance block after a transcript's heading line (the first
 * line), so the segment scope reads before the detail caption and turns.
 */
export function withProvenanceAfterHeading(text: string, provenance: string): string {
	if (!provenance) return text;
	const newline = text.indexOf("\n");
	if (newline < 0) return `${text}\n\n${provenance}\n`;
	return `${text.slice(0, newline)}\n\n${provenance}\n\n${text.slice(newline + 1)}`;
}

/**
 * Markdown provenance block for a conversation read: which segment files the
 * read covers, so a segment-limited transcript is never mistaken for the whole
 * conversation. Empty for a single-file conversation.
 *
 * `coverage` is `stitched` (every segment, in order), `{ segment }` (one file
 * by index), or `{ live }` (the caller's in-memory branch, which holds the
 * turns retained in that segment). `wholeConversationUrl` names the read that
 * returns all of it.
 */
export function conversationProvenance(
	conversation: ConversationDescription,
	coverage: { mode: "stitched" } | { mode: "segment"; index: number } | { mode: "live"; path: string },
	wholeConversationUrl?: string,
): string {
	const { session, segments } = conversation;
	if (segments.length <= 1) return "";
	const opposite = wholeConversationUrl ? ` Read the whole conversation with \`${wholeConversationUrl}\`.` : "";
	const lines = [
		`Conversation ${session} spans ${segments.length} segments (oldest → newest):`,
		...segments.map(
			(segment, index) =>
				`${index + 1}. ${segment.id}${segment.createdAt ? ` · ${segment.createdAt.slice(0, 10)}` : ""}`,
		),
		"",
	];
	switch (coverage.mode) {
		case "stitched":
			lines.push("This read stitches every segment in order.");
			break;
		case "live": {
			const index = segments.findIndex(segment => segment.path === coverage.path);
			const segment = segments[index];
			lines.push(
				index < 0
					? `This is the live context; it holds only the turns retained in the current segment.${opposite}`
					: `This is the live context of segment ${index + 1} of ${segments.length} (${segment!.id}); it holds only the turns retained in that segment.${opposite}`,
			);
			break;
		}
		default: {
			const segment = segments[coverage.index];
			lines.push(
				`This read covers segment ${coverage.index + 1} of ${segments.length} (${segment?.id ?? session}).${opposite}`,
			);
		}
	}
	return lines.join("\n");
}
