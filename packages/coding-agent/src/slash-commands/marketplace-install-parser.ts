const INSTALL_USAGE = "Usage: /marketplace install [--force] [--scope session|user|project] <name@marketplace>";

export interface MarketplaceInstallArgs {
	force: boolean;
	/** `session` (default) owns the install to the live session; `user`/`project` persist it. */
	scope: "session" | "user" | "project";
	installSpec: string;
}

/**
 * Parse the argument string following `/marketplace install`.
 *
 * Returns either the parsed args or an `{ error }` object whose message is
 * suitable for direct display to the user via `ctx.showStatus`.
 *
 * Accepted flags (any order):
 *   --force                 Force-reinstall even if already installed
 *   --scope session|user|project  Installation scope (default: session;
 *                                 `all` is accepted as a synonym for global `user`)
 *
 * Exactly one positional argument is required: `name@marketplace`.
 */
export function parseMarketplaceInstallArgs(rest: string): MarketplaceInstallArgs | { error: string } {
	const tokens = rest.split(/\s+/).filter(Boolean);
	let force = false;
	let scope: "session" | "user" | "project" = "session";
	let installSpec = "";

	for (let i = 0; i < tokens.length; i++) {
		if (tokens[i] === "--force") {
			force = true;
		} else if (tokens[i] === "--scope" && i + 1 < tokens.length && !tokens[i + 1].startsWith("-")) {
			const s = tokens[++i];
			if (s === "session" || s === "user" || s === "project") {
				scope = s;
			} else if (s === "all") {
				scope = "user";
			} else {
				return { error: `Invalid --scope value: "${s}". Must be "session", "user" (or "all"), or "project".` };
			}
		} else if (tokens[i] === "--scope") {
			// --scope with no value, or next token is another flag
			return { error: '--scope requires a value: "session", "user", or "project".' };
		} else if (tokens[i].startsWith("-")) {
			return { error: `Unknown flag: "${tokens[i]}". ${INSTALL_USAGE}` };
		} else {
			if (installSpec) {
				return { error: `Unexpected argument: "${tokens[i]}". ${INSTALL_USAGE}` };
			}
			installSpec = tokens[i];
		}
	}

	if (!installSpec.includes("@")) {
		return { error: INSTALL_USAGE };
	}

	return { force, scope, installSpec };
}

// ── Shared scope+id parser for uninstall / upgrade / enable / disable ───────

export interface PluginScopeArgs {
	pluginId: string;
	scope?: "user" | "project";
}

/**
 * Parse `[--scope user|project] <plugin>` for commands that accept one plugin ID.
 * Scope applies to marketplace installs; npm plugin toggles are global.
 *
 * Returns parsed args or `{ error }` ready for `ctx.showStatus`.
 */
export function parsePluginScopeArgs(rest: string, usageHint: string): PluginScopeArgs | { error: string } {
	const tokens = rest.split(/\s+/).filter(Boolean);
	let scope: "user" | "project" | undefined;
	let pluginId = "";

	for (let i = 0; i < tokens.length; i++) {
		if (tokens[i] === "--scope" && i + 1 < tokens.length && !tokens[i + 1].startsWith("-")) {
			const s = tokens[++i];
			if (s === "user" || s === "project") {
				scope = s;
			} else {
				return { error: `Invalid --scope value: "${s}". Must be "user" or "project".` };
			}
		} else if (tokens[i] === "--scope") {
			return { error: '--scope requires a value: "user" or "project".' };
		} else if (tokens[i].startsWith("-")) {
			return { error: `Unknown flag: "${tokens[i]}". ${usageHint}` };
		} else if (pluginId) {
			return { error: `Unexpected argument: "${tokens[i]}". ${usageHint}` };
		} else {
			pluginId = tokens[i];
		}
	}

	if (!pluginId) {
		return { error: usageHint };
	}

	return { pluginId, scope };
}
