import { afterEach, beforeEach, describe, expect, it, vi } from "bun:test";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import { getBundledModel } from "@linxiraos/pi-catalog/models";
import { ModelRegistry } from "@linxiraos/zeta/config/model-registry";
import { resetSettingsForTest, Settings } from "@linxiraos/zeta/config/settings";
import { createAgentSession } from "@linxiraos/zeta/sdk";
import { SessionManager } from "@linxiraos/zeta/session/session-manager";
import { createPersona, readPersona, resolveEnabledPersona } from "@linxiraos/zeta/team/personas";
import { writeTeamMarker } from "@linxiraos/zeta/team/paths";
import { buildSystemPrompt } from "@linxiraos/zeta/system-prompt";
import { setProjectDir, TempDir } from "@linxiraos/pi-utils";
import {
	bindPersonalHarnessRepository,
	enterPersonalHarnessChat,
	enterPersonalHarnessRoleplay,
	leavePersonalHarnessChat,
	personalHarnessRoleplaySession,
	personalHarnessState,
	planPersonalHarnessChatTools,
	planPersonalHarnessRoleplayTools,
	switchPersonalHarnessRole,
} from "../src/personal-harness";
import { createInMemoryAuthStorage } from "./helpers/agent-session-setup";

const EMPTY_TREE = {
	rootPath: "",
	rendered: "",
	truncated: false,
	totalLines: 0,
	agentsMdFiles: [],
};

/** Binding a repository chdirs the process; restore it before temp-dir cleanup. */
const ORIGINAL_CWD = process.cwd();

