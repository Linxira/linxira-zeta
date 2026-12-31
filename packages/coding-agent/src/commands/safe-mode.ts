/**
 * `zetacode safe-mode on|off|status|backup|quarantine|restore|bundle` — manage
 * the global Safe Mode marker and the local recovery store.
 */

import { Args, Command, Flags } from "@linxiraos/pi-utils/cli";
import { safeModeHelp as commandHelp } from "../cli/command-help";
import { runSafeModeCommand } from "../cli/safe-mode-cli";

const ACTIONS = ["on", "off", "status", "backup", "quarantine", "restore", "bundle"] as const;

export default class SafeMode extends Command {
	static description = commandHelp.description;
	static args = {
		action: Args.string({
			description: "Safe Mode action: on, off, status, backup, quarantine, restore, or bundle (default: status)",
			required: false,
			options: ACTIONS,
		}),
		target: Args.string({
			description: "Plugin name (quarantine) or recovery point id (restore; default: latest)",
			required: false,
		}),
	};

	static flags = {
		json: Flags.boolean({ description: "Output machine-readable JSON" }),
		"read-only": Flags.boolean({
			description: "With on: expose only read-only safe tools (read, glob, grep, find)",
		}),
		reason: Flags.string({
			description: "With on, backup, or quarantine: record why the action was taken",
		}),
		expires: Flags.string({
			description: "With on: expiry as a duration (30m, 2h, 7d) or ISO timestamp",
		}),
		list: Flags.boolean({ description: "With restore: list recovery points instead of restoring one" }),
		notes: Flags.boolean({ description: "With bundle: print the repair notes to stdout" }),
		out: Flags.string({ description: "With bundle: directory to place the diagnostics bundle in" }),
	};

	static examples = [
		'# Enable global Safe Mode\n  zetacode safe-mode on --reason "plugin crash"',
		"# Enable read-only Safe Mode\n  zetacode safe-mode on --read-only",
		"# Show current Safe Mode state\n  zetacode safe-mode status --json",
		'# Back up marker, plugin state, and agent settings\n  zetacode safe-mode backup --reason "before repair"',
		"# Move a broken plugin aside without deleting it\n  zetacode safe-mode quarantine broken-plugin",
		"# List points, then restore one\n  zetacode safe-mode restore --list\n  zetacode safe-mode restore 20261231T120000Z",
		"# Export redacted diagnostics and repair notes\n  zetacode safe-mode bundle --notes",
		"# Recover from Safe Mode\n  zetacode safe-mode off",
	];

	async run(): Promise<void> {
		const { args, flags } = await this.parse(SafeMode);
		await runSafeModeCommand({
			action: args.action ?? "status",
			target: args.target,
			json: flags.json,
			readOnly: flags["read-only"],
			reason: flags.reason,
			expires: flags.expires,
			list: flags.list,
			notes: flags.notes,
			out: flags.out,
		});
	}
}
