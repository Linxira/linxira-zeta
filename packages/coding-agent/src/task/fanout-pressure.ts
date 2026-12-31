/**
 * Pressure gate for subagent fan-out.
 *
 * Fan-out is the fastest way for one session to turn a tight machine into an
 * out-of-memory crash or a git storm: every `task` spawn is another process
 * with its own runtime, and every isolated spawn copies a worktree and then
 * walks it for a baseline. `task.maxConcurrency` is a *work* limit, not a
 * memory or host-IO limit.
 *
 * The gate samples both rails when a spawn permit is about to be taken — memory
 * (this process RSS and what the OS reports free) and the git isolation lane
 * (`isolation-admission.ts`: checkouts/baselines in flight and queued). It
 * lowers the effective ceiling while either rail is short. It never raises the
 * configured cap, never touches work that is already running, never kills
 * anything, and returns to the configured value as soon as both rails are
 * healthy again — a safety rail, not a scheduler.
 *
 * The thresholds are constants on purpose: `task.maxConcurrency` stays the one
 * knob that expresses intent, and a rail nobody tunes is a rail nobody blames
 * for the wrong number.
 */

import { freemem, totalmem } from "node:os";
import { ISOLATION_ADMISSION_LIMIT, readIsolationLoad } from "./isolation-admission";
import { normalizeConcurrencyLimit } from "./parallel";

/** How short the machine is on memory right now. */
export type MemoryPressureLevel = "ok" | "tight" | "critical";

/** How deep the git isolation lane is: queued checkout/baseline work. */
export type GitPressureLevel = "ok" | "tight" | "critical";

/** Below this share of installed memory the machine counts as short. */
const TIGHT_FREE_RATIO = 0.15;
/** Below this share it counts as critical. */
const CRITICAL_FREE_RATIO = 0.08;
/** Process RSS that counts as short regardless of what the OS still reports free. */
const TIGHT_RSS_BYTES = 6 * 1024 ** 3;
/** Process RSS that counts as critical. */
const CRITICAL_RSS_BYTES = 10 * 1024 ** 3;
/** Ceiling applied while `tight`; a configured `0` ("Unlimited") is bounded by it. */
const TIGHT_FANOUT_CAP = 8;
/** Ceiling applied while `critical`. */
const CRITICAL_FANOUT_CAP = 2;
/** Isolated setups/baselines already queued behind the lane that count as short. */
const GIT_QUEUE_TIGHT = 2;
/** Queued isolated setups/baselines that count as critical. */
const GIT_QUEUE_CRITICAL = 4;
/** Spawn ceiling while the git lane is short: still parallel, no fresh storm. */
const GIT_TIGHT_FANOUT_CAP = 4;
/** Spawn ceiling while the git lane is critical. */
const GIT_CRITICAL_FANOUT_CAP = 2;

/** One memory reading: this process, plus what the OS says is available. */
export interface MemorySample {
	rssBytes: number;
	systemTotalBytes: number;
	systemFreeBytes: number;
}

/** One git isolation-lane reading (`isolation-admission.ts`). */
export interface GitLoadSample {
	/** Checkout/baseline captures currently holding a slot. */
	isolationInFlight: number;
	/** Spawns whose checkout/baseline is waiting for a slot. */
	gitQueueDepth: number;
}

/** Read the current sample — the same sources the profiler and crash reports use. */
export function readMemorySample(): MemorySample {
	return {
		rssBytes: process.memoryUsage().rss,
		systemTotalBytes: totalmem(),
		systemFreeBytes: freemem(),
	};
}

