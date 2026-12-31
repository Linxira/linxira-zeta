/**
 * Paths, point ids, and safety bounds for the Safe Mode recovery store.
 *
 * Recovery artifacts live under `<global config root>/recovery` (`~/.zeta/recovery`
 * by default), next to the global Safe Mode marker, so they survive profile
 * switches and never depend on a project's `.zeta` directory. This module
 * intentionally imports only path helpers: recovery has to work when settings,
 * plugins, or the session runtime are exactly what broke.
 */
import * as fs from "node:fs";
import * as path from "node:path";
import { hasFsCode, isEexist, isEnoent } from "@linxiraos/pi-utils";
import { getAgentDir, getBaseConfigRoot, getPluginsDir, getProjectDir } from "@linxiraos/pi-utils/dirs";

/** Subdirectory of the global config root that holds recovery artifacts. */
export const RECOVERY_DIR_NAME = "recovery";

/** Subdirectory of the recovery root that holds exported diagnostics bundles. */
export const RECOVERY_BUNDLES_DIR_NAME = "bundles";

/** Name of the explicit manifest inside every recovery point. */
export const RECOVERY_POINT_MANIFEST = "manifest.json";

/** Per-file cap for a restorable state copy; config and lockfiles are small. */
export const MAX_RECOVERY_FILE_BYTES = 2 * 1024 * 1024;

/** Total cap for one recovery point. */
export const MAX_RECOVERY_TOTAL_BYTES = 16 * 1024 * 1024;

/** Maximum restorable files in one recovery point. */
export const MAX_RECOVERY_FILES = 32;

/**
 * Bounds for the cross-device quarantine fallback. The normal path is a
 * rename, which has no size cost; a copy is only used when the recovery root
 * and the plugin root sit on different volumes.
 */
export const MAX_QUARANTINE_ENTRIES = 20_000;
export const MAX_QUARANTINE_BYTES = 512 * 1024 * 1024;

/** Directories that make a recovery point addressable by id. */
export interface RecoveryPaths {
	/** Global config root holding `safe-mode.json` (never project-local). */
	configRoot: string;
	/** Active agent directory (settings, promoted dev plugins). */
	agentDir: string;
	/** Active user plugin root (lockfile and `node_modules`). */
	pluginsDir: string;
	/** Project directory whose `.zeta/plugins` is also inspected. */
	cwd: string;
	/** Root of the recovery store. */
	recoveryRoot: string;
}

/** The state roots a point records; restore rejects targets outside them. */
export type RecoveryStateRoots = Pick<RecoveryPaths, "configRoot" | "agentDir" | "pluginsDir" | "cwd">;

export interface RecoveryPathOverrides {
	configRoot?: string;
	agentDir?: string;
	pluginsDir?: string;
	cwd?: string;
	recoveryRoot?: string;
}

/** Resolve the recovery paths for the current profile, honoring test overrides. */
export function resolveRecoveryPaths(overrides: RecoveryPathOverrides = {}): RecoveryPaths {
	const configRoot = path.resolve(overrides.configRoot ?? getBaseConfigRoot());
	const agentDir = path.resolve(overrides.agentDir ?? getAgentDir());
	const pluginsDir = path.resolve(overrides.pluginsDir ?? getPluginsDir());
	const cwd = path.resolve(overrides.cwd ?? getProjectDir());
	const recoveryRoot = path.resolve(overrides.recoveryRoot ?? path.join(configRoot, RECOVERY_DIR_NAME));
	return { configRoot, agentDir, pluginsDir, cwd, recoveryRoot };
}

/** Compact UTC point id (`20261231T235959Z`); the manifest records the same id. */
export function formatRecoveryPointId(now: number = Date.now()): string {
	const date = new Date(now);
	const pad = (value: number, width = 2) => String(value).padStart(width, "0");
	return [
		date.getUTCFullYear(),
		pad(date.getUTCMonth() + 1),
		pad(date.getUTCDate()),
		"T",
		pad(date.getUTCHours()),
		pad(date.getUTCMinutes()),
		pad(date.getUTCSeconds()),
		"Z",
	].join("");
}

const RECOVERY_POINT_ID_RE = /^\d{8}T\d{6}Z(?:-\d+)?$/;

/** Whether `id` is a recovery point id this store could have created. */
export function isRecoveryPointId(id: string): boolean {
	return RECOVERY_POINT_ID_RE.test(id);
}

/** Point ids sort oldest-first; a collision suffix sorts after its base id. */
export function compareRecoveryPointIds(a: string, b: string): number {
	const [aBase, aSuffix] = splitPointId(a);
	const [bBase, bSuffix] = splitPointId(b);
	if (aBase !== bBase) return aBase < bBase ? -1 : 1;
	return aSuffix - bSuffix;
}

function splitPointId(id: string): [string, number] {
	const dash = id.indexOf("-");
	if (dash === -1) return [id, 1];
	const suffix = Number.parseInt(id.slice(dash + 1), 10);
	return [id.slice(0, dash), Number.isFinite(suffix) ? suffix : 1];
}

