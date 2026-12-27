/**
 * Default official marketplace source.
 *
 * The official catalog is the `zeta-plugins` repository's
 * `.zeta-plugin/marketplace.json` (catalog name `zeta-official`). It is not
 * vendored and no plugin from it is installed implicitly: the catalog is
 * fetched on demand into the normal marketplace cache (with the cached copy
 * serving as the offline fallback).
 *
 * Operators can point at a fork/mirror with
 * `ZETA_OFFICIAL_MARKETPLACE_SOURCE` (any marketplace source: owner/repo,
 * git URL, raw catalog `.json` URL, or a local directory) and pick a branch or
 * tag with `ZETA_OFFICIAL_MARKETPLACE_REF`; `ZETA_OFFICIAL_MARKETPLACE=off`
 * disables the default catalog entirely.
 */

import { isNetworkError, isRateLimitError, stripMarketplaceSourceRef } from "./fetcher";

/** Marketplace name declared by `Linxira/zeta-plugins`'s catalog. */
export const OFFICIAL_MARKETPLACE_NAME = "zeta-official";

/** Repository hosting the official catalog. */
export const OFFICIAL_MARKETPLACE_OWNER = "Linxira";
export const OFFICIAL_MARKETPLACE_REPO = "zeta-plugins";
export const OFFICIAL_MARKETPLACE_SOURCE = `${OFFICIAL_MARKETPLACE_OWNER}/${OFFICIAL_MARKETPLACE_REPO}`;

/** Default branch/ref requested when cloning the official repository. */
export const OFFICIAL_MARKETPLACE_REF = "main";

/** Catalog path read by the fetcher from the cloned repository. */
export const OFFICIAL_MARKETPLACE_CATALOG_PATH = ".zeta-plugin/marketplace.json";

/** Raw catalog URL on the default ref (for diagnostics and mirror setups). */
export function officialMarketplaceRawUrl(ref: string = OFFICIAL_MARKETPLACE_REF): string {
	return `https://raw.githubusercontent.com/${OFFICIAL_MARKETPLACE_OWNER}/${OFFICIAL_MARKETPLACE_REPO}/${ref}/${OFFICIAL_MARKETPLACE_CATALOG_PATH}`;
}

/** Set to `off`/`0`/`false`/`disabled` to hide the default official marketplace. */
export const OFFICIAL_MARKETPLACE_DISABLE_ENV = "ZETA_OFFICIAL_MARKETPLACE";
/** Override the default official source (repository, URL, or local directory). */
export const OFFICIAL_MARKETPLACE_SOURCE_ENV = "ZETA_OFFICIAL_MARKETPLACE_SOURCE";
/** Override the ref cloned from the default official source. */
export const OFFICIAL_MARKETPLACE_REF_ENV = "ZETA_OFFICIAL_MARKETPLACE_REF";

/** How long a cached official catalog is considered fresh. */
export const OFFICIAL_MARKETPLACE_REFRESH_MS = 24 * 60 * 60 * 1000;

/** Bound on an automatic/foreground official catalog fetch. */
export const OFFICIAL_MARKETPLACE_FETCH_TIMEOUT_MS = 60_000;

export interface OfficialMarketplaceOptions {
	/** Explicit enable/disable (overrides the disable env). */
	enabled?: boolean;
	/** Override the source (repo shorthand, git URL, raw catalog URL, or local dir). */
	source?: string;
	/** Override the branch/tag/ref. */
	ref?: string;
	/** Cache freshness window in milliseconds. */
	refreshMs?: number;
	/** Fetch/clone timeout in milliseconds. */
	fetchTimeoutMs?: number;
}

export interface OfficialMarketplaceConfig {
	/** Source without its `#ref` suffix. */
	source: string;
	/** Branch, tag, or commit to fetch. */
	ref: string;
	refreshMs: number;
	fetchTimeoutMs: number;
}

function isDisabledValue(value: string | undefined): boolean {
	if (value === undefined) return false;
	const normalized = value.trim().toLowerCase();
	return (
		normalized === "0" ||
		normalized === "off" ||
		normalized === "false" ||
		normalized === "no" ||
		normalized === "disabled" ||
		normalized === "none"
	);
}

