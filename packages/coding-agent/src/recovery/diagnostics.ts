/**
 * Redacted diagnostics collection and bundle export for Safe Mode.
 *
 * Everything here is static inspection: file presence, JSON/YAML shape, plugin
 * inventory from `package.json` files, lockfile state, doctor output, and a
 * bounded error-line tail from the newest log. Plugin code is never imported,
 * environment variables are never dumped, and all paths/messages pass through
 * {@link redactValue} before they reach disk.
 *
 * The bundle is for a user-launched external repair agent. Zeta does not launch
 * or connect to that agent and never forwards credentials or workspace files.
 */
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { VERSION } from "@linxiraos/pi-utils";
import { getLogsDir, PLUGINS_LOCKFILE_CANONICAL } from "@linxiraos/pi-utils/dirs";
import { PluginManager } from "../extensibility/plugins/manager";
import { readPluginRuntimeConfig } from "../extensibility/plugins/runtime-config";
import { readPluginManifest } from "../extensibility/plugins/types";
import type { DoctorCheck } from "../extensibility/plugins/types";
import { SAFE_MODE_MARKER_FILENAME, resolveSafeModeState } from "../safe-mode";
import { writeTar } from "../skillshare/tar";
import { writeBytesAtomically } from "../utils/atomic-file";
import { listRecoveryPoints, RecoveryError, type RecoveryPointSummary } from "./manifest";
import {
	formatRecoveryPointId,
	projectPluginRootCandidates,
	RECOVERY_BUNDLES_DIR_NAME,
	type RecoveryPaths,
	readDirOrEmpty,
	reserveRecoveryDir,
} from "./paths";
import { redactValue, type RedactionOptions } from "./redact";
import { renderRepairNotes } from "./repair-notes";

const MAX_INVENTORY_PLUGINS = 200;
const MAX_PLUGIN_PACKAGE_BYTES = 64 * 1024;
const MAX_LOG_TAIL_BYTES = 256 * 1024;
const MAX_SETTINGS_BYTES = 2 * 1024 * 1024;
const MAX_LOCKFILE_BYTES = 2 * 1024 * 1024;
const MAX_LOG_FILES = 10;
const MAX_LOG_LINES = 40;
const MAX_BUNDLE_STRING = 1_000;

const ERROR_LINE_RE = /\b(error|fail(?:ed|ure)?|exception|plugin|cannot|could not|corrupt|traceback)\b/i;

export interface SettingsDiagnostics {
	path: string;
	exists: boolean;
	bytes?: number;
	parse: "ok" | "missing" | "error";
	error?: string;
}

export interface PluginInventoryEntry {
	name: string;
	version: string | null;
	packageJson: "ok" | "missing" | "error";
	pluginManifest: "present" | "missing";
	error?: string;
}

export interface LockfileDiagnostics {
	path: string;
	exists: boolean;
	status: "read" | "missing" | "error";
	error?: string;
	plugins: Array<{
		name: string;
		enabled: boolean | null;
		features: number;
		sessionScoped: boolean;
		settingsKeys: string[];
	}>;
}

export interface PluginRootDiagnostics {
	root: string;
	scope: "user" | "project" | "promoted";
	exists: boolean;
	packageManifest: {
		path: string;
		exists: boolean;
		parse: "ok" | "missing" | "error";
		dependencies: string[];
		error?: string;
	};
	lockfile?: LockfileDiagnostics;
	inventory: PluginInventoryEntry[];
	truncated: boolean;
}

