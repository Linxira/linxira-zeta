/**
 * `zetacode safe-mode on|off|status` — manage the global Safe Mode marker.
 */

import { Args, Command, Flags } from "@linxiraos/pi-utils/cli";
import { safeModeHelp as commandHelp } from "../cli/command-help";
import { runSafeModeCommand } from "../cli/safe-mode-cli";

const ACTIONS = ["on", "off", "status"] as const;

export default class SafeMode extends Command {
	static description = commandHelp.description;
	static args = {
		action: Args.string({
			description: "Safe Mode action: on, off, or status (default: status)",
			required: false,
			options: ACTIONS,
		}),
	};

	static flags = {
		json: Flags.boolean({ description: "Output machine-readable JSON" }),
		"read-only": Flags.boolean({
			description: "With on: expose only read-only safe tools (read, glob, grep, find)",
		}),
		reason: Flags.string({
			description: "With on: record why Safe Mode was enabled",
		}),
		expires: Flags.string({
			description: "With on: expiry as a duration (30m, 2h, 7d) or ISO timestamp",
		}),
	};

	static examples = [
		'# Enable global Safe Mode\n  zetacode safe-mode on --reason "plugin crash"',
		"# Enable read-only Safe Mode\n  zetacode safe-mode on --read-only",
		"# Show current Safe Mode state\n  zetacode safe-mode status --json",
		"# Recover from Safe Mode\n  zetacode safe-mode off",
	];

	async run(): Promise<void> {
		const { args, flags } = await this.parse(SafeMode);
		await runSafeModeCommand({
			action: args.action ?? "status",
			json: flags.json,
			readOnly: flags["read-only"],
			reason: flags.reason,
			expires: flags.expires,
		});
	}
}
