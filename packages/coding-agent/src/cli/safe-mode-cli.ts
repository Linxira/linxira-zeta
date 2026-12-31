/**
 * CLI handlers for `zetacode safe-mode on|off|status|backup|quarantine|restore|bundle`.
 *
 * The command is intentionally dependency-light: it must work even when
 * settings, plugins, or the rest of the runtime are broken, because Safe Mode
 * is the recovery path. `off` always removes the global marker so a broken
 * configuration cannot lock the user into Safe Mode. Recovery actions operate
 * on files only: they never import plugin code and never start another agent.
 */
import * as path from "node:path";
import { CLI_BIN_NAME } from "@linxiraos/pi-utils";
import chalk from "@linxiraos/pi-utils/chalk";
import { listRecoveryPoints } from "../recovery/manifest";
import { resolveRecoveryPaths } from "../recovery/paths";
import {
	clearSafeModeMarker,
	deactivateSafeModeForProcess,
	getSafeModeMarkerPath,
	SAFE_MODE_ENV,
	type SafeModeState,
	resolveSafeModeState,
	writeSafeModeMarker,
} from "../safe-mode";
import { CliUsageError } from "./usage-error";

export type SafeModeAction = "on" | "off" | "status" | "backup" | "quarantine" | "restore" | "bundle";

export interface SafeModeCommandArgs {
	action?: SafeModeAction | string;
	/** Plugin name for `quarantine`, or a recovery point id for `restore`. */
	target?: string;
	json?: boolean;
	readOnly?: boolean;
	reason?: string;
	/** Optional expiry: duration (`30m`, `2h`, `7d`) or ISO timestamp. */
	expires?: string;
	/** With `restore`: list points instead of restoring one. */
	list?: boolean;
	/** With `bundle`: also print the repair notes to stdout. */
	notes?: boolean;
	/** With `bundle`: directory to place the bundle in. */
	out?: string;
	markerPath?: string;
	env?: Record<string, string | undefined>;
	now?: number;
	stdout?: (text: string) => void;
	stderr?: (text: string) => void;
	/** Recovery path overrides (tests and embedding). */
	configRoot?: string;
	agentDir?: string;
	pluginsDir?: string;
	cwd?: string;
	recoveryRoot?: string;
}

const ACTIONS: readonly SafeModeAction[] = ["on", "off", "status", "backup", "quarantine", "restore", "bundle"];
const DURATION_RE = /^(\d+(?:\.\d+)?)([smhd])$/i;

function parseExpiresAt(value: string | undefined, now: number): string | null {
	if (value === undefined) return null;
	const trimmed = value.trim();
	if (!trimmed) throw new CliUsageError("--expires requires a duration or ISO timestamp.");
	const duration = DURATION_RE.exec(trimmed);
	if (duration) {
		const amount = Number(duration[1]);
		const unit = duration[2].toLowerCase();
		const multiplier = unit === "s" ? 1000 : unit === "m" ? 60_000 : unit === "h" ? 3_600_000 : 86_400_000;
		const ms = amount * multiplier;
		if (!Number.isFinite(ms) || ms <= 0) {
			throw new CliUsageError(`Invalid --expires value: ${JSON.stringify(value)}. Expected a positive duration.`);
		}
		return new Date(now + ms).toISOString();
	}
	const parsed = Date.parse(trimmed);
	if (!Number.isFinite(parsed)) {
		throw new CliUsageError(
			`Invalid --expires value: ${JSON.stringify(value)}. Use a duration like 30m, 2h, 7d or an ISO timestamp.`,
		);
	}
	if (parsed <= now) throw new CliUsageError("--expires must be in the future.");
	return new Date(parsed).toISOString();
}

interface StatusRecoverySummary {
	root: string;
	points: Array<{ id: string; kind: string }>;
}

function formatStatus(
	state: SafeModeState,
	env: Record<string, string | undefined>,
	recovery?: StatusRecoverySummary,
): string {
	const lines: string[] = [];
	const heading = state.enabled
		? chalk.green(`Safe Mode: enabled (source: ${state.source})`)
		: chalk.dim("Safe Mode: disabled");
	lines.push(heading);
	lines.push(`  Marker:     ${state.markerPath}${state.marker === null ? " (not present)" : ""}`);
	lines.push(`  Read-only:  ${state.readOnly ? "yes" : "no"}`);
	if (state.reason) lines.push(`  Reason:     ${state.reason}`);
	if (state.createdAt) lines.push(`  Created:    ${state.createdAt}`);
	if (state.expiresAt) {
		lines.push(`  Expires:    ${state.expiresAt}${state.expired ? " (expired)" : ""}`);
	}
	if (state.marker?.enabled === false) lines.push("  Marker enabled: false");
	lines.push(`  Env ${SAFE_MODE_ENV}: ${state.envActive ? `set (${env[SAFE_MODE_ENV] ?? "1"})` : "not set"}`);
	if (state.error) lines.push(chalk.yellow(`  Marker error: ${state.error}`));
	if (recovery && recovery.points.length > 0) {
		const latest = recovery.points[0];
		lines.push(`  Recovery:   ${recovery.points.length} point(s), latest ${latest.id} (${latest.kind})`);
	}
	if (state.enabled) {
		lines.push(
			chalk.dim(
				state.source === "env"
					? `  Unset ${SAFE_MODE_ENV} to leave Safe Mode, or run \`${CLI_BIN_NAME} safe-mode off\` to remove the marker.`
					: `  Run \`${CLI_BIN_NAME} safe-mode off\` to exit Safe Mode.`,
			),
		);
	}
	return `${lines.join("\n")}\n`;
}

