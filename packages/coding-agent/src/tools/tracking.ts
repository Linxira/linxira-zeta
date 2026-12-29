/**
 * `tracking_update` tool — 项目追踪文档系统
 *
 * Agent 调用此工具维护项目级追踪文档，记录进展、决策、状态。
 * 文件存放在 `<project>/.zeta/tracking/` 目录下。
 */

import { randomUUID } from "node:crypto";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import type { AgentTool, AgentToolResult } from "@linxiraos/pi-agent-core";
import { type } from "@linxiraos/zeta-schema";
import { getProjectTrackingDir, getTrackingIndexPath, logger } from "@linxiraos/pi-utils";
import { withFileLock } from "@linxiraos/pi-utils/file-lock";
import type { Settings } from "../config/settings";
import { M } from "../i18n";
import trackingDescription from "../prompts/tools/tracking.md" with { type: "text" };
import indexTemplate from "../prompts/tracking/index-template.md" with { type: "text" };
import { MAIN_AGENT_ID } from "../registry/agent-hub-types";
import type { TodoPhase } from "./details/todo";
import type { ToolSession } from "../sdk";
import type { CompactionEntry, SessionEntry } from "../session/session-entries";
import { userMessageText } from "../session/session-loader";
import { replaceFileAtomically } from "../utils/atomic-file";
import { cfgTrackingEnabled } from "./settings";
import { ToolError } from "./tool-errors";
import { appendTrackingActionRow, readTrackingActionRows } from "./tracking-actions-log";
import {
	createTrackingActionRow,
	defaultTrackingStatus,
	isTrackingRequirementId,
	isTrackingRequirementStatus,
	newTrackingRequirementId,
	normalizeRequirementSource,
	normalizeSourceAliases,
	normalizeTrackingActionRow,
	normalizeTrackingStatus,
	TRACKING_SCHEMA_VERSION,
	type TrackingAction,
	type TrackingPhase,
	type TrackingRequirement,
	type TrackingRequirementBinding,
	type TrackingRequirementSource,
	type TrackingRequirementSourceInput,
	type TrackingSourceAlias,
	type TrackingStatus,
	trackingFallbackFromText,
	trackingSourceAliasKey,
	trackingSourceIdentity,
	trackingTextFingerprint,
} from "./tracking-schema";

export type {
	TrackingAction,
	TrackingActionType,
	TrackingPhase,
	TrackingRequirement,
	TrackingRequirementBinding,
	TrackingRequirementSource,
	TrackingRequirementSourceInput,
	TrackingRequirementStatus,
	TrackingSourceAlias,
	TrackingStatus,
} from "./tracking-schema";

// =============================================================================
// Types
// =============================================================================

export type TrackingOperation =
	| "update_status"
	| "update_index"
	| "log_action"
	| "sync_plan"
	| "sync_todo"
	| "upsert_requirement";

/** Compact temporal view injected into the model after a mid-run user amendment. */
export interface TrackingTemporalSnapshot {
	now: string;
	next: string[];
	/** Newest action-log lines, formatted for a human/model; oldest first. */
	past: string[];
	/** Open structured requirements, oldest first, including source binding state. */
	requirements: string[];
}

export interface TrackingToolDetails {
	op: TrackingOperation;
	path: string;
	message: string;
	/** Full status snapshot after `update_status` / `upsert_requirement`. */
	readonly status?: TrackingStatus;
	/** Appended action entry after `log_action`. */
	readonly action?: TrackingAction;
	/** Requirement created or updated by `upsert_requirement`. */
	readonly requirement?: TrackingRequirement;
	/** Mirrored stage after `sync_todo`. */
	readonly stage?: string;
	/** Mirrored todo phases after `sync_todo`. */
	readonly phases?: readonly TrackingPhase[];
	/** Index path after `update_index`. */
	readonly indexPath?: string;
	/** Synced plan name and destination after `sync_plan`. */
	readonly planName?: string;
	readonly planPath?: string;
}

// =============================================================================
// Schema
// =============================================================================

const trackingSourceAliasSchema = type({
	"sessionId?": type("string").describe("previous session id"),
	"conversationId?": type("string").describe("previous conversation id"),
	"segmentId?": type("string").describe("previous segment id"),
	"entryId?": type("string").describe("previous persisted user-message entry id"),
	"historyId?": type("string").describe("previous history/agent id"),
});

const trackingRequirementFallbackSchema = type({
	"excerpt?": type("string").describe("bounded verbatim user-text excerpt (<= 1000 chars)"),
	"originalLength?": type("number").describe("length of the original user text"),
	"truncated?": type("boolean").describe("whether the excerpt was truncated"),
});

const trackingRequirementSourceSchema = type({
	"kind?": type("string").describe("source kind (default 'user')"),
	"sessionId?": type("string").describe("conversation/segment id that owns the user message"),
	"entryId?": type("string").describe("persisted user-message entry id (SessionMessageEntry.id)"),
	"segmentId?": type("string").describe("segment id of the session file"),
	"conversationId?": type("string").describe("canonical conversation id"),
	"turnIndex?": type("number").describe("zero-based user turn index fallback"),
	"historyId?": type("string").describe("history:// agent id when known"),
	"platformMessageId?": type("string").describe("optional IM platform message id"),
	"timestamp?": type("string").describe("user message timestamp (ISO)"),
	"binding?": type('"exact" | "pending" | "rebound" | "fallback"').describe("how the source is bound"),
	"fingerprint?": type("string").describe("SHA-256 of the exact persisted user text"),
	"aliases?": trackingSourceAliasSchema.array().describe("previous identity tuples after resume/migration rebind"),
	"fallback?": trackingRequirementFallbackSchema.describe("bounded excerpt for deleted-session resilience"),
});

