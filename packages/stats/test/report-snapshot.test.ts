import { describe, expect, it } from "bun:test";
import { USER_PROMPT_SCHEMA_VERSION } from "@linxiraos/pi-ai";
import {
	initDb,
	insertMessageStats,
	insertToolCalls,
	insertUserMessageStats,
	type FrustrationVerdict,
	upsertFrustrationVerdicts,
} from "@linxiraos/pi-stats/db";
import {
	buildReportSnapshot,
	REPORT_SNAPSHOT_SCHEMA_VERSION,
	REPORT_TEMPLATES,
	REPORT_TOP_N,
	renderReportMarkdown,
	resolveReportPeriod,
	type ReportPeriodKind,
	type ReportSnapshot,
} from "@linxiraos/pi-stats/report-snapshot";
// Namespace import: the privacy test inspects the public export surface itself.
import * as reportSnapshotModule from "@linxiraos/pi-stats/report-snapshot";
import { handleApi } from "@linxiraos/pi-stats/server";
import {
	getOverallStats,
	getStatsByModel,
	getToolStats,
	getWindowStats,
	getWindowStatsByModel,
	getWindowToolStats,
	refreshRollups,
} from "@linxiraos/pi-stats/rollup";
import type { MessageStats, ToolCallStats, UserMessageStats } from "@linxiraos/pi-stats/types";
import { installStatsTestIsolation } from "./helpers/temp-agent";

installStatsTestIsolation("@pi-stats-report-");

const HOUR = 60 * 60 * 1000;
/** Thursday 2026-12-31 noon local: the day, the ISO week and the month all end on the next day. */
const NOON = new Date(2026, 11, 31, 12, 0, 0, 0).getTime();

function message(entryId: string, timestamp: number, over: Partial<MessageStats> = {}): MessageStats {
	return {
		sessionFile: `/tmp/${entryId}.jsonl`,
		entryId,
		folder: "/work/a",
		model: "model-x",
		provider: "prov",
		api: "openai-responses",
		timestamp,
		duration: 2000,
		ttft: 300,
		stopReason: "stop",
		errorMessage: null,
		usage: {
			input: 100,
			output: 40,
			cacheRead: 60,
			cacheWrite: 0,
			totalTokens: 200,
			cost: { input: 0.01, output: 0.02, cacheRead: 0.001, cacheWrite: 0, total: 0.031 },
		},
		agentType: "main",
		...over,
	};
}

function toolCall(entryId: string, timestamp: number, toolName: string): ToolCallStats {
	return {
		sessionFile: `/tmp/${entryId}.jsonl`,
		entryId,
		toolCallId: `${entryId}-${toolName}`,
		folder: "/work/a",
		toolName,
		model: "model-x",
		provider: "prov",
		timestamp,
		agentType: "main",
		callsInTurn: 1,
		argsChars: 10,
	};
}

function userMessage(entryId: string, timestamp: number, prose: string): UserMessageStats {
	return {
		sessionFile: `/tmp/${entryId}.jsonl`,
		entryId,
		folder: "/work/a",
		timestamp,
		model: "model-x",
		provider: "prov",
		chars: prose.length,
		words: prose.split(" ").length,
		yelling: 0,
		profanity: 0,
		anguish: 0,
		negation: 0,
		repetition: 0,
		blame: 0,
		emphasis: 0,
		unsupportedScript: 0,
		prose,
		proseHash: `hash-${entryId}`,
		turnKind: "intent",
		promptSchemaVersion: USER_PROMPT_SCHEMA_VERSION,
	};
}

function verdict(proseHash: string, quality: number): FrustrationVerdict {
	return {
		proseHash,
		pAnnoyed: 0.1,
		pAngry: 0.1,
		target: "none",
		quality,
		qualityGoal: quality,
		qualityContext: quality,
		qualityConstraints: quality,
		qualityVerifiability: quality,
		qualityAction: quality,
		judge: "test/judge",
		judgedAt: NOON,
	};
}