export async function runSafeModeCommand(cmd: SafeModeCommandArgs): Promise<void> {
	const action = cmd.action ?? "status";
	if (!ACTIONS.includes(action as SafeModeAction)) {
		throw new CliUsageError(
			`Unknown Safe Mode action "${action}". Use on, off, status, backup, quarantine, restore, or bundle.`,
		);
	}
	const stdout = cmd.stdout ?? ((text: string) => process.stdout.write(text));
	const stderr = cmd.stderr ?? ((text: string) => process.stderr.write(text));
	const markerPath = cmd.markerPath ?? getSafeModeMarkerPath();
	const env = cmd.env ?? process.env;
	const now = cmd.now ?? Date.now();

	if (action === "on") {
		const expiresAt = parseExpiresAt(cmd.expires, now);
		const marker = await writeSafeModeMarker({
			reason: cmd.reason ?? null,
			readOnly: cmd.readOnly === true,
			expiresAt,
			source: "cli",
			markerPath,
			now,
		});
		const state = resolveSafeModeState({ markerPath, env, now });
		if (cmd.json) {
			stdout(`${JSON.stringify({ action: "on", ...state, marker }, null, 2)}\n`);
			return;
		}
		stdout(chalk.green("Safe Mode enabled.\n"));
		stdout(`Marker: ${markerPath}\n`);
		stdout(`Read-only: ${state.readOnly ? "yes" : "no"}\n`);
		if (marker.reason) stdout(`Reason: ${marker.reason}\n`);
		if (marker.expiresAt) stdout(`Expires: ${marker.expiresAt}\n`);
		stdout(chalk.dim(`Run \`${CLI_BIN_NAME} safe-mode off\` to exit Safe Mode.\n`));
		return;
	}

	if (action === "off") {
		deactivateSafeModeForProcess();
		const markerRemoved = await clearSafeModeMarker(markerPath);
		const state = resolveSafeModeState({ markerPath, env, now });
		if (cmd.json) {
			stdout(`${JSON.stringify({ action: "off", markerRemoved, ...state }, null, 2)}\n`);
			return;
		}
		if (markerRemoved) {
			stdout("Safe Mode disabled (global marker removed).\n");
		} else {
			stdout("Safe Mode marker was not present.\n");
		}
		stdout(`Marker: ${markerPath}\n`);
		if (state.enabled) {
			const why =
				state.source === "env"
					? `${SAFE_MODE_ENV} is still set in this environment`
					: state.source === "cli"
						? "--safe-mode is still active for this launch"
						: "another Safe Mode source is still active";
			stderr(
				chalk.yellow(
					`Warning: ${why}; Safe Mode remains enabled.${state.source === "env" ? ` Unset ${SAFE_MODE_ENV} to exit Safe Mode.` : ""}\n`,
				),
			);
		}
		return;
	}

	if (action === "backup" || action === "quarantine" || action === "restore" || action === "bundle") {
		// Marker actions stay independent of the plugin manager and diagnostics
		// graph; recovery actions load that surface only when requested.
		const { runSafeModeRecoveryCommand } = await import("./safe-mode-recovery-cli");
		await runSafeModeRecoveryCommand(cmd, { markerPath, env, now, stdout });
		return;
	}

	const state = resolveSafeModeState({ markerPath, env, now });
	const statusPaths = resolveRecoveryPaths({
		configRoot: cmd.configRoot ?? path.dirname(markerPath),
		agentDir: cmd.agentDir,
		pluginsDir: cmd.pluginsDir,
		cwd: cmd.cwd,
		recoveryRoot: cmd.recoveryRoot,
	});
	const recovery = {
		root: statusPaths.recoveryRoot,
		points: await listRecoveryPoints(statusPaths.recoveryRoot),
	};
	if (cmd.json) {
		stdout(`${JSON.stringify({ ...state, recovery }, null, 2)}\n`);
		return;
	}
	stdout(formatStatus(state, env, recovery));
}
