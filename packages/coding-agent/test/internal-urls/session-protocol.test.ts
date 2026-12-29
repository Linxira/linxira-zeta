/**
 * Contracts: `session://` reads a conversation's compaction segments.
 *
 * - Bare `session://` lists one collapsed row and names its segment files.
 * - `session://<segmentId>` reads that segment's own JSONL, so an early
 *   segment's prompt is reachable even when the newest segment retains only
 *   its tail. The root segment's id is the conversation id, so it reads the
 *   stitched conversation.
 * - `session://<conversationId>` stitches every segment, oldest first.
 */
import { afterEach, beforeEach, describe, expect, it, spyOn } from "bun:test";
import { createHash } from "node:crypto";
import * as nodeFs from "node:fs";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { __resetDirsFromEnvForTests, removeWithRetries, setAgentDir } from "@linxiraos/pi-utils";
import { InternalUrlRouter } from "@linxiraos/zeta/internal-urls";
import { closeSessionIndex } from "@linxiraos/zeta/session/session-index";
import { CURRENT_SESSION_VERSION } from "@linxiraos/zeta/session/session-entries";
import { loadTranscriptEntries } from "@linxiraos/zeta/session/session-loader";
import { sessionDirForCwd } from "@linxiraos/zeta/session/session-paths";
import { createSegmentedConversation, SEGMENT_PROMPTS, type SegmentedConversation } from "../helpers/segmented-session";
import { resourceText } from "../helpers/resource-text";

let root: string;
let cwd: string;
let conversation: SegmentedConversation;

async function readSession(url: string): Promise<string> {
	return resourceText(await InternalUrlRouter.instance().resolve(url, { cwd }));
}

/** The rendered transcript, without the heading and provenance block above it. */
function transcriptBody(content: string): string {
	const detail = /^Detail: .*$/m.exec(content);
	return detail ? content.slice(detail.index + detail[0].length) : content;
}

function occurrences(text: string, needle: string): number {
	return text.match(new RegExp(needle, "g"))?.length ?? 0;
}

/** Shortest prefix of `id` that no other id of the fixture starts with. */
function uniquePrefix(id: string, others: readonly string[]): string {
	for (let length = 4; length <= id.length; length++) {
		const prefix = id.slice(0, length);
		if (!others.some(other => other.startsWith(prefix))) return prefix;
	}
	return id;
}

/** One current-version single-file session with a user prompt and an assistant reply. */
async function writeSimpleSession(
	cwd: string,
	id: string,
	prompt: string,
	createdAt: number,
	title?: string,
): Promise<string> {
	const dir = sessionDirForCwd(cwd);
	await fs.mkdir(dir, { recursive: true });
	const stamp = new Date(createdAt).toISOString().replace(/[:.]/g, "-");
	const file = path.join(dir, `${stamp}_${id}.jsonl`);
	const timestamp = new Date(createdAt).toISOString();
	const header = {
		type: "session",
		version: CURRENT_SESSION_VERSION,
		id,
		conversationId: id,
		segmentId: id,
		timestamp,
		createdAt: timestamp,
		cwd,
		...(title ? { title } : {}),
	};
	const user = {
		type: "message",
		id: "u1",
		parentId: null,
		timestamp,
		message: { role: "user", content: prompt, timestamp: createdAt },
	};
	const assistant = {
		type: "message",
		id: "a1",
		parentId: "u1",
		timestamp,
		message: {
			role: "assistant",
			content: [{ type: "text", text: "assistant secret reply" }],
			api: "anthropic-messages",
			provider: "anthropic",
			model: "test-model",
			usage: {},
			stopReason: "stop",
			timestamp: createdAt + 1,
		},
	};
	await fs.writeFile(file, `${[header, user, assistant].map(entry => JSON.stringify(entry)).join("\n")}\n`);
	await fs.utimes(file, new Date(createdAt), new Date(createdAt));
	return file;
}

interface EntrySpec {
	id: string;
	role: "user" | "assistant";
	text: string;
	timestamp?: number;
}

