/** @jsxImportSource @linxiraos/pi-tui */
import { afterEach, describe, expect, it } from "bun:test";
import { createRoot, isUiNode, signal, type UiNode } from "@linxiraos/pi-tui";
import { paintNode } from "@linxiraos/pi-tui/term/paint";
import { corpusEnvironment, describeTree } from "@linxiraos/pi-tui/testing/corpus";
import type { StatusLineSettings } from "../../../src/modes/view-model/status-line/types";
import { ComposerInfo } from "../../../src/ui/composer";
import type { ComposerBarRoutes } from "../../../src/ui/status/composer-facts";
import type { StatusFacts } from "../../../src/ui/status/facts";
import { createModeTerminal, type ModeTerminal } from "../../helpers/mode-terminal";
import { corpusStatusFacts } from "../status/fixture";

let term: ModeTerminal | undefined;

afterEach(async () => {
	if (term) {
		await term.frame.shell.stop().catch(() => undefined);
		term.dispose();
		term = undefined;
	}
});

function infoFacts(): StatusFacts {
	return {
		...corpusStatusFacts(),
		model: { id: "model-x", name: "Test Model", provider: "test", thinking: true, contextWindow: 200_000 },
		cwd: "/work/repo",
		home: "/home/me",
		now: 10_000,
		turnStartedAt: 7_000,
		activeMs: 3_000,
		usage: { input: 1_000, output: 500, cacheRead: 7_000, cacheWrite: 0, premiumRequests: 0, cost: 0 },
		context: { tokens: 50_000, window: 200_000, percent: 25 },
	};
}

function routes(seen: string[]): ComposerBarRoutes {
	return {
		"status.model": () => void seen.push("status.model"),
		"status.context": () => void seen.push("status.context"),
		"status.git": () => void seen.push("status.git"),
		"status.cost": () => void seen.push("status.cost"),
		"status.usage": () => void seen.push("status.usage"),
		"status.cache": () => void seen.push("status.cache"),
		"status.path": () => void seen.push("status.path"),
		"status.tree": () => void seen.push("status.tree"),
		"thinking.cycle": () => void seen.push("thinking.cycle"),
		"thinking.set": value => void seen.push(`thinking.set:${value ?? ""}`),
		"dictation.toggle": () => void seen.push("dictation.toggle"),
	};
}

function infoNode(node: UiNode): UiNode | undefined {
	const props = node.props();
	if ("role" in props && props.role === "zeta.composer.info") return node;
	for (const child of node.children()) {
		const found = infoNode(child);
		if (found) return found;
	}
	return undefined;
}

function interactiveDescendant(node: UiNode): boolean {
	const props = node.props();
	if ("actions" in props && props.actions !== undefined) return true;
	if (node.kind === "editor" || node.kind === "input" || node.kind === "button" || node.kind === "list") return true;
	return node.children().some(interactiveDescendant);
}

function findRole(value: unknown, wanted: string): { k: string; p: Record<string, unknown> } | undefined {
	if (Array.isArray(value)) {
		for (const item of value) {
			const found = findRole(item, wanted);
			if (found) return found;
		}
		return undefined;
	}
	if (!value || typeof value !== "object") return undefined;
	const record = value as { k?: string; p?: Record<string, unknown>; c?: unknown };
	if (record.p?.role === wanted && record.k !== undefined) return { k: record.k, p: record.p };
	return findRole(record.c, wanted);
}

