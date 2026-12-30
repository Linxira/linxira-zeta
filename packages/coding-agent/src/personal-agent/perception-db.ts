/**
 * Personal-agent perception registry and observation persistence (ADR-0232/0241).
 *
 * Reuses the single `~/.zeta/agent/personal-agent.db` (same path/WAL/0600 pattern
 * as ingress-db) and only adds tables; no second database or scheduler.
 *
 * Host API notes:
 * - Layers may be `source: "internal"` (temporary custom layers created directly
 *   by host/main-agent code, no plugin required) or `source: "plugin"`.
 * - The model has no API here to write sense values. Sense deltas are only
 *   produced by `observe()` from validated point values through a validated
 *   deterministic mapping, and every applied delta is written to the audit table.
 * - Counts, field depth, payload size, and TTL are host-bounded.
 */
import * as fs from "node:fs";
import * as path from "node:path";
import { Database, type SQLQueryBindings } from "bun:sqlite";
import { personalAgentDbPath, personalWorkspaceKey } from "./ingress-db";
import {
	evaluatePerceptionPoint,
	isPerceptionSense,
	PERCEPTION_LIMITS,
	type PerceptionEvaluation,
	type PerceptionFieldDef,
	type PerceptionLayerDef,
	type PerceptionLayerInput,
	type PerceptionMappingRule,
	type PerceptionMode,
	type PerceptionPointDef,
	validatePerceptionLayer,
	validatePerceptionValues,
} from "./perception";

export const SENSE_MIN = 0;
export const SENSE_MAX = 100;
export const SENSE_DEFAULT_VALUE = 50;

export const PERCEPTION_DB_LIMITS = {
	maxObservations: 1024,
	maxReaders: 1000,
} as const;

export interface PerceptionScope {
	workspaceRoot: string;
	agentId: string;
}

export interface PerceptionObservationRow {
	id: number;
	workspaceKey: string;
	agentId: string;
	layerId: string;
	pointId: string;
	sense: "energy" | "patience" | "curiosity" | "social" | "mood" | "none";
	mode: PerceptionMode;
	values: Record<string, string | number | boolean>;
	delta: number;
	applied: boolean;
	skipped?: string;
	eventId?: string;
	observedAt: number;
	expiresAt?: number;
}

export interface PerceptionAuditRow {
	id: number;
	workspaceKey: string;
	agentId: string;
	layerId: string;
	pointId: string;
	sense: string;
	delta: number;
	beforeValue: number;
	afterValue: number;
	reason: string;
	source: string;
	eventId?: string;
	observationId?: number;
	at: number;
}

export interface SenseStateRow {
	workspaceKey: string;
	agentId: string;
	sense: "energy" | "patience" | "curiosity" | "social" | "mood";
	value: number;
	updatedAt: number;
}

interface LayerRow {
	workspace_key: string;
	agent_id: string;
	layer_id: string;
	label: string;
	source: string;
	plugin_id: string | null;
	created_by: string;
	consent: number;
	ttl_ms: number | null;
	created_at: number;
	expires_at: number | null;
	enabled: number;
}

interface PointRow {
	workspace_key: string;
	agent_id: string;
	layer_id: string;
	point_id: string;
	label: string;
	target: string;
	mode: string;
	fields_json: string;
	mapping_json: string | null;
	ttl_ms: number | null;
	consent: number;
	enabled: number;
}

interface ObservationDbRow {
	id: number;
	workspace_key: string;
	agent_id: string;
	layer_id: string;
	point_id: string;
	sense: string;
	mode: string;
	values_json: string;
	delta: number;
	applied: number;
	skipped: string | null;
	event_id: string | null;
	observed_at: number;
	expires_at: number | null;
}

interface AuditDbRow {
	id: number;
	workspace_key: string;
	agent_id: string;
	layer_id: string;
	point_id: string;
	sense: string;
	delta: number;
	before_value: number;
	after_value: number;
	reason: string;
	source: string;
	event_id: string | null;
	observation_id: number | null;
	created_at: number;
}

interface SenseStateDbRow {
	workspace_key: string;
	agent_id: string;
	sense: string;
	value: number;
	updated_at: number;
}

function requireText(value: unknown, field: string): string {
	if (typeof value !== "string" || value.trim().length === 0) {
		throw new Error(`Personal-agent perception ${field} is required.`);
	}
	return value.trim();
}

