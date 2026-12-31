/**
 * Recovery actions for `zetacode safe-mode`.
 *
 * Kept out of `safe-mode-cli.ts` on purpose: `on`/`off`/`status` must stay
 * runnable even when the plugin manager or diagnostics graph is what broke,
 * so this module (which imports doctor/diagnostics) is loaded only when a
 * recovery action is requested. It still never imports plugin code or starts
 * another agent.
 */
import * as path from "node:path";
import { CLI_BIN_NAME } from "@linxiraos/pi-utils";
import { CliUsageError as RunnerUsageError } from "@linxiraos/pi-utils/cli";
import chalk from "@linxiraos/pi-utils/chalk";
import {
	createDiagnosticsBundle,
	createRecoveryPoint,
	quarantinePlugin,
	RecoveryError,
	restoreRecoveryPoint,
} from "../recovery";
import { listRecoveryPoints } from "../recovery/manifest";
import { resolveRecoveryPaths } from "../recovery/paths";
import { CliUsageError } from "./usage-error";
import type { SafeModeCommandArgs } from "./safe-mode-cli";

export interface SafeModeRecoveryContext {
	/** Resolved global marker path; its directory is the default config root. */
	markerPath: string;
	env: Record<string, string | undefined>;
	now: number;
	stdout: (text: string) => void;
}

/**
 * Run one of `backup`, `quarantine`, `restore`, or `bundle`.
 *
 * Expected failures (missing plugin, corrupt point, refused overwrite) become
 * usage errors so the CLI prints the reason without a stack trace; unexpected
 * errors still crash so bugs stay visible.
 */
export async function runSafeModeRecoveryCommand(
	cmd: SafeModeCommandArgs,
	context: SafeModeRecoveryContext,
): Promise<void> {
	try {
		await runRecoveryAction(cmd, context);
	} catch (error) {
		if (error instanceof CliUsageError || error instanceof RunnerUsageError) throw error;
		if (error instanceof RecoveryError) throw new RunnerUsageError(error.message);
		throw error;
	}
}

