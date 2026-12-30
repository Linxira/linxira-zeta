import { afterEach, beforeEach, describe, expect, it, vi } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { Agent } from "@linxiraos/pi-agent-core";
import type { Context } from "@linxiraos/pi-ai";
import { createMockModel } from "@linxiraos/pi-ai/providers/mock";
import { Snowflake } from "@linxiraos/pi-utils";
import { ModelRegistry } from "@linxiraos/zeta/config/model-registry";
import { Settings } from "@linxiraos/zeta/config/settings";
import { cfgStartupTeamMode } from "@linxiraos/zeta/modes/settings";
import { runPrintMode } from "@linxiraos/zeta/modes/print-mode";
import { AgentSession } from "@linxiraos/zeta/session/agent-session";
import { AuthStorage } from "@linxiraos/zeta/session/auth-storage";
import { SessionManager } from "@linxiraos/zeta/session/session-manager";
import { readTeamMarkerFile } from "@linxiraos/zeta/team/catalog";
import { createTools, type ToolSession } from "@linxiraos/zeta/tools";

/**
 * `startup.teamMode` is an interactive-only startup default: headless print
 * runs never construct InteractiveMode, so they must not enter Team mode or
 * bootstrap a Team catalog.
 */
describe("print mode + startup.teamMode", () => {
	let tempDir: string;
	let projectDir: string;
	let authStorage: AuthStorage;
	let session: AgentSession;
	let stdoutOutput: string[];

	beforeEach(async () => {
		tempDir = path.join(os.tmpdir(), `zeta-team-print-${Snowflake.next()}`);
		projectDir = path.join(tempDir, "project");
		fs.mkdirSync(path.join(projectDir, ".git"), { recursive: true });
		stdoutOutput = [];
		vi.spyOn(process.stdout, "write").mockImplementation((...args: unknown[]) => {
			const chunk = args[0];
			if (typeof chunk === "string") stdoutOutput.push(chunk);
			const last = args[args.length - 1];
			if (typeof last === "function") (last as () => void)();
			return true;
		});
		vi.spyOn(process.stderr, "write").mockImplementation(() => true);

		const settings = Settings.isolated({ "startup.teamMode": "on" });
		const toolSession: ToolSession = {
			cwd: projectDir,
			hasUI: false,
			getSessionFile: () => null,
			getSessionSpawns: () => "*",
			settings,
		};
		const tools = await createTools(toolSession);
		const model = createMockModel({
			id: "mock-team-print",
			handler: (_context: Context) => ({ content: ["OK"] }),
		});
		const agent = new Agent({
			getApiKey: () => "mock-key",
			initialState: { model, systemPrompt: ["Test"], tools },
			streamFn: (m, context, options) => model.stream(m, context, options),
		});
		authStorage = await AuthStorage.create(path.join(tempDir, "auth.db"));
		authStorage.keys.setRuntime("mock", "mock-key");
		const modelRegistry = new ModelRegistry(authStorage, path.join(tempDir, "models.yml"));
		session = new AgentSession({
			agent,
			sessionManager: SessionManager.inMemory(projectDir),
			settings,
			modelRegistry,
		});
	});

	afterEach(async () => {
		await session.abort().catch(() => {});
		await session.dispose().catch(() => {});
		authStorage.close();
		if (fs.existsSync(tempDir)) fs.rmSync(tempDir, { recursive: true, force: true });
		vi.restoreAllMocks();
	});

	it("does not enter Team mode or bootstrap a catalog in headless print mode", async () => {
		await runPrintMode(session, { mode: "text", initialMessage: "Reply with exactly: OK" });

		expect(stdoutOutput.join("")).toContain("OK");
		expect(session.getTeamModeState()).toBeUndefined();
		expect(cfgStartupTeamMode.get(session.settings)).toBe("on");
		expect(await readTeamMarkerFile(projectDir)).toBeNull();
	});
});
