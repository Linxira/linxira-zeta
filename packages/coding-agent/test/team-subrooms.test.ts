/** Team subrooms (ADR-0222): default single room, >20 recommendation, ordered rounds, big-room switch, local_room routing. */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import * as path from "node:path";
import { TempDir } from "@linxiraos/pi-utils";
import { AgentRegistry } from "../src/registry/agent-registry";
import { RoomService } from "../src/rooms/service";
import { resetRoomRuntimeForTests, roomRuntime } from "../src/rooms/transport";
import { LocalRoomPostTool, LocalRoomReadTool, LocalRoomReplyTool } from "../src/tools/local-rooms";
import { TeamConfigTool } from "../src/tools/team-config";
import type { ToolSession } from "../src/tools";
import {
	createSubroom,
	ensureTeam,
	isTeamRoomEnabled,
	listSubrooms,
	post,
	postSubroom,
	replySubroom,
	resetTeamRoomsForTests,
	setTeamRoomEnabled,
	snapshot,
	startSubroomRound,
	stopSubroomRound,
	subroomRecommendationForCount,
	syncMembers,
	teamRoomScopeForMember,
	type TeamRoomOwner,
} from "../src/vibe/team-rooms";

let tempDir: TempDir;
let previousRoomsDb: string | undefined;
let sequence = 0;
let owner: TeamRoomOwner;
let mainId = "";
let workers: string[] = [];
let registered: string[] = [];

function register(id: string, kind: "main" | "sub", parentId?: string): void {
	AgentRegistry.global().register({
		id,
		displayName: id,
		kind,
		...(parentId ? { parentId } : {}),
		status: "idle",
		session: null,
	});
	registered.push(id);
}

function toolSession(agentId: string): ToolSession {
	return {
		cwd: tempDir.path(),
		hasUI: false,
		settings: {} as never,
		taskDepth: 0,
		getAgentId: () => agentId,
		getSessionId: () => owner.parentSessionId,
		getSessionFile: () => owner.parentSessionFile,
		sessionManager: {
			getSessionId: () => owner.parentSessionId,
			getSessionFile: () => owner.parentSessionFile,
		},
	} as unknown as ToolSession;
}

beforeEach(() => {
	sequence += 1;
	tempDir = TempDir.createSync("@pi-team-subrooms-");
	previousRoomsDb = process.env.ZETA_ROOMS_DB;
	process.env.ZETA_ROOMS_DB = path.join(tempDir.path(), "rooms.db");
	RoomService.resetGlobalForTests();
	resetRoomRuntimeForTests();
	resetTeamRoomsForTests();
	mainId = `Main-${sequence}`;
	workers = Array.from({ length: 4 }, (_, index) => `Worker-${sequence}-${index + 1}`);
	registered = [];
	register(mainId, "main");
	for (const worker of workers) register(worker, "sub", mainId);
	owner = {
		ownerId: mainId,
		parentSessionId: `parent-${sequence}`,
		parentSessionFile: path.join(tempDir.path(), `parent-${sequence}.jsonl`),
	};
	ensureTeam(owner);
	syncMembers(
		owner,
		workers.map(id => ({ id, parentId: mainId })),
	);
});

afterEach(() => {
	for (const id of registered.splice(0)) AgentRegistry.global().unregister(id);
	RoomService.resetGlobalForTests();
	resetRoomRuntimeForTests();
	resetTeamRoomsForTests();
	if (previousRoomsDb === undefined) delete process.env.ZETA_ROOMS_DB;
	else process.env.ZETA_ROOMS_DB = previousRoomsDb;
	tempDir.removeSync();
});

