/**
 * Contract: IM agent profiles actually enforce their declared tool policy,
 * preset, persona, and approval mode in `createAgentSession`.
 *
 * Offline: sessions use an in-memory auth store and bundled model, with
 * extension/MCP discovery disabled unless the test injects fixtures.
 */
import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import { getBundledModel } from "@linxiraos/pi-catalog/models";
import { TempDir } from "@linxiraos/pi-utils";
import {
	type AgentProfileOptions,
	type ImAgentProfileConfig,
	type ImAgentProfileRuntimeOptions,
	loadImAgentProfilePersona,
	resolveAgentProfileBuiltins,
	resolveAgentProfilePresetBuiltins,
	resolveImAgentProfileRuntime,
} from "../src/agent-profile";
import { BUILTIN_TOOL_NAMES } from "../src/tools/builtin-names";
import { ModelRegistry } from "@linxiraos/zeta/config/model-registry";
import { Settings } from "@linxiraos/zeta/config/settings";
import {
	type CustomTool,
	type CreateAgentSessionOptions,
	createAgentSession,
	type ExtensionFactory,
} from "@linxiraos/zeta/sdk";
import type { AgentSession } from "@linxiraos/zeta/session/agent-session";
import type { AuthStorage } from "@linxiraos/zeta/session/auth-storage";
import { SessionManager } from "@linxiraos/zeta/session/session-manager";
import { MCPManager } from "@linxiraos/zeta/mcp/manager";
import { resolveApprovalFromContext } from "@linxiraos/zeta/tools/approval";
import { cfgToolsApprovalMode } from "@linxiraos/zeta/tools/settings";
import type { FileSlashCommand } from "@linxiraos/zeta/extensibility/slash-commands";
import type { Skill } from "@linxiraos/zeta/extensibility/skills";
import { type } from "@linxiraos/zeta-schema";
import { createInMemoryAuthStorage } from "./helpers/agent-session-setup";

const BUILTINS: readonly string[] = BUILTIN_TOOL_NAMES;

let tempDir: TempDir;
let cwd: string;
let agentDir: string;
const sessions: AgentSession[] = [];
const authStorages: AuthStorage[] = [];

beforeEach(async () => {
	tempDir = TempDir.createSync("@profile-admission-");
	cwd = path.join(tempDir.path(), "project");
	agentDir = path.join(tempDir.path(), "agent");
	await fs.mkdir(cwd, { recursive: true });
	await fs.mkdir(agentDir, { recursive: true });
});

afterEach(async () => {
	for (const session of sessions.splice(0)) {
		await session.dispose().catch(() => {});
	}
	for (const storage of authStorages.splice(0)) storage.close();
	tempDir.removeSync();
});

function presetTools(preset: ImAgentProfileConfig["tools"]["preset"]): ImAgentProfileConfig["tools"] {
	return {
		preset,
		builtin: [],
		extensions: [],
		customTools: [],
		mcpServers: [],
		skills: [],
		commands: [],
	};
}

function profileConfig(overrides: Partial<ImAgentProfileConfig> = {}): ImAgentProfileConfig {
	return {
		id: "roleplay",
		persona: { mode: "workspace" },
		tools: presetTools("companion"),
		...overrides,
	};
}

function runtimeOptions(
	profile: ImAgentProfileConfig,
	context: Partial<{
		instanceId: string;
		profileId: string;
		bindingId: string;
		agentDir: string;
		cwd: string;
		personaText: string;
	}> = {},
): ImAgentProfileRuntimeOptions {
	return resolveImAgentProfileRuntime(profile, {
		instanceId: "feishu-main",
		profileId: profile.id,
		bindingId: "chat-1",
		agentDir,
		cwd,
		...context,
	});
}

async function makeSession(
	profileOptions: AgentProfileOptions | undefined,
	settingsOverrides: Record<string, unknown> = {},
	extra: Partial<CreateAgentSessionOptions> = {},
	context: { cwd?: string } = {},
) {
	const sessionCwd = context.cwd ?? cwd;
	const settings = Settings.isolated({
		"compaction.enabled": false,
		"memory.backend": "off",
		...settingsOverrides,
	});
	const authStorage = createInMemoryAuthStorage();
	authStorages.push(authStorage);
	authStorage.keys.setRuntime("anthropic", "test-key");
	const modelRegistry = new ModelRegistry(authStorage, path.join(agentDir, "models.yml"), { settings });
	const model = getBundledModel("anthropic", "claude-sonnet-4-5");
	if (!model) throw new Error("Expected bundled anthropic/claude-sonnet-4-5 model");
	const sessionManager = SessionManager.create(sessionCwd, path.join(tempDir.path(), "sessions"));
	const created = await createAgentSession({
		cwd: sessionCwd,
		agentDir,
		sessionManager,
		settings,
		modelRegistry,
		authStorage,
		model,
		...(profileOptions === undefined ? {} : { agentProfile: profileOptions }),
		disableExtensionDiscovery: true,
		skills: [],
		contextFiles: [],
		promptTemplates: [],
		slashCommands: [],
		enableMCP: false,
		enableLsp: false,
		skipPythonPreflight: true,
		cacheWarming: "off",
		...extra,
	});
	const { session } = created;
	sessions.push(session);
	return { session, settings, extensionsResult: created.extensionsResult };
}

