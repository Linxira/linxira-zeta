/**
 * `/api/answer*` through the real gateway dispatcher: the list, one file's
 * metadata/content, the sandboxed raw preview, and the rejection of names
 * that try to leave `.zeta/answer/`.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import { TempDir, __resetDirsFromEnvForTests } from "@linxiraos/pi-utils";
import { writeAnswerArtifact } from "../../src/answer/answer-artifact";
import { webGatewayFetch } from "../../src/server/web-gateway";

let directory: TempDir;
let previousAgentDir: string | undefined;

beforeEach(() => {
	previousAgentDir = process.env.ZETA_CODING_AGENT_DIR;
	directory = TempDir.createSync("@pi-answer-gateway-");
	process.env.ZETA_CODING_AGENT_DIR = path.join(directory.path(), "agent");
});

afterEach(() => {
	if (previousAgentDir === undefined) delete process.env.ZETA_CODING_AGENT_DIR;
	else process.env.ZETA_CODING_AGENT_DIR = previousAgentDir;
	__resetDirsFromEnvForTests();
	directory.removeSync();
});

function call(pathname: string, init?: RequestInit): Promise<Response> {
	return webGatewayFetch(new Request(`http://127.0.0.1:43143${pathname}`, init), "127.0.0.1");
}

describe("/api/answer", () => {
	test("lists saved answers and reads Markdown and HTML content", async () => {
		const root = directory.path();
		await writeAnswerArtifact({
			workspaceRoot: root,
			slug: "release-notes",
			format: "markdown",
			content: "# Release notes\n\nShipped.\n",
			source: "agent",
		});
		await writeAnswerArtifact({
			workspaceRoot: root,
			slug: "audit-report",
			format: "html",
			content: "<!doctype html><title>Audit report</title><h1>Audit</h1>",
			source: "agent",
		});

		const listed = await call(`/api/answer?cwd=${encodeURIComponent(root)}`);
		expect(listed.status).toBe(200);
		const listBody = (await listed.json()) as {
			cwd: string;
			answers: Array<{ basename: string; url: string; format: string; title?: string }>;
		};
		expect(listBody.cwd).toBe(path.resolve(root));
		expect(listBody.answers.map(answer => answer.basename).sort()).toEqual([
			"audit-report.html",
			"release-notes.md",
		]);
		expect(listBody.answers.find(answer => answer.basename === "release-notes.md")).toMatchObject({
			url: "answer://release-notes.md",
			format: "markdown",
			title: "Release notes",
		});
		// Absolute paths never leave the gateway.
		expect(JSON.stringify(listBody)).not.toContain(path.join(root, ".zeta", "answer"));

		const markdown = await call(`/api/answer/release-notes.md?cwd=${encodeURIComponent(root)}`);
		expect(markdown.status).toBe(200);
		const markdownBody = (await markdown.json()) as {
			answer: { url: string; format: string; title?: string };
			content: string;
		};
		expect(markdownBody.answer).toMatchObject({
			url: "answer://release-notes.md",
			format: "markdown",
			title: "Release notes",
		});
		expect(markdownBody.content).toContain("Shipped.");

		const html = await call(`/api/answer/audit-report.html?cwd=${encodeURIComponent(root)}`);
		expect(html.status).toBe(200);
		const htmlBody = (await html.json()) as { answer: { title?: string }; content: string };
		expect(htmlBody.answer.title).toBe("Audit report");
		// The HTML writer injects the strict CSP into the stored file.
		expect(htmlBody.content).toContain("Content-Security-Policy");

		const raw = await call(`/api/answer/audit-report.html?cwd=${encodeURIComponent(root)}&raw=1`);
		expect(raw.status).toBe(200);
		expect(raw.headers.get("content-type")).toBe("text/html; charset=utf-8");
		expect(raw.headers.get("x-content-type-options")).toBe("nosniff");
		expect(raw.headers.get("content-security-policy")).toContain("sandbox");
		expect(await raw.text()).toContain("<h1>Audit</h1>");
	});

	test("a traversal, traversal-encoded name, missing file and missing workspace are rejected", async () => {
		const root = directory.path();
		await writeAnswerArtifact({
			workspaceRoot: root,
			slug: "kept",
			format: "markdown",
			content: "# Kept\n",
			source: "agent",
		});

		for (const target of ["..%2Fsecret.md", "..%5Csecret.md", "Upper.md", "notes.txt", ""]) {
			const response = await call(`/api/answer/${target}?cwd=${encodeURIComponent(root)}`);
			expect([400, 404]).toContain(response.status);
		}
		const outside = path.join(root, "secret.md");
		await fs.writeFile(outside, "outside\n", "utf8");
		const traversal = await call(`/api/answer/..%2F..%2Fsecret.md?cwd=${encodeURIComponent(root)}`);
		expect(traversal.status).toBe(400);

		const missing = await call(`/api/answer/absent.md?cwd=${encodeURIComponent(root)}`);
		expect(missing.status).toBe(404);
		expect(await missing.json()).toEqual({ error: "answer not found" });

		const empty = await call(`/api/answer?cwd=${encodeURIComponent(path.join(root, "nope"))}`);
		expect(empty.status).toBe(200);
		const emptyBody = (await empty.json()) as { answers: unknown[] };
		expect(emptyBody.answers).toEqual([]);
	});

	test("only GET is allowed and an oversized artifact is refused", async () => {
		const root = directory.path();
		await writeAnswerArtifact({
			workspaceRoot: root,
			slug: "small",
			format: "markdown",
			content: "# Small\n",
			source: "agent",
		});
		const post = await call(`/api/answer?cwd=${encodeURIComponent(root)}`, { method: "POST" });
		expect(post.status).toBe(405);
		const patchFile = await call(`/api/answer/small.md?cwd=${encodeURIComponent(root)}`, { method: "PATCH" });
		expect(patchFile.status).toBe(405);

		// The answer writer bounds Test content, so inflate past the read limit
		// directly in the store to prove the route refuses rather than buffers it.
		const target = path.join(root, ".zeta", "answer", "oversized.md");
		await fs.writeFile(target, "x".repeat(1024 * 1024 + 1), "utf8");
		const oversized = await call(`/api/answer/oversized.md?cwd=${encodeURIComponent(root)}`);
		expect(oversized.status).toBe(413);
	});
});
