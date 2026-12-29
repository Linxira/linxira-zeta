import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import * as path from "node:path";
import { getAgentDir, setAgentDir, TempDir } from "@linxiraos/pi-utils";
import type { SessionEntry } from "../src/session/session-entries";
import { TrackingTool } from "../src/tools/tracking";
import { readTrackingActionRows } from "../src/tools/tracking-actions-log";
import {
	normalizeTrackingActionRow,
	normalizeTrackingStatus,
	trackingTextFingerprint,
	TRACKING_REQUIREMENT_EXCERPT_MAX,
	type TrackingAction,
	type TrackingStatus,
} from "../src/tools/tracking-schema";
import type { ToolSession } from "../src/tools/registry";

const USER_TEXT = "用户补充：先把 tracking 记录格式规范化";

function userEntry(id: string, text: string, timestamp = "2026-12-29T10:00:00.000Z"): SessionEntry {
	return {
		type: "message",
		id,
		parentId: null,
		timestamp,
		message: { role: "user", content: text, timestamp: Date.parse(timestamp) },
	} as unknown as SessionEntry;
}

function makeSession(cwd: string, entries: SessionEntry[] = []): ToolSession {
	return {
		cwd,
		hasUI: false,
		getSessionId: () => "conv-1",
		sessionManager: {
			getEntries: () => entries,
			getSessionId: () => "conv-1",
		} as unknown as ToolSession["sessionManager"],
	} as unknown as ToolSession;
}

async function readStatus(cwd: string): Promise<TrackingStatus | null> {
	const raw: unknown = await Bun.file(path.join(cwd, ".zeta", "tracking", "status.json")).json();
	return normalizeTrackingStatus(raw);
}

async function readActions(cwd: string): Promise<TrackingAction[]> {
	const actions: TrackingAction[] = [];
	for (const line of await readTrackingActionRows(path.join(cwd, ".zeta", "tracking"))) {
		const row = normalizeTrackingActionRow(line);
		if (row) actions.push(row);
	}
	return actions;
}

