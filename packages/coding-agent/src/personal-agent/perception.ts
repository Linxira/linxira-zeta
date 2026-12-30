/**
 * Host-owned personal-agent perception runtime (ADR-0232/0241).
 *
 * Pure, deterministic perception evaluation over an open-ended registry of
 * perception layers/points. Layers may come from an installed plugin
 * (`source: "plugin"`) or from internal temporary definitions (`source: "internal"`);
 * internal layers never require a plugin. The evaluator never executes plugin
 * or model code: it only reads declarative field definitions and a declarative
 * mapping, both validated by the host.
 *
 * The five senses are the only writable sense targets: `energy`, `patience`,
 * `curiosity`, `social`, `mood`. A point may target `"none"` to record an
 * observation-only evaluation that never changes sense values.
 */
import { isRecord } from "@linxiraos/pi-utils";

export const PERCEPTION_SENSES = ["energy", "patience", "curiosity", "social", "mood"] as const;
export type PerceptionSense = (typeof PERCEPTION_SENSES)[number];

export type PerceptionTarget = PerceptionSense | "none";
export type PerceptionMode = "passive" | "active";
export type PerceptionLayerSource = "plugin" | "internal";
export type PerceptionFieldType = "number" | "boolean" | "string" | "enum";

export const PERCEPTION_LIMITS = {
	/** Maximum layers per (workspace, agent). */
	maxLayers: 64,
	/** Maximum points per layer and per (workspace, agent) registry query. */
	maxPointsPerLayer: 32,
	maxPoints: 256,
	/** Maximum field definitions per point and custom segments/values. */
	maxFieldsPerPoint: 16,
	/** Maximum characters for labels/ids and for string field values. */
	maxLabelLength: 120,
	maxStringLength: 512,
	maxEnumValues: 32,
	/** Maximum nesting depth and serialized payload size of a point's values. */
	maxFieldDepth: 4,
	maxPayloadBytes: 4096,
	/** Maximum mapping rules per point. */
	maxMappingRules: 16,
	/** Maximum absolute sense delta a passive evaluation may apply at once. */
	maxDeltaPerEvaluation: 12,
	/** Bounded TTL for temporary internal layers. */
	maxTtlMs: 7 * 24 * 60 * 60 * 1000,
	/** Maximum audit rows kept per (workspace, agent). */
	maxAuditRows: 2048,
} as const;

interface PerceptionFieldBase {
	/** Key used inside the point's values object. */
	key: string;
	label?: string;
	optional?: boolean;
}

export interface PerceptionNumberField extends PerceptionFieldBase {
	type: "number";
	min?: number;
	max?: number;
}

export interface PerceptionBooleanField extends PerceptionFieldBase {
	type: "boolean";
}

export interface PerceptionStringField extends PerceptionFieldBase {
	type: "string";
	maxLength?: number;
}

export interface PerceptionEnumField extends PerceptionFieldBase {
	type: "enum";
	values: readonly string[];
}

export type PerceptionFieldDef =
	| PerceptionNumberField
	| PerceptionBooleanField
	| PerceptionStringField
	| PerceptionEnumField;

export interface PerceptionMappingRule {
	/** Field key consulted by the rule. */
	field: string;
	/**
	 * Deterministic rule form. Omitted/`scale` means numeric coefficient:
	 * `delta += value * weight` (with optional inclusive min/max guard and
	 * constant bonus). `equals` compares the field with `equals` and adds
	 * `delta`; `truthy` fires when the boolean field is true.
	 */
	op?: "scale" | "equals" | "truthy";
	weight?: number;
	delta?: number;
	equals?: string | number | boolean;
	when?: string | number | boolean;
	/** Optional constant delta added once when the rule fires. */
	bonus?: number;
	/** Optional inclusive range guard on the numeric field. */
	min?: number;
	max?: number;
}

