/**
 * Shared project-tracking record schema (v2) and normalizers.
 *
 * `<project>/.zeta/tracking/status.json` and the action log are versioned
 * records. Existing unversioned files are read as legacy v1 and normalized in
 * memory; nothing is rewritten on read. The `tracking_update` tool, the Web
 * Gateway and the TUI presenter all consume these types so the tool and its
 * readers cannot drift apart.
 */
import { createHash, randomUUID } from "node:crypto";
import { isRecord } from "@linxiraos/pi-utils";

export const TRACKING_SCHEMA_VERSION = 2 as const;
export const TRACKING_REQUIREMENT_EXCERPT_MAX = 1000;
export const TRACKING_REQUIREMENT_ID_RE = /^treq_[A-Za-z0-9_-]+$/;
export const TRACKING_ACTION_ID_RE = /^evt_[A-Za-z0-9_-]+$/;

export const TRACKING_REQUIREMENT_STATUSES = [
	"inbox",
	"queued",
	"active",
	"blocked",
	"deferred",
	"done",
	"dropped",
] as const;

export type TrackingRequirementStatus = (typeof TRACKING_REQUIREMENT_STATUSES)[number];

export const TRACKING_REQUIREMENT_BINDINGS = ["exact", "pending", "rebound", "fallback"] as const;

export type TrackingRequirementBinding = (typeof TRACKING_REQUIREMENT_BINDINGS)[number];

export const TRACKING_ACTION_TYPES = [
	"requirement.added",
	"requirement.updated",
	"requirement.rebound",
	"requirement.closed",
	"status.updated",
	"action.logged",
	"phase.complete",
	"plan.synced",
	"compaction.recorded",
] as const;

export type TrackingActionType = (typeof TRACKING_ACTION_TYPES)[number];

/** Mirrored todo-phase state (legacy `sync_todo` mirror). */
export interface TrackingPhase {
	name: string;
	status: "pending" | "in_progress" | "completed";
}

/** Previous identity tuple kept after a resume/migration rebind. */
export interface TrackingSourceAlias {
	sessionId?: string;
	conversationId?: string;
	segmentId?: string;
	entryId?: string;
	historyId?: string;
}

/** Bounded verbatim prefix of the user text for deleted-session resilience. */
export interface TrackingSourceFallback {
	excerpt: string;
	originalLength: number;
	truncated: boolean;
}

/** Provenance of a requirement, bound to a persisted user message when possible. */
export interface TrackingRequirementSource {
	kind: string;
	sessionId?: string;
	entryId?: string;
	segmentId?: string;
	conversationId?: string;
	turnIndex?: number;
	historyId?: string;
	platformMessageId?: string;
	timestamp?: string;
	binding: TrackingRequirementBinding;
	/** SHA-256 (`sha256:<lowercase hex>`) of the exact persisted user-authored text. */
	fingerprint?: string;
	aliases: TrackingSourceAlias[];
	fallback?: TrackingSourceFallback;
}

export interface TrackingRequirement {
	id: string;
	text: string;
	status: TrackingRequirementStatus;
	priority?: string;
	source?: TrackingRequirementSource;
	createdAt: string;
	updatedAt: string;
	closedAt?: string;
	reason?: string;
	owner?: string;
	refs: string[];
}

export interface TrackingStatus {
	schemaVersion: typeof TRACKING_SCHEMA_VERSION;
	phase: string;
	progress: string;
	blockers: string[];
	decisions: string[];
	requirements: TrackingRequirement[];
	lastUpdated: string;
	/** Present: what is active right now, including live user amendments. */
	now?: string;
	/** Future: immediate next steps (not the long-term todo checklist). */
	next?: string[];
	/** Current todo phase name (legacy sync_todo mirror). */
	stage?: string;
	/** Ordered todo-phase mirror (legacy sync_todo mirror). */
	phases?: TrackingPhase[];
	/** Session that last wrote tracking state. */
	lastSessionId?: string | null;
}

export interface TrackingAction {
	schemaVersion: 1 | 2;
	id?: string;
	timestamp: string;
	type?: TrackingActionType;
	actor?: string;
	sessionId?: string;
	requirementId?: string;
	/** Legacy human summary; always present on v2 rows for existing readers. */
	action: string;
	detail?: string;
	refs: string[];
}

/** Shape accepted from callers when creating/updating a requirement source. */
export interface TrackingRequirementSourceInput {
	kind?: string;
	sessionId?: string;
	entryId?: string;
	segmentId?: string;
	conversationId?: string;
	turnIndex?: number;
	historyId?: string;
	platformMessageId?: string;
	timestamp?: string;
	binding?: TrackingRequirementBinding;
	fingerprint?: string;
	aliases?: TrackingSourceAlias[];
	fallback?: Partial<TrackingSourceFallback>;
}

