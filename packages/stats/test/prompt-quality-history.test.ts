import { describe, expect, it } from "bun:test";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import { initDb, insertUserMessageStats } from "@linxiraos/pi-stats/db";
import { parseSessionFile } from "@linxiraos/pi-stats/parser";
import type { UserPromptState } from "@linxiraos/pi-stats/parser";
import { USER_PROMPT_SCHEMA_VERSION } from "@linxiraos/pi-stats/prompt-quality";
import { getSessionsDir } from "@linxiraos/pi-utils";
import { installStatsTestIsolation } from "./helpers/temp-agent";

installStatsTestIsolation("@pi-stats-prompt-quality-history-");

type UserMetadata = { synthetic?: boolean; attribution?: "agent" | "user"; promptOrigin?: "command" | "template" };

interface UserEntry {
	entryId: string;
	timestamp: string;
	content: string | { type: string; text?: string }[];
	metadata?: UserMetadata;
}

function userEntry({ entryId, timestamp, content, metadata }: UserEntry) {
	return {
		type: "message",
		id: entryId,
		parentId: null,
		timestamp,
		message: { role: "user", content, ...metadata },
	};
}

async function writeSession(
	folderSlug: string,
	fileName: string,
	header: { id: string; timestamp: string; cwd: string; parentSession?: string; continuationOf?: string },
	entries: unknown[],
): Promise<string> {
	const sessionDir = path.join(getSessionsDir(), folderSlug);
	await fs.mkdir(sessionDir, { recursive: true });
	const sessionFile = path.join(sessionDir, fileName);
	const headerEntry = { type: "session", version: 3, ...header };
	// `SessionManager` leads every transcript with a title slot, ahead of the header.
	const titleSlot = { type: "title", v: 1, title: "", updatedAt: header.timestamp, pad: "" };
	const lines = [titleSlot, headerEntry, ...entries].map(entry => JSON.stringify(entry)).join("\n");
	await Bun.write(sessionFile, `${lines}\n`);
	return sessionFile;
}

async function ingest(file: string, fromOffset = 0, state?: Parameters<typeof parseSessionFile>[2]) {
	const parsed = await parseSessionFile(file, fromOffset, state);
	await initDb();
	insertUserMessageStats(parsed.userStats);
	return parsed;
}

interface Row {
	entry_id: string;
	session_file: string;
	prose: string;
	prose_hash: string;
	turn_kind: string;
	prompt_schema_version: number;
}

async function rows(): Promise<Row[]> {
	const db = await initDb();
	return db
		.query(
			"SELECT entry_id, session_file, prose, prose_hash, turn_kind, prompt_schema_version FROM user_messages ORDER BY timestamp, entry_id",
		)
		.all() as Row[];
}

const TS = (minute: number) => new Date(Date.UTC(2026, 5, 24, 10, minute)).toISOString();