export interface PerceptionPointDef {
	pointId: string;
	layerId: string;
	label: string;
	target: PerceptionTarget;
	mode: PerceptionMode;
	fields: readonly PerceptionFieldDef[];
	mapping?: readonly PerceptionMappingRule[];
	/** Default TTL for observations produced by this point (ms). `0` = no expiry. */
	ttlMs?: number;
	/** Owner consent flag. A point without consent never applies sense deltas. */
	consent?: boolean;
	enabled?: boolean;
}

export interface PerceptionLayerDef {
	layerId: string;
	label: string;
	source: PerceptionLayerSource;
	/** Normalized plugin/source identity for `source: "plugin"`; undefined for internal. */
	pluginId?: string;
	createdBy: string;
	consent: boolean;
	ttlMs?: number;
	createdAt: number;
	expiresAt?: number;
	enabled?: boolean;
	points: readonly PerceptionPointDef[];
}

export interface PerceptionLayerInput {
	layerId?: string;
	label?: string;
	source?: PerceptionLayerSource;
	pluginId?: string;
	createdBy: string;
	consent?: boolean;
	ttlMs?: number;
	enabled?: boolean;
	points?: readonly PerceptionPointInput[];
}

export type PerceptionPointInput = Omit<PerceptionPointDef, "layerId"> & { layerId?: string };

export interface PerceptionEvaluation {
	pointId: string;
	layerId: string;
	sense: PerceptionTarget;
	mode: PerceptionMode;
	/** Whether a non-zero delta was computed (and applied when possible). */
	applied: boolean;
	delta: number;
	/** Why the delta was not applied: no consent, expired, disabled, active mode, or observe-only. */
	skipped?: "no-consent" | "expired" | "disabled" | "observe-only" | "active-mode" | "no-mapping";
	/** Normalized values that produced this evaluation. */
	values: Record<string, string | number | boolean>;
	at: number;
}

function fail(message: string): never {
	throw new Error(`Personal-agent perception: ${message}`);
}

function requireId(value: unknown, field: string): string {
	if (typeof value !== "string" || value.trim().length === 0) fail(`${field} is required.`);
	return value.trim();
}

function requireLabel(value: unknown, field: string): string {
	const trimmed = requireId(value, field);
	if (trimmed.length > PERCEPTION_LIMITS.maxLabelLength) {
		fail(`${field} exceeds ${PERCEPTION_LIMITS.maxLabelLength} characters.`);
	}
	return trimmed;
}

function finite(value: unknown, field: string): number {
	if (typeof value !== "number" || !Number.isFinite(value)) fail(`${field} must be a finite number.`);
	return value;
}

function validTarget(value: unknown): PerceptionTarget {
	if (value === "none") return "none";
	if (typeof value === "string" && (PERCEPTION_SENSES as readonly string[]).includes(value)) {
		return value as PerceptionSense;
	}
	return fail(`target must be one of ${PERCEPTION_SENSES.join(", ")} or "none".`);
}

function validMode(value: unknown): PerceptionMode {
	if (value === "passive" || value === "active") return value;
	return fail('mode must be "passive" or "active".');
}

function validTtl(value: unknown, field: string): number | undefined {
	if (value === undefined) return undefined;
	if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
		fail(`${field} must be a non-negative number of milliseconds.`);
	}
	const ttl = Math.trunc(value);
	if (ttl > PERCEPTION_LIMITS.maxTtlMs) {
		fail(`${field} exceeds the ${PERCEPTION_LIMITS.maxTtlMs} ms host TTL cap.`);
	}
	return ttl;
}

