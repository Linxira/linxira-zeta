import { afterEach, describe, expect, it } from "bun:test";
import * as fs from "node:fs";
import * as path from "node:path";
import { Database } from "bun:sqlite";
import { TempDir } from "@linxiraos/pi-utils";
import {
	PERCEPTION_LIMITS,
	PERCEPTION_SENSES,
	computePerceptionDelta,
	openPersonalAgentIngressStore,
	openPersonalAgentPerceptionStore,
	personalAgentDbPath,
	validatePerceptionValues,
	validatePerceptionPoint,
} from "../src/personal-agent";

const cleanups: Array<() => Promise<void> | void> = [];

afterEach(async () => {
	for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

async function tempDir(): Promise<string> {
	const dir = TempDir.createSync("@zeta-perception-");
	cleanups.push(() => dir.removeSync());
	return dir.path();
}

const scope = { workspaceRoot: "/workspace/default", agentId: "Main" };

function energyPoint(overrides: Record<string, unknown> = {}) {
	return {
		pointId: "chat-arrival",
		label: "Chat arrival",
		target: "energy" as const,
		mode: "passive" as const,
		fields: [
			{ key: "messages", type: "number" as const, min: 0, max: 10 },
			{ key: "fromMaster", type: "boolean" as const, optional: true },
		],
		mapping: [
			{ field: "messages", op: "scale" as const, weight: -2 },
			{ field: "fromMaster", op: "truthy" as const, delta: 1 },
		],
		consent: true,
		...overrides,
	};
}

describe("personal-agent perception pure runtime", () => {
	it("fixes the five senses and requires valid targets/modes", () => {
		expect([...PERCEPTION_SENSES]).toEqual(["energy", "patience", "curiosity", "social", "mood"]);
		for (const sense of PERCEPTION_SENSES) {
			const point = validatePerceptionPoint(
				{ pointId: `p-${sense}`, label: sense, target: sense, mode: "passive", fields: [], consent: true },
				0,
				"layer",
			);
			expect(point.target).toBe(sense);
		}
		const observeOnly = validatePerceptionPoint(
			{ pointId: "observe", label: "Observe", target: "none", mode: "passive", fields: [], consent: true },
			0,
			"layer",
		);
		expect(observeOnly.target).toBe("none");
		expect(() =>
			validatePerceptionPoint(
				{ pointId: "bad", label: "Bad", target: "hunger" as never, mode: "passive", fields: [] },
				0,
				"layer",
			),
		).toThrow(/target/);
		expect(() =>
			validatePerceptionPoint(
				{ pointId: "bad", label: "Bad", target: "mood", mode: "aggressive" as never, fields: [] },
				0,
				"layer",
			),
		).toThrow(/mode/);
	});

	it("computes deterministic bounded deltas from typed mappings", () => {
		const point = validatePerceptionPoint(
			{
				...energyPoint(),
				mapping: [
					{ field: "messages", op: "scale", weight: -2, min: 0, max: 10 },
					{ field: "fromMaster", op: "truthy", delta: 1 },
				],
			},
			0,
			"layer",
		);
		expect(computePerceptionDelta(point, { messages: 3, fromMaster: false })).toBe(-6);
		expect(computePerceptionDelta(point, { messages: 3, fromMaster: true })).toBe(-5);
		// Deterministic repeat.
		expect(computePerceptionDelta(point, { messages: 3, fromMaster: true })).toBe(-5);
		// Clamped to host cap.
		const bomb = validatePerceptionPoint(
			{
				pointId: "bomb",
				label: "Bomb",
				target: "energy",
				mode: "passive",
				fields: [{ key: "n", type: "number" }],
				mapping: [
					{ field: "n", op: "scale", weight: 100 },
					{ field: "n", op: "equals", equals: 500, delta: 12 },
				],
			},
			0,
			"layer",
		);
		expect(computePerceptionDelta(bomb, { n: 500 })).toBe(PERCEPTION_LIMITS.maxDeltaPerEvaluation);
	});

	it("validates typed custom fields, values, depth, and payload size", () => {
		const point = validatePerceptionPoint(
			{
				pointId: "mood",
				label: "Mood",
				target: "mood",
				mode: "passive",
				fields: [
					{ key: "tone", type: "enum", values: ["warm", "cool"] },
					{ key: "score", type: "number", min: 0, max: 5 },
					{ key: "note", type: "string", maxLength: 10, optional: true },
				],
			},
			0,
			"layer",
		);
		expect(validatePerceptionValues(point, { tone: "warm", score: 2, note: "ok" })).toEqual({
			tone: "warm",
			score: 2,
			note: "ok",
		});
		expect(() => validatePerceptionValues(point, { tone: "hot", score: 2 })).toThrow(/one of/);
		expect(() => validatePerceptionValues(point, { tone: "warm", score: 9 })).toThrow(/max/);
		expect(() => validatePerceptionValues(point, { tone: "warm" })).toThrow(/required/);
		expect(() => validatePerceptionValues(point, { tone: "warm", score: 1, extra: 1 })).toThrow(/unknown field/);
		const deep = validatePerceptionPoint(
			{
				pointId: "deep",
				label: "Deep",
				target: "none",
				mode: "passive",
				fields: [{ key: "blob", type: "string" }],
			},
			0,
			"layer",
		);
		expect(() => validatePerceptionValues(deep, { blob: "x".repeat(PERCEPTION_LIMITS.maxStringLength + 1) })).toThrow(
			/maxLength|exceeds/,
		);
		expect(() => validatePerceptionValues(point, { tone: "warm", score: 1, note: "y".repeat(11) })).toThrow(
			/exceeds/,
		);
		const bulkFields = Array.from({ length: 10 }, (_, i) => ({
			key: `f${i}`,
			type: "string" as const,
			maxLength: 512,
		}));
		const bulk = validatePerceptionPoint(
			{ pointId: "bulk", label: "Bulk", target: "none", mode: "passive", fields: bulkFields },
			0,
			"layer",
		);
		const bulkValues = Object.fromEntries(bulkFields.map(field => [field.key, "x".repeat(500)]));
		expect(() => validatePerceptionValues(bulk, bulkValues)).toThrow(/exceed 4096 bytes/);
		expect(() =>
			validatePerceptionPoint(
				{
					pointId: "too-many-fields",
					label: "Too many fields",
					target: "none",
					mode: "passive",
					fields: Array.from({ length: PERCEPTION_LIMITS.maxFieldsPerPoint + 1 }, (_, i) => ({
						key: `k${i}`,
						type: "string" as const,
					})),
				},
				0,
				"layer",
			),
		).toThrow(/fields exceeds/);
	});
});

describe("personal-agent perception store", () => {
	it("creates internal temporary layers, points, and custom fields without any plugin", async () => {
		const dir = await tempDir();
		const dbPath = path.join(dir, "personal-agent.db");
		const store = openPersonalAgentPerceptionStore({ dbPath });
		try {
			expect(store.path).toBe(personalAgentDbPath(dir));
			const layer = store.defineInternalLayer(
				scope,
				{
					layerId: "tmp-focus",
					label: "Focus burst",
					createdBy: "Main",
					consent: true,
					ttlMs: 60_000,
					points: [
						energyPoint(),
						{
							pointId: "observe-work",
							label: "Observe work",
							target: "none",
							mode: "passive",
							fields: [{ key: "artifact", type: "string" }],
							consent: true,
						},
					],
				},
				1_000,
			);
			expect(layer.source).toBe("internal");
			expect(layer.expiresAt).toBe(61_000);
			expect(layer.points).toHaveLength(2);
			expect(store.getLayer(scope, "tmp-focus")).toEqual(layer);
			expect(store.listLayers(scope)).toHaveLength(1);
		} finally {
			store.close();
		}
		// Tables persist in the same personal-agent.db across reopen.
		const reopened = openPersonalAgentPerceptionStore({ dbPath });
		try {
			expect(reopened.getLayer(scope, "tmp-focus")?.points.map(p => p.pointId)).toEqual([
				"chat-arrival",
				"observe-work",
			]);
		} finally {
			reopened.close();
		}
	});

	it("applies deterministic audited passive deltas and clamps senses", async () => {
		const dir = await tempDir();
		const store = openPersonalAgentPerceptionStore({ dbPath: path.join(dir, "personal-agent.db") });
		try {
			store.defineInternalLayer(
				scope,
				{
					layerId: "ambient",
					label: "Ambient",
					createdBy: "Main",
					consent: true,
					points: [energyPoint()],
				},
				100,
			);
			const first = store.observe(scope, {
				layerId: "ambient",
				pointId: "chat-arrival",
				values: { messages: 4, fromMaster: false },
				eventId: "evt-1",
				at: 200,
			});
			expect(first.evaluation).toMatchObject({ applied: true, delta: -8, sense: "energy", mode: "passive" });
			expect(store.getSenses(scope)).toEqual([
				{ workspaceKey: expect.any(String), agentId: "Main", sense: "energy", value: 42, updatedAt: 200 },
			]);
			// Repeat with positive master boost.
			store.observe(scope, {
				layerId: "ambient",
				pointId: "chat-arrival",
				values: { messages: 2, fromMaster: true },
				at: 300,
			});
			expect(store.getSenses(scope)[0]?.value).toBe(39);
			// Clamp at floor 0.
			for (let i = 0; i < 10; i++) {
				store.observe(scope, {
					layerId: "ambient",
					pointId: "chat-arrival",
					values: { messages: 10 },
					at: 400 + i,
				});
			}
			expect(store.getSenses(scope)[0]?.value).toBe(0);
			const audit = store.listAudit(scope, { sense: "energy" });
			expect(audit).toHaveLength(12);
			expect(audit[0]).toMatchObject({
				layerId: "ambient",
				pointId: "chat-arrival",
				sense: "energy",
				delta: -8,
				beforeValue: 50,
				afterValue: 42,
				reason: "perception:ambient:chat-arrival",
				source: "internal:Main",
				eventId: "evt-1",
				observationId: first.observationId,
			});
			expect(store.listSenseEvents(scope)).toHaveLength(12);
		} finally {
			store.close();
		}
	});

	it("keeps observe-only, active, unconsented, disabled, and expired points from changing senses", async () => {
		const dir = await tempDir();
		const store = openPersonalAgentPerceptionStore({ dbPath: path.join(dir, "personal-agent.db") });
		try {
			store.defineInternalLayer(
				scope,
				{
					layerId: "guard",
					label: "Guard",
					createdBy: "Main",
					consent: true,
					ttlMs: 1_000,
					points: [
						energyPoint({ pointId: "observe-only", target: "none" }),
						energyPoint({ pointId: "active", mode: "active" }),
						energyPoint({ pointId: "no-consent", consent: false }),
						energyPoint({ pointId: "disabled", enabled: false }),
					],
				},
				0,
			);
			const observe = (pointId: string, at: number) =>
				store.observe(scope, {
					layerId: "guard",
					pointId,
					values: { messages: 5 },
					at,
				}).evaluation;
			expect(observe("observe-only", 10).skipped).toBe("observe-only");
			expect(observe("active", 10).skipped).toBe("active-mode");
			expect(observe("no-consent", 10).skipped).toBe("no-consent");
			expect(observe("disabled", 10).skipped).toBe("disabled");
			expect(observe("observe-only", 1_001).skipped).toBe("expired");
			expect(store.getSenses(scope)).toEqual([]);
			expect(store.listAudit(scope)).toEqual([]);
			// Every evaluation is still recorded as an observation.
			expect(store.listObservations(scope, { includeExpired: true })).toHaveLength(5);
			// Default list hides expired observations once the clock passes TTL.
			expect(store.listObservations(scope, { now: 999 }).length).toBeGreaterThan(0);
			expect(store.listObservations(scope, { now: 5_000 })).toEqual([]);
			expect(store.purgeExpired(scope, 5_000)).toBe(5);
		} finally {
			store.close();
		}
	});

	it("supports plugin layers with plugin provenance and no-consent layer gating", async () => {
		const dir = await tempDir();
		const store = openPersonalAgentPerceptionStore({ dbPath: path.join(dir, "personal-agent.db") });
		try {
			store.definePluginLayer(
				scope,
				{
					layerId: "plugin-stream",
					label: "Plugin stream",
					pluginId: "official/game-stream",
					createdBy: "plugin",
					consent: false,
					points: [energyPoint({ pointId: "game-event" })],
				},
				100,
			);
			const layer = store.getLayer(scope, "plugin-stream");
			expect(layer?.source).toBe("plugin");
			expect(layer?.pluginId).toBe("official/game-stream");
			const blocked = store.observe(scope, {
				layerId: "plugin-stream",
				pointId: "game-event",
				values: { messages: 1 },
				at: 200,
			});
			expect(blocked.evaluation.skipped).toBe("no-consent");
			expect(store.getSenses(scope)).toEqual([]);

			expect(store.setLayerConsent(scope, "plugin-stream", true)).toBe(true);
			const applied = store.observe(scope, {
				layerId: "plugin-stream",
				pointId: "game-event",
				values: { messages: 1 },
				at: 300,
			});
			expect(applied.evaluation.applied).toBe(true);
			expect(store.listAudit(scope)[0]).toMatchObject({
				source: "plugin:official/game-stream",
				delta: -2,
				beforeValue: 50,
				afterValue: 48,
			});
			expect(() =>
				store.definePluginLayer(
					scope,
					{
						layerId: "bad-plugin",
						label: "Bad",
						createdBy: "plugin",
						points: [],
					},
					1,
				),
			).toThrow(/pluginId/);
		} finally {
			store.close();
		}
	});

	it("enforces host bounds on layers, points, fields, consent updates, and supports deletion", async () => {
		const dir = await tempDir();
		const store = openPersonalAgentPerceptionStore({ dbPath: path.join(dir, "personal-agent.db") });
		try {
			const pointCount = PERCEPTION_LIMITS.maxPointsPerLayer + 1;
			const tooManyPoints = Array.from({ length: pointCount }, (_, i) => ({
				pointId: `p-${i}`,
				label: `P ${i}`,
				target: "none" as const,
				mode: "passive" as const,
				fields: [],
			}));
			expect(() =>
				store.defineInternalLayer(
					scope,
					{ layerId: "too-many", label: "Too many", createdBy: "Main", points: tooManyPoints },
					1,
				),
			).toThrow(/points exceeds/);

			for (let i = 0; i < PERCEPTION_LIMITS.maxLayers; i++) {
				store.defineInternalLayer(scope, { layerId: `l-${i}`, label: `L ${i}`, createdBy: "Main", points: [] }, i);
			}
			expect(() =>
				store.defineInternalLayer(
					scope,
					{ layerId: "overflow", label: "Overflow", createdBy: "Main", points: [] },
					1,
				),
			).toThrow(/layer count exceeds/);
			// Replacing an existing layer is allowed at the cap.
			expect(
				store.defineInternalLayer(scope, { layerId: "l-0", label: "L 0 updated", createdBy: "Main", points: [] }, 2)
					.label,
			).toBe("L 0 updated");
			expect(store.deleteLayer(scope, "l-0")).toBe(true);
			expect(store.deleteLayer(scope, "l-0")).toBe(false);
			expect(store.getLayer(scope, "l-0")).toBeUndefined();
			expect(store.listLayers(scope)).toHaveLength(PERCEPTION_LIMITS.maxLayers - 1);

			store.defineInternalLayer(
				scope,
				{
					layerId: "flags",
					label: "Flags",
					createdBy: "Main",
					consent: true,
					points: [energyPoint({ consent: false })],
				},
				1,
			);
			expect(store.setPointFlags(scope, "flags", "chat-arrival", { consent: true })).toBe(true);
			expect(store.getLayer(scope, "flags")?.points[0]?.consent).toBe(true);
			expect(store.setPointFlags(scope, "flags", "missing", { consent: true })).toBe(false);
			expect(store.setPointFlags(scope, "flags", "chat-arrival", {})).toBe(false);
		} finally {
			store.close();
		}
	});

	it("reuses personal-agent.db alongside ingress tables and keeps 0600/WAL", async () => {
		const dir = await tempDir();
		const dbPath = path.join(dir, "personal-agent.db");
		const ingress = openPersonalAgentIngressStore({ dbPath });
		const perception = openPersonalAgentPerceptionStore({ dbPath });
		try {
			ingress.appendInbound(
				{
					workspaceRoot: scope.workspaceRoot,
					agentId: "Main",
					sourceId: "src",
					externalId: "ext-1",
					conversationId: "c-1",
					senderId: "u-1",
					kind: "text",
					text: "hi",
					occurredAt: 1,
				},
				2,
			);
			perception.defineInternalLayer(
				scope,
				{ layerId: "shared", label: "Shared", createdBy: "Main", consent: true, points: [energyPoint()] },
				1,
			);
			perception.observe(scope, {
				layerId: "shared",
				pointId: "chat-arrival",
				values: { messages: 1 },
				at: 2,
			});
			expect(ingress.listInbound({ workspaceRoot: scope.workspaceRoot, agentId: "Main" })).toHaveLength(1);
			expect(perception.getSenses(scope)[0]?.value).toBe(48);
		} finally {
			perception.close();
			ingress.close();
		}
		const db = new Database(dbPath, { readonly: true });
		try {
			const journal = db.query<{ journal_mode: string }, []>("PRAGMA journal_mode").get();
			expect(journal?.journal_mode.toLowerCase()).toBe("wal");
			const tables = db
				.query<{ name: string }, []>("SELECT name FROM sqlite_master WHERE type = 'table'")
				.all()
				.map(row => row.name);
			expect(tables).toContain("personal_ingress");
			expect(tables).toContain("personal_ingress_cursor");
			expect(tables).toContain("personal_perception_layers");
			expect(tables).toContain("personal_perception_points");
			expect(tables).toContain("personal_perception_observations");
			expect(tables).toContain("personal_perception_audit");
			expect(tables).toContain("senses_state");
			expect(tables).toContain("senses_events");
			// Only one DB file: WAL sidecars are SQLite's own, not a second store.
			const dbs = fs.readdirSync(dir).filter(name => name.endsWith(".db"));
			expect(dbs).toEqual(["personal-agent.db"]);
		} finally {
			db.close();
		}
		const stat = fs.statSync(dbPath);
		if (process.platform !== "win32") expect(stat.mode & 0o777).toBe(0o600);
	});

	it("rejects missing scope fields and unknown layers/points on observe", async () => {
		const dir = await tempDir();
		const store = openPersonalAgentPerceptionStore({ dbPath: path.join(dir, "personal-agent.db") });
		try {
			expect(() => store.defineInternalLayer({ workspaceRoot: "", agentId: "Main" }, { createdBy: "Main" })).toThrow(
				/workspaceRoot/,
			);
			expect(() => store.observe(scope, { layerId: "missing", pointId: "x", values: {} })).toThrow(/not found/);
			store.defineInternalLayer(
				scope,
				{ layerId: "present", label: "Present", createdBy: "Main", points: [energyPoint()] },
				1,
			);
			expect(() => store.observe(scope, { layerId: "present", pointId: "missing", values: {} })).toThrow(
				/point "missing" not found/,
			);
			expect(() =>
				store.observe(scope, {
					layerId: "present",
					pointId: "chat-arrival",
					values: { messages: "not-a-number" },
				}),
			).toThrow(/"chat-arrival"|field "messages"|must be a finite number/);
		} finally {
			store.close();
		}
	});
});
