/**
 * The foreground handoff to Zeta IDE (`zetaide`), shared by the `/ide` and
 * `/markdown` commands and the auto-open path of pinned answer artifacts.
 *
 * The child inherits the terminal while the Agent TUI is suspended; the
 * caller reports a failed or missing launch. `zetaide` has no `--view-html`
 * CLI flag yet (its HTML preview is reached from the IDE or `--ide`), so HTML
 * answer artifacts open the IDE focused on the file instead of a browser.
 */
import * as fsSync from "node:fs";
import { isFullyQualifiedPath } from "@linxiraos/pi-utils";
import { hostHasInheritableConsole } from "../../eval/py/spawn-options";
import { resolveStdioSpawnCommand } from "../../mcp/transports/stdio";
import { discoverBin } from "../../utils/bin-discovery";

/** What the handoff needs from the interactive mode: the terminal suspend. */
export interface ZetaIdeHandoffHost {
	readonly suspend: <R>(run: () => Promise<R>) => Promise<R>;
}

export interface ZetaIdeUnsupportedResult {
	readonly ok: false;
	readonly reason: "unsupported";
	readonly command: string;
	readonly missing: readonly string[];
	readonly message?: string;
}

/** How a `zetaide` launch ended, without user-facing wording (the caller decides what to report). */
export type ZetaIdeHandoffResult =
	| { readonly ok: true; readonly exitCode: number }
	| ZetaIdeUnsupportedResult
	| {
			readonly ok: false;
			readonly reason: "not-found" | "exit" | "launch";
			readonly exitCode?: number;
			readonly message?: string;
	  };

const IDE_PROBE_TIMEOUT_MS = 3000;
const IDE_HELP_LIMIT = 64 * 1024;
const IDE_HELP_CACHE = new Map<string, { readonly stamp: string; readonly help: string }>();

/** The `zetaide` binary serving this host, or undefined when none is installed. */
export function findZetaIde(): string | undefined {
	return (
		discoverBin(["zetaide"], {
			exists: candidate => isFullyQualifiedPath(candidate) && fsSync.existsSync(candidate),
		}) ?? undefined
	);
}

/** Flags that the `/ide` and `/markdown` handoffs depend on. */
export function requiredZetaIdeFlags(args: readonly string[]): string[] {
	const required: string[] = [];
	let afterSeparator = false;
	for (const arg of args) {
		if (arg === "--") {
			afterSeparator = true;
			continue;
		}
		if (afterSeparator) continue;
		if (arg === "--ide" || arg === "--no-restore") required.push(arg);
		else if (arg === "--view-markdown" || arg.startsWith("--view-markdown=")) required.push("--view-markdown");
	}
	return [...new Set(required)];
}

function helpMentionsFlag(help: string, flag: string): boolean {
	const escaped = flag.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
	return new RegExp(`${escaped}(?![\\w-])`).test(help);
}

async function readZetaIdeHelp(command: string, cwd: string): Promise<string | null> {
	let stamp = "";
	try {
		const stat = fsSync.statSync(command);
		stamp = `${stat.mtimeMs}:${stat.size}`;
	} catch {
		// Let the spawn below report the real failure.
	}
	const cached = IDE_HELP_CACHE.get(command);
	if (cached && stamp && cached.stamp === stamp) return cached.help;
	let proc: { kill(): void } | undefined;
	try {
		const { cmd, windowsVerbatimArguments } = await resolveStdioSpawnCommand(
			{ command, args: ["--help"] },
			{ cwd, env: process.env, platform: process.platform, hostHasInheritableConsole: hostHasInheritableConsole() },
		);
		const spawned = Bun.spawn(cmd, {
			cwd,
			stdin: "ignore",
			stdout: "pipe",
			stderr: "pipe",
			windowsVerbatimArguments,
			// Background probe: it never needs the user's console.
			windowsHide: true,
		});
		proc = spawned;
		let timedOut = false;
		const timer = setTimeout(() => {
			timedOut = true;
			try {
				proc?.kill();
			} catch {
				// Best effort; the exited promise below still settles.
			}
		}, IDE_PROBE_TIMEOUT_MS);
		try {
			const [stdout, stderr] = await Promise.all([
				new Response(spawned.stdout as ReadableStream<Uint8Array>).text(),
				new Response(spawned.stderr as ReadableStream<Uint8Array>).text(),
			]);
			const exitCode = await spawned.exited;
			if (timedOut || exitCode !== 0) return null;
			const help = `${stdout}\n${stderr}`.slice(0, IDE_HELP_LIMIT);
			if (stamp) IDE_HELP_CACHE.set(command, { stamp, help });
			return help;
		} finally {
			clearTimeout(timer);
		}
	} catch {
		try {
			proc?.kill();
		} catch {
			// Ignore cleanup errors.
		}
		return null;
	}
}