describe("Team subrooms", () => {
	test("defaults to one big room and recommends subrooms only above 20 workers", () => {
		expect(snapshot(owner).subrooms).toEqual([]);
		expect(snapshot(owner).subroomRecommendation).toMatchObject({ workerCount: 4, recommended: false });
		expect(subroomRecommendationForCount(20).recommended).toBe(false);
		expect(subroomRecommendationForCount(21).recommended).toBe(true);
	});

	test("reconciles ordered membership, lead label, and rejects nested or foreign workers", () => {
		const [w1, w2, w3, w4] = workers as [string, string, string, string];
		const nested = `Nested-${sequence}`;
		const foreign = `Foreign-${sequence}`;
		register(nested, "sub", w1);
		register(foreign, "sub", `OtherMain-${sequence}`);
		const created = createSubroom(owner, { name: "Group A", members: [w2, w1], lead: w2 });
		expect(created.slug).toBe("group-a");
		expect(created.lead).toBe(w2);
		expect(created.members.filter(member => member.role === "worker").map(member => member.agentId)).toEqual([
			w2,
			w1,
		]);
		expect(created.members.find(member => member.agentId === w2)?.lead).toBe(true);
		expect(listSubrooms(owner).map(room => room.slug)).toEqual(["group-a"]);
		expect(() => createSubroom(owner, { name: "nested", members: [nested] })).toThrow(/direct first-level worker/);
		expect(() => createSubroom(owner, { name: "foreign", members: [foreign] })).toThrow(/direct first-level worker/);
		expect(() => createSubroom(owner, { name: "bad-lead", members: [w1], lead: w3 })).toThrow(/lead/);
		// Reconcile removes a departed worker from the subroom.
		const updated = createSubroom(owner, { name: "group-a", members: [w1, w3] });
		expect(updated.members.filter(member => member.role === "worker").map(member => member.agentId)).toEqual([
			w1,
			w3,
		]);
		syncMembers(
			owner,
			workers.slice(0, 3).map(id => ({ id, parentId: mainId })),
		);
		expect(
			listSubrooms(owner)[0]
				?.members.filter(member => member.role === "worker")
				.map(member => member.agentId),
		).toEqual([w1, w3]);
	});

	test("subroom routing keeps peer messages inside the circle and replies return to the sender", async () => {
		const [w1, w2, w3] = workers as [string, string, string, string];
		const room = createSubroom(owner, { name: "group-a", members: [w1, w2, w3] });
		const fromWorker = await postSubroom(owner, w1, "sync", "group-a");
		expect(fromWorker.deliveries.map(item => item.agentId).sort()).toEqual([w2, w3].sort());
		expect(fromWorker.deliveries.map(item => item.agentId)).not.toContain(mainId);
		const fromMain = await postSubroom(owner, mainId, "host", "group-a");
		expect(fromMain.deliveries.map(item => item.agentId).sort()).toEqual([w1, w2, w3].sort());
		const mentioned = await postSubroom(owner, w1, `@${w3} only you`, "group-a");
		expect(mentioned.deliveries.map(item => item.agentId)).toEqual([w3]);
		const reply = await replySubroom(owner, w3, "ack", mentioned.event.seq, "group-a");
		expect(reply.deliveries.map(item => item.agentId)).toEqual([w1]);
		expect(reply.roomId).toBe(room.roomId);
	});

	test("ordered rounds deliver one speaker at a time and advance by roundId", async () => {
		const [a1, a2, b1, b2] = workers as [string, string, string, string];
		createSubroom(owner, { name: "debate", members: [a2, b2, a1, b1] });
		const order = [a1, a2, b1, b2];
		const started = await startSubroomRound(owner, { subroom: "debate", prompt: "Opening statements", order });
		expect(started.roundId).toBeDefined();
		expect(started.event.metadata).toMatchObject({ subroomRound: "serial", order });
		expect(started.deliveries.map(item => item.agentId)).toEqual([a1]);
		const round = roomRuntime().rooms.log.getRound(started.roundId!);
		expect(round?.mode).toBe("serial");
		expect(round?.status).toBe("open");

		const next1 = await replySubroom(owner, a1, "A1 speaks", started.event.seq, "debate", started.roundId);
		expect(next1.next).toEqual([a2]);
		const next2 = await replySubroom(owner, a2, "A2 speaks", started.event.seq, "debate", started.roundId);
		expect(next2.next).toEqual([b1]);
		const next3 = await replySubroom(owner, b1, "B1 speaks", started.event.seq, "debate", started.roundId);
		expect(next3.next).toEqual([b2]);
		const done = await replySubroom(owner, b2, "B2 speaks", started.event.seq, "debate", started.roundId);
		expect(done.next).toEqual([]);
		expect(roomRuntime().rooms.log.getRound(started.roundId!)?.status).toBe("done");

		const second = await startSubroomRound(owner, { subroom: "debate", prompt: "Rebuttal", order });
		const stopped = await stopSubroomRound(owner, "debate", second.roundId!);
		expect(stopped.event.kind).toBe("stop");
		expect(roomRuntime().rooms.log.getRound(second.roundId!)?.status).toBe("stopped");
	});

	test("disabling the big Team room blocks worker reads/writes and leaves subrooms usable", async () => {
		const [w1, w2] = workers as [string, string, string, string];
		const teamRoom = snapshot(owner).team.roomId;
		createSubroom(owner, { name: "circle", members: [w1, w2] });
		expect(isTeamRoomEnabled(owner)).toBe(true);
		setTeamRoomEnabled(owner, false);
		expect(isTeamRoomEnabled(owner)).toBe(false);
		expect(() => teamRoomScopeForMember(teamRoom, w1, owner.parentSessionId, "read")).toThrow(/disabled/);
		expect(() => teamRoomScopeForMember(teamRoom, mainId, owner.parentSessionId, "read")).not.toThrow();
		await expect(post(owner, w1, "blocked")).rejects.toThrow(/disabled/);
		const sub = await postSubroom(owner, w1, "subroom works", "circle");
		expect(sub.deliveries.map(item => item.agentId)).toEqual([w2]);
		setTeamRoomEnabled(owner, true);
		await expect(post(owner, w1, "back")).resolves.toMatchObject({ room: "team" });
	});

	test("lead-only team_config operations and worker local_room tools use the same subroom contract", async () => {
		const [w1, w2, w3] = workers as [string, string, string, string];
		const lead = new TeamConfigTool(toolSession(mainId));
		const created = await lead.execute("create", {
			op: "subroom.create",
			subroom: "circle-a",
			members: [w1, w2],
			lead: w1,
		});
		expect(JSON.stringify(created.content)).toContain("Saved Team subroom");
		const listed = await lead.execute("list", { op: "subroom.list" });
		expect(JSON.stringify(listed.content)).toContain("subroom recommendation: no");
		expect(JSON.stringify(listed.content)).toContain("circle-a");

		const readTool = new LocalRoomReadTool(toolSession(w1));
		const read = await readTool.execute("read", { roomId: snapshot(owner).subrooms[0]!.roomId });
		expect(JSON.stringify(read.content)).toContain("circle-a");
		const postTool = new LocalRoomPostTool(toolSession(w1));
		const posted = await postTool.execute("post", {
			roomId: snapshot(owner).subrooms[0]!.roomId,
			body: `@${w2} hello`,
		});
		expect(JSON.stringify(posted.content)).toContain("Posted #");
		const replyTool = new LocalRoomReplyTool(toolSession(w2));
		const started = await lead.execute("start", {
			op: "subroom.round.start",
			subroom: "circle-a",
			prompt: "go",
			order: [w2, w1],
		});
		const roundId = /serial round (rd_[^\s]+)/.exec(JSON.stringify(started.content))?.[1];
		expect(roundId).toBeDefined();
		const replied = await replyTool.execute("reply", {
			roomId: snapshot(owner).subrooms[0]!.roomId,
			body: "w2 speaks",
			roundId,
		});
		expect(JSON.stringify(replied.content)).toContain("Replied as #");
		const stop = await lead.execute("stop", { op: "subroom.round.stop", subroom: "circle-a", roundId });
		expect(JSON.stringify(stop.content)).toContain("Stopped Team subroom round");
		await expect(new TeamConfigTool(toolSession(w3)).execute("denied", { op: "subroom.list" })).rejects.toThrow(
			/Team room operations require an active Team scope/,
		);
	});
});
