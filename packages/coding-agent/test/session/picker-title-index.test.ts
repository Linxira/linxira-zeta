import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { closeSessionIndex } from "@linxiraos/zeta/session/session-index";
import { listIndexedSessions } from "@linxiraos/zeta/session/session-listing";
import { SessionManager } from "@linxiraos/zeta/session/session-manager";
import { getConfigRootDir, removeSyncWithRetries, setAgentDir } from "@linxiraos/pi-utils";
import { makeAssistantMessage } from "../session-manager/helpers";

/**
 * The resume picker paints only the settled full scan. history.db still
 * backfills titles for other readers, but an indexed row cannot flash a
 * conversation the full scan will not return.
 */
describe("resume picker title index", () => {
	let testAgentDir: string;
	let cwd: string;
	const originalAgentDir = process.env.ZETA_CODING_AGENT_DIR;

	beforeEach(() => {
		testAgentDir = fs.mkdtempSync(path.join(os.tmpdir(), "omp-picker-titles-"));
		cwd = path.join(testAgentDir, "cwd");
		fs.mkdirSync(cwd, { recursive: true });
		setAgentDir(testAgentDir);
	});

	afterEach(() => {
		// Windows cannot delete the open history.db.
		closeSessionIndex();
		if (originalAgentDir) {
			setAgentDir(originalAgentDir);
		} else {
			setAgentDir(path.join(getConfigRootDir(), "agent"));
			delete process.env.ZETA_CODING_AGENT_DIR;
		}
		removeSyncWithRetries(testAgentDir);
	});

	async function createSession(title?: string): Promise<string> {
		const session = SessionManager.create(cwd);
		session.appendMessage({ role: "user", content: `prompt for ${title ?? "untitled"}`, timestamp: 1 });
		if (title) await session.setSessionName(title, "user");
		session.appendMessage(makeAssistantMessage());
		await session.flush();
		const file = session.getSessionFile();
		if (!file) throw new Error("session did not materialize");
		await session.close();
		return file;
	}

	it("does not paint an indexed-only row for an unreadable session; the settle scan is authoritative", async () => {
		const titled = await createSession("Indexed title");
		const untitled = await createSession();
		// Unreadable now: only the index can still name this session.
		fs.truncateSync(titled, 0);

		const listing = await SessionManager.listForPicker(cwd);

		expect(listing.sessions.map(session => session.path)).toEqual([untitled]);
		expect((await listing.complete).map(session => session.path)).toEqual([untitled]);
		expect(await listIndexedSessions(SessionManager.getDefaultSessionDir(cwd))).not.toEqual([]);
	});

	it("backfills header titles the index lacks, while the settled scan stays authoritative", async () => {
		const sessionDir = SessionManager.getDefaultSessionDir(cwd);
		fs.mkdirSync(sessionDir, { recursive: true });
		const id = Bun.randomUUIDv7();
		const legacy = path.join(sessionDir, `2024-01-01T00-00-00-000Z_${id}.jsonl`);
		const header = { type: "session", version: 4, id, timestamp: "2024-01-01T00:00:00.000Z", cwd, title: "Legacy" };
		fs.writeFileSync(legacy, `${JSON.stringify(header)}\n`);

		const first = await SessionManager.listForPicker(cwd);
		expect(first.sessions.map(session => [session.path, session.title, session.created.toISOString()])).toEqual([
			[legacy, "Legacy", "2024-01-01T00:00:00.000Z"],
		]);
		expect(await first.complete).toEqual(first.sessions);

		fs.truncateSync(legacy, 0);
		const second = await SessionManager.listForPicker(cwd);
		expect(second.sessions).toEqual([]);
		expect(await second.complete).toEqual([]);
		// The index still serves callers that explicitly want indexed mentions.
		expect((await listIndexedSessions(sessionDir)).map(session => session.title)).toEqual(["Legacy"]);
	});

	it("leaves side panel chats out of both picker passes and out of --continue", async () => {
		const terminal = await createSession("Terminal chat");
		process.env.PI_SESSION_ORIGIN = "chrome";
		try {
			await createSession("Panel chat");
		} finally {
			delete process.env.PI_SESSION_ORIGIN;
		}

		const listing = await SessionManager.listForPicker(cwd);
		expect(listing.sessions.map(session => session.path)).toEqual([terminal]);
		expect((await listing.complete).map(session => session.path)).toEqual([terminal]);
		const resumed = await SessionManager.continueRecent(cwd);
		expect(resumed.getSessionFile()).toBe(terminal);
		await resumed.close();
	});
});
