/**
 * `/pages [home|factory|resume|team|rooms|im|models|board|plugins|settings|remote|help|stats]` — open a page target hosted
 * by the Zeta host that owns this profile (Serve, the attached backend, or the
 * standalone page host) in the system browser.
 *
 * IDs and URLs come from the `PAGE_TARGETS` registry, so `/pages`, the CLI and
 * `/trace` resolve the same targets. `/team home` and `/team hub` remain TUI
 * views; this command is the browser surface.
 */
import { isPageName, openPageTarget, PAGE_NAMES, type PageName } from "../cli/pages-cli";
import { M } from "../i18n";
import { clearSubmittedText } from "./helpers/draft";
import { commandConsumed, errorMessage, usage } from "./helpers/parse";
import type { SlashCommandSpec } from "./types";

/** Bare `/pages` opens the Team Home page. */
export const DEFAULT_PAGES_PAGE: PageName = "home";

/** Parse the page argument for `/pages`; invalid names return `undefined`. */
export function parsePagesPage(args: string): PageName | undefined {
	const arg = args.trim().toLowerCase();
	if (arg === "") return DEFAULT_PAGES_PAGE;
	return isPageName(arg) ? arg : undefined;
}

export const BUILTIN_PAGES_SLASH_COMMAND: SlashCommandSpec = {
	name: "pages",
	description: () => M.cmdPages,
	icon: "globe",
	inlineHint: `[${PAGE_NAMES.join("|")}]`,
	allowArgs: true,
	subcommandOptional: true,
	subcommands: [
		{ name: "home", description: () => M.cmdPagesHome },
		{ name: "factory", description: () => M.cmdPagesFactory },
		{ name: "resume", description: () => M.cmdPagesResume },
		{ name: "team", description: () => M.cmdPagesTeam },
		{ name: "rooms", description: () => M.cmdPagesRooms },
		{ name: "im", description: () => M.cmdPagesIm },
		{ name: "models", description: () => M.cmdPagesModels },
		{ name: "board", description: () => M.cmdPagesBoard },
		{ name: "plugins", description: () => M.cmdPagesPlugins },
		{ name: "settings", description: () => M.cmdPagesSettings },
		{ name: "remote", description: () => M.cmdPagesRemote },
		{ name: "help", description: () => M.cmdPagesHelp },
		{ name: "business", description: () => M.cmdPagesBusiness },
		{ name: "stats", description: () => M.cmdPagesStats },
	],
	handle: async (command, runtime) => {
		const page = parsePagesPage(command.args);
		if (!page) return usage(M.pagesUsageFmt.replace("%s", PAGE_NAMES.join("|")), runtime);
		try {
			const result = await openPageTarget(page);
			await runtime.output(M.pagesOpenedFmt.replace("%s", result.url));
			return commandConsumed();
		} catch (error) {
			await runtime.output(errorMessage(error));
			return commandConsumed({ failed: true });
		}
	},
	handleTui: async (command, runtime) => {
		const page = parsePagesPage(command.args);
		if (!page) {
			runtime.ctx.showWarning(M.pagesUsageFmt.replace("%s", PAGE_NAMES.join("|")));
			clearSubmittedText(runtime);
			return;
		}
		try {
			const baseUrl = runtime.ctx.backendAttach?.client.baseUrl;
			const result = await openPageTarget(page, {
				// An attached TUI must open the page on the serve that owns its
				// session; standalone zeta mounts its own in-process host (ADR-0237).
				...(baseUrl ? { baseUrl } : {}),
				ensureLocalHost: baseUrl === undefined && runtime.ctx.runtimeHostStartAllowed === false,
			});
			runtime.ctx.showStatus(M.pagesOpenedFmt.replace("%s", result.url));
		} catch (error) {
			runtime.ctx.showError(errorMessage(error));
		}
		clearSubmittedText(runtime);
	},
};
