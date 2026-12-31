/**
 * Recovery points: bounded backups, plugin quarantine, and transactional restore.
 *
 * The store never edits live state in place. A point directory is reserved,
 * every copy is written atomically, and the explicit manifest is written last,
 * so an interrupted backup reads as "incomplete", never as a restorable point.
 * Restore validates the manifest, target containment, and every backup hash
 * before the first write; if a later write fails, every already-applied change
 * is rolled back and a pre-restore point remains for manual recovery.
 */
import * as fs from "node:fs";
import * as path from "node:path";
import { hasFsCode, isEnoent, VERSION } from "@linxiraos/pi-utils";
import { PLUGINS_LOCKFILE_CANONICAL } from "@linxiraos/pi-utils/dirs";
import { removeTreeSafely } from "../extensibility/plugins/dev/paths";
import { SAFE_MODE_MARKER_FILENAME } from "../safe-mode";
import { writeBytesAtomically } from "../utils/atomic-file";
import {
	listRecoveryPoints,
	RecoveryError,
	type RecoveryFileEntry,
	type RecoveryManifest,
	type RecoveryPointKind,
	type RecoveryQuarantineEntry,
	type RecoverySkippedEntry,
	type QuarantineScope,
	readRecoveryManifest,
	writeRecoveryManifest,
} from "./manifest";
import {
	chmodOwnerOnly,
	flattenPluginName,
	formatRecoveryPointId,
	isPathInside,
	isRecoveryPointId,
	isSafePluginSpec,
	MAX_QUARANTINE_BYTES,
	MAX_QUARANTINE_ENTRIES,
	MAX_RECOVERY_FILE_BYTES,
	MAX_RECOVERY_FILES,
	MAX_RECOVERY_TOTAL_BYTES,
	projectPluginRootCandidates,
	type RecoveryPaths,
	type RecoveryStateRoots,
	reserveRecoveryDir,
} from "./paths";

/** Largest existing file restore will buffer for rollback (config files are far smaller). */
const MAX_RESTORE_SNAPSHOT_BYTES = 8 * 1024 * 1024;

export interface CreateRecoveryPointOptions {
	paths: RecoveryPaths;
	kind?: Exclude<RecoveryPointKind, "quarantine">;
	reason?: string | null;
	source?: string;
	now?: number;
}

export interface CreateRecoveryPointResult {
	created: boolean;
	reason?: "no-state";
	path?: string;
	manifest?: RecoveryManifest;
	skipped: RecoverySkippedEntry[];
}

export interface QuarantinePluginOptions {
	paths: RecoveryPaths;
	plugin: string;
	reason?: string | null;
	source?: string;
	now?: number;
}

export interface QuarantinePluginResult {
	path: string;
	manifest: RecoveryManifest;
	quarantined: RecoveryQuarantineEntry[];
}

export interface RestoreRecoveryPointOptions {
	paths: RecoveryPaths;
	/** Point id, or `latest`/omitted for the newest point. */
	id?: string;
	now?: number;
	source?: string;
}

export interface RestoreRecoveryPointResult {
	path: string;
	manifest: RecoveryManifest;
	restoredFiles: number;
	restoredPlugins: number;
	preRestorePoint?: string;
}

function sha256(bytes: Uint8Array): string {
	return new Bun.CryptoHasher("sha256").update(bytes).digest("hex");
}

