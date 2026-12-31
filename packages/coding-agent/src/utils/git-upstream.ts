/**
 * Branch tracking facts shared by the Pages Git reads and the TUI sidebar.
 *
 * Both surfaces report the same two relationships: the tracking ref a local
 * branch is configured against, and how far the two tips have moved apart.
 * They live here — not in the web gateway — because the sidebar reads them too
 * and must not import a server module for it. Every call goes through the
 * pi-vcs addon; nothing here spawns `git`.
 */

import type { VcsGitRepo } from "@linxiraos/pi-natives";

export interface BranchUpstream {
	/** Display form, e.g. `origin/main`. */
	name: string;
	oid: string;
}

/**
 * The tracking ref configured for `branch`, or null when the branch has no
 * upstream (or the remote-tracking ref does not exist yet). Mirrors
 * `branch.<name>.remote` / `branch.<name>.merge`; no implicit `origin` guess,
 * so a branch without a configured upstream reports no divergence.
 */
export async function resolveBranchUpstream(repo: VcsGitRepo, branch: string): Promise<BranchUpstream | null> {
	const [remote, merge] = await Promise.all([
		repo.configGet(`branch.${branch}.remote`).catch(() => null),
		repo.configGet(`branch.${branch}.merge`).catch(() => null),
	]);
	if (!remote || !merge) return null;
	const shortMerge = merge.startsWith("refs/heads/") ? merge.slice("refs/heads/".length) : merge;
	const tracking = remote === "." ? merge : `refs/remotes/${remote}/${shortMerge}`;
	const oid = await repo.resolveRef(tracking).catch(() => null);
	if (!oid) return null;
	return { name: remote === "." ? shortMerge : `${remote}/${shortMerge}`, oid };
}

export interface BranchDivergence {
	ahead: number;
	behind: number;
}

/** Commits HEAD has that the upstream does not, and the reverse. */
export async function branchDivergence(repo: VcsGitRepo, upstream: BranchUpstream | null): Promise<BranchDivergence> {
	if (!upstream) return { ahead: 0, behind: 0 };
	try {
		const [outgoing, incoming] = await Promise.all([
			repo.revListRange(upstream.oid, "HEAD"),
			repo.revListRange("HEAD", upstream.oid),
		]);
		return { ahead: outgoing.length, behind: incoming.length };
	} catch {
		// Unborn HEAD or a ref that vanished between the two reads.
		return { ahead: 0, behind: 0 };
	}
}
