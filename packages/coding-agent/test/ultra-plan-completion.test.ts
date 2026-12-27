import { describe, expect, it } from "bun:test";
import { Settings } from "@linxiraos/zeta/config/settings";
import { executeAcpBuiltinSlashCommand } from "@linxiraos/zeta/slash-commands/acp-builtins";
import { lookupBuiltinSlashCommand } from "@linxiraos/zeta/slash-commands/builtin-registry";
import { routeWorkspaceCommand, type WorkspaceRouterDeps } from "@linxiraos/zeta/channels/workspace-router";
import { startScreenMeta } from "@linxiraos/zeta/modes/view-model/start-screen";
import { userAskedForPlanMode } from "@linxiraos/zeta/tools/mode";
import type { SlashCommandRuntime } from "@linxiraos/zeta/slash-commands/types";

type StubPlanState = {
	enabled: boolean;
	planFilePath: string;
	workflow: "parallel" | "iterative" | "ultra";
	objective?: string;
};

function planRuntime(
	initial: StubPlanState = { enabled: false, planFilePath: "local://PLAN.md", workflow: "parallel" },
	planEnabled = true,
) {
	const state: StubPlanState & { task?: string } = { ...initial };
	const outputs: string[] = [];
	const settings = Settings.isolated({ "plan.enabled": planEnabled });
	const runtime = {
		session: {
			getPlanModeState: () => (state.enabled ? { ...state } : undefined),
			enterPlanMode: async (
				task: string | undefined,
				options?: { workflow?: StubPlanState["workflow"]; objective?: string },
			) => {
				state.enabled = true;
				state.workflow = options?.workflow ?? "parallel";
				state.objective = options?.objective;
				state.task = task;
			},
			exitPlanMode: async () => {
				state.enabled = false;
			},
		},
		settings,
		sessionManager: { getCwd: () => process.cwd() },
		cwd: process.cwd(),
		output: (text: string) => {
			outputs.push(text);
		},
		refreshCommands: () => {},
		reloadPlugins: async () => {},
	} as unknown as SlashCommandRuntime;
	return { runtime, state, outputs };
}

describe("Ultra Plan completion", () => {
	it("registers /plan and /plan-ultra with both headless and TUI handlers", () => {
		for (const name of ["plan", "plan-ultra"]) {
			const spec = lookupBuiltinSlashCommand(name);
			expect(spec).toBeDefined();
			expect(typeof spec?.handle).toBe("function");
			expect(typeof spec?.handleTui).toBe("function");
		}
		expect(userAskedForPlanMode("/plan-ultra build it")).toBe(true);
		expect(userAskedForPlanMode("/plan build it")).toBe(true);
		expect(userAskedForPlanMode("/ultra plan build it")).toBe(true);
		expect(userAskedForPlanMode("build it")).toBe(false);
	});

	it("enters ultra plan with the task objective and toggles off on a bare command", async () => {
		const { runtime, state, outputs } = planRuntime();
		const result = await executeAcpBuiltinSlashCommand("/plan-ultra ship the fix", runtime);
		expect(result).toEqual({ consumed: true });
		expect(state).toMatchObject({
			enabled: true,
			workflow: "ultra",
			objective: "ship the fix",
			task: "ship the fix",
		});
		expect(outputs.at(-1)).toContain("workflow: ultra");

		await executeAcpBuiltinSlashCommand("/plan-ultra", runtime);
		expect(state.enabled).toBe(false);
		expect(outputs.at(-1)).toContain("Plan mode disabled");
	});

	it("enters parallel plan for /plan and rejects when plan.enabled is off", async () => {
		const { runtime, state } = planRuntime();
		await executeAcpBuiltinSlashCommand("/plan map the change", runtime);
		expect(state).toMatchObject({ enabled: true, workflow: "parallel", objective: "map the change" });
		expect(state.task).toBe("map the change");

		const disabled = planRuntime(undefined, false);
		const result = await executeAcpBuiltinSlashCommand("/plan-ultra task", disabled.runtime);
		expect(result).toEqual({ consumed: true, failed: true });
		expect(disabled.state.enabled).toBe(false);
	});

	it("routes IM !plan-ultra and /plan prefixes with the matching workflow", async () => {
		const requests: Array<{ title: string; workflow?: string }> = [];
		const deps = {
			router: null,
			channelId: "tg",
			instanceId: "tg",
			peer: "chat1",
			threadId: "th1",
			userId: "u1",
			sendText: async () => {},
			fallback: async () => {},
			planRequest: async (title: string, workflow?: string) => {
				requests.push({ title, ...(workflow ? { workflow } : {}) });
			},
			channelStatus: () => [],
			listModels: async () => [],
			setChatModel: async () => ({ ok: false }),
			getChatModel: async () => null,
		} as unknown as WorkspaceRouterDeps;
		expect(await routeWorkspaceCommand("!plan-ultra audit the parser", "chat1", deps)).toBe(true);
		expect(await routeWorkspaceCommand("/plan write docs", "chat1", deps)).toBe(true);
		expect(await routeWorkspaceCommand("/plan-ultra", "chat1", deps)).toBe(true);
		expect(requests).toEqual([{ title: "audit the parser", workflow: "ultra" }, { title: "write docs" }]);
	});

	it("shows workflow and Plan → Goal state in start-screen mode facts", () => {
		const base = {
			now: 0,
			subagents: 0,
			jobs: 0,
			activeMs: 0,
			hooks: [],
			usage: {
				input: 0,
				output: 0,
				cacheRead: 0,
				cacheWrite: 0,
				orchestrationInput: 0,
				orchestrationOutput: 0,
				premiumRequests: 0,
				cost: 0,
				subagentCost: 0,
			},
			usingSubscription: false,
			autoCompact: false,
			cwd: process.cwd(),
			home: process.cwd(),
			context: { tokens: 0, window: 1000, percent: 0 },
			sessionId: "s1",
		};
		expect(
			startScreenMeta({ ...base, plan: { enabled: true, paused: false, workflow: "ultra" } } as never).mode,
		).toBe("Ultra Plan");
		expect(
			startScreenMeta({
				...base,
				goal: { enabled: true, paused: false, status: "active", origin: "plan" },
			} as never).mode,
		).toBe("Plan → Goal");
	});
});
