/**
 * Web Gateway — git branch handlers for the web-ui sidebar project switcher.
 *
 * GET  /api/git/branches?cwd=…  → { isGitRepository, current, branches: [{ name, current }] }
 * POST /api/git/checkout        → { ok: true, branch } | 409 { error: "dirty", files }
 * POST /api/git/branch          → { ok: true, branch } | 400 on invalid name
 *
 * Every handler accepts a plain cwd (the UI passes session cwds through) and
 * answers `{ isGitRepository: false }` (200) outside a git checkout, matching
 * how `projects.ts` signals non-git directories. Git access goes through the
 * pi-vcs native addon, same as `projects.ts` — no git CLI spawning.
 */

import type { VcsGitRepo } from "@linxiraos/pi-natives";
import { git, isVcsError } from "@linxiraos/pi-natives/vcs";
import { gitReadCache } from "../../utils/git-read-cache";
import { branchDivergence, resolveBranchUpstream } from "../../utils/git-upstream";
import { mapLimit } from "../../utils/map-limit";

function json(data: unknown, status = 200): Response {
	return Response.json(data, { status });
}

/** Character set git itself rejects; mirrors the worktree CLI's validation. */
const BRANCH_NAME_RE = /^[^\s~^:?*[\\]+$/;

function isValidBranchName(name: string): boolean {
	return BRANCH_NAME_RE.test(name) && !name.startsWith("-") && !name.endsWith("/") && !name.includes("..");
}

/** Past this many branches the listing stops resolving per-branch detail. */
const MAX_ENRICHED_BRANCHES = 100;

/** Per-branch ref/upstream reads in flight; 100 branches must not mean 100 concurrent walks. */
const BRANCH_READ_CONCURRENCY = 4;

interface BranchRow {
	name: string;
	current: boolean;
	headOid?: string;
	upstream?: string;
	ahead?: number;
	behind?: number;
}

/**
 * One row per local branch: identity plus, while the repository is small
 * enough to answer cheaply, the head commit, its tracking ref and how far the
 * branch has moved from it. Beyond {@link MAX_ENRICHED_BRANCHES} the extra
 * fields are absent rather than stale or guessed.
 *
 * Rows are filled {@link BRANCH_READ_CONCURRENCY} at a time: each one costs a
 * ref resolution, two config reads and two revision walks, so an unbounded
 * `Promise.all` over a wide repository turned one page load into hundreds of
 * simultaneous reads of the same checkout.
 */
export async function branchRows(repo: VcsGitRepo, current: string | null): Promise<BranchRow[]> {
	const names = await repo.listBranches(false);
	if (names.length > MAX_ENRICHED_BRANCHES) return names.map(name => ({ name, current: name === current }));
	return mapLimit(names, BRANCH_READ_CONCURRENCY, async name => {
		const row: BranchRow = { name, current: name === current };
		const headOid = await repo.resolveRef(`refs/heads/${name}`).catch(() => null);
		if (headOid) row.headOid = headOid;
		const upstream = await resolveBranchUpstream(repo, name);
		if (!upstream) return row;
		row.upstream = upstream.name;
		const { ahead, behind } = await branchDivergence(repo, upstream);
		row.ahead = ahead;
		row.behind = behind;
		return row;
	});
}

/** The branch listing DTO; cached per worktree until a write invalidates it. */
async function readBranches(repo: VcsGitRepo): Promise<{
	isGitRepository: true;
	current: string | null;
	branches: BranchRow[];
}> {
	// Detached HEAD → null; no local branch is then flagged current.
	const current = repo.headSync().branch ?? null;
	return { isGitRepository: true, current, branches: await branchRows(repo, current) };
}

/** GET /api/git/branches?cwd=… — local branches plus the current one. */
export async function handleGitBranches(req: Request): Promise<Response> {
	const cwd = new URL(req.url).searchParams.get("cwd");
	if (!cwd) return json({ error: "cwd query parameter is required" }, 400);
	const repo = git(cwd);
	if (!repo) return json({ isGitRepository: false });
	const root = repo.info().repoRoot;
	return json(await gitReadCache.read(root, "branches", {}, () => readBranches(repo)));
}

/** POST /api/git/checkout { cwd, branch } — switch branch, refusing a dirty tree. */
export async function handleGitCheckout(req: Request): Promise<Response> {
	const body = (await req.json().catch(() => null)) as { cwd?: unknown; branch?: unknown } | null;
	const cwd = typeof body?.cwd === "string" ? body.cwd : "";
	const branch = typeof body?.branch === "string" ? body.branch : "";
	if (!cwd || !branch) return json({ error: "cwd and branch are required" }, 400);
	const repo = git(cwd);
	if (!repo) return json({ isGitRepository: false });
	const summary = await repo.statusSummary();
	const files = summary.staged + summary.unstaged + summary.untracked;
	if (files > 0) return json({ error: "dirty", files }, 409);
	try {
		await repo.checkout(branch);
	} catch (error) {
		if (isVcsError(error) && (error.code === "RefNotFound" || error.code === "ObjectNotFound")) {
			return json({ error: `unknown branch: ${branch}` }, 400);
		}
		return json({ error: error instanceof Error ? error.message : String(error) }, 500);
	}
	// The checkout moved HEAD and the working tree: every cached read of it is stale.
	gitReadCache.invalidate(repo.info().repoRoot);
	return json({ ok: true, branch });
}

/** POST /api/git/branch { cwd, name } — create a local branch at HEAD, no checkout. */
export async function handleGitBranch(req: Request): Promise<Response> {
	const body = (await req.json().catch(() => null)) as { cwd?: unknown; name?: unknown } | null;
	const cwd = typeof body?.cwd === "string" ? body.cwd : "";
	const name = typeof body?.name === "string" ? body.name : "";
	if (!cwd) return json({ error: "cwd is required" }, 400);
	if (!isValidBranchName(name)) return json({ error: `invalid branch name: ${name}` }, 400);
	const repo = git(cwd);
	if (!repo) return json({ isGitRepository: false });
	if (await repo.refExists(`refs/heads/${name}`)) {
		return json({ error: `branch already exists: ${name}` }, 409);
	}
	try {
		await repo.createBranch(name, "HEAD", false);
	} catch (error) {
		return json({ error: error instanceof Error ? error.message : String(error) }, 500);
	}
	// A new branch changes the listing and every decorated log page.
	gitReadCache.invalidate(repo.info().repoRoot);
	return json({ ok: true, branch: name });
}
