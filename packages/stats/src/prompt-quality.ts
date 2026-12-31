/**
 * The prompt-quality contract: which persisted user prompts Stats scores, the
 * version of the question rubric that produced a cached verdict, and how a
 * prompt's role in its conversation is classified.
 *
 * Ingestion, the judge cache, and the dashboard all read this module, so a
 * rubric change or a user-prompt extraction change is one explicit version
 * bump instead of an implicit difference between two code paths. See
 * {@link USER_PROMPT_SCHEMA_VERSION} for the text contract and
 * {@link JUDGE_RUBRIC_VERSION} for the scoring contract.
 */
import { USER_PROMPT_SCHEMA_VERSION } from "@linxiraos/pi-ai";
import type { PromptQualityBand } from "./shared-types";
import type { PromptTurnKind } from "./types";
import questionFile from "./prompts/judge/frustration.json" with { type: "json" };

export { USER_PROMPT_SCHEMA_VERSION };

/**
 * Version of the judge rubric — the questions and their level meanings in
 * `prompts/judge/frustration.json`, plus the score mapping in `frustration.ts`.
 * A cached verdict counts only for the version that produced it: bump this
 * (and {@link JUDGE_RUBRIC_FINGERPRINT}) whenever the wording, level
 * semantics, or score mapping change, and the next judge run rescores exactly
 * the prose whose verdict is now stale.
 */
export const JUDGE_RUBRIC_VERSION = 1;

/**
 * Fingerprint of the rubric file the version above describes. Editing the
 * questions without bumping both fails `prompt-quality.test.ts`, which is the
 * point: silently changing what a cached number means is worse than a
 * deliberate rescore.
 */
export const JUDGE_RUBRIC_FINGERPRINT = "8cbfa7104b9f74c0";

/** Fingerprint of the bundled rubric file, in the form {@link JUDGE_RUBRIC_FINGERPRINT} stores. */
export function judgeRubricFingerprint(): string {
	return Bun.hash(JSON.stringify(questionFile)).toString(16);
}

/**
 * Whether the stored behavior signals mark a prompt as a correction of the
 * previous ask: corrective negation, a repetition of the same request, or
 * second-person blame. Same rule the dashboard uses for its regex fallback,
 * so the two stay one definition.
 */
export function isCorrectivePrompt(signals: { negation: number; repetition: number; blame: number }): boolean {
	return signals.negation + signals.repetition + signals.blame > 0;
}

/**
 * A prompt's role in its conversation. The first judgeable free-form prompt of
 * a conversation is its intent; anything after it is a follow-up, split into
 * corrections (the previous ask missed) and other follow-ups. A continuation
 * segment holds only the post-compaction tail, so its first prompt is a
 * follow-up even when no earlier prompt was ingested from that file.
 *
 * Follow-ups are scored on their own text (the judge sees no conversation),
 * which is why the dashboard reports them apart from first intents instead of
 * folding short "no, the other file" corrections into the same mean.
 */
export function classifyPromptTurnKind(input: {
	/** Free-form prompts with judgeable prose already ingested from this file. */
	proseOrdinal: number;
	/** The file continues another segment and holds only a tail of the conversation. */
	continuation: boolean;
	corrective: boolean;
}): PromptTurnKind {
	if (input.proseOrdinal === 0 && !input.continuation) return "intent";
	return input.corrective ? "correction" : "followup";
}

/** Two-sided 95% normal quantile for {@link promptQualityBand}. */
const QUALITY_CI_Z = 1.96;

/**
 * 95% confidence half-width of a judged mean from the sample mean and mean of
 * squares. Null below two samples: one judged prompt has no spread to
 * estimate, and reporting ±0 would claim a precision the data does not carry.
 */
export function promptQualityMargin(judged: number, mean: number | null, squareMean: number | null): number | null {
	if (judged < 2 || mean === null) return null;
	const variance = Math.max(0, (squareMean ?? mean * mean) - mean * mean);
	return (QUALITY_CI_Z * Math.sqrt(variance)) / Math.sqrt(judged);
}

/**
 * One prompt-quality slice: its judged mean, the share of messages it covers,
 * and the 95% band around the mean. DB rows and merged identities both build
 * their bands here, so the dashboard and the API cannot disagree about what a
 * number covers.
 */
export function promptQualityBand(input: {
	messages: number;
	judged: number;
	mean: number | null;
	squareMean: number | null;
}): PromptQualityBand {
	const margin = promptQualityMargin(input.judged, input.mean, input.squareMean);
	return {
		messages: input.messages,
		judged: input.judged,
		coverage: input.messages > 0 ? input.judged / input.messages : 0,
		mean: input.mean,
		margin,
		low: input.mean === null || margin === null ? null : Math.max(0, input.mean - margin),
		high: input.mean === null || margin === null ? null : Math.min(3, input.mean + margin),
	};
}
