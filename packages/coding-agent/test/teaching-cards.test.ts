import { beforeAll, describe, expect, test } from "bun:test";
import type { Keybinding } from "../src/config/keybindings/app-keybindings";
import { KeybindingsManager } from "../src/config/keybindings/keybindings";
import { M } from "../src/i18n";
import { en } from "../src/i18n/en";
import { zh } from "../src/i18n/zh";
import { lookupBuiltinSlashCommand } from "../src/slash-commands/builtin-registry";
import type { SlashCommandRuntime } from "../src/slash-commands/types";
import { TEACHING_CHAPTERS, TEACHING_CARD_IDS } from "../src/teaching/card-ids";
import { TEACHING_CARDS, type TeachingTextKey } from "../src/teaching/cards";
import { createInteractiveModeContext } from "./helpers/interactive-mode-context";
import { activeKeyStyle, formatKeyHints } from "../src/ui/keys/hints";
import { initTheme } from "../src/ui/theme/service";
import { expandTipKeys } from "../src/ui/welcome/tips";

const PLACEHOLDER = /\{(key|keys|tap|action):([^}]+)\}/g;

function placeholders(text: string): string[] {
	return [...text.matchAll(PLACEHOLDER)].map(match => match[0]).sort();
}

const ACTION_FALLBACK: Readonly<Record<string, true>> = {
	"tui.input.submit": true,
	"tui.input.newLine": true,
	"app.history.search": true,
	"app.model.cycleForward": true,
	"app.model.selectTemporary": true,
	"app.thinking.cycle": true,
	"app.thinking.toggle": true,
	"app.tools.expand": true,
	"app.tools.toggleVisibility": true,
	"app.interrupt": true,
	"app.agents.hub": true,
};

function expand(text: string, keybindings: KeybindingsManager): string {
	return expandTipKeys(text, {
		...activeKeyStyle(),
		action: action => {
			const binding = action as Keybinding;
			const keys = keybindings.keysFor(binding);
			if (keys.length > 0) return formatKeyHints(keys);
			return ACTION_FALLBACK[action] ? `the ${action} key` : undefined;
		},
	});
}

beforeAll(() => {
	initTheme();
});

describe("teaching card catalogue", () => {
	test("has exactly 12 unique stable ids in chapter order", () => {
		expect(TEACHING_CARD_IDS).toHaveLength(12);
		expect(new Set(TEACHING_CARD_IDS).size).toBe(12);
		expect(TEACHING_CARDS.map(card => card.id)).toEqual([...TEACHING_CARD_IDS]);
		expect(TEACHING_CHAPTERS.flatMap(chapter => chapter.cards)).toEqual([...TEACHING_CARD_IDS]);
	});

	test("every card carries title, body, demo, prerequisites, completion and actions", () => {
		const state = createInteractiveModeContext({
			session: { getAvailableEffortSelectors: () => [], getContextUsage: () => undefined },
		});
		for (const card of TEACHING_CARDS) {
			expect(M[card.title]).not.toBe("");
			expect(M[card.body(state)]).not.toBe("");
			expect(M[card.demo.before]).not.toBe("");
			if (card.demo.after) expect(M[card.demo.after]).not.toBe("");
			expect(typeof card.hardPrereq).toBe("function");
			expect(typeof card.completion).toBe("function");
			expect(card.actions.length).toBeGreaterThan(0);
		}
	});

	test("English and Chinese bodies keep identical placeholder multisets", () => {
		const state = createInteractiveModeContext({
			session: { getAvailableEffortSelectors: () => [], getContextUsage: () => undefined },
		});
		const keys = new Set<TeachingTextKey>();
		for (const card of TEACHING_CARDS) {
			keys.add(card.body(state));
			keys.add(card.demo.before);
			if (card.demo.after) keys.add(card.demo.after);
		}
		// The two variant bodies are not reached by the empty context above.
		keys.add("learnCardModelBodyNoReasoning");
		keys.add("learnCardShellBodyNoPython");
		for (const key of keys) {
			expect(placeholders(zh[key])).toEqual(placeholders(en[key]));
		}
	});

	test("every action placeholder resolves under default and remapped keymaps", () => {
		const state = createInteractiveModeContext({
			session: { getAvailableEffortSelectors: () => [], getContextUsage: () => undefined },
		});
		const remapped = KeybindingsManager.inMemory({
			"app.tools.expand": ["ctrl+k"],
			"app.thinking.cycle": ["ctrl+j"],
			"app.agents.hub": ["ctrl+u"],
		});
		const keys = new Set<TeachingTextKey>();
		for (const card of TEACHING_CARDS) {
			keys.add(card.body(state));
			keys.add("learnCardModelBodyNoReasoning");
			keys.add("learnCardShellBodyNoPython");
		}
		for (const key of keys) {
			for (const keybindings of [KeybindingsManager.inMemory(), remapped]) {
				const rendered = expand(M[key], keybindings);
				expect(rendered).not.toMatch(/\{(action|tap|key|keys):/);
			}
		}
	});

	test("card copy names only the synthetic demo root", () => {
		const state = createInteractiveModeContext({
			session: { getAvailableEffortSelectors: () => [], getContextUsage: () => undefined },
		});
		const text = TEACHING_CARDS.flatMap(card => [
			M[card.title],
			M[card.body(state)],
			M[card.demo.before],
			card.demo.after ? M[card.demo.after] : "",
			...(card.exactCalls?.(state, "0000") ?? []),
		]).join("\n");
		expect(text).not.toMatch(/[A-Za-z]:\\|~\/(?:\.zeta|Documents)|Users[\\/]/);
		expect(text).toContain("local://learn/demo/");
	});

	test("registers /learn as a simple command with the /tour alias and the exact help line", async () => {
		const learn = lookupBuiltinSlashCommand("learn");
		expect(learn).toBeDefined();
		expect(lookupBuiltinSlashCommand("tour")).toBe(learn);
		expect(learn?.tier).toBe("simple");
		expect(learn?.icon).toBe("question");

		const output: string[] = [];
		const help = lookupBuiltinSlashCommand("help");
		await help?.handle?.({ name: "help", args: "", text: "/help" }, {
			output: (text: string) => {
				output.push(text);
			},
		} as unknown as SlashCommandRuntime);
		expect(output.join("\n")).toContain("/learn — Take a short interactive tour of Zeta");
	});
});
