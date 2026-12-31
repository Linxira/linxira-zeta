import { afterEach, describe, expect, test } from "bun:test";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import { hashlineFileHash } from "@linxiraos/pi-natives";
import { Settings } from "../src/config/settings";
import { M } from "../src/i18n";
import { EditTool } from "../src/edit";
import { getTaskSchema } from "../src/task/types";
import { teachingCard } from "../src/teaching/cards";
import {
	DEMO_FILES,
	demoRoot,
	DEMO_GREETING,
	DEMO_GREETING_TAG,
	demoFixtureStatus,
	prepareDemoFixture,
	resetDemoFiles,
	seedDemoFiles,
} from "../src/teaching/demo-fixtures";
import { BoardTool } from "../src/tools/board";
import { ReadTool } from "../src/tools/read";
import { TodoTool } from "../src/tools/todo";
import type { ToolSession } from "../src/tools";
import { TempDir } from "@linxiraos/pi-utils";
import { createInteractiveModeContext } from "./helpers/interactive-mode-context";

let tempDir: TempDir | undefined;

afterEach(() => {
	tempDir?.removeSync();
	tempDir = undefined;
});

function root(): { dir: string; host: { getArtifactsDir(): string; getSessionId(): string } } {
	tempDir ??= TempDir.createSync("@pi-learn-demo-");
	return { dir: tempDir.path(), host: { getArtifactsDir: () => tempDir!.path(), getSessionId: () => "seed" } };
}

function toolSession(dir: string): ToolSession {
	return {
		cwd: dir,
		hasUI: false,
		getSessionFile: () => null,
		getSessionSpawns: () => "*",
		settings: Settings.isolated({ "edit.mode": "hashline" }),
		getArtifactsDir: () => dir,
		getSessionId: () => "seed",
		getPlanModeState: () => undefined,
		getToolByName: () => undefined,
	} as unknown as ToolSession;
}

describe("demo fixture", () => {
	test("seeds exactly the four shipped files under the demo root", async () => {
		const { dir, host } = root();
		const fixture = await prepareDemoFixture(demoRoot(host), false);
		expect(fixture.status).toBe("ok");
		const names = (await fs.readdir(fixture.root)).sort();
		expect(names).toEqual(["README.md", "greeting.py", "tasks.json", "test_greeting.py"]);
		for (const file of DEMO_FILES) {
			expect(await fs.readFile(path.join(fixture.root, file.name), "utf8")).toBe(file.content);
		}
		expect(await fs.readdir(dir)).toEqual(["local"]);
		expect(demoRoot(host)).toBe(fixture.root);
	});

	test("is idempotent and never overwrites an edited file", async () => {
		const { dir } = root();
		const demo = path.join(dir, "learn/demo");
		await seedDemoFiles(demo);
		await fs.writeFile(path.join(demo, "greeting.py"), "user edit\n");
		await seedDemoFiles(demo);
		expect(await fs.readFile(path.join(demo, "greeting.py"), "utf8")).toBe("user edit\n");
		expect(await demoFixtureStatus(demo)).toBe("edited");
	});

	test("reset deletes and recreates only the demo root", async () => {
		const { dir } = root();
		const demo = path.join(dir, "learn/demo");
		await seedDemoFiles(demo);
		const outside = path.join(dir, "keep.txt");
		await fs.writeFile(outside, "keep");
		await fs.writeFile(path.join(demo, "extra.txt"), "extra");
		await resetDemoFiles(demo);
		expect((await fs.readdir(demo)).sort()).toEqual(DEMO_FILES.map(file => file.name).sort());
		expect(await fs.readFile(outside, "utf8")).toBe("keep");
	});

	test("uses the content hash of the seeded greeting as the edit tag", async () => {
		expect(DEMO_GREETING_TAG).toBe(hashlineFileHash(DEMO_GREETING));
		expect(DEMO_GREETING_TAG).toMatch(/^[0-9A-Fa-f]{4}$/);
		const ctx = createInteractiveModeContext();
		const exact = teachingCard("edits").exactCalls?.(ctx, DEMO_GREETING_TAG) ?? [];
		expect(exact[0]).toContain(`greeting.py#${DEMO_GREETING_TAG}]`);
		expect(exact[0]).toContain("PUT 2.=2:");
	});
});

describe("demo calls validate against their schemas without executing", () => {
	test("read / edit / todo / board / task", () => {
		const { dir } = root();
		const session = toolSession(dir);
		const ctx = createInteractiveModeContext();

		new ReadTool(session).parameters.assert({ path: "local://learn/demo/greeting.py" });
		new EditTool(session, "hashline").parameters.assert({
			input: `[local://learn/demo/greeting.py#${DEMO_GREETING_TAG}]\nPUT 2.=2:\n+    return f"Hi, {name}!"\n`,
		});
		new TodoTool(session).parameters.assert({
			op: "init",
			list: [
				{ phase: "Build", items: ["Add --json flag", "Write a test for --json"] },
				{ phase: "Verify", items: ["Run the demo"] },
			],
		});
		new BoardTool(session).parameters.assert({ action: "list" });
		new BoardTool(session).parameters.assert({
			action: "create",
			title: "Write a changelog",
			column: "todo",
			tags: ["docs"],
			body: "Summarize the 1.5.49 changes.",
		});
		new BoardTool(session).parameters.assert({ action: "move", id: "add-json-flag", column: "done" });
		getTaskSchema({ isolationEnabled: false, batchEnabled: true }).assert({
			context: "Demo only. Read local://learn/demo/greeting.py; do not edit anything.",
			tasks: [
				{
					name: "DemoScout",
					agent: "scout",
					task: "List the public functions in local://learn/demo/greeting.py and quote line 2.",
					solutionSpace: "one answer: function list and one quoted line; no design choices",
				},
			],
		});

		const exact = teachingCard("board").exactCalls?.(ctx, DEMO_GREETING_TAG) ?? [];
		expect(exact).toHaveLength(3);
		expect(exact.join("\n")).toContain('board({ action: "move", id: "add-json-flag", column: "done" })');
	});

	test("shell and Python demos use only printf and print", () => {
		const text = M[teachingCard("shell").demo.before];
		for (const line of text.split("\n")) {
			if (line.startsWith("!!")) expect(line.slice(2)).toMatch(/^printf /);
			else if (line.startsWith("!")) expect(line.slice(1)).toMatch(/^printf /);
			else if (line.startsWith("$$")) expect(line.slice(2)).toMatch(/^print\(/);
			else if (line.startsWith("$") && !line.startsWith("$$")) expect(line.slice(1)).toMatch(/^print\(/);
		}
	});
});