function validateField(raw: unknown, index: number, seen: Set<string>): PerceptionFieldDef {
	if (!isRecord(raw)) fail(`fields[${index}] must be an object.`);
	const key = requireLabel(raw.key, `fields[${index}].key`);
	if (seen.has(key)) fail(`duplicate field key "${key}".`);
	seen.add(key);
	const label = raw.label !== undefined ? requireLabel(raw.label, `fields[${index}].label`) : undefined;
	const optional = raw.optional === true;
	const base = { key, ...(label !== undefined ? { label } : {}), ...(optional ? { optional } : {}) };
	switch (raw.type) {
		case "number": {
			const min = raw.min !== undefined ? finite(raw.min, `fields[${index}].min`) : undefined;
			const max = raw.max !== undefined ? finite(raw.max, `fields[${index}].max`) : undefined;
			if (min !== undefined && max !== undefined && min > max) fail(`fields[${index}] min exceeds max.`);
			return {
				...base,
				type: "number",
				...(min !== undefined ? { min } : {}),
				...(max !== undefined ? { max } : {}),
			};
		}
		case "boolean":
			return { ...base, type: "boolean" };
		case "string": {
			const maxLength =
				raw.maxLength !== undefined ? Math.trunc(finite(raw.maxLength, `fields[${index}].maxLength`)) : undefined;
			if (maxLength !== undefined && (maxLength < 1 || maxLength > PERCEPTION_LIMITS.maxStringLength)) {
				fail(`fields[${index}].maxLength must be 1-${PERCEPTION_LIMITS.maxStringLength}.`);
			}
			return { ...base, type: "string", ...(maxLength !== undefined ? { maxLength } : {}) };
		}
		case "enum": {
			if (!Array.isArray(raw.values) || raw.values.length === 0) fail(`fields[${index}].values must be non-empty.`);
			if (raw.values.length > PERCEPTION_LIMITS.maxEnumValues) {
				fail(`fields[${index}].values exceeds ${PERCEPTION_LIMITS.maxEnumValues} entries.`);
			}
			const values = raw.values.map((value, i) => requireLabel(value, `fields[${index}].values[${i}]`));
			return { ...base, type: "enum", values };
		}
		default:
			return fail(`fields[${index}].type must be number, boolean, string, or enum.`);
	}
}

function validateMappingRule(
	raw: unknown,
	index: number,
	fields: ReadonlyMap<string, PerceptionFieldDef>,
): PerceptionMappingRule {
	if (!isRecord(raw)) fail(`mapping[${index}] must be an object.`);
	const field = requireLabel(raw.field, `mapping[${index}].field`);
	const def = fields.get(field) ?? fail(`mapping[${index}] references unknown field "${field}".`);
	const op = raw.op ?? "scale";
	if (op !== "scale" && op !== "equals" && op !== "truthy") {
		fail(`mapping[${index}].op must be scale, equals, or truthy.`);
	}
	const weight = raw.weight !== undefined ? finite(raw.weight, `mapping[${index}].weight`) : undefined;
	const delta = raw.delta !== undefined ? finite(raw.delta, `mapping[${index}].delta`) : undefined;
	const bonus = raw.bonus !== undefined ? finite(raw.bonus, `mapping[${index}].bonus`) : undefined;
	if (weight !== undefined && Math.abs(weight) > 100) fail(`mapping[${index}].weight exceeds the ±100 cap.`);
	if (delta !== undefined && Math.abs(delta) > PERCEPTION_LIMITS.maxDeltaPerEvaluation) {
		fail(`mapping[${index}].delta exceeds the ±${PERCEPTION_LIMITS.maxDeltaPerEvaluation} cap.`);
	}
	if (bonus !== undefined && Math.abs(bonus) > PERCEPTION_LIMITS.maxDeltaPerEvaluation) {
		fail(`mapping[${index}].bonus exceeds the ±${PERCEPTION_LIMITS.maxDeltaPerEvaluation} cap.`);
	}
	const min = raw.min !== undefined ? finite(raw.min, `mapping[${index}].min`) : undefined;
	const max = raw.max !== undefined ? finite(raw.max, `mapping[${index}].max`) : undefined;
	if (min !== undefined && max !== undefined && min > max) fail(`mapping[${index}] min exceeds max.`);
	if (op === "scale") {
		if (def.type !== "number") fail(`mapping[${index}] scale requires a numeric field.`);
		if (weight === undefined && delta === undefined) fail(`mapping[${index}] scale requires weight or delta.`);
	} else if (op === "equals") {
		if (raw.equals === undefined) fail(`mapping[${index}] equals requires equals.`);
		const expected = raw.equals;
		if (def.type === "number" && typeof expected !== "number") fail(`mapping[${index}].equals must be a number.`);
		if (def.type === "boolean" && typeof expected !== "boolean") fail(`mapping[${index}].equals must be a boolean.`);
		if ((def.type === "string" || def.type === "enum") && typeof expected !== "string") {
			fail(`mapping[${index}].equals must be a string.`);
		}
		if (def.type === "enum" && !(def as PerceptionEnumField).values.includes(expected as string)) {
			fail(`mapping[${index}].equals must be one of the enum values.`);
		}
		if (delta === undefined) fail(`mapping[${index}] equals requires delta.`);
	} else if (op === "truthy" && def.type !== "boolean") {
		fail(`mapping[${index}] truthy requires a boolean field.`);
	}
	return {
		field,
		op,
		...(weight !== undefined ? { weight } : {}),
		...(delta !== undefined ? { delta } : {}),
		...(raw.equals !== undefined ? { equals: raw.equals as string | number | boolean } : {}),
		...(raw.when !== undefined ? { when: raw.when as string | number | boolean } : {}),
		...(bonus !== undefined ? { bonus } : {}),
		...(min !== undefined ? { min } : {}),
		...(max !== undefined ? { max } : {}),
	};
}

