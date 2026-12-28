/**
 * The rail's subagent panel is the main HUD's projection, not a second one:
 * only running work is listed and counted, and each row carries the agent's
 * display id instead of a per-batch `Subagent #N` spawn label. Finished and
 * idle sessions stay in the Agent Hub and never inflate the header.
 */
import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import type { UiNode } from "@linxiraos/pi-tui";
import { paintNode, staticEnvironment } from "@linxiraos/pi-tui/term/paint";
import { stripEscapes } from "@linxiraos/pi-tui/text/ansi";
import { loadThemeSync } from "@linxiraos/pi-tui/theme/loader";
import type { TspAgentProps, TspText } from "@linxiraos/pi-wire";
import { resetSettingsForTest, Settings } from "../../../src/config/settings";
import { SidebarComponent } from "../../../src/modes/components/sidebar";
import type { SegmentContext } from "../../../src/modes/view-model/status-line/types";
import type { ObservableSession } from "../../../src/task/session-observer-registry";
import { subagentEntries } from "../../../src/ui/dock/subagents";

const CONTEXT = { contextPercent: null, contextWindow: null, planMode: null } as unknown as SegmentContext;

interface ReadProps {
	role?: string;
	text?: string;
}

const sessions: readonly ObservableSession[] = [
	{
		id: "dead",
		kind: "subagent",
		label: "Subagent #0",
		status: "completed",
		lastUpdate: 0,
	},
	{
		id: "idle",
		kind: "subagent",
		label: "Subagent #1",
		status: "active",
		activity: "idle",
		lastUpdate: 0,
	},
	{
		id: "012000",
		kind: "subagent",
		label: "Subagent #0",
		description: "assembling final report",
		status: "active",
		activity: "running",
		lastUpdate: 0,
		progress: {
			status: "running",
			recentTools: [],
			stage: "assembling final report",
			completionPercent: 42,
		} as unknown as NonNullable<ObservableSession["progress"]>,
	},
];

function props(node: UiNode): ReadProps & Partial<TspAgentProps> {
	return node.props() as ReadProps & Partial<TspAgentProps>;
}

function findAll(node: UiNode, role: string, out: UiNode[] = []): UiNode[] {
	if (props(node).role === role) out.push(node);
	for (const child of node.children()) findAll(child, role, out);
	return out;
}

function labelText(text: TspText): string {
	return typeof text === "string" ? text : text.map(span => span.t).join("");
}

beforeEach(async () => {
	await Settings.init({ inMemory: true, overrides: { "startup.quiet": true } });
});

afterEach(() => {
	resetSettingsForTest();
});

describe("sidebar subagent panel", () => {
	it("matches the main HUD's running-only count and display ids", () => {
		const sidebar = new SidebarComponent({
			session: { getTodoPhases: () => [] },
			subagents: () => [...sessions],
		});
		const root = sidebar.build(CONTEXT);
		expect(root).not.toBeNull();

		const hud = subagentEntries([...sessions]);
		expect(hud).toHaveLength(1);
		expect(hud[0]!.displayId).toBe("012000");

		const headers = findAll(root!, "zeta.sidebar.subagents.header");
		expect(headers).toHaveLength(1);
		const header = props(headers[0]!).text ?? "";
		expect(header).toContain(`· ${hud.length} `);
		expect(header).not.toContain("/");

		const rows = findAll(root!, "zeta.sidebar.subagents.item");
		expect(rows).toHaveLength(hud.length);
		const row = props(rows[0]!);
		expect(row.name).toBe(hud[0]!.displayId);
		expect(row.name).not.toBe("Subagent #0");
		expect(row.status).toBe("running");
		expect(labelText(row.task!)).toContain("assembling final report");
	});

	it("bands a subagent row under the pointer without losing its hits", () => {
		const sidebar = new SidebarComponent({
			session: { getTodoPhases: () => [] },
			subagents: () => [...sessions],
			openSubagents: () => {},
			openSubagentActivity: () => {},
		});
		const root = sidebar.build(CONTEXT);
		expect(root).not.toBeNull();
		const env = staticEnvironment(loadThemeSync("dark"));
		const plain = paintNode(env, root!, 36);
		const hits = plain.hits ?? [];
		const itemHit = hits.find(hit => hit.act === "agents.agent.open:012000");
		const hubHit = hits.find(hit => hit.act === "agents.hub.open");
		expect(itemHit).toBeDefined();
		expect(hubHit).toBeDefined();
		const itemRow = itemHit!.row;
		const hubRow = hubHit!.row;
		const plainItem = stripEscapes(plain.rows[itemRow]!);
		const plainHub = stripEscapes(plain.rows[hubRow]!);
		expect(plainItem).toContain("012000");

		const item = findAll(root!, "zeta.sidebar.subagents.item")[0]!;
		env.setHover({ node: item, act: itemHit!.act });
		const hovered = paintNode(env, root!, 36);
		expect(hovered.rows[itemRow]).toContain("\x1b[48;");
		expect(hovered.rows[hubRow]).not.toContain("\x1b[48;");
		expect(stripEscapes(hovered.rows[itemRow]!)).toBe(plainItem);
		expect(stripEscapes(hovered.rows[hubRow]!)).toBe(plainHub);
		const acts = new Set(hovered.hits?.map(hit => hit.act));
		expect(acts.has("agents.agent.open:012000")).toBe(true);
		expect(acts.has("agents.hub.open")).toBe(true);

		env.setHover(null);
		expect(paintNode(env, root!, 36).rows).toEqual(plain.rows);
	});
});
