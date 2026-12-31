import { afterEach, describe, expect, it } from "bun:test";
import {
	getPendingFrustrationProse,
	getPendingFrustrationTotals,
	initDb,
	insertUserMessageStats,
	upsertFrustrationVerdicts,
} from "@linxiraos/pi-stats/db";
import { getFrustrationDashboardStats, setStatsJudgeProvider } from "@linxiraos/pi-stats/frustration";
import {
	JUDGE_RUBRIC_FINGERPRINT,
	JUDGE_RUBRIC_VERSION,
	judgeRubricFingerprint,
	USER_PROMPT_SCHEMA_VERSION,
} from "@linxiraos/pi-stats/prompt-quality";
import type { PromptTurnKind, UserMessageStats } from "@linxiraos/pi-stats/types";
import { installStatsTestIsolation } from "./helpers/temp-agent";

installStatsTestIsolation("@pi-stats-prompt-quality-");

afterEach(() => {
	setStatsJudgeProvider(undefined);
});

let entrySeq = 0;

function userMessage(prose: string, turnKind: PromptTurnKind, timestamp = Date.now()): UserMessageStats {
	return {
		sessionFile: "/tmp/prompt-quality.jsonl",
		entryId: `entry-${++entrySeq}`,
		folder: "/tmp/project",
		timestamp,
		model: "gpt-5.4",
		provider: "openai",
		chars: prose.length,
		words: prose.split(/\s+/).length,
		yelling: 0,
		profanity: 0,
		anguish: 0,
		negation: 0,
		repetition: 0,
		blame: 0,
		emphasis: 0,
		unsupportedScript: 0,
		prose,
		proseHash: prose ? Bun.hash(prose).toString(16) : "",
		turnKind,
		promptSchemaVersion: USER_PROMPT_SCHEMA_VERSION,
	};
}

function verdict(prose: string, quality: number, rubricVersion = JUDGE_RUBRIC_VERSION, judgedAt = Date.now()): void {
	upsertFrustrationVerdicts([
		{
			proseHash: Bun.hash(prose).toString(16),
			pAnnoyed: 0,
			pAngry: 0,
			target: "none",
			quality,
			qualityGoal: quality,
			qualityContext: quality,
			qualityConstraints: quality,
			qualityVerifiability: quality,
			qualityAction: quality,
			rubricVersion,
			judge: "test/judge",
			judgedAt,
		},
	]);
}

describe("prompt-quality versions", () => {
	it("pins the bundled rubric file to its fingerprint and version", () => {
		// Editing the questions without bumping the version fails here on
		// purpose: a cached number must never silently change meaning.
		expect(judgeRubricFingerprint()).toBe(JUDGE_RUBRIC_FINGERPRINT);
		expect(JUDGE_RUBRIC_VERSION).toBe(1);
		expect(USER_PROMPT_SCHEMA_VERSION).toBe(2);
	});

	it("counts only verdicts from the current rubric and keeps a stale one cached", async () => {
		await initDb();
		insertUserMessageStats([userMessage("alpha", "intent"), userMessage("beta", "followup")]);
		verdict("alpha", 2);
		verdict("beta", 3, JUDGE_RUBRIC_VERSION - 1);

		const stats = await getFrustrationDashboardStats("all");
		expect(stats.overall.judged).toBe(1);
		expect(stats.overall.qualityJudged).toBe(1);
		expect(stats.overall.qualityMean).toBe(2);
		expect(stats.overall.qualityCoverage).toBe(0.5);

		// The stale verdict is still the cache's answer for that prose; the next
		// judge run replaces it, and until then the prose is pending.
		expect(getPendingFrustrationProse(null).map(item => item.prose)).toEqual(["beta"]);
		expect(getPendingFrustrationTotals(null)).toMatchObject({ messages: 1 });
		const db = await initDb();
		expect(
			db
				.query("SELECT rubric_version FROM frustration_verdicts WHERE prose_hash = ?")
				.get(Bun.hash("beta").toString(16)),
		).toEqual({
			rubric_version: JUDGE_RUBRIC_VERSION - 1,
		});

		// Re-judging the stale prose makes it count without disturbing the other.
		verdict("beta", 3);
		const rescored = await getFrustrationDashboardStats("all");
		expect(rescored.overall.qualityJudged).toBe(2);
		expect(rescored.overall.qualityMean).toBe(2.5);
		expect(getPendingFrustrationProse(null)).toEqual([]);
	});

	it("preserves a verdict for unchanged prose and rescoring exactly the changed text", async () => {
		await initDb();
		const original = userMessage("please fix the build", "intent");
		insertUserMessageStats([original]);
		const judgedAt = Date.now() - 60_000;
		verdict("please fix the build", 2, JUDGE_RUBRIC_VERSION, judgedAt);

		// A second prompt with the same prose shares the cached verdict.
		insertUserMessageStats([userMessage("please fix the build", "followup")]);
		expect((await getFrustrationDashboardStats("all")).overall.qualityJudged).toBe(2);
		expect(getPendingFrustrationProse(null)).toEqual([]);

		// A re-parse replaces the row (the ingest replace path); the text changed,
		// so its hash changes and only that prose is pending. The old verdict is
		// still stored: nothing wipes the cache.
		const db = await initDb();
		db.query("DELETE FROM user_messages WHERE entry_id = ?").run(original.entryId);
		insertUserMessageStats([
			{
				...original,
				prose: "please fix the build now",
				proseHash: Bun.hash("please fix the build now").toString(16),
			},
		]);

		expect(getPendingFrustrationProse(null).map(item => item.prose)).toEqual(["please fix the build now"]);
		const stats = await getFrustrationDashboardStats("all");
		expect(stats.overall.messages).toBe(2);
		expect(stats.overall.qualityJudged).toBe(1);
		expect(db.query("SELECT COUNT(*) AS rows FROM frustration_verdicts").get()).toEqual({ rows: 1 });
	});
});