/** Classify a sample; the worse of the two signals wins. */
export function memoryPressureLevel(sample: MemorySample = readMemorySample()): MemoryPressureLevel {
	let level: MemoryPressureLevel = "ok";
	if (Number.isFinite(sample.systemTotalBytes) && sample.systemTotalBytes > 0) {
		const freeRatio = sample.systemFreeBytes / sample.systemTotalBytes;
		if (freeRatio < CRITICAL_FREE_RATIO) level = "critical";
		else if (freeRatio < TIGHT_FREE_RATIO) level = "tight";
	}
	if (sample.rssBytes >= CRITICAL_RSS_BYTES) return "critical";
	if (sample.rssBytes >= TIGHT_RSS_BYTES && level === "ok") return "tight";
	return level;
}

/**
 * Concurrency for one fan-out decision: the configured cap, lowered while
 * memory is short. Never above the configured value, and a configured `0`
 * ("Unlimited") becomes a bounded ceiling under pressure instead of staying
 * unbounded.
 */
export function effectiveFanOutCap(configured: number, level: MemoryPressureLevel): number {
	return capUnder(configured, memoryFanOutCeiling(level));
}

/**
 * How deep the git isolation lane is. Queued checkout/baseline work counts
 * first; a fully occupied lane (the next isolated spawn would queue) already
 * counts as short, because its claim is one spawn away from showing up as
 * depth.
 */
export function gitPressureLevel(load: GitLoadSample = readIsolationLoad()): GitPressureLevel {
	if (load.gitQueueDepth >= GIT_QUEUE_CRITICAL) return "critical";
	if (load.gitQueueDepth >= GIT_QUEUE_TIGHT) return "tight";
	if (load.isolationInFlight >= ISOLATION_ADMISSION_LIMIT) return "tight";
	return "ok";
}

/**
 * One fan-out decision from a fresh memory sample and the isolation lane: the
 * configured cap adjusted by whichever rail is worse. Both the task spawn
 * permit and the workpool call this at each admission/limit check, so injected
 * samples (a test, a profile replay) exercise the same arithmetic production
 * uses.
 */
export function resolveFanOutCap(
	configured: number,
	sample: MemorySample = readMemorySample(),
	load: GitLoadSample = readIsolationLoad(),
): number {
	const ceiling = Math.min(memoryFanOutCeiling(memoryPressureLevel(sample)), gitFanOutCeiling(gitPressureLevel(load)));
	return capUnder(configured, ceiling);
}

/** A configured cap bounded by `ceiling`; `Infinity` means "only the configured cap". */
function capUnder(configured: number, ceiling: number): number {
	const cap = normalizeConcurrencyLimit(configured);
	if (!Number.isFinite(ceiling)) return cap;
	// `normalizeConcurrencyLimit` keeps `0` as the "Unlimited" sentinel (the
	// caller converts it, e.g. `Semaphore` widens it to Infinity). Under pressure
	// that sentinel becomes the bounded ceiling instead of a zero-width cap.
	return cap > 0 ? Math.max(1, Math.min(cap, ceiling)) : ceiling;
}

function memoryFanOutCeiling(level: MemoryPressureLevel): number {
	if (level === "critical") return CRITICAL_FANOUT_CAP;
	if (level === "tight") return TIGHT_FANOUT_CAP;
	return Number.POSITIVE_INFINITY;
}

function gitFanOutCeiling(level: GitPressureLevel): number {
	if (level === "critical") return GIT_CRITICAL_FANOUT_CAP;
	if (level === "tight") return GIT_TIGHT_FANOUT_CAP;
	return Number.POSITIVE_INFINITY;
}

/** One-line explanation for the log, or `undefined` while pressure is `ok`. */
export function describePressure(level: MemoryPressureLevel, sample: MemorySample): string | undefined {
	if (level === "ok") return undefined;
	const gib = (bytes: number) => (bytes / 1024 ** 3).toFixed(1);
	return (
		`memory pressure (${level}): rss ${gib(sample.rssBytes)} GiB, ` +
		`system free ${gib(sample.systemFreeBytes)} of ${gib(sample.systemTotalBytes)} GiB — ` +
		"subagent fan-out ceiling lowered for this decision (task.maxConcurrency unchanged)"
	);
}
