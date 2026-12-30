/**
 * Global Safe Mode state, tool policy, and prompt/tool hardening helpers.
 *
 * Safe Mode is a machine-wide recovery state stored ONLY in the profile-independent
 * config root (`~/.zeta/safe-mode.json` by default). It is never read from a
 * project-local `.zeta/` directory. The marker is written atomically with 0600
 * permissions and can be switched off with `zetacode safe-mode off`; the
 * `ZETA_SAFE_MODE=1` environment variable and an explicit `--safe-mode` launch
 * flag force it on even when the marker is absent.
 *
 * The module stays deliberately dependency-light: it is imported by CLI argument
 * parsing, startup, discovery, the plugin loader, the SDK, and prompt building.
 */
import * as fs from "node:fs";
import * as path from "node:path";
import { isEnoent, isRecord } from "@linxiraos/pi-utils";
import { getBaseConfigRoot, getConfigDirName } from "@linxiraos/pi-utils/dirs";
import { normalizeToolNames, SUPER_MINIMAL_TOOL_NAMES } from "./tools/builtin-names";
import { writeFileAtomically } from "./utils/atomic-file";

/** Environment variable that forces Safe Mode on regardless of the marker. */
export const SAFE_MODE_ENV = "ZETA_SAFE_MODE";

/** Global marker filename inside the config root (`~/.zeta/safe-mode.json`). */
export const SAFE_MODE_MARKER_FILENAME = "safe-mode.json";

/** The core Pi-style tool surface used when Safe Mode is on. */
export const SAFE_MODE_DEFAULT_TOOL_NAMES = SUPER_MINIMAL_TOOL_NAMES;

/**
 * Built-in tools that remain usable in Safe Mode when explicitly requested via
 * `--tools` (or SDK options). Everything else — `eval`, `task`, `plugin_manager`,
 * memory, skills, MCP, subagent, network and room/channel tools — is refused so
 * an explicit list cannot re-admit an unsafe surface.
 */
export const SAFE_MODE_ALLOWED_TOOL_NAMES = ["read", "write", "edit", "bash", "glob", "grep", "find"] as const;

/** The read-only subset exposed when Safe Mode runs with `--read-only`. */
export const SAFE_MODE_READ_ONLY_TOOL_NAMES = ["read", "glob", "grep", "find"] as const;

const SAFE_MODE_ALLOWED_TOOL_SET: ReadonlySet<string> = new Set(SAFE_MODE_ALLOWED_TOOL_NAMES);
const SAFE_MODE_READ_ONLY_TOOL_SET: ReadonlySet<string> = new Set(SAFE_MODE_READ_ONLY_TOOL_NAMES);

/** Which mechanism activated Safe Mode for a launch. */
export type SafeModeSource = "cli" | "env" | "marker" | "none";

/** Persisted marker payload at `~/.zeta/safe-mode.json`. */
export interface SafeModeMarker {
	enabled: boolean;
	reason: string | null;
	createdAt: string;
	source: string;
	readOnly: boolean;
	expiresAt: string | null;
}

/** Effective Safe Mode state resolved from flag, environment, and global marker. */
export interface SafeModeState {
	enabled: boolean;
	readOnly: boolean;
	source: SafeModeSource;
	reason: string | null;
	createdAt: string | null;
	expiresAt: string | null;
	markerPath: string;
	marker: SafeModeMarker | null;
	markerActive: boolean;
	expired: boolean;
	envActive: boolean;
	flagActive: boolean;
	error?: string;
}

export interface ResolveSafeModeOptions {
	/** Explicit launch flag (`--safe-mode`). */
	flag?: boolean;
	/** Force read-only tool policy for this session. */
	readOnly?: boolean;
	/** Override marker path (tests/embedding). Defaults to the global marker path. */
	markerPath?: string;
	/** Home directory used to resolve the global marker when `markerPath` is absent. */
	home?: string;
	/** Override environment lookup (tests). */
	env?: Record<string, string | undefined>;
	/** Override current time for expiry evaluation (tests). */
	now?: number;
}

export interface WriteSafeModeMarkerOptions {
	reason?: string | null;
	readOnly?: boolean;
	expiresAt?: string | null;
	source?: string;
	markerPath?: string;
	home?: string;
	now?: number;
}

