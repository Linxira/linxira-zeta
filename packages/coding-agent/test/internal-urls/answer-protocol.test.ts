import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { removeWithRetries } from "@linxiraos/pi-utils";
import { answerArtifactsFromToolDetails, ANSWER_MARKDOWN_MAX_BYTES } from "@linxiraos/zeta/answer/answer-artifact";
import { Settings } from "@linxiraos/zeta/config/settings";
import { InternalUrlRouter, type SchemeHost } from "@linxiraos/zeta/internal-urls";
import type { ToolSession } from "@linxiraos/zeta/tools";
import { PRESENT_CSP } from "@linxiraos/zeta/tools/present";
import { WriteTool } from "@linxiraos/zeta/tools/write";

const host: SchemeHost = {
	skillUriAccess: true,
	ruleCount: 0,
	securityEnabled: false,
	settingsApproval: false,
	outReplies: false,
	subagent: false,
};

let workspace: string;

beforeEach(async () => {
	workspace = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "answer-protocol-")));
});

afterEach(async () => {
	await removeWithRetries(workspace);
});

function writeSession(taskDepth = 0): ToolSession {
	return {
		cwd: workspace,
		taskDepth,
		hasUI: false,
		getSessionFile: () => null,
		getSessionSpawns: () => "*",
		settings: Settings.isolated(),
	} as unknown as ToolSession;
}

function answerFile(name: string): string {
	return path.join(workspace, ".zeta", "answer", name);
}

