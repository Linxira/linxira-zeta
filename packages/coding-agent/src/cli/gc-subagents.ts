/**
 * Remove old one-shot subagent transcripts while preserving every direct
 * long-term child and every live session.
 *
 * A task subagent is stored next to its parent session as
 * `<parent-stem>/<AgentId>.jsonl`. Those transcripts make resume/Agent Hub
 * history complete, but a finished one-shot worker is not a resumable main
 * conversation and has no long-term identity to protect. The long-term marker
 * can live in the session header or in the persisted `session_init` record
 * (ADR-0233); both are checked before anything is removed. Parent sessions and
 * their main JSONL are never candidates.
 */
import * as fs from "node:fs/promises";
import * as path from "node:path";
import { getSessionsDir } from "@linxiraos/pi-utils/dirs";
import { isEnoent } from "@linxiraos/pi-utils";
import { visitEntriesFromFileStream } from "../session/session-loader";
import { tryAcquireSessionLease } from "../session/session-storage";

const DAY_MS = 86_400_000;
/**
 * Legacy long-term transcripts that predate the ADR-0233 marker. The TSP SDK
 * maintainer is the owner-authorized direct child for the external repo; keep
 * it until its persisted `session_init` carries `longTerm: true`.
 */
const DEFAULT_KEPT_SUBAGENTS = ["TspSdkMaintainer"] as const;

export interface SubagentGcOptions {
	apply: boolean;
	agentDir: string;
	/** Only remove transcripts older than this many days. */
	afterDays: number;
	/** Agent transcript stems to retain regardless of age/marker. */
	keepAgents?: readonly string[];
}

export interface SubagentGcResult {
	scanned: number;
	candidates: number;
	wouldDelete: number;
	deleted: number;
	bytes: number;
	skippedLongTerm: number;
	skippedLive: number;
	skippedRecent: number;
	skippedKept: number;
	errors: string[];
}

/** A transcript's identity and long-term marker, read without retaining its body. */
interface SubagentIdentity {
	id?: string;
	longTerm: boolean;
	createdAtMs?: number;
}

function timestampMs(value: unknown): number | undefined {
	if (typeof value !== "string") return undefined;
	const parsed = Date.parse(value);
	return Number.isFinite(parsed) ? parsed : undefined;
}

async function readIdentity(file: string): Promise<SubagentIdentity> {
	let id: string | undefined;
	let longTerm = false;
	let createdAtMs: number | undefined;
	try {
		await visitEntriesFromFileStream(
			file,
			entry => {
				const record = entry as {
					type?: string;
					id?: unknown;
					longTerm?: unknown;
					timestamp?: unknown;
					createdAt?: unknown;
				};
				if (record.type === "session" && typeof record.id === "string") {
					id = record.id;
					createdAtMs = timestampMs(record.createdAt) ?? timestampMs(record.timestamp);
					if (record.longTerm === true) longTerm = true;
				}
				if (record.type === "session_init") {
					createdAtMs ??= timestampMs(record.createdAt) ?? timestampMs(record.timestamp);
					if (record.longTerm === true) longTerm = true;
					// The init record follows the header; nothing after it changes the marker.
					return false;
				}
				return undefined;
			},
			{ maxRecords: 80, maxBytes: 4 * 1024 * 1024 },
		);
	} catch (error) {
		if (isEnoent(error)) return { id, longTerm, ...(createdAtMs ? { createdAtMs } : {}) };
		throw error;
	}
	return { id, longTerm, ...(createdAtMs ? { createdAtMs } : {}) };
}

async function removeIfPresent(file: string): Promise<void> {
	try {
		await fs.unlink(file);
	} catch (error) {
		if (!isEnoent(error)) throw error;
	}
}

/**
 * Delete old one-shot child transcripts. `--apply` is required for writes;
 * dry-run still probes leases so its count matches an apply run.
 */
export async function runSubagentGc(options: SubagentGcOptions): Promise<SubagentGcResult> {
	const result: SubagentGcResult = {
		scanned: 0,
		candidates: 0,
		wouldDelete: 0,
		deleted: 0,
		bytes: 0,
		skippedLongTerm: 0,
		skippedLive: 0,
		skippedRecent: 0,
		skippedKept: 0,
		errors: [],
	};
	const sessionsRoot = getSessionsDir(options.agentDir);
	const keep = new Set(
		[...DEFAULT_KEPT_SUBAGENTS, ...(options.keepAgents ?? [])].map(name => name.trim()).filter(Boolean),
	);
	const cutoff = Date.now() - Math.max(0, options.afterDays) * DAY_MS;
	let files: string[];
	try {
		files = await Array.fromAsync(
			new Bun.Glob("**/*.jsonl").scan({ cwd: sessionsRoot, absolute: true, followSymlinks: true }),
		);
	} catch (error) {
		if (isEnoent(error)) return result;
		result.errors.push(`scan: ${error instanceof Error ? error.message : String(error)}`);
		return result;
	}

	for (const file of files) {
		const relative = path.relative(sessionsRoot, file);
		const parts = relative.split(path.sep);
		// `<bucket>/<parent>.jsonl` is a main conversation. Only files below a
		// parent's artifact directory are candidates.
		if (parts.length < 3) continue;
		result.scanned += 1;
		const stem = path.basename(file, ".jsonl");
		if (keep.has(stem)) {
			result.skippedKept += 1;
			continue;
		}
		let stat;
		try {
			stat = await fs.stat(file);
		} catch (error) {
			if (!isEnoent(error)) result.errors.push(`${file}: ${error instanceof Error ? error.message : String(error)}`);
			continue;
		}
		let identity: SubagentIdentity;
		try {
			identity = await readIdentity(file);
		} catch (error) {
			result.errors.push(`${file}: ${error instanceof Error ? error.message : String(error)}`);
			continue;
		}
		// Copies and session rotations often carry a fresh mtime for an old
		// transcript. Age the agent by its recorded creation time; fall back to
		// the file mtime only when the header has no usable timestamp.
		if ((identity.createdAtMs ?? stat.mtimeMs) > cutoff) {
			result.skippedRecent += 1;
			continue;
		}
		if (identity.longTerm) {
			result.skippedLongTerm += 1;
			continue;
		}
		result.candidates += 1;
		let lease: Awaited<ReturnType<typeof tryAcquireSessionLease>> = null;
		try {
			if (identity.id) {
				lease = tryAcquireSessionLease(identity.id);
				if (lease === null) {
					result.skippedLive += 1;
					continue;
				}
			}
			result.wouldDelete += 1;
			result.bytes += stat.size;
			if (!options.apply) continue;
			await removeIfPresent(file);
			await removeIfPresent(file.slice(0, -".jsonl".length) + ".md");
			await removeIfPresent(file.slice(0, -".jsonl".length) + ".patch");
			result.deleted += 1;
		} catch (error) {
			result.errors.push(`${file}: ${error instanceof Error ? error.message : String(error)}`);
		} finally {
			lease?.release();
		}
	}
	return result;
}
