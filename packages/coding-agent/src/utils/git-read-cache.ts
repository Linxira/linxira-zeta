/**
 * Process-wide cache for the cheap-to-share Git reads of one worktree.
 *
 * The Pages gateway (`server/web-gateway/git*.ts`) and the TUI sidebar
 * (`modes/components/sidebar-git.ts`) read the same checkout from every tab,
 * session and page. A `git status` is the expensive read here: it walks the
 * whole working tree, and until this cache existed each caller opened its own
 * read on its own timer, so ten tabs meant ten concurrent status walks of one
 * repository. This module gives every caller the same answer instead.
 *
 * Semantics the callers rely on:
 *
 * - **Key** is `realpath(worktree root) + op + normalized arguments`, so two
 *   spellings of one checkout share an entry while a linked worktree — same
 *   refs, different index and working tree — never does.
 * - **Singleflight**: callers that miss while a read for the key is in flight
 *   join that read instead of starting another one.
 * - **TTL**: an answer stays usable for {@link GIT_READ_TTL_MS}; an expired
 *   answer is re-read, never served stale.
 * - **Failures are not cached**: a rejected read is forgotten, and the next
 *   caller tries again.
 * - **Invalidation**: {@link GitReadCache.invalidate} drops one worktree's
 *   entries and bumps its generation, so a read that started before a write
 *   neither fills the cache nor answers a caller that arrived after the write.
 *
 * The module is dependency-free on purpose: the TUI imports it directly, and
 * `utils/repo-lock.ts` invalidates from its release path without pulling the
 * web gateway into the TUI bundle.
 */

import { realpathSync } from "node:fs";
import { resolve } from "node:path";

/**
 * Reads this cache knows how to share; one entry namespace per op. `status` is
 * the gateway's status payload, `sidebar` the sidebar's branch/divergence/
 * counts/commits snapshot; a `statusSummary`-shaped count is deliberately not
 * an op — the mutation paths read the index directly instead of scanning the
 * working tree again just for a number.
 */
export type GitReadOp = "status" | "worktrees" | "branches" | "sidebar";

/** How long a read answer stays usable; a write through the repo lock invalidates earlier. */
export const GIT_READ_TTL_MS = 2_500;

interface CacheEntry {
	readonly root: string;
	readonly value: unknown;
	readonly expiresAt: number;
}

interface InFlightRead {
	readonly generation: number;
	readonly promise: Promise<unknown>;
}

export interface GitReadCacheOptions {
	/** Clock used for expiry; injectable so tests move time instead of sleeping. */
	now?: () => number;
}

/**
 * Comparison key for a worktree root: the resolved real path, `/`-separated
 * and, on Windows, lowercased so one checkout cannot alias itself by case.
 * `realpath` needs the directory to exist; a deleted checkout falls back to
 * the lexical path.
 */
function rootKey(root: string): string {
	let absolute: string;
	try {
		absolute = realpathSync(root);
	} catch {
		absolute = resolve(root);
	}
	const slashed = absolute.replace(/\\/g, "/").replace(/\/+$/, "");
	return process.platform === "win32" ? slashed.toLowerCase() : slashed;
}

/** Objects canonicalized by sorted key; arrays keep their order (a pathspec list is ordered input). */
function canonicalArgs(value: unknown): unknown {
	if (Array.isArray(value)) return value.map(canonicalArgs);
	if (value !== null && typeof value === "object") {
		const source = value as Record<string, unknown>;
		const out: Record<string, unknown> = {};
		for (const key of Object.keys(source).sort()) out[key] = canonicalArgs(source[key]);
		return out;
	}
	return value;
}

function normalizeArgs(args: unknown): string {
	if (args === undefined) return "";
	return JSON.stringify(canonicalArgs(args)) ?? "";
}

/** One process's shared answers for its Git reads. */
export class GitReadCache {
	readonly #entries = new Map<string, CacheEntry>();
	readonly #inFlight = new Map<string, InFlightRead>();
	readonly #generations = new Map<string, number>();
	readonly #now: () => number;

	constructor(options: GitReadCacheOptions = {}) {
		this.#now = options.now ?? Date.now;
	}

	/**
	 * The cached answer for `op` on the worktree rooted at `root`, else one
	 * run of `load` shared by every caller that asks while it is in flight.
	 * A rejected `load` is not cached.
	 */
	async read<T>(root: string, op: GitReadOp, args: unknown, load: () => Promise<T>): Promise<T> {
		const rootId = rootKey(root);
		const key = `${rootId}\0${op}\0${normalizeArgs(args)}`;
		const cached = this.#entries.get(key);
		if (cached !== undefined) {
			if (cached.expiresAt > this.#now()) return cached.value as T;
			// Drop the answer as it expires, so an idle process does not hold a
			// status payload for a worktree nobody asks about again.
			this.#entries.delete(key);
		}
		const generation = this.#generations.get(rootId) ?? 0;
		const running = this.#inFlight.get(key);
		// A read that started before an invalidation must not answer a caller
		// that arrived after it: only a same-generation read is joined.
		if (running !== undefined && running.generation === generation) return running.promise as Promise<T>;
		const run = this.#load(key, rootId, generation, load);
		const inFlight: InFlightRead = { generation, promise: run };
		this.#inFlight.set(key, inFlight);
		const settle = (): void => {
			if (this.#inFlight.get(key) === inFlight) this.#inFlight.delete(key);
		};
		void run.then(settle, settle);
		return run;
	}

	/**
	 * Drop every cached answer for `root` — the worktree a write just changed.
	 * Reads already in flight keep their own result but cannot fill the cache.
	 */
	invalidate(root: string): void {
		const rootId = rootKey(root);
		this.#generations.set(rootId, (this.#generations.get(rootId) ?? 0) + 1);
		for (const [key, entry] of this.#entries) if (entry.root === rootId) this.#entries.delete(key);
	}

	async #load<T>(key: string, root: string, generation: number, load: () => Promise<T>): Promise<T> {
		const value = await load();
		// A write during the read leaves this answer stale: drop it rather than
		// serve it from the next miss.
		if ((this.#generations.get(root) ?? 0) === generation) {
			this.#entries.set(key, { root, value, expiresAt: this.#now() + GIT_READ_TTL_MS });
			this.#prune();
		}
		return value;
	}

	#prune(): void {
		const now = this.#now();
		for (const [key, entry] of this.#entries) if (entry.expiresAt <= now) this.#entries.delete(key);
	}
}

/** The one cache the gateway and the sidebar share in this process. */
export const gitReadCache = new GitReadCache();
