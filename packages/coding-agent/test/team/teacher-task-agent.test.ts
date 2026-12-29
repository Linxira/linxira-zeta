import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { resolveAgentModelPatterns } from "../../src/config/model-resolver";
import { Settings } from "../../src/config/settings";
import { isReadOnlyAgent } from "../../src/task/read-only-policy";
import { clearBundledAgentsCache, getBundledAgent } from "../../src/task/agents";
import { discoverAgents } from "../../src/task/discovery";
import { presetForTeamRole } from "../../src/team/role-presets";

describe("bundled teacher task agent", () => {
	beforeEach(() => clearBundledAgentsCache());
	afterEach(() => clearBundledAgentsCache());

	test("is a read-only ordinary task agent with the teacher tool surface", () => {
		const teacher = getBundledAgent("teacher");
		expect(teacher).toBeDefined();
		expect(teacher?.name).toBe("teacher");
		expect(teacher?.displayName).toBe("导师");
		expect(teacher?.tools).toEqual(["read", "find", "grep", "glob", "ast_grep", "web_search"]);
		expect(teacher?.spawns).toEqual([]);
		expect(teacher?.groups).toContain("ordinary:default");
		expect(isReadOnlyAgent(teacher!)).toBe(true);
		expect(teacher?.systemPrompt).not.toMatch(/\byou\s+are\b/i);
	});

	test("reuses the advisor model first and smol second", () => {
		const teacher = getBundledAgent("teacher");
		const settings = Settings.isolated({
			modelRoles: {
				advisor: "provider/advisor-model:medium",
				smol: "provider/fast-model",
			},
		});
		expect(resolveAgentModelPatterns({ agentModel: teacher?.model, settings })).toEqual([
			"provider/advisor-model:medium",
			"provider/fast-model",
		]);
	});

	test("Team role teacher resolves to the same bundled preset", async () => {
		const preset = presetForTeamRole("teacher");
		expect(preset?.name).toBe("teacher");
		expect(preset?.tools).toEqual(["read", "find", "grep", "glob", "ast_grep", "web_search"]);
		const discovered = await discoverAgents(process.cwd());
		expect(discovered.agents.some(agent => agent.name === "teacher")).toBe(true);
	});
});