function fixtureTool(name: string, extra: Partial<CustomTool> = {}): CustomTool {
	return {
		name,
		label: name,
		description: `Fixture tool ${name}.`,
		parameters: type({}),
		async execute() {
			return { content: [{ type: "text", text: name }] };
		},
		...extra,
	};
}

function fixtureSkill(name: string): Skill {
	return {
		name,
		description: `${name} skill`,
		filePath: path.join(cwd, `${name}.md`),
		baseDir: cwd,
		source: "test",
	};
}

function fixtureSlashCommand(name: string): FileSlashCommand {
	return { name, description: `${name} command`, content: "fixture body", source: "test" };
}

const fixtureExtension: ExtensionFactory = pi => {
	pi.registerTool({
		name: "ext_tool",
		label: "ext_tool",
		description: "Extension fixture tool.",
		parameters: type({}),
		async execute() {
			return { content: [{ type: "text", text: "ext_tool" }] };
		},
	});
	pi.registerCommand("ext_cmd", {
		description: "Extension fixture command",
		handler: async () => {},
	});
};

describe("agent profile preset resolution", () => {
	it("expands read-only-chat to read, web_search, and gated present", () => {
		expect(resolveAgentProfilePresetBuiltins("read-only-chat")).toEqual(["read", "web_search", "present"]);
	});

	it("expands roleplay to its intended surface without task/glob or invalid names", () => {
		const resolved = resolveAgentProfilePresetBuiltins("roleplay");
		for (const name of ["read", "write", "edit", "bash", "web_search", "eval", "present", "im_control"]) {
			expect(resolved).toContain(name);
		}
		for (const name of ["task", "glob", "grep", "find", "todo", "lsp", "ask"]) {
			expect(resolved).not.toContain(name);
		}
		for (const name of ["channel_send", "workspace_run"]) {
			expect(resolved.includes(name)).toBe(BUILTINS.includes(name));
		}
		for (const name of resolved) expect(BUILTINS).toContain(name);
	});

	it("keeps companion broad and limited to runtime built-ins", () => {
		const resolved = resolveAgentProfilePresetBuiltins("companion");
		for (const name of [
			"read",
			"write",
			"edit",
			"bash",
			"glob",
			"grep",
			"task",
			"todo",
			"web_search",
			"im_control",
		]) {
			expect(resolved).toContain(name);
		}
		for (const name of resolved) expect(BUILTINS).toContain(name);
	});

	it("forwards the profile MCP server allowlist to config discovery", async () => {
		let seen: readonly string[] | undefined;
		const manager = new MCPManager(cwd, async (_cwd, options) => {
			seen = options?.serverNames;
			return { configs: {}, exaApiKeys: [], sources: {} };
		});
		try {
			await manager.discoverAndConnect({ serverNames: ["allowed"] });
			expect(seen).toEqual(["allowed"]);
		} finally {
			await manager.disconnectAll();
		}
	});

	it("prefers an explicit non-empty builtin list over the preset", () => {
		expect(resolveAgentProfileBuiltins({ preset: "roleplay", builtin: [] })).toEqual(
			resolveAgentProfilePresetBuiltins("roleplay"),
		);
		expect(resolveAgentProfileBuiltins({ preset: "roleplay", builtin: ["read", "bash"] })).toEqual(["read", "bash"]);
		expect(resolveAgentProfileBuiltins({ builtin: [] })).toEqual([]);

		const options = runtimeOptions(
			profileConfig({
				id: "migrated",
				tools: {
					preset: "roleplay",
					builtin: ["read", "bash"],
					extensions: [],
					mcpServers: [],
				},
			}),
		);
		expect(options.toolPolicy.builtin).toEqual(["read", "bash"]);
	});
});

