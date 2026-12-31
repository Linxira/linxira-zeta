import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { __resetDirsFromEnvForTests, prompt, removeSyncWithRetries, setAgentDir } from "@linxiraos/pi-utils";
import { resetSettingsForTest } from "@linxiraos/zeta/config/settings";
import { buildSystemPrompt } from "@linxiraos/zeta/system-prompt";
import subagentSystemPromptTemplate from "../src/prompts/system/subagent-system-prompt.md" with { type: "text" };

const EMPTY_TREE = {
	rootPath: "",
	rendered: "",
	truncated: false,
	totalLines: 0,
	agentsMdFiles: [],
};

const PROMPT_ROOT = path.join(import.meta.dir, "..", "src", "prompts");

// Praise bait and invented reporting lines an agent must never be told to use.
const PRAISE_OR_HIERARCHY = [
	/great question/i,
	/excellent question/i,
	/absolutely right/i,
	/you(?:'re| are) right/i,
	/as your manager/i,
	/your superior/i,
	/report(?:s|ing)? to me/i,
	/department head/i,
	/chain of command/i,
];

function markdownFiles(dir: string): string[] {
	const files: string[] = [];
	for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
		const fullPath = path.join(dir, entry.name);
		if (entry.isDirectory()) files.push(...markdownFiles(fullPath));
		else if (entry.name.endsWith(".md")) files.push(fullPath);
	}
	return files;
}

describe("agent report guardrails", () => {
	let tempAgentDir = "";
	let originalAgentDir: string | undefined;

	beforeEach(() => {
		resetSettingsForTest();
		originalAgentDir = process.env.ZETA_CODING_AGENT_DIR;
		tempAgentDir = fs.mkdtempSync(path.join(os.tmpdir(), "zeta-report-guardrails-"));
		setAgentDir(tempAgentDir);
	});

	afterEach(() => {
		if (originalAgentDir === undefined) delete process.env.ZETA_CODING_AGENT_DIR;
		else process.env.ZETA_CODING_AGENT_DIR = originalAgentDir;
		__resetDirsFromEnvForTests();
		removeSyncWithRetries(tempAgentDir);
		resetSettingsForTest();
	});

	it("renders the bounded report contract into structured and prose subagent prompts", () => {
		for (const structured of [false, true]) {
			const rendered = prompt.render(subagentSystemPromptTemplate, { agent: "test-agent", structured });
			const label = `structured=${structured}`;

			expect(rendered, label).toContain("⁂ Report");
			expect(rendered, label).toContain("findings, evidence");
			expect(rendered, label).toContain("next action");
			expect(rendered, label).toContain("NEVER pad to look thorough");
			expect(rendered, label).toContain("NEVER flatter");
			expect(rendered, label).toContain("NEVER invent ranks");
			expect(rendered, label).toContain("[INFERENCE]");
			expect(rendered, label).toContain("state what you did not check");
		}
	});

	it("keeps synthesis, no-flattery, no-hierarchy, and stop rules in the main prompt", async () => {
		const cwd = path.join(tempAgentDir, "project");
		const { systemPrompt } = await buildSystemPrompt({
			cwd,
			contextFiles: [],
			skills: [],
			rules: [],
			toolNames: ["task"],
			personality: "none",
			activeRepoContext: null,
			workspaceTree: { ...EMPTY_TREE, rootPath: cwd },
		});
		const text = systemPrompt.join("\n\n");

		expect(text).toContain("Delegated reports are evidence, not consensus");
		expect(text).toContain("Synthesize them into one answer");
		expect(text).toContain("No flattery");
		expect(text).toContain("No invented hierarchy");
		expect(text).toContain("Stop when enough");
	});

	it("keeps guardrail clauses on the delegation and team prompt surfaces", () => {
		const required: Array<[file: string, marker: string]> = [
			["agents/task.md", "NEVER invent ranks/titles"],
			["tools/task.md", "NEVER concatenate reports"],
			["team/team-mode-active.md", "Roles are functional scopes, not ranks"],
			["system/personalities/friendly.md", "Warmth is not agreement"],
		];

		for (const [file, marker] of required) {
			expect(fs.readFileSync(path.join(PROMPT_ROOT, file), "utf8"), file).toContain(marker);
		}
	});

	it("keeps praise bait and invented reporting lines out of every prompt", () => {
		const offenders: string[] = [];
		for (const file of markdownFiles(PROMPT_ROOT)) {
			const text = fs.readFileSync(file, "utf8");
			for (const pattern of PRAISE_OR_HIERARCHY) {
				if (pattern.test(text)) offenders.push(`${path.relative(PROMPT_ROOT, file)}: ${pattern.source}`);
			}
		}
		expect(offenders).toEqual([]);
	});
});
