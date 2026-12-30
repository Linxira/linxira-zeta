import { describe, expect, it } from "bun:test";
import { ReviewCommand } from "../../src/extensibility/custom-commands/bundled/review";
import type { CustomCommandAPI } from "../../src/extensibility/custom-commands/types";
import {
	BUILTIN_SLASH_COMMAND_DEFS,
	BUILTIN_SLASH_COMMAND_RESERVED_NAMES,
	BUILTIN_SLASH_COMMANDS_INTERNAL,
	lookupBuiltinSlashCommand,
} from "../../src/slash-commands/builtin-registry";
import type { SlashCommandRuntime } from "../../src/slash-commands/types";

const SIMPLE_BUILTINS = [
	"settings",
	"model",
	"plan",
	"goal",
	"team",
	"compact",
	"new",
	"resume",
	"fork",
	"tree",
	"branch",
	"history",
	"session",
	"context",
	"todo",
	"copy",
	"commit",
	"usage",
	"login",
	"logout",
	"help",
] as const;

describe("simple slash command tier", () => {
	it("curates the starter builtins while keeping every name reserved and dispatchable", () => {
		for (const name of SIMPLE_BUILTINS) {
			expect(lookupBuiltinSlashCommand(name)?.tier).toBe("simple");
			expect(BUILTIN_SLASH_COMMAND_RESERVED_NAMES.has(name)).toBe(true);
		}
		expect(lookupBuiltinSlashCommand("security")?.tier).toBeUndefined();
		expect(BUILTIN_SLASH_COMMAND_RESERVED_NAMES.has("security")).toBe(true);
		expect(BUILTIN_SLASH_COMMAND_RESERVED_NAMES.has("models")).toBe(true);
		expect(BUILTIN_SLASH_COMMAND_DEFS.find(command => command.name === "help")).toMatchObject({
			name: "help",
			tier: "simple",
		});
		expect(BUILTIN_SLASH_COMMANDS_INTERNAL.some(command => command.name === "review")).toBe(false);
	});

	it("marks the bundled review command simple", () => {
		const review = new ReviewCommand({} as CustomCommandAPI);
		expect(review.tier).toBe("simple");
	});

	it("answers /help with the starter card in text mode", async () => {
		const command = lookupBuiltinSlashCommand("help");
		expect(command?.handle).toBeDefined();
		const output: string[] = [];
		const runtime = {
			output: (text: string) => {
				output.push(text);
			},
		} as unknown as SlashCommandRuntime;
		await command!.handle!({ name: "help", args: "", text: "/help" }, runtime);
		const card = output.join("\n");
		expect(card).toContain("/settings");
		expect(card).toContain("/review");
		expect(card).toContain("/help");
		expect(card).toContain("Interface Mode");
	});
});
