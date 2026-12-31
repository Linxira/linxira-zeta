/**
 * The sidebar's Git snapshot comes from the pi-vcs addon through the shared
 * read cache: same worktree → one read shared by every sidebar instance, a
 * write invalidates it, and no `git` child process is spawned from the TUI.
 */
import { afterAll, describe, expect, it } from "bun:test";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { readSidebarGitSnapshot, SidebarGitSource } from "../../../src/modes/components/sidebar-git";
import { gitReadCache } from "../../../src/utils/git-read-cache";

const temporary: string[] = [];

async function runGit(cwd: string, args: string[]): Promise<string> {
	const proc = Bun.spawn(["git", ...args], { cwd, stdout: "pipe", stderr: "ignore" });
	const stdout = await new Response(proc.stdout as ReadableStream<Uint8Array>).text();
	if ((await proc.exited) !== 0) throw new Error(`git ${args.join(" ")} failed in ${cwd}`);
	return stdout;
}

/** A repository with one commit (`seed.txt`), on `main`. */
async function initRepo(): Promise<string> {
	const repo = await fs.mkdtemp(path.join(os.tmpdir(), "zeta-sidebar-git-"));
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

afterAll(async () => {
	await Promise.all(temporary.map(dir => fs.rm(dir, { recursive: true, force: true })));
});

describe("sidebar git snapshot", () => {
	it("reads the branch, counts and newest commit from the addon", async () => {
		const repo = await initRepo();
		await Bun.write(path.join(repo, "untracked.txt"), "new\n");

		const snapshot = await readSidebarGitSnapshot(repo);
		expect(snapshot).not.toBeNull();
		expect(snapshot!.branch).toBe("main");
		expect(snapshot!.ahead).toBe(0);
		expect(snapshot!.behind).toBe(0);
		expect(snapshot!.staged).toBe(0);
		expect(snapshot!.unstaged).toBe(0);
		expect(snapshot!.untracked).toBe(1);
		expect(snapshot!.commits.map(commit => commit.subject)).toEqual(["initial commit"]);
		expect(snapshot!.commits[0]!.shortSha.length).toBeGreaterThanOrEqual(7);
		expect(snapshot!.commits[0]!.age).toBe("now");
	});

	it("answers null outside a repository", async () => {
		const dir = await fs.mkdtemp(path.join(os.tmpdir(), "zeta-sidebar-git-plain-"));
		temporary.push(dir);
		expect(await readSidebarGitSnapshot(dir)).toBeNull();
	});

	it("keeps one worktree's snapshot out of another's cache entry", async () => {
		const repo = await initRepo();
		const worktree = `${repo}-linked`;
		temporary.push(worktree);
		await runGit(repo, ["worktree", "add", "-q", worktree, "-b", "side"]);

		// Prime the primary checkout first: a shared entry would answer with `main`.
		expect((await readSidebarGitSnapshot(repo))!.branch).toBe("main");
		expect((await readSidebarGitSnapshot(worktree))!.branch).toBe("side");
	});

	it("serves the cached snapshot until a write invalidates the worktree", async () => {
		const repo = await initRepo();
		expect((await readSidebarGitSnapshot(repo))!.untracked).toBe(0);

		await Bun.write(path.join(repo, "later.txt"), "later\n");
		// Within the TTL the sidebar keeps the answer it already read.
		expect((await readSidebarGitSnapshot(repo))!.untracked).toBe(0);

		gitReadCache.invalidate(repo);
		expect((await readSidebarGitSnapshot(repo))!.untracked).toBe(1);
	});

	it("coalesces two sidebar instances on one worktree", async () => {
		const repo = await initRepo();
		let repaints = 0;
		const first = new SidebarGitSource({ cwd: () => repo, onChange: () => (repaints += 1) });
		const second = new SidebarGitSource({ cwd: () => repo });

		await Promise.all([first.refresh(), second.refresh()]);
		// One loader run answers both: they hold the very same snapshot object.
		expect(first.snapshot()).toBe(second.snapshot());
		expect(first.snapshot()!.branch).toBe("main");
		expect(repaints).toBe(1);

		first.dispose();
		await first.refresh();
		expect(first.snapshot()).toBeNull();
	});

	it("hides the widget while git reads are disabled", async () => {
		const repo = await initRepo();
		const source = new SidebarGitSource({ cwd: () => repo, enabled: () => false });
		await source.refresh();
		expect(source.snapshot()).toBeNull();
	});

	it("spawns no git process of its own", async () => {
		const source = await Bun.file(new URL("../../../src/modes/components/sidebar-git.ts", import.meta.url)).text();
		expect(source).not.toContain("Bun.spawn");
		// ... and the read it does perform is the shared cached one.
		expect(source).toContain("gitReadCache");
	});
});