function requireScope(scope: PerceptionScope): { workspaceKey: string; agentId: string } {
	return {
		workspaceKey: personalWorkspaceKey(requireText(scope.workspaceRoot, "workspaceRoot")),
		agentId: requireText(scope.agentId, "agentId"),
	};
}

function parseJson<T>(text: string | null, fallback: T): T {
	if (!text) return fallback;
	try {
		return JSON.parse(text) as T;
	} catch {
		return fallback;
	}
}

function layerFromRow(row: LayerRow, points: PerceptionPointDef[]): PerceptionLayerDef {
	return {
		layerId: row.layer_id,
		label: row.label,
		source: row.source === "plugin" ? "plugin" : "internal",
		...(row.plugin_id !== null ? { pluginId: row.plugin_id } : {}),
		createdBy: row.created_by,
		consent: row.consent === 1,
		...(row.ttl_ms !== null ? { ttlMs: row.ttl_ms } : {}),
		createdAt: row.created_at,
		...(row.expires_at !== null ? { expiresAt: row.expires_at } : {}),
		enabled: row.enabled === 1,
		points,
	};
}

function pointFromRow(row: PointRow): PerceptionPointDef {
	const fields = parseJson<PerceptionFieldDef[]>(row.fields_json, []);
	const mapping = parseJson<PerceptionMappingRule[] | null>(row.mapping_json, null);
	return {
		pointId: row.point_id,
		layerId: row.layer_id,
		label: row.label,
		target: row.target === "none" ? "none" : (row.target as PerceptionPointDef["target"]),
		mode: row.mode === "active" ? "active" : "passive",
		fields,
		...(mapping && mapping.length > 0 ? { mapping } : {}),
		...(row.ttl_ms !== null ? { ttlMs: row.ttl_ms } : {}),
		consent: row.consent === 1,
		enabled: row.enabled === 1,
	};
}

function observationFromRow(row: ObservationDbRow): PerceptionObservationRow {
	return {
		id: row.id,
		workspaceKey: row.workspace_key,
		agentId: row.agent_id,
		layerId: row.layer_id,
		pointId: row.point_id,
		sense: row.sense as PerceptionObservationRow["sense"],
		mode: row.mode === "active" ? "active" : "passive",
		values: parseJson<Record<string, string | number | boolean>>(row.values_json, {}),
		delta: row.delta,
		applied: row.applied === 1,
		...(row.skipped !== null ? { skipped: row.skipped } : {}),
		...(row.event_id !== null ? { eventId: row.event_id } : {}),
		observedAt: row.observed_at,
		...(row.expires_at !== null ? { expiresAt: row.expires_at } : {}),
	};
}

function auditFromRow(row: AuditDbRow): PerceptionAuditRow {
	return {
		id: row.id,
		workspaceKey: row.workspace_key,
		agentId: row.agent_id,
		layerId: row.layer_id,
		pointId: row.point_id,
		sense: row.sense,
		delta: row.delta,
		beforeValue: row.before_value,
		afterValue: row.after_value,
		reason: row.reason,
		source: row.source,
		...(row.event_id !== null ? { eventId: row.event_id } : {}),
		...(row.observation_id !== null ? { observationId: row.observation_id } : {}),
		at: row.created_at,
	};
}

export interface PerceptionObserveInput {
	layerId: string;
	pointId: string;
	/** Raw custom field values; validated against the point's typed field definitions. */
	values: Record<string, unknown>;
	/** Optional host event/dedupe reference copied to observation and audit rows. */
	eventId?: string;
	/** Evaluation time (epoch ms); tests inject it. Defaults to `Date.now()`. */
	at?: number;
}

export interface PerceptionObservationResult {
	observationId: number;
	evaluation: PerceptionEvaluation;
}

export interface PerceptionListObservationsFilter {
	layerId?: string;
	pointId?: string;
	includeExpired?: boolean;
	/** Clock used for the expiry visibility check; defaults to `Date.now()`. */
	now?: number;
	limit?: number;
}

export interface PerceptionListAuditFilter {
	sense?: string;
	layerId?: string;
	limit?: number;
}

export class PersonalAgentPerceptionStore {
	readonly #db: Database;
	readonly #dbPath: string;

	constructor(dbPath: string) {
		this.#dbPath = dbPath;
		this.#db = new Database(dbPath);
		this.#db.exec("PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;");
		this.#migrate();
		try {
			fs.chmodSync(dbPath, 0o600);
		} catch {
			// Best-effort on filesystems without POSIX permissions.
		}
	}

