import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { removeWithRetries } from "@linxiraos/pi-utils";
import {
	type AnswerArtifactEvent,
	answerArtifactSummary,
	answerArtifactsFromToolDetails,
	btwAnswerSlug,
	isAnswerArtifactSummary,
	persistBtwAnswerArtifact,
	writeAnswerArtifact,
} from "@linxiraos/zeta/answer/answer-artifact";

let root: string;
let workspace: string;

beforeEach(async () => {
	root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "answer-artifact-")));
	workspace = path.join(root, "repo");
	await fs.mkdir(workspace, { recursive: true });
});

afterEach(async () => {
	await removeWithRetries(root);
});

describe("answer artifacts", () => {
	it("writes atomic workspace metadata with title and question", async () => {
		const artifact = await writeAnswerArtifact({
			workspaceRoot: workspace,
			slug: "launch-review",
			format: "markdown",
			content: "# Review\n\nReady.",
			source: "agent",
			title: "Launch Review",
			question: "Is it ready?",
			createdAt: 1234,
		});
		expect(artifact.url).toBe("answer://launch-review.md");
		expect(artifact.format).toBe("markdown");
		expect(artifact.title).toBe("Launch Review");
		expect(artifact.question).toBe("Is it ready?");
		expect(artifact.createdAt).toBe(1234);
		expect(artifact.size).toBe(Buffer.byteLength("# Review\n\nReady.", "utf8"));
		expect(artifact.path).toBe(await fs.realpath(path.join(workspace, ".zeta", "answer", "launch-review.md")));
		expect(path.relative(workspace, artifact.path).startsWith("..")).toBe(false);
		expect(await fs.readFile(artifact.path, "utf8")).toBe("# Review\n\nReady.");
	});

	it("persists completed BTW answers under the workspace, deterministically and without duplicates", async () => {
		const artifactsDir = path.join(root, "artifacts");
		await fs.mkdir(artifactsDir, { recursive: true });
		const events: AnswerArtifactEvent[] = [];
		const base = {
			workspaceRoot: workspace,
			topicId: "topic-ABC_123",
			question: "Why is the sky blue?",
			title: "/why",
			onAnswerArtifact: (event: AnswerArtifactEvent) => events.push(event),
		};

		const first = await persistBtwAnswerArtifact({ ...base, turnIndex: 0, answer: "Rayleigh scattering." });
		expect(first).toMatchObject({
			url: `answer://${btwAnswerSlug("topic-ABC_123", 0)}.md`,
			format: "markdown",
			source: "btw",
			title: "/why",
			question: "Why is the sky blue?",
			path: await fs.realpath(path.join(workspace, ".zeta", "answer", `${btwAnswerSlug("topic-ABC_123", 0)}.md`)),
		});
		expect(first?.path.startsWith(workspace)).toBe(true);
		expect(first?.path.startsWith(artifactsDir)).toBe(false);
		expect(await fs.readdir(path.join(workspace, ".zeta", "answer"))).toHaveLength(1);
		expect(events).toHaveLength(1);
		expect(events[0]).toEqual({ type: "answer_artifact", artifact: first! });

		// Repeating the same turn (resume/rebuild/retry) overwrites in place: still one file.
		const repeated = await persistBtwAnswerArtifact({ ...base, turnIndex: 0, answer: "Updated answer." });
		expect(repeated?.path).toBe(first?.path);
		expect(await fs.readdir(path.join(workspace, ".zeta", "answer"))).toHaveLength(1);
		expect(await fs.readFile(first!.path, "utf8")).toBe("Updated answer.");

		// A follow-up turn gets its own deterministic file.
		const followUp = await persistBtwAnswerArtifact({ ...base, turnIndex: 1, answer: "Follow-up answer." });
		expect(followUp?.path).not.toBe(first?.path);
		expect(followUp?.url).toBe(`answer://${btwAnswerSlug("topic-ABC_123", 1)}.md`);
		expect(await fs.readdir(path.join(workspace, ".zeta", "answer"))).toHaveLength(2);

		// Blank answers never produce a file or event.
		expect(await persistBtwAnswerArtifact({ ...base, turnIndex: 2, answer: " \n " })).toBeUndefined();
		expect(await fs.readdir(path.join(workspace, ".zeta", "answer"))).toHaveLength(2);
	});

	it("projects an artifact to a path-free summary for wire and Pages payloads", () => {
		const artifact = {
			url: "answer://x.md",
			path: path.join(workspace, ".zeta", "answer", "x.md"),
			format: "markdown" as const,
			source: "btw" as const,
			title: "Side answer",
			question: "Why?",
			createdAt: 7,
			size: 12,
			csp: undefined,
		};
		expect(answerArtifactSummary(artifact)).toEqual({
			url: "answer://x.md",
			format: "markdown",
			source: "btw",
			title: "Side answer",
			question: "Why?",
			createdAt: 7,
			size: 12,
		});
		const summary = answerArtifactSummary(artifact);
		expect("path" in summary).toBe(false);
		expect(isAnswerArtifactSummary(summary)).toBe(true);
		expect(isAnswerArtifactSummary(artifact)).toBe(true);
		expect(isAnswerArtifactSummary({ ...summary, url: "local://x.md" })).toBe(false);
		expect(isAnswerArtifactSummary({ ...summary, format: "pdf" })).toBe(false);
		expect(isAnswerArtifactSummary({ ...summary, path: "/tmp/x" })).toBe(true);
	});

	it("extracts answer artifacts from tool details and ignores malformed entries", () => {
		const artifact = {
			url: "answer://x.md",
			path: path.join(workspace, ".zeta", "answer", "x.md"),
			format: "markdown" as const,
			source: "agent" as const,
			createdAt: 1,
			size: 3,
		};
		expect(answerArtifactsFromToolDetails({ answer: artifact })).toEqual([artifact]);
		expect(answerArtifactsFromToolDetails({ answers: [artifact, artifact] })).toEqual([artifact]);
		expect(answerArtifactsFromToolDetails({ answer: { url: "local://x.md", path: "relative" } })).toEqual([]);
		expect(answerArtifactsFromToolDetails(undefined)).toEqual([]);
	});
});
