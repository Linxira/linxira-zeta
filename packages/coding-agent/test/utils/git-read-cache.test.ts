/**
 * The shared Git read cache: one loader run per key while callers wait, a TTL
 * that expires answers instead of serving them stale, per-worktree
 * invalidation that also protects callers arriving after a write, and no
 * poison from a failed read.
 */
import { afterAll, describe, expect, it } from "bun:test";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { GIT_READ_TTL_MS, GitReadCache } from "../../src/utils/git-read-cache";

let roots: string[] = [];

async function tempRoot(name: string): Promise<string> {
	const root = await fs.mkdtemp(path.join(os.tmpdir(), `zeta-git-read-cache-${name}-`));
	roots.push(root);
	return root;
}

/** A deferred the caller resolves by hand. */
function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void; reject: (error: unknown) => void } {
	const { promise, resolve, reject } = Promise.withResolvers<T>();
	return { promise, resolve, reject };
}

afterAll(async () => {
	await Promise.all(roots.map(root => fs.rm(root, { recursive: true, force: true })));
	roots = [];
});

describe("GitReadCache", () => {
	it("runs one read for ten concurrent callers", async () => {
		const root = await tempRoot("singleflight");
		const cache = new GitReadCache();
		const gate = deferred<string>();
		let loads = 0;
		const load = (): Promise<string> => {
			loads += 1;
			return gate.promise;
		};

		const pending = Array.from({ length: 10 }, () => cache.read(root, "status", {}, load));
		expect(loads).toBe(1);
		gate.resolve("answer");
		expect(await Promise.all(pending)).toEqual(Array.from({ length: 10 }, () => "answer"));
		expect(loads).toBe(1);
	});

	it("keeps an answer for the TTL, then re-reads it", async () => {
		const root = await tempRoot("ttl");
		const clock = { now: 1_000 };
		const cache = new GitReadCache({ now: () => clock.now });
		let loads = 0;
		const load = async (): Promise<number> => {
			loads += 1;
			return loads;
		};

		expect(await cache.read(root, "status", {}, load)).toBe(1);
		clock.now += GIT_READ_TTL_MS - 1;
		expect(await cache.read(root, "status", {}, load)).toBe(1);
		expect(loads).toBe(1);

		clock.now += 1;
		expect(await cache.read(root, "status", {}, load)).toBe(2);
		expect(loads).toBe(2);
	});

	it("shares an entry between spellings of one checkout and not between worktrees", async () => {
		const first = await tempRoot("roots-a");
		const second = await tempRoot("roots-b");
		await fs.mkdir(path.join(first, "sub"));
		const cache = new GitReadCache();
		const loads: string[] = [];
		const load = (root: string) => async (): Promise<string> => {
			loads.push(root);
			return root;
		};

		await cache.read(first, "status", {}, load(first));
		// `first/sub/..` resolves to the same real path: one entry, not two.
		await cache.read(path.join(first, "sub", ".."), "status", {}, load(first));
		expect(loads).toHaveLength(1);

		await cache.read(second, "status", {}, load(second));
		expect(loads).toHaveLength(2);
	});

	it("separates ops and normalized arguments", async () => {
		const root = await tempRoot("args");
		const cache = new GitReadCache();
		let loads = 0;
		const load = async (): Promise<number> => {
			loads += 1;
			return loads;
		};

		await cache.read(root, "status", {}, load);
		await cache.read(root, "branches", {}, load);
		await cache.read(root, "status", { limit: 5, offset: 0 }, load);
		// Same argument object with another key order is the same read.
		await cache.read(root, "status", { offset: 0, limit: 5 }, load);
		expect(loads).toBe(3);
	});

	it("drops one worktree's answers on invalidation, keeping the other's", async () => {
		const first = await tempRoot("invalidate-a");
		const second = await tempRoot("invalidate-b");
		const cache = new GitReadCache();
		const loads = new Map<string, number>();
		const load = (root: string) => async (): Promise<string> => {
			const count = (loads.get(root) ?? 0) + 1;
			loads.set(root, count);
			return `${root}#${count}`;
		};

		expect(await cache.read(first, "status", {}, load(first))).toBe(`${first}#1`);
		expect(await cache.read(second, "status", {}, load(second))).toBe(`${second}#1`);

		cache.invalidate(first);
		expect(await cache.read(first, "status", {}, load(first))).toBe(`${first}#2`);
		expect(await cache.read(second, "status", {}, load(second))).toBe(`${second}#1`);
	});

	it("does not serve a read that started before an invalidation", async () => {
		const root = await tempRoot("freshness");
		const cache = new GitReadCache();
		const older = deferred<string>();
		const newer = deferred<string>();
		let loads = 0;
		const load = (): Promise<string> => {
			loads += 1;
			return loads === 1 ? older.promise : newer.promise;
		};

		const before = cache.read(root, "status", {}, load);
		cache.invalidate(root);
		const after = cache.read(root, "status", {}, load);
		// A caller arriving after the write must not join the pre-write read.
		expect(loads).toBe(2);

		older.resolve("stale");
		newer.resolve("fresh");
		expect(await before).toBe("stale");
		expect(await after).toBe("fresh");
		// The pre-write answer was dropped instead of filling the entry.
		expect(await cache.read(root, "status", {}, load)).toBe("fresh");
		expect(loads).toBe(2);
	});

	it("does not cache a failed read", async () => {
		const root = await tempRoot("failure");
		const cache = new GitReadCache();
		let loads = 0;
		const load = async (): Promise<string> => {
			loads += 1;
			if (loads === 1) throw new Error("git status failed");
			return "recovered";
		};

		await expect(cache.read(root, "status", {}, load)).rejects.toThrow("git status failed");
		expect(await cache.read(root, "status", {}, load)).toBe("recovered");
		expect(loads).toBe(2);
	});
});
