import { describe, expect, test } from "bun:test";
import { CHANNEL_PERMISSION } from "@linxiraos/pi-channels";
import { routeWorkspaceCommand, type WorkspaceRouterDeps } from "../src/channels/workspace-router";

function deps(permissionLevel: WorkspaceRouterDeps["permissionLevel"]): {
	deps: WorkspaceRouterDeps;
	sent: string[];
	calls: string[];
} {
	const sent: string[] = [];
	const calls: string[] = [];
	return {
		sent,
		calls,
		deps: {
			router: null,
			channelId: "tg",
			instanceId: "tg",
			peer: "chat1",
			permissionLevel,
			sendText: async text => {
				sent.push(text);
			},
			fallback: async () => {},
			planRequest: async () => {},
			channelStatus: () => [],
			listModels: async () => [{ provider: "p", models: ["m"] }],
			setChatModel: async (provider, modelId) => {
				calls.push(`model:${provider}/${modelId}`);
				return { ok: true, provider, modelId };
			},
			roleplay: async action => {
				calls.push(`roleplay:${action}`);
				return `roleplay:${action}:ok`;
			},
			getChatModel: async () => null,
		},
	};
}

describe("IM command permission levels", () => {
	test("member can use public commands but not admin commands", async () => {
		const h = deps(CHANNEL_PERMISSION.member);
		expect(await routeWorkspaceCommand("!help", "chat1", h.deps)).toBe(true);
		expect(h.sent.join("\n")).toContain("Zeta bot commands");
		h.sent.length = 0;
		expect(await routeWorkspaceCommand("!roleplay status", "chat1", h.deps)).toBe(true);
		expect(h.sent.join("\n")).toContain("roleplay:status:ok");
		h.sent.length = 0;
		expect(await routeWorkspaceCommand("!roleplay", "chat1", h.deps)).toBe(true);
		expect(h.sent.join("\n")).toContain("权限不足");
		expect(h.calls).toEqual(["roleplay:status"]);
		h.sent.length = 0;
		expect(await routeWorkspaceCommand("!model {1-1}", "chat1", h.deps)).toBe(true);
		expect(h.sent.join("\n")).toContain("权限不足");
		expect(h.calls).toEqual(["roleplay:status"]);
	});

	test("admin can run operational commands but not owner commands", async () => {
		const h = deps(CHANNEL_PERMISSION.admin);
		expect(await routeWorkspaceCommand("!model {1-1}", "chat1", h.deps)).toBe(true);
		expect(h.calls).toEqual(["model:p/m"]);
		h.sent.length = 0;
		expect(await routeWorkspaceCommand("!roleplay", "chat1", h.deps)).toBe(true);
		expect(h.sent.join("\n")).toContain("roleplay:on:ok");
		expect(await routeWorkspaceCommand("!roleplay off", "chat1", h.deps)).toBe(true);
		expect(h.sent.join("\n")).toContain("roleplay:off:ok");
		expect(h.calls).toEqual(["model:p/m", "roleplay:on", "roleplay:off"]);
		h.sent.length = 0;
		expect(await routeWorkspaceCommand("!agent use worker", "chat1", h.deps)).toBe(true);
		expect(h.sent.join("\n")).toContain("权限不足");
	});

	test("owner can run owner commands", async () => {
		const h = deps(CHANNEL_PERMISSION.owner);
		expect(await routeWorkspaceCommand("!agent use worker", "chat1", h.deps)).toBe(true);
		expect(h.sent.join("\n")).toContain("No workspace router");
	});
});
