import { describe, expect, test } from "bun:test";
import { Effort } from "@linxiraos/pi-ai";
import { KeybindingsManager } from "../src/config/keybindings/keybindings";
import { CURRENT_SETUP_VERSION } from "../src/config/setup-version";
import { cfgSetupVersion } from "../src/modes/settings";
import { resolveComposerHint } from "../src/modes/view-model/prompt/composer-hints";
import type { TeachingDeckHost } from "../src/modes/view-model/overlays/teaching-deck";
import { TeachingDeckModel } from "../src/modes/view-model/overlays/teaching-deck";
import { autoCredit, teachingCard } from "../src/teaching/cards";
import { doneName, seenName } from "../src/teaching/card-ids";
import type { DemoFixtureState } from "../src/teaching/demo-fixtures";
import { hintUsage } from "../src/utils/usage-counter";
import { createInteractiveModeContext } from "./helpers/interactive-mode-context";

function hintContext(overrides: Record<string, unknown> = {}) {
	return {
		runningAgents: 0,
		focusedOnAgent: false,
		conversationStarted: false,
		setupComplete: true,
		quiet: false,
		resuming: false,
		attached: false,
		safeMode: false,
		keybindings: KeybindingsManager.inMemory(),
		uses: () => 0,
		...overrides,
	};
}

function key(id: string) {
	return { id, kind: "press" as const, raw: "" };
}

const FIXTURE: DemoFixtureState = { root: "local://learn/demo", status: "ok", tag: "a1b2" };

function host(overrides: Partial<TeachingDeckHost> = {}): TeachingDeckHost {
	return {
		close: () => {},
		prefill: () => {},
		insertText: () => {},
		cycleEffort: () => {},
		openAgentHub: () => {},
		resetFixture: async () => FIXTURE,
		...overrides,
	};
}

function context() {
	return createInteractiveModeContext({
		session: {
			model: { id: "test", provider: "test" },
			getToolByName: (name: string) =>
				name === "read" || name === "edit" || name === "bash" ? ({} as never) : undefined,
			getAvailableEffortSelectors: () => [Effort.High, Effort.Medium],
			getContextUsage: () => undefined,
		},
	});
}

describe("composer teaching hint", () => {
	test("offers /learn once in a fresh local TUI after setup", () => {
		expect(resolveComposerHint(hintContext())?.id).toBe("learn");
		expect(resolveComposerHint(hintContext({ uses: () => 1 }))?.id).not.toBe("learn");
	});

	test("stays hidden after the conversation starts or setup is incomplete", () => {
		expect(resolveComposerHint(hintContext({ conversationStarted: true }))).toBeUndefined();
		expect(resolveComposerHint(hintContext({ setupComplete: false }))?.id).not.toBe("learn");
	});

	test.each([
		["quiet", { quiet: true }],
		["resumed", { resuming: true }],
		["attached", { attached: true }],
		["safe mode", { safeMode: true }],
	] as const)("stays hidden on %s startup", (_label, override) => {
		expect(resolveComposerHint(hintContext(override))?.id).not.toBe("learn");
	});
});

