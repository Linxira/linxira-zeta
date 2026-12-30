import { afterEach, describe, expect, test } from "bun:test";
import { setLanguage } from "../../src/i18n";
import { getAllSettingDefs } from "../../src/config/settings-defs";
import { createSettingsHost } from "../../src/config/settings-ui";
import { BUILTIN_SLASH_COMMANDS_INTERNAL } from "../../src/slash-commands/builtin-registry";
import { resolveCommandDescription } from "../../src/slash-commands/helpers/description";

describe("Zeta builtin surfaces", () => {
	afterEach(() => setLanguage("en"));
	test("registers every Zeta-owned slash command and its lookup is unique", () => {
		const names = BUILTIN_SLASH_COMMANDS_INTERNAL.map(command => command.name);
		for (const name of ["team", "language", "tracking", "ambient", "channels", "2fa"]) {
			expect(names).toContain(name);
		}
		const aliases = BUILTIN_SLASH_COMMANDS_INTERNAL.flatMap(command => [command.name, ...(command.aliases ?? [])]);
		expect(new Set(aliases).size).toBe(aliases.length);
	});

	test("keeps /design as the single command for the OpenDesign bridge and StyleKit", () => {
		const design = BUILTIN_SLASH_COMMANDS_INTERNAL.find(command => command.name === "design");
		expect(design).toBeDefined();
		const stylekit = design?.subcommands?.find(subcommand => subcommand.name === "stylekit");
		expect(stylekit).toBeDefined();
		const names = BUILTIN_SLASH_COMMANDS_INTERNAL.map(command => command.name);
		expect(names).not.toContain("stylekit");
		expect(names).not.toContain("designer");

		setLanguage("en");
		const enDescription = resolveCommandDescription(design!.description, design!.name);
		const enAcpDescription = resolveCommandDescription(design!.acpDescription!, design!.name);
		expect(enDescription).toContain("OpenDesign");
		expect(enDescription).toContain("StyleKit");
		expect(enAcpDescription).toContain("OpenDesign");
		expect(enAcpDescription).toContain("StyleKit");
		expect(resolveCommandDescription(stylekit!.description, "design stylekit")).toContain("StyleKit");

		setLanguage("zh");
		const zhDescription = resolveCommandDescription(design!.description, design!.name);
		const zhAcpDescription = resolveCommandDescription(design!.acpDescription!, design!.name);
		expect(zhDescription).toContain("OpenDesign");
		expect(zhDescription).toContain("StyleKit");
		expect(zhAcpDescription).toContain("OpenDesign");
		expect(zhAcpDescription).toContain("StyleKit");
	});

	test("keeps every builtin description renderable in Chinese", () => {
		setLanguage("zh");
		const names = BUILTIN_SLASH_COMMANDS_INTERNAL.map(command => command.name);
		expect(names.length).toBeGreaterThan(0);
		for (const command of BUILTIN_SLASH_COMMANDS_INTERNAL) {
			expect(() => command.description).not.toThrow();
			for (const subcommand of command.subcommands ?? []) {
				expect(() => subcommand.description).not.toThrow();
			}
		}
	});

	test("keeps the language setting on the Appearance page", () => {
		const entries = createSettingsHost().entries;
		const language = getAllSettingDefs(entries).find(def => def.path === "language");
		expect(language?.tab).toBe("appearance");
		expect(language?.group).toBe("General");
	});
});
