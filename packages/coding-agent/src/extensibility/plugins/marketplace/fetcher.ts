/**
 * Marketplace catalog fetcher.
 *
 * Classifies a source string, resolves it, and loads the catalog.
 */

import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import * as vcs from "@linxiraos/pi-natives/vcs";
import { isEnoent, logger, renameWithRetries } from "@linxiraos/pi-utils";

import {
	isBarePluginSourceName,
	isValidNameSegment,
	nameSegmentCollisionKey,
	type MarketplaceCatalog,
	type MarketplaceSourceType,
} from "./types";

const GIT_CLONE_TIMEOUT_MS = 30 * 60 * 1000;

/** Remove abandoned clone/staging checkouts on a later startup without touching in-flight clones. */
export async function pruneAbandonedMarketplaceClones(cacheDir: string): Promise<void> {
	const entries = await fs.readdir(cacheDir, { withFileTypes: true }).catch(err => {
		if (isEnoent(err)) return [];
		throw err;
	});
	const cutoff = Date.now() - GIT_CLONE_TIMEOUT_MS;
	for (const entry of entries) {
		if (!entry.isDirectory()) continue;
		const match = /^\.tmp-(?:clone|official)-(\d{13})(?:-[\w-]+)?$/.exec(entry.name);
		if (!match || Number(match[1]) > cutoff) continue;
		await fs.rm(path.join(cacheDir, entry.name), { recursive: true, force: true }).catch(() => {});
	}
}

// ── Types ─────────────────────────────────────────────────────────────

export interface FetchResult {
	catalog: MarketplaceCatalog;
	/** For git sources: path to the cloned marketplace directory. */
	clonePath?: string;
}

export interface MarketplaceFetchOptions {
	/** Explicit ref overriding a source `#ref` fragment. */
	ref?: string;
	/** Override the git-clone timeout (tests and bounded UI refreshes). */
	timeoutMs?: number;
}

// ── Source parsing ────────────────────────────────────────────────────

/**
 * Detects Windows-style absolute paths cross-platform:
 *   C:\path, C:/path  → drive-letter + colon + separator
 *   \\server\share    → UNC path
 *
 * Needed because path.isAbsolute("C:\...") returns false on POSIX.
 */
const WIN_ABS_RE = /^[A-Za-z]:[/\\]|^\\\\/;

/**
 * GitHub owner/repo shorthand: lowercase alphanumeric + hyphens/dots, one slash,
 * with an optional `#ref` suffix.
 */
