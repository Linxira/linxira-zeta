/**
 * The explicit manifest at the root of every recovery point.
 *
 * A point without a readable manifest is not restorable: it is either an
 * interrupted creation or tampered state. Restore validates the whole manifest
 * (including target containment and backup hashes) before touching anything,
 * so a corrupt point can never leave a half-restored configuration behind.
 */
import * as fs from "node:fs";
import * as path from "node:path";
import { isRecord } from "@linxiraos/pi-utils";
import { writeFileAtomically } from "../utils/atomic-file";
import {
	isPathInside,
	isRecoveryPointId,
	isSafeRelativePath,
	MAX_RECOVERY_FILE_BYTES,
	MAX_RECOVERY_FILES,
	RECOVERY_POINT_MANIFEST,
	type RecoveryStateRoots,
	compareRecoveryPointIds,
	readDirOrEmpty,
} from "./paths";

/** Manifest schema version written by this build. */
export const RECOVERY_MANIFEST_VERSION = 1;

export type RecoveryPointKind = "backup" | "quarantine" | "pre-restore";

export type QuarantineScope = "user" | "project" | "promoted";

export interface RecoveryFileEntry {
	/** Absolute path of the live file this entry restores. */
	target: string;
	/** Point-relative path of the byte-exact copy. */
	backup: string;
	bytes: number;
	sha256: string;
}

export interface RecoverySkippedEntry {
	target: string;
	reason: string;
}

export interface RecoveryQuarantineEntry {
	/** Plugin package name, possibly scoped (`@scope/name`). */
	name: string;
	scope: QuarantineScope;
	/** Absolute path the plugin is moved back to on restore. */
	originalPath: string;
	/** Point-relative path holding the moved plugin today. */
	quarantinePath: string;
}

export interface RecoveryManifest {
	version: typeof RECOVERY_MANIFEST_VERSION;
	id: string;
	kind: RecoveryPointKind;
	createdAt: string;
	source: string;
	reason: string | null;
	zetaVersion: string;
	/** Roots captured at creation time; also the containment domain for restore. */
	paths: RecoveryStateRoots;
	files: RecoveryFileEntry[];
	skipped: RecoverySkippedEntry[];
	quarantined: RecoveryQuarantineEntry[];
	restoredAt?: string;
	/** Id of the point created just before a restore, for manual undo. */
	preRestorePoint?: string;
}

/** A recovery failure with a message meant for the user, not a stack trace. */
export class RecoveryError extends Error {
	constructor(message: string) {
		super(message);
		this.name = "RecoveryError";
	}
}

export function recoveryManifestPath(pointDir: string): string {
	return path.join(pointDir, RECOVERY_POINT_MANIFEST);
}

function invalid(pointDir: string, detail: string): RecoveryError {
	return new RecoveryError(`Invalid recovery point ${pointDir}: ${detail}`);
}

function requireString(record: Record<string, unknown>, key: string, pointDir: string): string {
	const value = record[key];
	if (typeof value !== "string") throw invalid(pointDir, `"${key}" must be a string.`);
	return value;
}

function requireAbsolutePath(record: Record<string, unknown>, key: string, pointDir: string): string {
	const value = requireString(record, key, pointDir);
	if (!path.isAbsolute(value)) throw invalid(pointDir, `"${key}" must be an absolute path.`);
	return value;
}

function parsePaths(record: Record<string, unknown> | undefined, pointDir: string): RecoveryManifest["paths"] {
	if (!record) throw invalid(pointDir, '"paths" must be an object.');
	return {
		configRoot: requireAbsolutePath(record, "configRoot", pointDir),
		agentDir: requireAbsolutePath(record, "agentDir", pointDir),
		pluginsDir: requireAbsolutePath(record, "pluginsDir", pointDir),
		cwd: requireAbsolutePath(record, "cwd", pointDir),
	};
}

