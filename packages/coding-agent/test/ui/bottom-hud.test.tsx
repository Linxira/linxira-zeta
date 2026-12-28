/** @jsxImportSource @linxiraos/pi-tui */
/**
 * The closed sidebar's bottom HUD (ADR-0207 D7): the plan and the running
 * agents in one composite slot. The default `stacked` layout puts the plan
 * above the agents; `split` places the halves 50/50 with a one-cell gap and
 * falls back to stacked under 60 columns. Under 40 columns only the headers
 * draw. The plan's bounded stage window is visible without hover, and `/todo
 * expand` opens every stage and task.
 *
 * The last case is the regression: with the rail configured but collapsed,
 * both halves must be on screen (the old `#railShown()` gate hid the agents).
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
	type Accessor,
	createRoot,
	resolveChildren,
	setNativeRenderingForTest,
	signal,
	type UiNode,
} from "@linxiraos/pi-tui";
import { type Block, paintNode, staticEnvironment } from "@linxiraos/pi-tui/term/paint";
import { stripEscapes } from "@linxiraos/pi-tui/text/ansi";
import { CONSERVATIVE_EMOJI } from "@linxiraos/pi-tui/theme/contract";
import { loadThemeSync } from "@linxiraos/pi-tui/theme/loader";
import { resetSettingsForTest, settings, Settings } from "../../src/config/settings";
import { ZH_OPTION_TEXTS, ZH_SETTING_TEXTS } from "../../src/config/settings-zh";
import { SidebarComponent } from "../../src/modes/components/sidebar";
import { cfgTuiHudLayout } from "../../src/modes/settings";
import type { StatusLineSettings } from "../../src/modes/view-model/status-line/types";
import type { TodoPhase } from "../../src/tools/details/todo";
import { BottomHud, type BottomHudLayout, SubagentHudModel, type SubagentEntry, TodoHudModel } from "../../src/ui/dock";
import { initTheme } from "../../src/ui/theme/service";
import { createModeTerminal, type ModeTerminal } from "../helpers/mode-terminal";
import { corpusStatusFacts } from "./status/fixture";

const PHASES: readonly TodoPhase[] = [
	{
		name: "Investigate",
		tasks: [
			{ content: "Read greet.ts", status: "completed" },
			{ content: "List callers", status: "in_progress" },
			{ content: "Trace the call", status: "pending" },
		],
	},
	{
		name: "Change",
		tasks: [{ content: "Rename it", status: "pending" }],
	},
];

const AGENTS: readonly SubagentEntry[] = [
	{ id: "Alpha", displayId: "Alpha", description: "Read the parser" },
	{ id: "Beta", displayId: "Beta", description: "Run the tests" },
];

const env = staticEnvironment(loadThemeSync("dark"));

/** The HUD's nodes at `width`, plus plain rows. */
function paint(
	width: number,
	todo = todoModel(),
	agents = agentsModel(),
	layout: Accessor<BottomHudLayout> | BottomHudLayout = "stacked",
): { root: UiNode; block: Block; rows: string[] } {
	return createRoot(dispose => {
		try {
			const root = resolveChildren(<BottomHud todo={todo} agents={agents} layout={layout} />)()[0]!;
			const block = paintNode(env, root, width);
			return { root, block, rows: block.rows.map(row => stripEscapes(row)) };
		} finally {
			dispose();
		}
	});
}

function todoModel(): TodoHudModel {
	const model = new TodoHudModel();
	model.phases.set(PHASES);
	return model;
}

function agentsModel(): SubagentHudModel {
	const model = new SubagentHudModel();
	model.entries.set(AGENTS);
	return model;
}

/** The TODO half's node below the composite root. */
function todoHalf(root: UiNode): UiNode {
	const half = root.children().find(node => node.props().role === "zeta.hud.bottom.todo");
	if (!half) throw new Error("no TODO half");
	return half;
}