const trackingSchema = type({
	op: type(
		'"update_status" | "update_index" | "log_action" | "sync_plan" | "sync_todo" | "upsert_requirement"',
	).describe("tracking operation to perform"),
	"content?": type("string").describe("content to write (markdown for update_index)"),
	"phase?": type("string").describe("durable project phase label (for update_status)"),
	"progress?": type("string").describe("durable progress summary (for update_status)"),
	"now?": type("string").describe(
		"present: what is being done right now and active user requirements (for update_status)",
	),
	"next?": type("string")
		.array()
		.describe("future: immediate next steps, not the long-term todo checklist (for update_status)"),
	"blockers?": type("string").array().describe("blocker items (for update_status)"),
	"decisions?": type("string").array().describe("decision items (for update_status)"),
	"action?": type("string").describe("action description (for log_action)"),
	"detail?": type("string").describe("action detail (for log_action)"),
	"plan_path?": type("string").describe("path to plan file to sync (for sync_plan)"),
	"current_phase?": type("string").describe("ignored; sync_todo derives the stage from the session todo list"),
	"phases?": type("string").array().describe("ignored; sync_todo derives phases from the session todo list"),
	"requirement_id?": type("string").describe(
		"existing treq_... id to update (omit to create, for upsert_requirement)",
	),
	"text?": type("string").describe("requirement statement; required when creating (for upsert_requirement)"),
	"status?": type('"inbox" | "queued" | "active" | "blocked" | "deferred" | "done" | "dropped"').describe(
		"requirement lifecycle status (for upsert_requirement)",
	),
	"priority?": type("string").describe("optional priority label, e.g. P0/P1 (for upsert_requirement)"),
	"reason?": type("string").describe("reason; required for deferred/dropped (for upsert_requirement)"),
	"owner?": type("string").describe("optional owner (for upsert_requirement)"),
	"refs?": type("string")
		.array()
		.describe("links to REQ-NNN, plans, commits, files or artifacts (for upsert_requirement)"),
	"source?": trackingRequirementSourceSchema.describe(
		"user-message provenance for the requirement (for upsert_requirement)",
	),
}).describe("update project tracking documents");

type TrackingSchema = typeof trackingSchema.infer;

// =============================================================================
// File helpers
// =============================================================================

const STATUS_FILE = "status.json";
const INDEX_FILE = "INDEX.md";
const SESSIONS_DIR = "sessions";
const SUMMARIES_DIR = "summaries";
const PLANS_DIR = "plans";

/**
 * Persists committed compaction summaries without changing the live session
 * or the existing tracking document semantics.
 */
export class TrackingRecorder {
	#settings: Settings;

	constructor(settings: Settings) {
		this.#settings = settings;
	}

