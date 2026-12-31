/**
 * Personal report snapshots: a deterministic, template-rendered projection of
 * the existing stats read models for one local calendar period.
 *
 * Zero-token by construction: the builder reads the profile's `stats.db`
 * through the same rollup/frustration read path the dashboard uses and fills
 * fixed templates. No model runs, no network call is made and no ingest is
 * started — this module never writes.
 *
 * Privacy: a snapshot is built from the active profile's own database and is
 * always `visibility: "private"`. Personal reports never report upward, so
 * there is no shared/cooperation variant here; the cooperation layer that
 * would share bounded aggregates (with explicit scope, redaction, retention
 * and audit) is a separate, later data plane and does not read this type.
 */

import { getFrustrationOverall, initDb } from "./db";
import {
	type ClosedWindow,
	getWindowStats,
	getWindowStatsByFolder,
	getWindowStatsByModel,
	getWindowToolStats,
} from "./rollup";
import type { AggregatedStats, FolderStats, ModelStats, ToolUsageStats } from "./shared-types";

/** Version of the artifact shape; consumers pin it and reject unknown versions. */
export const REPORT_SNAPSHOT_SCHEMA_VERSION = 1;

/** Rows per breakdown array. The `*Count` fields carry the whole-period totals. */
export const REPORT_TOP_N = 5;

/** Report periods this layer generates. Quarterly/yearly wait for a consumer. */
export type ReportPeriodKind = "daily" | "weekly" | "monthly";

/** A local-calendar period, half-open: `[start, end)`. */
export interface ReportPeriod {
	kind: ReportPeriodKind;
	/** Inclusive start (Unix ms). */
	start: number;
	/** Exclusive end (Unix ms). */
	end: number;
	/** Local label: `YYYY-MM-DD`, `YYYY-MM-DD..YYYY-MM-DD` for a week, `YYYY-MM` for a month. */
	label: string;
}

/** Token, error and cost totals of the period. */
export interface ReportTotals {
	requests: number;
	failedRequests: number;
	/** Failed share of requests (0–1). */
	errorRate: number;
	inputTokens: number;
	outputTokens: number;
	cacheReadTokens: number;
	cacheWriteTokens: number;
	/** Input + output + cache read + cache write tokens. */
	totalTokens: number;
	/** Prompt input served from cache (0–1). */
	cacheRate: number;
	/** API-equivalent estimate in USD. Unpriced requests are excluded, not free. */
	totalCost: number;
	/** Requests whose usage has no public price; their zero is unknown spend. */
	unpricedRequests: number;
}

/** One model's share of the period. */
export interface ReportModelRow {
	model: string;
	provider: string;
	requests: number;
	totalTokens: number;
	totalCost: number;
	/** Requests of this model whose usage has no public price. */
	unpricedRequests: number;
}

/** One project folder's share of the period. */
export interface ReportProjectRow {
	folder: string;
	requests: number;
	totalTokens: number;
	totalCost: number;
	/** Requests of this folder whose usage has no public price. */
	unpricedRequests: number;
}

/** One tool's calls in the period. */
export interface ReportToolRow {
	tool: string;
	calls: number;
	errors: number;
}

/**
 * Prompt-quality aggregates of the period: the quality half of the Frustration
 * read model. Annoyance is deliberately absent — a report is about the work,
 * not the operator's mood.
 */
export interface ReportPromptQuality {
	/** User messages with prose in the period. */
	messages: number;
	/** Messages whose five quality dimensions were judged. */
	judged: number;
	/** Mean overall quality level (0–3); null until any message was judged. */
	mean: number | null;
	goalMean: number | null;
	contextMean: number | null;
	constraintsMean: number | null;
	verifiabilityMean: number | null;
	actionMean: number | null;
}

/** A snapshot before its template render; what {@link renderReportMarkdown} consumes. */
export type ReportDocument = Omit<ReportSnapshot, "markdown">;

/**
 * The artifact: structured facts plus their deterministic template render.
 * Every field is derived from the period's rows; only `generatedAt` depends on
 * wall time.
 */
