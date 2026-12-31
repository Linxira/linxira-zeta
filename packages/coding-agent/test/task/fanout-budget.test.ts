import { describe, expect, it } from "bun:test";
import { ISOLATION_ADMISSION_LIMIT } from "../../src/task/isolation-admission";
import {
	effectiveFanOutCap,
	gitPressureLevel,
	resolveFanOutCap,
	type GitLoadSample,
	type MemorySample,
} from "../../src/task/fanout-pressure";
import { resolveBatchWriteBarrier } from "../../src/task/spawn-policy";
import type { AgentDefinition } from "../../src/task/types";

const GIB = 1024 ** 3;

function sample(overrides: Partial<MemorySample> = {}): MemorySample {
	return {
		rssBytes: 512 * 1024 ** 2,
		systemTotalBytes: 16 * GIB,
		systemFreeBytes: 12 * GIB,
		...overrides,
	};
}

function gitLoad(overrides: Partial<GitLoadSample> = {}): GitLoadSample {
	return { isolationInFlight: 0, gitQueueDepth: 0, ...overrides };
}

const writer: AgentDefinition = {
	name: "task",
	description: "writes",
	systemPrompt: "",
	source: "bundled",
};

const reader: AgentDefinition = {
	name: "scout",
	description: "reads",
	systemPrompt: "",
	tools: ["read", "grep", "glob"],
	source: "bundled",
};

describe("memory-pressure fan-out wiring", () => {
	it("lowers a sampled ceiling to the conservative tight/critical bounds", () => {
		expect(resolveFanOutCap(32, sample({ systemFreeBytes: 2 * GIB }), gitLoad())).toBe(8);
		expect(resolveFanOutCap(32, sample({ rssBytes: 11 * GIB }), gitLoad())).toBe(2);
	});

	it("never raises a configured cap and bounds unlimited under pressure", () => {
		expect(resolveFanOutCap(4, sample({ systemFreeBytes: 2 * GIB }), gitLoad())).toBe(4);
		expect(resolveFanOutCap(0, sample(), gitLoad())).toBe(0);
		expect(resolveFanOutCap(0, sample({ systemFreeBytes: 2 * GIB }), gitLoad())).toBe(8);
		expect(resolveFanOutCap(0, sample({ rssBytes: 11 * GIB }), gitLoad())).toBe(2);
		expect(effectiveFanOutCap(32, "ok")).toBe(32);
	});
});

describe("git isolation backpressure", () => {
	it("lowers new spawn admission while checkout/baseline work is queued", () => {
		expect(gitPressureLevel(gitLoad())).toBe("ok");
		expect(gitPressureLevel(gitLoad({ gitQueueDepth: 2 }))).toBe("tight");
		expect(gitPressureLevel(gitLoad({ gitQueueDepth: 4 }))).toBe("critical");
		expect(resolveFanOutCap(32, sample(), gitLoad({ gitQueueDepth: 2 }))).toBe(4);
		expect(resolveFanOutCap(32, sample(), gitLoad({ gitQueueDepth: 4 }))).toBe(2);
	});

	it("treats a saturated isolation lane as short and never kills running work", () => {
		const saturated = gitLoad({ isolationInFlight: ISOLATION_ADMISSION_LIMIT });
		expect(gitPressureLevel(saturated)).toBe("tight");
		// A configured cap below the ceiling is untouched: the rail only lowers.
		expect(resolveFanOutCap(2, sample(), gitLoad({ gitQueueDepth: 4 }))).toBe(2);
		// Unlimited stays bounded once the lane is deep.
		expect(resolveFanOutCap(0, sample(), gitLoad({ gitQueueDepth: 4 }))).toBe(2);
	});

	it("keeps the memory rail when the git lane is idle", () => {
		expect(resolveFanOutCap(8, sample(), gitLoad())).toBe(8);
		expect(resolveFanOutCap(32, sample({ rssBytes: 11 * GIB }), gitLoad())).toBe(2);
		// Whichever rail is stricter wins.
		expect(resolveFanOutCap(32, sample({ systemFreeBytes: 2 * GIB }), gitLoad({ gitQueueDepth: 4 }))).toBe(2);
	});
});

describe("batch integration barrier", () => {
	it("defers isolated apply only for multi-writer batches", () => {
		expect(resolveBatchWriteBarrier([reader, reader], [false, false]).deferIsolatedApply).toBe(false);
		expect(resolveBatchWriteBarrier([writer], [true]).deferIsolatedApply).toBe(false);
		const mixed = resolveBatchWriteBarrier([writer, writer, reader], [true, false, false]);
		expect(mixed.writerCount).toBe(2);
		expect(mixed.isolatedWriterCount).toBe(1);
		expect(mixed.sharedWriterCount).toBe(1);
		expect(mixed.deferIsolatedApply).toBe(true);
		expect(resolveBatchWriteBarrier([writer, writer], [true, true]).deferIsolatedApply).toBe(true);
	});
});
