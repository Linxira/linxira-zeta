import {
	assertMacroName,
	deleteMacro,
	listMacros,
	loadMacro,
	macroRecordingStatus,
	saveMacro,
	startMacroRecording,
	stopMacroRecording,
} from "../macros";
import type { SlashCommandRuntime, SlashCommandSpec } from "./types";

function usage(): string {
	return [
		"Usage:",
		"  /macro record <name>",
		"  /macro stop",
		"  /macro status",
		"  /macro list",
		"  /macro show <name>",
		"  /macro delete <name>",
	].join("\n");
}

async function handleMacroCommand(runtime: SlashCommandRuntime, args: string): Promise<void> {
	const tokens = args.trim().split(/\s+/).filter(Boolean);
	const subcommand = tokens[0]?.toLowerCase() ?? "";
	const rest = tokens.slice(1);
	if (!subcommand) {
		await runtime.output(usage());
		return;
	}
	try {
		switch (subcommand) {
			case "record": {
				const name = rest[0];
				if (!name) {
					await runtime.output("Usage: /macro record <name>");
					return;
				}
				startMacroRecording(runtime.session, name);
				await runtime.output(
					`Recording operation negotiation draft "${assertMacroName(name)}". Perform the operation, then run /macro stop.`,
				);
				return;
			}
			case "stop": {
				const macro = stopMacroRecording(runtime.session);
				if (!macro) {
					await runtime.output("Not recording an operation negotiation draft.");
					return;
				}
				if (macro.steps.length === 0) {
					await runtime.output(`Draft "${macro.name}" recorded no successful tool calls; nothing was saved.`);
					return;
				}
				const file = await saveMacro(runtime.cwd, macro);
				await runtime.output(
					`Saved operation negotiation draft "${macro.name}" (${macro.steps.length} steps) to ${file}. Read it, simplify the steps, and compose the reusable script tool through plugin_manager or eval kernel-defined tools.`,
				);
				return;
			}
			case "status": {
				const status = macroRecordingStatus(runtime.session);
				await runtime.output(
					status
						? `Recording operation negotiation draft "${status.name}": ${status.steps} step(s) so far (${status.elapsedMs} ms).`
						: "Not recording an operation negotiation draft.",
				);
				return;
			}
			case "list": {
				const macros = await listMacros(runtime.cwd);
				await runtime.output(
					macros.length === 0
						? "No saved operation negotiation drafts."
						: macros
								.map(
									macro =>
										`${macro.name} — ${macro.steps} step(s), created ${macro.createdAt} (${macro.path})`,
								)
								.join("\n"),
				);
				return;
			}
			case "show": {
				const name = rest[0];
				if (!name) {
					await runtime.output("Usage: /macro show <name>");
					return;
				}
				const macro = await loadMacro(runtime.cwd, name);
				const steps = macro.steps
					.map((step, index) => `  ${index + 1}. ${step.tool} (+${step.delayMs} ms) ${JSON.stringify(step.args)}`)
					.join("\n");
				await runtime.output(
					`Operation negotiation draft "${macro.name}" (${macro.steps.length} step(s), created ${macro.createdAt}):\n${steps}`,
				);
				return;
			}
			case "delete": {
				const name = rest[0];
				if (!name) {
					await runtime.output("Usage: /macro delete <name>");
					return;
				}
				const removed = await deleteMacro(runtime.cwd, name);
				await runtime.output(
					removed
						? `Deleted operation negotiation draft "${assertMacroName(name)}".`
						: `Draft "${assertMacroName(name)}" was not found.`,
				);
				return;
			}
			default:
				await runtime.output(`Unknown /macro subcommand "${subcommand}".\n${usage()}`);
		}
	} catch (error) {
		await runtime.output(`Macro command failed: ${error instanceof Error ? error.message : String(error)}`);
	}
}

export const BUILTIN_MACRO_SLASH_COMMAND: SlashCommandSpec = {
	name: "macro",
	description: "Record operation negotiation drafts for the main agent to compose into a reusable script tool",
	inlineHint: "<record|stop|status|list|show|delete> ...",
	allowArgs: true,
	subcommandOptional: true,
	subcommands: [
		{ name: "record", description: "Start recording operation steps as a negotiation draft", usage: "<name>" },
		{ name: "stop", description: "Stop recording and save the draft under .zeta/macros/" },
		{ name: "status", description: "Show the current operation recording state" },
		{ name: "list", description: "List saved operation negotiation drafts" },
		{ name: "show", description: "Show a draft's steps and recorded timings", usage: "<name>" },
		{ name: "delete", description: "Delete a saved draft", usage: "<name>" },
	],
	handle: (command, runtime) => handleMacroCommand(runtime, command.args),
};