describe("agent profile enforcement in createAgentSession", () => {
	it("applies the roleplay preset: allows intended tools and blocks task/glob/etc", async () => {
		const profile = profileConfig({ id: "roleplay", tools: presetTools("roleplay") });
		const options = runtimeOptions(profile, { personaText: "You are a roleplay partner." });
		const { session } = await makeSession(
			options,
			{ "present.enabled": true },
			{ imControl: async () => ({ ok: true }) },
		);

		const all = session.getAllToolNames();
		for (const name of ["read", "write", "edit", "bash", "web_search", "eval", "present", "im_control"]) {
			expect(all).toContain(name);
			expect(session.getEnabledToolNames()).toContain(name);
		}
		for (const name of ["task", "glob", "grep", "find", "todo", "lsp", "ask", "ask_session", "memory_edit"]) {
			expect(all).not.toContain(name);
		}
	});

	it("applies read-only-chat: only read, web_search, and available present", async () => {
		const profile = profileConfig({ id: "read-only-chat", tools: presetTools("read-only-chat") });
		const options = runtimeOptions(profile);
		const { session } = await makeSession(options, { "present.enabled": true });
		const all = session.getAllToolNames();

		for (const name of ["read", "web_search", "present"]) {
			expect(all).toContain(name);
		}
		for (const name of ["write", "edit", "bash", "eval", "task", "glob", "grep", "im_control"]) {
			expect(all).not.toContain(name);
		}

		// `present` remains setting-gated: allowing it in the preset does not enable it.
		const withoutPresent = await makeSession(options);
		expect(withoutPresent.session.getAllToolNames()).not.toContain("present");
	});

	it("uses an explicit builtin list instead of widening with the preset", async () => {
		const profile = profileConfig({
			id: "explicit",
			tools: {
				preset: "roleplay",
				builtin: ["read"],
				extensions: [],
				customTools: [],
				mcpServers: [],
				skills: [],
				commands: [],
			},
		});
		const { session } = await makeSession(runtimeOptions(profile));
		const all = session.getAllToolNames();
		expect(all).toContain("read");
		for (const name of ["write", "edit", "bash", "web_search", "eval", "task", "glob", "grep"]) {
			expect(all).not.toContain(name);
		}
	});

	it("keeps tools.disabled absolute even when the profile allows the tool", async () => {
		const profile = profileConfig({
			id: "disabled",
			tools: {
				preset: "roleplay",
				builtin: ["read", "bash", "web_search"],
				extensions: [],
				customTools: ["disabled_custom"],
				mcpServers: [],
			},
		});
		const { session } = await makeSession(
			runtimeOptions(profile),
			{ "tools.disabled": ["bash", "web_search", "disabled_custom"] },
			{ customTools: [fixtureTool("disabled_custom")] },
		);
		const all = session.getAllToolNames();
		expect(all).toContain("read");
		expect(all).not.toContain("bash");
		expect(all).not.toContain("web_search");
		expect(all).not.toContain("disabled_custom");
	});

	it("filters extensions, custom tools, MCP tools, skills, and commands per allowlist", async () => {
		const restrictedProfile = profileConfig({
			id: "restricted",
			tools: {
				builtin: ["read"],
				extensions: [],
				customTools: [],
				mcpServers: [],
				skills: [],
				commands: [],
			},
		});
		const extra: Partial<CreateAgentSessionOptions> = {
			extensions: [fixtureExtension],
			customTools: [fixtureTool("sdk_tool")],
			mcpTools: [fixtureTool("mcp__fixture_ping", { mcpServerName: "fixture", mcpToolName: "ping" })],
			skills: [fixtureSkill("alpha"), fixtureSkill("beta")],
			slashCommands: [fixtureSlashCommand("cmd_a"), fixtureSlashCommand("cmd_b")],
		};
		const restricted = await makeSession(runtimeOptions(restrictedProfile), {}, extra);
		const restrictedAll = restricted.session.getAllToolNames();
		for (const name of ["ext_tool", "sdk_tool", "mcp__fixture_ping"]) {
			expect(restrictedAll).not.toContain(name);
		}
		expect(restricted.session.skills).toEqual([]);
		expect(restricted.session.slashCommands).toEqual([]);
		expect(restricted.session.extensionRunner?.getCommand("ext_cmd")).toBeUndefined();
		expect(restricted.session.extensionRunner?.getRegisteredCommands() ?? []).toEqual([]);

		const allowedProfile = profileConfig({
			id: "allowed",
			tools: {
				builtin: ["read"],
				extensions: ["fixtureExtension"],
				customTools: ["sdk_tool"],
				mcpServers: ["fixture"],
				skills: ["alpha"],
				commands: ["cmd_a", "ext_cmd"],
			},
		});
		const allowed = await makeSession(runtimeOptions(allowedProfile), {}, extra);
		const allowedAll = allowed.session.getAllToolNames();
		for (const name of ["read", "ext_tool", "sdk_tool", "mcp__fixture_ping"]) {
			expect(allowedAll).toContain(name);
		}
		expect(allowed.session.skills.map(skill => skill.name)).toEqual(["alpha"]);
		expect(allowed.session.slashCommands.map(command => command.name)).toEqual(["cmd_a"]);
		expect(allowed.session.extensionRunner?.getCommand("ext_cmd")).toBeDefined();
		expect(allowed.session.extensionRunner?.getRegisteredCommands().map(command => command.name)).toContain(
			"ext_cmd",
		);

		// Allowed extension without its command in the allowlist still loses the command.
		const extensionOnlyProfile = profileConfig({
			id: "ext-only",
			tools: {
				builtin: ["read"],
				extensions: ["fixtureExtension"],
				customTools: [],
				mcpServers: [],
				skills: [],
				commands: [],
			},
		});
		const extensionOnly = await makeSession(runtimeOptions(extensionOnlyProfile), {}, extra);
		expect(extensionOnly.session.getAllToolNames()).toContain("ext_tool");
		expect(extensionOnly.session.extensionRunner?.getCommand("ext_cmd")).toBeUndefined();

		// MCP tool allowlist narrows within an allowed server, on startup and refresh.
		const mcpNarrowProfile = profileConfig({
			id: "mcp-narrow",
			tools: {
				builtin: ["read"],
				extensions: [],
				customTools: [],
				mcpServers: ["fixture"],
				mcpTools: ["mcp__fixture_ping"],
			},
		});
		const mcpNarrow = await makeSession(runtimeOptions(mcpNarrowProfile), {}, extra);
		expect(mcpNarrow.session.getAllToolNames()).toContain("mcp__fixture_ping");
		await mcpNarrow.session.refreshMCPTools([
			fixtureTool("mcp__fixture_other", { mcpServerName: "fixture", mcpToolName: "other" }),
		]);
		expect(mcpNarrow.session.getAllToolNames()).not.toContain("mcp__fixture_other");
	});

	it("filters discovered extension paths by the extension allowlist", async () => {
		const allowedPath = path.join(tempDir.path(), "allowed-ext.ts");
		const blockedPath = path.join(tempDir.path(), "blocked-ext.ts");
		await fs.writeFile(allowedPath, "export default function allowedExt() {}\n", "utf8");
		await fs.writeFile(blockedPath, "export default function blockedExt() {}\n", "utf8");
		const profile = profileConfig({
			id: "ext-path",
			tools: {
				builtin: ["read"],
				extensions: ["allowed-ext"],
				customTools: [],
				mcpServers: [],
				skills: [],
				commands: [],
			},
		});
		const { extensionsResult } = await makeSession(
			runtimeOptions(profile),
			{},
			{
				additionalExtensionPaths: [allowedPath, blockedPath],
			},
		);
		const paths = extensionsResult.extensions.map(extension => path.resolve(extension.resolvedPath));
		expect(paths).toContain(path.resolve(allowedPath));
		expect(paths).not.toContain(path.resolve(blockedPath));
	});

	it("leaves non-profile sessions on the ambient tool surface", async () => {
		const { session } = await makeSession(
			undefined,
			{},
			{
				extensions: [fixtureExtension],
				customTools: [fixtureTool("sdk_tool")],
				mcpTools: [fixtureTool("mcp__fixture_ping", { mcpServerName: "fixture", mcpToolName: "ping" })],
				skills: [fixtureSkill("alpha"), fixtureSkill("beta")],
				slashCommands: [fixtureSlashCommand("cmd_a"), fixtureSlashCommand("cmd_b")],
			},
		);
		const all = session.getAllToolNames();
		for (const name of [
			"read",
			"write",
			"edit",
			"bash",
			"glob",
			"grep",
			"task",
			"todo",
			"ext_tool",
			"sdk_tool",
			"mcp__fixture_ping",
		]) {
			expect(all).toContain(name);
		}
		expect(session.skills.map(skill => skill.name)).toEqual(["alpha", "beta"]);
		expect(session.slashCommands.map(command => command.name)).toEqual(["cmd_a", "cmd_b"]);
		expect(session.extensionRunner?.getCommand("ext_cmd")).toBeDefined();
	});

	it("applies profile persona appendSystemPrompt/systemPrompt and avoids default-workspace duplication", async () => {
		const inlineProfile = profileConfig({
			id: "inline-persona",
			persona: { mode: "inline", text: "PROFILE-INLINE-PERSONA" },
		});
		const inlineText = await loadImAgentProfilePersona(inlineProfile, { cwd });
		expect(inlineText).toBe("PROFILE-INLINE-PERSONA");
		const inline = await makeSession(runtimeOptions(inlineProfile, { personaText: inlineText }));
		expect(inline.session.systemPrompt.join("\n")).toContain("PROFILE-INLINE-PERSONA");

		const filePath = path.join(tempDir.path(), "persona.md");
		await fs.writeFile(filePath, "PROFILE-FILE-PERSONA\n", "utf8");
		const fileProfile = profileConfig({
			id: "file-persona",
			persona: { mode: "file", file: filePath },
		});
		const fileText = await loadImAgentProfilePersona(fileProfile, { cwd });
		expect(fileText).toBe("PROFILE-FILE-PERSONA");
		const fromFile = await makeSession(runtimeOptions(fileProfile, { personaText: fileText }));
		expect(fromFile.session.systemPrompt.join("\n")).toContain("PROFILE-FILE-PERSONA");

		const replacedOptions: AgentProfileOptions = {
			...runtimeOptions(profileConfig({ id: "replaced" })),
			persona: { systemPrompt: "PROFILE-SYSTEM-PROMPT", appendSystemPrompt: "PROFILE-APPENDED-TEXT" },
		};
		const replaced = await makeSession(replacedOptions);
		expect(replaced.session.systemPrompt).toEqual(["PROFILE-SYSTEM-PROMPT", "PROFILE-APPENDED-TEXT"]);

		// Default-workspace PERSONA.md stays the workspace-mode source, but an explicit
		// profile persona suppresses it instead of layering two personas.
		const workspaceDir = path.join(tempDir.path(), "default-workspace");
		await fs.mkdir(workspaceDir, { recursive: true });
		await fs.writeFile(path.join(workspaceDir, "PERSONA.md"), "DEFAULT-WORKSPACE-PERSONA\n", "utf8");
		const previousDefaultWorkspace = process.env.ZETA_DEFAULT_WORKSPACE;
		process.env.ZETA_DEFAULT_WORKSPACE = workspaceDir;
		try {
			const explicit = await makeSession(
				runtimeOptions(
					profileConfig({ id: "explicit-ws", persona: { mode: "inline", text: "PROFILE-WS-PERSONA" } }),
					{
						cwd: workspaceDir,
						personaText: "PROFILE-WS-PERSONA",
					},
				),
				{},
				{},
				{ cwd: workspaceDir },
			);
			const explicitPrompt = explicit.session.systemPrompt.join("\n");
			expect(explicitPrompt).toContain("PROFILE-WS-PERSONA");
			expect(explicitPrompt).not.toContain("DEFAULT-WORKSPACE-PERSONA");

			const workspace = await makeSession(
				runtimeOptions(profileConfig({ id: "workspace-ws", persona: { mode: "workspace" } }), {
					cwd: workspaceDir,
				}),
				{},
				{},
				{ cwd: workspaceDir },
			);
			expect(workspace.session.systemPrompt.join("\n")).toContain("DEFAULT-WORKSPACE-PERSONA");
		} finally {
			if (previousDefaultWorkspace === undefined) delete process.env.ZETA_DEFAULT_WORKSPACE;
			else process.env.ZETA_DEFAULT_WORKSPACE = previousDefaultWorkspace;
		}
	});

	it("applies profile approvalMode session-locally without mutating caller settings", async () => {
		const profile = profileConfig({
			id: "always-ask",
			tools: {
				builtin: ["read"],
				extensions: [],
				customTools: [],
				mcpServers: [],
				skills: [],
				commands: [],
				approvalMode: "always-ask",
			},
		});
		const { session, settings } = await makeSession(runtimeOptions(profile), { "tools.approvalMode": "yolo" });
		expect(cfgToolsApprovalMode.get(session.settings)).toBe("always-ask");
		expect(cfgToolsApprovalMode.get(settings)).toBe("yolo");
		expect(resolveApprovalFromContext({ settings: session.settings }).approvalMode).toBe("always-ask");

		const noMode = profileConfig({ id: "default-mode" });
		const inherited = await makeSession(runtimeOptions(noMode), { "tools.approvalMode": "write" });
		expect(cfgToolsApprovalMode.get(inherited.session.settings)).toBe("write");
	});
});