export function isTrackingRequirementStatus(value: unknown): value is TrackingRequirementStatus {
	return typeof value === "string" && (TRACKING_REQUIREMENT_STATUSES as readonly string[]).includes(value);
}

export function isTrackingRequirementBinding(value: unknown): value is TrackingRequirementBinding {
	return typeof value === "string" && (TRACKING_REQUIREMENT_BINDINGS as readonly string[]).includes(value);
}

export function isTrackingActionType(value: unknown): value is TrackingActionType {
	return typeof value === "string" && (TRACKING_ACTION_TYPES as readonly string[]).includes(value);
}

export function isTrackingRequirementId(value: unknown): value is string {
	return typeof value === "string" && TRACKING_REQUIREMENT_ID_RE.test(value);
}

export function newTrackingRequirementId(): string {
	return `treq_${randomUUID().replaceAll("-", "").slice(0, 12)}`;
}

export function newTrackingActionId(): string {
	return `evt_${randomUUID().replaceAll("-", "").slice(0, 12)}`;
}

/** SHA-256 of exact user-authored text, UTF-8, in `sha256:<lowercase hex>` form. */
export function trackingTextFingerprint(text: string): string {
	return `sha256:${createHash("sha256").update(text, "utf8").digest("hex")}`;
}

/** Accept a bare SHA-256 or a `sha256:<hex>` spelling and return canonical `sha256:<hex>`. */
export function normalizeFingerprint(value: unknown): string | undefined {
	if (typeof value !== "string") return undefined;
	const match = /^(?:sha256:)?([a-f0-9]{64})$/i.exec(value.trim());
	return match ? `sha256:${match[1]!.toLowerCase()}` : undefined;
}

function optionalString(value: unknown): string | undefined {
	if (typeof value !== "string") return undefined;
	const trimmed = value.trim();
	return trimmed === "" ? undefined : trimmed;
}

function optionalTimestamp(value: unknown): string | undefined {
	if (typeof value !== "string") return undefined;
	const trimmed = value.trim();
	return trimmed === "" ? undefined : trimmed;
}

function stringArray(value: unknown): string[] {
	if (!Array.isArray(value)) return [];
	return value
		.filter((item): item is string => typeof item === "string")
		.map(item => item.trim())
		.filter(Boolean);
}

/** Verbatim prefix bounded to {@link TRACKING_REQUIREMENT_EXCERPT_MAX} characters. */
export function trackingFallbackFromText(text: string): TrackingSourceFallback {
	const excerpt =
		text.length > TRACKING_REQUIREMENT_EXCERPT_MAX ? text.slice(0, TRACKING_REQUIREMENT_EXCERPT_MAX) : text;
	return {
		excerpt,
		originalLength: text.length,
		truncated: text.length > excerpt.length,
	};
}

export function normalizeTrackingFallback(value: unknown): TrackingSourceFallback | undefined {
	if (!isRecord(value)) return undefined;
	const excerpt = typeof value.excerpt === "string" ? value.excerpt : "";
	const bounded = excerpt.slice(0, TRACKING_REQUIREMENT_EXCERPT_MAX);
	const rawLength =
		typeof value.originalLength === "number" && Number.isFinite(value.originalLength)
			? Math.max(0, Math.trunc(value.originalLength))
			: bounded.length;
	const originalLength = Math.max(rawLength, bounded.length);
	const truncated = typeof value.truncated === "boolean" ? value.truncated : originalLength > bounded.length;
	return { excerpt: bounded, originalLength, truncated };
}

export function normalizeSourceAlias(value: unknown): TrackingSourceAlias | undefined {
	if (!isRecord(value)) return undefined;
	const alias: TrackingSourceAlias = {
		...(optionalString(value.sessionId) ? { sessionId: optionalString(value.sessionId) } : {}),
		...(optionalString(value.conversationId) ? { conversationId: optionalString(value.conversationId) } : {}),
		...(optionalString(value.segmentId) ? { segmentId: optionalString(value.segmentId) } : {}),
		...(optionalString(value.entryId) ? { entryId: optionalString(value.entryId) } : {}),
		...(optionalString(value.historyId) ? { historyId: optionalString(value.historyId) } : {}),
	};
	return Object.keys(alias).length > 0 ? alias : undefined;
}

export function trackingSourceAliasKey(alias: TrackingSourceAlias): string {
	return JSON.stringify([
		alias.sessionId ?? "",
		alias.conversationId ?? "",
		alias.segmentId ?? "",
		alias.entryId ?? "",
		alias.historyId ?? "",
	]);
}

