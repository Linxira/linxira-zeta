/**
 * TUI `/im bind` quick shortcut: listing, selector/role validation, safe
 * in-place updates, and the exact persisted binding API sequence through
 * `RuntimeSettingsClient.saveBinding`.
 */
import { describe, expect, test } from "bun:test";
import type { ChannelInstanceConfig, ImAgentProfile, ImBinding } from "../src/channels/im-config";
import { RuntimeSettingsClient, type RuntimeConversation } from "../src/modes/components/runtime-settings-client";
import { bindPersonalHarnessRepository } from "../src/personal-harness";
import { BUILTIN_CHANNELS_SLASH_COMMAND } from "../src/slash-commands/builtin-channels";
import { lookupBuiltinSlashCommand } from "../src/slash-commands/builtin-registry";
import {
	parseImQuickBindArgs,
	runImQuickBindAction,
	type ImQuickBindContext,
} from "../src/slash-commands/helpers/im-quick-bind";
import { takeSettingsPageRequest } from "../src/ui/overlays/settings/page-request";

function profile(id: string, overrides: Partial<ImAgentProfile> = {}): ImAgentProfile {
	return {
		id,
		label: id === "default" ? "Default" : id,
		persona: { mode: "inline", text: "test" },
		location: { kind: "workspace", workspace: "main" },
		tools: { builtin: [], extensions: [], customTools: [], mcpServers: [], skills: [], commands: [] },
		memory: {},
		...overrides,
	};
}

function instance(
	id = "feishu-main",
	agentProfile = "default",
	overrides: Partial<ChannelInstanceConfig> = {},
): ChannelInstanceConfig {
	return {
		id,
		platform: "feishu",
		label: `${id} bot`,
		enabled: true,
		agentProfile,
		allow: { peers: ["chat1"] },
		credentials: {},
		...overrides,
	};
}

function conversation(overrides: Partial<RuntimeConversation> = {}): RuntimeConversation {
	return {
		id: "conv-main",
		name: "Main chat",
		attached: false,
		available: true,
		targetKey: "workspace:main",
		targetDisplay: "main",
		agentProfileId: "default",
		entrances: 0,
		...overrides,
	};
}

function binding(overrides: Partial<ImBinding> = {}): ImBinding {
	return {
		id: `b_${"a".repeat(16)}`,
		instanceId: "feishu-main",
		platform: "feishu",
		chatId: "C1",
		agentProfileId: "default",
		sessionId: "conv-main",
		target: { kind: "workspace", workspace: "main" },
		role: "answer",
		createdAt: "2026-12-01T00:00:00.000Z",
		...overrides,
	};
}

interface StubState {
	instances: ChannelInstanceConfig[];
	profiles: ImAgentProfile[];
	bindings: ImBinding[];
	conversations: RuntimeConversation[];
}

class StubImClient extends RuntimeSettingsClient {
	readonly calls: Array<{ path: string; method: string; body: unknown }> = [];

	constructor(readonly state: StubState) {
		super({ baseUrl: "http://127.0.0.1:43141" });
	}

	override async request(path: string, method = "GET", body?: unknown): Promise<Record<string, unknown>> {
		this.calls.push({ path, method, body });
		if (method === "GET") {
			if (path === "/api/channels/instances") return { instances: this.state.instances };
			if (path === "/api/im/agents") return { profiles: this.state.profiles };
			if (path === "/api/im/bindings") return { bindings: this.state.bindings };
			if (path === "/api/im/conversations") return { conversations: this.state.conversations };
			if (path === "/api/channels/status") return { instances: [] };
		}
		if (method === "POST" && path === "/api/im/conversations/attach") {
			const sessionId = (body as { sessionId?: string } | undefined)?.sessionId ?? "";
			const found = this.state.conversations.find(row => row.id === sessionId);
			if (!found) throw new Error("Unknown conversation");
			return { conversation: { ...found, attached: true } };
		}
		if (method === "PUT" && path === "/api/im/bindings") {
			this.state.bindings = ((body as { bindings?: ImBinding[] } | undefined)?.bindings ?? []).slice();
			return { ok: true };
		}
		throw new Error(`Unexpected request: ${method} ${path}`);
	}