export interface ReadSafeModeMarkerResult {
	marker: SafeModeMarker | null;
	error?: string;
}

export interface ResolvedSafeModeTools {
	toolNames: string[];
	dropped: string[];
}

/**
 * Resolve the global marker path. Always rooted at the profile-independent
 * config root under the user's home; never project-local and never profile-scoped.
 */
export function getSafeModeMarkerPath(home?: string): string {
	const root = home === undefined ? getBaseConfigRoot() : path.join(home, getConfigDirName());
	return path.join(root, SAFE_MODE_MARKER_FILENAME);
}

/** Whether a raw env value requests Safe Mode. */
export function isSafeModeEnvValue(value: string | undefined): boolean {
	const normalized = value?.trim().toLowerCase();
	return normalized === "1" || normalized === "true" || normalized === "on" || normalized === "yes";
}

function isSafeModeEnvReadOnlyValue(value: string | undefined): boolean {
	const normalized = value?.trim().toLowerCase();
	return normalized === "read-only" || normalized === "readonly" || normalized === "ro";
}

/** Whether `ZETA_SAFE_MODE` currently requests Safe Mode. */
export function isSafeModeEnvEnabled(env: Record<string, string | undefined> = process.env): boolean {
	const value = env[SAFE_MODE_ENV];
	return isSafeModeEnvValue(value) || isSafeModeEnvReadOnlyValue(value);
}

function normalizeMarker(record: Record<string, unknown>): SafeModeMarker {
	return {
		enabled: record.enabled === true,
		reason: typeof record.reason === "string" ? record.reason : null,
		createdAt: typeof record.createdAt === "string" ? record.createdAt : "",
		source: typeof record.source === "string" ? record.source : "unknown",
		readOnly: record.readOnly === true,
		expiresAt: typeof record.expiresAt === "string" ? record.expiresAt : null,
	};
}

/**
 * Read the global marker. A missing marker is normal (Safe Mode off). Unreadable
 * or malformed files are reported through `error` and treated as inactive so a
 * corrupt marker cannot brick startup; `zetacode safe-mode off` always clears it.
 */
export function readSafeModeMarker(markerPath: string = getSafeModeMarkerPath()): ReadSafeModeMarkerResult {
	let raw: string;
	try {
		raw = fs.readFileSync(markerPath, "utf8");
	} catch (error) {
		if (isEnoent(error)) return { marker: null };
		const message = error instanceof Error ? error.message : String(error);
		return { marker: null, error: `Could not read Safe Mode marker ${markerPath}: ${message}` };
	}
	let parsed: unknown;
	try {
		parsed = JSON.parse(raw);
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		return { marker: null, error: `Invalid JSON in Safe Mode marker ${markerPath}: ${message}` };
	}
	if (!isRecord(parsed)) {
		return { marker: null, error: `Invalid Safe Mode marker ${markerPath}: expected a JSON object.` };
	}
	return { marker: normalizeMarker(parsed) };
}

/** Persist the global marker atomically with 0600 permissions. */
export async function writeSafeModeMarker(options: WriteSafeModeMarkerOptions = {}): Promise<SafeModeMarker> {
	const markerPath = options.markerPath ?? getSafeModeMarkerPath(options.home);
	const now = options.now ?? Date.now();
	const marker: SafeModeMarker = {
		enabled: true,
		reason: options.reason ?? null,
		createdAt: new Date(now).toISOString(),
		source: options.source ?? "cli",
		readOnly: options.readOnly === true,
		expiresAt: options.expiresAt ?? null,
	};
	await fs.promises.mkdir(path.dirname(markerPath), { recursive: true });
	await writeFileAtomically(markerPath, `${JSON.stringify(marker, null, 2)}\n`, 0o600);
	return marker;
}

/** Remove the global marker. Returns whether a marker file was actually removed. */
export async function clearSafeModeMarker(markerPath: string = getSafeModeMarkerPath()): Promise<boolean> {
	try {
		await fs.promises.unlink(markerPath);
		return true;
	} catch (error) {
		if (isEnoent(error)) return false;
		throw error;
	}
}

/**
 * Process-local override for an explicit `--safe-mode` launch. The global
 * marker and `ZETA_SAFE_MODE=1` are read dynamically; this exists only so
 * plugin/discovery callers that do not receive session options can still see
 * an explicit launch flag.
 */