function errorMessage(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

/** The exact set of live files a recovery point may capture and restore. */
function recoveryFileTargets(paths: RecoveryStateRoots): string[] {
	return [
		path.join(paths.configRoot, SAFE_MODE_MARKER_FILENAME),
		path.join(paths.pluginsDir, PLUGINS_LOCKFILE_CANONICAL),
		path.join(paths.pluginsDir, "package.json"),
		path.join(paths.agentDir, "config.yml"),
		path.join(paths.agentDir, "config.yaml"),
	];
}

/** Root directory each quarantinable plugin scope lives under. */
function quarantineRoots(paths: RecoveryStateRoots): Array<{ scope: QuarantineScope; root: string }> {
	const roots: Array<{ scope: QuarantineScope; root: string }> = [
		{ scope: "user", root: path.join(paths.pluginsDir, "node_modules") },
	];
	for (const projectRoot of projectPluginRootCandidates(paths.cwd, [
		paths.pluginsDir,
		path.join(paths.configRoot, "plugins"),
	])) {
		roots.push({ scope: "project", root: path.join(projectRoot, "node_modules") });
	}
	roots.push({ scope: "promoted", root: path.join(paths.agentDir, "plugins") });
	const seen = new Set<string>();
	return roots.filter(entry => {
		const key = path.resolve(entry.root);
		if (seen.has(key)) return false;
		seen.add(key);
		return true;
	});
}

function quarantineCandidates(
	paths: RecoveryStateRoots,
	plugin: string,
): Array<{ scope: QuarantineScope; root: string; candidate: string }> {
	return quarantineRoots(paths).map(({ scope, root }) => ({
		scope,
		root,
		candidate: path.join(root, plugin),
	}));
}

/** `stat` that treats a missing parent (`ENOTDIR`) as absent. */
async function lstatOrNull(target: string): Promise<fs.Stats | null> {
	try {
		return await fs.promises.lstat(target);
	} catch (error) {
		if (isEnoent(error) || hasFsCode(error, "ENOTDIR")) return null;
		throw error;
	}
}

function sameTarget(a: string, b: string): boolean {
	if (process.platform === "win32") return a.toLowerCase() === b.toLowerCase();
	return path.resolve(a) === path.resolve(b);
}

/**
 * Create a recovery point. When no allowlisted state file exists the call is a
 * pure no-op: no recovery directory, no manifest, no timestamped empty point.
 */
export async function createRecoveryPoint(options: CreateRecoveryPointOptions): Promise<CreateRecoveryPointResult> {
	const { paths } = options;
	const now = options.now ?? Date.now();
	const kind = options.kind ?? "backup";
	const skipped: RecoverySkippedEntry[] = [];

	const files: RecoveryFileEntry[] = [];
	const copies: Array<{ entry: RecoveryFileEntry; bytes: Uint8Array }> = [];
	let totalBytes = 0;
	for (const target of recoveryFileTargets(paths)) {
		const stat = await lstatOrNull(target);
		if (stat === null) continue;
		if (!stat.isFile()) {
			skipped.push({ target, reason: stat.isSymbolicLink() ? "symlink" : "not-a-regular-file" });
			continue;
		}
		if (stat.size > MAX_RECOVERY_FILE_BYTES) {
			skipped.push({ target, reason: "too-large" });
			continue;
		}
		if (files.length >= MAX_RECOVERY_FILES || totalBytes + stat.size > MAX_RECOVERY_TOTAL_BYTES) {
			skipped.push({ target, reason: "point-limit" });
			continue;
		}
		const bytes = new Uint8Array(await fs.promises.readFile(target));
		if (bytes.byteLength > MAX_RECOVERY_FILE_BYTES) {
			skipped.push({ target, reason: "too-large" });
			continue;
		}
		const entry: RecoveryFileEntry = {
			target,
			backup: path.posix.join("files", `${files.length + 1}-${path.basename(target)}`),
			bytes: bytes.byteLength,
			sha256: sha256(bytes),
		};
		files.push(entry);
		copies.push({ entry, bytes });
		totalBytes += bytes.byteLength;
	}

	if (files.length === 0) {
		return { created: false, reason: "no-state", skipped };
	}

	const { id, dir } = await reserveRecoveryDir(paths.recoveryRoot, formatRecoveryPointId(now));
	try {
		for (const { entry, bytes } of copies) {
			const destination = path.join(dir, entry.backup);
			await fs.promises.mkdir(path.dirname(destination), { recursive: true, mode: 0o700 });
			await writeBytesAtomically(destination, bytes, 0o600);
		}
		const manifest: RecoveryManifest = {
			version: 1,
			id,
			kind,
			createdAt: new Date(now).toISOString(),
			source: options.source ?? "cli",
			reason: options.reason ?? null,
			zetaVersion: VERSION,
			paths: {
				configRoot: paths.configRoot,
				agentDir: paths.agentDir,
				pluginsDir: paths.pluginsDir,
				cwd: paths.cwd,
			},
			files,
			skipped,
			quarantined: [],
		};
		await writeRecoveryManifest(dir, manifest);
		return { created: true, path: dir, manifest, skipped };
	} catch (error) {
		await fs.promises.rm(dir, { recursive: true, force: true }).catch(() => {});
		throw new RecoveryError(`Could not create recovery point ${id}: ${errorMessage(error)}`);
	}
}

/** Copy a tree without following links, enforcing the cross-device quarantine bounds. */
async function copyTreeBounded(
	source: string,
	destination: string,
	budget: { entries: number; bytes: number },
): Promise<void> {
	budget.entries += 1;
	if (budget.entries > MAX_QUARANTINE_ENTRIES) {
		throw new RecoveryError(`Quarantine would exceed ${MAX_QUARANTINE_ENTRIES} filesystem entries.`);
	}
	const stat = await fs.promises.lstat(source);
	if (stat.isSymbolicLink()) {
		await fs.promises.symlink(await fs.promises.readlink(source), destination);
		return;
	}
	if (stat.isDirectory()) {
		await fs.promises.mkdir(destination, { recursive: true });
		for (const entry of await fs.promises.readdir(source)) {
			await copyTreeBounded(path.join(source, entry), path.join(destination, entry), budget);
		}
		return;
	}
	if (!stat.isFile()) throw new RecoveryError(`Cannot quarantine special file ${source}.`);
	budget.bytes += stat.size;
	if (budget.bytes > MAX_QUARANTINE_BYTES) {
		throw new RecoveryError(`Quarantine would exceed ${MAX_QUARANTINE_BYTES} bytes.`);
	}
	await fs.promises.mkdir(path.dirname(destination), { recursive: true });
	await fs.promises.copyFile(source, destination);
}

/** Move a file or tree, falling back to a bounded copy only across volumes. */
async function movePath(source: string, destination: string, guardRoot: string): Promise<"rename" | "copy"> {
	await fs.promises.mkdir(path.dirname(destination), { recursive: true, mode: 0o700 });
	try {
		await fs.promises.rename(source, destination);
		return "rename";
	} catch (error) {
		if (!hasFsCode(error, "EXDEV")) throw error;
	}
	try {
		await copyTreeBounded(source, destination, { entries: 0, bytes: 0 });
	} catch (error) {
		await fs.promises.rm(destination, { recursive: true, force: true }).catch(() => {});
		throw error;
	}
	removeTreeSafely(source, guardRoot);
	return "copy";
}

/**
 * Quarantine every installed copy of a plugin by moving it into a new recovery
 * point. Nothing is deleted and no lockfile entry is rewritten, so restoring
 * the point puts the exact same files back.
 */
export async function quarantinePlugin(options: QuarantinePluginOptions): Promise<QuarantinePluginResult> {
	const { paths, plugin } = options;
	if (!isSafePluginSpec(plugin)) {
		throw new RecoveryError(
			`Invalid plugin name "${plugin}". Use a package name such as "my-plugin" or "@scope/my-plugin".`,
		);
	}
	const now = options.now ?? Date.now();
	const candidates = quarantineCandidates(paths, plugin);
	const existing: Array<{ scope: QuarantineScope; root: string; candidate: string }> = [];
	for (const candidate of candidates) {
		if ((await lstatOrNull(candidate.candidate)) !== null) existing.push(candidate);
	}
	if (existing.length === 0) {
		const populated: string[] = [];
		for (const candidate of candidates) {
			const rootStat = await lstatOrNull(candidate.root);
			if (rootStat?.isDirectory()) populated.push(candidate.candidate);
		}
		const searched = (populated.length > 0 ? populated : candidates.slice(0, 3).map(item => item.candidate)).join(
			"\n  ",
		);
		throw new RecoveryError(`Plugin "${plugin}" was not found. Searched:\n  ${searched}`);
	}

	const { id, dir } = await reserveRecoveryDir(paths.recoveryRoot, formatRecoveryPointId(now));
	const moved: Array<{ entry: RecoveryQuarantineEntry; absoluteQuarantinePath: string; root: string }> = [];
	try {
		for (const [index, match] of existing.entries()) {
			const relative = path.posix.join("quarantine", `${index + 1}-${match.scope}-${flattenPluginName(plugin)}`);
			const destination = path.join(dir, relative);
			await movePath(match.candidate, destination, match.root);
			moved.push({
				entry: {
					name: plugin,
					scope: match.scope,
					originalPath: match.candidate,
					quarantinePath: relative,
				},
				absoluteQuarantinePath: destination,
				root: match.root,
			});
		}
		const manifest: RecoveryManifest = {
			version: 1,
			id,
			kind: "quarantine",
			createdAt: new Date(now).toISOString(),
			source: options.source ?? "cli",
			reason: options.reason ?? null,
			zetaVersion: VERSION,
			paths: {
				configRoot: paths.configRoot,
				agentDir: paths.agentDir,
				pluginsDir: paths.pluginsDir,
				cwd: paths.cwd,
			},
			files: [],
			skipped: [],
			quarantined: moved.map(item => item.entry),
		};
		await writeRecoveryManifest(dir, manifest);
		return { path: dir, manifest, quarantined: manifest.quarantined };
	} catch (error) {
		let keptPoint = false;
		for (const item of [...moved].reverse()) {
			await fs.promises.mkdir(path.dirname(item.entry.originalPath), { recursive: true }).catch(() => {});
			await movePath(
				item.absoluteQuarantinePath,
				item.entry.originalPath,
				path.dirname(item.absoluteQuarantinePath),
			).catch(() => {
				keptPoint = true;
			});
		}
		// Deleting the point would delete the quarantined plugin if moving it
		// back failed, so a partial point is kept and named for manual recovery.
		if (!keptPoint) await fs.promises.rm(dir, { recursive: true, force: true }).catch(() => {});
		const detail = keptPoint ? ` The partial point ${dir} was kept because the plugin could not be moved back.` : "";
		throw new RecoveryError(`Could not quarantine "${plugin}": ${errorMessage(error)}.${detail}`);
	}
}

async function resolvePointDir(recoveryRoot: string, requested: string | undefined): Promise<string> {
	const id = requested && requested.length > 0 ? requested : "latest";
	if (id !== "latest") {
		if (!isRecoveryPointId(id)) throw new RecoveryError(`"${id}" is not a recovery point id.`);
		const dir = path.join(recoveryRoot, id);
		if ((await lstatOrNull(dir)) === null) {
			throw new RecoveryError(`Recovery point ${id} does not exist under ${recoveryRoot}.`);
		}
		return dir;
	}
	const points = await listRecoveryPoints(recoveryRoot);
	const newest = points[0];
	if (!newest) throw new RecoveryError(`No recovery points exist under ${recoveryRoot}.`);
	if (newest.error !== undefined) {
		throw new RecoveryError(
			`The newest recovery point ${newest.id} is not usable: ${newest.error}\nRun \`zetacode safe-mode restore --list\` and restore an older point by id.`,
		);
	}
	return newest.path;
}

interface TargetSnapshot {
	target: string;
	/** `null` when the target did not exist before the restore. */
	bytes: Uint8Array | null;
	mode: number;
}

async function loadVerifiedBackups(manifest: RecoveryManifest, pointDir: string): Promise<Map<string, Uint8Array>> {
	const allowed = recoveryFileTargets(manifest.paths);
	const contents = new Map<string, Uint8Array>();
	for (const entry of manifest.files) {
		if (!allowed.some(target => sameTarget(target, entry.target))) {
			throw new RecoveryError(
				`Recovery point ${manifest.id} targets ${entry.target}, which is not a restorable Zeta state file.`,
			);
		}
		const backupPath = path.join(pointDir, entry.backup);
		if (!isPathInside(backupPath, pointDir)) {
			throw new RecoveryError(`Recovery point ${manifest.id} contains an escaped backup path.`);
		}
		let bytes: Uint8Array;
		try {
			bytes = new Uint8Array(await fs.promises.readFile(backupPath));
		} catch (error) {
			throw new RecoveryError(
				`Recovery point ${manifest.id} is corrupt: backup ${entry.backup} is missing (${errorMessage(error)}).`,
			);
		}
		if (bytes.byteLength !== entry.bytes) {
			throw new RecoveryError(
				`Recovery point ${manifest.id} is corrupt: ${entry.backup} is ${bytes.byteLength} bytes, expected ${entry.bytes}.`,
			);
		}
		if (sha256(bytes) !== entry.sha256) {
			throw new RecoveryError(
				`Recovery point ${manifest.id} is corrupt: ${entry.backup} does not match its SHA-256. Nothing was restored.`,
			);
		}
		contents.set(entry.target, bytes);
	}
	return contents;
}

async function snapshotCurrentTargets(manifest: RecoveryManifest): Promise<TargetSnapshot[]> {
	const snapshots: TargetSnapshot[] = [];
	for (const entry of manifest.files) {
		const stat = await lstatOrNull(entry.target);
		if (stat === null) {
			snapshots.push({ target: entry.target, bytes: null, mode: 0o600 });
			continue;
		}
		if (!stat.isFile()) {
			throw new RecoveryError(
				`Refusing to restore ${entry.target}: it exists and is not a regular file (${stat.isDirectory() ? "directory" : "link"}).`,
			);
		}
		if (stat.size > MAX_RESTORE_SNAPSHOT_BYTES) {
			throw new RecoveryError(
				`Refusing to restore ${entry.target}: it is ${stat.size} bytes, too large to snapshot for rollback.`,
			);
		}
		snapshots.push({
			target: entry.target,
			bytes: new Uint8Array(await fs.promises.readFile(entry.target)),
			mode: stat.mode & 0o777 || 0o600,
		});
	}
	return snapshots;
}

async function rollbackFiles(applied: TargetSnapshot[]): Promise<string[]> {
	const failures: string[] = [];
	for (const snapshot of [...applied].reverse()) {
		try {
			if (snapshot.bytes === null) {
				await fs.promises.rm(snapshot.target, { force: true });
				continue;
			}
			await fs.promises.mkdir(path.dirname(snapshot.target), { recursive: true });
			await writeBytesAtomically(snapshot.target, snapshot.bytes, snapshot.mode);
			await chmodOwnerOnly(snapshot.target, snapshot.mode);
		} catch (error) {
			failures.push(`${snapshot.target}: ${errorMessage(error)}`);
		}
	}
	return failures;
}

interface PendingMove {
	entry: RecoveryQuarantineEntry;
	quarantinePath: string;
	/** Root the plugin originally lived under, used as the removal guard. */
	root: string;
}

async function validateQuarantineEntries(manifest: RecoveryManifest, pointDir: string): Promise<PendingMove[]> {
	const moves: PendingMove[] = [];
	for (const entry of manifest.quarantined) {
		if (!isSafePluginSpec(entry.name)) {
			throw new RecoveryError(`Recovery point ${manifest.id} contains an unsafe plugin name "${entry.name}".`);
		}
		const expected = quarantineCandidates(manifest.paths, entry.name);
		const match = expected.find(candidate => sameTarget(candidate.candidate, entry.originalPath));
		if (!match) {
			throw new RecoveryError(
				`Recovery point ${manifest.id} would move "${entry.name}" to ${entry.originalPath}, outside every known plugin root.`,
			);
		}
		const quarantinePath = path.join(pointDir, entry.quarantinePath);
		if (!isPathInside(quarantinePath, pointDir) || (await lstatOrNull(quarantinePath)) === null) {
			throw new RecoveryError(
				`Recovery point ${manifest.id} is incomplete: quarantined "${entry.name}" is missing at ${entry.quarantinePath}.`,
			);
		}
		if ((await lstatOrNull(entry.originalPath)) !== null) {
			throw new RecoveryError(
				`Refusing to restore "${entry.name}": ${entry.originalPath} already exists. Nothing was restored.`,
			);
		}
		moves.push({ entry, quarantinePath, root: match.root });
	}
	return moves;
}

/**
 * Restore a point transactionally.
 *
 * Validation (manifest, containment, hashes, existing targets, quarantine
 * destinations) happens before any mutation. A failure while applying rolls
 * back every already-restored file and every already-moved plugin.
 */
export async function restoreRecoveryPoint(options: RestoreRecoveryPointOptions): Promise<RestoreRecoveryPointResult> {
	const { paths } = options;
	const now = options.now ?? Date.now();
	const pointDir = await resolvePointDir(paths.recoveryRoot, options.id);
	const manifest = await readRecoveryManifest(pointDir);
	if (manifest.files.length === 0 && manifest.quarantined.length === 0) {
		throw new RecoveryError(`Recovery point ${manifest.id} contains nothing to restore.`);
	}

	const backupContents = await loadVerifiedBackups(manifest, pointDir);
	const currentSnapshots = await snapshotCurrentTargets(manifest);
	const pendingMoves = await validateQuarantineEntries(manifest, pointDir);

	let preRestorePoint: string | undefined;
	if (manifest.files.length > 0) {
		const preRestore = await createRecoveryPoint({
			paths,
			kind: "pre-restore",
			reason: `before restoring ${manifest.id}`,
			source: options.source ?? "cli",
			now,
		});
		if (preRestore.created) preRestorePoint = preRestore.manifest?.id;
	}

	const applied: TargetSnapshot[] = [];
	const movedBack: PendingMove[] = [];
	try {
		for (const snapshot of currentSnapshots) {
			const bytes = backupContents.get(snapshot.target);
			if (bytes === undefined) continue;
			const target = snapshot.target;
			await fs.promises.mkdir(path.dirname(target), { recursive: true });
			await writeBytesAtomically(target, bytes, 0o600);
			applied.push(snapshot);
		}
		for (const move of pendingMoves) {
			await fs.promises.mkdir(path.dirname(move.entry.originalPath), { recursive: true });
			await movePath(move.quarantinePath, move.entry.originalPath, path.dirname(move.quarantinePath));
			movedBack.push(move);
		}
	} catch (error) {
		const rollbackFailures = await rollbackFiles(applied);
		for (const move of [...movedBack].reverse()) {
			await movePath(move.entry.originalPath, move.quarantinePath, move.root).catch((rollbackError: unknown) => {
				rollbackFailures.push(`${move.entry.originalPath}: ${errorMessage(rollbackError)}`);
			});
		}
		const state =
			applied.length === 0 && movedBack.length === 0
				? "Nothing was changed."
				: rollbackFailures.length === 0
					? "Every applied change was rolled back; no half-restored state remains."
					: `Rollback also failed for:\n  ${rollbackFailures.join("\n  ")}`;
		throw new RecoveryError(`Restore of ${manifest.id} failed: ${errorMessage(error)}. ${state}`);
	}

	const restoredAt = new Date(now).toISOString();
	const updated: RecoveryManifest = {
		...manifest,
		restoredAt,
		...(preRestorePoint === undefined ? {} : { preRestorePoint }),
	};
	// The files are already restored; failing here would misreport a completed
	// restore as a failure. The manifest is metadata, and its absence is visible
	// in `restore --list`.
	await writeRecoveryManifest(pointDir, updated).catch(() => {});
	return {
		path: pointDir,
		manifest: updated,
		restoredFiles: applied.length,
		restoredPlugins: movedBack.length,
		...(preRestorePoint === undefined ? {} : { preRestorePoint }),
	};
}