	#migrate(): void {
		this.#db.exec(`
			CREATE TABLE IF NOT EXISTS personal_perception_layers (
				workspace_key TEXT NOT NULL,
				agent_id TEXT NOT NULL,
				layer_id TEXT NOT NULL,
				label TEXT NOT NULL,
				source TEXT NOT NULL,
				plugin_id TEXT,
				created_by TEXT NOT NULL,
				consent INTEGER NOT NULL DEFAULT 0,
				ttl_ms INTEGER,
				created_at INTEGER NOT NULL,
				expires_at INTEGER,
				enabled INTEGER NOT NULL DEFAULT 1,
				PRIMARY KEY(workspace_key, agent_id, layer_id)
			);
			CREATE TABLE IF NOT EXISTS personal_perception_points (
				workspace_key TEXT NOT NULL,
				agent_id TEXT NOT NULL,
				layer_id TEXT NOT NULL,
				point_id TEXT NOT NULL,
				label TEXT NOT NULL,
				target TEXT NOT NULL,
				mode TEXT NOT NULL,
				fields_json TEXT NOT NULL,
				mapping_json TEXT,
				ttl_ms INTEGER,
				consent INTEGER NOT NULL DEFAULT 0,
				enabled INTEGER NOT NULL DEFAULT 1,
				PRIMARY KEY(workspace_key, agent_id, layer_id, point_id)
			);
			CREATE INDEX IF NOT EXISTS personal_perception_points_layer
				ON personal_perception_points(workspace_key, agent_id, layer_id);
			CREATE TABLE IF NOT EXISTS personal_perception_observations (
				id INTEGER PRIMARY KEY AUTOINCREMENT,
				workspace_key TEXT NOT NULL,
				agent_id TEXT NOT NULL,
				layer_id TEXT NOT NULL,
				point_id TEXT NOT NULL,
				sense TEXT NOT NULL,
				mode TEXT NOT NULL,
				values_json TEXT NOT NULL,
				delta INTEGER NOT NULL,
				applied INTEGER NOT NULL,
				skipped TEXT,
				event_id TEXT,
				observed_at INTEGER NOT NULL,
				expires_at INTEGER
			);
			CREATE INDEX IF NOT EXISTS personal_perception_observations_scope
				ON personal_perception_observations(workspace_key, agent_id, id);
			CREATE INDEX IF NOT EXISTS personal_perception_observations_point
				ON personal_perception_observations(workspace_key, agent_id, layer_id, point_id, id);
			CREATE TABLE IF NOT EXISTS personal_perception_audit (
				id INTEGER PRIMARY KEY AUTOINCREMENT,
				workspace_key TEXT NOT NULL,
				agent_id TEXT NOT NULL,
				layer_id TEXT NOT NULL,
				point_id TEXT NOT NULL,
				sense TEXT NOT NULL,
				delta INTEGER NOT NULL,
				before_value INTEGER NOT NULL,
				after_value INTEGER NOT NULL,
				reason TEXT NOT NULL,
				source TEXT NOT NULL,
				event_id TEXT,
				observation_id INTEGER,
				created_at INTEGER NOT NULL
			);
			CREATE INDEX IF NOT EXISTS personal_perception_audit_scope
				ON personal_perception_audit(workspace_key, agent_id, id);
			CREATE INDEX IF NOT EXISTS personal_perception_audit_sense
				ON personal_perception_audit(workspace_key, agent_id, sense, id);
			CREATE TABLE IF NOT EXISTS senses_state (
				workspace_key TEXT NOT NULL,
				agent_id TEXT NOT NULL,
				sense TEXT NOT NULL,
				value INTEGER NOT NULL,
				updated_at INTEGER NOT NULL,
				PRIMARY KEY(workspace_key, agent_id, sense)
			);
			CREATE TABLE IF NOT EXISTS senses_events (
				id INTEGER PRIMARY KEY AUTOINCREMENT,
				workspace_key TEXT NOT NULL,
				agent_id TEXT NOT NULL,
				sense TEXT NOT NULL,
				delta INTEGER NOT NULL,
				before_value INTEGER NOT NULL,
				after_value INTEGER NOT NULL,
				reason TEXT NOT NULL,
				source TEXT NOT NULL,
				layer_id TEXT,
				point_id TEXT,
				event_id TEXT,
				observation_id INTEGER,
				created_at INTEGER NOT NULL
			);
			CREATE INDEX IF NOT EXISTS senses_events_scope
				ON senses_events(workspace_key, agent_id, id);
		`);
	}

	get path(): string {
		return this.#dbPath;
	}

	#countLayers(workspaceKey: string, agentId: string): number {
		const row = this.#db
			.query<{ count: number }, SQLQueryBindings[]>(
				"SELECT COUNT(*) AS count FROM personal_perception_layers WHERE workspace_key = ? AND agent_id = ?",
			)
			.get(workspaceKey, agentId);
		return row?.count ?? 0;
	}

	#layerExists(workspaceKey: string, agentId: string, layerId: string): boolean {
		return (
			this.#db
				.query<{ present: number }, SQLQueryBindings[]>(
					"SELECT 1 AS present FROM personal_perception_layers WHERE workspace_key = ? AND agent_id = ? AND layer_id = ?",
				)
				.get(workspaceKey, agentId, layerId) !== null
		);
	}

	#readPoints(workspaceKey: string, agentId: string, layerId: string): PerceptionPointDef[] {
		const rows = this.#db
			.query<PointRow, SQLQueryBindings[]>(
				`SELECT * FROM personal_perception_points
				 WHERE workspace_key = ? AND agent_id = ? AND layer_id = ?
				 ORDER BY point_id ASC`,
			)
			.all(workspaceKey, agentId, layerId);
		return rows.map(pointFromRow);
	}

	#readLayer(workspaceKey: string, agentId: string, layerId: string): PerceptionLayerDef | undefined {
		const row = this.#db
			.query<LayerRow, SQLQueryBindings[]>(
				"SELECT * FROM personal_perception_layers WHERE workspace_key = ? AND agent_id = ? AND layer_id = ?",
			)
			.get(workspaceKey, agentId, layerId);
		if (!row) return undefined;
		return layerFromRow(row, this.#readPoints(workspaceKey, agentId, layerId));
	}

	/**
	 * Create or replace a plugin layer through the host API. Plugin callers must
	 * supply `source: "plugin"` and `pluginId`; host registration/allowlisting is
	 * owned by the plugin bridge, which calls this store.
	 */
	definePluginLayer(
		scope: PerceptionScope,
		input: Omit<PerceptionLayerInput, "source">,
		now: number = Date.now(),
	): PerceptionLayerDef {
		return this.defineLayer(scope, { ...input, source: "plugin" }, now);
	}

	/**
	 * Create or replace an internal temporary layer, including custom fields and
	 * segments, without any plugin installation. Host/main-agent API only.
	 */
	defineInternalLayer(
		scope: PerceptionScope,
		input: Omit<PerceptionLayerInput, "source">,
		now: number = Date.now(),
	): PerceptionLayerDef {
		return this.defineLayer(scope, { ...input, source: "internal" }, now);
	}

	defineLayer(scope: PerceptionScope, input: PerceptionLayerInput, now: number = Date.now()): PerceptionLayerDef {
		const { workspaceKey, agentId } = requireScope(scope);
		const normalizedNow = Math.trunc(now);
		const layer = validatePerceptionLayer(input, normalizedNow);
		const existing = this.#layerExists(workspaceKey, agentId, layer.layerId);
		if (!existing && this.#countLayers(workspaceKey, agentId) >= PERCEPTION_LIMITS.maxLayers) {
			throw new Error(`Personal-agent perception layer count exceeds ${PERCEPTION_LIMITS.maxLayers}.`);
		}
		const otherPoints = this.#db
			.query<{ count: number }, SQLQueryBindings[]>(
				"SELECT COUNT(*) AS count FROM personal_perception_points WHERE workspace_key = ? AND agent_id = ? AND layer_id != ?",
			)
			.get(workspaceKey, agentId, layer.layerId);
		const totalPoints = (otherPoints?.count ?? 0) + layer.points.length;
		if (totalPoints > PERCEPTION_LIMITS.maxPoints) {
			throw new Error(`Personal-agent perception point count exceeds ${PERCEPTION_LIMITS.maxPoints}.`);
		}
		this.#db.transaction(() => {
			this.#db
				.query(
					`INSERT INTO personal_perception_layers (
						workspace_key, agent_id, layer_id, label, source, plugin_id, created_by,
						consent, ttl_ms, created_at, expires_at, enabled
					) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
					ON CONFLICT(workspace_key, agent_id, layer_id) DO UPDATE SET
						label = excluded.label,
						source = excluded.source,
						plugin_id = excluded.plugin_id,
						created_by = excluded.created_by,
						consent = excluded.consent,
						ttl_ms = excluded.ttl_ms,
						created_at = excluded.created_at,
						expires_at = excluded.expires_at,
						enabled = excluded.enabled`,
				)
				.run(
					workspaceKey,
					agentId,
					layer.layerId,
					layer.label,
					layer.source,
					layer.pluginId ?? null,
					layer.createdBy,
					layer.consent ? 1 : 0,
					layer.ttlMs ?? null,
					layer.createdAt,
					layer.expiresAt ?? null,
					layer.enabled === false ? 0 : 1,
				);
			this.#db
				.query("DELETE FROM personal_perception_points WHERE workspace_key = ? AND agent_id = ? AND layer_id = ?")
				.run(workspaceKey, agentId, layer.layerId);
			const insert = this.#db.query(
				`INSERT INTO personal_perception_points (
					workspace_key, agent_id, layer_id, point_id, label, target, mode,
					fields_json, mapping_json, ttl_ms, consent, enabled
				) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
			);
			for (const point of layer.points) {
				insert.run(
					workspaceKey,
					agentId,
					layer.layerId,
					point.pointId,
					point.label,
					point.target,
					point.mode,
					JSON.stringify(point.fields),
					point.mapping && point.mapping.length > 0 ? JSON.stringify(point.mapping) : null,
					point.ttlMs ?? null,
					point.consent ? 1 : 0,
					point.enabled === false ? 0 : 1,
				);
			}
		})();
		return layer;
	}

	getLayer(scope: PerceptionScope, layerId: string): PerceptionLayerDef | undefined {
		const { workspaceKey, agentId } = requireScope(scope);
		return this.#readLayer(workspaceKey, agentId, requireText(layerId, "layerId"));
	}

	listLayers(scope: PerceptionScope): PerceptionLayerDef[] {
		const { workspaceKey, agentId } = requireScope(scope);
		const rows = this.#db
			.query<LayerRow, SQLQueryBindings[]>(
				"SELECT * FROM personal_perception_layers WHERE workspace_key = ? AND agent_id = ? ORDER BY created_at ASC, layer_id ASC",
			)
			.all(workspaceKey, agentId);
		return rows.map(row => layerFromRow(row, this.#readPoints(workspaceKey, agentId, row.layer_id)));
	}

	/** Update layer consent (owner/host only). */
	setLayerConsent(scope: PerceptionScope, layerId: string, consent: boolean): boolean {
		const { workspaceKey, agentId } = requireScope(scope);
		const result = this.#db
			.query(
				"UPDATE personal_perception_layers SET consent = ? WHERE workspace_key = ? AND agent_id = ? AND layer_id = ?",
			)
			.run(consent ? 1 : 0, workspaceKey, agentId, requireText(layerId, "layerId"));
		return result.changes > 0;
	}

	/** Update one point's consent or enabled flag (owner/host only). */
	setPointFlags(
		scope: PerceptionScope,
		layerId: string,
		pointId: string,
		flags: { consent?: boolean; enabled?: boolean },
	): boolean {
		const { workspaceKey, agentId } = requireScope(scope);
		const conditions: string[] = [];
		const params: SQLQueryBindings[] = [];
		if (flags.consent !== undefined) {
			conditions.push("consent = ?");
			params.push(flags.consent ? 1 : 0);
		}
		if (flags.enabled !== undefined) {
			conditions.push("enabled = ?");
			params.push(flags.enabled ? 1 : 0);
		}
		if (conditions.length === 0) return false;
		params.push(workspaceKey, agentId, requireText(layerId, "layerId"), requireText(pointId, "pointId"));
		const result = this.#db
			.query(
				`UPDATE personal_perception_points SET ${conditions.join(", ")}
				 WHERE workspace_key = ? AND agent_id = ? AND layer_id = ? AND point_id = ?`,
			)
			.run(...params);
		return result.changes > 0;
	}

	/** Remove a layer and all its points. Existing observations/audit remain. */
	deleteLayer(scope: PerceptionScope, layerId: string): boolean {
		const { workspaceKey, agentId } = requireScope(scope);
		const id = requireText(layerId, "layerId");
		return this.#db.transaction(() => {
			const deleted = this.#db
				.query("DELETE FROM personal_perception_layers WHERE workspace_key = ? AND agent_id = ? AND layer_id = ?")
				.run(workspaceKey, agentId, id);
			this.#db
				.query("DELETE FROM personal_perception_points WHERE workspace_key = ? AND agent_id = ? AND layer_id = ?")
				.run(workspaceKey, agentId, id);
			return deleted.changes > 0;
		})();
	}

	/**
	 * Pure evaluation plus bounded, audited application: validates custom field
	 * values, checks layer/point TTL, consent, mode, and target, records the
	 * observation, and applies a clamped delta to `senses_state` only for a
	 * consented passive point targeting one of the five senses.
	 */
	observe(scope: PerceptionScope, input: PerceptionObserveInput): PerceptionObservationResult {
		const { workspaceKey, agentId } = requireScope(scope);
		const layerId = requireText(input.layerId, "layerId");
		const pointId = requireText(input.pointId, "pointId");
		const at = Math.trunc(input.at ?? Date.now());
		const eventId = input.eventId !== undefined ? requireText(input.eventId, "eventId") : undefined;
		const layer = this.#readLayer(workspaceKey, agentId, layerId);
		if (!layer) throw new Error(`Personal-agent perception layer "${layerId}" not found.`);
		const point = layer.points.find(candidate => candidate.pointId === pointId);
		if (!point) throw new Error(`Personal-agent perception point "${pointId}" not found in layer "${layerId}".`);
		const values = validatePerceptionValues(point, input.values);
		const layerExpired = layer.expiresAt !== undefined && layer.expiresAt <= at;
		const pointExpired = layer.ttlMs !== undefined && layer.createdAt + layer.ttlMs <= at;
		const expired = layerExpired || pointExpired;
		const evaluation = evaluatePerceptionPoint(point, values, at, {
			layerConsent: layer.consent,
			layerEnabled: layer.enabled !== false,
			expired,
		});
		const ttl = point.ttlMs ?? layer.ttlMs;
		const expiresAt = ttl !== undefined && ttl > 0 ? at + ttl : undefined;
		return this.#db.transaction(() => {
			const observationResult = this.#db
				.query(
					`INSERT INTO personal_perception_observations (
						workspace_key, agent_id, layer_id, point_id, sense, mode, values_json,
						delta, applied, skipped, event_id, observed_at, expires_at
					) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
				)
				.run(
					workspaceKey,
					agentId,
					layerId,
					pointId,
					evaluation.sense,
					evaluation.mode,
					JSON.stringify(values),
					evaluation.delta,
					evaluation.applied ? 1 : 0,
					evaluation.skipped ?? null,
					eventId ?? null,
					at,
					expiresAt ?? null,
				);
			const observationId = Number(observationResult.lastInsertRowid);
			if (evaluation.applied && evaluation.sense !== "none") {
				this.#applySenseDelta(
					workspaceKey,
					agentId,
					evaluation.sense,
					evaluation.delta,
					`perception:${layerId}:${pointId}`,
					layer.source === "plugin" ? `plugin:${layer.pluginId ?? "unknown"}` : `internal:${layer.createdBy}`,
					{ layerId, pointId, observationId, ...(eventId !== undefined ? { eventId } : {}) },
					at,
				);
			}
			this.#prune(workspaceKey, agentId, at);
			return { observationId, evaluation };
		})();
	}

	#applySenseDelta(
		workspaceKey: string,
		agentId: string,
		sense: "energy" | "patience" | "curiosity" | "social" | "mood",
		delta: number,
		reason: string,
		source: string,
		refs: { layerId: string; pointId: string; observationId: number; eventId?: string },
		at: number,
	): AuditDbRow {
		const current = this.#db
			.query<{ value: number }, SQLQueryBindings[]>(
				"SELECT value FROM senses_state WHERE workspace_key = ? AND agent_id = ? AND sense = ?",
			)
			.get(workspaceKey, agentId, sense);
		const beforeValue = current?.value ?? SENSE_DEFAULT_VALUE;
		const afterValue = Math.max(SENSE_MIN, Math.min(SENSE_MAX, beforeValue + delta));
		const appliedDelta = afterValue - beforeValue;
		this.#db
			.query(
				`INSERT INTO senses_state (workspace_key, agent_id, sense, value, updated_at)
				 VALUES (?, ?, ?, ?, ?)
				 ON CONFLICT(workspace_key, agent_id, sense) DO UPDATE SET
					value = excluded.value, updated_at = excluded.updated_at`,
			)
			.run(workspaceKey, agentId, sense, afterValue, at);
		this.#db
			.query(
				`INSERT INTO senses_events (
					workspace_key, agent_id, sense, delta, before_value, after_value, reason, source,
					layer_id, point_id, event_id, observation_id, created_at
				) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
			)
			.run(
				workspaceKey,
				agentId,
				sense,
				appliedDelta,
				beforeValue,
				afterValue,
				reason,
				source,
				refs.layerId,
				refs.pointId,
				refs.eventId ?? null,
				refs.observationId,
				at,
			);
		const auditResult = this.#db
			.query(
				`INSERT INTO personal_perception_audit (
					workspace_key, agent_id, layer_id, point_id, sense, delta, before_value, after_value,
					reason, source, event_id, observation_id, created_at
				) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
			)
			.run(
				workspaceKey,
				agentId,
				refs.layerId,
				refs.pointId,
				sense,
				appliedDelta,
				beforeValue,
				afterValue,
				reason,
				source,
				refs.eventId ?? null,
				refs.observationId,
				at,
			);
		return {
			id: Number(auditResult.lastInsertRowid),
			workspace_key: workspaceKey,
			agent_id: agentId,
			layer_id: refs.layerId,
			point_id: refs.pointId,
			sense,
			delta: appliedDelta,
			before_value: beforeValue,
			after_value: afterValue,
			reason,
			source,
			event_id: refs.eventId ?? null,
			observation_id: refs.observationId,
			created_at: at,
		};
	}

	#prune(workspaceKey: string, agentId: string, now: number): void {
		this.#db
			.query(
				`DELETE FROM personal_perception_observations
				 WHERE workspace_key = ? AND agent_id = ? AND expires_at IS NOT NULL AND expires_at <= ?`,
			)
			.run(workspaceKey, agentId, now);
		this.#db
			.query(
				`DELETE FROM personal_perception_observations
				 WHERE workspace_key = ? AND agent_id = ? AND id NOT IN (
					SELECT id FROM personal_perception_observations
					WHERE workspace_key = ? AND agent_id = ? ORDER BY id DESC LIMIT ?
				 )`,
			)
			.run(workspaceKey, agentId, workspaceKey, agentId, PERCEPTION_DB_LIMITS.maxObservations);
		this.#db
			.query(
				`DELETE FROM personal_perception_audit
				 WHERE workspace_key = ? AND agent_id = ? AND id NOT IN (
					SELECT id FROM personal_perception_audit
					WHERE workspace_key = ? AND agent_id = ? ORDER BY id DESC LIMIT ?
				 )`,
			)
			.run(workspaceKey, agentId, workspaceKey, agentId, PERCEPTION_LIMITS.maxAuditRows);
	}

	/** Purge expired observations; returns the number of removed rows. */
	purgeExpired(scope: PerceptionScope, now: number = Date.now()): number {
		const { workspaceKey, agentId } = requireScope(scope);
		const result = this.#db
			.query(
				`DELETE FROM personal_perception_observations
				 WHERE workspace_key = ? AND agent_id = ? AND expires_at IS NOT NULL AND expires_at <= ?`,
			)
			.run(workspaceKey, agentId, Math.trunc(now));
		return result.changes;
	}

	listObservations(scope: PerceptionScope, filter: PerceptionListObservationsFilter = {}): PerceptionObservationRow[] {
		const { workspaceKey, agentId } = requireScope(scope);
		const conditions = ["workspace_key = ?", "agent_id = ?"];
		const params: SQLQueryBindings[] = [workspaceKey, agentId];
		if (filter.layerId !== undefined) {
			conditions.push("layer_id = ?");
			params.push(requireText(filter.layerId, "layerId"));
		}
		if (filter.pointId !== undefined) {
			conditions.push("point_id = ?");
			params.push(requireText(filter.pointId, "pointId"));
		}
		if (filter.includeExpired !== true) {
			conditions.push("(expires_at IS NULL OR expires_at > ?)");
			params.push(Math.trunc(filter.now ?? Date.now()));
		}
		const limit = Math.min(PERCEPTION_DB_LIMITS.maxReaders, Math.max(1, Math.trunc(filter.limit ?? 100)));
		params.push(limit);
		const rows = this.#db
			.query<ObservationDbRow, SQLQueryBindings[]>(
				`SELECT * FROM personal_perception_observations
				 WHERE ${conditions.join(" AND ")} ORDER BY id ASC LIMIT ?`,
			)
			.all(...params);
		return rows.map(observationFromRow);
	}

	listAudit(scope: PerceptionScope, filter: PerceptionListAuditFilter = {}): PerceptionAuditRow[] {
		const { workspaceKey, agentId } = requireScope(scope);
		const conditions = ["workspace_key = ?", "agent_id = ?"];
		const params: SQLQueryBindings[] = [workspaceKey, agentId];
		if (filter.sense !== undefined) {
			const sense = requireText(filter.sense, "sense");
			if (!isPerceptionSense(sense)) throw new Error(`Personal-agent perception unknown sense "${sense}".`);
			conditions.push("sense = ?");
			params.push(sense);
		}
		if (filter.layerId !== undefined) {
			conditions.push("layer_id = ?");
			params.push(requireText(filter.layerId, "layerId"));
		}
		const limit = Math.min(PERCEPTION_DB_LIMITS.maxReaders, Math.max(1, Math.trunc(filter.limit ?? 100)));
		params.push(limit);
		const rows = this.#db
			.query<AuditDbRow, SQLQueryBindings[]>(
				`SELECT * FROM personal_perception_audit
				 WHERE ${conditions.join(" AND ")} ORDER BY id ASC LIMIT ?`,
			)
			.all(...params);
		return rows.map(auditFromRow);
	}

	/** Host-side read of current sense values (never exposed as a model tool). */
	getSenses(scope: PerceptionScope): SenseStateRow[] {
		const { workspaceKey, agentId } = requireScope(scope);
		const rows = this.#db
			.query<SenseStateDbRow, SQLQueryBindings[]>(
				"SELECT * FROM senses_state WHERE workspace_key = ? AND agent_id = ? ORDER BY sense ASC",
			)
			.all(workspaceKey, agentId);
		return rows
			.filter(row => isPerceptionSense(row.sense))
			.map(row => ({
				workspaceKey: row.workspace_key,
				agentId: row.agent_id,
				sense: row.sense as SenseStateRow["sense"],
				value: row.value,
				updatedAt: row.updated_at,
			}));
	}

	/** Host-side audit export from `senses_events`. */
	listSenseEvents(
		scope: PerceptionScope,
		limit: number = 100,
	): Array<{
		id: number;
		sense: string;
		delta: number;
		beforeValue: number;
		afterValue: number;
		reason: string;
		source: string;
		layerId?: string;
		pointId?: string;
		eventId?: string;
		observationId?: number;
		at: number;
	}> {
		const { workspaceKey, agentId } = requireScope(scope);
		const capped = Math.min(PERCEPTION_DB_LIMITS.maxReaders, Math.max(1, Math.trunc(limit)));
		const rows = this.#db
			.query<
				{
					id: number;
					sense: string;
					delta: number;
					before_value: number;
					after_value: number;
					reason: string;
					source: string;
					layer_id: string | null;
					point_id: string | null;
					event_id: string | null;
					observation_id: number | null;
					created_at: number;
				},
				SQLQueryBindings[]
			>(
				`SELECT * FROM senses_events WHERE workspace_key = ? AND agent_id = ?
				 ORDER BY id ASC LIMIT ?`,
			)
			.all(workspaceKey, agentId, capped);
		return rows.map(row => ({
			id: row.id,
			sense: row.sense,
			delta: row.delta,
			beforeValue: row.before_value,
			afterValue: row.after_value,
			reason: row.reason,
			source: row.source,
			...(row.layer_id !== null ? { layerId: row.layer_id } : {}),
			...(row.point_id !== null ? { pointId: row.point_id } : {}),
			...(row.event_id !== null ? { eventId: row.event_id } : {}),
			...(row.observation_id !== null ? { observationId: row.observation_id } : {}),
			at: row.created_at,
		}));
	}

	close(): void {
		this.#db.close();
	}
}

export interface OpenPersonalAgentPerceptionOptions {
	/** Explicit database path; tests use a temp path. */
	dbPath?: string;
	/** Agent directory used for the default `agent/personal-agent.db` path. */
	agentDir?: string;
}

export function openPersonalAgentPerceptionStore(
	options: OpenPersonalAgentPerceptionOptions = {},
): PersonalAgentPerceptionStore {
	const dbPath = options.dbPath ?? personalAgentDbPath(options.agentDir);
	fs.mkdirSync(path.dirname(dbPath), { recursive: true, mode: 0o700 });
	return new PersonalAgentPerceptionStore(dbPath);
}