export function normalizeSourceAliases(value: unknown): TrackingSourceAlias[] {
	if (!Array.isArray(value)) return [];
	const seen = new Set<string>();
	const aliases: TrackingSourceAlias[] = [];
	for (const item of value) {
		const alias = normalizeSourceAlias(item);
		if (!alias) continue;
		const key = trackingSourceAliasKey(alias);
		if (seen.has(key)) continue;
		seen.add(key);
		aliases.push(alias);
	}
	return aliases;
}

export interface NormalizeRequirementSourceOptions {
	/** Requirement statement used to build a bounded fallback when no excerpt exists. */
	fallbackText?: string;
	/**
	 * Capture-time validation: missing session/entry is stored as
	 * `binding: "fallback"` instead of a dangling reference. Default true.
	 */
	enforceCapture?: boolean;
}

export function normalizeRequirementSource(
	value: unknown,
	options: NormalizeRequirementSourceOptions = {},
): TrackingRequirementSource | undefined {
	if (!isRecord(value)) return undefined;
	const kind = optionalString(value.kind) ?? "user";
	const sessionId = optionalString(value.sessionId);
	const entryId = optionalString(value.entryId);
	const segmentId = optionalString(value.segmentId);
	const conversationId = optionalString(value.conversationId);
	const historyId = optionalString(value.historyId);
	const platformMessageId = optionalString(value.platformMessageId);
	const timestamp = optionalTimestamp(value.timestamp);
	const turnIndex =
		typeof value.turnIndex === "number" && Number.isFinite(value.turnIndex) && value.turnIndex >= 0
			? Math.trunc(value.turnIndex)
			: undefined;
	const fingerprint = normalizeFingerprint(value.fingerprint);
	const aliases = normalizeSourceAliases(value.aliases);
	const rawFallback = normalizeTrackingFallback(value.fallback);
	const fallback =
		rawFallback ??
		(options.fallbackText !== undefined && kind === "user"
			? trackingFallbackFromText(options.fallbackText)
			: undefined);

	let binding: TrackingRequirementBinding = isTrackingRequirementBinding(value.binding)
		? value.binding
		: sessionId && entryId
			? "exact"
			: "fallback";

	if (options.enforceCapture !== false) {
		if ((binding === "exact" || binding === "rebound") && (!sessionId || !entryId)) {
			binding = "fallback";
		}
		if (binding === "pending" && !sessionId) {
			binding = "fallback";
		}
	}

	return {
		kind,
		...(sessionId ? { sessionId } : {}),
		...(entryId ? { entryId } : {}),
		...(segmentId ? { segmentId } : {}),
		...(conversationId ? { conversationId } : {}),
		...(turnIndex !== undefined ? { turnIndex } : {}),
		...(historyId ? { historyId } : {}),
		...(platformMessageId ? { platformMessageId } : {}),
		...(timestamp ? { timestamp } : {}),
		binding,
		...(fingerprint ? { fingerprint } : {}),
		aliases,
		...(fallback ? { fallback } : {}),
	};
}

export function normalizeTrackingRequirement(value: unknown): TrackingRequirement | undefined {
	if (!isRecord(value)) return undefined;
	const id = optionalString(value.id);
	const text = typeof value.text === "string" ? value.text.trim() : "";
	if (!id || !text) return undefined;
	const status = isTrackingRequirementStatus(value.status) ? value.status : "inbox";
	const source = normalizeRequirementSource(value.source);
	const createdAt = optionalTimestamp(value.createdAt) ?? optionalTimestamp(value.updatedAt) ?? "";
	const updatedAt = optionalTimestamp(value.updatedAt) ?? createdAt;
	const closedAt = optionalTimestamp(value.closedAt);
	const reason = optionalString(value.reason);
	const owner = optionalString(value.owner);
	const priority = optionalString(value.priority);
	return {
		id,
		text,
		status,
		...(priority ? { priority } : {}),
		...(source ? { source } : {}),
		createdAt,
		updatedAt,
		...(closedAt ? { closedAt } : {}),
		...(reason ? { reason } : {}),
		...(owner ? { owner } : {}),
		refs: stringArray(value.refs),
	};
}

export function normalizeTrackingPhases(value: unknown): TrackingPhase[] | undefined {
	if (!Array.isArray(value)) return undefined;
	const phases: TrackingPhase[] = [];
	for (const row of value) {
		if (!isRecord(row)) continue;
		if (typeof row.name !== "string") continue;
		const status =
			row.status === "completed" || row.status === "in_progress" || row.status === "pending"
				? row.status
				: "pending";
		phases.push({ name: row.name, status });
	}
	return phases.length > 0 ? phases : undefined;
}

/**
 * Normalize a status document (v2 or legacy unversioned v1) into the current
 * in-memory shape. Returns `null` only when the input is not an object.
 */