export interface ReportSnapshot {
	schemaVersion: typeof REPORT_SNAPSHOT_SCHEMA_VERSION;
	/** Stable identity: `daily:2026-12-31`, `weekly:2026-12-28..2027-01-03`, `monthly:2026-12`. */
	id: string;
	period: ReportPeriod;
	/** When the artifact was built (Unix ms). */
	generatedAt: number;
	/** Personal reports are never shared upward; there is no other value today. */
	visibility: "private";
	/** The active profile's own stats database — the only source this layer reads. */
	source: "local-stats-db";
	totals: ReportTotals;
	/** Busiest {@link REPORT_TOP_N} models. */
	models: ReportModelRow[];
	/** Distinct models with usage in the period. */
	modelCount: number;
	/** Busiest {@link REPORT_TOP_N} project folders. */
	projects: ReportProjectRow[];
	/** Distinct project folders with usage in the period. */
	projectCount: number;
	/** Most-called {@link REPORT_TOP_N} tools. */
	tools: ReportToolRow[];
	/** Distinct tools called in the period. */
	toolCount: number;
	promptQuality: ReportPromptQuality;
	/** Deterministic markdown render of every field above. */
	markdown: string;
}

// ---------------------------------------------------------------------------
// Periods
// ---------------------------------------------------------------------------

function pad2(value: number): string {
	return value < 10 ? `0${value}` : String(value);
}

/** Local calendar date of an instant, `YYYY-MM-DD` (the dashboard's day axis). */
function localDay(ms: number): string {
	const at = new Date(ms);
	return `${at.getFullYear()}-${pad2(at.getMonth() + 1)}-${pad2(at.getDate())}`;
}

/** Local midnight that starts the day containing `ms`. */
function dayStart(ms: number): number {
	const at = new Date(ms);
	return new Date(at.getFullYear(), at.getMonth(), at.getDate()).getTime();
}

/**
 * Shift a local midnight by whole days. Component arithmetic (not `+ n * DAY`)
 * keeps the boundary a midnight across DST, so a short or long day changes the
 * span, never the boundary.
 */
function addDays(dayMs: number, days: number): number {
	const at = new Date(dayMs);
	return new Date(at.getFullYear(), at.getMonth(), at.getDate() + days).getTime();
}

/** Weekday index with Monday as 0 (`Date#getDay` starts the week on Sunday). */
function weekdayIndex(at: Date): number {
	return (at.getDay() + 6) % 7;
}

/**
 * Resolve the local calendar period containing `now`. Weeks start on Monday,
 * months on the 1st, and every boundary is a local midnight, so the periods
 * match the `YYYY-MM-DD` buckets the dashboard draws.
 */
export function resolveReportPeriod(kind: ReportPeriodKind, now: number = Date.now()): ReportPeriod {
	if (!Number.isFinite(now)) throw new RangeError("a report period needs a finite timestamp");
	if (kind === "daily") {
		const start = dayStart(now);
		return { kind, start, end: addDays(start, 1), label: localDay(start) };
	}
	if (kind === "weekly") {
		const start = addDays(dayStart(now), -weekdayIndex(new Date(now)));
		const end = addDays(start, 7);
		return { kind, start, end, label: `${localDay(start)}..${localDay(addDays(end, -1))}` };
	}
	if (kind === "monthly") {
		const at = new Date(now);
		const start = new Date(at.getFullYear(), at.getMonth(), 1).getTime();
		const end = new Date(at.getFullYear(), at.getMonth() + 1, 1).getTime();
		return { kind, start, end, label: `${at.getFullYear()}-${pad2(at.getMonth() + 1)}` };
	}
	throw new RangeError(`unknown report period kind: ${String(kind)}`);
}

// ---------------------------------------------------------------------------
// Builder
// ---------------------------------------------------------------------------

export interface BuildReportSnapshotOptions {
	kind: ReportPeriodKind;
	/** Build the period containing this instant (Unix ms); defaults to now. */
	now?: number;
}

