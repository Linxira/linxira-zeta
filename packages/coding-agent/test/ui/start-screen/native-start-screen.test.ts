/**
 * The fresh native TSP session draws one hero: the transcript welcome card in
 * `main`, with the ordinary persistent composer in the dock. The terminal-only
 * `zeta.start.screen` hero must never leak a second logo, version, context
 * gauge, or model row into the native document.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "bun:test";
import * as path from "node:path";
import { Agent } from "@linxiraos/pi-agent-core";
import { ModelRegistry } from "@linxiraos/zeta/config/model-registry";
import { resetSettingsForTest, Settings } from "@linxiraos/zeta/config/settings";
import { InteractiveMode } from "@linxiraos/zeta/modes/interactive-mode";
import { AgentSession } from "@linxiraos/zeta/session/agent-session";
import { AuthStorage } from "@linxiraos/zeta/session/auth-storage";
import { SessionManager } from "@linxiraos/zeta/session/session-manager";
import { TempDir } from "@linxiraos/pi-utils";
import { initTheme } from "../../../src/ui/theme/service";
import { WELCOME_UPDATE_ACTION } from "../../../src/ui/welcome/welcome";
import { createModeTerminal, type ModeTerminal } from "../../helpers/mode-terminal";
import { type NativeNode, type NativeSurface, nativeShell } from "../../helpers/native-shell";

describe("native TSP start screen", () => {
	let tempDir: TempDir;
	let authStorage: AuthStorage;
	let session: AgentSession;
	let mode: InteractiveMode;
	let term: ModeTerminal;
	let frame: ModeTerminal["frame"];

	beforeAll(() => {
		initTheme();
	});

	beforeEach(async () => {
		resetSettingsForTest();
		tempDir = TempDir.createSync("@zeta-native-start-");
		await Settings.init({ inMemory: true, cwd: tempDir.path() });
		authStorage = await AuthStorage.create(path.join(tempDir.path(), "testauth.db"));
		const modelRegistry = new ModelRegistry(authStorage);
		const model = modelRegistry.find("anthropic", "claude-sonnet-4-5");
		if (!model) throw new Error("Expected claude-sonnet-4-5 to exist in registry");
		const settings = Settings.isolated({ "startup.quiet": false });
		session = new AgentSession({
			agent: new Agent({ initialState: { model, systemPrompt: ["Test"], tools: [], messages: [] } }),
			sessionManager: SessionManager.create(tempDir.path(), tempDir.path()),
			settings,
			modelRegistry,
		});
		term = createModeTerminal({ settings });
		frame = term.frame;
		mode = new InteractiveMode(session, "test", undefined, undefined, undefined, undefined, frame);
	});

	afterEach(async () => {
		mode?.stop();
		term?.dispose();
		await session?.dispose();
		authStorage?.close();
		tempDir?.removeSync();
		resetSettingsForTest();
	});

	it("shows one welcome hero in main and one persistent composer in the dock, then drops the welcome on the first message", async () => {
		await using ui = await nativeShell(mode.shell);
		expect(frame.startScreen.active()).toBe(true);
		expect(ui.surface("inline")).toBeDefined();
		expect(frame.shell.native()).toBe(true);

		const surface = (): NativeSurface => ui.surface("inline")!;
		const descendants = (root: NativeNode): NativeNode[] => {
			const out: NativeNode[] = [root];
			for (const child of root.c) out.push(...descendants(ui.get(child)));
			return out;
		};
		const nodes = (): NativeNode[] => {
			const out: NativeNode[] = [];
			const walk = (node: NativeNode): void => {
				out.push(node);
				for (const child of node.c) walk(ui.get(child));
			};
			const inline = surface();
			for (const node of [...inline.main, ...inline.dock, ...inline.layer]) walk(node);
			return out;
		};
		const roles = (role: string): NativeNode[] => nodes().filter(node => node.p.role === role);
		const ancestorIds = (node: NativeNode): string[] => {
			const ids: string[] = [];
			for (let id = node.parent; id !== null; id = ui.get(id).parent) ids.push(id);
			return ids;
		};

		const welcome = surface().main.find(node => node.k === "card" && node.p.role === "zeta.welcome");
		expect(welcome).toBeDefined();
		expect(descendants(welcome!).map(node => node.p.role)).toContain("zeta.welcome.logo");
		expect(descendants(welcome!).map(node => node.p.role)).toContain("zeta.welcome.version");
		expect(descendants(welcome!).map(node => node.p.role)).toContain("zeta.welcome.tip");

		expect(roles("zeta.welcome")).toHaveLength(1);
		expect(roles("zeta.welcome.logo")).toHaveLength(1);
		expect(roles("zeta.welcome.version")).toHaveLength(1);
		expect(roles("zeta.start.screen")).toHaveLength(0);
		expect(roles("zeta.start.context")).toHaveLength(0);
		expect(roles("zeta.start.meta")).toHaveLength(0);
		expect(roles("zeta.composer.context")).toHaveLength(1);
		expect(roles("zeta.composer.model")).toHaveLength(1);

		const editor = ui.node("editor");
		const beforeAncestors = ancestorIds(editor);
		expect(beforeAncestors).toContain("dock");
		expect(beforeAncestors).not.toContain("main");

		// The visible welcome card keeps its offered-update click action.
		const opened: string[] = [];
		frame.welcome.onUpdate = () => opened.push("opened");
		frame.welcome.offerUpdate("2.0.0");
		expect(ui.node("text", "zeta.welcome.version").p.actions).toEqual({ click: WELCOME_UPDATE_ACTION });
		ui.click("text", "zeta.welcome.version");
		expect(opened).toEqual(["opened"]);
		frame.welcome.update.set(null);

		// The first user message ends the blank conversation: the welcome card
		// leaves main and the composer stays in the dock with the same node ids.
		session.agent.appendMessage({ role: "user", content: "hello", timestamp: 1 });
		mode.syncAmbientState();
		expect(frame.startScreen.active()).toBe(false);
		expect(frame.welcomeBlock).toBeUndefined();
		expect(roles("zeta.welcome")).toHaveLength(0);
		expect(roles("zeta.welcome.logo")).toHaveLength(0);
		expect(roles("zeta.welcome.version")).toHaveLength(0);
		expect(roles("zeta.start.screen")).toHaveLength(0);
		expect(roles("zeta.start.context")).toHaveLength(0);
		expect(roles("zeta.start.meta")).toHaveLength(0);
		expect(roles("zeta.composer.context")).toHaveLength(1);
		expect(roles("zeta.composer.model")).toHaveLength(1);
		expect(ui.node("editor").id).toBe(editor.id);
		expect(ancestorIds(ui.node("editor"))).toEqual(beforeAncestors);
	});
});