describe("prompt-quality coverage and role split", () => {
	it("reports coverage and a 95% band instead of a bare mean", async () => {
		await initDb();
		insertUserMessageStats([
			userMessage("intent one", "intent"),
			userMessage("intent two", "intent"),
			userMessage("no, the other file", "correction"),
			userMessage("also the tests", "followup"),
		]);
		verdict("intent one", 1);
		verdict("intent two", 3);

		const { promptQuality } = await getFrustrationDashboardStats("all");
		expect(promptQuality.version).toEqual({
			rubric: JUDGE_RUBRIC_VERSION,
			transcript: USER_PROMPT_SCHEMA_VERSION,
		});
		// Mean 2 over 1 and 3: variance 1, margin 1.96 / √2.
		expect(promptQuality.overall).toMatchObject({ messages: 4, judged: 2, coverage: 0.5, mean: 2 });
		expect(promptQuality.overall.margin).toBeCloseTo(1.3859, 3);
		expect(promptQuality.overall.low).toBeCloseTo(0.6141, 3);
		expect(promptQuality.overall.high).toBe(3);
		expect(promptQuality.firstIntent).toMatchObject({ messages: 2, judged: 2, coverage: 1, mean: 2 });
		expect(promptQuality.corrections).toMatchObject({ messages: 1, judged: 0, coverage: 0, mean: null });
		expect(promptQuality.followUps).toMatchObject({ messages: 1, judged: 0, coverage: 0, mean: null });
		// One judged prompt has no spread to estimate; the band stays absent.
		expect(promptQuality.corrections.margin).toBeNull();
	});

	it("rebuilds an exact band after merging model aliases", async () => {
		await initDb();
		const alpha = userMessage("alpha", "intent");
		const beta = userMessage("beta", "intent");
		insertUserMessageStats([
			{ ...alpha, model: "claude-opus-4-6", provider: "anthropic" },
			{ ...beta, model: "claude-opus-4.6", provider: "anthropic" },
		]);
		verdict("alpha", 1);
		verdict("beta", 3);

		const { byModel } = await getFrustrationDashboardStats("all");
		expect(byModel).toHaveLength(1);
		expect(byModel[0]).toMatchObject({ qualityJudged: 2, qualityMean: 2, qualityCoverage: 1 });
		expect(byModel[0]!.qualityMargin).toBeCloseTo(1.3859, 3);
		expect(byModel[0]!.qualityLow).toBeCloseTo(0.6141, 3);
		expect(byModel[0]!.qualityHigh).toBe(3);
	});
});