	get writes(): Array<{ path: string; method: string; body: unknown }> {
		return this.calls.filter(call => call.method !== "GET");
	}
}

function harness(currentConversationId?: string, currentAgentId?: string) {
	const statuses: string[] = [];
	const errors: string[] = [];
	const outputs: string[] = [];
	const ctx: ImQuickBindContext = {
		showStatus: message => statuses.push(message),
		showError: message => errors.push(message),
		presentCommandOutput: factory => outputs.push(factory()),
	};
	return {
		ctx,
		statuses,
		errors,
		outputs,
		run: (client: StubImClient, args: readonly string[]) =>
			runImQuickBindAction(ctx, args, {
				client,
				...(currentConversationId ? { currentConversationId } : {}),
				...(currentAgentId ? { currentAgentId } : {}),
			}),
	};
}

function defaultState(overrides: Partial<StubState> = {}): StubState {
	return {
		instances: [instance()],
		profiles: [profile("default")],
		bindings: [],
		conversations: [conversation()],
		...overrides,
	};
}

describe("quick IM bind argument parsing", () => {
	test("defaults to listing and accepts help, positional conversation and --flag=value", () => {
		expect(parseImQuickBindArgs([])).toEqual({ ok: true, options: { list: true, help: false } });
		expect(parseImQuickBindArgs(["list"])).toEqual({ ok: true, options: { list: true, help: false } });
		expect(parseImQuickBindArgs(["help"])).toEqual({ ok: true, options: { list: false, help: true } });
		const parsed = parseImQuickBindArgs([
			"--chat=C1",
			"Main-1",
			"--instance",
			"feishu-main",
			"--role=mention",
			"--room",
			"team",
		]);
		expect(parsed).toEqual({
			ok: true,
			options: {
				chatId: "C1",
				conversation: "Main-1",
				instance: "feishu-main",
				role: "mention",
				room: "team",
				list: false,
				help: false,
			},
		});
	});

	test("rejects unknown flags, missing values, conflicting selectors and invalid roles/rooms", () => {
		expect(parseImQuickBindArgs(["--bogus"]).ok).toBe(false);
		expect(parseImQuickBindArgs(["--chat"]).ok).toBe(false);
		expect(parseImQuickBindArgs(["--conversation", "a", "--agent", "b"]).ok).toBe(false);
		expect(parseImQuickBindArgs(["--chat", "C1", "Main-1", "extra"]).ok).toBe(false);
		expect(parseImQuickBindArgs(["--chat", "C1", "--role", "owner"]).ok).toBe(false);
		expect(parseImQuickBindArgs(["--chat", "C1", "--room", "lounge"]).ok).toBe(false);
	});
});

describe("quick IM bind listing", () => {
	test("lists eligible main and direct long-term child conversations without writing", async () => {
		const state = defaultState({
			conversations: [
				conversation({ id: "Main-1", name: "Personal Main", agentKind: "main", attached: true }),
				conversation({
					id: "Worker-direct",
					name: "Coach",
					agentKind: "sub",
					longTerm: true,
					parentId: "Main-1",
					attached: false,
				}),
				conversation({ id: "Worker-ordinary", name: "Scratch", agentKind: "sub", parentId: "Main-1" }),
			],
		});
		const client = new StubImClient(state);
		const ui = harness("Worker-direct");
		await ui.run(client, []);

		expect(ui.errors).toEqual([]);
		expect(ui.outputs).toHaveLength(1);
		const listing = ui.outputs[0]!;
		expect(listing).toContain("Personal Main [Main-1]");
		expect(listing).toContain("Coach [Worker-direct]");
		expect(listing).toContain("direct long-term child of Main-1");
		expect(listing).toContain("current session");
		expect(listing).not.toContain("Scratch");
		expect(listing).toContain("feishu-main (feishu, feishu-main bot)");
		expect(listing).toContain("default (Default) · workspace:main");
		expect(listing).toContain("/im bind --chat <chat-id>");
		expect(client.writes).toEqual([]);
	});
});

