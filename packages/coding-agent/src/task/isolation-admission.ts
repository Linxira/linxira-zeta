/**
 * Process-wide admission ceiling for isolation setup and baseline capture.
 *
 * Materialising an isolated worktree (`git worktree add`, a copy, a mount) and
 * taking its baseline (`diffText` twice, `ls-files`, then one `--no-index`
 * diff per untracked file) are the heaviest git operations a task spawn
 * performs. Parallel subagent *reasoning* must stay parallel; this gate queues
 * only that checkout/baseline work, so simultaneous spawns cannot stack
 * whole-worktree walks and wedge the machine (the Windows CPU storm this rail
 * exists for).
 *
 * The lane is per process, like the native runner's own admission gate
 * (`crates/vcs/src/git/cli.rs`): every isolated run in this process shares it.
 * It is deliberately not a setting — the ceiling is a product decision.
 *
 * The queue depth exported here is the `gitQueueDepth` spawn backpressure
 * signal in `fanout-pressure.ts`: when checkout/baseline work is stacked, new
 * spawn admission drops instead of killing anything already running.
 */
import { AsyncLocalStorage } from "node:async_hooks";
import { normalizeConcurrencyLimit } from "./parallel";

/**
 * Worktree materialisations/baseline captures admitted at once.
 *
 * Windows pays for each copy and whole-worktree walk in file-cache pressure
 * (two keep one spawn progressing while a second waits); POSIX keeps four,
 * matching the native runner's heavy lane.
 */
export const ISOLATION_ADMISSION_LIMIT = process.platform === "win32" ? 2 : 4;

/** Marks a call stack already holding a slot, so nested public helpers reuse it. */
const admittedScope = new AsyncLocalStorage<true>();

function abortReason(signal: AbortSignal): unknown {
	return signal.reason ?? new Error("Isolation admission aborted");
}

interface Waiter {
	resolve: () => void;
	reject: (reason: unknown) => void;
	signal?: AbortSignal;
	onAbort?: () => void;
}

/**
 * Counting gate with an abort-aware queue.
 *
 * Kept here instead of reusing `Semaphore` because the queue depth is an
 * exported backpressure signal and a release must hand its slot straight to the
 * next waiter, so the count never dips below the ceiling and lets a new caller
 * jump the queue.
 */
export class IsolationAdmissionGate {
	readonly #limit: number;
	#inFlight = 0;
	readonly #waiters: Waiter[] = [];

	constructor(limit: number) {
		this.#limit = Math.max(1, normalizeConcurrencyLimit(limit));
	}

	get limit(): number {
		return this.#limit;
	}

	get inFlight(): number {
		return this.#inFlight;
	}

	get queueDepth(): number {
		return this.#waiters.length;
	}

	/**
	 * Resolve with an idempotent release, or reject when `signal` aborts while
	 * queued. An aborted caller never consumes the release it was waiting for.
	 */
	async acquire(signal?: AbortSignal): Promise<() => void> {
		if (signal?.aborted) throw abortReason(signal);
		if (this.#inFlight < this.#limit) {
			this.#inFlight++;
			return this.#permit();
		}
		const { promise, resolve, reject } = Promise.withResolvers<void>();
		const waiter: Waiter = { resolve, reject, signal };
		if (signal) {
			waiter.onAbort = () => {
				const index = this.#waiters.indexOf(waiter);
				if (index >= 0) this.#waiters.splice(index, 1);
				reject(abortReason(signal));
			};
			signal.addEventListener("abort", waiter.onAbort, { once: true });
		}
		this.#waiters.push(waiter);
		await promise;
		if (signal?.aborted) {
			// The release handed over the slot just as the caller aborted; pass it on.
			this.#handOffOrRelease();
			throw abortReason(signal);
		}
		return this.#permit();
	}

	/** One idempotent release: a double release can never shrink the ceiling. */
	#permit(): () => void {
		let released = false;
		return () => {
			if (released) return;
			released = true;
			this.#handOffOrRelease();
		};
	}

	#handOffOrRelease(): void {
		const next = this.#waiters.shift();
		if (next) {
			if (next.signal && next.onAbort) next.signal.removeEventListener("abort", next.onAbort);
			// The slot transfers directly: `#inFlight` stays put, so a caller that
			// arrives now queues behind the waiter already waiting.
			next.resolve();
			return;
		}
		this.#inFlight--;
	}
}

/** The one gate every isolated run in this process shares. */
const gate = new IsolationAdmissionGate(ISOLATION_ADMISSION_LIMIT);

/**
 * Run `work` inside the isolation lane, or straight through when the caller is
 * already admitted (a worktree helper nested under the runner's setup+baseline
 * unit). `admission` exists so a test can drive its own gate; nesting is
 * detected by the call stack, not by which gate was passed.
 */
export async function withIsolationAdmission<T>(
	work: () => Promise<T>,
	signal?: AbortSignal,
	admission: IsolationAdmissionGate = gate,
): Promise<T> {
	if (admittedScope.getStore() === true) return work();
	const release = await admission.acquire(signal);
	try {
		return await admittedScope.run(true, work);
	} finally {
		release();
	}
}

/** Isolated checkout/baseline work currently holding a slot. */
export function isolationInFlight(): number {
	return gate.inFlight;
}

/**
 * Work queued behind the isolation lane. This is the `gitQueueDepth` signal:
 * each waiter is a spawn whose checkout or whole-worktree baseline has not
 * started because an earlier one is still using the host.
 */
export function gitQueueDepth(): number {
	return gate.queueDepth;
}

/** One observation of the isolation lane, consumed by `fanout-pressure.ts`. */
export interface IsolationLoad {
	isolationInFlight: number;
	gitQueueDepth: number;
}

/** Read the current lane state for one admission decision. */
export function readIsolationLoad(): IsolationLoad {
	return { isolationInFlight: gate.inFlight, gitQueueDepth: gate.queueDepth };
}
