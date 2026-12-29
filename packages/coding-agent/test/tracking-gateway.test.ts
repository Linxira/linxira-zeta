import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import { TempDir } from "@linxiraos/pi-utils";
import { handleGetTracking, type TrackingData } from "../src/server/web-gateway/tracking";

let tempDir: TempDir;

beforeEach(() => {
	tempDir = TempDir.createSync("@pi-tracking-gateway-");
});

afterEach(async () => {
	await tempDir.remove().catch(() => {});
});

async function getTracking(cwd: string): Promise<TrackingData> {
	const response = await handleGetTracking(
		new Request(`http://127.0.0.1/api/tracking?cwd=${encodeURIComponent(cwd)}`),
	);
	expect(response.status).toBe(200);
	return (await response.json()) as TrackingData;
}

describe("web gateway tracking normalization", () => {
	it("reads legacy v1 status/action files through the shared v2 normalizer", async () => {
		const cwd = tempDir.path();
		const dir = path.join(cwd, ".zeta", "tracking");
		await fs.mkdir(dir, { recursive: true });
		await fs.writeFile(
			path.join(dir, "status.json"),
			JSON.stringify({
				phase: "implementation",
				progress: "legacy",
				now: "Old status",
				next: ["Step"],
				blockers: ["blocker"],
				decisions: ["decision"],
				lastUpdated: "2026-12-18T00:00:00.000Z",
				lastSessionId: "session-old",
			}),
			"utf8",
		);
		await fs.writeFile(
			path.join(dir, "actions.2026-12-18.jsonl.log"),
			`${JSON.stringify({
				timestamp: "2026-12-18T00:00:01.000Z",
				action: "legacy action",
				detail: "legacy detail",
			})}\n${JSON.stringify({
				schemaVersion: 2,
				id: "evt_abc123",
				timestamp: "2026-12-18T00:00:02.000Z",
				type: "requirement.added",
				actor: "agent",
				sessionId: "session-old",
				requirementId: "treq_abc123",
				action: "requirement treq_abc123 added",
				detail: "captured",
				refs: ["REQ-293"],
			})}\n`,
			"utf8",
		);

		const data = await getTracking(cwd);
		expect(data.status).toMatchObject({
			schemaVersion: 2,
			phase: "implementation",
			progress: "legacy",
			now: "Old status",
			next: ["Step"],
			blockers: ["blocker"],
			decisions: ["decision"],
			requirements: [],
			lastUpdated: "2026-12-18T00:00:00.000Z",
			lastSessionId: "session-old",
		});
		expect(data.actions).toHaveLength(2);
		expect(data.actions[0]).toEqual({
			schemaVersion: 1,
			timestamp: "2026-12-18T00:00:01.000Z",
			action: "legacy action",
			detail: "legacy detail",
			refs: [],
		});
		expect(data.actions[1]).toMatchObject({
			schemaVersion: 2,
			id: "evt_abc123",
			type: "requirement.added",
			actor: "agent",
			sessionId: "session-old",
			requirementId: "treq_abc123",
			action: "requirement treq_abc123 added",
			detail: "captured",
			refs: ["REQ-293"],
		});
	});

	it("exposes v2 requirements with source binding and reports malformed status as null", async () => {
		const cwd = tempDir.path();
		const dir = path.join(cwd, ".zeta", "tracking");
		await fs.mkdir(dir, { recursive: true });
		await fs.writeFile(
			path.join(dir, "status.json"),
			JSON.stringify({
				schemaVersion: 2,
				phase: "implementation",
				progress: "v2",
				now: "Wiring requirements",
				next: ["Tests"],
				blockers: [],
				decisions: [],
				requirements: [
					{
						id: "treq_abc123",
						text: "Normalize records",
						status: "inbox",
						source: {
							kind: "user",
							sessionId: "session-1",
							binding: "fallback",
							aliases: [{ sessionId: "old-session", entryId: "old-entry" }],
							fallback: { excerpt: "bounded", originalLength: 1200, truncated: true },
						},
						createdAt: "2026-12-29T10:00:00.000Z",
						updatedAt: "2026-12-29T10:00:00.000Z",
						refs: ["REQ-293"],
					},
				],
				lastUpdated: "2026-12-29T10:00:00.000Z",
			}),
			"utf8",
		);

		const data = await getTracking(cwd);
		expect(data.status?.schemaVersion).toBe(2);
		expect(data.status?.requirements).toHaveLength(1);
		expect(data.status?.requirements[0]).toMatchObject({
			id: "treq_abc123",
			status: "inbox",
			text: "Normalize records",
			refs: ["REQ-293"],
			source: {
				kind: "user",
				sessionId: "session-1",
				binding: "fallback",
				aliases: [{ sessionId: "old-session", entryId: "old-entry" }],
				fallback: { excerpt: "bounded", originalLength: 1200, truncated: true },
			},
		});

		await fs.writeFile(path.join(dir, "status.json"), "{not-json", "utf8");
		const corrupt = await getTracking(cwd);
		expect(corrupt.status).toBeNull();
	});
});