describe("tracking_update upsert_requirement", () => {
	let tempDir: TempDir;
	let originalAgentDir: string;

	beforeEach(() => {
		tempDir = TempDir.createSync("@pi-tracking-upsert-");
		originalAgentDir = getAgentDir();
		setAgentDir(path.join(tempDir.path(), "agent"));
	});

	afterEach(async () => {
		setAgentDir(originalAgentDir);
		await tempDir.remove().catch(() => {});
	});

	it("creates a treq_ requirement with exact source capture and typed action row", async () => {
		const cwd = tempDir.path();
		const tool = new TrackingTool(makeSession(cwd, [userEntry("entry-1", USER_TEXT)]));
		const result = await tool.execute("call", {
			op: "upsert_requirement",
			text: "Normalize tracking records",
			priority: "P1",
			refs: ["REQ-293"],
			source: { kind: "user", sessionId: "conv-1", entryId: "entry-1" },
		} as never);
		expect(result.isError).not.toBe(true);
		const requirement = result.details?.requirement;
		expect(requirement?.id).toMatch(/^treq_[A-Za-z0-9_-]+$/);
		expect(requirement).toMatchObject({
			text: "Normalize tracking records",
			status: "inbox",
			priority: "P1",
			refs: ["REQ-293"],
		});
		expect(requirement?.source).toMatchObject({
			kind: "user",
			sessionId: "conv-1",
			entryId: "entry-1",
			binding: "exact",
			fingerprint: trackingTextFingerprint(USER_TEXT),
			aliases: [],
			fallback: {
				excerpt: USER_TEXT,
				originalLength: USER_TEXT.length,
				truncated: false,
			},
		});

		const status = await readStatus(cwd);
		expect(status?.schemaVersion).toBe(2);
		expect(status?.requirements).toHaveLength(1);
		expect(status?.requirements[0]?.id).toBe(requirement?.id);
		expect(status?.lastSessionId).toBe("conv-1");

		const actions = await readActions(cwd);
		expect(actions).toHaveLength(1);
		expect(actions[0]).toMatchObject({
			schemaVersion: 2,
			type: "requirement.added",
			actor: "agent",
			sessionId: "conv-1",
			requirementId: requirement?.id,
			action: `requirement ${requirement?.id} added`,
			detail: "Normalize tracking records",
			refs: ["REQ-293"],
		});
		expect(actions[0]?.id).toMatch(/^evt_[A-Za-z0-9_-]+$/);
	});

	it("updates lifecycle, requires reasons for deferred/dropped, and validates inputs", async () => {
		const cwd = tempDir.path();
		const tool = new TrackingTool(makeSession(cwd));
		const created = await tool.execute("create", {
			op: "upsert_requirement",
			text: "Ship tracking v2",
		} as never);
		const id = created.details?.requirement?.id;
		expect(id).toBeDefined();

		const active = await tool.execute("update", {
			op: "upsert_requirement",
			requirement_id: id,
			status: "active",
			priority: "P0",
			owner: "AgentA",
			refs: ["REQ-293", "REQ-293", "plan.md"],
		} as never);
		expect(active.isError).not.toBe(true);
		expect(active.details?.requirement).toMatchObject({
			id,
			status: "active",
			priority: "P0",
			owner: "AgentA",
			refs: ["REQ-293", "plan.md"],
		});

		const deferredWithoutReason = await tool.execute("defer-bad", {
			op: "upsert_requirement",
			requirement_id: id,
			status: "deferred",
		} as never);
		expect(deferredWithoutReason.isError).toBe(true);
		const errorContent = deferredWithoutReason.content[0];
		expect(errorContent?.type).toBe("text");
		if (errorContent?.type === "text") expect(errorContent.text).toContain("requires a reason");
		expect((await readStatus(cwd))?.requirements[0]?.status).toBe("active");

		const deferred = await tool.execute("defer", {
			op: "upsert_requirement",
			requirement_id: id,
			status: "deferred",
			reason: "waiting on schema review",
		} as never);
		expect(deferred.isError).not.toBe(true);
		expect(deferred.details?.requirement).toMatchObject({
			status: "deferred",
			reason: "waiting on schema review",
		});

		const done = await tool.execute("done", {
			op: "upsert_requirement",
			requirement_id: id,
			status: "done",
		} as never);
		expect(done.details?.requirement?.closedAt).toBeDefined();
		const closedEvent = (await readActions(cwd)).at(-1);
		expect(closedEvent).toMatchObject({ type: "requirement.closed", requirementId: id });

		const reopened = await tool.execute("reopen", {
			op: "upsert_requirement",
			requirement_id: id,
			status: "active",
		} as never);
		expect(reopened.details?.requirement?.closedAt).toBeUndefined();

		for (const params of [
			{ op: "upsert_requirement", requirement_id: "not_a_treq", status: "active" },
			{ op: "upsert_requirement", text: "x", status: "bogus" },
			{ op: "upsert_requirement", text: "   " },
			{ op: "upsert_requirement" },
			{ op: "upsert_requirement", requirement_id: "treq_missing", status: "active" },
		]) {
			const result = await tool.execute("invalid", params as never);
			expect(result.isError).toBe(true);
		}
	});

	it("stores fallback/pending sources with bounded excerpts and no invented entry IDs", async () => {
		const cwd = tempDir.path();
		const tool = new TrackingTool(makeSession(cwd));
		const longText = "x".repeat(TRACKING_REQUIREMENT_EXCERPT_MAX + 200);

		const missingEntry = await tool.execute("missing", {
			op: "upsert_requirement",
			text: longText,
			source: { kind: "user", sessionId: "conv-1", entryId: "does-not-exist" },
		} as never);
		expect(missingEntry.isError).not.toBe(true);
		expect(missingEntry.details?.requirement?.source).toMatchObject({
			kind: "user",
			sessionId: "conv-1",
			binding: "fallback",
		});
		expect(missingEntry.details?.requirement?.source?.entryId).toBeUndefined();
		expect(missingEntry.details?.requirement?.source?.fallback).toMatchObject({
			originalLength: longText.length,
			truncated: true,
		});
		expect(missingEntry.details?.requirement?.source?.fallback?.excerpt).toHaveLength(
			TRACKING_REQUIREMENT_EXCERPT_MAX,
		);

		const pending = await tool.execute("pending", {
			op: "upsert_requirement",
			text: "Queued instruction",
			source: { kind: "user", sessionId: "conv-1", binding: "pending" },
		} as never);
		expect(pending.isError).not.toBe(true);
		expect(pending.details?.requirement?.source).toMatchObject({
			sessionId: "conv-1",
			binding: "pending",
			aliases: [],
			fallback: { excerpt: "Queued instruction", originalLength: 18, truncated: false },
		});
		expect(pending.details?.requirement?.source?.entryId).toBeUndefined();
	});

	it("upgrades a legacy v1 status on the next write without losing existing fields", async () => {
		const cwd = tempDir.path();
		const dir = path.join(cwd, ".zeta", "tracking");
		await Bun.file(path.join(dir, "status.json")).write(
			JSON.stringify({
				phase: "legacy-phase",
				progress: "legacy-progress",
				now: "legacy now",
				next: ["legacy next"],
				blockers: ["legacy blocker"],
				decisions: ["legacy decision"],
				lastUpdated: "2026-12-18T00:00:00.000Z",
				lastSessionId: "legacy-session",
			}),
		);
		const tool = new TrackingTool(makeSession(cwd));
		const result = await tool.execute("upgrade", {
			op: "update_status",
			phase: "new-phase",
		} as never);
		expect(result.isError).not.toBe(true);
		const status = await readStatus(cwd);
		expect(status).toMatchObject({
			schemaVersion: 2,
			phase: "new-phase",
			progress: "legacy-progress",
			now: "legacy now",
			next: ["legacy next"],
			blockers: ["legacy blocker"],
			decisions: ["legacy decision"],
			requirements: [],
			lastSessionId: "conv-1",
		});
		const actions = await readActions(cwd);
		expect(actions).toHaveLength(1);
		expect(actions[0]).toMatchObject({
			schemaVersion: 2,
			type: "status.updated",
			actor: "agent",
			sessionId: "conv-1",
			action: "status updated",
		});
	});

	it("serializes concurrent upserts under the tracking lock and preserves requirements on update_status", async () => {
		const cwd = tempDir.path();
		const first = new TrackingTool(makeSession(cwd));
		const second = new TrackingTool(makeSession(cwd));
		const [a, b] = await Promise.all([
			first.execute("a", { op: "upsert_requirement", text: "First requirement" } as never),
			second.execute("b", { op: "upsert_requirement", text: "Second requirement" } as never),
		]);
		expect(a.isError).not.toBe(true);
		expect(b.isError).not.toBe(true);
		const status = await readStatus(cwd);
		expect(status?.requirements.map(requirement => requirement.text).sort()).toEqual([
			"First requirement",
			"Second requirement",
		]);

		const updated = await first.execute("status", {
			op: "update_status",
			now: "Keeping human summary",
			next: ["Finish schema"],
		} as never);
		expect(updated.isError).not.toBe(true);
		expect(updated.details?.status?.requirements).toHaveLength(2);
		expect(updated.details?.status?.now).toBe("Keeping human summary");
		const onDisk = await readStatus(cwd);
		expect(onDisk?.schemaVersion).toBe(2);
		expect(onDisk?.requirements).toHaveLength(2);
		expect(onDisk?.now).toBe("Keeping human summary");
	});
});
