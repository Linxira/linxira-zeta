import { describe, expect, it } from "bun:test";
import {
	ISOLATION_ADMISSION_LIMIT,
	IsolationAdmissionGate,
	gitQueueDepth,
	isolationInFlight,
	readIsolationLoad,
	withIsolationAdmission,
} from "../../src/task/isolation-admission";

describe("isolation admission ceiling", () => {
	it("uses a positive platform default and clamps a useless limit", () => {
		expect(ISOLATION_ADMISSION_LIMIT).toBe(process.platform === "win32" ? 2 : 4);
		expect(new IsolationAdmissionGate(0).limit).toBe(1);
		expect(new IsolationAdmissionGate(2).limit).toBe(2);
	});

	it("caps concurrent checkout/baseline work and reports the queue depth", async () => {
		const gate = new IsolationAdmissionGate(2);
		const started = Array.from({ length: 5 }, () => Promise.withResolvers<void>());
		const proceed = Array.from({ length: 5 }, () => Promise.withResolvers<void>());
		let active = 0;
		let peak = 0;
		const work = Array.from({ length: 5 }, (_, index) =>
			withIsolationAdmission(
				async () => {
					active++;
					peak = Math.max(peak, active);
					started[index].resolve();
					await proceed[index].promise;
					active--;
					return index;
				},
				undefined,
				gate,
			),
		);
		// Two admitted workers hold the lane; three callers wait behind them.
		expect(gate.inFlight).toBe(2);
		expect(gate.queueDepth).toBe(3);
		await Promise.all([started[0].promise, started[1].promise]);
		expect(active).toBe(2);

		// Releasing one slot transfers it straight to the next waiter.
		proceed[0].resolve();
		await started[2].promise;
		expect(gate.inFlight).toBe(2);
		expect(gate.queueDepth).toBe(2);
		expect(active).toBe(2);

		for (const index of [1, 2, 3, 4]) proceed[index].resolve();
		expect(await Promise.all(work)).toEqual([0, 1, 2, 3, 4]);
		expect(peak).toBe(2);
		expect(active).toBe(0);
		expect(gate.inFlight).toBe(0);
		expect(gate.queueDepth).toBe(0);
	});

	it("releases the slot when the admitted work throws", async () => {
		const gate = new IsolationAdmissionGate(1);
		const failing = withIsolationAdmission(
			async () => {
				throw new Error("baseline exploded");
			},
			undefined,
			gate,
		);
		await expect(failing).rejects.toThrow("baseline exploded");
		expect(gate.inFlight).toBe(0);
		expect(gate.queueDepth).toBe(0);

		expect(await withIsolationAdmission(async () => "next", undefined, gate)).toBe("next");
		expect(gate.inFlight).toBe(0);
	});

	it("drops an aborted waiter without consuming the release it waited for", async () => {
		const gate = new IsolationAdmissionGate(1);
		const release = await gate.acquire();
		const controller = new AbortController();
		const queued = withIsolationAdmission(async () => "never", controller.signal, gate);
		expect(gate.queueDepth).toBe(1);
		controller.abort(new Error("parent cancelled"));
		await expect(queued).rejects.toThrow("parent cancelled");
		expect(gate.queueDepth).toBe(0);
		expect(gate.inFlight).toBe(1); // still just the holder: the abort took nothing

		// Release is idempotent: a double call cannot admit two holders.
		release();
		release();
		expect(gate.inFlight).toBe(0);
		expect(await withIsolationAdmission(async () => "after", undefined, gate)).toBe("after");
	});

	it("reuses a slot already held higher in the call stack", async () => {
		const gate = new IsolationAdmissionGate(1);
		const result = await withIsolationAdmission(
			async () => {
				// A nested public helper (e.g. captureBaseline under the runner's
				// setup) must not deadlock on the single slot.
				return withIsolationAdmission(async () => "nested", undefined, gate);
			},
			undefined,
			gate,
		);
		expect(result).toBe("nested");
		expect(gate.inFlight).toBe(0);
	});

	it("exposes the live lane as an observable load", () => {
		// Three synchronous reads, so no other test can interleave here.
		const load = readIsolationLoad();
		expect(load.isolationInFlight).toBe(isolationInFlight());
		expect(load.gitQueueDepth).toBe(gitQueueDepth());
		expect(load.isolationInFlight).toBeGreaterThanOrEqual(0);
	});
});