describe("prompt-quality ingestion follows the canonical user-prompt stream", () => {
	it("keeps one row per persisted prompt across segments and forks, with role and schema version", async () => {
		const parentFile = await writeSession(
			"--tmp--pq",
			"01_parent.jsonl",
			{ id: "seg-1", timestamp: TS(0), cwd: "/tmp/project" },
			[
				userEntry({ entryId: "u-intent", timestamp: TS(0), content: "please refactor the parser" }),
				userEntry({
					entryId: "u-multi",
					timestamp: TS(1),
					content: [
						{ type: "text", text: "look at src/a.ts" },
						{ type: "text", text: "it throws on load" },
					],
				}),
				userEntry({
					entryId: "u-synthetic",
					timestamp: TS(2),
					content: "continue automatically",
					metadata: { synthetic: true },
				}),
				userEntry({
					entryId: "u-agent",
					timestamp: TS(3),
					content: "parent says the file moved",
					metadata: { attribution: "agent" },
				}),
				userEntry({
					entryId: "u-command",
					timestamp: TS(4),
					content: "/review src/a.ts",
					metadata: { promptOrigin: "command" },
				}),
			],
		);
		await ingest(parentFile);

		// A continuation segment publishes only the post-compaction tail; the copy
		// of an earlier entry exists only to prove the duplicate is owned once.
		const segmentFile = await writeSession(
			"--tmp--pq",
			"02_segment.jsonl",
			{
				id: "seg-2",
				timestamp: TS(5),
				cwd: "/tmp/project",
				parentSession: "seg-1",
				continuationOf: "seg-1",
			},
			[
				userEntry({
					entryId: "u-multi",
					timestamp: TS(1),
					content: [
						{ type: "text", text: "look at src/a.ts" },
						{ type: "text", text: "it throws on load" },
					],
				}),
				userEntry({ entryId: "u-corr", timestamp: TS(6), content: "no, the other file" }),
			],
		);
		await ingest(segmentFile);

		// A fork deep-copies its parent's entries under the same entry ids and
		// then adds its own prompt.
		const forkFile = await writeSession(
			"--tmp--pq",
			"03_fork.jsonl",
			{ id: "fork-1", timestamp: TS(7), cwd: "/tmp/project", parentSession: "seg-1" },
			[
				userEntry({ entryId: "u-intent", timestamp: TS(0), content: "please refactor the parser" }),
				userEntry({ entryId: "u-fork", timestamp: TS(8), content: "also update the tests" }),
			],
		);
		await ingest(forkFile);

		const stored = await rows();
		expect(stored.map(row => row.entry_id)).toEqual(["u-intent", "u-multi", "u-corr", "u-fork"]);
		// The entity that first stored the prompt owns it, and its segment's copy
		// never lands as a second row.
		expect(stored[0]!.session_file).toBe(parentFile);
		expect(stored.map(row => row.turn_kind)).toEqual(["intent", "followup", "correction", "followup"]);
		expect(stored.every(row => row.prompt_schema_version === USER_PROMPT_SCHEMA_VERSION)).toBe(true);
		// Multi-block prompts join with a newline, exactly like the history reader.
		expect(stored[1]!.prose).toBe("look at src/a.ts\nit throws on load");
		expect(stored[1]!.prose_hash).toBe(Bun.hash("look at src/a.ts\nit throws on load").toString(16));
	});

	it("produces one row per transcript entry when both files are replayed in either order", async () => {
		const first = await writeSession("--tmp--pq-order", "01_a.jsonl", { id: "a", timestamp: TS(0), cwd: "/tmp/p" }, [
			userEntry({ entryId: "u-a", timestamp: TS(0), content: "first ask" }),
		]);
		const second = await writeSession(
			"--tmp--pq-order",
			"02_b.jsonl",
			{ id: "b", timestamp: TS(1), cwd: "/tmp/p", parentSession: "a" },
			[
				userEntry({ entryId: "u-a", timestamp: TS(0), content: "first ask" }),
				userEntry({ entryId: "u-b", timestamp: TS(2), content: "next ask" }),
			],
		);
		// The child syncs first: the fork guard still stores each entry once.
		await ingest(second);
		await ingest(first);
		const stored = await rows();
		expect(stored.map(row => row.entry_id).toSorted()).toEqual(["u-a", "u-b"]);
		// The child's copy of u-a owns the row because it parsed first; u-b is a
		// follow-up of the conversation the copy represents.
		expect(stored.find(row => row.entry_id === "u-a")!.session_file).toBe(second);
		expect(stored.map(row => row.turn_kind).toSorted()).toEqual(["followup", "intent"]);
	});

	it("classifies a prompt appended after a resume as a follow-up, even with a legacy cursor", async () => {
		const file = await writeSession(
			"--tmp--pq-resume",
			"01_live.jsonl",
			{ id: "live", timestamp: TS(0), cwd: "/tmp/p" },
			[userEntry({ entryId: "u-1", timestamp: TS(0), content: "build the feature" })],
		);
		const first = await parseSessionFile(file);
		expect(first.userStats.map(row => row.turnKind)).toEqual(["intent"]);
		expect(first.parserState?.userPrompts).toEqual({ prose: 1, continuation: false } satisfies UserPromptState);

		const appended = JSON.stringify(userEntry({ entryId: "u-2", timestamp: TS(3), content: "and the tests" }));
		await fs.appendFile(file, `${appended}\n`);
		const second = await parseSessionFile(file, first.newOffset, first.parserState);
		expect(second.userStats.map(row => row.turnKind)).toEqual(["followup"]);

		const legacy = { ...first.parserState, userPrompts: undefined };
		const third = await parseSessionFile(file, first.newOffset, legacy as typeof first.parserState);
		// A cursor from before prompt roles existed rebuilds its ordinal from the
		// prefix instead of calling the resumed prompt an intent.
		expect(third.userStats.map(row => row.turnKind)).toEqual(["followup"]);
	});

	it("marks a continuation segment's first prompt a follow-up, never an intent", async () => {
		const segment = await writeSession(
			"--tmp--pq-tail",
			"01_tail.jsonl",
			{ id: "tail", timestamp: TS(0), cwd: "/tmp/p", parentSession: "head", continuationOf: "head" },
			[userEntry({ entryId: "u-tail", timestamp: TS(1), content: "continue with the migration" })],
		);
		const parsed = await parseSessionFile(segment);
		expect(parsed.userStats.map(row => row.turnKind)).toEqual(["followup"]);
	});
});
