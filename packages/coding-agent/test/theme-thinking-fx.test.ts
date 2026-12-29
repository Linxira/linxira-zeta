import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import * as fs from "node:fs";
import * as path from "node:path";
import { YAML } from "bun";
import { TempDir } from "@linxiraos/pi-utils";
import { bindEffects } from "@linxiraos/zeta/config/registry";
import { SETTINGS_SCHEMA, getUi } from "@linxiraos/zeta/config/settings-schema";
import { Settings } from "@linxiraos/zeta/config/settings";
import { cfgThemeThinkingFx } from "@linxiraos/zeta/modes/settings";
import { AgentStorage } from "@linxiraos/zeta/session/agent-storage";
import {
	currentThinkingFxElement,
	normalizeThinkingFx,
	setThinkingFxElement,
	thinkingFxProp,
} from "@linxiraos/zeta/ui/thinking-fx";
import { beginSettingsTest, restoreSettingsTestState, type SettingsTestState } from "./helpers/settings-test-state";

describe("theme.thinkingFx", () => {
	let tempDir: TempDir;
	let agentDir: string;
	let projectDir: string;
	let settingsState: SettingsTestState | undefined;

	beforeEach(() => {
		settingsState = beginSettingsTest();
		tempDir = TempDir.createSync("@pi-thinking-fx-");
		agentDir = path.join(tempDir.path(), "agent");
		projectDir = path.join(tempDir.path(), "project");
		fs.mkdirSync(agentDir, { recursive: true });
		fs.mkdirSync(projectDir, { recursive: true });
	});

	afterEach(async () => {
		setThinkingFxElement("off");
		AgentStorage.close();
		restoreSettingsTestState(settingsState);
		settingsState = undefined;
		await tempDir.remove();
	});

	it("is an Appearance → Theme setting with an off default and five element options", () => {
		expect(SETTINGS_SCHEMA["theme.thinkingFx"]).toBeDefined();
		expect(cfgThemeThinkingFx.definition.default).toBe("off");
		const ui = getUi("theme.thinkingFx");
		expect(ui?.tab).toBe("appearance");
		expect(ui?.group).toBe("Theme");
		expect(ui?.label).toBe("Thinking Effort Element");
		expect(ui?.description).toContain("Off keeps the standard slider");
		const options = Array.isArray(ui?.options) ? ui.options.map(option => option.value) : [];
		expect(options).toEqual(["off", "earth", "water", "fire", "air", "lightning"]);
	});

	it("persists through config.yml and reloads", async () => {
		const settings = await Settings.init({ cwd: projectDir, agentDir });
		expect(cfgThemeThinkingFx.get(settings)).toBe("off");

		cfgThemeThinkingFx.set(settings, "water");
		await settings.flush();

		const saved = YAML.parse(await Bun.file(path.join(agentDir, "config.yml")).text()) as {
			theme?: { thinkingFx?: string };
		};
		expect(saved.theme?.thinkingFx).toBe("water");

		const reloaded = await Settings.init({ cwd: projectDir, agentDir });
		expect(cfgThemeThinkingFx.get(reloaded)).toBe("water");
	});

	it("drives the reactive TSP prop signal and normalizes unknown values to off", () => {
		const settings = Settings.isolated();
		const release = bindEffects(settings);
		try {
			expect(currentThinkingFxElement()).toBe("off");
			expect(thinkingFxProp()).toBeUndefined();

			cfgThemeThinkingFx.set(settings, "fire");
			expect(currentThinkingFxElement()).toBe("fire");
			expect(thinkingFxProp()).toBe("fire");

			cfgThemeThinkingFx.set(settings, "off");
			expect(thinkingFxProp()).toBeUndefined();
		} finally {
			release();
		}
		expect(normalizeThinkingFx(" LIGHTNING ")).toBe("lightning");
		expect(normalizeThinkingFx("unknown")).toBe("off");
		expect(normalizeThinkingFx(undefined)).toBe("off");
		setThinkingFxElement("earth");
		expect(thinkingFxProp()).toBe("earth");
	});
});