/**
 * Create a fresh point directory, suffixing the id on collision. A missing
 * parent (the recovery root or a bundle directory) is created owner-only; an
 * existing user-chosen `--out` directory keeps its own permissions.
 */
export async function reserveRecoveryDir(parent: string, baseId: string): Promise<{ id: string; dir: string }> {
	let parentExists = true;
	try {
		parentExists = (await fs.promises.stat(parent)).isDirectory();
	} catch (error) {
		if (!isEnoent(error)) throw error;
		parentExists = false;
	}
	if (!parentExists) {
		await fs.promises.mkdir(parent, { recursive: true, mode: 0o700 });
		await chmodOwnerOnly(parent, 0o700);
	}
	for (let attempt = 0; attempt < 1_000; attempt++) {
		const id = attempt === 0 ? baseId : `${baseId}-${attempt + 1}`;
		const dir = path.join(parent, id);
		try {
			await fs.promises.mkdir(dir, { mode: 0o700 });
			await chmodOwnerOnly(dir, 0o700);
			return { id, dir };
		} catch (error) {
			if (!isEexist(error)) throw error;
		}
	}
	throw new Error(`Could not reserve a recovery directory under ${parent}.`);
}

/** `chmod` that tolerates Windows and non-owner filesystems. */
export async function chmodOwnerOnly(target: string, mode: number): Promise<void> {
	try {
		await fs.promises.chmod(target, mode);
	} catch {
		// Windows ignores POSIX modes, and some network filesystems refuse chmod.
	}
}

/** Whether `candidate` equals `root` or sits below it. */
export function isSameOrInside(candidate: string, root: string): boolean {
	const relative = path.relative(path.resolve(root), path.resolve(candidate));
	return relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative));
}

/** Whether `candidate` sits strictly below `root`. */
export function isPathInside(candidate: string, root: string): boolean {
	return isSameOrInside(candidate, root) && path.resolve(candidate) !== path.resolve(root);
}

const PLUGIN_SEGMENT_RE = /^[a-z0-9][a-z0-9._-]{0,63}$/i;
const SCOPED_SEGMENT_RE = /^@[a-z0-9][a-z0-9._-]{0,63}$/i;

function isSafePluginSegment(segment: string): boolean {
	return PLUGIN_SEGMENT_RE.test(segment) && !segment.endsWith(".");
}

/**
 * Validate a plugin name the way npm lays it out: `name` or `@scope/name`.
 * Rejects separators outside the scoped form, dot segments, control bytes,
 * and Windows-hostile trailing dots so a name can never escape `node_modules`.
 */
export function isSafePluginSpec(name: string): boolean {
	if (!name || name.includes("\\") || name.includes("\0")) return false;
	const segments = name.split("/");
	if (segments.length === 1) return isSafePluginSegment(segments[0]);
	if (segments.length !== 2) return false;
	return SCOPED_SEGMENT_RE.test(segments[0]) && isSafePluginSegment(segments[1]);
}

/** A single path segment safe to use inside a recovery point. */
export function flattenPluginName(name: string): string {
	return name.replace(/\//g, "-");
}

/**
 * Every `<dir>/.zeta/plugins` root from `cwd` up to the filesystem root, in
 * discovery order. Plugin discovery walks ancestors, so quarantine and
 * diagnostics must see the same roots; the walk is lexical and bounded so a
 * deep tree cannot make recovery unbounded.
 */
export function projectPluginRootCandidates(cwd: string, exclude: readonly string[] = []): string[] {
	const excluded = new Set(exclude.map(root => path.resolve(root)));
	const roots: string[] = [];
	let dir = path.resolve(cwd);
	for (let depth = 0; depth < 16; depth++) {
		const root = path.join(dir, ".zeta", "plugins");
		if (!excluded.has(path.resolve(root))) roots.push(root);
		const parent = path.dirname(dir);
		if (parent === dir) break;
		dir = parent;
	}
	return roots;
}

/** Reject absolute, backslash, NUL, and dot-segment paths for stored members. */
export function isSafeRelativePath(relativePath: string): boolean {
	if (!relativePath || relativePath.includes("\\") || relativePath.includes("\0")) return false;
	if (path.posix.isAbsolute(relativePath)) return false;
	return relativePath.split("/").every(segment => segment !== "" && segment !== "." && segment !== "..");
}

/** Read a directory without failing when it is absent or unreadable. */
export async function readDirOrEmpty(dir: string): Promise<fs.Dirent[]> {
	try {
		return await fs.promises.readdir(dir, { withFileTypes: true });
	} catch (error) {
		// Recovery and status must survive a missing or restricted directory;
		// callers report the actual write error when they try to create state.
		if (isEnoent(error) || hasFsCode(error, "EACCES") || hasFsCode(error, "EPERM") || hasFsCode(error, "ENOTDIR")) {
			return [];
		}
		throw error;
	}
}