/** Resolve the official marketplace configuration, or null when disabled. */
export function resolveOfficialMarketplaceConfig(
	options?: OfficialMarketplaceOptions | false,
	env: NodeJS.ProcessEnv = process.env,
): OfficialMarketplaceConfig | null {
	if (options === false) return null;
	if (options?.enabled === false) return null;
	if (options?.enabled !== true && isDisabledValue(env[OFFICIAL_MARKETPLACE_DISABLE_ENV])) return null;

	const rawSource = (options?.source ?? env[OFFICIAL_MARKETPLACE_SOURCE_ENV] ?? OFFICIAL_MARKETPLACE_SOURCE).trim();
	if (rawSource.length === 0) return null;
	const { source, ref: embeddedRef } = stripMarketplaceSourceRef(rawSource);
	const explicitRef = (options?.ref ?? env[OFFICIAL_MARKETPLACE_REF_ENV])?.trim();
	const ref = explicitRef && explicitRef.length > 0 ? explicitRef : (embeddedRef ?? OFFICIAL_MARKETPLACE_REF);
	return {
		source,
		ref,
		refreshMs: options?.refreshMs ?? OFFICIAL_MARKETPLACE_REFRESH_MS,
		fetchTimeoutMs: options?.fetchTimeoutMs ?? OFFICIAL_MARKETPLACE_FETCH_TIMEOUT_MS,
	};
}

/** User-facing source string; appends a non-default ref. */
export function officialMarketplaceSourceUri(config: OfficialMarketplaceConfig): string {
	return config.ref && config.ref !== OFFICIAL_MARKETPLACE_REF ? `${config.source}#${config.ref}` : config.source;
}

/** Normalize a GitHub repository reference to lowercase `owner/repo`. */
export function normalizeGitHubRepo(source: string): string | undefined {
	const base = stripMarketplaceSourceRef(source).source.trim().replace(/\/+$/, "");
	const shorthand = /^([a-z0-9-]+)\/([a-z0-9._-]+)$/i.exec(base);
	if (shorthand) return `${shorthand[1]}/${shorthand[2].replace(/\.git$/i, "")}`.toLowerCase();
	const scp = /^git@github\.com:([^/]+)\/([^/]+)$/i.exec(base);
	if (scp) return `${scp[1]}/${scp[2].replace(/\.git$/i, "")}`.toLowerCase();
	try {
		const url = new URL(base);
		if (url.hostname.toLowerCase() !== "github.com" && url.hostname.toLowerCase() !== "www.github.com")
			return undefined;
		const segments = url.pathname.split("/").filter(Boolean);
		if (segments.length < 2) return undefined;
		return `${segments[0]}/${segments[1].replace(/\.git$/i, "")}`.toLowerCase();
	} catch {
		return undefined;
	}
}

/** True when `source` names the same repository (or exact source) as the official config. */
export function isOfficialMarketplaceSource(source: string, config: OfficialMarketplaceConfig): boolean {
	const candidateRepo = normalizeGitHubRepo(source);
	const officialRepo = normalizeGitHubRepo(config.source);
	if (candidateRepo && officialRepo) return candidateRepo === officialRepo;
	return stripMarketplaceSourceRef(source).source.trim() === config.source.trim();
}

/** True when `source` is the built-in default repository (used to reserve the catalog name). */
export function isDefaultOfficialRepositorySource(source: string): boolean {
	return normalizeGitHubRepo(source) === normalizeGitHubRepo(OFFICIAL_MARKETPLACE_SOURCE);
}

/** Clear, actionable error for a failed official fetch with no usable cache. */
export function describeOfficialMarketplaceError(error: unknown, config: OfficialMarketplaceConfig): string {
	const display = officialMarketplaceSourceUri(config);
	const rawMessage = (error instanceof Error ? error.message : String(error)).trim();
	const message = rawMessage.length > 0 ? rawMessage.replace(/\.+$/, "") : "unknown error";
	const hints: string[] = [];
	if (isRateLimitError(error)) {
		hints.push("GitHub rate limit or access denied — wait and retry, or use a cached/mirror source");
	} else if (isNetworkError(error)) {
		hints.push("network appears unavailable — retry when online");
	}
	const hint = hints.length > 0 ? ` (${hints.join("; ")})` : "";
	return (
		`Official marketplace "${OFFICIAL_MARKETPLACE_NAME}" could not be loaded from ${display}: ${message}${hint}. ` +
		`Set ${OFFICIAL_MARKETPLACE_SOURCE_ENV} to use another source or ${OFFICIAL_MARKETPLACE_DISABLE_ENV}=off to disable it.`
	);
}

/** Non-fatal warning when a refresh fails but a previously cached catalog remains usable. */
export function officialMarketplaceFallbackWarning(
	error: unknown,
	config: OfficialMarketplaceConfig,
	updatedAt: string,
): string {
	const display = officialMarketplaceSourceUri(config);
	const rawMessage = (error instanceof Error ? error.message : String(error)).trim();
	const message = rawMessage.length > 0 ? rawMessage.replace(/\.+$/, "") : "unknown error";
	const hint = isRateLimitError(error)
		? " (GitHub rate limit or access denied — retry later)"
		: isNetworkError(error)
			? " (network unavailable)"
			: "";
	return `Official marketplace "${OFFICIAL_MARKETPLACE_NAME}" (${display}) could not be refreshed${hint}; using cached catalog from ${updatedAt}. Reason: ${message}`;
}