describe("Personal Harness surfaces", () => {
	let registry: ModelRegistry;
	const cleanups: Array<() => Promise<void> | void> = [];

	beforeEach(() => {
		resetSettingsForTest();
		registry = new ModelRegistry(createInMemoryAuthStorage());
		registry.authStorage.keys.setRuntime("openai", "test-key");
	});

	afterEach(async () => {
		setProjectDir(ORIGINAL_CWD);
		for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
		resetSettingsForTest();
	});

	async function tempDir(prefix: string): Promise<string> {
		const dir = TempDir.createSync(prefix);
		cleanups.push(() => dir.remove());
		return path.resolve(dir.path());
	}

	async function createSession(cwd: string, settings: Record<string, unknown> = {}) {
		await Settings.init({ inMemory: true, cwd });
		const { session } = await createAgentSession({
			cwd,
			agentDir: cwd,
			modelRegistry: registry,
			model: getBundledModel("openai", "gpt-4o-mini"),
			sessionManager: SessionManager.create(cwd, cwd),
			settings: Settings.isolated({
				"tools.profile": "full",
				...settings,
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
			cacheWarming: "off",
			workspaceTree: { ...EMPTY_TREE, rootPath: cwd },
		});
		cleanups.push(() => session.dispose());
		return session;
	}

	it("chat prompt uses general conversation template without coding rules or project context", async () => {
		const dir = await tempDir("@zeta-chat-prompt-");
		const { systemPrompt } = await buildSystemPrompt({
			cwd: dir,
			contextFiles: [
				{
					path: path.join(dir, "AGENTS.md"),
					content: "PROJECT_CODING_RULES_MARKER",
				},
			],
			skills: [],
			rules: [],
			toolNames: ["web_search", "read"],
			surface: "chat",
			rolePersona: { label: "Coach", text: "ROLE_PERSONA_MARKER: speak like a coach." },
			workspaceTree: { ...EMPTY_TREE, rootPath: dir },
		});
		const text = systemPrompt.join("\n\n");
		expect(text.split(/\s+/).filter(Boolean).length).toBeGreaterThanOrEqual(300);
		expect(text).toContain("Personal Harness chat surface");
		expect(text).toContain("web_search");
		expect(text).toContain("ROLE_PERSONA_MARKER: speak like a coach.");
		expect(text).not.toContain("You are Zeta's trusted coding assistant");
		expect(text).not.toContain("# Engineering");
		expect(text).not.toContain("PROJECT_CODING_RULES_MARKER");
	});

	it("computes a strict chat tool whitelist while retaining web_search, read and enabled present", () => {
		const settings = Settings.isolated({ "tools.disabled": ["bash"], "present.enabled": true });
		const plan = planPersonalHarnessChatTools(
			settings,
			["read", "write", "bash", "web_search", "todo", "present"],
			["bash"],
		);
		expect(plan.allowed).toEqual(["web_search", "read", "present"]);
		expect(plan.disabled).toContain("write");
		expect(plan.disabled).toContain("bash");
		expect(plan.disabled).toContain("todo");
		expect(plan.disabled).not.toContain("web_search");
		expect(plan.disabled).not.toContain("read");
		expect(plan.disabled).not.toContain("present");
	});

	it("respects user-disabled tools in the chat plan", () => {
		const settings = Settings.isolated({ "tools.disabled": ["read"], "present.enabled": false });
		const plan = planPersonalHarnessChatTools(settings, ["read", "web_search"], ["read"]);
		expect(plan.allowed).toEqual(["web_search"]);
		expect(plan.disabled).toContain("read");
	});

	it("roleplay tool plan keeps script/web tools and enabled channel tools while dropping unrelated ones", () => {
		const settings = Settings.isolated({ "present.enabled": true });
		const plan = planPersonalHarnessRoleplayTools(
			settings,
			[
				"read",
				"write",
				"edit",
				"bash",
				"web_search",
				"eval",
				"channel_send",
				"workspace_run",
				"im_control",
				"task",
				"glob",
				"todo",
			],
			["todo"],
		);
		expect(plan.allowed).toEqual([
			"web_search",
			"read",
			"write",
			"edit",
			"bash",
			"eval",
			"present",
			"channel_send",
			"workspace_run",
			"im_control",
		]);
		expect(plan.disabled).toContain("task");
		expect(plan.disabled).toContain("glob");
		expect(plan.disabled).toContain("todo");
		expect(plan.disabled).not.toContain("bash");
		expect(plan.disabled).not.toContain("channel_send");
	});

	it("roleplay plan never re-enables a user-disabled tool", () => {
		const settings = Settings.isolated({ "present.enabled": false });
		const plan = planPersonalHarnessRoleplayTools(settings, ["read", "write", "bash"], ["read", "bash"]);
		expect(plan.allowed).not.toContain("read");
		expect(plan.allowed).not.toContain("bash");
		expect(plan.disabled).toContain("read");
		expect(plan.disabled).toContain("bash");
	});

	it("switches to chat tools/prompt and restores coding behavior on bind", async () => {
		const workspace = await tempDir("@zeta-chat-workspace-");
		const repo = await tempDir("@zeta-chat-repo-");
		const session = await createSession(workspace);
		await session.setActiveToolsByName(session.getEnabledToolNames());
		const codingPrompt = session.systemPrompt.join("\n");
		expect(codingPrompt).toContain("You are Zeta's trusted coding assistant");
		const initialTools = session.getEnabledToolNames();
		expect(initialTools.length).toBeGreaterThan(0);

		await enterPersonalHarnessChat(session);
		expect(personalHarnessState(session).surface).toBe("chat");
		expect(session.getEnabledToolNames()).not.toContain("bash");
		expect(session.getEnabledToolNames()).not.toContain("write");
		expect(session.getEnabledToolNames()).toContain("web_search");
		expect(session.getEnabledToolNames()).toContain("read");
		const chatPrompt = session.systemPrompt.join("\n");
		expect(chatPrompt).toContain("Personal Harness chat surface");
		expect(chatPrompt).not.toContain("You are Zeta's trusted coding assistant");

		const bound = await bindPersonalHarnessRepository(session, repo);
		expect(bound).toMatchObject({ ok: true });
		expect(path.resolve(session.sessionManager.getCwd())).toBe(path.resolve(repo));
		expect(personalHarnessState(session).surface).toBe("coding");
		expect(session.systemPrompt.join("\n")).toContain("You are Zeta's trusted coding assistant");
		expect([...session.getEnabledToolNames()].sort()).toEqual([...initialTools].sort());
	});

	it("roleplay surface keeps working tools, switches to chat, and restores on leave", async () => {
		const workspace = await tempDir("@zeta-roleplay-");
		const session = await createSession(workspace);
		await session.setActiveToolsByName(session.getEnabledToolNames());
		const initialTools = session.getEnabledToolNames();

		const roleplay = await enterPersonalHarnessRoleplay(session);
		expect(roleplay.changed).toBe(true);
		expect(personalHarnessState(session).surface).toBe("roleplay");
		// Main agent stays the coding/control owner with its full toolset.
		expect(session.getEnabledToolNames()).toEqual(initialTools);
		expect(session.getEnabledToolNames()).toContain("task");
		expect(session.systemPrompt.join("\n")).toContain("You are Zeta's trusted coding assistant");
		// The dedicated child owns the roleplay prompt, persona and whitelist.
		const roleplayChild = personalHarnessRoleplaySession(session);
		expect(roleplayChild).toBeDefined();
		const roleplayTools = roleplayChild!.getEnabledToolNames();
		for (const name of ["web_search", "read", "write", "edit", "bash", "eval"]) {
			expect(roleplayTools).toContain(name);
		}
		expect(roleplayTools).not.toContain("task");
		expect(roleplayTools).not.toContain("todo");
		expect(roleplayTools).not.toContain("glob");
		const roleplayPrompt = roleplayChild!.systemPrompt.join("\n");
		expect(roleplayPrompt).toContain("Personal Harness chat surface");
		expect(roleplayPrompt).not.toContain("You are Zeta's trusted coding assistant");
		expect(roleplayPrompt.split(/\s+/).filter(Boolean).length).toBeGreaterThanOrEqual(300);

		// A later base-prompt rebuild must keep main coding and the child chat.
		await session.refreshBaseSystemPrompt();
		expect(session.systemPrompt.join("\n")).toContain("You are Zeta's trusted coding assistant");
		expect(roleplayChild!.systemPrompt.join("\n")).toContain("Personal Harness chat surface");
		expect(roleplayChild!.getEnabledToolNames()).not.toContain("task");
		expect(roleplayChild!.getEnabledToolNames()).not.toContain("todo");

		const chat = await enterPersonalHarnessChat(session);
		expect(chat.changed).toBe(true);
		expect(personalHarnessState(session).surface).toBe("chat");
		expect(personalHarnessRoleplaySession(session)).toBeUndefined();
		expect(session.getEnabledToolNames()).not.toContain("bash");
		expect(session.getEnabledToolNames()).not.toContain("write");
		expect(session.getEnabledToolNames()).not.toContain("eval");
		expect(session.getEnabledToolNames()).toContain("web_search");
		expect(session.getEnabledToolNames()).toContain("read");

		const again = await enterPersonalHarnessRoleplay(session);
		expect(again.changed).toBe(true);
		expect(personalHarnessState(session).surface).toBe("roleplay");
		expect(personalHarnessRoleplaySession(session)).toBeDefined();
		expect(session.getEnabledToolNames()).toContain("task");
		await leavePersonalHarnessChat(session);
		expect(personalHarnessState(session).surface).toBe("coding");
		expect(personalHarnessRoleplaySession(session)).toBeUndefined();
		expect(session.systemPrompt.join("\n")).toContain("You are Zeta's trusted coding assistant");
		expect([...session.getEnabledToolNames()].sort()).toEqual([...initialTools].sort());
	});

	it("replays PERSONA.md as a role and clears it on off", async () => {
		const workspace = await tempDir("@zeta-role-persona-");
		await fs.writeFile(path.join(workspace, "PERSONA.md"), "PERSONA_MARKER: patient tutor.\n");
		const session = await createSession(workspace);

		const applied = await switchPersonalHarnessRole(session, "default");
		expect(applied.ok).toBe(true);
		expect(session.systemPrompt.join("\n")).toContain("PERSONA_MARKER: patient tutor.");
		expect(personalHarnessState(session).role?.label).toBe("PERSONA.md");

		const listed = await switchPersonalHarnessRole(session, "");
		expect(listed.ok).toBe(true);
		expect(listed.message).toContain("PERSONA_MARKER: patient tutor.");

		const cleared = await switchPersonalHarnessRole(session, "off");
		expect(cleared.ok).toBe(true);
		expect(session.systemPrompt.join("\n")).not.toContain("PERSONA_MARKER: patient tutor.");
		expect(personalHarnessState(session).role).toBeUndefined();
	});

	it("reuses Team personas read-only and keeps them isolated from other sessions", async () => {
		const teamRoot = await tempDir("@zeta-role-team-");
		await writeTeamMarker(teamRoot, { schemaVersion: 1, kind: "team", teamId: "team-1", name: "Acme" });
		const created = createPersona({
			teamRoot,
			id: "coach",
			role: "coach",
			name: "Coach",
			instructions: "TEAM_PERSONA_MARKER: stay concise and direct.",
			actor: "test",
		});
		const session = await createSession(teamRoot);
		const other = await createSession(teamRoot);

		const result = await switchPersonalHarnessRole(session, "coach");
		expect(result.ok).toBe(true);
		expect(session.systemPrompt.join("\n")).toContain("TEAM_PERSONA_MARKER: stay concise and direct.");
		expect(other.systemPrompt.join("\n")).not.toContain("TEAM_PERSONA_MARKER");
		expect(readPersona(teamRoot, "coach")?.revision).toBe(created.revision);
		expect(resolveEnabledPersona(teamRoot, "coach")?.identity.instructions).toBe(
			"TEAM_PERSONA_MARKER: stay concise and direct.",
		);
	});

	it("refuses chat/roleplay/role/bind while Team mode is active without mutating tools or cwd", async () => {
		const workspace = await tempDir("@zeta-team-guard-");
		const repo = await tempDir("@zeta-team-guard-repo-");
		const session = await createSession(workspace);
		await session.setActiveToolsByName(session.getEnabledToolNames());
		const toolsBefore = session.getEnabledToolNames();
		const promptBefore = session.systemPrompt.join("\n");
		const cwdBefore = session.sessionManager.getCwd();
		vi.spyOn(session, "getTeamModeState").mockReturnValue({ enabled: true });

		const chat = await enterPersonalHarnessChat(session);
		expect(chat.refused).toContain("/chat is unavailable while Team mode is active");
		expect(chat.refused).toContain("/team off");
		expect(personalHarnessState(session).surface).toBe("coding");

		const roleplay = await enterPersonalHarnessRoleplay(session);
		expect(roleplay.refused).toContain("/roleplay is unavailable while Team mode is active");
		expect(personalHarnessRoleplaySession(session)).toBeUndefined();

		const role = await switchPersonalHarnessRole(session, "off");
		expect(role).toMatchObject({ ok: false });
		expect(role.message).toContain("/role is unavailable while Team mode is active");

		const bind = await bindPersonalHarnessRepository(session, repo);
		expect(bind).toMatchObject({ ok: false });
		expect(bind.message).toContain("/bind is unavailable while Team mode is active");

		// No surface, tool, prompt, or cwd state was changed by the refusals.
		expect(personalHarnessState(session).surface).toBe("coding");
		expect([...session.getEnabledToolNames()].sort()).toEqual([...toolsBefore].sort());
		expect(session.systemPrompt.join("\n")).toBe(promptBefore);
		expect(path.resolve(session.sessionManager.getCwd())).toBe(path.resolve(cwdBefore));
	});

	it("leavePersonalHarnessChat restores the previous tools.disabled layer", async () => {
		const workspace = await tempDir("@zeta-chat-restore-");
		const session = await createSession(workspace, { "tools.disabled": ["todo"] });
		const before = session.getEnabledToolNames();
		await enterPersonalHarnessChat(session);
		expect(session.getEnabledToolNames()).not.toContain("todo");
		await leavePersonalHarnessChat(session);
		expect([...session.getEnabledToolNames()].sort()).toEqual([...before].sort());
		expect(personalHarnessState(session).surface).toBe("coding");
	});
});
