import { afterEach, beforeAll, describe, expect, test, vi } from "bun:test";
import { Effort } from "@linxiraos/pi-ai";
import { M } from "../src/i18n";
import type { InteractiveModeContext } from "../src/modes/types";
import type { TeachingDeckHost } from "../src/modes/view-model/overlays/teaching-deck";
import { TeachingDeckModel } from "../src/modes/view-model/overlays/teaching-deck";
import { doneName } from "../src/teaching/card-ids";
import type { DemoFixtureState } from "../src/teaching/demo-fixtures";
import { TeachingDeck } from "../src/ui/overlays/panels/teaching-deck";
import { mountNode } from "../src/ui/shell/views";
import { initTheme } from "../src/ui/theme/service";
import { hintUsage } from "../src/utils/usage-counter";
import { describeTree } from "@linxiraos/pi-tui/testing/corpus";
import { staticEnvironment } from "@linxiraos/pi-tui/term/paint";
import { currentTheme } from "@linxiraos/pi-tui/theme/runtime";
import { createInteractiveModeContext } from "./helpers/interactive-mode-context";

interface Described {
	readonly k: string;
	readonly p?: Record<string, unknown>;
	readonly c?: readonly Described[];
}

const FIXTURE: DemoFixtureState = { root: "local://learn/demo", status: "ok", tag: "a1b2" };

function key(id: string) {
	return { id, kind: "press" as const, raw: "" };
}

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

function context(): InteractiveModeContext {
	return createInteractiveModeContext({
		session: {
			model: { id: "test", provider: "test" } as never,
			getToolByName: (name: string) =>
				["read", "edit", "bash", "todo", "task"].includes(name) ? ({} as never) : undefined,
			getAvailableEffortSelectors: () => [Effort.High, Effort.Medium],
			getContextUsage: () => undefined,
		},
	});
}

function describeNode(model: TeachingDeckModel, ctx: InteractiveModeContext): Described {
	const mounted = mountNode(() => TeachingDeck({ model, ctx }), "teaching deck");
	disposers.push(mounted.dispose);
	return describeTree(mounted.node, staticEnvironment(currentTheme())) as Described;
}

const disposers: Array<() => void> = [];
afterEach(() => {
	for (const dispose of disposers.splice(0)) dispose();
	vi.restoreAllMocks();
});

beforeAll(() => {
	initTheme();
});

function walk(node: Described, visit: (node: Described) => void): void {
	visit(node);
	for (const child of node.c ?? []) walk(child, visit);
}

function allText(node: Described): string {
	const out: string[] = [];
	walk(node, current => {
		const spans = current.p?.spans;
		if (Array.isArray(spans)) for (const span of spans) if (span && typeof span === "object" && "t" in span) out.push(String(span.t));
		if (typeof current.p?.text === "string") out.push(current.p.text);
	});
	return out.join("\n");
}

function countRole(node: Described, role: string): number {
	let count = 0;
	walk(node, current => {
		if (current.p?.role === role) count++;
	});
	return count;
}

function rowWithBothLabels(node: Described): boolean {
	if (node.k === "row") {
		const text = allText(node);
		if (text.includes(M.learnBefore) && text.includes(M.learnAfter)) return true;
	}
	return (node.c ?? []).some(rowWithBothLabels);
}

describe("teaching deck rendering", () => {
	test("draws four chapters, twelve cards, ready count, recommended marker and text labels", () => {
		const ctx = context();
		hintUsage.record(doneName("start"));
		const model = new TeachingDeckModel(ctx, host(), undefined, FIXTURE);
		const tree = describeNode(model, ctx);
		const text = allText(tree);

		expect(text).toContain(M.learnTitle);
		expect(text).toMatch(/\d+ of 12 ready/);
		for (const chapter of [
			M.learnChapterGetGoing,
			M.learnChapterDoWork,
			M.learnChapterKeepControl,
			M.learnChapterGoFurther,
		]) {
			expect(text).toContain(chapter);
		}
		expect(countRole(tree, "zeta.learn.card")).toBe(12);
		expect(text).toContain("→");
		expect(text).toContain("✓");
		expect(text).toContain(M.learnStatusDone);
		expect(text).toContain("·");
		expect(text).toContain(M.learnStatusLocked);
	});

	test("navigation: arrows, Enter, PgDn, Esc back and close", () => {
		const ctx = context();
		let closed = 0;
		const model = new TeachingDeckModel(ctx, host({ close: () => closed++ }), undefined, FIXTURE);
		const first = model.selected();
		model.key(key("down"));
		expect(model.selected()).toBe(first + 1);
		model.key(key("enter"));
		expect(model.mode()).toBe("card");
		const card = model.card;
		model.key(key("pageDown"));
		expect(model.card).not.toBe(card);
		model.key(key("escape"));
		expect(model.mode()).toBe("index");
		model.key(key("escape"));
		expect(closed).toBe(1);
	});

	test("the action menu opens, shows Mark done/Back, and Back returns to the index", () => {
		const ctx = context();
		const model = new TeachingDeckModel(ctx, host(), "composer", FIXTURE);
		model.key(key("enter"));
		expect(model.mode()).toBe("actions");
		const text = allText(describeNode(model, ctx));
		expect(text).toContain(M.learnActionsTitle);
		expect(text).toContain(M.learnActionMarkDone);
		expect(text).toContain(M.learnActionBack);
		const back = model.actionRows().findIndex(row => row.kind === "back");
		model.actionSelected.set(back);
		model.key(key("enter"));
		expect(model.mode()).toBe("index");
	});

	test("a locked card keeps Show exact available and disables only Try it", () => {
		const ctx = context();
		const model = new TeachingDeckModel(ctx, host(), "board", FIXTURE);
		model.key(key("enter"));
		const rows = model.actionRows();
		expect(rows.find(row => row.kind === "showExact")).toBeDefined();
		expect(rows.find(row => row.actionId === "board")?.disabledReason).toBe(M.learnNeedsBoardTool);
		expect(rows.find(row => row.actionId === "board-page")?.disabledReason).toBeUndefined();
	});

	test("Before and After sit side by side at 92+ columns and stack below", () => {
		const wide = context();
		vi.spyOn(wide.shell, "size").mockReturnValue({ columns: 100, rows: 40 });
		const wideModel = new TeachingDeckModel(wide, host(), "tools", FIXTURE);
		expect(rowWithBothLabels(describeNode(wideModel, wide))).toBe(true);

		const narrow = context();
		vi.spyOn(narrow.shell, "size").mockReturnValue({ columns: 80, rows: 40 });
		const narrowModel = new TeachingDeckModel(narrow, host(), "tools", FIXTURE);
		expect(rowWithBothLabels(describeNode(narrowModel, narrow))).toBe(false);
	});

	test("Try it only calls prefill, never submit", () => {
		const ctx = context();
		const prefill = vi.fn();
		const submit = vi.spyOn(ctx.composer, "submit");
		const model = new TeachingDeckModel(ctx, host({ prefill }), "tools", FIXTURE);
		model.key(key("enter"));
		model.actionSelected.set(0);
		model.key(key("enter"));
		expect(prefill).toHaveBeenCalledWith(
			"Read local://learn/demo/greeting.py and explain what greet does.",
		);
		expect(submit).not.toHaveBeenCalled();
	});
});
