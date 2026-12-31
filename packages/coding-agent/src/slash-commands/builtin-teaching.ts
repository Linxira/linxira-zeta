import { M } from "../i18n";
import { reportTextView } from "../modes/controllers/command-views";
import { isSafeModeActive } from "../safe-mode";
import type { TeachingState } from "../teaching/cards";
import { parseCardArgument, teachingIndexText, unknownCardMessage } from "../teaching/teaching-text";
import { clearSubmittedText } from "./helpers/draft";
import type { ParsedSlashCommand, SlashCommandResult, SlashCommandRuntime, SlashCommandSpec } from "./types";

function headlessState(runtime: SlashCommandRuntime): TeachingState {
	return {
		session: runtime.session,
		viewSession: runtime.session,
		settings: runtime.settings,
		sessionManager: runtime.sessionManager,
		planModeEnabled: false,
		goalModeEnabled: false,
		vibeModeEnabled: false,
		teamModeEnabled: false,
		safeMode: isSafeModeActive(),
	};
}

async function headlessLearn(command: ParsedSlashCommand, runtime: SlashCommandRuntime): Promise<SlashCommandResult> {
	const card = parseCardArgument(command.args);
	if (card === "unknown") {
		await runtime.output(unknownCardMessage(command.args.trim()));
		return { consumed: true };
	}
	await runtime.output(`${teachingIndexText(headlessState(runtime))}\n\n${M.learnHeadlessHint}`);
	return { consumed: true };
}

/**
 * `/learn` (alias `/tour`): the 12-card teaching deck in a local TUI.
 * Headless/ACP/RPC get the plain-text index; attached sessions refuse because
 * the deck is presentation state the backend does not own.
 */
export const BUILTIN_TEACHING_SLASH_COMMAND: SlashCommandSpec = {
	name: "learn",
	aliases: ["tour"],
	tier: "simple",
	icon: "question",
	allowArgs: true,
	description: () => M.cmdLearn,
	handle: headlessLearn,
	handleTui: async (command, runtime) => {
		clearSubmittedText(runtime);
		const { ctx } = runtime;
		const card = parseCardArgument(command.args);
		if (card === "unknown") {
			ctx.showWarning(unknownCardMessage(command.args.trim()));
			return;
		}
		if (ctx.backendAttach !== undefined) {
			ctx.showWarning(M.learnAttachNotice);
			return;
		}
		if (ctx.viewSession.isStreaming) {
			ctx.showWarning(M.learnStreamingNotice);
			return;
		}
		const dialogOpen =
			ctx.composerOwner !== undefined ||
			ctx.hookSelector !== undefined ||
			ctx.hookInput !== undefined ||
			ctx.hookEditor !== undefined ||
			ctx.statusLine.facts().awaitingAnswer === true;
		if (dialogOpen) {
			ctx.showWarning(M.learnDialogNotice);
			return;
		}
		const size = ctx.shell.size();
		if (size.columns < 54 || size.rows < 12) {
			ctx.showCommandReport({
				title: M.learnTitle,
				body: () => reportTextView(`${teachingIndexText(ctx)}\n\n${M.learnNarrowNotice}`),
			});
			return;
		}
		await ctx.showTeachingDeck(card);
	},
};
