import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { createHash } from "node:crypto";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import { TempDir } from "@linxiraos/pi-utils";
import {
	normalizeRequirementSource,
	normalizeTrackingActionRow,
	normalizeTrackingStatus,
	trackingFallbackFromText,
	trackingTextFingerprint,
	TRACKING_REQUIREMENT_EXCERPT_MAX,
	type TrackingAction,
	type TrackingStatus,
} from "../src/tools/tracking-schema";
import { rebindTrackingRequirements } from "../src/tools/tracking";
import { readTrackingActionRows } from "../src/tools/tracking-actions-log";

describe("tracking schema normalizers", () => {
	it("reads unversioned status.json as legacy v1 without destructive migration", () => {
		const raw = {
			phase: "implementation",
			progress: "halfway",
			now: "Wiring the schema",
			next: ["Tests"],
			blockers: ["review"],
			decisions: ["keep v1 readable"],
			lastUpdated: "2026-12-29T00:00:00.000Z",
			lastSessionId: "session-1",
			stage: "implementation",
			phases: [{ name: "implementation", status: "in_progress" }],
		};
		const normalized = normalizeTrackingStatus(raw);
		expect(normalized).not.toBeNull();
		expect(normalized?.schemaVersion).toBe(2);
		expect(normalized?.requirements).toEqual([]);
		expect(normalized?.phase).toBe("implementation");
		expect(normalized?.progress).toBe("halfway");
		expect(normalized?.now).toBe("Wiring the schema");
		expect(normalized?.next).toEqual(["Tests"]);
		expect(normalized?.blockers).toEqual(["review"]);
		expect(normalized?.decisions).toEqual(["keep v1 readable"]);
		expect(normalized?.stage).toBe("implementation");
		expect(normalized?.phases).toEqual([{ name: "implementation", status: "in_progress" }]);
		expect(normalized?.lastSessionId).toBe("session-1");
		// The input object is untouched.
		expect("schemaVersion" in raw).toBe(false);
	});

	it("round-trips a v2 status with structured requirements and source binding", () => {
		const text = "Normalize tracking records first";
		const fingerprint = trackingTextFingerprint(text);
		const raw: TrackingStatus = {
			schemaVersion: 2,
			phase: "implementation",
			progress: "tracking v2",
			now: "Designing the schema",
			next: ["Add requirements"],
			blockers: [],
			decisions: [],
			requirements: [
				{
					id: "treq_abc123",
					text,
					status: "inbox",
					priority: "P1",
					source: {
						kind: "user",
						sessionId: "session-1",
						entryId: "entry-1",
						segmentId: "segment-1",
						conversationId: "conv-1",
						turnIndex: 12,
						historyId: "agent-1",
						platformMessageId: "im-1",
						timestamp: "2026-12-29T10:00:00.000Z",
						binding: "exact",
						fingerprint,
						aliases: [{ sessionId: "old-session", entryId: "old-entry" }],
						fallback: { excerpt: text, originalLength: text.length, truncated: false },
					},
					createdAt: "2026-12-29T10:00:00.000Z",
					updatedAt: "2026-12-29T10:00:00.000Z",
					refs: ["REQ-293"],
				},
			],
			lastUpdated: "2026-12-29T10:00:00.000Z",
			lastSessionId: "session-1",
		};
		const normalized = normalizeTrackingStatus(JSON.parse(JSON.stringify(raw)));
		expect(normalized).toEqual(raw);
	});

	it("parses legacy action rows and typed v2 action rows", () => {
		const legacy = normalizeTrackingActionRow({
			timestamp: "2026-12-18T00:00:01.000Z",
			action: "read tracking files",
			detail: "baseline",
		});
		expect(legacy).toEqual({
			schemaVersion: 1,
			timestamp: "2026-12-18T00:00:01.000Z",
			action: "read tracking files",
			detail: "baseline",
			refs: [],
		});
		expect(normalizeTrackingActionRow(JSON.stringify({ timestamp: "t", action: "a" }))).toEqual({
			schemaVersion: 1,
			timestamp: "t",
			action: "a",
			refs: [],
		});

		const typed = normalizeTrackingActionRow({
			schemaVersion: 2,
			id: "evt_abc123",
			timestamp: "2026-12-29T10:05:00.000Z",
			type: "requirement.updated",
			actor: "agent",
			sessionId: "session-1",
			requirementId: "treq_abc123",
			action: "requirement promoted to active",
			detail: "merged into Now",
			refs: ["REQ-293"],
		});
		expect(typed).toEqual({
			schemaVersion: 2,
			id: "evt_abc123",
			timestamp: "2026-12-29T10:05:00.000Z",
			type: "requirement.updated",
			actor: "agent",
			sessionId: "session-1",
			requirementId: "treq_abc123",
			action: "requirement promoted to active",
			detail: "merged into Now",
			refs: ["REQ-293"],
		});
		expect(normalizeTrackingActionRow("not json")).toBeNull();
		expect(normalizeTrackingActionRow({})).toBeNull();
	});

	it("bounds fallback excerpts and fingerprints exact UTF-8 text", () => {
		const long = "a".repeat(TRACKING_REQUIREMENT_EXCERPT_MAX + 250);
		const fallback = trackingFallbackFromText(long);
		expect(fallback.excerpt).toHaveLength(TRACKING_REQUIREMENT_EXCERPT_MAX);
		expect(fallback.originalLength).toBe(long.length);
		expect(fallback.truncated).toBe(true);

		const exact = "用户补充：先把 tracking 记录格式规范化";
		const expected = createHash("sha256").update(exact, "utf8").digest("hex");
		expect(trackingTextFingerprint(exact)).toBe(`sha256:${expected}`);
	});

	it("validates capture-time sources and never keeps dangling entry IDs", () => {
		const exact = normalizeRequirementSource(
			{ kind: "user", sessionId: "s1", entryId: "e1" },
			{ fallbackText: "hello" },
		);
		expect(exact).toMatchObject({
			kind: "user",
			sessionId: "s1",
			entryId: "e1",
			binding: "exact",
			aliases: [],
			fallback: { excerpt: "hello", originalLength: 5, truncated: false },
		});

		const missingEntry = normalizeRequirementSource(
			{ kind: "user", sessionId: "s1", binding: "exact" },
			{ fallbackText: "hello" },
		);
		expect(missingEntry?.binding).toBe("fallback");
		expect(missingEntry?.entryId).toBeUndefined();
		expect(missingEntry?.fallback?.excerpt).toBe("hello");

		const pending = normalizeRequirementSource(
			{ kind: "user", sessionId: "s1", binding: "pending" },
			{ fallbackText: "queued" },
		);
		expect(pending?.binding).toBe("pending");
		expect(pending?.entryId).toBeUndefined();

		const pendingWithoutSession = normalizeRequirementSource(
			{ kind: "user", binding: "pending" },
			{ fallbackText: "queued" },
		);
		expect(pendingWithoutSession?.binding).toBe("fallback");

		const deduped = normalizeRequirementSource({
			kind: "user",
			sessionId: "s1",
			entryId: "e1",
			aliases: [
				{ sessionId: "old", entryId: "old-e" },
				{ sessionId: "old", entryId: "old-e" },
			],
		});
		expect(deduped?.aliases).toEqual([{ sessionId: "old", entryId: "old-e" }]);
	});
});