describe("teaching progress", () => {
	test("keeps setupVersion at 4 and adds no setup scene", () => {
		expect(CURRENT_SETUP_VERSION).toBe(4);
		expect(cfgSetupVersion.default).toBe(0);
	});

	test("opening the deck records learn once; opening a card records seen once", () => {
		const ctx = context();
		const beforeLearn = hintUsage.get("learn");
		const model = new TeachingDeckModel(ctx, host(), undefined, FIXTURE);
		expect(hintUsage.get("learn")).toBe(beforeLearn === 0 ? 1 : beforeLearn);

		const beforeSeen = hintUsage.get(seenName("start"));
		model.openCard("start");
		model.openCard("start");
		expect(hintUsage.get(seenName("start"))).toBe(beforeSeen + 1);
	});

	test("Mark done records once, disappears from the menu, and is idempotent", () => {
		const ctx = context();
		const model = new TeachingDeckModel(ctx, host(), "composer", FIXTURE);
		model.key(key("enter"));
		expect(model.mode()).toBe("actions");
		const rows = model.actionRows();
		const mark = rows.findIndex(row => row.kind === "markDone");
		expect(mark).toBeGreaterThanOrEqual(0);
		model.actionSelected.set(mark);
		model.key(key("enter"));
		model.key(key("enter"));

		expect(hintUsage.get(doneName("composer"))).toBe(1);
		expect(model.actionRows().some(row => row.kind === "markDone")).toBe(false);
	});

	test("Try it prefills and never sends; a draft asks before replacing", async () => {
		const ctx = context();
		const prefills: string[] = [];
		const model = new TeachingDeckModel(ctx, host({ prefill: text => prefills.push(text) }), "tools", FIXTURE);
		const submit = ctx.composer.submit as unknown as { mock?: { calls: unknown[] } };
		const callsBefore = submit.mock?.calls.length ?? 0;

		model.key(key("enter"));
		model.actionSelected.set(0);
		model.key(key("enter"));
		expect(prefills[0]).toBe("Read local://learn/demo/greeting.py and explain what greet does.");
		expect(ctx.composer.text()).toBe("");
		expect(submit.mock?.calls.length ?? callsBefore).toBe(callsBefore);

		ctx.composer.setText("keep me");
		const second = new TeachingDeckModel(ctx, host({ prefill: text => prefills.push(text) }), "tools", FIXTURE);
		second.key(key("enter"));
		second.actionSelected.set(0);
		second.key(key("enter"));
		expect(second.mode()).toBe("confirm");
		second.key(key("escape"));
		expect(second.mode()).toBe("actions");
		expect(ctx.composer.text()).toBe("keep me");

		second.actionSelected.set(0);
		second.key(key("enter"));
		second.key(key("enter"));
		expect(prefills.at(-1)).toBe("Read local://learn/demo/greeting.py and explain what greet does.");
	});

	test("Try @ inserts at the cursor, Cycle effort and the Agent Hub use their existing paths", () => {
		const ctx = context();
		const inserted: string[] = [];
		let cycles = 0;
		let hubs = 0;
		const model = new TeachingDeckModel(
			ctx,
			host({ insertText: text => inserted.push(text), cycleEffort: () => cycles++, openAgentHub: () => hubs++ }),
			"composer",
			FIXTURE,
		);
		model.key(key("enter"));
		model.actionSelected.set(0);
		model.key(key("enter"));
		expect(inserted).toEqual(["@"]);

		const effort = new TeachingDeckModel(ctx, host({ cycleEffort: () => cycles++ }), "model", FIXTURE);
		effort.key(key("enter"));
		effort.actionSelected.set(0);
		effort.key(key("enter"));
		expect(cycles).toBe(1);

		const agents = new TeachingDeckModel(ctx, host({ openAgentHub: () => hubs++ }), "agents", FIXTURE);
		agents.key(key("enter"));
		agents.actionSelected.set(0);
		agents.key(key("enter"));
		expect(hubs).toBe(1);
	});

	test("locked cards disable only the affected prefill actions", () => {
		const ctx = context();
		const board = teachingCard("board");
		expect(board.hardPrereq(ctx)).toBeTruthy();
		const model = new TeachingDeckModel(ctx, host(), "board", FIXTURE);
		const rows = model.actionRows();
		const page = rows.find(row => row.actionId === "board-page");
		const write = rows.find(row => row.actionId === "board");
		expect(page?.disabledReason).toBeUndefined();
		expect(write?.disabledReason).toBeTruthy();
	});

	test("auto-credits already-used features", () => {
		const ctx = context();
		ctx.viewSession.messages.push({
			role: "assistant",
			content: [{ type: "toolCall", id: "1", name: "edit", arguments: {} }],
		} as never);
		autoCredit(ctx);
		expect(hintUsage.get(doneName("edits"))).toBeGreaterThan(0);
	});
});