/** One current-version session with an explicit linear entry chain and stable entry IDs. */
async function writeEntriesSession(
	cwd: string,
	id: string,
	entries: readonly EntrySpec[],
	createdAt: number,
): Promise<string> {
	const dir = sessionDirForCwd(cwd);
	await fs.mkdir(dir, { recursive: true });
	const stamp = new Date(createdAt).toISOString().replace(/[:.]/g, "-");
	const file = path.join(dir, `${stamp}_${id}.jsonl`);
	const timestamp = new Date(createdAt).toISOString();
	const header = {
		type: "session",
		version: CURRENT_SESSION_VERSION,
		id,
		conversationId: id,
		segmentId: id,
		timestamp,
		createdAt: timestamp,
		cwd,
	};
	const records: unknown[] = [header];
	let parentId: string | null = null;
	for (const spec of entries) {
		const at = spec.timestamp ?? createdAt;
		const message =
			spec.role === "user"
				? { role: "user", content: spec.text, timestamp: at }
				: {
						role: "assistant",
						content: [{ type: "text", text: spec.text }],
						api: "anthropic-messages",
						provider: "anthropic",
						model: "test-model",
						usage: {},
						stopReason: "stop",
						timestamp: at,
					};
		records.push({
			type: "message",
			id: spec.id,
			parentId,
			timestamp: new Date(at).toISOString(),
			message,
		});
		parentId = spec.id;
	}
	await fs.writeFile(file, `${records.map(record => JSON.stringify(record)).join("\n")}\n`);
	await fs.utimes(file, new Date(createdAt), new Date(createdAt));
	return file;
}

function fingerprintOf(text: string): string {
	return createHash("sha256").update(text, "utf8").digest("hex");
}

beforeEach(async () => {
	root = await fs.mkdtemp(path.join(os.tmpdir(), "session-protocol-"));
	__resetDirsFromEnvForTests();
	setAgentDir(path.join(root, "agent"));
	InternalUrlRouter.resetForTests();
	cwd = path.join(root, "project");
	conversation = await createSegmentedConversation(cwd, sessionDirForCwd(cwd));
});

afterEach(async () => {
	InternalUrlRouter.resetForTests();
	__resetDirsFromEnvForTests();
	closeSessionIndex();
	await removeWithRetries(root);
});

describe("session:// compaction segments", () => {
	it("lists one collapsed row that names every segment file", async () => {
		const content = await readSession("session://");

		expect(content.match(new RegExp(`\\| ${conversation.conversationId} \\|`, "g"))).toHaveLength(1);
		expect(content).toContain(`3 (${conversation.segments.map(segment => segment.id).join(" ")})`);
	});

	it("reads an earlier segment's own JSONL by segment id", async () => {
		const content = await readSession(`session://${conversation.segments[1]!.id}`);
		const body = transcriptBody(content);

		expect(content).toContain("segment 2/3");
		expect(body).toContain(SEGMENT_PROMPTS[1]);
		// Segment 2 retains the tail from the second prompt; the newest segment
		// keeps only the third onward, so reading it alone never has these.
		expect(body).not.toContain(SEGMENT_PROMPTS[0]);
		expect(body).not.toContain(SEGMENT_PROMPTS[3]);
	});

	it("reads the newest segment alone when its segment id is named", async () => {
		const content = await readSession(`session://${conversation.segments[2]!.id}`);
		const body = transcriptBody(content);

		expect(content).toContain("segment 3/3");
		expect(body).toContain(SEGMENT_PROMPTS[2]);
		expect(body).toContain(SEGMENT_PROMPTS[3]);
		expect(body).not.toContain(SEGMENT_PROMPTS[0]);
	});

	it("stitches every segment for the canonical conversation id", async () => {
		const content = await readSession(`session://${conversation.conversationId}`);
		const body = transcriptBody(content);

		for (const prompt of SEGMENT_PROMPTS) expect(occurrences(body, prompt)).toBe(1);
		expect(content).toContain("spans 3 segments");
		expect(content).toContain("This read stitches every segment in order.");
		for (const segment of conversation.segments) expect(content).toContain(segment.id);
	});

	it("reads the conversation when the root segment id names it", async () => {
		// The root segment's id is the immutable conversation id (ADR-0142).
		expect(conversation.segments[0]!.id).toBe(conversation.conversationId);
		const body = transcriptBody(await readSession(`session://${conversation.segments[0]!.id}`));

		for (const prompt of SEGMENT_PROMPTS) expect(occurrences(body, prompt)).toBe(1);
	});

	it("resolves a unique segment-id prefix to that segment", async () => {
		const second = conversation.segments[1]!.id;
		const others = [conversation.conversationId, conversation.segments[2]!.id];
		const content = await readSession(`session://${uniquePrefix(second, others)}`);

		expect(content).toContain("segment 2/3");
		expect(transcriptBody(content)).toContain(SEGMENT_PROMPTS[1]);
	});

	it("scans the conversation directory once across repeated reads", async () => {
		const readdirs: string[] = [];
		const realReaddir = nodeFs.promises.readdir;
		const spy = spyOn(nodeFs.promises, "readdir").mockImplementation((async (target: nodeFs.PathLike) => {
			readdirs.push(String(target));
			return realReaddir(target, { withFileTypes: true });
		}) as unknown as typeof nodeFs.promises.readdir);
		try {
			// One grep re-resolves the same URL several times; a header scan per
			// resolution would re-read every segment header each time.
			await readSession(`session://${conversation.conversationId}`);
			await readSession(`session://${conversation.conversationId}`);
			// An explicit segment id reads its own file without a chain walk.
			await readSession(`session://${conversation.segments[1]!.id}`);
		} finally {
			spy.mockRestore();
		}
		const dir = path.dirname(conversation.segments[0]!.path);
		expect(readdirs.filter(target => target === dir)).toHaveLength(1);
	});
});