function parseFiles(record: Record<string, unknown>, pointDir: string): RecoveryFileEntry[] {
	const raw = record.files;
	if (!Array.isArray(raw)) throw invalid(pointDir, '"files" must be an array.');
	if (raw.length > MAX_RECOVERY_FILES) throw invalid(pointDir, "too many file entries.");
	const targets = new Set<string>();
	return raw.map((entry, index) => {
		if (!isRecord(entry)) throw invalid(pointDir, `"files[${index}]" must be an object.`);
		const target = requireAbsolutePath(entry, "target", pointDir);
		const backup = requireString(entry, "backup", pointDir);
		if (!isSafeRelativePath(backup) || !isPathInside(path.join(pointDir, backup), pointDir)) {
			throw invalid(pointDir, `"files[${index}].backup" must stay inside the point.`);
		}
		const bytes = entry.bytes;
		if (typeof bytes !== "number" || !Number.isFinite(bytes) || bytes < 0 || bytes > MAX_RECOVERY_FILE_BYTES) {
			throw invalid(pointDir, `"files[${index}].bytes" is out of bounds.`);
		}
		const sha256 = requireString(entry, "sha256", pointDir);
		if (!/^[a-f0-9]{64}$/.test(sha256)) throw invalid(pointDir, `"files[${index}].sha256" is not a SHA-256.`);
		const targetKey = target.toLowerCase();
		if (targets.has(targetKey)) throw invalid(pointDir, `"files[${index}].target" is a duplicate.`);
		targets.add(targetKey);
		return { target, backup, bytes, sha256 };
	});
}

function parseSkipped(record: Record<string, unknown>, pointDir: string): RecoverySkippedEntry[] {
	const raw = record.skipped;
	if (raw === undefined) return [];
	if (!Array.isArray(raw)) throw invalid(pointDir, '"skipped" must be an array.');
	return raw.map((entry, index) => {
		if (!isRecord(entry)) throw invalid(pointDir, `"skipped[${index}]" must be an object.`);
		return {
			target: requireString(entry, "target", pointDir),
			reason: requireString(entry, "reason", pointDir),
		};
	});
}

function parseQuarantined(record: Record<string, unknown>, pointDir: string): RecoveryQuarantineEntry[] {
	const raw = record.quarantined;
	if (raw === undefined) return [];
	if (!Array.isArray(raw)) throw invalid(pointDir, '"quarantined" must be an array.');
	return raw.map((entry, index) => {
		if (!isRecord(entry)) throw invalid(pointDir, `"quarantined[${index}]" must be an object.`);
		const scope = requireString(entry, "scope", pointDir);
		if (scope !== "user" && scope !== "project" && scope !== "promoted") {
			throw invalid(pointDir, `"quarantined[${index}].scope" is unknown.`);
		}
		const quarantinePath = requireString(entry, "quarantinePath", pointDir);
		if (!isSafeRelativePath(quarantinePath) || !isPathInside(path.join(pointDir, quarantinePath), pointDir)) {
			throw invalid(pointDir, `"quarantined[${index}].quarantinePath" must stay inside the point.`);
		}
		return {
			name: requireString(entry, "name", pointDir),
			scope,
			originalPath: requireAbsolutePath(entry, "originalPath", pointDir),
			quarantinePath,
		};
	});
}

const RECOVERY_POINT_KINDS: Record<RecoveryPointKind, true> = {
	backup: true,
	quarantine: true,
	"pre-restore": true,
};

function isRecoveryPointKind(value: string): value is RecoveryPointKind {
	return RECOVERY_POINT_KINDS[value as RecoveryPointKind] === true;
}