/** Validate and normalize a layer definition (plugin or internal). */
export function validatePerceptionLayer(input: PerceptionLayerInput, now: number): PerceptionLayerDef {
	const source: PerceptionLayerSource = input.source ?? "internal";
	if (source !== "internal" && source !== "plugin") fail('source must be "internal" or "plugin".');
	const layerId =
		input.layerId !== undefined ? requireId(input.layerId, "layerId") : requireLabel(input.label ?? "layer", "label");
	const label = requireLabel(input.label ?? layerId, "label");
	const createdBy = requireId(input.createdBy, "createdBy");
	const pluginId = source === "plugin" ? requireId(input.pluginId, "pluginId") : undefined;
	if (source === "plugin" && input.pluginId === undefined) fail("plugin layers require pluginId.");
	const ttlMs = validTtl(input.ttlMs, "ttlMs");
	const expiresAt = ttlMs !== undefined && ttlMs > 0 ? now + ttlMs : undefined;
	const rawPoints = input.points ?? [];
	if (!Array.isArray(rawPoints)) fail("points must be an array.");
	if (rawPoints.length > PERCEPTION_LIMITS.maxPointsPerLayer) {
		fail(`points exceeds ${PERCEPTION_LIMITS.maxPointsPerLayer} per layer.`);
	}
	const seenPoints = new Set<string>();
	const points = rawPoints.map((raw, i) => {
		const point = validatePerceptionPoint({ ...raw, layerId }, i, layerId);
		if (seenPoints.has(point.pointId)) fail(`duplicate pointId "${point.pointId}" in layer "${layerId}".`);
		seenPoints.add(point.pointId);
		return point;
	});
	return {
		layerId,
		label,
		source,
		...(pluginId !== undefined ? { pluginId } : {}),
		createdBy,
		consent: input.consent === true,
		...(ttlMs !== undefined ? { ttlMs } : {}),
		createdAt: Math.trunc(now),
		...(expiresAt !== undefined ? { expiresAt } : {}),
		enabled: input.enabled !== false,
		points,
	};
}

