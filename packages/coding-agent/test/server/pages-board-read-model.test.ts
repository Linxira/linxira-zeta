/**
 * `board.get` composition: body-free graph and board, identity only from the
 * identity probe, an empty needs-you queue unless a producer reports a dialog,
 * and one explicit gap per missing producer.
 */
import { describe, expect, test } from "bun:test";
import {
	composeOpsBoard,
	OPS_BOARD_STALE_AFTER_MS,
	projectAttention,
	projectIdentity,
	projectWork,
	readBoard,
	stripRoomBodies,
} from "../../src/server/pages-host/ops/board";
import type { OpsAttentionMethod, TeamGraphReadModel } from "../../src/server/pages-host/contract/index.js";
import { workspaceIdFor } from "../../src/server/pages-host/ops/workspace-id";
import { sessions } from "../../src/server/web-gateway/agents";

const T0 = "2026-12-31T10:00:00.000Z";

function graphWithBody(): TeamGraphReadModel {
	return {
		generatedAt: T0,
		version: "v1",
		gaps: [],
		clusters: [{ clusterId: "team:a", kind: "team", label: "Core", teamId: "a", memberCount: 2 }],
		nodes: [
			{
				nodeId: "main",
				kind: "agent",
				displayName: "Owner",
				clusterId: "team:a",
				agentId: "main" as never,
				role: "owner",
				status: "running",
				executionMode: "team",
				lifetime: "persistent",
				createdAt: T0,
				lastActivityAt: T0,
			},
			{
				nodeId: "room",
				kind: "db-room",
				displayName: "Core room",
				clusterId: "team:a",
				createdAt: T0,
				lastActivityAt: T0,
				lastSeq: 7,
				events: [
					{
						seq: 7,
						sentAt: T0,
						senderId: "main",
						senderName: "Owner",
						body: "SECRET ROOM BODY",
						targets: ["worker"],
					},
				],
			},
		],
		edges: [{ edgeId: "e1", kind: "room", from: "main", to: "room" }],
	};
}

describe("board.get room-body stripping", () => {
	test("removes every event body but keeps the renderer's own fields", () => {
		const source = graphWithBody();
		const stripped = stripRoomBodies(source);
		const room = stripped.nodes.find(node => node.nodeId === "room");
		expect(room?.kind).toBe("db-room");
		expect(room?.kind === "db-room" ? room.events : undefined).toEqual([
			{ seq: 7, sentAt: T0, senderId: "main", senderName: "Owner", targets: ["worker"] },
		]);
		// The cached graph object the Team family owns is never mutated.
		const original = source.nodes.find(node => node.nodeId === "room");
		expect(original?.kind === "db-room" ? original.events?.[0]?.body : undefined).toBe("SECRET ROOM BODY");
	});

	test("leaves a graph without rooms as the same object", () => {
		const source = { ...graphWithBody(), nodes: [] };
		expect(stripRoomBodies(source)).toBe(source);
	});
});

describe("board.get board projection", () => {
	test("drops the card brief and keeps the board's own fields", () => {
		const work = projectWork({
			cwd: "/private/repo",
			cards: [
				{
					id: "a",
					title: "Plan rollout",
					column: "doing",
					tags: ["ops"],
					assignee: "user",
					due: "2026-12-31",
					completedAt: "2026-12-31T09:00:00.000Z",
					completedBy: "Builder",
					body: "SECRET CARD BRIEF",
					file: "a.md",
				},
			],
			warnings: [{ file: "broken.md", reason: "missing title" }],
		});
		expect(work).toEqual({
			cards: [
				{
					id: "a",
					title: "Plan rollout",
					column: "doing",
					tags: ["ops"],
					assignee: "user",
					due: "2026-12-31",
					completedAt: "2026-12-31T09:00:00.000Z",
					completedBy: "Builder",
					file: "a.md",
				},
			],
			warnings: [{ file: "broken.md", reason: "missing title" }],
		});
		expect(JSON.stringify(work)).not.toContain("SECRET CARD BRIEF");
		expect(JSON.stringify(work)).not.toContain("/private/repo");
	});

	test("an unusable payload is undefined, never an empty board", () => {
		expect(projectWork(undefined)).toBeUndefined();
		expect(projectWork({ cards: "nope", warnings: [] })).toBeUndefined();
		expect(projectWork({ cards: [{ id: "a" }], warnings: [] })).toBeUndefined();
		expect(projectWork({ cards: [], warnings: [{ file: "x.md" }] })).toBeUndefined();
	});
});

describe("board.get identity projection", () => {
	test("keeps only the three display facts and never pid/profileRoot", () => {
		const identity = projectIdentity({
			app: "zeta",
			version: "1.2.3",
			pid: 4242,
			hostname: "build-box",
			profile: "work",
			profileRoot: "/home/me/.zeta-work",
			startedAt: T0,
		});
		expect(identity).toEqual({ profile: "work", hostname: "build-box", version: "1.2.3" });
		expect(JSON.stringify(identity)).not.toContain("4242");
		expect(JSON.stringify(identity)).not.toContain(".zeta-work");
	});

	test("an unusable or empty payload is undefined", () => {
		expect(projectIdentity(undefined)).toBeUndefined();
		expect(projectIdentity({ app: "zeta" })).toBeUndefined();
	});
});