/** One agent row node by display id. */
function findAgent(root: UiNode, displayId: string): UiNode {
	const found: UiNode[] = [];
	const walk = (node: UiNode): void => {
		const props = node.props();
		if (node.kind === "agent" && "name" in props && props.name === displayId) found.push(node);
		for (const child of node.children()) walk(child);
	};
	walk(root);
	if (found.length !== 1) throw new Error(`expected one agent ${displayId}, got ${found.length}`);
	return found[0]!;
}

let term: ModeTerminal | undefined;

beforeEach(() => {
	setNativeRenderingForTest(false);
	initTheme({
		dark: "dark",
		light: "light",
		capabilities: {
			truecolor: true,
			colors: 16_777_216,
			dark: true,
			emoji: CONSERVATIVE_EMOJI,
			styledUnderlines: false,
		},
	});
});

afterEach(async () => {
	if (term) {
		await term.frame.shell.stop().catch(() => undefined);
		term.dispose();
		term = undefined;
	}
	resetSettingsForTest();
	env.setHover(null);
});

describe("bottom HUD", () => {
	test("defaults to stacked and shows the bounded TODO window without hover", () => {
		const { rows, block } = paint(80);
		const text = rows.join("\n");
		expect(text).toContain("TODO");
		expect(text).toContain("Investigate");
		expect(text).toContain("Read greet.ts");
		expect(text).toContain("List callers");
		expect(text).toContain("Trace the call");
		expect(text).toContain("Change");
		expect(text).not.toContain("Rename it");
		expect(text).toContain("Subagents");
		expect(text).toContain("Alpha");
		expect(text).toContain("Beta");

		const todoRow = rows.findIndex(row => row.includes("TODO"));
		const agentsRow = rows.findIndex(row => row.includes("Subagents"));
		expect(todoRow).toBeGreaterThanOrEqual(0);
		expect(agentsRow).toBeGreaterThan(todoRow);
		expect(rows.slice(todoRow + 1, agentsRow).some(row => row.trim() === "")).toBe(true);
		expect(rows.some(row => row.includes("TODO") && row.includes("Subagents"))).toBe(false);

		const acts = new Set(block.hits?.map(hit => hit.act));
		expect(acts.has("agents.hub.open")).toBe(true);
		expect(acts.has("agents.agent.open:Alpha")).toBe(true);
		expect(acts.has("agents.agent.open:Beta")).toBe(true);
		expect(acts.has("hud.bottom.todo.toggle")).toBe(false);
	});

	test("splits 50/50 with a one-cell gap when layout is split", () => {
		const { rows, block } = paint(80, todoModel(), agentsModel(), "split");
		const header = rows[0]!;
		expect(header.indexOf("TODO")).toBe(1);
		expect(header.indexOf("Subagents")).toBe(41);
		expect(header).toContain("List callers");
		expect(header).toContain("2 running");
		expect(rows.join("\n")).toContain("Trace the call");
		expect(rows.join("\n")).toContain("Alpha");
		const acts = new Set(block.hits?.map(hit => hit.act));
		expect(acts.has("agents.hub.open")).toBe(true);
		expect(acts.has("agents.agent.open:Alpha")).toBe(true);
		expect(acts.has("agents.agent.open:Beta")).toBe(true);
	});

	test("stacks the halves under 60 columns even with layout split", () => {
		const { rows } = paint(55, todoModel(), agentsModel(), "split");
		expect(rows[0]).toContain("TODO");
		expect(rows[0]).not.toContain("Subagents");
		const agentsRow = rows.findIndex(row => row.includes("Subagents"));
		expect(agentsRow).toBeGreaterThan(0);
		expect(rows.slice(1, agentsRow).some(row => row.trim() === "")).toBe(true);
		expect(rows.join("\n")).toContain("Trace the call");
	});

	test("draws only the headers under 40 columns", () => {
		for (const layout of ["stacked", "split"] as const) {
			const { rows } = paint(39, todoModel(), agentsModel(), layout);
			expect(rows).toHaveLength(3);
			expect(rows[0]).toContain("TODO");
			expect(rows[2]).toContain("Subagents");
			const text = rows.join("\n");
			expect(text).not.toContain("Trace the call");
			expect(text).not.toContain("Read greet.ts");
			expect(text).not.toContain("Alpha");
		}
	});

	test("bands a hovered agent row and keeps every hit", () => {
		createRoot(dispose => {
			try {
				const root = resolveChildren(<BottomHud todo={todoModel()} agents={agentsModel()} />)()[0]!;
				const plain = paintNode(env, root, 80);
				const plainRows = plain.rows.map(row => stripEscapes(row));
				const alphaRow = plainRows.findIndex(row => row.includes("Alpha"));
				const betaRow = plainRows.findIndex(row => row.includes("Beta"));
				expect(alphaRow).toBeGreaterThanOrEqual(0);
				expect(betaRow).toBeGreaterThan(alphaRow);

				env.setHover({ node: findAgent(root, "Beta"), act: "agents.agent.open:Beta" });
				const hovered = paintNode(env, root, 80);
				expect(hovered.rows[betaRow]).toContain("\x1b[48;");
				expect(hovered.rows[alphaRow]).not.toContain("\x1b[48;");
				expect(stripEscapes(hovered.rows[betaRow]!)).toBe(plainRows[betaRow]!);
				expect(stripEscapes(hovered.rows[alphaRow]!)).toBe(plainRows[alphaRow]!);
				const acts = new Set(hovered.hits?.map(hit => hit.act));
				expect(acts.has("agents.hub.open")).toBe(true);
				expect(acts.has("agents.agent.open:Alpha")).toBe(true);
				expect(acts.has("agents.agent.open:Beta")).toBe(true);
				expect(hovered.hits?.find(hit => hit.act === "agents.agent.open:Beta")?.row).toBe(betaRow);

				env.setHover({ node: findAgent(root, "Alpha"), act: "agents.agent.open:Alpha" });
				const other = paintNode(env, root, 80);
				expect(other.rows[alphaRow]).toContain("\x1b[48;");
				expect(other.rows[betaRow]).not.toContain("\x1b[48;");

				env.setHover(null);
				expect(paintNode(env, root, 80).rows).toEqual(plain.rows);
			} finally {
				dispose();
			}
		});
	});

	test("keeps /todo expand showing every stage and task", () => {
		const model = todoModel();
		expect(paint(80, model).rows.join("\n")).not.toContain("Rename it");
		model.expanded.set(true);
		const text = paint(80, model).rows.join("\n");
		expect(text).toContain("Change");
		expect(text).toContain("Rename it");
	});

	test("routes the hub header and each agent row through the HUD model", () => {
		const model = todoModel();
		const agents = agentsModel();
		const opened: string[] = [];
		agents.onHub = () => opened.push("hub");
		agents.onOpenAgent = id => opened.push(id);
		createRoot(dispose => {
			try {
				const root = resolveChildren(<BottomHud todo={model} agents={agents} />)()[0]!;
				root.handlers.onAction?.("agents.hub.open", {} as never);
				root.handlers.onAction?.("agents.agent.open:Beta", {} as never);
				expect(opened).toEqual(["hub", "Beta"]);
			} finally {
				dispose();
			}
		});
	});

	test("natively renders the TODO window without a pin or hover card", () => {
		setNativeRenderingForTest(true);
		try {
			createRoot(dispose => {
				try {
					const root = resolveChildren(<BottomHud todo={todoModel()} agents={agentsModel()} />)()[0]!;
					const half = todoHalf(root);
					const treeNode = half.children().find(node => node.props().role === "zeta.hud.bottom.todo.tree");
					expect(treeNode).toBeDefined();
					expect(treeNode!.props().hidden).toBeUndefined();
					expect(half.props().hovercard).toBeUndefined();
				} finally {
					dispose();
				}
			});
		} finally {
			setNativeRenderingForTest(false);
		}
	});

	test("registers tui.hudLayout (stacked default) and switches both layouts live", async () => {
		await Settings.init({ inMemory: true, overrides: { "startup.quiet": true } });
		expect(cfgTuiHudLayout.get(settings)).toBe("stacked");
		expect(ZH_SETTING_TEXTS["tui.hudLayout"]?.label).toBeTruthy();
		expect(ZH_SETTING_TEXTS["tui.hudLayout"]?.description).toBeTruthy();
		expect(ZH_OPTION_TEXTS["tui.hudLayout::stacked"]?.label).toBeTruthy();
		expect(ZH_OPTION_TEXTS["tui.hudLayout::split"]?.label).toBeTruthy();

		const layout = signal<BottomHudLayout>("stacked");
		createRoot(dispose => {
			try {
				const root = resolveChildren(<BottomHud todo={todoModel()} agents={agentsModel()} layout={layout} />)()[0]!;
				const stacked = paintNode(env, root, 80).rows.map(row => stripEscapes(row));
				expect(stacked.some(row => row.includes("TODO"))).toBe(true);
				expect(stacked.some(row => row.includes("Subagents"))).toBe(true);
				expect(stacked.some(row => row.includes("TODO") && row.includes("Subagents"))).toBe(false);

				layout.set("split");
				const split = paintNode(env, root, 80).rows.map(row => stripEscapes(row));
				const header = split[0]!;
				expect(header).toContain("TODO");
				expect(header).toContain("Subagents");
				expect(header.indexOf("TODO")).toBeLessThan(header.indexOf("Subagents"));

				layout.set("stacked");
				const back = paintNode(env, root, 80).rows.map(row => stripEscapes(row));
				expect(back.some(row => row.includes("TODO") && row.includes("Subagents"))).toBe(false);
			} finally {
				dispose();
			}
		});
	});

	test("a collapsed sidebar shows both halves in the dock (regression)", async () => {
		await Settings.init({ inMemory: true, overrides: { "startup.quiet": true } });
		term = createModeTerminal({ columns: 130, rows: 24 });
		term.frame.hud.todo.phases.set(PHASES);
		term.frame.hud.subagents.entries.set(AGENTS);
		const facts = signal({ ...corpusStatusFacts(), context: { tokens: 50_000, window: 200_000, percent: 25 } });
		term.frame.setStatusLine({ settings: signal({ preset: "default" } satisfies StatusLineSettings), facts }, null);
		term.frame.setSidebar(
			new SidebarComponent({
				session: { getTodoPhases: () => [...PHASES] },
				subagents: () => [],
			}),
		);
		term.frame.setSidebarEnabled(true);
		await term.start();
		await term.settle();
		expect(term.frame.sidebarVisible()).toBe(true);
		expect(term.screen().some(row => row.includes("TODO"))).toBe(false);

		term.frame.toggleAgentPanel();
		expect(term.frame.sidebarVisible()).toBe(false);
		await term.waitFor(rows => rows.some(row => row.includes("TODO")) && rows.some(row => row.includes("Subagents")));
		const screen = term.screen();
		const todoRow = screen.findIndex(row => row.includes("TODO"));
		const agentsRow = screen.findIndex(row => row.includes("Subagents"));
		expect(todoRow).toBeGreaterThanOrEqual(0);
		expect(agentsRow).toBeGreaterThan(todoRow);
		expect(screen.some(row => row.includes("TODO") && row.includes("Subagents"))).toBe(false);
		// The plan's bounded tree is visible without hover, above the agents in the default stacked layout.
		expect(screen.join("\n")).toContain("Trace the call");
		expect(screen.join("\n")).toContain("Alpha");

		// `tui.hudLayout: split` switches the live HUD to side by side...
		term.frame.setHudLayout("split");
		await term.waitFor(rows => rows.some(row => row.includes("TODO") && row.includes("Subagents")));
		const splitRow = term.screen().find(row => row.includes("TODO") && row.includes("Subagents"))!;
		expect(splitRow.indexOf("TODO")).toBeLessThan(splitRow.indexOf("Subagents"));
		// ...and back to stacked.
		term.frame.setHudLayout("stacked");
		await term.waitFor(
			rows =>
				!rows.some(row => row.includes("TODO") && row.includes("Subagents")) &&
				rows.some(row => row.includes("TODO")) &&
				rows.some(row => row.includes("Subagents")),
		);
	});
});