async function runRecoveryAction(cmd: SafeModeCommandArgs, context: SafeModeRecoveryContext): Promise<void> {
	const { markerPath, env, now, stdout } = context;
	const action = cmd.action;
	const paths = resolveRecoveryPaths({
		configRoot: cmd.configRoot ?? path.dirname(markerPath),
		agentDir: cmd.agentDir,
		pluginsDir: cmd.pluginsDir,
		cwd: cmd.cwd,
		recoveryRoot: cmd.recoveryRoot,
	});

	if (action === "backup") {
		const result = await createRecoveryPoint({
			paths,
			reason: cmd.reason ?? null,
			source: "cli",
			now,
		});
		if (cmd.json) {
			stdout(
				`${JSON.stringify(
					{
						action: "backup",
						created: result.created,
						reason: result.manifest?.reason ?? null,
						noopReason: result.reason ?? null,
						id: result.manifest?.id ?? null,
						path: result.path ?? null,
						files: result.manifest?.files ?? [],
						skipped: result.skipped,
					},
					null,
					2,
				)}\n`,
			);
			return;
		}
		if (!result.created) {
			for (const skip of result.skipped) {
				stdout(chalk.dim(`  skipped ${skip.target}: ${skip.reason}\n`));
			}
			stdout("No restorable Safe Mode, plugin, or agent settings state found; nothing was written.\n");
			return;
		}
		stdout(chalk.green(`Recovery point ${result.manifest?.id} created.\n`));
		stdout(`Path: ${result.path}\n`);
		stdout(`Files: ${result.manifest?.files.length ?? 0}\n`);
		for (const skip of result.skipped) {
			stdout(chalk.dim(`  skipped ${skip.target}: ${skip.reason}\n`));
		}
		stdout(chalk.dim(`Run \`${CLI_BIN_NAME} safe-mode restore ${result.manifest?.id}\` to roll back.\n`));
		return;
	}

	if (action === "quarantine") {
		if (!cmd.target) throw new CliUsageError("safe-mode quarantine requires a plugin name.");
		const result = await quarantinePlugin({
			paths,
			plugin: cmd.target,
			reason: cmd.reason ?? null,
			source: "cli",
			now,
		});
		if (cmd.json) {
			stdout(
				`${JSON.stringify(
					{
						action: "quarantine",
						id: result.manifest.id,
						path: result.path,
						quarantined: result.quarantined,
					},
					null,
					2,
				)}\n`,
			);
			return;
		}
		for (const entry of result.quarantined) {
			stdout(`Quarantined ${entry.name} (${entry.scope}): ${entry.originalPath}\n`);
		}
		stdout(chalk.green(`\nRecovery point ${result.manifest.id} created.\n`));
		stdout(`Path: ${result.path}\n`);
		stdout(chalk.dim(`Run \`${CLI_BIN_NAME} safe-mode restore ${result.manifest.id}\` to move it back.\n`));
		return;
	}

	if (action === "restore") {
		if (cmd.list) {
			const points = await listRecoveryPoints(paths.recoveryRoot);
			if (cmd.json) {
				stdout(`${JSON.stringify({ action: "restore-list", root: paths.recoveryRoot, points }, null, 2)}\n`);
				return;
			}
			if (points.length === 0) {
				stdout(`No recovery points under ${paths.recoveryRoot}.\n`);
				return;
			}
			stdout(`Recovery points under ${paths.recoveryRoot}:\n`);
			for (const point of points) {
				const detail =
					point.kind === "quarantine"
						? `quarantine: ${point.quarantined.join(", ") || "none"}`
						: `${point.files} file(s)`;
				const restored = point.restoredAt ? ` (restored ${point.restoredAt})` : "";
				const reason = point.reason ? `  — ${point.reason}` : "";
				const error = point.error ? `  [${point.error}]` : "";
				stdout(`  ${point.id}  ${point.kind}  ${detail}${restored}${reason}${error}\n`);
			}
			return;
		}
		const result = await restoreRecoveryPoint({
			paths,
			id: cmd.target,
			source: "cli",
			now,
		});
		if (cmd.json) {
			stdout(
				`${JSON.stringify(
					{
						action: "restore",
						id: result.manifest.id,
						path: result.path,
						restoredFiles: result.restoredFiles,
						restoredPlugins: result.restoredPlugins,
						preRestorePoint: result.preRestorePoint ?? null,
					},
					null,
					2,
				)}\n`,
			);
			return;
		}
		stdout(chalk.green(`Restored ${result.manifest.id}.\n`));
		stdout(`Files restored: ${result.restoredFiles}\n`);
		stdout(`Plugins restored: ${result.restoredPlugins}\n`);
		if (result.preRestorePoint) {
			stdout(
				chalk.dim(
					`Pre-restore point: ${result.preRestorePoint} (run \`${CLI_BIN_NAME} safe-mode restore ${result.preRestorePoint}\` to undo).\n`,
				),
			);
		}
		return;
	}

	if (action === "bundle") {
		const bundle = await createDiagnosticsBundle({
			paths,
			outDir: cmd.out,
			env,
			now,
		});
		if (cmd.json) {
			stdout(
				`${JSON.stringify(
					{
						action: "bundle",
						id: bundle.id,
						dir: bundle.dir,
						diagnosticsPath: bundle.diagnosticsPath,
						notesPath: bundle.notesPath,
						manifestPath: bundle.manifestPath,
						tarPath: bundle.tarPath,
						redactions: bundle.redactions,
					},
					null,
					2,
				)}\n`,
			);
			return;
		}
		stdout(chalk.green(`Diagnostics bundle ${bundle.id} written.\n`));
		stdout(`Directory: ${bundle.dir}\n`);
		stdout(`Archive: ${bundle.tarPath}\n`);
		stdout(`Repair notes: ${bundle.notesPath}\n`);
		stdout(`Redacted values: ${bundle.redactions}\n`);
		stdout(
			chalk.dim(
				"No auth files, .env, API keys, session transcripts, or workspace files are included. Review diagnostics.json before sharing.\n",
			),
		);
		if (cmd.notes) {
			stdout("\n");
			stdout(bundle.notes);
		}
		return;
	}

	throw new CliUsageError(`"${String(action)}" is not a recovery action.`);
}
