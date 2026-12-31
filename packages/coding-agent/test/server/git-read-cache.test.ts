/**
 * Git read handlers share one cache per worktree: a second page load inside
 * the TTL answers from memory, a write invalidates it, linked worktrees never
 * exchange entries, branch rows fan out with a concurrency bound, and the
 * stage/commit counts come from the index instead of a whole-worktree scan.
 */
import { afterAll, describe, expect, it } from "bun:test";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import type { VcsGitRepo } from "@linxiraos/pi-natives";
import * as vcs from "@linxiraos/pi-natives/vcs";
import { branchRows, handleGitBranches } from "../../src/server/web-gateway/git";
import { handleGitCommit, handleGitStage } from "../../src/server/web-gateway/git-actions";
import { handleGitStatus, handleGitWorktrees } from "../../src/server/web-gateway/git-reads";
import { gitReadCache } from "../../src/utils/git-read-cache";
import { withRepoLock } from "../../src/utils/repo-lock";

const temporary: string[] = [];
/** `git init --ref-format=reftable` needs a git that knows the option. */
const supportsReftable = new TextDecoder().decode(Bun.spawnSync(["git", "init", "-h"]).stdout).includes("--ref-format");

async function runGit(cwd: string, args: string[]): Promise<string> {
	const proc = Bun.spawn(["git", ...args], { cwd, stdout: "pipe", stderr: "ignore" });
	const stdout = await new Response(proc.stdout as ReadableStream<Uint8Array>).text();
	if ((await proc.exited) !== 0) throw new Error(`git ${args.join(" ")} failed in ${cwd}`);
	return stdout;
}

/** A repository with one commit (`seed.txt`), on `main`. */
async function initRepo(): Promise<string> {
	const repo = await fs.mkdtemp(path.join(os.tmpdir(), "zeta-git-reads-"));
	temporary.push(repo);
	await runGit(repo, ["init", "-q", "-b", "main"]);
	await runGit(repo, ["config", "user.name", "Test User"]);
	await runGit(repo, ["config", "user.email", "test@example.com"]);
	await runGit(repo, ["config", "commit.gpgsign", "false"]);
	await Bun.write(path.join(repo, "seed.txt"), "seed\n");
	await runGit(repo, ["add", "seed.txt"]);
	await runGit(repo, ["commit", "-q", "-m", "initial commit"]);
	return repo;
}

function endpoint(pathname: string, cwd: string): Request {
	return new Request(`http://127.0.0.1:43143${pathname}?cwd=${encodeURIComponent(cwd)}`);
}

function post(pathname: string, body: unknown): Request {
	return new Request(`http://127.0.0.1:43143${pathname}`, {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify(body),
	});
}

interface StatusBody {
	current: string | null;
	changes: { path: string; status: string; staged: boolean }[];
}

interface BranchesBody {
	current: string | null;
	branches: { name: string; current: boolean; headOid?: string; upstream?: string; ahead?: number; behind?: number }[];
}

interface WorktreesBody {
	worktrees: { path: string; branch: string | null }[];
}

async function statusOf(cwd: string): Promise<StatusBody> {
	const response = await handleGitStatus(endpoint("/api/git/status", cwd));
	expect(response.status).toBe(200);
	return (await response.json()) as StatusBody;
}

async function branchesOf(cwd: string): Promise<BranchesBody> {
	const response = await handleGitBranches(endpoint("/api/git/branches", cwd));
	expect(response.status).toBe(200);
	return (await response.json()) as BranchesBody;
}

async function worktreesOf(cwd: string): Promise<WorktreesBody> {
	const response = await handleGitWorktrees(endpoint("/api/git/worktrees", cwd));
	expect(response.status).toBe(200);
	return (await response.json()) as WorktreesBody;
}

