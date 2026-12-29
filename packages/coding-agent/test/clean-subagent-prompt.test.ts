import { afterEach, beforeEach, describe, expect, it, spyOn } from "bun:test";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import { getBundledModel } from "@linxiraos/pi-catalog/models";
import { ModelRegistry } from "@linxiraos/zeta/config/model-registry";
import { resetSettingsForTest, Settings } from "@linxiraos/zeta/config/settings";
import { createAgentSession, type CreateAgentSessionOptions } from "@linxiraos/zeta/sdk";
import { SessionManager } from "@linxiraos/zeta/session/session-manager";
import { buildSystemPrompt } from "@linxiraos/zeta/system-prompt";
import { TempDir } from "@linxiraos/pi-utils";
import { parseAgentFields } from "../src/discovery/helpers";
import * as sdkModule from "../src/sdk";
import { renderAgentPresetMarkdown, validateAgentPresetDraft } from "../src/task/agent-presets";
import { createInMemoryAuthStorage } from "./helpers/agent-session-setup";

const EMPTY_TREE = {
	rootPath: "",
	rendered: "",
	truncated: false,
	totalLines: 0,
	agentsMdFiles: [],
};

describe("clean subagent prompt mode", () => {
	let registry: ModelRegistry;
	const cleanups: Array<() => Promise<void> | void> = [];

	beforeEach(() => {
		resetSettingsForTest();
		registry = new ModelRegistry(createInMemoryAuthStorage());
		registry.authStorage.keys.setRuntime("openai", "test-key");
	});

	afterEach(async () => {
		for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
		resetSettingsForTest();
	});

	async function tempDir(prefix: string): Promise<string> {
		const dir = TempDir.createSync(prefix);
		cleanups.push(() => dir.removeSync());
		return path.resolve(dir.path());
	}

	it("renders only the minimal runtime and explicit tool names on the clean surface", async () => {
		const dir = await tempDir("zeta-clean-prompt-");
		const { systemPrompt } = await buildSystemPrompt({
			cwd: dir,
			contextFiles: [{ path: path.join(dir, "AGENTS.md"), content: "PROJECT_CODING_RULES_MARKER" }],
			skills: [],
			rules: [],
			alwaysApplyRules: [{ name: "coding-rule", content: "ALWAYS_CODING_MARKER", path: path.join(dir, "rule.md") }],
			appendSystemPrompt: "APPEND_CODING_MARKER",
			toolNames: ["flow_tool"],
			surface: "clean",
			workspaceTree: { ...EMPTY_TREE, rootPath: dir },
		});
		const text = systemPrompt.join("\n\n");
		expect(text.split(/\s+/).filter(Boolean).length).toBeGreaterThanOrEqual(300);
		expect(text).toContain("Operating principles");
		expect(text).toContain("task contract");
		expect(text).toContain("flow_tool");
		expect(text).not.toContain("You are Zeta's trusted coding assistant");
		expect(text).not.toContain("# Engineering");
		expect(text).not.toContain("⁂ Tool Policy");
		expect(text).not.toContain("PROJECT_CODING_RULES_MARKER");
		expect(text).not.toContain("ALWAYS_CODING_MARKER");
		expect(text).not.toContain("APPEND_CODING_MARKER");
	});

	it("parses and renders prompt-mode: clean in agent presets", () => {
		expect(parseAgentFields({ name: "ops", description: "Ops", promptMode: "clean" })?.promptMode).toBe("clean");
		expect(parseAgentFields({ name: "ops", description: "Ops", promptMode: "inherit" })?.promptMode).toBe("inherit");

		const draft = validateAgentPresetDraft({
			name: "ops",
			displayName: "操作员",
			description: "Recorded operation subagent.",
			systemPrompt: "Run the recorded operation and report the result.",
			promptMode: "clean",
			tools: ["flow_tool"],
		});
		expect(draft.promptMode).toBe("clean");
		const markdown = renderAgentPresetMarkdown(draft);
		expect(markdown).toContain("prompt-mode: clean");

		expect(() =>
			validateAgentPresetDraft({
				name: "ops",
				displayName: "操作员",
				systemPrompt: "Run the recorded operation.",
				promptMode: "coding",
				tools: ["flow_tool"],
			}),
		).toThrow('promptMode must be "inherit" or "clean".');
	});

	it("spawns a clean subagent without the coding prompt or ambient coding tools", async () => {
		const dir = await tempDir("zeta-clean-subagent-");
		await fs.mkdir(path.join(dir, ".zeta", "agents"), { recursive: true });
		await fs.writeFile(path.join(dir, "AGENTS.md"), "PROJECT_CODING_RULES_MARKER\n");
		await fs.writeFile(
			path.join(dir, ".zeta", "agents", "clean-probe.md"),
			[
				"---",
				"name: clean-probe",
				"description: Clean prompt probe",
				"prompt-mode: clean",
				"tools: read",
				"---",
				"",
				"Run the recorded probe.",
				"",
			].join("\n"),
		);
		await Settings.init({ inMemory: true, cwd: dir });
		const parent = await createAgentSession({
			cwd: dir,
			agentDir: dir,
			modelRegistry: registry,
			model: getBundledModel("openai", "gpt-4o-mini"),
			sessionManager: SessionManager.create(dir, dir),
			settings: Settings.isolated({
				"tools.profile": "full",
				"task.isolation.enabled": false,
				"task.enableLsp": false,
				"advisor.enabled": false,
				"async.enabled": false,
			}),
			disableExtensionDiscovery: true,
			extensions: [],
			skills: [],
			contextFiles: [],
			promptTemplates: [],
			slashCommands: [],
			rules: [],
			enableMCP: false,
			enableLsp: false,
			skipPythonPreflight: true,
			cacheWarming: "off",
			workspaceTree: { ...EMPTY_TREE, rootPath: dir },
		});
		cleanups.push(() => parent.session.dispose());

		const createChild = sdkModule.createAgentSession;
		let childPrompt: string | undefined;
		let childTools: string[] | undefined;
		let childOptions: CreateAgentSessionOptions | undefined;
		const createSpy = spyOn(sdkModule, "createAgentSession").mockImplementation(
			async (options?: CreateAgentSessionOptions) => {
				childOptions = options;
				const created = await createChild(options);
				childPrompt = created.session.systemPrompt.join("\n\n");
				childTools = created.session.getEnabledToolNames();
				await created.session.dispose();
				throw new Error("child prompt captured");
			},
		);
		try {
			await parent.session.getToolByName("task")?.execute("clean-subagent-probe", {
				agent: "clean-probe",
				name: "CleanProbe",
				task: "Run the recorded probe.",
				solutionSpace: "one fix: probe only",
			});
		} finally {
			createSpy.mockRestore();
		}

		expect(childPrompt).toBeDefined();
		expect(childPrompt!.split(/\s+/).filter(Boolean).length).toBeGreaterThanOrEqual(300);
		expect(childPrompt).toContain("Run the recorded probe.");
		expect(childPrompt).not.toContain("You are Zeta's trusted coding assistant");
		expect(childPrompt).not.toContain("# Engineering");
		expect(childPrompt).not.toContain("⁂ Tool Policy");
		expect(childPrompt).not.toContain("PROJECT_CODING_RULES_MARKER");
		expect(childTools).toEqual(["read"]);
		expect(childOptions?.systemPromptSurface).toBe("clean");
		expect(childOptions?.restrictToolNames).toBe(true);
		expect(childOptions?.allowRestrictedCustomTools).toBe(true);
	}, 60_000);
});