describe("report periods", () => {
	it("resolves half-open local calendar windows", () => {
		const daily = resolveReportPeriod("daily", NOON);
		expect(daily).toEqual({
			kind: "daily",
			start: new Date(2026, 11, 31).getTime(),
			end: new Date(2027, 0, 1).getTime(),
			label: "2026-12-31",
		});

		const weekly = resolveReportPeriod("weekly", NOON);
		expect(weekly).toEqual({
			kind: "weekly",
			start: new Date(2026, 11, 28).getTime(),
			end: new Date(2027, 0, 4).getTime(),
			label: "2026-12-28..2027-01-03",
		});
		// Weeks start on Monday in every timezone, not on the locale's first day.
		expect(new Date(weekly.start).getDay()).toBe(1);

		const monthly = resolveReportPeriod("monthly", NOON);
		expect(monthly).toEqual({
			kind: "monthly",
			start: new Date(2026, 11, 1).getTime(),
			end: new Date(2027, 0, 1).getTime(),
			label: "2026-12",
		});

		// The instant stays inside its own period at both edges.
		for (const period of [daily, weekly, monthly]) {
			expect(period.start).toBeLessThanOrEqual(NOON);
			expect(period.end).toBeGreaterThan(NOON);
		}
	});

	it("labels periods across year and month boundaries", () => {
		const sunday = new Date(2026, 11, 27, 23, 30).getTime();
		expect(resolveReportPeriod("weekly", sunday).label).toBe("2026-12-21..2026-12-27");

		const newYear = new Date(2027, 0, 1, 0, 0).getTime();
		expect(resolveReportPeriod("weekly", newYear).label).toBe("2026-12-28..2027-01-03");
		expect(resolveReportPeriod("monthly", newYear).label).toBe("2027-01");
	});

	it("rejects a non-finite instant and an unknown kind", () => {
		expect(() => resolveReportPeriod("daily", Number.NaN)).toThrow(RangeError);
		expect(() => resolveReportPeriod("quarterly" as ReportPeriodKind, NOON)).toThrow(RangeError);
	});
});

