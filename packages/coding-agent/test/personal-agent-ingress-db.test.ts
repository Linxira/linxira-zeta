import { afterEach, describe, expect, it } from "bun:test";
import * as path from "node:path";
import { TempDir } from "@linxiraos/pi-utils";
import {
	openPersonalAgentIngressStore,
	personalAgentDbPath,
	personalWorkspaceKey,
} from "../src/personal-agent/ingress-db";

const cleanups: Array<() => Promise<void> | void> = [];

afterEach(async () => {
	for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

async function tempDir(): Promise<string> {
	const dir = TempDir.createSync("@zeta-ingress-");
	cleanups.push(() => dir.removeSync());
	return dir.path();
}

const baseMessage = {
	workspaceRoot: "/workspace/default",
	agentId: "Main",
	sourceId: "wechat-db",
	externalId: "msg-1",
	conversationId: "room-42",
	conversationType: "group" as const,
	senderId: "user-7",
	senderName: "Alice",
	kind: "text",
	text: "hello",
	occurredAt: 1_767_000_000_000,
	raw: { source: "db" },
	provenance: { adapter: "user-bridge" },
};

describe("personal-agent ingress DB", () => {
	it("persists normalized messages, dedupes by source/external id, and maintains cursors", async () => {
		const dir = await tempDir();
		const dbPath = path.join(dir, "personal-agent.db");
		const store = openPersonalAgentIngressStore({ dbPath });
		try {
			const first = store.ingest(baseMessage, { cursor: "cursor-1", now: 10 });
			expect(first.inserted).toBe(true);
			expect(first.rowId).toBeGreaterThan(0);
			expect(
				store.getCursor({ workspaceRoot: baseMessage.workspaceRoot, agentId: "Main", sourceId: "wechat-db" }),
			).toBe("cursor-1");

			const duplicate = store.ingest(
				{ ...baseMessage, text: "duplicate should be ignored" },
				{ cursor: "cursor-2", now: 20 },
			);
			expect(duplicate).toEqual({ inserted: false });
			expect(
				store.getCursor({ workspaceRoot: baseMessage.workspaceRoot, agentId: "Main", sourceId: "wechat-db" }),
			).toBe("cursor-2");

			store.appendInbound(
				{
					...baseMessage,
					externalId: "msg-2",
					conversationId: "dm-9",
					conversationType: "direct",
					attachments: [{ kind: "image", ref: "local://img.png" }],
					raw: undefined,
					provenance: undefined,
				},
				30,
			);

			const all = store.listInbound({ workspaceRoot: baseMessage.workspaceRoot, agentId: "Main" });
			expect(all).toHaveLength(2);
			expect(all[0]).toMatchObject({
				externalId: "msg-1",
				text: "hello",
				conversationType: "group",
				raw: { source: "db" },
				provenance: { adapter: "user-bridge" },
				receivedAt: 10,
			});
			expect(all[1]).toMatchObject({
				externalId: "msg-2",
				attachments: [{ kind: "image", ref: "local://img.png" }],
				conversationType: "direct",
			});
			expect(all[1]?.raw).toBeUndefined();

			expect(
				store.listInbound({
					workspaceRoot: baseMessage.workspaceRoot,
					agentId: "Main",
					conversationId: "dm-9",
				}),
			).toHaveLength(1);
			expect(
				store
					.listInbound({
						workspaceRoot: baseMessage.workspaceRoot,
						agentId: "Main",
						afterId: all[0]!.id,
						limit: 1,
					})
					.map(row => row.externalId),
			).toEqual(["msg-2"]);
		} finally {
			store.close();
		}

		const reopened = openPersonalAgentIngressStore({ dbPath });
		try {
			expect(reopened.listInbound({ workspaceRoot: baseMessage.workspaceRoot, agentId: "Main" })).toHaveLength(2);
			expect(
				reopened.getCursor({ workspaceRoot: baseMessage.workspaceRoot, agentId: "Main", sourceId: "wechat-db" }),
			).toBe("cursor-2");
		} finally {
			reopened.close();
		}
	});

	it("uses the ADR-0232 workspace key and default agent-dir path", async () => {
		const dir = await tempDir();
		const key = personalWorkspaceKey(dir);
		expect(key).toMatch(/^[0-9a-f]{12}$/);
		expect(personalWorkspaceKey(path.join(dir, "missing"))).toMatch(/^[0-9a-f]{12}$/);
		expect(personalAgentDbPath(dir)).toBe(path.join(dir, "personal-agent.db"));
	});

	it("rejects missing required scope fields", async () => {
		const dir = await tempDir();
		const store = openPersonalAgentIngressStore({ dbPath: path.join(dir, "personal-agent.db") });
		try {
			expect(() => store.appendInbound({ ...baseMessage, sourceId: "  " })).toThrow("sourceId is required");
			expect(() => store.appendInbound({ ...baseMessage, occurredAt: Number.NaN })).toThrow("occurredAt");
		} finally {
			store.close();
		}
	});
});
