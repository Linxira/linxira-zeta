/**
 * Settings owned by the Zeta distribution.
 *
 * Keeping the Zeta-specific keys in a registry domain prevents upstream merges
 * from dropping them while preserving the legacy defaults and settings-panel
 * metadata.
 */
import { effect, register } from "./config/registry";
import { type Settings } from "./config/settings";
import { UI_MODES, type UiMode } from "./config/settings-defs";
import { LANGUAGE_TAGS, setLanguage } from "./i18n";

/** The registry enum follows the catalogue tags so they cannot drift apart. */
const LANGUAGE_VALUES = LANGUAGE_TAGS;

/** Shared interface-density preference: simple shows curated starter surfaces, advanced shows everything. */
export const cfgUiMode = register({
	id: "ui.mode",
	type: "enum",
	values: UI_MODES,
	default: "advanced",
	ui: {
		tab: "appearance",
		group: "General",
		tier: "simple",
		label: "Interface Mode",
		description: "Simple shows starter commands and core settings; Advanced shows every command and setting",
		options: [
			{ value: "simple", label: "Simple", description: "Starter commands and core settings" },
			{ value: "advanced", label: "Advanced", description: "Every command and setting (default)" },
		],
	},
});

/** Effective interface mode; unknown values fall back to advanced. */
export function uiModeOf(settings: Settings): UiMode {
	return cfgUiMode.get(settings) === "simple" ? "simple" : "advanced";
}

/** Language for UI text, generated names and idle recaps. */
export const cfgLanguage = register({
	id: "language",
	type: "enum",
	values: LANGUAGE_VALUES,
	default: "en",
	ui: {
		tab: "appearance",
		group: "General",
		tier: "simple",
		label: "Language",
		description: "Language for UI text, automatic session and task names, and idle recaps",
		options: [
			{ value: "en", label: "English", description: "English UI text (default)" },
			{ value: "zh", label: "中文", description: "Simplified Chinese UI" },
		],
	},
});

/** Apply the effective setting immediately, including writes from the settings panel. */
effect(cfgLanguage, value => {
	setLanguage(value);
});