/** Validate and normalize a single perception point. */
export function validatePerceptionPoint(
	input: PerceptionPointInput,
	index: number,
	layerId: string,
): PerceptionPointDef {
	if (!isRecord(input)) fail(`points[${index}] must be an object.`);
	const pointId = requireId(input.pointId, `points[${index}].pointId`);
	const label = requireLabel(input.label ?? pointId, `points[${index}].label`);
	const target = validTarget(input.target);
	const mode = validMode(input.mode);
	const rawFields = input.fields ?? [];
	if (!Array.isArray(rawFields)) fail(`points[${index}].fields must be an array.`);
	if (rawFields.length > PERCEPTION_LIMITS.maxFieldsPerPoint) {
		fail(`points[${index}].fields exceeds ${PERCEPTION_LIMITS.maxFieldsPerPoint}.`);
	}
	const seen = new Set<string>();
	const fields = rawFields.map((field, i) => validateField(field, i, seen));
	const fieldMap = new Map(fields.map(field => [field.key, field]));
	const rawMapping = input.mapping ?? [];
	if (!Array.isArray(rawMapping)) fail(`points[${index}].mapping must be an array.`);
	if (rawMapping.length > PERCEPTION_LIMITS.maxMappingRules) {
		fail(`points[${index}].mapping exceeds ${PERCEPTION_LIMITS.maxMappingRules} rules.`);
	}
	const mapping = rawMapping.map((rule, i) => validateMappingRule(rule, i, fieldMap));
	const ttlMs = validTtl(input.ttlMs, `points[${index}].ttlMs`);
	return {
		pointId,
		layerId: input.layerId ?? layerId,
		label,
		target,
		mode,
		fields,
		...(mapping.length > 0 ? { mapping } : {}),
		...(ttlMs !== undefined ? { ttlMs } : {}),
		consent: input.consent === true,
		enabled: input.enabled !== false,
	};
}

function checkDepth(value: unknown, depth: number): void {
	if (depth > PERCEPTION_LIMITS.maxFieldDepth) fail(`field nesting exceeds depth ${PERCEPTION_LIMITS.maxFieldDepth}.`);
	if (Array.isArray(value)) {
		for (const item of value) checkDepth(item, depth + 1);
	} else if (isRecord(value)) {
		for (const item of Object.values(value)) checkDepth(item, depth + 1);
	}
}

function validateFieldValue(def: PerceptionFieldDef, value: unknown): string | number | boolean {
	switch (def.type) {
		case "number": {
			if (typeof value !== "number" || !Number.isFinite(value)) fail(`field "${def.key}" must be a finite number.`);
			if (def.min !== undefined && value < def.min) fail(`field "${def.key}" is below min ${def.min}.`);
			if (def.max !== undefined && value > def.max) fail(`field "${def.key}" is above max ${def.max}.`);
			return value;
		}
		case "boolean": {
			if (typeof value !== "boolean") fail(`field "${def.key}" must be a boolean.`);
			return value;
		}
		case "string": {
			if (typeof value !== "string") fail(`field "${def.key}" must be a string.`);
			const max = def.maxLength ?? PERCEPTION_LIMITS.maxStringLength;
			if (value.length > max) fail(`field "${def.key}" exceeds ${max} characters.`);
			return value;
		}
		case "enum": {
			if (typeof value !== "string" || !def.values.includes(value)) {
				fail(`field "${def.key}" must be one of ${def.values.join(", ")}.`);
			}
			return value;
		}
	}
}