describe("tracking resume/migration rebind helper", () => {
	let tempDir: TempDir;

	beforeEach(() => {
		tempDir = TempDir.createSync("@pi-tracking-rebind-");
	});

	afterEach(async () => {
		await tempDir.remove().catch(() => {});
	});

	async function writeStatus(cwd: string, requirements: unknown[]): Promise<void> {
		const dir = path.join(cwd, ".zeta", "tracking");
		await fs.mkdir(dir, { recursive: true });
		await fs.writeFile(
			path.join(dir, "status.json"),
			JSON.stringify({
				schemaVersion: 2,
				phase: "implementation",
				progress: "rebind test",
				blockers: [],
				decisions: [],
				requirements,
				lastUpdated: "2026-12-29T10:00:00.000Z",
				lastSessionId: "old-session",
			}),
			"utf8",
		);
	}

	it("rebinds by fingerprint + timestamp, keeps aliases, backfills pending, and never deletes", async () => {
		const cwd = tempDir.path();
		const rebindText = "Please normalize the tracking records";
		const queuedText = "Queued follow-up";
		const missingText = "Message that no longer exists";
		await writeStatus(cwd, [
			{
				id: "treq_rebind",
				text: "Normalize tracking records",
				status: "active",
				source: {
					kind: "user",
					sessionId: "old-session",
					conversationId: "old-conv",
					segmentId: "old-seg",
					entryId: "old-entry",
					turnIndex: 0,
					timestamp: "2026-12-29T10:00:00.000Z",
					binding: "exact",
					fingerprint: trackingTextFingerprint(rebindText),
					aliases: [],
					fallback: { excerpt: rebindText, originalLength: rebindText.length, truncated: false },
				},
				createdAt: "2026-12-29T10:00:00.000Z",
				updatedAt: "2026-12-29T10:00:00.000Z",
				refs: ["REQ-295"],
			},
			{
				id: "treq_pending",
				text: "Queued follow-up",
				status: "queued",
				source: {
					kind: "user",
					sessionId: "old-session",
					binding: "pending",
					fingerprint: trackingTextFingerprint(queuedText),
					aliases: [],
					fallback: { excerpt: queuedText, originalLength: queuedText.length, truncated: false },
				},
				createdAt: "2026-12-29T10:05:00.000Z",
				updatedAt: "2026-12-29T10:05:00.000Z",
				refs: [],
			},
			{
				id: "treq_missing",
				text: "Keep deleted session fallback",
				status: "inbox",
				source: {
					kind: "user",
					sessionId: "old-session",
					entryId: "gone-entry",
					binding: "exact",
					fingerprint: trackingTextFingerprint(missingText),
					aliases: [],
					fallback: { excerpt: missingText, originalLength: missingText.length, truncated: false },
				},
				createdAt: "2026-12-29T10:10:00.000Z",
				updatedAt: "2026-12-29T10:10:00.000Z",
				refs: [],
			},
		]);

		const result = await rebindTrackingRequirements(cwd, {
			sessionId: "new-conv",
			conversationId: "new-conv",
			segmentId: "new-seg",
			entries: [
				{
					id: "new-entry",
					timestamp: "2026-12-29T10:00:00.000Z",
					turnIndex: 0,
					text: rebindText,
				},
				{
					id: "new-queued-entry",
					timestamp: "2026-12-29T10:05:00.000Z",
					turnIndex: 1,
					text: queuedText,
				},
			],
		});
		expect(result).toEqual({ rebound: 1, backfilled: 1, fallback: 1 });

		const rawStatus: unknown = await Bun.file(path.join(cwd, ".zeta", "tracking", "status.json")).json();
		const status = normalizeTrackingStatus(rawStatus);
		expect(status?.requirements).toHaveLength(3);

		const rebound = status?.requirements.find(requirement => requirement.id === "treq_rebind");
		expect(rebound?.source).toMatchObject({
			sessionId: "new-conv",
			conversationId: "new-conv",
			segmentId: "new-seg",
			entryId: "new-entry",
			binding: "rebound",
			fingerprint: trackingTextFingerprint(rebindText),
		});
		expect(rebound?.source?.aliases).toContainEqual({
			sessionId: "old-session",
			conversationId: "old-conv",
			segmentId: "old-seg",
			entryId: "old-entry",
		});

		const backfilled = status?.requirements.find(requirement => requirement.id === "treq_pending");
		expect(backfilled?.source).toMatchObject({
			entryId: "new-queued-entry",
			binding: "exact",
		});

		const missing = status?.requirements.find(requirement => requirement.id === "treq_missing");
		expect(missing).toBeDefined();
		expect(missing?.source?.binding).toBe("fallback");
		expect(missing?.source?.aliases).toContainEqual({
			sessionId: "old-session",
			entryId: "gone-entry",
		});
		expect(missing?.source?.fallback?.excerpt).toBe(missingText);

		const actionRows: TrackingAction[] = [];
		for (const line of await readTrackingActionRows(path.join(cwd, ".zeta", "tracking"))) {
			const row = normalizeTrackingActionRow(line);
			if (row) actionRows.push(row);
		}
		const reboundEvents = actionRows.filter(row => row.type === "requirement.rebound");
		expect(reboundEvents).toHaveLength(2);
		expect(reboundEvents.map(row => row.requirementId).sort()).toEqual(["treq_pending", "treq_rebind"]);
	});

	it("does not guess when duplicate user text has no timestamp or turn evidence", async () => {
		const cwd = tempDir.path();
		const text = "Repeated instruction";
		await writeStatus(cwd, [
			{
				id: "treq_duplicate",
				text,
				status: "inbox",
				source: {
					kind: "user",
					sessionId: "old-session",
					entryId: "old-entry",
					binding: "exact",
					fingerprint: trackingTextFingerprint(text),
					aliases: [],
					fallback: { excerpt: text, originalLength: text.length, truncated: false },
				},
				createdAt: "2026-12-29T10:00:00.000Z",
				updatedAt: "2026-12-29T10:00:00.000Z",
				refs: [],
			},
		]);

		const result = await rebindTrackingRequirements(cwd, {
			sessionId: "new-conv",
			entries: [
				{ id: "entry-a", timestamp: "2026-12-29T10:00:00.000Z", turnIndex: 0, text },
				{ id: "entry-b", timestamp: "2026-12-29T10:01:00.000Z", turnIndex: 1, text },
			],
		});
		expect(result).toEqual({ rebound: 0, backfilled: 0, fallback: 1 });
		const rawStatus: unknown = await Bun.file(path.join(cwd, ".zeta", "tracking", "status.json")).json();
		const status = normalizeTrackingStatus(rawStatus);
		expect(status?.requirements[0]?.source?.binding).toBe("fallback");
		expect(status?.requirements[0]?.source?.entryId).toBe("old-entry");
	});
});