describe("session:// discovery and user prompts", () => {
	it("lists sessions across projects with cwd metadata and segment counts, newest first", async () => {
		const otherCwd = path.join(root, "another-project");
		const other = await createSegmentedConversation(otherCwd, sessionDirForCwd(otherCwd));
		const now = Date.now();
		await writeSimpleSession(path.join(root, "newer-project"), "newer-session", "newer prompt", now - 10_000);
		await writeSimpleSession(path.join(root, "older-project"), "older-session", "older prompt", now - 20_000);

		const content = await readSession("session://?all=1");

		expect(content).toContain("# Recent Sessions (all projects)");
		expect(content).toContain("| id | project | title | updated | segments |");
		expect(content).toContain(`| ${conversation.conversationId} | ${cwd} |`);
		expect(content).toContain(`| ${other.conversationId} | ${otherCwd} |`);
		expect(content.match(/3 \(/g)).toHaveLength(2);
		for (const segment of [...conversation.segments, ...other.segments]) expect(content).toContain(segment.id);
		expect(content.indexOf(conversation.conversationId)).toBeLessThan(content.indexOf("newer-session"));
		expect(content.indexOf("newer-session")).toBeLessThan(content.indexOf("older-session"));
	});

	it("bounds all-project listings by limit", async () => {
		const now = Date.now();
		await writeSimpleSession(path.join(root, "newer-project"), "newer-session", "newer prompt", now - 10_000);
		await writeSimpleSession(path.join(root, "older-project"), "older-session", "older prompt", now - 20_000);

		const content = await readSession("session://?all=1&limit=1");

		expect(content).toContain("Showing 1 of 3 sessions across all projects");
		expect(content).toContain(conversation.conversationId);
		expect(content).not.toContain("newer-session");
		expect(content).not.toContain("older-session");
		await expect(readSession("session://?all=1&limit=0")).rejects.toThrow("limit");
	});

	it("resolves any project's session globally by full id and unique prefix", async () => {
		const otherCwd = path.join(root, "another-project");
		const other = await createSegmentedConversation(otherCwd, sessionDirForCwd(otherCwd));

		const byId = await readSession(`session://${other.conversationId}`);
		expect(byId).toContain(other.conversationId);
		expect(transcriptBody(byId)).toContain(SEGMENT_PROMPTS[0]);

		const prefix = uniquePrefix(other.conversationId, [
			conversation.conversationId,
			...conversation.segments.map(segment => segment.id),
		]);
		const byPrefix = await readSession(`session://${prefix}`);
		expect(byPrefix).toContain(other.conversationId);
	});

	it("renders only user prompts with turn and time context", async () => {
		const content = await readSession(`session://${conversation.conversationId}?only=user`);
		const body = transcriptBody(content);

		expect(content).toContain("Detail: user full, assistant omit, thinking omit, call omit, result omit");
		expect(body).toMatch(/#1 · \d{2}:\d{2} · user: morning question/);
		for (const prompt of SEGMENT_PROMPTS) expect(body).toContain(`user: ${prompt}`);
		for (const answer of ["morning answer", "midday answer", "afternoon answer", "evening answer"]) {
			expect(body).not.toContain(answer);
		}

		const last = await readSession(`session://${conversation.conversationId}?only=user&turns=-1`);
		const lastBody = transcriptBody(last);
		expect(lastBody).toContain(`user: ${SEGMENT_PROMPTS[3]}`);
		expect(lastBody).not.toContain(SEGMENT_PROMPTS[0]);
		expect(lastBody).not.toContain("evening answer");
	});

	it("groups logical turns with ?group=turn and rejects unknown groups", async () => {
		const id = "grouped-session";
		await writeEntriesSession(
			cwd,
			id,
			[
				{ id: "u1", role: "user", text: "initial ask" },
				{ id: "a1", role: "assistant", text: "checking details" },
				{ id: "a2", role: "assistant", text: "final answer" },
				{ id: "u2", role: "user", text: "next ask" },
				{ id: "a3", role: "assistant", text: "next answer" },
			],
			Date.now(),
		);
		const grouped = await readSession(`session://${id}?group=turn`);
		const body = transcriptBody(grouped);
		expect(body).toContain("user: initial ask");
		expect(body).toContain("assistant: final answer");
		expect(body).toContain("user: next ask");
		expect(body).toContain("assistant: next answer");
		expect(body).toContain("[1 earlier assistant message folded]");
		await expect(readSession(`session://${id}?group=bogus`)).rejects.toThrow('session:// group must be "turn"');
	});

	it("composes only=user with budget and keeps detail per-kind filtering", async () => {
		const id = "long-prompt-session";
		await writeSimpleSession(cwd, id, `audit first ${"x".repeat(1200)}`, Date.now(), "Long Prompt Audit");

		const budgeted = await readSession(`session://${id}?only=user&budget=500`);
		expect(budgeted.length).toBeLessThanOrEqual(500);
		expect(budgeted).toContain("assistant omit");
		expect(budgeted).toContain("audit first");
		expect(budgeted).not.toContain("x".repeat(500));
		expect(budgeted).not.toContain("assistant secret reply");

		const brief = await readSession(`session://${id}?only=user&detail=brief&turns=1`);
		expect(brief).toContain("Detail: user brief, assistant omit, thinking omit, call omit, result omit");
		expect(brief).toContain("audit first");
		expect(brief).not.toContain("x".repeat(500));

		const perKind = await readSession(`session://${id}?detail=user:brief,assistant:full`);
		expect(perKind).toContain("Detail: user brief, assistant full, thinking full, call full, result full");
		expect(perKind).toContain("assistant secret reply");

		await expect(readSession(`session://${id}?only=assistant`)).rejects.toThrow('Expected "user"');
	});

	it("filters session listings and reads by since/until", async () => {
		const now = Date.now();
		const day = 24 * 60 * 60 * 1000;
		const recentCwd = path.join(root, "recent-project");
		const oldCwd = path.join(root, "old-project");
		const recentId = "recent-session";
		const oldId = "old-session";
		await writeSimpleSession(recentCwd, recentId, "recent audit prompt", now - 60 * 60 * 1000);
		await writeSimpleSession(oldCwd, oldId, "old audit prompt", now - 10 * day);

		const since = await readSession("session://?all=1&since=1d");
		expect(since).toContain(recentId);
		expect(since).not.toContain(oldId);

		const until = await readSession("session://?all=1&until=1d");
		expect(until).toContain(oldId);
		expect(until).not.toContain(recentId);
		expect(until).not.toContain(conversation.conversationId);

		const read = await readSession(`session://${recentId}?since=1d`);
		expect(transcriptBody(read)).toContain("recent audit prompt");
		const readUntil = await readSession(`session://${recentId}?until=1d`);
		expect(readUntil).toContain("no turn selected of 1 turn");

		await expect(readSession("session://?all=1&since=yesterday-ish")).rejects.toThrow("must be an age");
	});
});

describe("session:// exact user-message lookup", () => {
	it("returns the full original user text for the exact entry id without truncation", async () => {
		const longPrompt = `long-prefix ${"x".repeat(4000)} long-suffix`;
		const id = "exact-lookup-session";
		await writeEntriesSession(
			cwd,
			id,
			[
				{ id: "u1", role: "user", text: longPrompt },
				{ id: "a1", role: "assistant", text: "assistant secret reply" },
			],
			Date.now() - 10_000,
		);

		const content = await readSession(`session://${id}?entry=u1`);

		expect(content).toContain(`Session: ${id}`);
		expect(content).toContain("- Entry: u1 (user message)");
		expect(content).toContain("- Fingerprint: sha256:");
		expect(content).toContain(longPrompt);
		expect(content).toContain("long-suffix");
		expect(content).not.toContain("assistant secret reply");
		expect(content).not.toContain("Detail:");
	});

	it("selects the requested one of multiple and mid-run user messages", async () => {
		const id = "multi-user-session";
		await writeEntriesSession(
			cwd,
			id,
			[
				{ id: "u1", role: "user", text: "first user request" },
				{ id: "a1", role: "assistant", text: "first reply" },
				{ id: "u2", role: "user", text: "mid-run user amendment" },
				{ id: "a2", role: "assistant", text: "second reply" },
			],
			Date.now() - 20_000,
		);

		const first = await readSession(`session://${id}?entry=u1`);
		expect(first).toContain("first user request");
		expect(first).toContain("- Turn: 1 of 2");
		expect(first).not.toContain("mid-run user amendment");
		expect(first).not.toContain("first reply");

		const second = await readSession(`session://${id}?entry=u2`);
		expect(second).toContain("mid-run user amendment");
		expect(second).toContain("- Turn: 2 of 2");
		expect(second).toContain("## User message\n\nmid-run user amendment");
		expect(second).not.toContain("first reply");
		expect(second).not.toContain("second reply");
	});

	it("compacts only when budget is explicitly requested", async () => {
		const id = "budget-user-session";
		const longPrompt = `budget-prefix ${"y".repeat(3000)} budget-suffix`;
		await writeEntriesSession(cwd, id, [{ id: "u1", role: "user", text: longPrompt }], Date.now() - 30_000);

		const full = await readSession(`session://${id}?entry=u1`);
		expect(full).toContain(longPrompt);

		const budgeted = await readSession(`session://${id}?entry=u1&budget=500`);
		expect(budgeted.length).toBeLessThanOrEqual(500);
		expect(budgeted).toContain("budget-prefix");
		expect(budgeted).not.toContain(longPrompt);
		expect(budgeted).not.toContain("y".repeat(500));
	});

	it("returns a structured unavailable notice for a missing session id", async () => {
		const resource = await InternalUrlRouter.instance().resolve("session://missing-session?entry=u1", { cwd });

		expect(resource.contentType).toBe("text/markdown");
		expect(resource.content).toContain("# User message lookup unavailable");
		expect(resource.content).toContain('Session "missing-session" was not found');
		expect(resource.content).toContain('No session contains entry "u1"');
		expect(resource.content).toContain("source.fallback.excerpt");
		expect(resource.content).toContain("source.fallback.text");
	});

	it("returns a structured unavailable notice for a deleted conversation and missing entry", async () => {
		const id = "deleted-session";
		const file = await writeEntriesSession(cwd, id, [{ id: "u1", role: "user", text: "deleted prompt" }], Date.now());
		await fs.rm(file);

		const deleted = await readSession(`session://${id}?entry=u1`);
		expect(deleted).toContain("# User message lookup unavailable");
		expect(deleted).toContain("was not found");
		expect(deleted).toContain("source.fallback.excerpt");

		const hostless = await readSession("session://?entry=u1");
		expect(hostless).toContain("# User message lookup unavailable");
		expect(hostless).toContain('No session contains entry "u1"');

		const existingId = "missing-entry-session";
		await writeEntriesSession(
			cwd,
			existingId,
			[{ id: "u1", role: "user", text: "present prompt" }],
			Date.now() + 1000,
		);
		const missingEntry = await readSession(`session://${existingId}?entry=no-such-entry`);
		expect(missingEntry).toContain("# User message lookup unavailable");
		expect(missingEntry).toContain('Entry "no-such-entry" was not found in session');
		expect(missingEntry).toContain("source.fallback.excerpt");
	});

	it("reports a non-user entry as unavailable instead of returning it", async () => {
		const id = "non-user-entry-session";
		await writeEntriesSession(
			cwd,
			id,
			[
				{ id: "u1", role: "user", text: "real user prompt" },
				{ id: "a1", role: "assistant", text: "assistant reply" },
			],
			Date.now(),
		);

		const content = await readSession(`session://${id}?entry=a1`);
		expect(content).toContain("# User message lookup unavailable");
		expect(content).toContain('Entry "a1"');
		expect(content).toContain("not a persisted user message");
		expect(content).toContain("source.fallback.excerpt");
		expect(content).not.toContain("assistant reply");
	});

	it("searches globally by entry id across projects, including hostless and stale session ids", async () => {
		const otherCwd = path.join(root, "global-entry-project");
		await writeEntriesSession(
			otherCwd,
			"global-entry-session",
			[{ id: "global-entry", role: "user", text: "global entry wording" }],
			Date.now() - 5_000,
		);

		const hostless = await readSession("session://?entry=global-entry");
		expect(hostless).toContain("global entry wording");
		expect(hostless).toContain("global-entry-session");
		expect(hostless).toContain("- Match: global entry search");

		const stale = await readSession("session://stale-session-id?entry=global-entry");
		expect(stale).toContain("global entry wording");
		expect(stale).toContain("Matched by global entry search instead");
	});

	it("finds messages by fingerprint and lists all ambiguous candidates with same project first", async () => {
		const prompt = "duplicate fingerprint wording";
		const now = Date.now();
		await writeEntriesSession(
			cwd,
			"own-fingerprint-session",
			[{ id: "own-u1", role: "user", text: prompt }],
			now - 20_000,
		);
		const otherCwd = path.join(root, "fingerprint-other-project");
		await writeEntriesSession(
			otherCwd,
			"other-fingerprint-session",
			[{ id: "other-u1", role: "user", text: prompt }],
			now - 5_000,
		);
		const hex = fingerprintOf(prompt);

		const ambiguous = await readSession(`session://?fingerprint=${hex}`);
		expect(ambiguous).toContain("# Ambiguous user message lookup (2 candidates)");
		expect(ambiguous).toContain("own-fingerprint-session");
		expect(ambiguous).toContain("other-fingerprint-session");
		expect(ambiguous).toContain("own-u1");
		expect(ambiguous).toContain("other-u1");
		expect(ambiguous).toContain(prompt);
		expect(ambiguous.indexOf("own-fingerprint-session")).toBeLessThan(ambiguous.indexOf("other-fingerprint-session"));

		const prefixed = await readSession(`session://own-fingerprint-session?fingerprint=sha256:${hex}`);
		expect(prefixed).toContain("- Session: own-fingerprint-session");
		expect(prefixed).toContain("- Entry: own-u1 (user message)");
		expect(prefixed).toContain(prompt);
		expect(prefixed).not.toContain("other-fingerprint-session");
	});

	it("lists every ambiguous same-session fingerprint candidate instead of guessing", async () => {
		const prompt = "repeated prompt in one conversation";
		const id = "ambiguous-same-session";
		await writeEntriesSession(
			cwd,
			id,
			[
				{ id: "u1", role: "user", text: prompt },
				{ id: "a1", role: "assistant", text: "reply one" },
				{ id: "u2", role: "user", text: prompt },
			],
			Date.now(),
		);

		const content = await readSession(`session://${id}?fingerprint=${fingerprintOf(prompt)}`);
		expect(content).toContain("# Ambiguous user message lookup (2 candidates)");
		expect(content).toContain("- Entry: u1 (user message)");
		expect(content).toContain("- Entry: u2 (user message)");
		expect(content).not.toContain("reply one");
	});

	it("finds an entry persisted only in an earlier compaction segment", async () => {
		const entries = await loadTranscriptEntries(conversation.segments[0]!.path);
		const user = entries.find(
			entry =>
				entry.type === "message" && entry.message.role === "user" && entry.message.content === SEGMENT_PROMPTS[0],
		);
		expect(user).toBeDefined();
		if (!user) throw new Error("Expected the first segment's user entry");

		const content = await readSession(`session://${conversation.conversationId}?entry=${user.id}`);
		expect(content).toContain(SEGMENT_PROMPTS[0]);
		expect(content).toContain(`- Segment: ${conversation.segments[0]!.id} (1/3)`);

		const hostless = await readSession(`session://?entry=${user.id}`);
		expect(hostless).toContain(SEGMENT_PROMPTS[0]);
		expect(hostless).toContain(conversation.conversationId);
	});

	it("throws only for malformed lookup query syntax", async () => {
		await expect(readSession("session://?entry=")).rejects.toThrow("entry");
		await expect(readSession("session://?fingerprint=not-a-hash")).rejects.toThrow("fingerprint");
		await expect(readSession("session://?entry=u1&budget=1")).rejects.toThrow("budget");
	});
});
