/**
 * Minimal graceful-exit hint printed after the fullscreen transcript is torn
 * down. The past conversation belongs to the session, not to the terminal
 * scrollback: `tui.exitTranscript` defaults to false, and this card deliberately
 * stays a plain header + optional session title + resume/attach command rather
 * than re-attaching transcript statistics or a heavy box to the user's prompt.
 */
import chalk from "@linxiraos/pi-utils/chalk";

export interface SessionExitSummary {
	readonly title?: string;
	readonly resumeCommand?: string;
	readonly attachCommand?: string;
}

/** Format the exit hint. Returns a string ending with the resume/attach command. */
export function formatSessionExitSummary(summary: SessionExitSummary): string {
	const lines: string[] = ["", `${chalk.bold("ζ Zeta")} ${chalk.dim("· session ended")}`];
	if (summary.title) lines.push(summary.title);
	const command = summary.attachCommand ?? summary.resumeCommand;
	if (command) {
		const label = summary.attachCommand ? "Attach to this session with" : "Resume this session with";
		lines.push("", chalk.dim(label), `${chalk.dim("$")} ${command}`, "");
	} else {
		lines.push("");
	}
	return lines.join("\n");
}