describe("board.get needs-you projection", () => {
	test("no producer means an empty queue, not a placeholder item", () => {
		expect(projectAttention([])).toEqual([]);
		expect(composeOpsBoard({}).needsYou).toEqual([]);
	});

	test("only open session dialogs become rows, ordered by dispatch time", () => {
		const items = projectAttention([
			{
				sessionId: "s2",
				dialogs: [{ id: "req-2", method: "confirm", since: Date.parse("2026-12-31T10:01:00.000Z") }],
			},
			{
				sessionId: "s1",
				dialogs: [
					{ id: "req-1", method: "ask", since: Date.parse("2026-12-31T10:00:00.000Z") },
					{ id: "req-x", method: "select", since: Number.NaN },
				],
			},
		]);
		expect(items).toEqual([
			{
				id: "dialog:s1:req-1",
				source: "session-dialog",
				method: "ask",
				sessionId: "s1" as never,
				since: "2026-12-31T10:00:00.000Z",
			},
			{
				id: "dialog:s2:req-2",
				source: "session-dialog",
				method: "confirm",
				sessionId: "s2" as never,
				since: "2026-12-31T10:01:00.000Z",
			},
		]);
	});
});

describe("board.get composition", () => {
	test("serializes no room body, card brief, dialog title, or transcript", () => {
		const result = composeOpsBoard({
			generatedAt: new Date(T0),
			version: "v1",
			graph: graphWithBody(),
			work: projectWork({
				cards: [
					{
						id: "a",
						title: "Plan",
						column: "todo",
						tags: [],
						assignee: "user",
						due: null,
						body: "SECRET CARD BRIEF",
						file: "a.md",
					},
				],
				warnings: [],
			}),
			needsYou: projectAttention([
				{ sessionId: "s1", dialogs: [{ id: "req-1", method: "ask", since: Date.parse(T0) }] },
			]),
		});
		const serialized = JSON.stringify(result);
		expect(serialized).not.toContain("SECRET ROOM BODY");
		expect(serialized).not.toContain("SECRET CARD BRIEF");
		expect(serialized).not.toContain('"body"');
		expect(serialized).not.toContain("transcript");
		expect(result.staleAfterMs).toBe(OPS_BOARD_STALE_AFTER_MS);
	});

	test("keeps an explicit gap for every missing producer", () => {
		const result = composeOpsBoard({
			gaps: [
				{ id: "graph", detail: "graph missing" },
				{ id: "board", detail: "board missing" },
				{ id: "identity", detail: "identity missing" },
				{ id: "attention", detail: "attention missing" },
			],
		});
		expect(result.graph).toBeUndefined();
		expect(result.work).toBeUndefined();
		expect(result.identity).toEqual({});
		expect(result.gaps.map(gap => gap.id)).toEqual(["graph", "board", "identity", "attention"]);
	});

	test("an unchanged graph is omitted, not sent as empty arrays", () => {
		const result = composeOpsBoard({ graphUnchanged: true, version: "v2", work: { cards: [], warnings: [] } });
		expect(result.graph).toBeUndefined();
		expect(result.graphUnchanged).toBe(true);
		expect(result.version).toBe("v2");
		expect(result.work).toEqual({ cards: [], warnings: [] });
	});
});

/** A wrapper-shaped stub in the gateway's own registry; the read path only asks for dialogs. */
function registerLiveSession(
	sessionId: string,
	dialogs: ReadonlyArray<{ id: string; method: OpsAttentionMethod; since: number }>,
): void {
	sessions.set(sessionId, {
		realSessionId: sessionId,
		sessionFile: null,
		isAlive: () => true,
		isRunning: () => false,
		// Busy backpressure is deliberately set: it must never become a request.
		hasPendingWork: () => true,
		activeSubagentCount: () => 0,
		clientCount: () => 1,
		attachedClientCount: () => 1,
		getSession: () => {
			throw new Error("no live manager in this test");
		},
		pendingUserDialogs: () => dialogs,
	} as never);
}

describe("board.get input scope", () => {
	test("rejects a workspace outside the conversation context", async () => {
		const workspace = workspaceIdFor("/tmp/zeta-workspace");
		await expect(
			readBoard({ workspaceId: workspace }, {
				selection: { workspaceId: workspaceIdFor("/tmp/other-workspace"), closed: false },
			} as never),
		).rejects.toThrow(/does not belong to this conversation context/);
	});

	test("rejects a malformed input before reading any producer", async () => {
		await expect(readBoard(null)).rejects.toThrow(/input must be an object/);
		await expect(readBoard({ sinceVersion: 1 })).rejects.toThrow(/sinceVersion/);
	});

	test("rejects a closed conversation context", async () => {
		await expect(
			readBoard({}, {
				selection: { workspaceId: workspaceIdFor("/tmp/zeta-workspace"), closed: true },
			} as never),
		).rejects.toThrow(/context is closed/);
	});

	test("a live session dialog becomes a real needs-you row", async () => {
		registerLiveSession("session-live", [{ id: "req-1", method: "ask", since: Date.parse(T0) }]);
		try {
			const result = await readBoard({});
			expect(result.needsYou).toEqual([
				{
					id: "dialog:session-live:req-1",
					source: "session-dialog",
					method: "ask",
					sessionId: "session-live" as never,
					since: T0,
				},
			]);
			expect(result.gaps.some(gap => gap.id === "attention")).toBe(false);
		} finally {
			sessions.delete("session-live");
		}
	}, 20_000);

	test("queued input or a busy session is not a needs-you item", async () => {
		registerLiveSession("session-busy", []);
		try {
			const result = await readBoard({});
			expect(result.needsYou.some(item => item.sessionId === "session-busy")).toBe(false);
		} finally {
			sessions.delete("session-busy");
		}
	}, 20_000);
});