	async recordCompaction(cwd: string, entry: CompactionEntry): Promise<void> {
		if (cfgTrackingEnabled.get(this.#settings) !== true) return;

		try {
			const trackingDir = getProjectTrackingDir(cwd);
			const summariesDir = path.join(trackingDir, SUMMARIES_DIR);
			await fs.mkdir(summariesDir, { recursive: true });

			const timestamp = entry.timestamp.replace(/[:.]/g, "-");
			const summaryPath = path.join(summariesDir, `compaction-${timestamp}.md`);
			let summaryName = `compaction-${timestamp}.md`;
			try {
				await fs.writeFile(summaryPath, `${entry.summary}\n`, { flag: "wx" });
			} catch (error) {
				if (!isFileExistsError(error)) throw error;
				summaryName = `compaction-${timestamp}-${entry.id}.md`;
				await Bun.write(path.join(summariesDir, summaryName), `${entry.summary.trim()}\n`);
			}
			appendTrackingActionRow(
				trackingDir,
				JSON.stringify(
					createTrackingActionRow({
						type: "compaction.recorded",
						actor: "system",
						action: "compaction recorded",
						detail: summaryName,
						timestamp: entry.timestamp,
					}),
				),
			);
		} catch (error) {
			logger.warn("Failed to persist tracking compaction summary", {
				cwd,
				error: error instanceof Error ? error.message : String(error),
			});
		}
	}
}

function isFileExistsError(error: unknown): boolean {
	return error instanceof Error && "code" in error && error.code === "EEXIST";
}

/** One row of the global tracking index (`~/.zeta/agent/tracking-index.json`).
 *  v2 object shape; v1 stored a bare string[] of project paths. */
export interface TrackingIndexEntry {
	path: string;
	name: string;
	phase: string;
	progress: string;
	lastActiveSessionId: string | null;
	lastUpdated: string;
}

function trackingProjectName(cwd: string): string {
	const trimmed = cwd.replace(/[\\/]+$/, "");
	const base = path.basename(trimmed);
	return base === "" ? trimmed : base;
}

/** Migrate a v1 string entry (bare path) into a v2 object row. */
function trackingIndexEntryFromPath(cwd: string, lastUpdated: string): TrackingIndexEntry {
	return {
		path: cwd,
		name: trackingProjectName(cwd),
		phase: "",
		progress: "",
		lastActiveSessionId: null,
		lastUpdated,
	};
}

/** Seed INDEX.md from the fixed template on first use. */
async function ensureIndexTemplate(dir: string): Promise<void> {
	const indexPath = path.join(dir, INDEX_FILE);
	try {
		await fs.access(indexPath);
		return;
	} catch {
		// Not present yet — fall through and write the template.
	}
	const content = indexTemplate.replace("{{PROJECT}}", "Project Tracking");
	await Bun.write(indexPath, `${content}\n`);
}

async function ensureTrackingDir(cwd: string): Promise<string> {
	const dir = getProjectTrackingDir(cwd);
	await fs.mkdir(dir, { recursive: true });
	const sessionsDir = path.join(dir, SESSIONS_DIR);
	await fs.mkdir(sessionsDir, { recursive: true });
	await ensureIndexTemplate(dir);
	return dir;
}

/**
 * Lease key for one tracking directory's read-modify-write. The native lease
 * lives in process memory on Windows and Linux (named mutex / abstract socket)
 * and as `<tracking>/.lock.lock` under `flock(2)`; the path is the lease's
 * identity, so every writer of a project derives the same key.
 */
function trackingLockPath(dir: string): string {
	return path.join(dir, ".lock");
}

/**
 * Read the live temporal window (Now / Next / Recent Past) from the project
 * tracking documents. Never writes; missing or malformed inputs degrade to
 * empty values so a mid-run reminder cannot fail the turn.
 */
export async function readTrackingTemporalSnapshot(cwd: string): Promise<TrackingTemporalSnapshot> {
	const dir = getProjectTrackingDir(cwd);
	let raw: unknown;
	try {
		raw = await Bun.file(path.join(dir, STATUS_FILE)).json();
	} catch {
		raw = undefined;
	}
	const status = normalizeTrackingStatus(raw) ?? defaultTrackingStatus();
	const now = status.now ?? status.progress;
	const next = status.next ?? [];
	const requirements = status.requirements
		.filter(requirement => requirement.status !== "done" && requirement.status !== "dropped")
		.slice(0, 10)
		.map(requirement => {
			const binding = requirement.source ? ` [source: ${requirement.source.binding}]` : "";
			const text = requirement.text.length > 200 ? `${requirement.text.slice(0, 199)}…` : requirement.text;
			return `- [${requirement.status}] ${requirement.id}: ${text}${binding}`;
		});

	const past: string[] = [];
	try {
		const rows = await readTrackingActionRows(dir);
		for (const line of rows.slice(-3)) {
			const parsed = normalizeTrackingActionRow(line);
			if (!parsed) continue;
			const detail = parsed.detail ? ` · ${parsed.detail}` : "";
			past.push(`${parsed.timestamp}${parsed.timestamp ? " " : ""}${parsed.action}${detail}`.trim());
		}
	} catch {
		// Missing/unreadable log is an empty past window, not an error.
	}
	return {
		now: now.trim(),
		next: next.map(item => item.trim()).filter(Boolean),
		past,
		requirements,
	};
}

/** Stage `value` as JSON beside `filePath`, then publish it in one rename. */
async function writeJsonFileAtomically(filePath: string, value: unknown): Promise<void> {
	const tempPath = `${filePath}.${process.pid}.${randomUUID()}.tmp`;
	let removeTemp = false;
	try {
		const handle = await fs.open(tempPath, "wx", 0o600);
		removeTemp = true;
		try {
			await handle.writeFile(`${JSON.stringify(value, null, 2)}\n`, "utf8");
			await handle.sync();
		} finally {
			await handle.close();
		}
		await replaceFileAtomically(tempPath, filePath);
		removeTemp = false;
	} finally {
		if (removeTemp) await fs.rm(tempPath, { force: true }).catch(() => {});
	}
}

/** Current `status.json`, or the empty status a first write starts from. */
async function readStatusOrDefault(statusPath: string): Promise<TrackingStatus> {
	try {
		const raw: unknown = await Bun.file(statusPath).json();
		return normalizeTrackingStatus(raw) ?? defaultTrackingStatus();
	} catch {
		return defaultTrackingStatus();
	}
}

async function updateTrackingIndex(cwd: string): Promise<void> {
	const indexPath = getTrackingIndexPath();
	await fs.mkdir(path.dirname(indexPath), { recursive: true });
	// Projects share one index file: the whole read-merge-write runs under the
	// lease, or two projects registering at once drop each other's row.
	await withFileLock(indexPath, async () => {
		const lastUpdated = new Date().toISOString();
		const byPath = new Map<string, TrackingIndexEntry>();

		try {
			const existing: unknown = await Bun.file(indexPath).json();
			if (Array.isArray(existing)) {
				for (const row of existing) {
					// v1 rows are bare path strings; v2 rows are objects keyed by path.
					if (typeof row === "string") {
						byPath.set(row, trackingIndexEntryFromPath(row, lastUpdated));
					} else if (row && typeof row === "object" && typeof (row as TrackingIndexEntry).path === "string") {
						const entry = row as TrackingIndexEntry;
						byPath.set(entry.path, entry);
					}
				}
			}
		} catch {
			// Missing or corrupt index — rebuild from scratch.
		}

		const existingEntry = byPath.get(cwd);
		const refreshed: TrackingIndexEntry = existingEntry
			? { ...existingEntry, lastUpdated }
			: trackingIndexEntryFromPath(cwd, lastUpdated);

		// Merge live status fields when status.json already exists.
		try {
			const statusPath = path.join(getProjectTrackingDir(cwd), STATUS_FILE);
			const status = normalizeTrackingStatus(await Bun.file(statusPath).json());
			if (status) {
				refreshed.phase = status.phase || refreshed.phase;
				refreshed.progress = status.progress || refreshed.progress;
				refreshed.lastActiveSessionId = status.lastSessionId ?? refreshed.lastActiveSessionId;
			}
		} catch {
			// No status yet — keep defaults.
		}

		byPath.set(cwd, refreshed);
		await writeJsonFileAtomically(indexPath, [...byPath.values()]);
	});
}

type LockedTrackingEvent = TrackingAction | TrackingAction[] | void;

/**
 * Read-modify-write `status.json` under the project's tracking lease.
 * `apply` runs inside the critical section, so it may also record what only a
 * serialized view of the previous status can decide (a stage advance). Any
 * action rows returned by `apply` are appended after the status write while
 * the same lease is still held.
 */
async function updateStatusLocked(
	dir: string,
	apply: (status: TrackingStatus) => LockedTrackingEvent,
	sessionId: string | null,
): Promise<TrackingStatus> {
	const statusPath = path.join(dir, STATUS_FILE);
	return await withFileLock(trackingLockPath(dir), async () => {
		const status = await readStatusOrDefault(statusPath);
		const emitted = apply(status);
		status.schemaVersion = TRACKING_SCHEMA_VERSION;
		if (!Array.isArray(status.requirements)) status.requirements = [];
		status.lastUpdated = new Date().toISOString();
		status.lastSessionId = sessionId;
		await writeJsonFileAtomically(statusPath, status);
		const events: TrackingAction[] =
			emitted === undefined ? [] : Array.isArray(emitted) ? emitted : [emitted as TrackingAction];
		for (const event of events) appendTrackingActionRow(dir, JSON.stringify(event));
		return status;
	});
}

async function handleUpdateStatus(
	cwd: string,
	params: TrackingSchema,
	sessionId: string | null,
): Promise<{ message: string; status: TrackingStatus }> {
	const dir = await ensureTrackingDir(cwd);

	const status = await updateStatusLocked(
		dir,
		current => {
			if (params.phase) current.phase = params.phase;
			if (params.progress) current.progress = params.progress;
			if (params.now !== undefined) current.now = params.now;
			if (params.next !== undefined) current.next = params.next;
			if (params.blockers) current.blockers = params.blockers;
			if (params.decisions) {
				current.decisions = [...new Set([...current.decisions, ...params.decisions])];
			}
			return createTrackingActionRow({
				type: "status.updated",
				actor: "agent",
				sessionId,
				action: "status updated",
				detail: params.now ?? params.progress,
			});
		},
		sessionId,
	);
	await updateTrackingIndex(cwd);

	return {
		message: `Status updated: now="${status.now ?? ""}", next=[${(status.next ?? []).join(", ")}], phase="${status.phase}", progress="${status.progress}", blockers=[${status.blockers.join(", ")}]`,
		status,
	};
}

/** Mirrors todo phases into status.json and logs a phase_complete action when
 *  the stage advanced. Keeps the tracking docs aligned with the live todo list
 *  without the agent re-describing phases by hand. */
/** Derive the tracking mirror from the session todo; the todo list is the only source. */
export function todoTrackingMirror(todoPhases: readonly TodoPhase[]): {
	currentPhase: string;
	phases: TrackingPhase[];
} {
	if (todoPhases.length === 0) {
		throw new ToolError("sync_todo requires an active todo list; initialize it with the todo tool first.");
	}
	const phases = todoPhases.map(phase => ({
		name: phase.name,
		status:
			phase.tasks.length > 0 && phase.tasks.every(task => task.status === "completed" || task.status === "abandoned")
				? ("completed" as const)
				: phase.tasks.some(task => task.status === "in_progress")
					? ("in_progress" as const)
					: ("pending" as const),
	}));
	const currentPhase =
		phases.find(phase => phase.status === "in_progress")?.name ??
		phases.find(phase => phase.status === "pending")?.name ??
		phases.at(-1)?.name ??
		"";
	return { currentPhase, phases };
}

async function handleSyncTodo(
	cwd: string,
	todoPhases: readonly TodoPhase[],
	sessionId: string | null,
): Promise<{ message: string; stage: string; phases: readonly TrackingPhase[] }> {
	const { currentPhase, phases: mirrored } = todoTrackingMirror(todoPhases);
	const dir = await ensureTrackingDir(cwd);

	const status = await updateStatusLocked(
		dir,
		current => {
			const previousStage = current.stage ?? null;

			if (currentPhase) {
				current.stage = currentPhase;
				if (!current.phase) current.phase = currentPhase;
			}
			current.phases = mirrored;
			// Only the serialized view of the previous stage can tell a real
			// advance from a repeat call.
			if (previousStage && currentPhase && previousStage !== currentPhase) {
				return createTrackingActionRow({
					type: "phase.complete",
					actor: "agent",
					sessionId,
					action: "phase_complete",
					detail: previousStage,
				});
			}
		},
		sessionId,
	);
	await updateTrackingIndex(cwd);

	return {
		message: `Todo synced: stage="${status.stage ?? ""}", phases=[${(status.phases ?? []).map(p => p.name).join(" → ")}]`,
		stage: status.stage ?? "",
		phases: status.phases ?? [],
	};
}

async function handleUpdateIndex(cwd: string, params: TrackingSchema): Promise<{ message: string; indexPath: string }> {
	const dir = await ensureTrackingDir(cwd);
	const indexPath = path.join(dir, INDEX_FILE);

	if (!params.content) {
		throw new Error("content is required for update_index operation");
	}

	await Bun.write(indexPath, `${params.content}\n`);
	await updateTrackingIndex(cwd);

	return { message: `INDEX.md updated at ${indexPath}`, indexPath };
}

async function handleLogAction(
	cwd: string,
	params: TrackingSchema,
	sessionId: string | null,
): Promise<{ message: string; action: TrackingAction }> {
	const dir = await ensureTrackingDir(cwd);

	const entry = createTrackingActionRow({
		type: "action.logged",
		actor: "agent",
		sessionId,
		action: params.action ?? "unknown",
		detail: params.detail,
	});

	appendTrackingActionRow(dir, JSON.stringify(entry));
	await updateTrackingIndex(cwd);

	return { message: `Action logged: ${entry.action}`, action: entry };
}

/** Best-effort mirror of an approved plan into `<project>/.zeta/tracking/plans/`.
 *  Read-only copy of the plan text; no-ops when tracking is disabled. Returns
 *  the mirror path, or null when disabled/empty/failed. */
export async function mirrorPlanToTracking(input: {
	settings: Settings;
	cwd: string;
	slug: string;
	planContent: string;
}): Promise<string | null> {
	if (cfgTrackingEnabled.get(input.settings) !== true) return null;
	if (input.planContent.trim() === "") return null;
	try {
		const trackingDir = getProjectTrackingDir(input.cwd);
		const plansDir = path.join(trackingDir, PLANS_DIR);
		await fs.mkdir(plansDir, { recursive: true });
		const stem = input.slug
			.normalize("NFC")
			.replace(/[^\p{L}\p{N}]+/gu, "-")
			.replace(/^-+|-+$/g, "")
			.toLowerCase();
		const safeStem = stem || "plan";
		const mirrorPath = path.join(plansDir, `${safeStem}-plan.md`);
		await Bun.write(mirrorPath, `${input.planContent.trim()}\n`);
		await updateTrackingIndex(input.cwd);
		return mirrorPath;
	} catch (error) {
		logger.warn("Failed to mirror plan into tracking", {
			cwd: input.cwd,
			error: error instanceof Error ? error.message : String(error),
		});
		return null;
	}
}

async function handleSyncPlan(
	cwd: string,
	params: TrackingSchema,
	sessionId: string | null,
): Promise<{ message: string; planName: string; planPath: string }> {
	const dir = await ensureTrackingDir(cwd);
	const sessionsDir = path.join(dir, SESSIONS_DIR);

	if (!params.plan_path) {
		throw new Error("plan_path is required for sync_plan operation");
	}

	const planPath = params.plan_path;
	let content: string;
	try {
		content = await Bun.file(planPath).text();
	} catch (err) {
		throw new Error(`Failed to read plan file: ${err instanceof Error ? err.message : String(err)}`);
	}

	const basename = path.basename(planPath, ".md");
	const destPath = path.join(sessionsDir, `${basename}.md`);
	await Bun.write(destPath, content);
	appendTrackingActionRow(
		dir,
		JSON.stringify(
			createTrackingActionRow({
				type: "plan.synced",
				actor: "agent",
				sessionId,
				action: "plan synced",
				detail: basename,
			}),
		),
	);
	await updateTrackingIndex(cwd);

	return { message: `Plan synced: ${basename} → ${destPath}`, planName: basename, planPath: destPath };
}

// =============================================================================
// Requirement capture + resume/migration rebind
// =============================================================================

interface TrackingCaptureContext {
	sessionId: string | null;
	entries: readonly SessionEntry[] | undefined;
	hasSessionManager: boolean;
}

function captureRequirementSource(
	input: TrackingRequirementSourceInput | undefined,
	context: TrackingCaptureContext,
	requirementText: string | undefined,
): TrackingRequirementSource | undefined {
	if (!input) return undefined;
	const raw: TrackingRequirementSourceInput = { ...input };
	const fallbackSessionId = raw.sessionId?.trim() || context.sessionId || undefined;
	raw.sessionId = fallbackSessionId;
	let persistedText: string | undefined;

	if (raw.entryId) {
		if (context.hasSessionManager) {
			const entry = context.entries?.find(candidate => candidate.type === "message" && candidate.id === raw.entryId);
			if (entry && entry.type === "message" && entry.message.role === "user" && entry.message.synthetic !== true) {
				persistedText = userMessageText(entry);
				raw.sessionId = context.sessionId ?? fallbackSessionId;
				raw.conversationId = raw.conversationId ?? context.sessionId ?? undefined;
				raw.timestamp = raw.timestamp ?? entry.timestamp;
			} else {
				// Never store a dangling entry reference: drop the unverified id and
				// degrade to the bounded fallback (or keep pending for queued input).
				delete raw.entryId;
				raw.binding = raw.binding === "pending" ? "pending" : "fallback";
			}
		}
	}

	if (persistedText !== undefined) {
		raw.fingerprint = trackingTextFingerprint(persistedText);
		raw.fallback = trackingFallbackFromText(persistedText);
		if (!raw.binding || raw.binding === "fallback" || raw.binding === "pending") raw.binding = "exact";
	} else if (raw.fingerprint === undefined && typeof raw.fallback?.excerpt === "string") {
		const excerpt = raw.fallback.excerpt;
		const originalLength = raw.fallback.originalLength ?? excerpt.length;
		const truncated = raw.fallback.truncated ?? originalLength > excerpt.length;
		if (!truncated && originalLength === excerpt.length) {
			raw.fingerprint = trackingTextFingerprint(excerpt);
		}
	}

	const fallbackText = persistedText ?? raw.fallback?.excerpt ?? requirementText;
	return normalizeRequirementSource(raw, { fallbackText, enforceCapture: true });
}

function cleanRequirementRefs(refs: readonly string[] | undefined): string[] {
	if (!refs) return [];
	const seen = new Set<string>();
	const cleaned: string[] = [];
	for (const ref of refs) {
		const trimmed = ref.trim();
		if (trimmed === "" || seen.has(trimmed)) continue;
		seen.add(trimmed);
		cleaned.push(trimmed);
	}
	return cleaned;
}

function optionalFieldText(value: string | undefined): string | undefined {
	if (value === undefined) return undefined;
	const trimmed = value.trim();
	return trimmed === "" ? undefined : trimmed;
}

async function handleUpsertRequirement(
	cwd: string,
	params: TrackingSchema,
	sessionId: string | null,
	captureContext: TrackingCaptureContext,
): Promise<{ message: string; status: TrackingStatus; requirement: TrackingRequirement }> {
	const dir = await ensureTrackingDir(cwd);
	const rawId = params.requirement_id?.trim();
	const requirementId = rawId === "" ? undefined : rawId;
	if (requirementId !== undefined && !isTrackingRequirementId(requirementId)) {
		throw new ToolError(`Invalid requirement_id "${requirementId}": expected treq_<id>.`);
	}
	if (params.status !== undefined && !isTrackingRequirementStatus(params.status)) {
		throw new ToolError(
			`Invalid requirement status "${String(params.status)}". Expected inbox|queued|active|blocked|deferred|done|dropped.`,
		);
	}
	const textParam = params.text === undefined ? undefined : params.text.trim();
	if (textParam === "") throw new ToolError("Requirement text must not be empty.");
	const statusParam = params.status;
	const priorityParam = optionalFieldText(params.priority);
	const reasonParam = optionalFieldText(params.reason);
	const ownerParam = optionalFieldText(params.owner);
	const refsParam = params.refs === undefined ? undefined : cleanRequirementRefs(params.refs);
	const sourceInput = params.source as TrackingRequirementSourceInput | undefined;

	let saved: TrackingRequirement | undefined;
	const status = await updateStatusLocked(
		dir,
		current => {
			const now = new Date().toISOString();
			if (requirementId !== undefined) {
				const existing = current.requirements.find(requirement => requirement.id === requirementId);
				if (!existing) throw new ToolError(`Requirement not found: ${requirementId}`);
				if (textParam !== undefined) existing.text = textParam;
				if (statusParam !== undefined) {
					if ((statusParam === "deferred" || statusParam === "dropped") && !(reasonParam ?? existing.reason)) {
						throw new ToolError(`Requirement status "${statusParam}" requires a reason.`);
					}
					existing.status = statusParam;
					if (statusParam === "done" || statusParam === "dropped") {
						existing.closedAt = existing.closedAt ?? now;
					} else {
						delete existing.closedAt;
					}
				}
				if (reasonParam !== undefined) existing.reason = reasonParam;
				if ((existing.status === "deferred" || existing.status === "dropped") && !existing.reason) {
					throw new ToolError(`Requirement status "${existing.status}" requires a reason.`);
				}
				if (priorityParam !== undefined) existing.priority = priorityParam;
				if (ownerParam !== undefined) existing.owner = ownerParam;
				if (refsParam !== undefined) existing.refs = refsParam;
				if (sourceInput !== undefined) {
					const source = captureRequirementSource(sourceInput, captureContext, textParam ?? existing.text);
					if (source !== undefined) existing.source = source;
				}
				existing.updatedAt = now;
				saved = existing;
				const closed = statusParam === "done" || statusParam === "dropped";
				return createTrackingActionRow({
					type: closed ? "requirement.closed" : "requirement.updated",
					actor: "agent",
					sessionId,
					requirementId: existing.id,
					action: closed
						? `requirement ${existing.id} closed (${existing.status})`
						: `requirement ${existing.id} updated`,
					detail: existing.text,
					refs: existing.refs,
				});
			}

			if (textParam === undefined) {
				throw new ToolError("text is required to create a requirement.");
			}
			const initialStatus = statusParam ?? "inbox";
			if ((initialStatus === "deferred" || initialStatus === "dropped") && !reasonParam) {
				throw new ToolError(`Requirement status "${initialStatus}" requires a reason.`);
			}
			let id = newTrackingRequirementId();
			while (current.requirements.some(requirement => requirement.id === id)) {
				id = newTrackingRequirementId();
			}
			const source = captureRequirementSource(sourceInput, captureContext, textParam);
			const requirement: TrackingRequirement = {
				id,
				text: textParam,
				status: initialStatus,
				...(priorityParam ? { priority: priorityParam } : {}),
				...(source ? { source } : {}),
				createdAt: now,
				updatedAt: now,
				...(initialStatus === "done" || initialStatus === "dropped" ? { closedAt: now } : {}),
				...(reasonParam ? { reason: reasonParam } : {}),
				...(ownerParam ? { owner: ownerParam } : {}),
				refs: refsParam ?? [],
			};
			current.requirements.push(requirement);
			saved = requirement;
			return createTrackingActionRow({
				type: "requirement.added",
				actor: "agent",
				sessionId,
				requirementId: requirement.id,
				action: `requirement ${requirement.id} added`,
				detail: requirement.text,
				refs: requirement.refs,
			});
		},
		sessionId,
	);
	await updateTrackingIndex(cwd);
	if (!saved) throw new Error("Requirement update did not produce a record.");
	const requirement = saved;
	return {
		message: `Requirement ${requirementId ? "updated" : "added"}: ${requirement.id} [${requirement.status}] ${requirement.text}`,
		status,
		requirement,
	};
}

/** One persisted user message offered to the resume/migration rebind scan. */
export interface TrackingRebindEntry {
	id: string;
	timestamp: string;
	turnIndex: number;
	text: string;
}

export interface TrackingRebindSession {
	sessionId?: string | null;
	conversationId?: string | null;
	segmentId?: string | null;
	historyId?: string | null;
	entries: readonly TrackingRebindEntry[];
}

export interface TrackingRebindResult {
	rebound: number;
	backfilled: number;
	fallback: number;
}

/** Extract user-authored persisted messages from session entries for rebinding. */
export function trackingRebindEntriesFromSessionEntries(entries: readonly SessionEntry[]): TrackingRebindEntry[] {
	const result: TrackingRebindEntry[] = [];
	let turnIndex = 0;
	for (const entry of entries) {
		if (entry.type !== "message") continue;
		const message = entry.message;
		if (message.role !== "user") continue;
		if (message.synthetic === true || message.attribution === "agent") continue;
		const text = userMessageText(entry);
		if (!text) continue;
		result.push({ id: entry.id, timestamp: entry.timestamp, turnIndex, text });
		turnIndex += 1;
	}
	return result;
}

/**
 * Rebind project tracking requirements after a session resume, segment
 * rotation, or v1→v2 migration rebuilt conversation/segment/entry IDs.
 *
 * Matches by still-valid entry ID or exact SHA-256 fingerprint (disambiguated
 * by timestamp/turn when the same text was sent more than once). A match
 * updates the primary IDs, appends the previous identity tuple to aliases,
 * sets `binding: "rebound"` (or `"exact"` when backfilling a pending queued
 * message), and logs a `requirement.rebound` action. No match keeps the
 * aliases, marks `binding: "fallback"`, and never deletes the requirement.
 */
export async function rebindTrackingRequirements(
	cwd: string,
	session: TrackingRebindSession,
): Promise<TrackingRebindResult> {
	const result: TrackingRebindResult = { rebound: 0, backfilled: 0, fallback: 0 };
	if (session.entries.length === 0) return result;
	const dir = getProjectTrackingDir(cwd);
	const statusPath = path.join(dir, STATUS_FILE);
	try {
		await fs.access(statusPath);
	} catch {
		return result;
	}
	const currentSessionId = session.sessionId ?? session.conversationId ?? session.segmentId ?? undefined;
	const newEntries = session.entries.map(entry => ({
		...entry,
		fingerprint: trackingTextFingerprint(entry.text),
	}));
	const byId = new Map(newEntries.map(entry => [entry.id, entry]));
	const byFingerprint = new Map<string, typeof newEntries>();
	for (const entry of newEntries) {
		const bucket = byFingerprint.get(entry.fingerprint);
		if (bucket) bucket.push(entry);
		else byFingerprint.set(entry.fingerprint, [entry]);
	}

	return await withFileLock(trackingLockPath(dir), async () => {
		let raw: unknown;
		try {
			raw = await Bun.file(statusPath).json();
		} catch {
			return result;
		}
		const status = normalizeTrackingStatus(raw);
		if (!status || status.requirements.length === 0) return result;
		const now = new Date().toISOString();
		const events: TrackingAction[] = [];
		let changed = false;

		for (const requirement of status.requirements) {
			const source = requirement.source;
			if (!source) continue;
			const oldTuple = trackingSourceIdentity(source);
			const directEntry = source.entryId ? byId.get(source.entryId) : undefined;
			const directEntryValid =
				directEntry !== undefined &&
				(source.fingerprint === undefined || trackingTextFingerprint(directEntry.text) === source.fingerprint);
			const primaryMatchesCurrent =
				directEntryValid &&
				source.sessionId === currentSessionId &&
				(source.segmentId === undefined ||
					session.segmentId === undefined ||
					source.segmentId === session.segmentId) &&
				(source.conversationId === undefined ||
					session.conversationId === undefined ||
					source.conversationId === session.conversationId);
			if (source.binding === "exact" && primaryMatchesCurrent) continue;

			let match: (typeof newEntries)[number] | undefined;
			if (directEntryValid) {
				match = directEntry;
			} else if (source.fingerprint) {
				let candidates = byFingerprint.get(source.fingerprint) ?? [];
				if (candidates.length > 1 && source.timestamp) {
					const byTime = candidates.filter(candidate => candidate.timestamp === source.timestamp);
					if (byTime.length > 0) candidates = byTime;
				}
				if (candidates.length > 1 && source.turnIndex !== undefined) {
					const byTurn = candidates.filter(candidate => candidate.turnIndex === source.turnIndex);
					if (byTurn.length > 0) candidates = byTurn;
				}
				if (candidates.length === 1) match = candidates[0];
			}

			if (match) {
				const nextSessionId = currentSessionId ?? source.sessionId;
				const nextConversationId = session.conversationId ?? source.conversationId;
				const nextSegmentId = session.segmentId ?? source.segmentId;
				const newTuple: TrackingSourceAlias = {
					...(nextSessionId ? { sessionId: nextSessionId } : {}),
					...(nextConversationId ? { conversationId: nextConversationId } : {}),
					...(nextSegmentId ? { segmentId: nextSegmentId } : {}),
					entryId: match.id,
					...(session.historyId ? { historyId: session.historyId } : {}),
				};
				const oldKey = trackingSourceAliasKey(oldTuple);
				const newKey = trackingSourceAliasKey(newTuple);
				const aliases = normalizeSourceAliases([
					...source.aliases,
					...(Object.keys(oldTuple).length > 0 && oldKey !== newKey ? [oldTuple] : []),
				]);
				const backfill =
					source.binding === "pending" ||
					(source.binding === "fallback" && directEntryValid && source.sessionId === currentSessionId);
				const binding: TrackingRequirementBinding = backfill ? "exact" : "rebound";
				const nextSource: TrackingRequirementSource = {
					...source,
					...(nextSessionId ? { sessionId: nextSessionId } : {}),
					...(nextConversationId ? { conversationId: nextConversationId } : {}),
					...(nextSegmentId ? { segmentId: nextSegmentId } : {}),
					entryId: match.id,
					...(session.historyId ? { historyId: session.historyId } : {}),
					turnIndex: match.turnIndex,
					timestamp: source.timestamp ?? match.timestamp,
					binding,
					fingerprint: source.fingerprint ?? trackingTextFingerprint(match.text),
					aliases,
					fallback: source.fallback ?? trackingFallbackFromText(match.text),
				};
				if (JSON.stringify(nextSource) !== JSON.stringify(source)) {
					requirement.source = nextSource;
					requirement.updatedAt = now;
					changed = true;
					if (backfill) result.backfilled += 1;
					else result.rebound += 1;
					events.push(
						createTrackingActionRow({
							type: "requirement.rebound",
							actor: "system",
							sessionId: currentSessionId,
							requirementId: requirement.id,
							action: backfill
								? `requirement ${requirement.id} entry backfilled`
								: `requirement ${requirement.id} rebound`,
							detail: `${oldTuple.entryId ?? "no-entry"} -> ${match.id}`,
							refs: requirement.refs,
						}),
					);
				}
				continue;
			}

			const staleEntry = source.entryId !== undefined && !directEntryValid;
			if (source.binding !== "fallback" || staleEntry) {
				const aliases = normalizeSourceAliases([
					...source.aliases,
					...(Object.keys(oldTuple).length > 0 ? [oldTuple] : []),
				]);
				const fallback = source.fallback ?? trackingFallbackFromText(requirement.text);
				const nextSource: TrackingRequirementSource = {
					...source,
					binding: "fallback",
					aliases,
					...(fallback ? { fallback } : {}),
				};
				if (JSON.stringify(nextSource) !== JSON.stringify(source)) {
					requirement.source = nextSource;
					requirement.updatedAt = now;
					changed = true;
					result.fallback += 1;
				}
			}
		}

		if (!changed) return result;
		status.lastUpdated = now;
		status.lastSessionId = currentSessionId ?? status.lastSessionId ?? null;
		await writeJsonFileAtomically(statusPath, status);
		for (const event of events) appendTrackingActionRow(dir, JSON.stringify(event));
		return result;
	});
}

// =============================================================================
// Tool
// =============================================================================

export class TrackingTool implements AgentTool<typeof trackingSchema, TrackingToolDetails> {
	readonly name = "tracking_update";
	readonly label = M.toolTrackingLabel;
	readonly description = trackingDescription;
	readonly parameters = trackingSchema;
	readonly approval = "read" as const;
	readonly loadMode = "discoverable" as const;
	// Sibling calls in one batch would otherwise read-modify-write the same
	// status.json concurrently; the file lease covers other processes, this
	// covers the in-process batch.
	readonly concurrency = "exclusive";
	readonly summary = M.toolTrackingSummary;

	constructor(private readonly session: ToolSession) {}

	async execute(_id: string, params: TrackingSchema): Promise<AgentToolResult<TrackingToolDetails>> {
		const cwd = this.session.cwd;
		const sessionId = this.session.getSessionId?.() ?? null;

		try {
			// The main session owns the canonical documents. A worker may append
			// activity through log_action, but must never overwrite the main
			// session's status/index/plan state; the mode prompt says so, this enforces it.
			const writerId = this.session.getAgentId?.() ?? null;
			if (params.op !== "log_action" && writerId !== null && writerId !== MAIN_AGENT_ID) {
				throw new ToolError(
					`Only the main session may write canonical tracking documents; ` +
						`use \`log_action\` to append activity from ${writerId}.`,
				);
			}
			let message: string;
			let op: TrackingOperation = params.op;
			let extra: Partial<TrackingToolDetails> = {};
			switch (params.op) {
				case "update_status": {
					const outcome = await handleUpdateStatus(cwd, params, sessionId);
					message = outcome.message;
					extra = { status: outcome.status };
					break;
				}
				case "update_index": {
					const outcome = await handleUpdateIndex(cwd, params);
					message = outcome.message;
					extra = { indexPath: outcome.indexPath };
					break;
				}
				case "log_action": {
					const outcome = await handleLogAction(cwd, params, sessionId);
					message = outcome.message;
					extra = { action: outcome.action };
					break;
				}
				case "sync_plan": {
					const outcome = await handleSyncPlan(cwd, params, sessionId);
					message = outcome.message;
					extra = { planName: outcome.planName, planPath: outcome.planPath };
					break;
				}
				case "sync_todo": {
					const outcome = await handleSyncTodo(cwd, this.session.getTodoPhases?.() ?? [], sessionId);
					message = outcome.message;
					extra = { stage: outcome.stage, phases: outcome.phases };
					break;
				}
				case "upsert_requirement": {
					const sessionManager = this.session.sessionManager;
					const captureContext: TrackingCaptureContext = {
						sessionId: sessionId ?? sessionManager?.getSessionId?.() ?? null,
						entries: sessionManager ? sessionManager.getEntries() : undefined,
						hasSessionManager: sessionManager !== undefined,
					};
					const outcome = await handleUpsertRequirement(cwd, params, sessionId, captureContext);
					message = outcome.message;
					extra = { status: outcome.status, requirement: outcome.requirement };
					break;
				}
				default:
					op = params.op;
					throw new Error(`Unknown operation: ${params.op}`);
			}

			return {
				content: [{ type: "text", text: message }],
				details: {
					op,
					path: getProjectTrackingDir(cwd),
					message,
					...extra,
				},
			};
		} catch (err) {
			const errorMsg = err instanceof Error ? err.message : String(err);
			logger.error("tracking_update failed", { error: errorMsg, op: params.op });
			return {
				content: [{ type: "text", text: `tracking_update error: ${errorMsg}` }],
				isError: true,
				details: {
					op: params.op,
					path: getProjectTrackingDir(cwd),
					message: errorMsg,
				},
			};
		}
	}
}