describe("quick IM bind success and validation", () => {
	test("binds the current session with minimal arguments through saveBinding", async () => {
		const state = defaultState();
		const client = new StubImClient(state);
		const ui = harness("conv-main");
		await ui.run(client, ["--chat", "C1"]);

		expect(ui.errors).toEqual([]);
		expect(ui.statuses[0]).toBe("Bound IM chat feishu-main:C1 → Main chat (Default · answer).");
		expect(client.writes.map(call => `${call.method} ${call.path}`)).toEqual([
			"POST /api/im/conversations/attach",
			"PUT /api/im/bindings",
		]);
		expect(client.calls.some(call => call.method === "GET" && call.path === "/api/im/conversations")).toBe(true);
		const put = client.writes[1]!.body as { bindings: ImBinding[] };
		expect(put.bindings).toHaveLength(1);
		expect(put.bindings[0]).toMatchObject({
			instanceId: "feishu-main",
			platform: "feishu",
			chatId: "C1",
			agentProfileId: "default",
			sessionId: "conv-main",
			target: { kind: "workspace", workspace: "main" },
			role: "answer",
			createdAt: expect.any(String),
		});
		expect(put.bindings[0]!.id).toMatch(/^b_[0-9a-f]{16}$/);
	});

	test("prefers the live current agent row over an unavailable current TUI transcript row", async () => {
		const state = defaultState({
			conversations: [
				conversation({
					id: "conv-live",
					name: "Live TUI transcript",
					available: false,
					reason: "session-running",
				}),
				conversation({
					id: "Main",
					name: "Personal Main",
					agentKind: "main",
					attached: true,
				}),
			],
		});
		const client = new StubImClient(state);
		const ui = harness("conv-live", "Main");
		await ui.run(client, ["--chat", "C1"]);

		expect(ui.errors).toEqual([]);
		expect(ui.statuses[0]).toBe("Bound IM chat feishu-main:C1 → Personal Main (Default · answer).");
		expect(client.writes.map(call => call.method)).toEqual(["PUT"]);
		const put = client.writes[0]!.body as { bindings: ImBinding[] };
		expect(put.bindings[0]!.sessionId).toBe("Main");
	});

	test("selects explicit conversations by #index and direct long-term child agents by id", async () => {
		const conversations = [
			conversation({ id: "Main-1", name: "Personal Main", agentKind: "main", attached: true }),
			conversation({
				id: "Worker-direct",
				name: "Coach",
				agentKind: "sub",
				longTerm: true,
				parentId: "Main-1",
				attached: true,
			}),
		];
		const byIndex = new StubImClient(defaultState({ conversations }));
		const uiIndex = harness();
		await uiIndex.run(byIndex, ["--chat", "C2", "--conversation", "#2"]);
		expect(uiIndex.errors).toEqual([]);
		const indexPut = byIndex.writes.at(-1)!.body as { bindings: ImBinding[] };
		expect(indexPut.bindings[0]!.sessionId).toBe("Worker-direct");

		const byAgent = new StubImClient(defaultState({ conversations }));
		const uiAgent = harness();
		await uiAgent.run(byAgent, ["--chat", "C3", "--agent", "Worker-direct", "--role", "mention"]);
		expect(uiAgent.errors).toEqual([]);
		expect(uiAgent.statuses[0]).toContain("Bound IM chat feishu-main:C3 → Coach (Default · mention).");
		const agentPut = byAgent.writes.at(-1)!.body as { bindings: ImBinding[] };
		expect(agentPut.bindings[0]).toMatchObject({ sessionId: "Worker-direct", role: "mention" });
	});

	test("updates an existing entrance in place and preserves its id, room, language and delivery", async () => {
		const existing = binding({
			id: `b_${"b".repeat(16)}`,
			sessionId: "conv-old",
			role: "mention",
			room: "team",
			delivery: { kind: "main" },
			lang: "zh",
			createdAt: "2026-12-01T00:00:00.000Z",
		});
		const state = defaultState({
			bindings: [existing],
			conversations: [
				conversation({ id: "conv-old", name: "Old chat", attached: true }),
				conversation({ id: "conv-new", name: "New chat", attached: true }),
			],
		});
		const client = new StubImClient(state);
		const ui = harness();
		await ui.run(client, ["--chat", "C1", "--conversation", "conv-new"]);

		expect(ui.errors).toEqual([]);
		expect(ui.statuses[0]).toContain("Updated IM chat feishu-main:C1 → New chat");
		expect(ui.statuses[0]).toContain("mention");
		expect(ui.statuses[0]).toContain("room team");
		expect(client.writes.map(call => call.method)).toEqual(["PUT"]);
		const put = client.writes[0]!.body as { bindings: ImBinding[] };
		expect(put.bindings).toHaveLength(1);
		expect(put.bindings[0]).toMatchObject({
			id: existing.id,
			sessionId: "conv-new",
			role: "mention",
			room: "team",
			delivery: { kind: "main" },
			lang: "zh",
			createdAt: existing.createdAt,
		});
	});

	test("rejects ordinary subagents and unavailable conversations without writing", async () => {
		const ordinary = new StubImClient(
			defaultState({
				conversations: [
					conversation({
						id: "Worker-ordinary",
						name: "Scratch",
						agentKind: "sub",
						parentId: "Main-1",
					}),
				],
			}),
		);
		const uiOrdinary = harness();
		await uiOrdinary.run(ordinary, ["--chat", "C1", "--agent", "Worker-ordinary"]);
		expect(uiOrdinary.errors[0]).toContain("ordinary subagent");
		expect(ordinary.writes).toEqual([]);

		const unavailable = new StubImClient(
			defaultState({
				conversations: [conversation({ available: false, reason: "session-running" })],
			}),
		);
		const uiUnavailable = harness("conv-main");
		await uiUnavailable.run(unavailable, ["--chat", "C1"]);
		expect(uiUnavailable.errors[0]).toContain("live in Pages/TUI");
		expect(unavailable.writes).toEqual([]);
	});

	test("lists conversations when no target is given and validates --chat, locks and instance/profile routing", async () => {
		const noTarget = new StubImClient(defaultState());
		const uiNoTarget = harness();
		await uiNoTarget.run(noTarget, ["--chat", "C1"]);
		expect(uiNoTarget.errors[0]).toContain("No target conversation selected");
		expect(uiNoTarget.outputs[0]).toContain("Main chat [conv-main]");
		expect(noTarget.writes).toEqual([]);

		const missingChat = new StubImClient(defaultState());
		const uiMissingChat = harness("conv-main");
		await uiMissingChat.run(missingChat, []);
		expect(uiMissingChat.outputs[0]).toContain("Quick IM bind");
		// `[]` lists; an explicit target without --chat is an error.
		const emptyArgs = harness("conv-main");
		await emptyArgs.run(new StubImClient(defaultState()), ["--conversation", "conv-main"]);
		expect(emptyArgs.errors[0]).toContain("Missing --chat");
		expect(missingChat.writes).toEqual([]);

		const locked = new StubImClient(
			defaultState({
				profiles: [profile("default"), profile("other")],
				conversations: [conversation({ agentProfileId: "default" })],
			}),
		);
		const uiLocked = harness();
		await uiLocked.run(locked, ["--chat", "C1", "--conversation", "conv-main", "--profile", "other"]);
		expect(uiLocked.errors[0]).toContain("locks its Agent Profile to default");
		expect(locked.writes).toEqual([]);

		const mismatch = new StubImClient(
			defaultState({
				instances: [instance("feishu-main", "default"), instance("feishu-ops", "other")],
				profiles: [profile("default"), profile("other")],
				conversations: [conversation({ agentProfileId: undefined })],
			}),
		);
		const uiMismatch = harness();
		await uiMismatch.run(mismatch, [
			"--chat",
			"C1",
			"--conversation",
			"conv-main",
			"--instance",
			"feishu-ops",
			"--profile",
			"default",
		]);
		expect(uiMismatch.errors[0]).toContain("routes only to Agent Profile other");
		expect(mismatch.writes).toEqual([]);

		const multipleInstances = new StubImClient(
			defaultState({
				instances: [instance("feishu-main", "default"), instance("feishu-ops", "default")],
				conversations: [conversation({ agentProfileId: undefined })],
			}),
		);
		const uiMultiple = harness();
		await uiMultiple.run(multipleInstances, ["--chat", "C1", "--conversation", "conv-main"]);
		expect(uiMultiple.errors[0]).toContain("Multiple bot instances are configured");
		expect(multipleInstances.writes).toEqual([]);
	});

	test("surfaces answer-role conflicts from saveBinding validation and never writes", async () => {
		const state = defaultState({
			instances: [instance("feishu-main", "default"), instance("feishu-ops", "default")],
			bindings: [binding({ id: `b_${"c".repeat(16)}`, instanceId: "feishu-main", chatId: "C1" })],
			conversations: [
				conversation({ id: "conv-main", attached: true }),
				conversation({ id: "conv-ops", attached: true }),
			],
		});
		const client = new StubImClient(state);
		const ui = harness();
		await ui.run(client, ["--chat", "C1", "--conversation", "conv-ops", "--instance", "feishu-ops"]);
		expect(ui.errors[0]).toContain("another instance already answers this chat");
		expect(client.writes).toEqual([]);
	});

	test("rejects control characters in IDs before touching the gateway", async () => {
		const client = new StubImClient(defaultState());
		const ui = harness("conv-main");
		await ui.run(client, ["--chat", "C1\ninject"]);
		expect(ui.errors[0]).toContain("control characters");
		expect(client.writes).toEqual([]);
	});
});