/** Parse and validate an on-disk manifest; throws {@link RecoveryError} with a usable reason. */
export function parseRecoveryManifest(raw: unknown, pointDir: string): RecoveryManifest {
	if (!isRecord(raw)) throw invalid(pointDir, "the manifest is not a JSON object.");
	if (raw.version !== RECOVERY_MANIFEST_VERSION) {
		throw invalid(pointDir, `unsupported manifest version ${JSON.stringify(raw.version)}.`);
	}
	const id = requireString(raw, "id", pointDir);
	if (!isRecoveryPointId(id)) throw invalid(pointDir, `"id" is not a recovery point id.`);
	const kind = requireString(raw, "kind", pointDir);
	if (!isRecoveryPointKind(kind)) throw invalid(pointDir, `unknown point kind "${kind}".`);
	const reason = raw.reason;
	if (reason !== null && typeof reason !== "string") throw invalid(pointDir, '"reason" must be a string or null.');
	const restoredAt = raw.restoredAt;
	if (restoredAt !== undefined && typeof restoredAt !== "string") {
		throw invalid(pointDir, '"restoredAt" must be a string.');
	}
	const preRestorePoint = raw.preRestorePoint;
	if (preRestorePoint !== undefined && typeof preRestorePoint !== "string") {
		throw invalid(pointDir, '"preRestorePoint" must be a string.');
	}
	return {
		version: RECOVERY_MANIFEST_VERSION,
		id,
		kind: kind as RecoveryPointKind,
		createdAt: requireString(raw, "createdAt", pointDir),
		source: requireString(raw, "source", pointDir),
		reason,
		zetaVersion: requireString(raw, "zetaVersion", pointDir),
		paths: parsePaths(isRecord(raw.paths) ? raw.paths : undefined, pointDir),
		files: parseFiles(raw, pointDir),
		skipped: parseSkipped(raw, pointDir),
		quarantined: parseQuarantined(raw, pointDir),
		...(restoredAt === undefined ? {} : { restoredAt }),
		...(preRestorePoint === undefined ? {} : { preRestorePoint }),
	};
}

/** Read a point manifest, refusing a missing, malformed, or mismatched file. */
export async function readRecoveryManifest(pointDir: string, expectedId?: string): Promise<RecoveryManifest> {
	const manifestPath = recoveryManifestPath(pointDir);
	let parsed: unknown;
	try {
		parsed = JSON.parse(await fs.promises.readFile(manifestPath, "utf8"));
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ENOENT") {
			throw new RecoveryError(
				`Recovery point ${pointDir} has no ${RECOVERY_POINT_MANIFEST}; it is incomplete and cannot be restored.`,
			);
		}
		const detail = error instanceof SyntaxError ? `invalid JSON: ${error.message}` : String(error);
		throw new RecoveryError(`Could not read ${manifestPath}: ${detail}`);
	}
	const manifest = parseRecoveryManifest(parsed, pointDir);
	const id = expectedId ?? path.basename(pointDir);
	if (manifest.id !== id) {
		throw new RecoveryError(`Recovery point ${pointDir} declares id "${manifest.id}" but is stored as "${id}".`);
	}
	return manifest;
}

/** Write the manifest atomically with owner-only permissions. */
export async function writeRecoveryManifest(pointDir: string, manifest: RecoveryManifest): Promise<void> {
	await writeFileAtomically(recoveryManifestPath(pointDir), `${JSON.stringify(manifest, null, 2)}\n`, 0o600);
}

export interface RecoveryPointSummary {
	id: string;
	kind: RecoveryPointKind | "unknown";
	createdAt: string | null;
	reason: string | null;
	path: string;
	files: number;
	quarantined: string[];
	restoredAt?: string;
	error?: string;
}

/** List recovery points newest first; incomplete points are reported, not hidden. */
export async function listRecoveryPoints(recoveryRoot: string): Promise<RecoveryPointSummary[]> {
	const entries = await readDirOrEmpty(recoveryRoot);
	const points: RecoveryPointSummary[] = [];
	for (const entry of entries) {
		if (!entry.isDirectory() || entry.name.startsWith(".") || !isRecoveryPointId(entry.name)) continue;
		const pointDir = path.join(recoveryRoot, entry.name);
		try {
			const manifest = await readRecoveryManifest(pointDir, entry.name);
			points.push({
				id: entry.name,
				kind: manifest.kind,
				createdAt: manifest.createdAt,
				reason: manifest.reason,
				path: pointDir,
				files: manifest.files.length,
				quarantined: manifest.quarantined.map(item => item.name),
				...(manifest.restoredAt === undefined ? {} : { restoredAt: manifest.restoredAt }),
			});
		} catch (error) {
			points.push({
				id: entry.name,
				kind: "unknown",
				createdAt: null,
				reason: null,
				path: pointDir,
				files: 0,
				quarantined: [],
				error: error instanceof Error ? error.message : String(error),
			});
		}
	}
	points.sort((a, b) => compareRecoveryPointIds(b.id, a.id));
	return points;
}