export interface DiagnosticsReport {
	kind: "zeta-safe-mode-diagnostics";
	version: 1;
	generatedAt: string;
	zetaVersion: string;
	runtime: {
		bun: string;
		platform: string;
		arch: string;
		release: string;
	};
	safeMode: {
		enabled: boolean;
		source: string;
		readOnly: boolean;
		reason: string | null;
		createdAt: string | null;
		expiresAt: string | null;
		expired: boolean;
		markerPath: string;
		markerError?: string;
	};
	paths: {
		configRoot: string;
		agentDir: string;
		pluginsDir: string;
		cwd: string;
		recoveryRoot: string;
		logsDir: string;
	};
	settings: SettingsDiagnostics[];
	pluginState: {
		safeModeHidden: boolean;
		roots: PluginRootDiagnostics[];
		doctor?: Array<{ name: string; status: string; message: string }>;
		doctorError?: string;
	};
	recovery: {
		root: string;
		points: RecoveryPointSummary[];
	};
	logs: {
		dir: string;
		files: Array<{ name: string; bytes: number; modifiedAt: string }>;
		recentErrors: string[];
	};
	project: {
		configDir: string;
		exists: boolean;
		overrides: "ok" | "missing" | "error";
		disabledPlugins: string[];
		featureOverrides: string[];
		settingKeys: Array<{ plugin: string; keys: string[] }>;
		error?: string;
	};
}

export interface CollectDiagnosticsOptions {
	paths: RecoveryPaths;
	now?: number;
	env?: Record<string, string | undefined>;
	home?: string;
	/** Override the log directory (tests); defaults to the profile log dir. */
	logsDir?: string;
	/** Set false in tests to avoid reading the real profile's plugin roots. */
	includeDoctor?: boolean;
}

export interface DiagnosticsBundleOptions extends CollectDiagnosticsOptions {
	/** Directory to place the bundle in; defaults to `<recoveryRoot>/bundles`. */
	outDir?: string;
}

export interface DiagnosticsBundle {
	id: string;
	dir: string;
	diagnosticsPath: string;
	notesPath: string;
	manifestPath: string;
	tarPath: string;
	notes: string;
	redactions: number;
	report: DiagnosticsReport;
}