describe("report snapshots", () => {
	it("counts only rows inside the half-open period", async () => {
		await initDb();
		const day = resolveReportPeriod("daily", NOON);
		insertMessageStats([
			message("before", day.start - 1),
			message("at-start", day.start),
			message("at-end-minus-1", day.end - 1),
			message("at-end", day.end),
			message("week-end", new Date(2027, 0, 4).getTime()),
		]);

		const daily = await buildReportSnapshot({ kind: "daily", now: NOON });
		expect(daily.totals).toMatchObject({
			requests: 2,
			failedRequests: 0,
			errorRate: 0,
			inputTokens: 200,
			outputTokens: 80,
			cacheReadTokens: 120,
			cacheWriteTokens: 0,
			totalTokens: 400,
			cacheRate: 60 / 160,
		});
		expect(daily.totals.totalCost).toBeCloseTo(0.062, 8);
		expect(daily.period).toEqual(day);

		// The same rows fall into the wider periods by their own boundaries:
		// the week also holds Jan 1, and excludes its own end (Mon Jan 4).
		expect((await buildReportSnapshot({ kind: "weekly", now: NOON })).totals.requests).toBe(4);
		expect((await buildReportSnapshot({ kind: "monthly", now: NOON })).totals.requests).toBe(3);
	});

	it("agrees with the dashboard range read over the same rows", async () => {
		await initDb();
		const day = resolveReportPeriod("daily", NOON);
		const cutoff = day.start + 6 * HOUR;
		insertMessageStats([
			message("early", day.start + HOUR),
			message("late", day.start + 8 * HOUR, {
				model: "model-y",
				stopReason: "error",
				duration: null,
				ttft: null,
			}),
		]);
		insertToolCalls([toolCall("early", day.start + HOUR, "grep"), toolCall("late", day.start + 8 * HOUR, "read")]);
		await refreshRollups();

		const window = { from: cutoff, to: day.end };
		expect(getWindowStats(window)).toEqual(getOverallStats(cutoff));
		expect(getWindowStatsByModel(window)).toEqual(getStatsByModel(cutoff));
		expect(getWindowToolStats(window)).toEqual(getToolStats(cutoff));
	});

	it("renders a zeroed artifact for a period with no rows", async () => {
		await initDb();
		const snapshot = await buildReportSnapshot({ kind: "monthly", now: new Date(2020, 0, 15).getTime() });

		expect(snapshot.id).toBe("monthly:2020-01");
		expect(snapshot.totals).toEqual({
			requests: 0,
			failedRequests: 0,
			errorRate: 0,
			inputTokens: 0,
			outputTokens: 0,
			cacheReadTokens: 0,
			cacheWriteTokens: 0,
			totalTokens: 0,
			cacheRate: 0,
			totalCost: 0,
			unpricedRequests: 0,
		});
		expect(snapshot.models).toEqual([]);
		expect(snapshot.modelCount).toBe(0);
		expect(snapshot.projects).toEqual([]);
		expect(snapshot.projectCount).toBe(0);
		expect(snapshot.tools).toEqual([]);
		expect(snapshot.toolCount).toBe(0);
		expect(snapshot.promptQuality).toEqual({
			messages: 0,
			judged: 0,
			mean: null,
			goalMean: null,
			contextMean: null,
			constraintsMean: null,
			verifiabilityMean: null,
			actionMean: null,
		});
		expect(snapshot.markdown).toContain(REPORT_TEMPLATES.emptyPeriod);
		expect(snapshot.markdown).toContain(REPORT_TEMPLATES.qualityEmpty);
		expect(JSON.stringify(snapshot)).not.toContain("NaN");
	});

	it("keeps the artifact shape stable", async () => {
		await initDb();
		insertMessageStats([message("a", NOON)]);
		const snapshot = await buildReportSnapshot({ kind: "daily", now: NOON });

		expect(Object.keys(snapshot)).toEqual([
			"schemaVersion",
			"id",
			"period",
			"generatedAt",
			"visibility",
			"source",
			"totals",
			"models",
			"modelCount",
			"projects",
			"projectCount",
			"tools",
			"toolCount",
			"promptQuality",
			"markdown",
		]);
		expect(snapshot.schemaVersion).toBe(REPORT_SNAPSHOT_SCHEMA_VERSION);
		expect(snapshot.id).toBe("daily:2026-12-31");
		expect(snapshot.generatedAt).toBe(NOON);
		expect(Object.keys(snapshot.models[0]!)).toEqual([
			"model",
			"provider",
			"requests",
			"totalTokens",
			"totalCost",
			"unpricedRequests",
		]);
		expect(JSON.parse(JSON.stringify(snapshot))).toEqual(snapshot);
	});

	it("renders the same markdown for the same rows", async () => {
		await initDb();
		insertMessageStats([message("a", NOON), message("b", NOON, { folder: "/work/b", model: "model-y" })]);
		insertToolCalls([toolCall("a", NOON, "grep"), toolCall("b", NOON, "read")]);

		const first = await buildReportSnapshot({ kind: "daily", now: NOON });
		const second = await buildReportSnapshot({ kind: "daily", now: NOON });
		expect(second).toEqual(first);

		const { markdown, ...document } = first;
		expect(renderReportMarkdown(document)).toBe(markdown);
		expect(markdown.startsWith("# Daily report — 2026-12-31")).toBe(true);
		expect(markdown).toContain("| grep | 1 | 0 |");
		expect(markdown).toContain("| read | 1 | 0 |");
	});

	it("caps breakdowns at the busiest rows and keeps a deterministic order", async () => {
		await initDb();
		const day = resolveReportPeriod("daily", NOON);
		const rows: MessageStats[] = [];
		for (let index = 0; index < REPORT_TOP_N + 2; index++) {
			for (let call = 0; call <= index; call++) {
				rows.push(message(`m-${index}-${call}`, day.start + call, { model: `model-${index}` }));
			}
		}
		insertMessageStats(rows);
		insertToolCalls(
			Array.from({ length: REPORT_TOP_N + 1 }, (_, index) =>
				toolCall("tools", day.start + index, `tool-${REPORT_TOP_N - index}`),
			),
		);

		const snapshot = await buildReportSnapshot({ kind: "daily", now: NOON });
		expect(snapshot.modelCount).toBe(REPORT_TOP_N + 2);
		expect(snapshot.projects.map(project => project.folder)).toEqual(["/work/a"]);
		expect(snapshot.models.map(model => model.model)).toEqual([
			`model-${REPORT_TOP_N + 1}`,
			`model-${REPORT_TOP_N}`,
			`model-${REPORT_TOP_N - 1}`,
			`model-${REPORT_TOP_N - 2}`,
			`model-${REPORT_TOP_N - 3}`,
		]);
		expect(snapshot.tools.map(tool => tool.tool)).toEqual(["tool-0", "tool-1", "tool-2", "tool-3", "tool-4"]);
		expect(snapshot.toolCount).toBe(REPORT_TOP_N + 1);
		expect(snapshot.markdown).toContain("_Showing the 5 busiest of 7._");
	});

	it("bounds prompt-quality aggregates to the period", async () => {
		await initDb();
		const week = resolveReportPeriod("weekly", NOON);
		insertUserMessageStats([
			userMessage("q-in-1", week.start + HOUR, "add the missing tests"),
			userMessage("q-in-2", week.end - HOUR, "fix the failing rollup"),
			userMessage("q-out", week.start - HOUR, "an old prompt"),
		]);
		upsertFrustrationVerdicts([verdict("hash-q-in-1", 3), verdict("hash-q-in-2", 1), verdict("hash-q-out", 0.5)]);

		const snapshot = await buildReportSnapshot({ kind: "weekly", now: NOON });
		expect(snapshot.promptQuality).toMatchObject({ messages: 2, judged: 2, mean: 2 });
		expect(snapshot.promptQuality.goalMean).toBe(2);
		expect(snapshot.markdown).toContain("Mean quality: 2.00 / 3");
	});

	it("stays private, exposes no leader-facing export, and leaks no raw rows", async () => {
		expect(Object.keys(reportSnapshotModule).filter(name => /leader|cooperation|share/i.test(name))).toEqual([]);

		await initDb();
		const day = resolveReportPeriod("daily", NOON);
		insertMessageStats([message("a", NOON)]);
		insertUserMessageStats([userMessage("u", day.start + HOUR, "secret prompt prose")]);

		const snapshot = await buildReportSnapshot({ kind: "daily", now: NOON });
		expect(snapshot.visibility).toBe("private");
		expect(snapshot.source).toBe("local-stats-db");
		expect(snapshot.markdown).toContain("never reported upward");
		expect(snapshot.markdown).toContain("Prompt quality");
		const serialized = JSON.stringify(snapshot);
		expect(serialized).not.toContain("secret prompt prose");
		expect(serialized).not.toContain("/tmp/");
	});

	it("never calls a model or the network", async () => {
		await initDb();
		insertMessageStats([message("a", NOON)]);

		const originalFetch = globalThis.fetch;
		const calls: unknown[] = [];
		globalThis.fetch = ((...args: Parameters<typeof fetch>) => {
			calls.push(args);
			return Promise.reject(new Error("network disabled in this test"));
		}) as typeof fetch;
		try {
			const snapshot = await buildReportSnapshot({ kind: "daily", now: NOON });
			expect(snapshot.totals.requests).toBe(1);
		} finally {
			globalThis.fetch = originalFetch;
		}
		expect(calls).toEqual([]);

		// The builder's own source cannot reach a model client or the network.
		const source = await Bun.file(new URL("../src/report-snapshot.ts", import.meta.url)).text();
		expect(source).not.toMatch(/@linxiraos\/pi-ai/);
		expect(source).not.toMatch(/\bfetch\s*\(/);
	});

	it("serves the private artifact locally and rejects unknown periods", async () => {
		await initDb();
		insertMessageStats([message("a", NOON)]);

		const response = await handleApi(new Request(`http://stats.test/api/stats/report?period=daily&at=${NOON}`));
		expect(response.status).toBe(200);
		const artifact = (await response.json()) as ReportSnapshot;
		expect(artifact).toMatchObject({
			schemaVersion: REPORT_SNAPSHOT_SCHEMA_VERSION,
			id: "daily:2026-12-31",
			visibility: "private",
			period: { kind: "daily" },
		});
		expect(artifact.totals.requests).toBe(1);
		expect(artifact.markdown).toContain("# Daily report");

		expect((await handleApi(new Request("http://stats.test/api/stats/report?period=quarterly"))).status).toBe(400);
		expect((await handleApi(new Request("http://stats.test/api/stats/report?at=nope"))).status).toBe(400);
	});
});