describe("TUI command wiring and Personal Harness guidance", () => {
	test("bare /channels and /im still open the settings page, while bind help stays local", async () => {
		expect(BUILTIN_CHANNELS_SLASH_COMMAND.subcommands?.map(subcommand => subcommand.name)).toContain("bind");
		let openedSettings = 0;
		const present: string[] = [];
		const ctx = {
			showSettingsSelector: () => {
				openedSettings += 1;
			},
			showStatus: () => {},
			showError: () => {},
			presentCommandOutput: (factory: () => string) => present.push(factory()),
			sessionManager: { getSessionId: () => "conv-main" },
		};
		const runtime = { ctx } as never;
		await BUILTIN_CHANNELS_SLASH_COMMAND.handleTui!({ name: "channels", args: "", text: "/channels" }, runtime);
		expect(openedSettings).toBe(1);
		expect(takeSettingsPageRequest()).toBe("im");

		await BUILTIN_CHANNELS_SLASH_COMMAND.handleTui!(
			{ name: "im", args: "bind help", text: "/im bind help" },
			runtime,
		);
		expect(present.join("\n")).toContain("Usage: /im bind --chat <chat-id>");

		await BUILTIN_CHANNELS_SLASH_COMMAND.handleTui!(
			{ name: "channels", args: "help", text: "/channels help" },
			runtime,
		);
		expect(present.join("\n")).toContain("/channels bind");
	});

	test("Personal Harness /bind usage points IM chat binding at /im bind", async () => {
		const harnessResult = await bindPersonalHarnessRepository(undefined as never, "");
		expect(harnessResult.ok).toBe(false);
		expect(harnessResult.message).toContain("/im bind");

		const outputs: string[] = [];
		const bind = lookupBuiltinSlashCommand("bind")!;
		await bind.handle!({ name: "bind", args: "", text: "/bind" }, {
			output: (text: string) => outputs.push(text),
		} as never);
		expect(outputs.join("\n")).toContain("/im bind");
	});
});