let processSafeModeOverride: { readOnly: boolean } | undefined;

export function activateSafeModeForProcess(options: { readOnly?: boolean } = {}): void {
	processSafeModeOverride = { readOnly: options.readOnly === true };
}

export function deactivateSafeModeForProcess(): void {
	processSafeModeOverride = undefined;
}

export function getSafeModeProcessOverride(): { readOnly: boolean } | undefined {
	return processSafeModeOverride;
}

/**
 * Resolve effective Safe Mode state.
 *
 * Precedence: explicit `--safe-mode` flag (or process override) > `ZETA_SAFE_MODE=1`
 * > active global marker. Any active marker with `readOnly: true` (and a read-only
 * env value) contributes the read-only policy regardless of which source enabled
 * Safe Mode. Expired markers are ignored.
 */
export function resolveSafeModeState(options: ResolveSafeModeOptions = {}): SafeModeState {
	const markerPath = options.markerPath ?? getSafeModeMarkerPath(options.home);
	const env = options.env ?? process.env;
	const now = options.now ?? Date.now();
	const envValue = env[SAFE_MODE_ENV];
	const envActive = isSafeModeEnvValue(envValue) || isSafeModeEnvReadOnlyValue(envValue);
	const envReadOnly = isSafeModeEnvReadOnlyValue(envValue);
	const read = readSafeModeMarker(markerPath);
	const marker = read.marker;
	const markerEnabled = marker?.enabled === true;
	const expiresAtMs = marker?.expiresAt ? Date.parse(marker.expiresAt) : Number.NaN;
	const expired = markerEnabled && Number.isFinite(expiresAtMs) && expiresAtMs <= now;
	const markerActive = markerEnabled && !expired;
	const markerReadOnly = markerActive && marker.readOnly === true;
	const processOverride = processSafeModeOverride;
	const flagActive = options.flag === true || processOverride !== undefined;
	const requestedReadOnly =
		options.readOnly === true || envReadOnly || markerReadOnly || processOverride?.readOnly === true;

	let enabled = false;
	let source: SafeModeSource = "none";
	if (flagActive) {
		enabled = true;
		source = "cli";
	} else if (envActive) {
		enabled = true;
		source = "env";
	} else if (markerActive) {
		enabled = true;
		source = "marker";
	}

	const reason =
		marker?.reason ?? (envActive ? `${SAFE_MODE_ENV}=${envValue ?? "1"}` : flagActive ? "--safe-mode" : null);

	return {
		enabled,
		readOnly: enabled && requestedReadOnly,
		source,
		reason,
		createdAt: marker?.createdAt || null,
		expiresAt: marker?.expiresAt ?? null,
		markerPath,
		marker,
		markerActive,
		expired,
		envActive,
		flagActive,
		...(read.error === undefined ? {} : { error: read.error }),
	};
}

/** Convenience predicate for loaders and prompt discovery. */
export function isSafeModeActive(options: ResolveSafeModeOptions = {}): boolean {
	return resolveSafeModeState(options).enabled;
}

/**
 * Resolve the safe tool surface for an explicit request.
 *
 * - `undefined` selects the Safe Mode default: four core tools, or the read-only
 *   subset when `readOnly` is true.
 * - `[]` stays empty (restricted sessions such as `--no-tools`).
 * - A non-empty list is intersected with the Safe Mode allowlist; unsafe names
 *   are returned in `dropped` and never admitted.
 */
export function resolveSafeModeToolNames(
	requested: readonly string[] | undefined,
	readOnly = false,
): ResolvedSafeModeTools {
	const allowed = readOnly ? SAFE_MODE_READ_ONLY_TOOL_SET : SAFE_MODE_ALLOWED_TOOL_SET;
	const defaults = readOnly ? [...SAFE_MODE_READ_ONLY_TOOL_NAMES] : [...SAFE_MODE_DEFAULT_TOOL_NAMES];
	if (requested === undefined) return { toolNames: defaults, dropped: [] };
	if (requested.length === 0) return { toolNames: [], dropped: [] };

	const normalized = normalizeToolNames(requested);
	const toolNames: string[] = [];
	const dropped: string[] = [];
	for (const name of normalized) {
		if (allowed.has(name)) toolNames.push(name);
		else dropped.push(name);
	}
	return { toolNames, dropped };
}
