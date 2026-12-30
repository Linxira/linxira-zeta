/**
 * Agents CLI command handlers.
 *
 * Handles `zetacode agents unpack` for writing bundled agent definitions to disk
 * and `zetacode agents external ...` for explicit third-party ACP agent
 * installation/removal in Zeta's managed tree.
 */
import * as fs from "node:fs/promises";
import * as path from "node:path";
import { getAgentDir, getProjectDir, isEnoent } from "@linxiraos/pi-utils";
import chalk from "@linxiraos/pi-utils/chalk";
import { YAML } from "bun";
import { installExternalAgent, listExternalAgents, removeExternalAgent } from "../external-agents/install";
import { loadBundledAgents } from "../task/agents";
import type { AgentDefinition } from "../task/types";
import { currentTheme } from "@linxiraos/pi-tui/theme/runtime";

export type AgentsAction = "unpack" | "external";
export type ExternalAgentsAction = "list" | "install" | "update" | "remove";

export interface AgentsCommandArgs {
	action: AgentsAction;
	operation?: string;
	agent?: string;
	flags: {
		force?: boolean;
		json?: boolean;
		dir?: string;
		user?: boolean;
		project?: boolean;
		yes?: boolean;
	};
}

interface UnpackResult {
	targetDir: string;
	total: number;
	written: string[];
	skipped: string[];
}

function writeStdout(line: string): void {
	process.stdout.write(`${line}\n`);
}

function resolveTargetDir(flags: AgentsCommandArgs["flags"]): string {
	if (flags.dir && flags.dir.trim().length > 0) {
		return path.resolve(getProjectDir(), flags.dir.trim());
	}

	if (flags.user && flags.project) {
		throw new Error("Choose either --user or --project, not both.");
	}

	if (flags.project) {
		return path.resolve(getProjectDir(), ".zeta", "agents");
	}

	return path.join(getAgentDir(), "agents");
}

function toFrontmatter(agent: AgentDefinition): Record<string, unknown> {
	const frontmatter: Record<string, unknown> = {
		name: agent.name,
		description: agent.description,
	};

	if (agent.tools !== undefined) frontmatter.tools = agent.tools;
	if (agent.spawns !== undefined) frontmatter.spawns = agent.spawns;
	if (agent.model && agent.model.length > 0) frontmatter.model = agent.model;
	if (agent.thinkingLevel) frontmatter.thinkingLevel = agent.thinkingLevel;
	if (agent.output !== undefined) frontmatter.output = agent.output;
	if (agent.blocking) frontmatter.blocking = true;
	if (agent.structured) frontmatter.structured = true;

	return frontmatter;
}

function serializeAgent(agent: AgentDefinition): string {
	const frontmatter = YAML.stringify(toFrontmatter(agent), null, 2).trimEnd();
	const body = agent.systemPrompt.trim();
	return `---\n${frontmatter}\n---\n\n${body}\n`;
}

async function unpackBundledAgents(flags: AgentsCommandArgs["flags"]): Promise<UnpackResult> {
	const targetDir = resolveTargetDir(flags);
	await fs.mkdir(targetDir, { recursive: true });

	const bundledAgents = [...loadBundledAgents()].sort((a, b) => a.name.localeCompare(b.name));
	const written: string[] = [];
	const skipped: string[] = [];

	for (const agent of bundledAgents) {
		const filePath = path.join(targetDir, `${agent.name}.md`);
		if (!flags.force) {
			try {
				await fs.stat(filePath);
				skipped.push(filePath);
				continue;
			} catch (error) {
				if (!isEnoent(error)) throw error;
			}
		}

		await Bun.write(filePath, serializeAgent(agent));
		written.push(filePath);
	}

	return {
		targetDir,
		total: bundledAgents.length,
		written,
		skipped,
	};
}

export async function runAgentsCommand(cmd: AgentsCommandArgs): Promise<void> {
	if (cmd.action === "external") {
		await runExternalAgentsCommand(cmd);
		return;
	}
	switch (cmd.action) {
		case "unpack": {
			const result = await unpackBundledAgents(cmd.flags);
			if (cmd.flags.json) {
				writeStdout(JSON.stringify(result, null, 2));
				return;
			}

			writeStdout(chalk.bold(`Bundled agents: ${result.total}`));
			writeStdout(chalk.dim(`Target directory: ${result.targetDir}`));
			writeStdout(
				chalk.green(`${currentTheme().symbols.symbol("status.success")} Written: ${result.written.length}`),
			);
			if (result.skipped.length > 0) {
				writeStdout(
					chalk.yellow(
						`${currentTheme().symbols.symbol("status.warning")} Skipped existing: ${result.skipped.length} (use --force to overwrite)`,
					),
				);
			}

			for (const filePath of result.written) {
				writeStdout(chalk.dim(`  + ${filePath}`));
			}
			for (const filePath of result.skipped) {
				writeStdout(chalk.dim(`  = ${filePath}`));
			}
			return;
		}
	}
}

const EXTERNAL_ACTIONS: readonly ExternalAgentsAction[] = ["list", "install", "update", "remove"];

export async function runExternalAgentsCommand(cmd: AgentsCommandArgs): Promise<void> {
	const operation = (cmd.operation ?? "list").trim().toLowerCase();
	if (!EXTERNAL_ACTIONS.includes(operation as ExternalAgentsAction)) {
		throw new Error(`Unknown external action "${operation}". Use list, install, update, or remove.`);
	}
	if (operation === "list") {
		const rows = listExternalAgents();
		if (cmd.flags.json) {
			writeStdout(JSON.stringify(rows, null, 2));
			return;
		}
		for (const row of rows) {
			const state = row.installed ? `installed (${row.source ?? "detected"})` : "not installed";
			const batch = row.firstBatch ? " [first-batch]" : "";
			writeStdout(`${row.id}${batch} — ${row.name}: ${state}`);
			if (row.installed && row.acpCommand) writeStdout(chalk.dim(`  ${row.acpCommand}`));
			if (!row.installed && row.hint) writeStdout(chalk.dim(`  ${row.hint}`));
		}
		return;
	}
	const agentId = cmd.agent?.trim();
	if (!agentId) {
		throw new Error(`Missing agent id. Usage: zetacode agents external ${operation} <agent-id> --yes`);
	}
	if (operation === "remove") {
		const result = await removeExternalAgent({ agentId, confirm: cmd.flags.yes === true });
		if (cmd.flags.json) {
			writeStdout(JSON.stringify(result, null, 2));
			return;
		}
		if (result.status === "absent") {
			writeStdout(chalk.dim(`${agentId}: no managed installation at ${result.path}`));
		} else {
			writeStdout(chalk.green(`${agentId}: removed managed installation (${result.path})`));
		}
		return;
	}
	const result = await installExternalAgent({ agentId, confirm: cmd.flags.yes === true });
	if (cmd.flags.json) {
		writeStdout(JSON.stringify(result, null, 2));
		return;
	}
	if (result.status === "manual") {
		writeStdout(chalk.yellow(`${agentId}: official installer required`));
		writeStdout(result.hint);
		return;
	}
	writeStdout(chalk.green(`${agentId}: installed into ${result.path}`));
	writeStdout(chalk.dim(`  binary: ${result.binaryPath}`));
}
