import { afterAll, describe, expect, it } from "bun:test";
import { settings } from "@linxiraos/zeta/config/settings";
import { getAllSettingDefs } from "@linxiraos/zeta/config/settings-defs";
import { createSettingsHost } from "@linxiraos/zeta/config/settings-ui";
import { cfgUiMode } from "@linxiraos/zeta/zeta-settings";
import { currentTheme, setCurrentTheme } from "@linxiraos/pi-tui/theme/runtime";
import { settingsScreen, setupSettingsWindow } from "../../helpers/settings-window";

const restoreTheme = currentTheme();
afterAll(() => setCurrentTheme(restoreTheme));

describe("settings simple mode", () => {
	const mountSettingsWindow = setupSettingsWindow();

	it("registers ui.mode as a simple appearance setting defaulting to advanced", () => {
		expect(cfgUiMode.get(settings)).toBe("advanced");
		const def = getAllSettingDefs(createSettingsHost().entries).find(candidate => candidate.path === "ui.mode");
		expect(def).toMatchObject({
			type: "submenu",
			schemaType: "enum",
			tier: "simple",
			tab: "appearance",
			group: "General",
			defaultValue: "advanced",
		});
	});

	it("marks curated core settings simple and leaves specialist rows advanced", () => {
		const defs = getAllSettingDefs(createSettingsHost().entries);
		for (const path of [
			"ui.mode",
			"language",
			"theme.dark",
			"composer.shape",
			"defaultThinkingLevel",
			"tools.approvalMode",
			"compaction.enabled",
			"edit.mode",
			"lsp.enabled",
			"bash.enabled",
			"tools.profile",
			"plan.enabled",
			"goal.enabled",
		]) {
			expect(defs.find(candidate => candidate.path === path)?.tier).toBe("simple");
		}
		expect(defs.find(candidate => candidate.path === "security.enabled")?.tier).toBeUndefined();
		expect(defs.find(candidate => candidate.path === "memory.backend")?.tier).toBeUndefined();
	});

	it("hides non-simple tabs and rows, hints at advanced matches, and toggles back live", () => {
		cfgUiMode.set(settings, "simple");
		const term = mountSettingsWindow();
		const simpleScreen = settingsScreen(term);
		expect(simpleScreen).toContain("Appearance");
		expect(simpleScreen).toContain("Interface Mode");
		expect(simpleScreen).toContain("Language");
		expect(simpleScreen).not.toContain("Thinking Effort Element");

		// Advanced-only row: absent from results, with a hint that Advanced has matches.
		term.type("theme.thinkingfx");
		const searched = settingsScreen(term);
		expect(searched).not.toContain("Thinking Effort Element");
		expect(searched).toContain("more in Advanced");

		// Open Interface Mode's menu and pick Advanced.
		term.press("escape");
		term.type("ui.mode");
		term.press("enter");
		term.press("down");
		term.press("enter");
		expect(cfgUiMode.get(settings)).toBe("advanced");
		term.press("escape");
		term.type("memory backend");
		expect(settingsScreen(term)).toContain("Memory Backend");
	});
});