export function normalizeTrackingStatus(value: unknown): TrackingStatus | null {
	if (!isRecord(value)) return null;
	const requirements: TrackingRequirement[] = [];
	if (Array.isArray(value.requirements)) {
		for (const item of value.requirements) {
			const requirement = normalizeTrackingRequirement(item);
			if (requirement) requirements.push(requirement);
		}
	}
	const phases = normalizeTrackingPhases(value.phases);
	const next = Array.isArray(value.next)
		? value.next.filter((item): item is string => typeof item === "string")
		: undefined;
	const now = typeof value.now === "string" ? value.now : undefined;
	const stage = typeof value.stage === "string" ? value.stage : undefined;
	const lastSessionId =
		typeof value.lastSessionId === "string" || value.lastSessionId === null ? value.lastSessionId : undefined;
	return {
		schemaVersion: TRACKING_SCHEMA_VERSION,
		phase: typeof value.phase === "string" ? value.phase : "",
		progress: typeof value.progress === "string" ? value.progress : "",
		blockers: stringArray(value.blockers),
		decisions: stringArray(value.decisions),
		requirements,
		lastUpdated: typeof value.lastUpdated === "string" ? value.lastUpdated : "",
		...(now !== undefined ? { now } : {}),
		...(next !== undefined ? { next } : {}),
		...(stage !== undefined ? { stage } : {}),
		...(phases ? { phases } : {}),
		...(lastSessionId !== undefined ? { lastSessionId } : {}),
	};
}

export function defaultTrackingStatus(lastUpdated: string = new Date().toISOString()): TrackingStatus {
	return {
		schemaVersion: TRACKING_SCHEMA_VERSION,
		phase: "",
		progress: "",
		blockers: [],
		decisions: [],
		requirements: [],
		lastUpdated,
	};
}

/**
 * Normalize one action-log row. Legacy `{timestamp, action, detail}` rows keep
 * their fields and are marked `schemaVersion: 1`; typed v2 rows carry the full
 * event fields.
 */
export function normalizeTrackingActionRow(value: unknown): TrackingAction | null {
	let raw: unknown = value;
	if (typeof raw === "string") {
		try {
			raw = JSON.parse(raw);
		} catch {
			return null;
		}
	}
	if (!isRecord(raw)) return null;
	const action =
		typeof raw.action === "string" && raw.action.trim() !== ""
			? raw.action
			: typeof raw.type === "string"
				? raw.type
				: "";
	if (action === "") return null;
	const timestamp = typeof raw.timestamp === "string" ? raw.timestamp : "";
	const schemaVersion = raw.schemaVersion === 2 ? 2 : 1;
	const id = optionalString(raw.id);
	const type = isTrackingActionType(raw.type) ? raw.type : undefined;
	const actor = optionalString(raw.actor);
	const sessionId = optionalString(raw.sessionId);
	const requirementId = optionalString(raw.requirementId);
	const detail = typeof raw.detail === "string" ? raw.detail : undefined;
	return {
		schemaVersion,
		...(id ? { id } : {}),
		timestamp,
		...(type ? { type } : {}),
		...(actor ? { actor } : {}),
		...(sessionId ? { sessionId } : {}),
		...(requirementId ? { requirementId } : {}),
		action,
		...(detail !== undefined ? { detail } : {}),
		refs: stringArray(raw.refs),
	};
}

export interface CreateTrackingActionInput {
	type: TrackingActionType;
	actor?: string;
	sessionId?: string | null;
	requirementId?: string;
	action: string;
	detail?: string;
	refs?: readonly string[];
	timestamp?: string;
}

export function createTrackingActionRow(input: CreateTrackingActionInput): TrackingAction {
	return {
		schemaVersion: TRACKING_SCHEMA_VERSION,
		id: newTrackingActionId(),
		timestamp: input.timestamp ?? new Date().toISOString(),
		type: input.type,
		actor: input.actor ?? "agent",
		...(input.sessionId ? { sessionId: input.sessionId } : {}),
		...(input.requirementId ? { requirementId: input.requirementId } : {}),
		action: input.action,
		...(input.detail !== undefined && input.detail !== "" ? { detail: input.detail } : {}),
		refs: [...(input.refs ?? [])],
	};
}

/** Identity tuple of a source, used as a previous-identity alias. */
export function trackingSourceIdentity(source: TrackingRequirementSource): TrackingSourceAlias {
	return {
		...(source.sessionId ? { sessionId: source.sessionId } : {}),
		...(source.conversationId ? { conversationId: source.conversationId } : {}),
		...(source.segmentId ? { segmentId: source.segmentId } : {}),
		...(source.entryId ? { entryId: source.entryId } : {}),
		...(source.historyId ? { historyId: source.historyId } : {}),
	};
}

export function trackingAliasIsEmpty(alias: TrackingSourceAlias): boolean {
	return Object.keys(alias).length === 0;
}
