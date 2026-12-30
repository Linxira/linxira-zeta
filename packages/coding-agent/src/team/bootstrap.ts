/**
 * Fresh-repository Team bootstrap.
 *
 * A new project has no `.zeta/team.json`; without a catalog the Team main can
 * enter Team mode but cannot spawn catalog roles. {@link ensureTeamCatalog}
 * creates a minimal schema-v2 catalog at the git project root once, atomically
 * and audited, and refuses anywhere a Team must not be created: Personal
 * Harness, a Team base repository, or a directory outside a project.
 *
 * Existing markers are never overwritten: an existing Team location is
 * reported as-is, so `/team init` is idempotent.
 */
import * as fs from "node:fs";
import * as path from "node:path";
import { withFileLock } from "@linxiraos/pi-utils/file-lock";
import { defaultCoordinatorWorkspace, isDefaultWorkspace } from "../default-workspace";
import { appendTeamAudit } from "./audit";
import {
	DEFAULT_TEAM_POLICY,
	TEAM_SCHEMA_VERSION,
	isTeamSlug,
	parseTeamCatalogMarker,
	readTeamMarkerFile,
	teamMarkerFile,
	validateTeamCatalog,
	writeTeamMarkerFileAtomic,
	type TeamCatalogMarker,
} from "./catalog";
import { TeamError } from "./errors";
import { canonicalPath, pathWithin, resolveTeamLocation } from "./paths";
import { resolveTeamEntry } from "./entry";

export type TeamBootstrapSource = "startup" | "slash" | "command";

export interface EnsureTeamCatalogOptions {
	/** Where the bootstrap was requested; recorded in the audit ledger. */
	readonly source?: TeamBootstrapSource;
	/** False checks only and reports `missing` without writing. */
	readonly create?: boolean;
	/** Override the derived Team id (validated as a slug). */
	readonly teamId?: string;
	/** Override the derived Team/project display name. */
	readonly name?: string;
	/** Actor recorded in the audit ledger. */
	readonly actor?: string;
}

export type TeamBootstrapStatus = "existing" | "created" | "missing";

export interface EnsureTeamCatalogResult {
	readonly status: TeamBootstrapStatus;
	readonly created: boolean;
	readonly teamRoot: string;
	readonly markerFile: string;
	readonly teamId?: string;
	readonly name?: string;
	readonly catalog?: TeamCatalogMarker;
	readonly source: TeamBootstrapSource;
}

function slugifyTeamId(value: string): string {
	const normalized = value
		.trim()
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, "-")
		.replace(/^-+|-+$/g, "")
		.slice(0, 32)
		.replace(/-+$/g, "");
	if (!normalized) return "team";
	if (/^[a-z]/.test(normalized)) return normalized;
	return `team-${normalized}`.slice(0, 32).replace(/-+$/g, "");
}

function findGitProjectRoot(start: string): string | undefined {
	let dir = path.resolve(start);
	while (true) {
		try {
			fs.statSync(path.join(dir, ".git"));
			return dir;
		} catch {
			// Keep walking up until the filesystem root.
		}
		const parent = path.dirname(dir);
		if (parent === dir) return undefined;
		dir = parent;
	}
}

/** Whether `cwd` is the Personal Harness workspace or lives inside it. */
function isPersonalHarness(cwd: string): boolean {
	const workspace = defaultCoordinatorWorkspace();
	return isDefaultWorkspace(cwd) || pathWithin(workspace, cwd);
}

/** Build the minimal usable schema-v2 catalog for a fresh git project. */
export function buildDefaultTeamCatalog(
	projectRoot: string,
	overrides: { teamId?: string; name?: string } = {},
): TeamCatalogMarker {
	const basename = path.basename(path.resolve(projectRoot)) || "team";
	const name = overrides.name?.trim() || basename;
	const teamId = overrides.teamId?.trim() || slugifyTeamId(name);
	if (!isTeamSlug(teamId)) {
		throw new TeamError(`Invalid Team id "${teamId}" (expected slug [a-z][a-z0-9-]{0,31}).`);
	}
	const projectId = teamId;
	const catalog: TeamCatalogMarker = {
		schemaVersion: TEAM_SCHEMA_VERSION,
		kind: "team",
		teamId,
		name,
		projects: [
			{
				id: projectId,
				name,
				kind: "git",
				root: ".",
				modules: [{ id: "root", paths: ["**"] }],
			},
		],
		roles: [
			{
				id: "worker",
				purpose: "General project implementation worker",
				lifecycle: "ephemeral",
				scopes: [{ projectId, modules: ["root"] }],
				write: true,
			},
		],
		policy: { ...DEFAULT_TEAM_POLICY },
	};
	validateTeamCatalog(catalog);
	// Round-trip through the strict parser so a bootstrap marker can never be
	// written with a shape the normal read path rejects.
	return parseTeamCatalogMarker(catalog);
}

