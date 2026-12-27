/** @jsxImportSource @linxiraos/pi-tui */
import { afterEach, describe, expect, it } from "bun:test";
import { createRoot, resolveChildren, type JSXNode, type UiNode } from "@linxiraos/pi-tui";
import { WAITING_TOGGLE_ACTION } from "../../../src/ui/components/actions";
import {
	StatusHud,
	StatusHudModel,
	WaitingSequence,
	waitingArtifact,
	waitingDescription,
	type WaitingSpec,
} from "../../../src/ui/dock";

const jobs = [
	{ jobId: "job-1", description: "Run unit tests", artifact: "proc://job-1" },
	{ jobId: "job-2", description: "Inspect the parser", artifact: "agent://agent-2" },
	{ jobId: "job-3", description: "Build the package", artifact: "proc://job-3" },
];

describe("waiting sequence", () => {
	let dispose: (() => void) | undefined;
	afterEach(() => {
		dispose?.();
		dispose = undefined;
	});

	function render(factory: () => JSXNode): UiNode {
		const root = createRoot(d => {
			dispose = d;
		});
		const [node] = resolveChildren(factory())();
		if (!node) throw new Error("nothing rendered");
		return node;
	}

	function nodesByRole(node: UiNode, role: string): UiNode[] {
		const found: UiNode[] = [];
		if (node.props().role === role) found.push(node);
		for (const child of node.children()) found.push(...nodesByRole(child, role));
		return found;
	}

	it("emits zeta.waiting and zeta.waiting.item roles with required wire fields", () => {
		const spec: WaitingSpec = { jobs, project: "zeta", expanded: false };
		const root = render(() => <WaitingSequence spec={spec} />);
		expect(root.props().role).toBe("zeta.waiting");
		expect(root.props()).toMatchObject({
			role: "zeta.waiting",
			jobId: "job-1",
			description: "Run unit tests",
			artifact: "proc://job-1",
			expanded: false,
			project: "zeta",
		});
		const items = nodesByRole(root, "zeta.waiting.item");
		expect(items).toHaveLength(1);
		expect(items[0]!.props()).toMatchObject({
			role: "zeta.waiting.item",
			jobId: "job-1",
			description: "Run unit tests",
			artifact: "proc://job-1",
			expanded: false,
			project: "zeta",
		});
		expect(nodesByRole(root, "zeta.ui.button")).toHaveLength(1);
	});

	it("shows every running job when expanded and toggles through the shared action", () => {
		let toggles = 0;
		const collapsed = render(() => <WaitingSequence spec={{ jobs, project: "zeta" }} onToggle={() => toggles++} />);
		const root = collapsed;
		expect(nodesByRole(root, "zeta.waiting.item")).toHaveLength(1);
		const button = nodesByRole(root, "zeta.ui.button")[0]!;
		expect(button.props().actions).toEqual({ click: WAITING_TOGGLE_ACTION });
		root.handlers.onAction?.(WAITING_TOGGLE_ACTION, { type: "action", act: WAITING_TOGGLE_ACTION } as never);
		expect(toggles).toBe(1);

		const expanded = render(() => <WaitingSequence spec={{ jobs, project: "zeta", expanded: true }} />);
		expect(expanded.props().expanded).toBe(true);
		expect(nodesByRole(expanded, "zeta.waiting.item")).toHaveLength(3);
	});

	it("derives job description and artifact handles", () => {
		expect(waitingDescription({ id: "j1", intent: "Run tests", label: "bash" })).toBe("Run tests");
		expect(waitingDescription({ id: "j1", caption: "build", label: "bash" })).toBe("build");
		expect(waitingDescription({ id: "j1", label: "ls -la" })).toBe("ls -la");
		expect(waitingArtifact({ id: "j1", type: "bash" })).toBe("proc://j1");
		expect(waitingArtifact({ id: "j2", type: "task", agentId: "agent-2" })).toBe("agent://agent-2");
	});

	it("StatusHud prefers the waiting sequence and manages expansion locally", () => {
		const model = new StatusHudModel();
		model.row.set({ kind: "working", spec: { label: "Working…", startedAt: 0 } });
		model.waiting.set({ jobs: jobs.slice(0, 2), project: "zeta" });
		expect(model.waitingVisible()).toBe(true);
		const root = render(() => <StatusHud model={model} />);
		const waiting = nodesByRole(root, "zeta.waiting")[0]!;
		expect(waiting.props().jobId).toBe("job-1");
		expect(waiting.props().expanded).toBe(false);
		model.toggleWaiting();
		expect(model.waitingExpanded()).toBe(true);
		expect(nodesByRole(root, "zeta.waiting")[0]!.props().expanded).toBe(true);
	});
});
