/**
 * ADR-0207 D8 agent link routing through `InteractiveMode`: the canonical
 * `agents.agent.open:<id>` rows focus that subagent directly (or open its
 * read-only transcript viewer in attach mode), while `agents.hub.open` still
 * opens the Agent Hub's Agents section. The pre-D8 task-card prefixes keep
 * their distinct behavior: focus opens the agent, activity opens Hub Activity.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "bun:test";
import * as path from "node:path";
import { Agent } from "@linxiraos/pi-agent-core";
import type { BackendAttachLink } from "@linxiraos/zeta/backend/attach-link";
import { ModelRegistry } from "@linxiraos/zeta/config/model-registry";
import { resetSettingsForTest, Settings } from "@linxiraos/zeta/config/settings";
import { InteractiveMode } from "@linxiraos/zeta/modes/interactive-mode";
import { AgentRegistry } from "@linxiraos/zeta/registry/agent-registry";
import { AgentSession } from "@linxiraos/zeta/session/agent-session";
import { AuthStorage } from "@linxiraos/zeta/session/auth-storage";
import { SessionManager } from "@linxiraos/zeta/session/session-manager";
import { TempDir } from "@linxiraos/pi-utils";
import { AGENTS_HUB_OPEN, agentOpenAction } from "../../src/ui/components/actions";
import { initTheme } from "../../src/ui/theme/service";
import { createModeTerminal, type ModeTerminal } from "../helpers/mode-terminal";

describe("InteractiveMode agent link routing", () => {
	let tempDir: TempDir;
	let authStorage: AuthStorage;
	let session: AgentSession;
	let mode: InteractiveMode;
	let term: ModeTerminal;

	beforeAll(() => {
		initTheme();
	});

	beforeEach(async () => {
		resetSettingsForTest();
		tempDir = TempDir.createSync("@pi-agent-routing-");
		await Settings.init({ inMemory: true, cwd: tempDir.path(), overrides: { "startup.quiet": true } });
		authStorage = await AuthStorage.create(path.join(tempDir.path(), "testauth.db"));
		const modelRegistry = new ModelRegistry(authStorage);
		const model = modelRegistry.find("anthropic", "claude-sonnet-4-5");
		if (!model) throw new Error("Expected claude-sonnet-4-5 to exist in registry");
		session = new AgentSession({
			agent: new Agent({ initialState: { model, systemPrompt: ["Test"], tools: [], messages: [] } }),
			sessionManager: SessionManager.create(tempDir.path(), tempDir.path()),
			settings: Settings.isolated({ "startup.quiet": true }),
			modelRegistry,
		});
		term = createModeTerminal({ columns: 100, rows: 30 });
		await term.start();
		mode = new InteractiveMode(session, "test", undefined, undefined, undefined, undefined, term.frame);
		await mode.init({ suppressWelcomeIntro: true });
	});

	afterEach(async () => {
		vi.restoreAllMocks();
		mode?.stop();
		await mode?.shell.stop();
		term?.dispose();
		await session?.dispose();
		authStorage?.close();
		tempDir?.removeSync();
		resetSettingsForTest();
	});

	it("opens a subagent directly from a dock HUD row instead of the Agent Hub", () => {
		const focus = vi.spyOn(mode, "focusAgentSession").mockResolvedValue();
		const hub = vi.spyOn(mode, "showAgentHub").mockImplementation(() => {});
		expect(mode.hud.subagents.onOpenAgent).toBeDefined();

		mode.hud.subagents.onOpenAgent!("Worker");

		expect(focus).toHaveBeenCalledWith("Worker");
		expect(hub).not.toHaveBeenCalled();
	});

	it("keeps the hub title opening the Agent Hub Agents section", () => {
		const focus = vi.spyOn(mode, "focusAgentSession").mockResolvedValue();
		const hub = vi.spyOn(mode, "showAgentHub").mockImplementation(() => {});
		expect(mode.hud.subagents.onHub).toBeDefined();

		mode.hud.subagents.onHub!();

		expect(hub).toHaveBeenCalledWith({ initialSection: "agents" });
		expect(focus).not.toHaveBeenCalled();
	});

	it("routes transcript and task-card actions through the same handler", () => {
		const focus = vi.spyOn(mode, "focusAgentSession").mockResolvedValue();
		const hub = vi.spyOn(mode, "showAgentHub").mockImplementation(() => {});
		const onAction = mode.shell.transcript.onAction;
		expect(onAction).toBeDefined();

		onAction!(agentOpenAction("Worker"), undefined);
		expect(focus).toHaveBeenLastCalledWith("Worker");
		expect(hub).not.toHaveBeenCalled();

		onAction!(AGENTS_HUB_OPEN, undefined);
		expect(hub).toHaveBeenLastCalledWith({ initialSection: "agents" });
		expect(focus).toHaveBeenCalledTimes(1);

		onAction!("subagents.focus=Scout", undefined);
		expect(focus).toHaveBeenLastCalledWith("Scout");
		expect(hub).toHaveBeenCalledTimes(1);

		onAction!("subagents.activity=Tester", undefined);
		expect(hub).toHaveBeenLastCalledWith({ activityAgentId: "Tester" });
		expect(focus).toHaveBeenCalledTimes(2);
	});

	it("reports a failed direct focus through the status line", async () => {
		vi.spyOn(mode, "focusAgentSession").mockRejectedValue(new Error("No reviver for Worker"));
		const status = vi.spyOn(mode, "showStatus").mockImplementation(() => {});

		mode.hud.subagents.onOpenAgent!("Worker");
		await Promise.resolve();

		expect(status).toHaveBeenCalledWith("No reviver for Worker");
	});

	it("in attach mode opens a mirrored backend agent's transcript viewer instead of focusing it", () => {
		const rootSessionFile = path.join(tempDir.path(), "backend.jsonl");
		AgentRegistry.global().register({
			id: "Worker",
			displayName: "Worker",
			kind: "sub",
			parentId: "Main",
			session: null,
			sessionFile: path.join(tempDir.path(), "backend", "Worker.jsonl"),
			status: "parked",
		});
		mode.backendAttach = { canonicalSessionPath: rootSessionFile } as unknown as BackendAttachLink;
		const focus = vi.spyOn(mode, "focusAgentSession").mockResolvedValue();
		const hub = vi.spyOn(mode, "showAgentHub").mockImplementation(() => {});

		try {
			mode.hud.subagents.onOpenAgent!("Worker");

			expect(hub).toHaveBeenCalledWith({ initialAgentId: "Worker" });
			expect(hub).not.toHaveBeenCalledWith({ activityAgentId: "Worker" });
			expect(focus).not.toHaveBeenCalled();

			mode.hud.subagents.onHub!();
			expect(hub).toHaveBeenLastCalledWith({ initialSection: "agents" });
		} finally {
			mode.backendAttach = undefined;
			AgentRegistry.global().unregister("Worker");
		}
	});

	it("opens a collab guest agent's transcript viewer instead of focusing its remote session locally", () => {
		const agents = new AgentRegistry();
		agents.register({
			id: "Worker",
			displayName: "Worker",
			kind: "sub",
			parentId: "Main",
			session: null,
			sessionFile: null,
			status: "running",
		});
		mode.setCollabGuest({ agentRegistry: agents } as unknown as NonNullable<InteractiveMode["collabGuest"]>);
		const focus = vi.spyOn(mode, "focusAgentSession").mockResolvedValue();
		const hub = vi.spyOn(mode, "showAgentHub").mockImplementation(() => {});

		try {
			mode.hud.subagents.onOpenAgent!("Worker");

			expect(hub).toHaveBeenCalledWith({ initialAgentId: "Worker" });
			expect(focus).not.toHaveBeenCalled();
		} finally {
			mode.setCollabGuest(undefined);
		}
	});
});