/**
 * Probe the resolved `zetaide` for the flags the requested handoff needs.
 * Returns undefined when the binary supports the request (or no known flags
 * are required); otherwise an unsupported result that callers surface before
 * suspending the terminal.
 */
export async function probeZetaIdeCapabilities(
	command: string,
	args: readonly string[],
	cwd: string,
): Promise<ZetaIdeUnsupportedResult | undefined> {
	const required = requiredZetaIdeFlags(args);
	if (required.length === 0) return undefined;
	const help = await readZetaIdeHelp(command, cwd);
	if (!help) {
		return {
			ok: false,
			reason: "unsupported",
			command,
			missing: required,
			message: `Could not read zetaide --help for ${command}`,
		};
	}
	const missing = required.filter(flag => !helpMentionsFlag(help, flag));
	if (missing.length === 0) return undefined;
	return {
		ok: false,
		reason: "unsupported",
		command,
		missing,
		message: `zetaide at ${command} does not support: ${missing.join(", ")}`,
	};
}

/** Run `zetaide` with `args` in the session workspace under the terminal suspend. */
export async function runZetaIdeHandoff(
	host: ZetaIdeHandoffHost,
	args: readonly string[],
	options?: { readonly cwd?: string; readonly command?: string },
): Promise<ZetaIdeHandoffResult> {
	const command = options?.command ?? findZetaIde();
	if (!command) return { ok: false, reason: "not-found" };
	const cwd = options?.cwd ?? process.cwd();
	const unsupported = await probeZetaIdeCapabilities(command, args, cwd);
	if (unsupported) return unsupported;
	try {
		const {
			cmd,
			windowsVerbatimArguments,
			windowsHide: hideConsoleWindow,
		} = await resolveStdioSpawnCommand(
			{ command, args: [...args] },
			{ cwd, env: process.env, platform: process.platform, hostHasInheritableConsole: hostHasInheritableConsole() },
		);
		const exitCode = await host.suspend(
			() =>
				Bun.spawn(cmd, {
					cwd,
					stdin: "inherit",
					stdout: "inherit",
					stderr: "inherit",
					windowsVerbatimArguments,
					// Foreground TUI: share the user's console when one exists; a
					// windowless host must not get a new console window.
					windowsHide: hideConsoleWindow,
				}).exited,
		);
		return exitCode === 0
			? { ok: true, exitCode }
			: { ok: false, reason: "exit", exitCode, message: `zetaide exited with code ${exitCode}` };
	} catch (error) {
		return { ok: false, reason: "launch", message: error instanceof Error ? error.message : String(error) };
	}
}

/**
 * The `zetaide` argv for a workspace answer artifact: Markdown opens in the
 * read-only Markdown viewer (`--view-markdown=<path>`); HTML opens the IDE on
 * the file because no `--view-html` CLI flag exists yet.
 */
export function zetaIdeAnswerArgs(artifact: { readonly path: string; readonly format: "html" | "markdown" }): string[] {
	return artifact.format === "markdown"
		? [`--view-markdown=${artifact.path}`]
		: ["--ide", "--no-restore", "--", artifact.path];
}

/** The TSP host surface the answer handoff needs; Tern advertises `host-ide`. */
export interface ZetaIdeHostBridge {
	feature(name: string): boolean;
	hostCommand?(cmd: string, fields?: Readonly<Record<string, unknown>>): boolean;
}

/**
 * Ask a hosted Terminal to open the artifact in its split IDE (`ide.open`,
 * `mode: "answer"`). True when the host accepted it, so the caller must not
 * suspend the TUI for a local `zetaide` run. Hosts without `host-ide`, or a
 * host that ignores the command, keep the local handoff.
 */
export function requestHostAnswerOpen(
	host: ZetaIdeHostBridge | undefined,
	artifact: { readonly path: string; readonly format: "html" | "markdown" },
): boolean {
	if (!host?.feature("host-ide")) return false;
	return (
		host.hostCommand?.("ide.open", {
			mode: "answer",
			format: artifact.format,
			arg: artifact.path,
		}) ?? false
	);
}
