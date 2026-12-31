/**
 * `btw.changed` snapshot validation: the optional path-free answer artifact is
 * accepted only in its documented shape, and unknown fields still fail closed.
 */
import { describe, expect, test } from "bun:test";
import type { AnswerArtifactSummary } from "../../src/answer/answer-artifact";
import { ContractValidationError } from "../../src/server/pages-host/protocol/contract-error";
import { parseBtwSnapshot } from "../../src/server/pages-host/protocol/btw-validation";

const ARTIFACT = {
	url: "answer://btw-why-is-the-sky-blue-1a2b3c4d.md",
	format: "markdown",
	source: "btw",
	title: "/why",
	question: "Why is the sky blue?",
	createdAt: 1_700_000_000_000,
	size: 21,
} satisfies AnswerArtifactSummary;

function snapshot(extra: Record<string, unknown> = {}): unknown {
	return {
		ephemeralId: "btw-1",
		status: "completed",
		text: "Rayleigh scattering.",
		topicId: "topic-1",
		question: "Why is the sky blue?",
		turnIndex: 0,
		...extra,
	};
}

describe("parseBtwSnapshot answer artifacts", () => {
	test("accepts a completed answer's path-free artifact", () => {
		const parsed = parseBtwSnapshot(snapshot({ answerArtifact: ARTIFACT }));
		expect(parsed.answerArtifact).toEqual(ARTIFACT);
	});

	test("accepts snapshots without an artifact", () => {
		expect(parseBtwSnapshot(snapshot()).answerArtifact).toBeUndefined();
	});

	test("rejects a URL that is not answer:// and malformed fields", () => {
		for (const broken of [
			{ ...ARTIFACT, url: "local://btw.md" },
			{ ...ARTIFACT, format: "pdf" },
			{ ...ARTIFACT, source: "user" },
			{ ...ARTIFACT, createdAt: -1 },
			{ ...ARTIFACT, size: 1.5 },
			{ ...ARTIFACT, title: 7 },
			{ ...ARTIFACT, question: "x".repeat(65537) },
		]) {
			expect(() => parseBtwSnapshot(snapshot({ answerArtifact: broken }))).toThrow(ContractValidationError);
		}
	});

	test("rejects an unknown artifact field and an absolute path", () => {
		expect(() =>
			parseBtwSnapshot(snapshot({ answerArtifact: { ...ARTIFACT, path: "/workspace/.zeta/answer/btw.md" } })),
		).toThrow(ContractValidationError);
		expect(() => parseBtwSnapshot(snapshot({ answerArtifact: null }))).toThrow(ContractValidationError);
	});
});
