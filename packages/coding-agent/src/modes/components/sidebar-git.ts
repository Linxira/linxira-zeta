/**
 * Cached Git snapshot backing the sidebar's Git widget: the checked-out branch,
 * ahead/behind against its upstream, staged/unstaged/untracked counts, and the
 * last five commits. Every read the render path performs is a cached getter;
 * `refresh()` does the only IO, off the render loop, when the status line
 * reports a HEAD/branch/status change (no sidebar polling timer). Outside a
 * repository — or on any git failure — the snapshot is `null` and the widget
 * hides.
 *
 * The read itself goes through the process-wide {@link gitReadCache}: every
 * sidebar instance, tab and session looking at one worktree shares one
 * status/log read per TTL, instead of each starting a `git status` of its own.
 * No `git` child process is spawned here — the pi-vcs addon owns the read.
 */

import type { VcsGitRepo } from "@linxiraos/pi-natives";
import * as vcs from "@linxiraos/pi-natives/vcs";
import { gitReadCache } from "../../utils/git-read-cache";
import { branchDivergence, resolveBranchUpstream } from "../../utils/git-upstream";

/** Commits the snapshot keeps (and the widget shows) when available. */
export const SIDEBAR_GIT_COMMIT_LIMIT = 5;

/** One recent commit, pre-formatted for the gutter. */
export interface SidebarGitCommit {
	shortSha: string;
	subject: string;
	/** Compact relative age (`now`, `5m`, `2h`, `3d`, `2w`, `4mo`, `1y`). */
	age: string;
}

/** Committed Git state the sidebar renders. */
export interface SidebarGitSnapshot {
	/** Checked-out branch, or `null` for a detached HEAD. */
	branch: string | null;
	ahead: number;
	behind: number;
	staged: number;
	unstaged: number;
	untracked: number;
	commits: readonly SidebarGitCommit[];
}

/**
 * The status-line facts that force a cached Git refresh: the checked-out
 * branch and the working-tree counts the status line already reads. The
 * status line emits these whenever HEAD, the branch or the tree changes; the
 * sidebar never polls for them itself.
 */
export interface SidebarGitStatusFacts {
	readonly branch: string | null;
	/** Committed HEAD OID; an amend or detached-HEAD move changes it without a branch change. */
	readonly head?: string | null;
	readonly status: {
		readonly staged: number;
		readonly unstaged: number;
		readonly untracked: number;
	} | null;
}

/** Stable key for {@link SidebarGitSource.syncStatus}; a changed key means a refresh is due. */
export function sidebarGitStatusKey(git: SidebarGitStatusFacts | undefined, cwd = ""): string {
	const status = git?.status;
	const counts = status ? `${status.staged},${status.unstaged},${status.untracked}` : "-";
	return `${cwd}\0${git?.branch ?? ""}\0${git?.head ?? ""}\0${counts}`;
}

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;
const WEEK_MS = 7 * DAY_MS;
const MONTH_MS = 30 * DAY_MS;
const YEAR_MS = 365 * DAY_MS;

/** Compact relative age for a commit row, so the 36-column gutter keeps its subject. */
export function formatSidebarCommitAge(committedAtMs: number, nowMs: number): string {
	const delta = Math.max(0, nowMs - committedAtMs);
	if (delta < MINUTE_MS) return "now";
	if (delta < HOUR_MS) return `${Math.floor(delta / MINUTE_MS)}m`;
	if (delta < DAY_MS) return `${Math.floor(delta / HOUR_MS)}h`;
	if (delta < WEEK_MS) return `${Math.floor(delta / DAY_MS)}d`;
	if (delta < MONTH_MS) return `${Math.floor(delta / WEEK_MS)}w`;
	if (delta < YEAR_MS) return `${Math.floor(delta / MONTH_MS)}mo`;
	return `${Math.floor(delta / YEAR_MS)}y`;
}

/** `<short-sha> <subject>` — the addon's oneline row; subjects contain spaces. */
function parseOnelineRow(row: string): { shortSha: string; subject: string } {
	const space = row.indexOf(" ");
	if (space < 0) return { shortSha: row.trim(), subject: "" };
	return { shortSha: row.slice(0, space).trim(), subject: row.slice(space + 1).trim() };
}

/**
 * The newest commits with the compact age the rail paints.
 *
 * The addon's oneline log carries no date, so each row's date is read from the
 * commit itself (the author date; the addon exposes no committer date). Five
 * reads are in-process for file-backed repositories and only happen once per
 * cached snapshot.
 */
async function readSidebarCommits(repo: VcsGitRepo, nowMs: number): Promise<readonly SidebarGitCommit[]> {
	const rows = await repo.logOnelines(SIDEBAR_GIT_COMMIT_LIMIT).catch(() => [] as string[]);
	const commits = await Promise.all(
		rows.slice(0, SIDEBAR_GIT_COMMIT_LIMIT).map(async row => {
			const { shortSha, subject } = parseOnelineRow(row);
			if (!shortSha) return null;
			const date = await repo
				.commitDetails(shortSha)
				.then(details => details.author.date)
				.catch(() => undefined);
			const committedAtMs = date === undefined ? Number.NaN : Date.parse(date);
			return {
				shortSha,
				subject,
				// A malformed date must not cost the row: it reads as "just now".
				age: formatSidebarCommitAge(Number.isNaN(committedAtMs) ? nowMs : committedAtMs, nowMs),
			};
		}),
	);
	return commits.filter((commit): commit is SidebarGitCommit => commit !== null);
}