describe("answer:// protocol", () => {
	it("writes Markdown under the workspace .zeta/answer root, then reads, locates, lists, and completes it", async () => {
		const router = InternalUrlRouter.instance();
		const written = await router.write("answer://notes.md", "# Notes\n\nSaved.\n", { cwd: workspace });
		const artifact = written?.details?.answer;
		expect(artifact).toMatchObject({
			url: "answer://notes.md",
			format: "markdown",
			source: "agent",
			size: Buffer.byteLength("# Notes\n\nSaved.\n", "utf8"),
		});
		expect(artifact?.createdAt).toBeGreaterThan(0);
		expect(artifact?.path).toBe(await fs.realpath(answerFile("notes.md")));
		expect(artifact?.path.startsWith(path.join(workspace, ".zeta", "answer"))).toBe(true);
		expect(await fs.readFile(artifact!.path, "utf8")).toBe("# Notes\n\nSaved.\n");
		expect(written?.content[0]?.type === "text" ? written.content[0].text : "").toContain("answer://notes.md");

		const read = await router.resolve("answer://notes.md", { cwd: workspace });
		expect(read.content).toBe("# Notes\n\nSaved.\n");
		expect(read.contentType).toBe("text/markdown");
		expect(read.sourcePath).toBe(artifact!.path);
		expect(await router.locate("answer://notes.md", { cwd: workspace })).toBe(artifact!.path);
		expect(router.locateSync("answer://notes.md", { cwd: workspace })).toContain(
			path.join(".zeta", "answer", "notes.md"),
		);

		const listing = await router.resolve("answer://", { cwd: workspace });
		expect(listing.content).toContain("notes.md");
		expect(listing.content).toContain("answer://notes.md");
		expect(await router.complete("answer", "", { cwd: workspace })).toEqual([{ value: "notes.md" }]);
	});

	it("validates HTML with the shared offline gate, injects CSP, and rejects executable or remote content", async () => {
		const router = InternalUrlRouter.instance();
		const html =
			'<!doctype html><html><head><style>body{color:red}</style></head><body><a href="#findings">Findings</a><svg viewBox="0 0 1 1"><rect width="1" height="1"/></svg><img alt="x" src="data:image/png;base64,AAAA"></body></html>';
		const written = await router.write("answer://report.html", html, { cwd: workspace });
		const artifact = written?.details?.answer;
		expect(artifact).toMatchObject({
			url: "answer://report.html",
			format: "html",
			source: "agent",
			csp: PRESENT_CSP,
		});
		const disk = await fs.readFile(artifact!.path, "utf8");
		expect(disk).toContain(PRESENT_CSP);
		expect(disk).toContain("Findings");
		expect(artifact?.path.startsWith(path.join(workspace, ".zeta", "answer"))).toBe(true);
		expect((await router.resolve("answer://report.html", { cwd: workspace })).content).toBe(disk);

		const bad = [
			"<html><head><script>alert(1)</script></head></html>",
			"<html><body><svg:script>alert(1)</svg:script></body></html>",
			"<html><body><iframe src='https://x'></iframe></body></html>",
			"<html><body><svg><foreignObject><body>x</body></foreignObject></svg></body></html>",
			"<html><body><form action='https://x'><input></form></body></html>",
			"<html><body onclick='x()'>hi</body></html>",
			"<html><head><link rel='stylesheet' href='https://cdn.example/x.css'></head></html>",
			"<html><body style='background:url(https://cdn.example/x.png)'>x</body></html>",
			"<html><body><a href='https://example.com'>x</a></body></html>",
			"<html><body><img src='data:text/html;base64,PHNjcmlwdD4='></body></html>",
		];
		for (const candidate of bad) {
			await expect(router.write("answer://bad.html", candidate, { cwd: workspace })).rejects.toThrow();
		}
		await expect(
			router.write("answer://oversize.html", `<div>${"x".repeat(2 * 1024 * 1024)}</div>`, { cwd: workspace }),
		).rejects.toThrow(/character limit/);
	});

	it("bounds Markdown size and rejects traversal, subdirectories, and disallowed basenames", async () => {
		const router = InternalUrlRouter.instance();
		await expect(
			router.write("answer://huge.md", "x".repeat(ANSWER_MARKDOWN_MAX_BYTES + 1), { cwd: workspace }),
		).rejects.toThrow(/byte limit/);
		await expect(router.write("answer://empty.md", " \n ", { cwd: workspace })).rejects.toThrow("must not be empty");

		for (const url of [
			"answer://../escape.md",
			"answer://%2E%2E/escape.md",
			"answer://dir/notes.md",
			"answer://notes%2F..%2Fescape.md",
			"answer://Notes.md",
			"answer://notes.txt",
			"answer://under_score.md",
			"answer://.hidden.md",
		]) {
			await expect(router.write(url, "content", { cwd: workspace }), url).rejects.toThrow();
		}
		await expect(router.resolve("answer://../escape.md", { cwd: workspace })).rejects.toThrow("Path traversal");
	});

	it("keeps symlinks from escaping the workspace answer root", async () => {
		if (process.platform === "win32") return;
		const router = InternalUrlRouter.instance();
		const outside = await fs.mkdtemp(path.join(os.tmpdir(), "answer-outside-"));
		try {
			await fs.mkdir(path.join(workspace, ".zeta"), { recursive: true });
			await fs.symlink(outside, answerFile(""));
			await expect(router.write("answer://report.md", "escaped", { cwd: workspace })).rejects.toThrow(
				"escapes answer root",
			);

			await fs.rm(answerFile(""), { recursive: true, force: true });
			await fs.mkdir(answerFile(""), { recursive: true });
			await fs.writeFile(path.join(outside, "secret.md"), "secret");
			await fs.symlink(path.join(outside, "secret.md"), answerFile("linked.md"));
			await expect(router.resolve("answer://linked.md", { cwd: workspace })).rejects.toThrow("escapes answer root");
			await expect(router.write("answer://linked.md", "overwrite", { cwd: workspace })).rejects.toThrow(
				"escapes answer root",
			);
		} finally {
			await removeWithRetries(outside);
		}
	});

	it("requires session workspace, refuses subagent writes, and advertises the html-report skill rule", async () => {
		const router = InternalUrlRouter.instance();
		await expect(router.write("answer://x.md", "hi", {})).rejects.toThrow("workspace");
		await expect(router.resolve("answer://", {})).rejects.toThrow("workspace");

		const subagent = writeSession(1);
		expect(router.writeTier("answer://x.md", "hi", subagent)).toMatchObject({
			policy: "deny",
			reason: expect.stringContaining("Subagents"),
		});
		await expect(router.write("answer://x.md", "hi", { cwd: workspace, session: subagent })).rejects.toThrow(
			"Subagents",
		);
		expect(router.writeTier("answer://x.md", "hi", writeSession(0))).toBe("write");

		const lines = router.describe(host);
		const answerLine = lines.find(line => line.startsWith("answer://"));
		expect(answerLine).toContain("skill://html-report");
		expect(answerLine).toContain(".html");
		expect(answerLine).toContain(".md");
		expect(router.describe({ ...host, subagent: true }).some(line => line.startsWith("answer://"))).toBe(false);
		expect(router.reference().some(line => line.includes("skill://html-report"))).toBe(true);
	});

	it("carries answer metadata through the write tool", async () => {
		const session = writeSession();
		const result = await new WriteTool(session).execute("call", {
			path: "answer://summary.html",
			content: "<!doctype html><html><body><h1>Summary</h1></body></html>",
		});
		const [artifact] = answerArtifactsFromToolDetails(result.details);
		expect(artifact).toMatchObject({
			url: "answer://summary.html",
			format: "html",
			source: "agent",
			path: await fs.realpath(answerFile("summary.html")),
		});
		expect(result.details?.resolvedPath).toBe(artifact?.path);
		expect(await fs.readFile(artifact!.path, "utf8")).toContain(PRESENT_CSP);
	});
});
