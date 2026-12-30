import { describe, expect, test } from "bun:test";
import { IM_COMMAND_HELP_TEXT } from "@linxiraos/pi-channels";
import { VERSION } from "@linxiraos/pi-utils";
import type { SessionRouter } from "../src/channels/session-router";
import { routeWorkspaceCommand, type WorkspaceRouterDeps } from "../src/channels/workspace-router";

interface Harness {
	deps: WorkspaceRouterDeps;
	sent: string[];
	calls: string[];
}

function harness(
	overrides: Partial<WorkspaceRouterDeps> = {},
	permissionLevel: WorkspaceRouterDeps["permissionLevel"] = 1,
): Harness {
	const sent: string[] = [];
	const calls: string[] = [];
	const deps: WorkspaceRouterDeps = {
		router: null,
		channelId: "tg",
		instanceId: "tg",
		peer: "chat1",
		threadId: "th1",
		userId: "u1",
		permissionLevel,
		sendText: async text => {
			sent.push(text);
		},
		fallback: async () => {},
		planRequest: async () => {},
		channelStatus: () => [],
		listModels: async () => [],
		setChatModel: async () => ({ ok: false, error: "unavailable" }),
		getChatModel: async () => null,
		...overrides,
	};
	return { deps, sent, calls };
}

describe("new safe IM commands", () => {
	test("!commands aliases !help for members", async () => {
		const h = harness();
		expect(await routeWorkspaceCommand("!commands", "chat1", h.deps)).toBe(true);
		expect(h.sent).toEqual([IM_COMMAND_HELP_TEXT]);
		const fullWidth = harness();
		expect(await routeWorkspaceCommand("！commands", "chat1", fullWidth.deps)).toBe(true);
		expect(fullWidth.sent).toEqual([IM_COMMAND_HELP_TEXT]);
	});

	test("!ping and !version are member-safe local replies", async () => {
		const h = harness();
		expect(await routeWorkspaceCommand("!ping", "chat1", h.deps)).toBe(true);
		expect(h.sent.at(-1)).toBe("pong — Zeta bot is alive and responding.");
		expect(await routeWorkspaceCommand("!version", "chat1", h.deps)).toBe(true);
		expect(h.sent.at(-1)).toBe(`Zeta v${VERSION}`);
		expect(h.calls).toEqual([]);
	});

	test("!stop/!abort require admin and stop the resolved chat target", async () => {
		const member = harness({
			stopTurn: async () => {
				member.calls.push("stop");
				return "stopped";
			},
		});
		expect(await routeWorkspaceCommand("!stop", "chat1", member.deps)).toBe(true);
		expect(member.sent.at(-1)).toContain("权限不足");
		expect(member.calls).toEqual([]);

		const admin = harness(
			{
				stopTurn: async scope => {
					admin.calls.push(`stop:${scope.threadId}/${scope.userId}`);
					return "Stopped the current turn on this chat's target session.";
				},
			},
			2,
		);
		expect(await routeWorkspaceCommand("!stop", "chat1", admin.deps)).toBe(true);
		expect(admin.sent.at(-1)).toContain("Stopped the current turn");
		expect(await routeWorkspaceCommand("!abort", "chat1", admin.deps)).toBe(true);
		expect(admin.calls).toEqual(["stop:th1/u1", "stop:th1/u1"]);
	});

	test("!new requires admin and creates + selects a fresh session", async () => {
		const member = harness({
			router: {
				imRoomModeFor: () => undefined,
				createBotSession: async () => {
					member.calls.push("create");
					return {
						ok: true,
						entry: { id: "s1", name: "x", tag: "draft", sessionFile: "/tmp/x.jsonl", cwd: "/tmp" },
					};
				},
			} as unknown as SessionRouter,
		});
		expect(await routeWorkspaceCommand("!new fresh", "chat1", member.deps)).toBe(true);
		expect(member.sent.at(-1)).toContain("权限不足");
		expect(member.calls).toEqual([]);

		const admin = harness(
			{
				router: {
					imRoomModeFor: () => undefined,
					createBotSession: async (name: string, tag: string, project?: { alias?: string }) => {
						admin.calls.push(`create:${name}:${tag}:${project?.alias ?? "main"}`);
						return {
							ok: true,
							entry: {
								id: "s1",
								name,
								tag: "draft",
								sessionFile: "/tmp/s1.jsonl",
								cwd: "/tmp",
								...(project?.alias ? { workspaceAlias: project.alias } : {}),
							},
						};
					},
					setActiveBotSession: async (_channel: string, _peer: string, id: string) => {
						admin.calls.push(`activate:${id}`);
						return { ok: true, id };
					},
				} as unknown as SessionRouter,
			},
			2,
		);
		expect(await routeWorkspaceCommand("!new fresh project:web", "chat1", admin.deps)).toBe(true);
		expect(admin.calls).toEqual(["create:fresh:draft:web", "activate:s1"]);
		expect(admin.sent.at(-1)).toContain("Fresh session [fresh] created");
		expect(admin.sent.at(-1)).toContain("project [web]");
	});

	test("room-bound chats refuse !new", async () => {
		const h = harness({ room: "team" }, 2);
		expect(await routeWorkspaceCommand("!new fresh", "chat1", h.deps)).toBe(true);
		expect(h.sent.at(-1)).toMatch(/!new would bypass the room/);
	});

	test("unsupported !reset/!clear/!bind/!chat explain the safe alternative", async () => {
		const h = harness({}, 2);
		for (const [command, expected] of [
			["!reset", "Use !new"],
			["!clear", "Use !new"],
			["!bind web", "!workspace bind"],
			["!chat hello", "!roleplay"],
		] as const) {
			expect(await routeWorkspaceCommand(command, "chat1", h.deps)).toBe(true);
			expect(h.sent.at(-1)).toContain(expected);
		}
	});

	test("!roleplay remains admin except status", async () => {
		const h = harness(
			{
				roleplay: async action => {
					h.calls.push(`roleplay:${action}`);
					return `roleplay:${action}`;
				},
			},
			2,
		);
		expect(await routeWorkspaceCommand("!roleplay", "chat1", h.deps)).toBe(true);
		expect(await routeWorkspaceCommand("!roleplay status", "chat1", h.deps)).toBe(true);
		expect(await routeWorkspaceCommand("!roleplay off", "chat1", h.deps)).toBe(true);
		expect(h.calls).toEqual(["roleplay:on", "roleplay:status", "roleplay:off"]);
	});
});