/** How many calls of one method were in flight at once, measured on a real repository handle. */
function countingCalls(repo: VcsGitRepo, method: keyof VcsGitRepo): { repo: VcsGitRepo; peak: () => number } {
	let active = 0;
	let peak = 0;
	const proxy = new Proxy(repo, {
		get(target, property) {
			const value = Reflect.get(target, property, target) as unknown;
			if (typeof value !== "function") return value;
			if (property !== method) return value.bind(target);
			return (...args: unknown[]) => {
				const result = (value as (...callArgs: unknown[]) => unknown).apply(target, args);
				if (!(result instanceof Promise)) return result;
				active += 1;
				peak = Math.max(peak, active);
				return result.finally(() => {
					active -= 1;
				});
			};
		},
	});
	return { repo: proxy, peak: () => peak };
}

afterAll(async () => {
	await Promise.all(temporary.map(dir => fs.rm(dir, { recursive: true, force: true })));
});

describe("git read cache in the gateway", () => {
	it("keeps the status answer until the worktree is invalidated", async () => {
		const repo = await initRepo();
		expect((await statusOf(repo)).changes).toEqual([]);

		await Bun.write(path.join(repo, "later.txt"), "later\n");
		// Still inside the TTL: the page gets the answer it already paid for.
		expect((await statusOf(repo)).changes).toEqual([]);

		gitReadCache.invalidate(repo);
		const fresh = await statusOf(repo);
		expect(fresh.changes.map(change => change.path)).toEqual(["later.txt"]);
		expect(fresh.changes[0]!.status).toBe("untracked");
	});

	it("drops the worktree's answer when a repo-lock critical section releases", async () => {
		const repo = await initRepo();
		expect((await statusOf(repo)).changes).toEqual([]);

		await withRepoLock(repo, async () => {
			await Bun.write(path.join(repo, "locked.txt"), "locked\n");
		});

		// No explicit invalidate: the release path did it.
		expect((await statusOf(repo)).changes.map(change => change.path)).toEqual(["locked.txt"]);
	});

	it("never shares an entry between linked worktrees", async () => {
		const repo = await initRepo();
		const worktree = `${repo}-linked`;
		temporary.push(worktree);
		await runGit(repo, ["worktree", "add", "-q", worktree, "-b", "side"]);
		await Bun.write(path.join(repo, "dirty.txt"), "dirty\n");

		const primary = await statusOf(repo);
		const linked = await statusOf(worktree);
		expect(primary.current).toBe("main");
		expect(primary.changes.map(change => change.path)).toEqual(["dirty.txt"]);
		expect(linked.current).toBe("side");
		expect(linked.changes).toEqual([]);
	});

	it("resolves one branch's configured upstream and divergence", async () => {
		const repo = await initRepo();
		await runGit(repo, ["branch", "b0"]);
		await runGit(repo, ["config", "branch.b0.remote", "origin"]);
		await runGit(repo, ["config", "branch.b0.merge", "refs/heads/b0"]);
		const head = (await runGit(repo, ["rev-parse", "HEAD"])).trim();
		await runGit(repo, ["update-ref", "refs/remotes/origin/b0", head]);

		const rows = await branchRows(vcs.requireGit(repo), "main");
		const upstream = rows.find(row => row.name === "b0");
		expect(upstream?.headOid).toBe(head);
		expect(upstream?.upstream).toBe("origin/b0");
		expect(upstream?.ahead).toBe(0);
		expect(upstream?.behind).toBe(0);
	});

	it("fills branch rows four at a time", async () => {
		const repo = await initRepo();
		const names = Array.from({ length: 11 }, (_, index) => `b${index}`);
		for (const name of names) await runGit(repo, ["branch", name]);

		// Each row resolves its head ref once; eleven rows must never have more
		// than four of those reads in flight.
		const counted = countingCalls(vcs.requireGit(repo), "resolveRef");
		const rows = await branchRows(counted.repo, "main");
		expect(rows.map(row => row.name).sort()).toEqual([...names, "main"].sort());
		expect(rows.every(row => typeof row.headOid === "string")).toBe(true);
		expect(counted.peak()).toBe(4);
	});

	it("keeps the branch listing until a write invalidates it", async () => {
		const repo = await initRepo();
		expect((await branchesOf(repo)).branches.map(branch => branch.name)).toEqual(["main"]);

		await runGit(repo, ["branch", "fresh"]);
		expect((await branchesOf(repo)).branches.map(branch => branch.name)).toEqual(["main"]);

		gitReadCache.invalidate(repo);
		expect((await branchesOf(repo)).branches.map(branch => branch.name)).toEqual(["fresh", "main"]);
	});

	it("keeps the worktree listing until a write invalidates it", async () => {
		const repo = await initRepo();
		expect((await worktreesOf(repo)).worktrees).toHaveLength(1);

		const worktree = `${repo}-linked`;
		temporary.push(worktree);
		await runGit(repo, ["worktree", "add", "-q", worktree, "-b", "side"]);
		expect((await worktreesOf(repo)).worktrees).toHaveLength(1);

		gitReadCache.invalidate(repo);
		const fresh = await worktreesOf(repo);
		expect(fresh.worktrees.map(entry => entry.branch).sort()).toEqual(["main", "side"]);
	});

	it("stage answers the staged count from the index and invalidates the status read", async () => {
		const repo = await initRepo();
		// Prime the status entry so a stale answer would be visible below.
		expect((await statusOf(repo)).changes).toEqual([]);
		await Bun.write(path.join(repo, "a.txt"), "a\n");
		await Bun.write(path.join(repo, "b.txt"), "b\n");

		const response = await handleGitStage(post("/api/git/stage", { cwd: repo, paths: ["a.txt", "b.txt"] }));
		expect(response.status).toBe(200);
		expect(await response.json()).toEqual({ ok: true, staged: 2 });

		const after = await statusOf(repo);
		expect(
			after.changes
				.filter(change => change.staged)
				.map(change => change.path)
				.sort(),
		).toEqual(["a.txt", "b.txt"]);
	});

	it.skipIf(!supportsReftable)("reads the empty index of a reftable repository through the CLI", async () => {
		// Reftable refs cannot be opened in-process, so the index read behind
		// the "nothing staged" refusal falls back to a status without untracked.
		const repo = await fs.mkdtemp(path.join(os.tmpdir(), "zeta-git-reads-reftable-"));
		temporary.push(repo);
		await runGit(repo, ["init", "-q", "--ref-format=reftable", "-b", "main"]);
		await runGit(repo, ["config", "user.name", "Test User"]);
		await runGit(repo, ["config", "user.email", "test@example.com"]);
		await runGit(repo, ["config", "commit.gpgsign", "false"]);
		await Bun.write(path.join(repo, "seed.txt"), "seed\n");
		await runGit(repo, ["add", "seed.txt"]);
		await runGit(repo, ["commit", "-q", "-m", "initial commit"]);

		const empty = await handleGitCommit(post("/api/git/commit", { cwd: repo, message: "nothing" }));
		expect(empty.status).toBe(409);
		expect(await empty.json()).toEqual({ error: "nothing staged" });
	});

	it("commit refuses an empty index without a status scan, then commits", async () => {
		const repo = await initRepo();
		const empty = await handleGitCommit(post("/api/git/commit", { cwd: repo, message: "nothing" }));
		expect(empty.status).toBe(409);
		expect(await empty.json()).toEqual({ error: "nothing staged" });

		await Bun.write(path.join(repo, "x.txt"), "x\n");
		const staged = await handleGitStage(post("/api/git/stage", { cwd: repo, paths: ["x.txt"] }));
		expect(await staged.json()).toEqual({ ok: true, staged: 1 });

		const committed = await handleGitCommit(post("/api/git/commit", { cwd: repo, message: "add x" }));
		expect(committed.status).toBe(200);
		const body = (await committed.json()) as { ok: boolean; sha: string };
		expect(body.ok).toBe(true);
		expect(body.sha.length).toBeGreaterThanOrEqual(40);
	});
});
