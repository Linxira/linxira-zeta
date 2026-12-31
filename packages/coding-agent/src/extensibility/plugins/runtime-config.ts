import * as fs from "node:fs/promises";
import * as path from "node:path";
import { isEnoent, isRecord } from "@linxiraos/pi-utils";
import { replaceFileAtomically } from "../../utils/atomic-file";
import type { PluginRuntimeConfig } from "./types";

/** Normalizes persisted plugin runtime config across legacy lockfile shapes. */
export function normalizePluginRuntimeConfig(config: Partial<PluginRuntimeConfig>): PluginRuntimeConfig {
	return {
		plugins: config.plugins ?? {},
		settings: config.settings ?? {},
	};
}

/**
 * Write a plugin runtime lockfile readable only by its owner.
 *
 * The lockfile holds plugin settings, and a setting a plugin marks `secret` is
 * a credential the user asked to be masked. The config is staged in a fresh
 * 0600 sibling and renamed over the lockfile, so the credential never lands in
 * an older, wider-mode inode another account may already hold open.
 */
export async function writePluginRuntimeConfig(lockPath: string, config: PluginRuntimeConfig): Promise<void> {
	await fs.mkdir(path.dirname(lockPath), { recursive: true });
	const tmpPath = `${lockPath}.${process.pid}.${crypto.randomUUID()}.tmp`;
	try {
		await fs.writeFile(tmpPath, JSON.stringify(config, null, 2), { mode: 0o600, flag: "wx" });
		await replaceFileAtomically(tmpPath, lockPath);
	} finally {
		await fs.rm(tmpPath, { force: true }).catch(() => {});
	}
}

/**
 * What reading a plugins root's runtime config produced.
 *
 * `empty` with an `error` means the lockfile could not be read and something
 * other than "it is not there" went wrong — the caller decides whether that is
 * fatal (the loader skips a sandboxed plugin root) or a warning (the manager
 * reports the path and carries on with no state).
 */
export type PluginRuntimeConfigRead =
	| { status: "read"; path: string; config: PluginRuntimeConfig }
	| { status: "empty"; error?: { path: string; error: unknown } };

/**
 * Read the plugin runtime config at `lockfilePath`.
 *
 * The read is lenient by design: an absent, unreadable or malformed lockfile
 * yields `empty` so plugin loading carries on; losing the user's plugin state
 * is worse than reporting no state. A wrong-shaped but valid-JSON file is
 * malformed too: accepting it would let `plugins`/`settings` reach callers as
 * non-objects. The error is retained so `plugin doctor` can report the exact
 * path and reason instead of showing a healthy empty plugin set.
 */
export async function readPluginRuntimeConfig(lockfilePath: string): Promise<PluginRuntimeConfigRead> {
	let parsed: unknown;
	try {
		parsed = await Bun.file(lockfilePath).json();
	} catch (err) {
		return { status: "empty", ...(isEnoent(err) ? {} : { error: { path: lockfilePath, error: err } }) };
	}
	const shapeError = pluginRuntimeConfigShapeError(parsed);
	if (shapeError !== null) {
		return {
			status: "empty",
			error: { path: lockfilePath, error: new Error(`Invalid plugin lockfile: ${shapeError}`) },
		};
	}
	return {
		status: "read",
		path: lockfilePath,
		config: normalizePluginRuntimeConfig(parsed as Partial<PluginRuntimeConfig>),
	};
}

/**
 * Structural validation for a parsed lockfile. Field values stay tolerant
 * (older files may omit or add keys), but the two top-level maps and every
 * plugin state must be objects — the loader indexes into them without a
 * second guard.
 */
function pluginRuntimeConfigShapeError(value: unknown): string | null {
	if (!isRecord(value)) return "expected a JSON object";
	if (value.plugins !== undefined) {
		if (!isRecord(value.plugins)) return '"plugins" must be an object';
		for (const [name, state] of Object.entries(value.plugins)) {
			if (!isRecord(state)) return `"plugins.${name}" must be an object`;
		}
	}
	if (value.settings !== undefined) {
		if (!isRecord(value.settings)) return '"settings" must be an object';
		for (const [name, settings] of Object.entries(value.settings)) {
			if (!isRecord(settings)) return `"settings.${name}" must be an object`;
		}
	}
	return null;
}
