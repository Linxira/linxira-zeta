/**
 * Manage bundled task agents.
 */

import { Args, Command, Flags, renderCommandHelp } from "@linxiraos/pi-utils/cli";
import { type AgentsAction, type AgentsCommandArgs, runAgentsCommand } from "../cli/agents-cli";
import { agentsHelp as commandHelp } from "../cli/command-help";
import { initTheme } from "../ui/theme/service";

const ACTIONS: AgentsAction[] = ["unpack", "external"];

export default class Agents extends Command {
	static description = commandHelp.description;
	static args = {
		action: Args.string({
			description: "Agents action",
			required: false,
			options: ACTIONS,
		}),
		operation: Args.string({
			description: "External action: list, install, update, or remove",
			required: false,
		}),
		agent: Args.string({
			description: "External agent id (codex, claude, antigravity, omp, pi, deepseek-harness, ...)",
			required: false,
		}),
	};

	static flags = {
		force: Flags.boolean({ char: "f", description: "Overwrite existing agent files" }),
		json: Flags.boolean({ description: "Output JSON" }),
		dir: Flags.string({ description: "Output directory (overrides --user/--project)" }),
		user: Flags.boolean({ description: "Write to ~/.zeta/agent/agents (default)" }),
		project: Flags.boolean({ description: "Write to ./.zeta/agents" }),
		yes: Flags.boolean({ description: "Confirm external-agent install or removal" }),
	};

	static examples = [
		"# Export bundled agents into user config (default)\n  zetacode agents unpack",
		"# Export bundled agents into project config\n  zetacode agents unpack --project",
		"# Overwrite existing local agent files\n  zetacode agents unpack --project --force",
		"# Export into a custom directory\n  zetacode agents unpack --dir ./tmp/agents --json",
		"# List detected and managed external ACP agents\n  zetacode agents external list",
		"# Explicitly install an external ACP agent into Zeta's managed tree\n  zetacode agents external install codex --yes",
		"# Remove only the managed install\n  zetacode agents external remove codex --yes",
	];

	async run(): Promise<void> {
		const { args, flags } = await this.parse(Agents);
		if (!args.action) {
			renderCommandHelp("omp", "agents", Agents);
			return;
		}

		const cmd: AgentsCommandArgs = {
			action: args.action as AgentsAction,
			operation: args.operation,
			agent: args.agent,
			flags: {
				force: flags.force,
				json: flags.json,
				dir: flags.dir,
				user: flags.user,
				project: flags.project,
				yes: flags.yes,
			},
		};

		initTheme();
		await runAgentsCommand(cmd);
	}
}