function errorText(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

function truncate(text: string, limit = MAX_BUNDLE_STRING): string {
	return text.length > limit ? `${text.slice(0, limit)}…` : text;
}

async function readJsonBounded(
	filePath: string,
): Promise<{ exists: boolean; value?: unknown; error?: string; bytes?: number }> {
	let stat: fs.Stats;
	try {
		stat = await fs.promises.stat(filePath);
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ENOENT") return { exists: false };
		return { exists: true, error: errorText(error) };
	}
	if (!stat.isFile()) return { exists: true, error: "not a regular file" };
	if (stat.size > MAX_PLUGIN_PACKAGE_BYTES) {
		return { exists: true, bytes: stat.size, error: `file is ${stat.size} bytes; refusing to parse` };
	}
	try {
		const text = await fs.promises.readFile(filePath, "utf8");
		return { exists: true, bytes: stat.size, value: JSON.parse(text) };
	} catch (error) {
		return { exists: true, bytes: stat.size, error: errorText(error) };
	}
}

async function collectSettings(agentDir: string): Promise<SettingsDiagnostics[]> {
	const results: SettingsDiagnostics[] = [];
	for (const name of ["config.yml", "config.yaml"]) {
		const filePath = path.join(agentDir, name);
		let stat: fs.Stats;
		try {
			stat = await fs.promises.stat(filePath);
		} catch {
			results.push({ path: filePath, exists: false, parse: "missing" });
			continue;
		}
		if (stat.size > MAX_SETTINGS_BYTES) {
			results.push({
				path: filePath,
				exists: true,
				bytes: stat.size,
				parse: "error",
				error: `file is ${stat.size} bytes; refusing to parse`,
			});
			continue;
		}
		try {
			const text = await fs.promises.readFile(filePath, "utf8");
			Bun.YAML.parse(text);
			results.push({ path: filePath, exists: true, bytes: stat.size, parse: "ok" });
		} catch (error) {
			results.push({ path: filePath, exists: true, bytes: stat.size, parse: "error", error: errorText(error) });
		}
	}
	return results;
}

async function collectLockfile(root: string): Promise<LockfileDiagnostics> {
	const lockfilePath = path.join(root, PLUGINS_LOCKFILE_CANONICAL);
	let exists = false;
	let size = 0;
	try {
		const stat = await fs.promises.stat(lockfilePath);
		exists = stat.isFile();
		size = stat.size;
	} catch {
		exists = false;
	}
	if (exists && size > MAX_LOCKFILE_BYTES) {
		return {
			path: lockfilePath,
			exists: true,
			status: "error",
			error: `file is ${size} bytes; refusing to parse`,
			plugins: [],
		};
	}
	const read = await readPluginRuntimeConfig(lockfilePath);
	if (read.status === "empty" && read.error === undefined) {
		return { path: lockfilePath, exists, status: "missing", plugins: [] };
	}
	if (read.status === "empty") {
		return {
			path: lockfilePath,
			exists,
			status: "error",
			error: errorText(read.error?.error ?? "unreadable lockfile"),
			plugins: [],
		};
	}
	return {
		path: lockfilePath,
		exists,
		status: "read",
		plugins: Object.entries(read.config.plugins).map(([name, state]) => ({
			name,
			enabled: typeof state.enabled === "boolean" ? state.enabled : null,
			features: Array.isArray(state.enabledFeatures) ? state.enabledFeatures.length : 0,
			sessionScoped: state.sessionId !== undefined,
			settingsKeys: Object.keys(read.config.settings[name] ?? {}),
		})),
	};
}

async function collectInventory(
	inventoryDir: string,
): Promise<{ entries: PluginInventoryEntry[]; truncated: boolean }> {
	const entries: PluginInventoryEntry[] = [];
	let truncated = false;
	const addPlugin = async (name: string, packageDir: string): Promise<void> => {
		if (entries.length >= MAX_INVENTORY_PLUGINS) {
			truncated = true;
			return;
		}
		const parsed = await readJsonBounded(path.join(packageDir, "package.json"));
		const record =
			parsed.value !== null && typeof parsed.value === "object" ? (parsed.value as Record<string, unknown>) : null;
		if (record === null) {
			entries.push({
				name,
				version: null,
				packageJson: parsed.exists ? "error" : "missing",
				pluginManifest: "missing",
				...(parsed.error === undefined ? {} : { error: parsed.error }),
			});
			return;
		}
		const manifest = readPluginManifest(record as Parameters<typeof readPluginManifest>[0]);
		entries.push({
			name,
			version: typeof record.version === "string" ? record.version : null,
			packageJson: "ok",
			pluginManifest: manifest === undefined ? "missing" : "present",
		});
	};

	const listing = await readDirOrEmpty(inventoryDir);
	for (const entry of listing) {
		if (entry.name.startsWith(".")) continue;
		if (entry.name.startsWith("@")) {
			if (!entry.isDirectory()) continue;
			for (const scoped of await readDirOrEmpty(path.join(inventoryDir, entry.name))) {
				if (!scoped.isDirectory()) continue;
				await addPlugin(`${entry.name}/${scoped.name}`, path.join(inventoryDir, entry.name, scoped.name));
			}
			continue;
		}
		if (!entry.isDirectory() && !entry.isSymbolicLink()) continue;
		await addPlugin(entry.name, path.join(inventoryDir, entry.name));
	}
	return { entries, truncated };
}

async function collectPackageManifest(root: string): Promise<PluginRootDiagnostics["packageManifest"]> {
	const filePath = path.join(root, "package.json");
	const parsed = await readJsonBounded(filePath);
	const record =
		parsed.value !== null && typeof parsed.value === "object" ? (parsed.value as Record<string, unknown>) : null;
	const dependencies =
		record !== null && record.dependencies !== null && typeof record.dependencies === "object"
			? Object.keys(record.dependencies as Record<string, unknown>)
			: [];
	return {
		path: filePath,
		exists: parsed.exists,
		parse: parsed.exists ? (parsed.error === undefined ? "ok" : "error") : "missing",
		dependencies,
		...(parsed.error === undefined ? {} : { error: parsed.error }),
	};
}

async function isDirectory(target: string): Promise<boolean> {
	try {
		return (await fs.promises.stat(target)).isDirectory();
	} catch {
		return false;
	}
}

async function collectPluginRoot(
	root: string,
	scope: PluginRootDiagnostics["scope"],
	inventoryDir: string,
	withLockfile: boolean,
): Promise<PluginRootDiagnostics> {
	const exists = await isDirectory(root);
	const inventory = exists ? await collectInventory(inventoryDir) : { entries: [], truncated: false };
	const packageManifest = exists ? await collectPackageManifest(root) : undefined;
	return {
		root,
		scope,
		exists,
		packageManifest: packageManifest ?? {
			path: path.join(root, "package.json"),
			exists: false,
			parse: "missing",
			dependencies: [],
		},
		...(withLockfile ? { lockfile: await collectLockfile(root) } : {}),
		inventory: inventory.entries,
		truncated: inventory.truncated,
	};
}

async function collectLogs(logsDir: string = getLogsDir()): Promise<DiagnosticsReport["logs"]> {
	const files: Array<{ name: string; bytes: number; modifiedAt: string }> = [];
	for (const entry of await readDirOrEmpty(logsDir)) {
		if (!entry.isFile() || !entry.name.endsWith(".log")) continue;
		try {
			const stat = await fs.promises.stat(path.join(logsDir, entry.name));
			files.push({ name: entry.name, bytes: stat.size, modifiedAt: stat.mtime.toISOString() });
		} catch {
			// A log that vanished between listing and stat is not a diagnostic.
		}
	}
	files.sort((a, b) => (a.modifiedAt < b.modifiedAt ? 1 : a.modifiedAt > b.modifiedAt ? -1 : 0));
	const recentErrors: string[] = [];
	const newest = files[0];
	if (newest !== undefined) {
		const filePath = path.join(logsDir, newest.name);
		try {
			const handle = await fs.promises.open(filePath, "r");
			try {
				const start = Math.max(0, newest.bytes - MAX_LOG_TAIL_BYTES);
				const buffer = new Uint8Array(Math.max(0, newest.bytes - start));
				if (buffer.byteLength > 0) await handle.read(buffer, 0, buffer.byteLength, start);
				const lines = new TextDecoder().decode(buffer).split(/\r?\n/);
				if (start > 0) lines.shift();
				for (const line of lines) {
					if (!ERROR_LINE_RE.test(line)) continue;
					recentErrors.push(truncate(line, 300));
				}
			} finally {
				await handle.close();
			}
		} catch {
			// An unreadable log must not make the bundle fail.
		}
	}
	return {
		dir: logsDir,
		files: files.slice(0, MAX_LOG_FILES),
		recentErrors: recentErrors.slice(-MAX_LOG_LINES),
	};
}

async function collectProject(cwd: string): Promise<DiagnosticsReport["project"]> {
	const configDir = path.join(cwd, ".zeta");
	let exists = false;
	try {
		exists = (await fs.promises.stat(configDir)).isDirectory();
	} catch {
		exists = false;
	}
	const overridesPath = path.join(configDir, "plugin-overrides.json");
	const parsed = await readJsonBounded(overridesPath);
	const record =
		parsed.value !== null && typeof parsed.value === "object" ? (parsed.value as Record<string, unknown>) : null;
	if (record === null) {
		return {
			configDir,
			exists,
			overrides: parsed.exists ? "error" : "missing",
			disabledPlugins: [],
			featureOverrides: [],
			settingKeys: [],
			...(parsed.error === undefined ? {} : { error: parsed.error }),
		};
	}
	const disabled = Array.isArray(record.disabled)
		? record.disabled.filter((entry): entry is string => typeof entry === "string")
		: [];
	const featureOverrides =
		record.features !== null && typeof record.features === "object"
			? Object.keys(record.features as Record<string, unknown>)
			: [];
	const settingKeys =
		record.settings !== null && typeof record.settings === "object"
			? Object.entries(record.settings as Record<string, unknown>).map(([plugin, settings]) => ({
					plugin,
					keys:
						settings !== null && typeof settings === "object"
							? Object.keys(settings as Record<string, unknown>)
							: [],
				}))
			: [];
	return { configDir, exists, overrides: "ok", disabledPlugins: disabled, featureOverrides, settingKeys };
}

async function collectDoctor(cwd: string): Promise<{ checks?: DoctorCheck[]; error?: string }> {
	try {
		return { checks: await new PluginManager(cwd).doctor() };
	} catch (error) {
		return { error: errorText(error) };
	}
}

/** Collect the raw (unredacted) diagnostics report. */
export async function collectDiagnostics(options: CollectDiagnosticsOptions): Promise<DiagnosticsReport> {
	const { paths } = options;
	const now = options.now ?? Date.now();
	const safeMode = resolveSafeModeState({
		markerPath: path.join(paths.configRoot, SAFE_MODE_MARKER_FILENAME),
		env: options.env ?? process.env,
		now,
	});
	const projectRoots = (
		await Promise.all(
			projectPluginRootCandidates(paths.cwd, [paths.pluginsDir, path.join(paths.configRoot, "plugins")]).map(
				async root => ((await isDirectory(root)) ? root : undefined),
			),
		)
	).filter((root): root is string => root !== undefined);
	if (projectRoots.length === 0) projectRoots.push(path.join(paths.cwd, ".zeta", "plugins"));

	const [settings, logs, project, userRoot, projectPluginRoots, promotedRoot] = await Promise.all([
		collectSettings(paths.agentDir),
		collectLogs(options.logsDir),
		collectProject(paths.cwd),
		collectPluginRoot(paths.pluginsDir, "user", path.join(paths.pluginsDir, "node_modules"), true),
		Promise.all(projectRoots.map(root => collectPluginRoot(root, "project", path.join(root, "node_modules"), true))),
		collectPluginRoot(path.join(paths.agentDir, "plugins"), "promoted", path.join(paths.agentDir, "plugins"), false),
	]);
	const points = await listRecoveryPoints(paths.recoveryRoot);
	const doctor = options.includeDoctor === false ? {} : await collectDoctor(paths.cwd);

	return {
		kind: "zeta-safe-mode-diagnostics",
		version: 1,
		generatedAt: new Date(now).toISOString(),
		zetaVersion: VERSION,
		runtime: {
			bun: Bun.version,
			platform: process.platform,
			arch: process.arch,
			release: os.release(),
		},
		safeMode: {
			enabled: safeMode.enabled,
			source: safeMode.source,
			readOnly: safeMode.readOnly,
			reason: safeMode.reason,
			createdAt: safeMode.createdAt,
			expiresAt: safeMode.expiresAt,
			expired: safeMode.expired,
			markerPath: path.join(paths.configRoot, SAFE_MODE_MARKER_FILENAME),
			...(safeMode.error === undefined ? {} : { markerError: safeMode.error }),
		},
		paths: {
			configRoot: paths.configRoot,
			agentDir: paths.agentDir,
			pluginsDir: paths.pluginsDir,
			cwd: paths.cwd,
			recoveryRoot: paths.recoveryRoot,
			logsDir: logs.dir,
		},
		settings,
		pluginState: {
			safeModeHidden: safeMode.enabled,
			roots: [userRoot, ...projectPluginRoots, promotedRoot],
			...(doctor.checks === undefined
				? {}
				: {
						doctor: doctor.checks.map(check => ({
							name: check.name,
							status: check.status,
							message: check.message,
						})),
					}),
			...(doctor.error === undefined ? {} : { doctorError: doctor.error }),
		},
		recovery: { root: paths.recoveryRoot, points },
		logs: { dir: logs.dir, files: logs.files, recentErrors: logs.recentErrors },
		project,
	};
}

/** Bundle file set written both loose and inside the archive. */
const BUNDLE_FILE_NAMES = ["diagnostics.json", "repair-notes.md", "bundle-manifest.json"] as const;

function sha256(bytes: Uint8Array): string {
	return new Bun.CryptoHasher("sha256").update(bytes).digest("hex");
}

const encoder = new TextEncoder();

/**
 * Export a redacted diagnostics bundle plus repair notes.
 *
 * The bundle directory contains the JSON report, the Markdown notes that the
 * user can copy to an external agent, a bundle manifest with hashes, and one
 * `tar.gz` of the same three files for attaching to a report.
 */
export async function createDiagnosticsBundle(options: DiagnosticsBundleOptions): Promise<DiagnosticsBundle> {
	const { paths } = options;
	const now = options.now ?? Date.now();
	const home = options.home ?? os.homedir();
	const redactionOptions: RedactionOptions = { home };
	const raw = await collectDiagnostics(options);
	const { value: report, redactions } = redactValue(raw, redactionOptions);

	const parent = options.outDir
		? path.resolve(options.outDir)
		: path.join(paths.recoveryRoot, RECOVERY_BUNDLES_DIR_NAME);
	const { id, dir } = await reserveRecoveryDir(parent, formatRecoveryPointId(now));
	const tarName = `zeta-safe-mode-bundle-${id}.tar.gz`;
	try {
		const notes = renderRepairNotes({
			report,
			redactions,
			tarName,
			bundleFileNames: [...BUNDLE_FILE_NAMES],
		});
		const diagnosticsBytes = encoder.encode(`${JSON.stringify(report, null, 2)}\n`);
		const notesBytes = encoder.encode(notes);
		const manifest = {
			kind: "zeta-safe-mode-diagnostics-bundle",
			version: 1,
			id,
			createdAt: new Date(now).toISOString(),
			zetaVersion: VERSION,
			redactions,
			redactionPolicy: [
				"secret-looking keys lose their values",
				"provider tokens, JWTs, private keys, URL credentials, and query-string secrets are replaced",
				"the home directory is collapsed to ~",
				"auth stores, .env files, session transcripts, and workspace files are never included",
				"plugin code is never imported; plugin settings values are summarized by key name only",
			],
			contents: [
				{ path: "diagnostics.json", bytes: diagnosticsBytes.byteLength, sha256: sha256(diagnosticsBytes) },
				{ path: "repair-notes.md", bytes: notesBytes.byteLength, sha256: sha256(notesBytes) },
			],
		};
		const manifestBytes = encoder.encode(`${JSON.stringify(manifest, null, 2)}\n`);

		const files: Array<{ name: string; bytes: Uint8Array }> = [
			{ name: "diagnostics.json", bytes: diagnosticsBytes },
			{ name: "repair-notes.md", bytes: notesBytes },
			{ name: "bundle-manifest.json", bytes: manifestBytes },
		];
		const archive = writeTar(files.map(file => ({ path: file.name, content: file.bytes, executable: false })));
		const compressed = Bun.gzipSync(archive);

		const diagnosticsPath = path.join(dir, "diagnostics.json");
		const notesPath = path.join(dir, "repair-notes.md");
		const manifestPath = path.join(dir, "bundle-manifest.json");
		const tarPath = path.join(dir, tarName);
		for (const file of files) await writeBytesAtomically(path.join(dir, file.name), file.bytes, 0o600);
		await writeBytesAtomically(tarPath, compressed, 0o600);
		return { id, dir, diagnosticsPath, notesPath, manifestPath, tarPath, notes, redactions, report };
	} catch (error) {
		await fs.promises.rm(dir, { recursive: true, force: true }).catch(() => {});
		throw new RecoveryError(`Could not create the diagnostics bundle: ${errorText(error)}`);
	}
}

export { BUNDLE_FILE_NAMES };
