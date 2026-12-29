/**
 * Graceful-exit summary printed after the fullscreen transcript is flushed to
 * the terminal. It gives the user a readable session card (title, cwd, model,
 * usage) plus the exact resume/attach command, instead of only a bare hint.
 */
import chalk from "@linxiraos/pi-utils/chalk";
import { formatUsdCost } from "./cost-format";

export interface SessionExitSummary {
	readonly title?: string;
	readonly cwd?: string;
	readonly model?: string;
	readonly messages?: number;
	readonly toolCalls?: number;
	readonly tokens?: number;
	readonly cost?: number;
	readonly resumeCommand?: string;
	readonly attachCommand?: string;
}

function compactNumber(value: number): string {
	if (!Number.isFinite(value) || value <= 0) return "0";
	if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(value >= 10_000_000 ? 0 : 1)}M`;
	if (value >= 1_000) return `${(value / 1_000).toFixed(value >= 100_000 ? 0 : 1)}k`;
	return String(Math.round(value));
}

function statsLine(summary: SessionExitSummary): string {
	const parts: string[] = [];
	if (summary.model) parts.push(summary.model);
	if (summary.messages && summary.messages > 0) parts.push(`${summary.messages} messages`);
	if (summary.toolCalls && summary.toolCalls > 0) parts.push(`${summary.toolCalls} tool calls`);
	if (summary.tokens && summary.tokens > 0) parts.push(`${compactNumber(summary.tokens)} tokens`);
	if (summary.cost && summary.cost > 0) {
		const cost = formatUsdCost(summary.cost);
		if (cost) parts.push(cost);
	}
	return parts.join(" · ");
}

/** Format the exit card. Returns a string ending with the resume/attach command. */
export function formatSessionExitSummary(summary: SessionExitSummary): string {
	const lines: string[] = [];
	lines.push(summary.title ? summary.title : "Session ended");
	if (summary.cwd) lines.push(summary.cwd);
	const stats = statsLine(summary);
	if (stats) lines.push(stats);
	if (lines.length === 0) lines.push("Session ended");
	const width = Math.max(48, ...lines.map(line => [...line].length)) + 2;
	const top = `╭${"─".repeat(width)}╮`;
	const bottom = `╰${"─".repeat(width)}╯`;
	const body = lines.map(line => {
		const padding = " ".repeat(Math.max(0, width - [...line].length - 1));
		return `│ ${line}${padding}│`;
	});
	const headerText = "ζ Zeta · session ended";
	const headerPadding = " ".repeat(Math.max(1, width - 2 - [...headerText].length));
	const out: string[] = [
		"",
		chalk.cyan(top),
		`${chalk.cyan("│")} ${chalk.bold("ζ Zeta")} ${chalk.dim("· session ended")}${headerPadding}${chalk.cyan("│")}`,
		...body.map(line => chalk.cyan(line.slice(0, 1)) + line.slice(1)),
		chalk.cyan(bottom),
	];
	const command = summary.attachCommand ?? summary.resumeCommand;
	if (command) {
		const label = summary.attachCommand ? "Attach to this session with" : "Resume this session with";
		out.push("", chalk.dim(label), `${chalk.dim("$")} ${command}`, "");
	} else {
		out.push("");
	}
	return out.join("\n");
}