/** Validate an observation's custom values against the point's typed fields. */
export function validatePerceptionValues(
	point: Pick<PerceptionPointDef, "pointId" | "fields">,
	values: Record<string, unknown>,
): Record<string, string | number | boolean> {
	if (!isRecord(values)) fail(`values for point "${point.pointId}" must be an object.`);
	checkDepth(values, 0);
	let encoded: string;
	try {
		encoded = JSON.stringify(values);
	} catch {
		return fail(`values for point "${point.pointId}" are not serializable.`);
	}
	if (encoded.length > PERCEPTION_LIMITS.maxPayloadBytes) {
		fail(`values for point "${point.pointId}" exceed ${PERCEPTION_LIMITS.maxPayloadBytes} bytes.`);
	}
	const defs = new Map(point.fields.map(field => [field.key, field]));
	for (const key of Object.keys(values)) {
		if (!defs.has(key)) fail(`unknown field "${key}" for point "${point.pointId}".`);
	}
	const normalized: Record<string, string | number | boolean> = {};
	for (const def of point.fields) {
		const value = values[def.key];
		if (value === undefined) {
			if (!def.optional) fail(`field "${def.key}" is required for point "${point.pointId}".`);
			continue;
		}
		normalized[def.key] = validateFieldValue(def, value);
	}
	return normalized;
}

function ruleFires(rule: PerceptionMappingRule, value: string | number | boolean | undefined): number {
	if (value === undefined) return 0;
	if (rule.op === "equals") {
		return value === rule.equals ? 1 : 0;
	}
	if (rule.op === "truthy") {
		return value === true ? 1 : 0;
	}
	if (typeof value !== "number") return 0;
	if (rule.min !== undefined && value < rule.min) return 0;
	if (rule.max !== undefined && value > rule.max) return 0;
	return value;
}

/**
 * Pure deterministic mapping from validated values to a bounded sense delta.
 * The result is clamped to `±maxDeltaPerEvaluation`; the caller decides whether
 * consent/ttl/mode allow applying it.
 */
export function computePerceptionDelta(
	point: Pick<PerceptionPointDef, "pointId" | "mapping">,
	values: Record<string, string | number | boolean>,
): number {
	const rules = point.mapping ?? [];
	if (rules.length === 0) return 0;
	let total = 0;
	for (const rule of rules) {
		const value = values[rule.field];
		if (rule.op === "scale") {
			const firing = ruleFires(rule, value);
			if (firing === 0) continue;
			total += firing * (rule.weight ?? 0);
			if (rule.delta !== undefined && firing !== 0) total += rule.delta;
			if (rule.bonus !== undefined && firing !== 0) total += rule.bonus;
			continue;
		}
		const fired = ruleFires(rule, value);
		if (fired === 0) continue;
		total += rule.delta ?? 0;
		if (rule.bonus !== undefined) total += rule.bonus;
	}
	if (!Number.isFinite(total)) return 0;
	const rounded = Math.round(total);
	const cap = PERCEPTION_LIMITS.maxDeltaPerEvaluation;
	return Math.max(-cap, Math.min(cap, rounded));
}

/**
 * Evaluate one point against validated values. Active-mode points and
 * observe-only (`target: "none"`) points always produce `applied: false`.
 */
export function evaluatePerceptionPoint(
	point: PerceptionPointDef,
	values: Record<string, string | number | boolean>,
	at: number,
	options: { layerConsent: boolean; expired: boolean; layerEnabled: boolean },
): PerceptionEvaluation {
	const base = {
		pointId: point.pointId,
		layerId: point.layerId,
		sense: point.target,
		mode: point.mode,
		values: { ...values },
		at,
	};
	const skipped = (reason: NonNullable<PerceptionEvaluation["skipped"]>): PerceptionEvaluation => ({
		...base,
		applied: false,
		delta: 0,
		skipped: reason,
	});
	if (options.expired) return skipped("expired");
	if (!options.layerEnabled || point.enabled === false) return skipped("disabled");
	if (!options.layerConsent || !point.consent) return skipped("no-consent");
	if (point.mode === "active") return skipped("active-mode");
	if (point.target === "none") return skipped("observe-only");
	const delta = computePerceptionDelta(point, values);
	if (delta === 0) return { ...base, applied: false, delta: 0, skipped: "no-mapping" };
	return { ...base, applied: true, delta };
}

export function isPerceptionSense(value: string): value is PerceptionSense {
	return (PERCEPTION_SENSES as readonly string[]).includes(value);
}
