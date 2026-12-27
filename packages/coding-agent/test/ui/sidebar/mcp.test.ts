/**
 * The MCP rail panel must name the active servers instead of showing only an
 * anonymous health count, so an operator can tell which server is connected in
 * the current session.
 */
import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import type { UiNode } from "@linxiraos/pi-tui";
import type { TspText } from "@linxiraos/pi-wire";
import { resetSettingsForTest, Settings } from "../../../src/config/settings";
import { SidebarComponent } from "../../../src/modes/components/sidebar";
import type { SegmentContext } from "../../../src/modes/view-model/status-line/types";

const CONTEXT = { contextPercent: null, contextWindow: null, planMode: null } as unknown as SegmentContext;

interface ReadProps {
	role?: string;
	text?: TspText;
}

function props(node: UiNode): ReadProps {
	return node.props() as ReadProps;
}

function findAll(node: UiNode, role: string, out: UiNode[] = []): UiNode[] {
	if (props(node).role === role) out.push(node);
	for (const child of node.children()) findAll(child, role, out);
	return out;
}

function textOf(node: UiNode): string {
	const text = props(node).text;
	return typeof text === "string" ? text : (text ?? []).map(span => span.t).join("");
}

beforeEach(async () => {
	await Settings.init({ inMemory: true, overrides: { "startup.quiet": true } });
});

afterEach(() => {
	resetSettingsForTest();
});

describe("sidebar MCP panel", () => {
	it("lists connected, pending, and failed server names", () => {
		const sidebar = new SidebarComponent({
			session: { getTodoPhases: () => [] },
			mcp: {
				connected: new Set(["stylekit"]),
				pending: new Set(["sculta"]),
				failed: new Map([["broken", { error: "offline" }]]),
			},
		});
		const root = sidebar.build(CONTEXT);
		expect(root).not.toBeNull();
		const panel = findAll(root!, "zeta.sidebar.mcp")[0];
		expect(panel).toBeDefined();
		const rows = findAll(panel!, "zeta.sidebar.mcp.server").map(textOf);
		expect(rows.some(row => row.includes("stylekit"))).toBe(true);
		expect(rows.some(row => row.includes("sculta"))).toBe(true);
		expect(rows.some(row => row.includes("broken"))).toBe(true);
		expect(rows).toHaveLength(3);
	});
});