const GITHUB_SHORTHAND_RE = /^([a-z0-9-]+\/[a-z0-9._-]+)(?:#(.+))?$/i;

export interface ParsedMarketplaceSource {
	type: MarketplaceSourceType;
	/** Source without its `#ref` suffix. */
	source: string;
	/** Clone URL for git-like sources. */
	cloneUrl?: string;
	/** Requested branch/tag/commit parsed from `#ref`. */
	ref?: string;
}

/** Validate an optional branch/tag/ref fragment before it reaches git. */
export function normalizeMarketplaceRef(ref: string | undefined): string | undefined {
	if (ref === undefined) return undefined;
	if (ref.length === 0 || ref.trim() !== ref) {
		throw new Error(`Invalid git ref: "${ref}"`);
	}
	if (ref.startsWith("-") || ref.includes("..") || ref.includes("@{")) {
		throw new Error(`Invalid git ref: "${ref}"`);
	}
	// Git check-ref-format forbids whitespace/control characters and these meta characters.
	if (/[\s\x00-\x1f\x7f~^:?*[\\]/.test(ref)) {
		throw new Error(`Invalid git ref: "${ref}"`);
	}
	return ref;
}

/**
 * Parse a marketplace source string into its type, base source, clone URL,
 * and optional `#ref` fragment. Throws on unrecognized formats.
 *
 * Rules are ordered; the first match wins. Protocol/pattern checks (rules 1-3)
 * run before any path.isAbsolute() check so that SCP-style git@ URLs are
 * never misclassified as local paths on Windows.
 */
export function parseMarketplaceSource(source: string): ParsedMarketplaceSource {
	// Rule 1: HTTP(S) URLs — .json suffix → url, everything else → git.
	if (source.startsWith("https://") || source.startsWith("http://")) {
		let url: URL;
		try {
			url = new URL(source);
		} catch {
			// Malformed URL — treat as git and let git report the concrete failure.
			return { type: "git", source, cloneUrl: source };
		}
		const ref = url.hash.length > 1 ? normalizeMarketplaceRef(url.hash.slice(1)) : undefined;
		if (ref) url.hash = "";
		const base = url.toString();
		return url.pathname.endsWith(".json")
			? { type: "url", source: base, ref }
			: { type: "git", source: base, cloneUrl: base, ref };
	}

	// Rule 2: SCP-style SSH git URLs.
	if (source.startsWith("git@")) {
		const hash = source.indexOf("#");
		if (hash > 0) {
			return {
				type: "git",
				source: source.slice(0, hash),
				cloneUrl: source.slice(0, hash),
				ref: normalizeMarketplaceRef(source.slice(hash + 1)),
			};
		}
		return { type: "git", source, cloneUrl: source };
	}
	if (source.startsWith("ssh://")) {
		try {
			const url = new URL(source);
			const ref = url.hash.length > 1 ? normalizeMarketplaceRef(url.hash.slice(1)) : undefined;
			if (ref) url.hash = "";
			const base = url.toString();
			return { type: "git", source: base, cloneUrl: base, ref };
		} catch (err) {
			if (err instanceof Error && err.message.startsWith("Invalid git ref")) throw err;
			return { type: "git", source, cloneUrl: source };
		}
	}

	// Rule 3: GitHub owner/repo shorthand (no protocol, no leading slash), optional #ref.
	const github = GITHUB_SHORTHAND_RE.exec(source);
	if (github) {
		return {
			type: "github",
			source: github[1],
			ref: normalizeMarketplaceRef(github[2]),
		};
	}

	// Rule 4: Explicit relative or home-relative paths.
	if (source.startsWith("./") || source.startsWith("~/")) {
		return { type: "local", source };
	}

	// Rule 5: Absolute paths — POSIX via path.isAbsolute, Windows via regex.
	if (path.isAbsolute(source) || WIN_ABS_RE.test(source)) {
		return { type: "local", source };
	}

	throw new Error(`Unrecognized source format. Did you mean './${source}' (local) or 'owner/repo' (GitHub)?`);
}

/**
 * Classify a marketplace source string into one of the source types.
 *
 * @throws if the source format is unrecognized.
 */
export function classifySource(source: string): MarketplaceSourceType {
	return parseMarketplaceSource(source).type;
}

/** Strip a trailing `#ref` from a source when its format supports refs. */
export function stripMarketplaceSourceRef(source: string): { source: string; ref?: string } {
	try {
		const parsed = parseMarketplaceSource(source);
		return { source: parsed.source, ...(parsed.ref !== undefined ? { ref: parsed.ref } : {}) };
	} catch {
		const hash = source.lastIndexOf("#");
		return hash > 0 ? { source: source.slice(0, hash), ref: source.slice(hash + 1) } : { source };
	}
}

// ── Fetch error hints ─────────────────────────────────────────────────

/** True when a fetch/clone failure looks like a GitHub rate limit or access denial. */
export function isRateLimitError(error: unknown): boolean {
	const message = error instanceof Error ? error.message : String(error);
	return /\b(403|429)\b|rate\s*limit|too many requests|abuse detection|access denied/i.test(message);
}

/** True when a failure looks like missing connectivity or a timeout. */
export function isNetworkError(error: unknown): boolean {
	const message = error instanceof Error ? error.message : String(error);
	return /ENOTFOUND|EAI_AGAIN|ECONNRESET|ECONNREFUSED|ETIMEDOUT|Could not resolve host|temporary failure in name resolution|network is unreachable|fetch failed|timed?\s*out|aborted/i.test(
		message,
	);
}

function rateLimitHint(): string {
	return "GitHub rate limit or access denied; wait and retry, or use a cached catalog / mirror.";
}

function networkHint(): string {
	return "Network appears unavailable; retry when online.";
}

// ── parseMarketplaceCatalog ───────────────────────────────────────────

function assertField(condition: boolean, field: string, filePath: string): asserts condition {
	if (!condition) {
		throw new Error(`Missing or invalid field "${field}" in catalog: ${filePath}`);
	}
}

/**
 * Parse and validate a marketplace.json catalog from raw JSON content.
 *
 * Required fields: name (valid name segment), owner.name, plugins array.
 * Each plugin entry requires name (string) and source (string or object
 * with a "source" field). Extra fields are preserved via spread.
 *
 * @throws on JSON parse failure or missing/invalid required fields.
 */
export function parseMarketplaceCatalog(content: string, filePath: string): MarketplaceCatalog {
	let raw: unknown;
	try {
		raw = JSON.parse(content);
	} catch (err) {
		throw new Error(`Failed to parse marketplace catalog at ${filePath}: ${(err as Error).message}`);
	}

	if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
		throw new Error(`Marketplace catalog at ${filePath} must be a JSON object`);
	}

	const obj = raw as Record<string, unknown>;

	// name: required, must be a valid name segment
	assertField(typeof obj.name === "string" && isValidNameSegment(obj.name), "name", filePath);

	// owner: required object with name string
	assertField(typeof obj.owner === "object" && obj.owner !== null && !Array.isArray(obj.owner), "owner", filePath);
	const owner = obj.owner as Record<string, unknown>;
	assertField(typeof owner.name === "string", "owner.name", filePath);

	// plugins: required array
	assertField(Array.isArray(obj.plugins), "plugins", filePath);

	const metadata = obj.metadata as Record<string, unknown> | undefined;
	const hasPluginRoot = typeof metadata?.pluginRoot === "string" && metadata.pluginRoot.length > 0;

	const plugins = obj.plugins as unknown[];
	const validPlugins: unknown[] = [];
	const pluginNameKeys = new Set<string>();
	for (let i = 0; i < plugins.length; i++) {
		try {
			const entry = plugins[i];
			assertField(typeof entry === "object" && entry !== null && !Array.isArray(entry), `plugins[${i}]`, filePath);
			const p = entry as Record<string, unknown>;
			assertField(typeof p.name === "string" && isValidNameSegment(p.name), `plugins[${i}].name`, filePath);
			// source can be a string path or a typed object (github/url/git-subdir/npm)
			// all typed objects carry a "source" discriminant string field
			assertField(
				typeof p.source === "string" ||
					(typeof p.source === "object" &&
						p.source !== null &&
						!Array.isArray(p.source) &&
						typeof (p.source as Record<string, unknown>).source === "string"),
				`plugins[${i}].source`,
				filePath,
			);
			if (typeof p.source === "string") {
				assertField(
					p.source.startsWith("./") || (hasPluginRoot && isBarePluginSourceName(p.source)),
					`plugins[${i}].source (must start with "./", or be a bare name under metadata.pluginRoot)`,
					filePath,
				);
			}
			// Validate required fields for typed source variants
			if (typeof p.source === "object" && p.source !== null) {
				const src = p.source as Record<string, unknown>;
				const variant = src.source as string;
				if (variant === "github") {
					assertField(typeof src.repo === "string" && src.repo.length > 0, `plugins[${i}].source.repo`, filePath);
				} else if (variant === "url" || variant === "git-subdir") {
					assertField(typeof src.url === "string" && src.url.length > 0, `plugins[${i}].source.url`, filePath);
					if (variant === "git-subdir") {
						assertField(
							typeof src.path === "string" && src.path.length > 0,
							`plugins[${i}].source.path`,
							filePath,
						);
					}
				} else if (variant === "npm") {
					assertField(
						typeof src.package === "string" && src.package.length > 0,
						`plugins[${i}].source.package`,
						filePath,
					);
				} else {
					assertField(false, `plugins[${i}].source.source (unknown variant: "${variant}")`, filePath);
				}
			}
			const pluginNameKey = nameSegmentCollisionKey(p.name);
			assertField(!pluginNameKeys.has(pluginNameKey), `plugins[${i}].name (case-equivalent duplicate)`, filePath);
			pluginNameKeys.add(pluginNameKey);
			validPlugins.push(entry);
		} catch (err) {
			// Warn and skip invalid plugin entries instead of failing the entire catalog.
			// This lets the rest of the marketplace load even if one entry has a bad name/source.
			const name =
				typeof plugins[i] === "object" && plugins[i] !== null
					? ((plugins[i] as Record<string, unknown>).name ?? `[${i}]`)
					: `[${i}]`;
			logger.warn(`Skipping invalid plugin ${name}: ${(err as Error).message}`);
		}
	}
	// Replace the plugins array with only valid entries
	obj.plugins = validPlugins;

	// Extra fields are preserved — cast through unknown for type safety
	return obj as unknown as MarketplaceCatalog;
}

// ── fetchMarketplace ──────────────────────────────────────────────────

/**
 * Catalog paths tried in priority order. Zeta's own `.zeta-plugin/` manifest
 * wins, then the Claude Code-compatible `.claude-plugin/marketplace.json` so
 * existing marketplaces keep loading.
 */
const CATALOG_RELATIVE_PATHS: readonly string[] = [".zeta-plugin/marketplace.json", ".claude-plugin/marketplace.json"];

async function readMarketplaceCatalog(
	root: string,
	options: { relativeDisplayPaths?: boolean } = {},
): Promise<{ catalogPath: string; displayPath: string; content: string }> {
	const tried: string[] = [];
	for (const rel of CATALOG_RELATIVE_PATHS) {
		const catalogPath = path.join(root, ...rel.split("/"));
		const displayPath = options.relativeDisplayPaths ? rel : catalogPath;
		tried.push(displayPath);
		try {
			const content = await Bun.file(catalogPath).text();
			return { catalogPath, displayPath, content };
		} catch (err) {
			if (isEnoent(err)) continue;
			throw err;
		}
	}
	throw new Error(
		`Marketplace catalog not found at ${tried.map(p => `"${p}"`).join(" or ")}. ` +
			`Ensure the directory exists and contains one of: ${CATALOG_RELATIVE_PATHS.join(", ")}.`,
	);
}

/**
 * Expand a `~/...` path to an absolute path using os.homedir().
 * Other paths are returned unchanged.
 */
function expandHome(p: string): string {
	if (p.startsWith("~/")) {
		return path.join(os.homedir(), p.slice(2));
	}
	return p;
}

/**
 * Fetch a marketplace catalog from a source.
 *
 * Dispatches on the source type: local filesystem paths are read directly;
 * GitHub/git sources are cloned with `git`; URL sources are fetched over HTTP.
 *
 * @param source   Source identifier: path, GitHub shorthand, git URL, or HTTP URL.
 * @param cacheDir Cache directory root for non-local sources.
 */
export async function fetchMarketplace(
	source: string,
	cacheDir: string,
	options: MarketplaceFetchOptions = {},
): Promise<FetchResult> {
	const parsed = parseMarketplaceSource(source);
	const ref = normalizeMarketplaceRef(options.ref) ?? parsed.ref;
	const timeoutMs = options.timeoutMs ?? GIT_CLONE_TIMEOUT_MS;

	if (parsed.type === "local") {
		const resolved = path.resolve(expandHome(parsed.source));
		const { catalogPath, content } = await readMarketplaceCatalog(resolved);
		const catalog = parseMarketplaceCatalog(content, catalogPath);
		return { catalog };
	}

	if (parsed.type === "github") {
		const url = `https://github.com/${parsed.source}.git`;
		return cloneAndReadCatalog(url, source, cacheDir, { ref, timeoutMs });
	}

	if (parsed.type === "git") {
		return cloneAndReadCatalog(parsed.cloneUrl ?? parsed.source, source, cacheDir, { ref, timeoutMs });
	}

	// type === "url": direct catalog JSON. A `#ref` fragment never reaches the server.
	const url = parsed.source;
	let response: Response;
	try {
		response = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
	} catch (err) {
		const message = err instanceof Error ? err.message : String(err);
		const hint = isNetworkError(err) ? ` (${networkHint()})` : "";
		throw new Error(`Failed to fetch marketplace catalog from ${url}: ${message}${hint}`, { cause: err });
	}
	if (!response.ok) {
		const hint = response.status === 403 || response.status === 429 ? ` — ${rateLimitHint()}` : "";
		throw new Error(
			`Failed to fetch marketplace catalog from ${url}: HTTP ${response.status} ${response.statusText}${hint}`,
		);
	}
	const text = await response.text();
	const catalog = parseMarketplaceCatalog(text, url);

	return { catalog };
}

// ── cloneAndReadCatalog ───────────────────────────────────────────────

/**
 * Clone a git repository and read its marketplace catalog.
 *
 * Clones to a temporary directory and reads the catalog. The caller is
 * responsible for promoting the clone to its final cache location via
 * `promoteCloneToCache` after any duplicate/drift checks pass.
 */
async function cloneAndReadCatalog(
	url: string,
	source: string,
	cacheDir: string,
	options: { ref?: string; timeoutMs: number },
): Promise<FetchResult> {
	await fs.mkdir(cacheDir, { recursive: true });
	const tmpDir = await fs.mkdtemp(path.join(cacheDir, `.tmp-clone-${Date.now()}-`));

	logger.debug(`[marketplace] cloning ${url}${options.ref ? `#${options.ref}` : ""} → ${tmpDir}`);
	try {
		await vcs.clone(url, tmpDir, {
			...(options.ref ? { refName: options.ref } : {}),
			timeoutMs: options.timeoutMs,
		});
		const { displayPath, content } = await readMarketplaceCatalog(tmpDir, { relativeDisplayPaths: true });
		const catalog = parseMarketplaceCatalog(content, displayPath);
		return { catalog, clonePath: tmpDir };
	} catch (err) {
		await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
		const message = err instanceof Error ? err.message : String(err);
		const hint = isRateLimitError(err) ? ` — ${rateLimitHint()}` : isNetworkError(err) ? ` (${networkHint()})` : "";
		throw new Error(
			`Cloned repository ${url}: ${message}${options.ref ? ` (ref: ${options.ref})` : ""} (source: ${source})${hint}`,
			{ cause: err },
		);
	}
}

/**
 * Promote a temporary clone directory to its final cache location.
 *
 * Callers should invoke this only after duplicate/drift checks pass.
 * Removes any existing directory at the target path before renaming.
 */
export async function promoteCloneToCache(tmpDir: string, cacheDir: string, name: string): Promise<string> {
	const finalDir = path.join(cacheDir, name);
	await fs.rm(finalDir, { recursive: true, force: true });
	// Windows scanners can hold the files of a fresh clone for a few seconds.
	await renameWithRetries(tmpDir, finalDir);
	return finalDir;
}