describe("composer info row", () => {
	it("shows only the live composer rate when provided and keeps non-rate telemetry", () => {
		const env = corpusEnvironment("dark");
		const facts = signal<StatusFacts>({ ...infoFacts(), tokensPerSecond: 99 });
		const rate = signal<number | undefined>(undefined);
		createRoot(dispose => {
			try {
				const node = ComposerInfo({ facts, rate });
				if (!isUiNode(node)) throw new Error("Expected a composer info node");
				const tree = () => describeTree(node, env);
				const rows = () =>
					paintNode(env, node, 120)
						.rows.map(row => Bun.stripANSI(row))
						.join("\n");

				expect(rows()).toContain("3.0s");
				expect(rows()).toContain("8.5K tok");
				expect(rows()).toContain("cache 87.5%");
				expect(rows()).not.toContain("tok/s");
				expect(rows()).not.toContain("99");
				expect(findRole(tree(), "zeta.composer.info.elapsed")).toBeDefined();
				expect(findRole(tree(), "zeta.composer.info.tokens")).toBeDefined();
				expect(findRole(tree(), "zeta.composer.info.cache")).toBeDefined();
				expect(findRole(tree(), "zeta.composer.info.rate")).toBeUndefined();

				rate.set(42.54);
				expect(rows()).toContain("42.5 tok/s");
				expect(rows()).not.toContain("99");
				expect(findRole(tree(), "zeta.composer.info.rate")).toMatchObject({
					k: "rate",
					p: { role: "zeta.composer.info.rate", value: 42.5, unit: "tok/s", title: "Generation rate" },
				});

				rate.set(undefined);
				expect(rows()).not.toContain("tok/s");
				expect(findRole(tree(), "zeta.composer.info.rate")).toBeUndefined();
				expect(rows()).toContain("cache 87.5%");
			} finally {
				dispose();
			}
		});
	});

	it("shows the live rate even before any other telemetry accumulates", () => {
		const env = corpusEnvironment("dark");
		const facts = signal<StatusFacts>({
			...infoFacts(),
			turnStartedAt: undefined,
			usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, premiumRequests: 0, cost: 0 },
			tokensPerSecond: 99,
		});
		const rate = signal<number | undefined>(17.3);
		createRoot(dispose => {
			try {
				const node = ComposerInfo({ facts, rate });
				if (!isUiNode(node)) throw new Error("Expected a composer info node");
				const rows = paintNode(env, node, 120)
					.rows.map(row => Bun.stripANSI(row))
					.join("\n");
				expect(rows).toContain("17.3 tok/s");
				expect(rows).not.toContain("99");
			} finally {
				dispose();
			}
		});
	});

	it("shows turn elapsed, tokens and cache rate without a hit target", async () => {
		term = createModeTerminal({ columns: 120, rows: 24 });
		term.frame.setShape("pi");
		const seen: string[] = [];
		await term.start();
		term.frame.setStatusLine(
			{
				settings: signal({
					preset: "custom",
					leftSegments: ["model"],
					rightSegments: [],
				} satisfies StatusLineSettings),
				facts: signal(infoFacts()),
			},
			{ actions: routes(seen) },
		);
		term.frame.shell.setInlineMouse("any");
		await term.waitFor(rows => rows.some(row => row.includes("Test Model")));
		// `composer.info` defaults to false: the row must not mount at all, so
		// the bottom white telemetry line stays gone unless the user opts in.
		expect(term.screen().some(row => row.includes("cache 87.5%"))).toBe(false);
		expect(infoNode(term.frame.composer.node)).toBeUndefined();

		term.frame.setStatusLine(
			{
				settings: signal({
					preset: "custom",
					leftSegments: ["model"],
					rightSegments: [],
				} satisfies StatusLineSettings),
				facts: signal(infoFacts()),
			},
			{ actions: routes(seen), info: () => true },
		);
		await term.waitFor(
			rows =>
				rows.some(row => row.includes("Test Model")) &&
				rows.some(row => row.includes("cache 87.5%")) &&
				rows.some(row => row.includes("8.5K tok")) &&
				rows.some(row => row.includes("3.0s")),
		);
		// The status line owns the live rate; the info row has no readout of its own.
		expect(term.screen().some(row => row.includes("tok/s"))).toBe(false);
		const info = infoNode(term.frame.composer.node);
		expect(info).toBeDefined();
		expect(interactiveDescendant(info!)).toBe(false);

		const focused = term.frame.shell.focused();
		const infoRow = term.screen().findIndex(row => row.includes("cache 87.5%"));
		expect(infoRow).toBeGreaterThanOrEqual(0);
		term.mouse({ x: 3, y: infoRow });
		await term.settle();
		expect(seen).toEqual([]);
		expect(term.frame.shell.focused()).toBe(focused);

		// The existing clickable status bar below still owns its hit boxes.
		const statusRow = term.screen().findIndex(row => row.includes("Test Model"));
		expect(statusRow).toBeGreaterThan(infoRow);
		const modelCol = term.screen()[statusRow]!.indexOf("Test Model") + 2;
		term.mouse({ x: modelCol, y: statusRow });
		await term.waitFor(() => seen.includes("status.model"));
	});
});