/**
 * Ensure the working directory's project has a usable Team catalog.
 *
 * - An existing Team location (team root, worker worktree, or linked member
 *   breadcrumb) is returned unchanged; a base repository is refused.
 * - Personal Harness and directories outside a git project are refused.
 * - A fresh git project gets `.zeta/team.json` at its root, written atomically
 *   under the marker lock and recorded in the Team audit ledger.
 */
export async function ensureTeamCatalog(
	cwd: string,
	options: EnsureTeamCatalogOptions = {},
): Promise<EnsureTeamCatalogResult> {
	const source = options.source ?? "command";
	const canonicalCwd = canonicalPath(cwd);
	if (isPersonalHarness(canonicalCwd)) {
		throw new TeamError(
			"Team init refused: the Personal Harness workspace is not a project Team. Run it inside a project repository.",
		);
	}

	let location;
	try {
		location = await resolveTeamLocation(canonicalCwd);
	} catch (error) {
		throw new TeamError(error instanceof Error ? error.message : String(error));
	}
	if (location) {
		const entry = await resolveTeamEntry(canonicalCwd);
		if (entry.kind === "base-repo") {
			throw new TeamError(
				`Team init refused: ${entry.repoName ?? "this directory"} is a Team base repository, not a project root. Open a worker worktree instead.`,
			);
		}
		const read = await readTeamMarkerFile(location.teamRoot).catch(() => null);
		return {
			status: "existing",
			created: false,
			teamRoot: location.teamRoot,
			markerFile: teamMarkerFile(location.teamRoot),
			teamId: location.teamId,
			name: location.teamName,
			...(read?.schemaVersion === TEAM_SCHEMA_VERSION ? { catalog: read } : {}),
			source,
		};
	}

	const projectRoot = findGitProjectRoot(canonicalCwd);
	if (!projectRoot) {
		throw new TeamError(
			`Team init refused: ${canonicalCwd} is not inside a git project. Open a project repository first.`,
		);
	}
	const canonicalRoot = canonicalPath(projectRoot);
	if (isPersonalHarness(canonicalRoot)) {
		throw new TeamError("Team init refused: the Personal Harness workspace is not a project Team.");
	}
	if (path.dirname(canonicalRoot) === canonicalRoot) {
		throw new TeamError("Team init refused: the filesystem root is not a project.");
	}

	const file = teamMarkerFile(canonicalRoot);
	const catalog = buildDefaultTeamCatalog(canonicalRoot, {
		...(options.teamId === undefined ? {} : { teamId: options.teamId }),
		...(options.name === undefined ? {} : { name: options.name }),
	});
	if (options.create === false) {
		return {
			status: "missing",
			created: false,
			teamRoot: canonicalRoot,
			markerFile: file,
			teamId: catalog.teamId,
			name: catalog.name,
			catalog,
			source,
		};
	}

	let created = false;
	await withFileLock(file, async () => {
		const existing = await readTeamMarkerFile(canonicalRoot);
		if (existing) return;
		await writeTeamMarkerFileAtomic(file, catalog);
		created = true;
	});
	if (!created) {
		const read = await readTeamMarkerFile(canonicalRoot);
		return {
			status: "existing",
			created: false,
			teamRoot: canonicalRoot,
			markerFile: file,
			teamId: catalog.teamId,
			name: catalog.name,
			...(read?.schemaVersion === TEAM_SCHEMA_VERSION ? { catalog: read } : {}),
			source,
		};
	}
	appendTeamAudit(canonicalRoot, {
		action: "team.init",
		outcome: "ok",
		source,
		teamId: catalog.teamId,
		projectId: catalog.projects[0]?.id,
		created: true,
		...(options.actor === undefined ? {} : { actor: options.actor }),
	});
	return {
		status: "created",
		created: true,
		teamRoot: canonicalRoot,
		markerFile: file,
		teamId: catalog.teamId,
		name: catalog.name,
		catalog,
		source,
	};
}