/** Deterministic text order: `localeCompare` varies by machine locale. */
function compareText(a: string, b: string): number {
	return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Tokens the dashboard shows for a row. The stored `total_tokens` column can
 * also carry orchestration tokens beyond the four counters, so the counters are
 * summed to keep every number in one report additive.
 */
function splitTokens(stats: AggregatedStats): number {
	return stats.totalInputTokens + stats.totalOutputTokens + stats.totalCacheReadTokens + stats.totalCacheWriteTokens;
}

function toReportTotals(stats: AggregatedStats): ReportTotals {
	return {
		requests: stats.totalRequests,
		failedRequests: stats.failedRequests,
		errorRate: stats.errorRate,
		inputTokens: stats.totalInputTokens,
		outputTokens: stats.totalOutputTokens,
		cacheReadTokens: stats.totalCacheReadTokens,
		cacheWriteTokens: stats.totalCacheWriteTokens,
		totalTokens: splitTokens(stats),
		cacheRate: stats.cacheRate,
		totalCost: stats.totalCost,
		unpricedRequests: stats.unpricedRequests,
	};
}

function toModelRow(stats: ModelStats): ReportModelRow {
	return {
		model: stats.model,
		provider: stats.provider,
		requests: stats.totalRequests,
		totalTokens: splitTokens(stats),
		totalCost: stats.totalCost,
		unpricedRequests: stats.unpricedRequests,
	};
}

function toProjectRow(stats: FolderStats): ReportProjectRow {
	return {
		folder: stats.folder,
		requests: stats.totalRequests,
		totalTokens: splitTokens(stats),
		totalCost: stats.totalCost,
		unpricedRequests: stats.unpricedRequests,
	};
}

function toToolRow(stats: ToolUsageStats): ReportToolRow {
	return { tool: stats.tool, calls: stats.calls, errors: stats.errors };
}

/** Busiest first, with deterministic tie-breaks so two builds of one period match. */
function busiest<T>(rows: readonly T[], compare: (a: T, b: T) => number): T[] {
	return [...rows].sort(compare).slice(0, REPORT_TOP_N);
}

/**
 * Build one period's personal report from the stats database. The only inputs
 * are the period and the rows already ingested; the builder never syncs,
 * writes, or calls a model.
 */
export async function buildReportSnapshot(options: BuildReportSnapshotOptions): Promise<ReportSnapshot> {
	await initDb();
	const now = options.now ?? Date.now();
	const period = resolveReportPeriod(options.kind, now);
	const window: ClosedWindow = { from: period.start, to: period.end };

	const byModel = getWindowStatsByModel(window);
	const byFolder = getWindowStatsByFolder(window);
	const byTool = getWindowToolStats(window);
	const quality = getFrustrationOverall(period.start, period.end);

	const document: ReportDocument = {
		schemaVersion: REPORT_SNAPSHOT_SCHEMA_VERSION,
		id: `${period.kind}:${period.label}`,
		period,
		generatedAt: now,
		visibility: "private",
		source: "local-stats-db",
		totals: toReportTotals(getWindowStats(window)),
		models: busiest(byModel, (a, b) => b.totalRequests - a.totalRequests || compareText(a.model, b.model)).map(
			toModelRow,
		),
		modelCount: byModel.length,
		projects: busiest(byFolder, (a, b) => b.totalRequests - a.totalRequests || compareText(a.folder, b.folder)).map(
			toProjectRow,
		),
		projectCount: byFolder.length,
		tools: busiest(byTool, (a, b) => b.calls - a.calls || compareText(a.tool, b.tool)).map(toToolRow),
		toolCount: byTool.length,
		promptQuality: {
			messages: quality.messages,
			judged: quality.qualityJudged,
			mean: quality.qualityMean,
			goalMean: quality.qualityGoalMean,
			contextMean: quality.qualityContextMean,
			constraintsMean: quality.qualityConstraintsMean,
			verifiabilityMean: quality.qualityVerifiabilityMean,
			actionMean: quality.qualityActionMean,
		},
	};
	return { ...document, markdown: renderReportMarkdown(document) };
}

// ---------------------------------------------------------------------------
// Deterministic templates
// ---------------------------------------------------------------------------

/**
 * The report layout: literal lines with `{field}` placeholders. This template
 * set is the artifact's presentation contract — changing a line changes every
 * report of that shape — and every placeholder is filled from the snapshot or
 * from derived formatting, never from a model.
 */
export const REPORT_TEMPLATES = {
	titles: { daily: "Daily", weekly: "Weekly", monthly: "Monthly" },
	document: `# {title} report — {label}

_Window: {start} → {end} (local) · Generated {generated}_

Private personal report from this profile's local stats database. No model was called to build it, and it is never reported upward.

## Usage

{usage}

## Models

{models}

## Projects

{projects}

## Tools

{tools}

## Prompt quality

{quality}
`,
	usageLines: `- Requests: {requests} ({failed} failed, {errorRate})
- Tokens: {tokens} (input {input} · output {output} · cache read {cacheRead} · cache write {cacheWrite})
- Cache hit rate: {cacheRate}
- Estimated API-equivalent cost: {cost}{unpriced}`,
	emptyPeriod: "_No recorded usage in this period._",
	emptySection: "_None recorded._",
	unpricedSuffix: " · {count} unpriced requests excluded",
	modelHeader: "| Model | Provider | Requests | Tokens | Est. cost |\n| --- | --- | ---: | ---: | ---: |",
	modelRow: "| {model} | {provider} | {requests} | {tokens} | {cost} |",
	projectHeader: "| Project | Requests | Tokens | Est. cost |\n| --- | ---: | ---: | ---: |",
	projectRow: "| {folder} | {requests} | {tokens} | {cost} |",
	toolHeader: "| Tool | Calls | Errors |\n| --- | ---: | ---: |",
	toolRow: "| {tool} | {calls} | {errors} |",
	truncatedRows: "_Showing the {shown} busiest of {total}._",
	qualityLines: `- Messages: {messages} ({judged} judged)
- Mean quality: {mean} / 3
- Dimensions: goal {goal} · context {context} · constraints {constraints} · verifiable {verifiable} · actionable {action}`,
	qualityPending: `- Messages: {messages}
- Prompt quality: not judged for this period yet; run the Frustration judge to score it.`,
	qualityEmpty: "_No user messages in this period._",
} as const;

const PLACEHOLDER_RE = /\{([a-zA-Z][a-zA-Z0-9_]*)\}/g;

/** Fill one template. A missing value is a programming error, not an empty cell. */
function fill(template: string, facts: Record<string, string>): string {
	return template.replace(PLACEHOLDER_RE, (_placeholder, key: string) => {
		const value = facts[key];
		if (value === undefined) throw new Error(`report template placeholder {${key}} has no value`);
		return value;
	});
}

const COUNT_FORMAT = new Intl.NumberFormat("en-US");
const MISSING = "—";

function formatCount(value: number): string {
	return COUNT_FORMAT.format(value);
}

function formatPercent(rate: number): string {
	return `${(rate * 100).toFixed(1)}%`;
}

/** Same presentation the stats CLI uses for API-equivalent estimates. */
function formatCost(usd: number, unpricedRequests: number): string {
	if (usd === 0 && unpricedRequests > 0) return "N/A";
	if (usd === 0) return "$0";
	if (usd < 0.01) return `$${usd.toFixed(4)}`;
	if (usd < 1) return `$${usd.toFixed(3)}`;
	return `$${usd.toFixed(2)}`;
}

function formatLevel(mean: number | null): string {
	return mean === null ? MISSING : mean.toFixed(2);
}

function formatClock(ms: number): string {
	const at = new Date(ms);
	return `${localDay(ms)} ${pad2(at.getHours())}:${pad2(at.getMinutes())}`;
}

function breakdownTable<T>(rows: readonly T[], total: number, header: string, render: (row: T) => string): string {
	if (total === 0) return REPORT_TEMPLATES.emptySection;
	const body = rows.map(render).join("\n");
	const truncated =
		rows.length < total
			? `\n\n${fill(REPORT_TEMPLATES.truncatedRows, { shown: formatCount(rows.length), total: formatCount(total) })}`
			: "";
	return `${header}\n${body}${truncated}`;
}

function renderUsage(document: ReportDocument): string {
	const { totals } = document;
	if (totals.requests === 0) return REPORT_TEMPLATES.emptyPeriod;
	return fill(REPORT_TEMPLATES.usageLines, {
		requests: formatCount(totals.requests),
		failed: formatCount(totals.failedRequests),
		errorRate: formatPercent(totals.errorRate),
		tokens: formatCount(totals.totalTokens),
		input: formatCount(totals.inputTokens),
		output: formatCount(totals.outputTokens),
		cacheRead: formatCount(totals.cacheReadTokens),
		cacheWrite: formatCount(totals.cacheWriteTokens),
		cacheRate: formatPercent(totals.cacheRate),
		cost: formatCost(totals.totalCost, totals.unpricedRequests),
		unpriced:
			totals.unpricedRequests > 0
				? fill(REPORT_TEMPLATES.unpricedSuffix, { count: formatCount(totals.unpricedRequests) })
				: "",
	});
}

function renderModels(document: ReportDocument): string {
	return breakdownTable(document.models, document.modelCount, REPORT_TEMPLATES.modelHeader, (row: ReportModelRow) =>
		fill(REPORT_TEMPLATES.modelRow, {
			model: row.model,
			provider: row.provider,
			requests: formatCount(row.requests),
			tokens: formatCount(row.totalTokens),
			cost: formatCost(row.totalCost, row.unpricedRequests),
		}),
	);
}

function renderProjects(document: ReportDocument): string {
	return breakdownTable(
		document.projects,
		document.projectCount,
		REPORT_TEMPLATES.projectHeader,
		(row: ReportProjectRow) =>
			fill(REPORT_TEMPLATES.projectRow, {
				folder: row.folder,
				requests: formatCount(row.requests),
				tokens: formatCount(row.totalTokens),
				cost: formatCost(row.totalCost, row.unpricedRequests),
			}),
	);
}

function renderTools(document: ReportDocument): string {
	return breakdownTable(document.tools, document.toolCount, REPORT_TEMPLATES.toolHeader, (row: ReportToolRow) =>
		fill(REPORT_TEMPLATES.toolRow, {
			tool: row.tool,
			calls: formatCount(row.calls),
			errors: formatCount(row.errors),
		}),
	);
}

function renderQuality(quality: ReportPromptQuality): string {
	if (quality.messages === 0) return REPORT_TEMPLATES.qualityEmpty;
	if (quality.judged === 0) {
		return fill(REPORT_TEMPLATES.qualityPending, { messages: formatCount(quality.messages) });
	}
	return fill(REPORT_TEMPLATES.qualityLines, {
		messages: formatCount(quality.messages),
		judged: formatCount(quality.judged),
		mean: formatLevel(quality.mean),
		goal: formatLevel(quality.goalMean),
		context: formatLevel(quality.contextMean),
		constraints: formatLevel(quality.constraintsMean),
		verifiable: formatLevel(quality.verifiabilityMean),
		action: formatLevel(quality.actionMean),
	});
}

/** Render a report document with the fixed templates. Pure string work. */
export function renderReportMarkdown(document: ReportDocument): string {
	return fill(REPORT_TEMPLATES.document, {
		title: REPORT_TEMPLATES.titles[document.period.kind],
		label: document.period.label,
		start: formatClock(document.period.start),
		end: formatClock(document.period.end),
		generated: formatClock(document.generatedAt),
		usage: renderUsage(document),
		models: renderModels(document),
		projects: renderProjects(document),
		tools: renderTools(document),
		quality: renderQuality(document.promptQuality),
	});
}