/**
 * One sidebar snapshot from the addon: HEAD's branch, its divergence from the
 * configured upstream, the working-tree counts and the newest commits.
 *
 * A failed status walk rejects instead of answering `null`: the cache must not
 * remember a failure, so the next refresh tries again. A failed log read only
 * empties the commit rows — the counts are still worth painting.
 */
async function loadSidebarGitSnapshot(root: string): Promise<SidebarGitSnapshot> {
	const repo = vcs.git(root);
	if (!repo) throw new Error(`not a git repository: ${root}`);
	const branch = repo.headSync().branch ?? null;
	const nowMs = Date.now();
	const upstream = branch === null ? null : await resolveBranchUpstream(repo, branch);
	const [summary, divergence, commits] = await Promise.all([
		repo.statusSummary(),
		branchDivergence(repo, upstream),
		readSidebarCommits(repo, nowMs),
	]);
	return {
		branch,
		ahead: divergence.ahead,
		behind: divergence.behind,
		staged: summary.staged,
		unstaged: summary.unstaged,
		untracked: summary.untracked,
		commits,
	};
}

/**
 * Read the sidebar snapshot for `cwd`; `null` outside a repository or when git
 * itself fails (the widget hides). Answers are shared through the process-wide
 * read cache, so ten tabs on one checkout produce one read per TTL, and a
 * writer invalidates the entry instead of the sidebar polling for it. The
 * cache holds successes only: a failed read is retried by the next refresh.
 */
export async function readSidebarGitSnapshot(cwd: string): Promise<SidebarGitSnapshot | null> {
	let root: string;
	try {
		const info = vcs.gitInfo(cwd);
		if (!info) return null;
		root = info.repoRoot;
	} catch {
		return null;
	}
	try {
		return await gitReadCache.read(root, "sidebar", {}, () => loadSidebarGitSnapshot(root));
	} catch {
		return null;
	}
}

/** Options injected by the interactive mode; all reads are synchronous. */
export interface SidebarGitSourceOptions {
	/** Directory the repository is discovered from (the session cwd). */
	cwd: () => string;
	/** Called after a refresh changes the snapshot so the TUI can repaint. */
	onChange?: () => void;
	/** False disables Git reads entirely (the `git.enabled` setting). */
	enabled?: () => boolean;
}

/**
 * Owns the cached snapshot. `refresh()` coalesces overlapping requests into at
 * most one in-flight read plus one trailing pass; a result arriving after the
 * cwd moved is discarded instead of flashing stale rows. Instances coalesce
 * globally through {@link gitReadCache}; disposing one never cancels a read
 * another tab is waiting on.
 */
export class SidebarGitSource {
	readonly #cwd: () => string;
	readonly #onChange?: () => void;
	readonly #enabled: () => boolean;
	#snapshot: SidebarGitSnapshot | null = null;
	#drain: Promise<void> | null = null;
	#queued = false;
	#disposed = false;
	#statusKey: string | undefined;

	constructor(options: SidebarGitSourceOptions) {
		this.#cwd = options.cwd;
		this.#onChange = options.onChange;
		this.#enabled = options.enabled ?? (() => true);
	}

	/** Last completed snapshot; `null` hides the Git widget. Never performs IO. */
	snapshot(): SidebarGitSnapshot | null {
		return this.#snapshot;
	}

	/**
	 * Refresh only when the status line's Git facts changed since the last
	 * call. The first call reads (so a repo opened with the session paints
	 * once), and repeating the same HEAD/branch/status key performs no IO.
	 * Include `cwd` so a session moving to another checkout still refreshes.
	 */
	syncStatus(git: SidebarGitStatusFacts | undefined, cwd = ""): Promise<void> | undefined {
		const key = sidebarGitStatusKey(git, cwd);
		if (key === this.#statusKey) return undefined;
		this.#statusKey = key;
		return this.refresh();
	}

	/** Refresh in the background; safe to call from any event callback. */
	refresh(): Promise<void> {
		if (this.#disposed) return Promise.resolve();
		if (!this.#enabled()) {
			this.#setSnapshot(null);
			return Promise.resolve();
		}
		if (this.#drain) {
			this.#queued = true;
			return this.#drain;
		}
		const drain = this.#run();
		this.#drain = drain;
		const settle = (): void => {
			if (this.#drain === drain) this.#drain = null;
		};
		void drain.then(settle, settle);
		return drain;
	}

	/** Stop reading and drop the snapshot; idempotent. */
	dispose(): void {
		this.#disposed = true;
		this.#queued = false;
		this.#snapshot = null;
	}

	async #run(): Promise<void> {
		while (!this.#disposed) {
			this.#queued = false;
			if (!this.#enabled()) {
				this.#setSnapshot(null);
				return;
			}
			const cwd = this.#cwd();
			let next: SidebarGitSnapshot | null = null;
			try {
				next = await readSidebarGitSnapshot(cwd);
			} catch {
				next = null;
			}
			if (this.#disposed) return;
			// The setting flipped off while the read ran: the widget stays hidden.
			if (!this.#enabled()) {
				this.#setSnapshot(null);
				return;
			}
			// A cwd/repo switch during the read makes this result stale.
			if (cwd !== this.#cwd()) {
				this.#queued = true;
				continue;
			}
			this.#setSnapshot(next);
			if (!this.#queued) return;
		}
	}

	#setSnapshot(next: SidebarGitSnapshot | null): void {
		if (JSON.stringify(next) === JSON.stringify(this.#snapshot)) return;
		this.#snapshot = next;
		try {
			this.#onChange?.();
		} catch {
			// A repaint callback must not tear down the refresh loop.
		}
	}
}
