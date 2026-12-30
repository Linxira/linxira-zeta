import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import { answerArtifactsFromToolDetails } from "@linxiraos/zeta/answer/answer-artifact";
import { Settings } from "@linxiraos/zeta/config/settings";
import { disposeAllVmContexts } from "@linxiraos/zeta/eval/js/context-manager";
import { callSessionTool } from "@linxiraos/zeta/eval/js/tool-bridge";
import { disposeAllKernelSessions } from "@linxiraos/zeta/eval/py/executor";
import { disposePyToolBridge } from "@linxiraos/zeta/eval/py/tool-bridge";
import { AgentStorage } from "@linxiraos/zeta/session/agent-storage";
import type { Tool, ToolSession } from "@linxiraos/zeta/tools";
import { BashTool } from "@linxiraos/zeta/tools/bash";
import { EvalTool } from "@linxiraos/zeta/tools/eval";
import { WriteTool } from "@linxiraos/zeta/tools/write";
import type { EvalToolDetails } from "@linxiraos/zeta/tools/details/eval";
import { $which, setAgentDir, TempDir } from "@linxiraos/pi-utils";
import { beginSettingsTest, restoreSettingsTestState, type SettingsTestState } from "../helpers/settings-test-state";

let temp: TempDir;
let settingsState: SettingsTestState;

beforeEach(() => {
	settingsState = beginSettingsTest();
	temp = TempDir.createSync("@eval-out-replies-");
	setAgentDir(path.join(temp.path(), "agent"));
});

afterEach(async () => {
	await disposeAllVmContexts();
	await disposeAllKernelSessions();
	await disposePyToolBridge();
	restoreSettingsTestState(settingsState);
	// The tools opened `<agentDir>/agent.db`; Windows cannot delete an open database.
	AgentStorage.close();
	temp.removeSync();
});

/** A top-level TUI session (where `out://` replies are on) exposing the real `write` and `bash` tools to eval. */
function makeSession(): ToolSession {
	const id = `out-replies-${crypto.randomUUID()}`;
	const tools = new Map<string, Tool>();
	const session: ToolSession = {
		cwd: temp.path(),
		hasUI: false,
		tuiTranscript: true,
		skills: [],
		settings: Settings.isolated({
			"async.enabled": false,
			"eval.autoProvision": false,
			"bash.autoBackground.enabled": false,
			"bashInterceptor.enabled": false,
			"python.interpreter": Bun.env.PYTHON ?? $which("python3") ?? $which("python") ?? "",
		}),
		getSessionFile: () => null,
		getSessionSpawns: () => "*",
		getArtifactsDir: () => null,
		getSessionId: () => id,
		getEvalSessionId: () => id,
		getToolByName: name => tools.get(name),
	};
	tools.set("write", new WriteTool(session));
	tools.set("bash", new BashTool(session));
	return session;
}

// Real Python kernels only under PI_PYTHON_INTEGRATION=1, like the other real-kernel suites.
const PYTHON_INTEGRATION = Bun.env.PI_PYTHON_INTEGRATION === "1";

const CELLS = {
	js: "await tool.write({ path: 'out://', content: '## First' }); await tool.bash({ command: 'printf second > out://' })",
	py: "await tool.write({'path': 'out://', 'content': '## First'})\nawait tool.bash({'command': 'printf second > out://'})",
};

describe("eval replies through out://", () => {
	for (const language of ["js", "py"] as const) {
		it.skipIf(language === "py" && !PYTHON_INTEGRATION)(
			`${language}: carries bridged writes and bash redirects to out:// as replies, live and in the result`,
			async () => {
				const frames: (EvalToolDetails | undefined)[] = [];
				const result = await new EvalTool(makeSession()).execute(
					"call",
					{ language, code: CELLS[language] },
					undefined,
					update => frames.push(update.details),
				);
				expect(result.isError).not.toBe(true);
				expect(result.details?.replies).toEqual(["## First", "second"]);
				// The first reply reaches the card before the cell finishes.
				expect(frames.some(details => details?.replies?.length === 1)).toBe(true);
			},
		);
	}

	it("refuses a bridged reply where nothing would draw it", async () => {
		const session = makeSession();
		const call = callSessionTool("write", { path: "out://", content: "unseen" }, { session });
		await expect(call).rejects.toThrow("do not reach the user");
	});
});

const ANSWER_CELLS = {
	js: "await tool.write({ path: 'answer://eval-write.md', content: '# From write' }); await sh(\"printf '# From sh\\\\n' > answer://eval-sh.md\")",
	py: "await tool.write({'path': 'answer://eval-write.md', 'content': '# From write'})\nsh(\"printf '# From sh\\\\n' > answer://eval-sh.md\")",
};

describe("eval answer artifacts through answer://", () => {
	for (const language of ["js", "py"] as const) {
		it.skipIf(language === "py" && !PYTHON_INTEGRATION)(
			`${language}: carries bridged writes and sh redirects to answer:// as artifacts`,
			async () => {
				const frames: (EvalToolDetails | undefined)[] = [];
				const session = makeSession();
				const result = await new EvalTool(session).execute(
					"call",
					{ language, code: ANSWER_CELLS[language] },
					undefined,
					update => frames.push(update.details),
				);
				expect(result.isError).not.toBe(true);
				const answers = answerArtifactsFromToolDetails(result.details);
				expect(answers.map(artifact => artifact.url)).toEqual(["answer://eval-write.md", "answer://eval-sh.md"]);
				expect(answers.every(artifact => artifact.path.startsWith(path.join(temp.path(), ".zeta", "answer")))).toBe(
					true,
				);
				expect(await fs.readFile(path.join(temp.path(), ".zeta", "answer", "eval-write.md"), "utf8")).toBe(
					"# From write",
				);
				expect(await fs.readFile(path.join(temp.path(), ".zeta", "answer", "eval-sh.md"), "utf8")).toBe(
					"# From sh\n",
				);
				expect(frames.some(details => answerArtifactsFromToolDetails(details).length === 1)).toBe(true);
			},
		);
	}

	it("forwards answer metadata from a direct bridged write", async () => {
		const session = makeSession();
		const events: unknown[] = [];
		const value = await callSessionTool(
			"write",
			{ path: "answer://direct.md", content: "# Direct" },
			{ session, onAnswerArtifact: event => events.push(event) },
		);
		expect(value).toMatchObject({ details: { answer: { url: "answer://direct.md", format: "markdown" } } });
		expect(events).toHaveLength(1);
		const details = typeof value === "object" && value !== null && "details" in value ? value.details : undefined;
		expect(answerArtifactsFromToolDetails(details)).toHaveLength(1);
	});
});
