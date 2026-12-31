/** Bounded fan-out keeps results in input order and never runs more than `limit` calls at once. */
import { describe, expect, it } from "bun:test";
import { mapLimit } from "../../src/utils/map-limit";

/** Drain queued microtasks so a released worker's next step is observable. */
async function flush(): Promise<void> {
	for (let i = 0; i < 8; i += 1) await Promise.resolve();
}

/** A loader that blocks on a per-item gate, so the test decides when a worker advances. */
function gatedRun(): {
	run: (value: number) => Promise<number>;
	started: number[];
	release: (value: number) => void;
} {
	const started: number[] = [];
	const gates = new Map<number, () => void>();
	const run = async (value: number): Promise<number> => {
		started.push(value);
		const { promise, resolve } = Promise.withResolvers<void>();
		gates.set(value, resolve);
		await promise;
		return value * 2;
	};
	return {
		run,
		started,
		release: value => {
			const gate = gates.get(value);
			if (!gate) throw new Error(`no gate for ${value}`);
			gate();
		},
	};
}

describe("mapLimit", () => {
	it("runs at most `limit` calls at once and starts the next as one finishes", async () => {
		const { run, started, release } = gatedRun();
		const pending = mapLimit([0, 1, 2, 3, 4, 5], 2, run);
		expect(started).toEqual([0, 1]);

		release(0);
		await flush();
		expect(started).toEqual([0, 1, 2]);

		release(1);
		await flush();
		expect(started).toEqual([0, 1, 2, 3]);

		for (const value of [2, 3, 4, 5]) {
			release(value);
			await flush();
		}
		expect(await pending).toEqual([0, 2, 4, 6, 8, 10]);
	});

	it("starts every item at once when the list is shorter than the limit", async () => {
		const { run, started, release } = gatedRun();
		const pending = mapLimit([7, 8], 8, run);
		// Both started without waiting for either to finish.
		expect(started).toEqual([7, 8]);
		release(7);
		release(8);
		expect(await pending).toEqual([14, 16]);
	});

	it("answers an empty list without starting a worker", async () => {
		let calls = 0;
		expect(await mapLimit([], 4, async () => (calls += 1))).toEqual([]);
		expect(calls).toBe(0);
	});

	it("propagates a rejection and stops starting new items", async () => {
		let started = 0;
		await expect(
			mapLimit([1, 2, 3, 4, 5, 6], 2, async value => {
				started += 1;
				if (value === 2) throw new Error("boom");
				return value;
			}),
		).rejects.toThrow("boom");
		expect(started).toBeLessThan(6);
	});
});
