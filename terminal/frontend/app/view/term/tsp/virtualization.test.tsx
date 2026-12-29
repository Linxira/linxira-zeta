// Copyright 2026, Linxira OS.
// SPDX-License-Identifier: Apache-2.0

import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { TspDocument, TspNode } from "./render-types";
import {
	LIST_ROW_HEIGHT,
	TspSurface,
	VIRTUAL_OVERSCAN,
	initialVirtualRange,
	normalizeSplitSizes,
	virtualRowRange,
} from "./renderer";

function node(id: string, kind: string, props: Record<string, unknown> = {}, children: TspNode[] = []): TspNode {
	return { id, kind, props, children };
}

function makeDoc(roots: TspNode[]): TspDocument {
	const nodes = new Map<string, TspNode>();
	const visit = (item: TspNode) => {
		nodes.set(item.id, item);
		item.children.forEach(visit);
	};
	roots.forEach(visit);
	return { rootIds: roots.map(root => root.id), nodes };
}

function render(roots: TspNode[]): string {
	return renderToStaticMarkup(<TspSurface doc={makeDoc(roots)} />);
}

describe("virtualRowRange", () => {
	const heights = Array.from({ length: 100 }, () => 28);

	it("renders the visible slice plus overscan and honest spacers", () => {
		const top = virtualRowRange(heights, 0, 280, VIRTUAL_OVERSCAN);
		expect(top.start).toBe(0);
		expect(top.end).toBe(10 + VIRTUAL_OVERSCAN);
		expect(top.topPad).toBe(0);
		expect(top.bottomPad).toBe((100 - top.end) * 28);
		expect(top.total).toBe(2800);

		const middle = virtualRowRange(heights, 1400, 280, VIRTUAL_OVERSCAN);
		expect(middle.start).toBe(50 - VIRTUAL_OVERSCAN);
		expect(middle.end).toBe(60 + VIRTUAL_OVERSCAN);
		expect(middle.topPad).toBe((50 - VIRTUAL_OVERSCAN) * 28);
		expect(middle.bottomPad).toBe((100 - middle.end) * 28);
	});

	it("handles variable heights and clamps past the end", () => {
		const variable = [24, 28, 28, 24, 28, 28, 28, 28, 28, 28];
		const range = virtualRowRange(variable, 10_000, 100, 1);
		expect(range.end).toBe(variable.length);
		expect(range.start).toBe(variable.length - 1 - 1);
		expect(range.bottomPad).toBe(0);
		expect(virtualRowRange([], 0, 100)).toEqual({ start: 0, end: 0, topPad: 0, bottomPad: 0, total: 0 });
	});

	it("anchors the initial window around the selection", () => {
		const many = Array.from({ length: 1000 }, () => 28);
		const range = initialVirtualRange(many, 900, 280, VIRTUAL_OVERSCAN);
		expect(range.start).toBeLessThanOrEqual(900);
		expect(range.end).toBeGreaterThan(900);
		expect(range.topPad + (range.end - range.start) * 28 + range.bottomPad).toBe(28_000);
	});
});

describe("ListView virtualization", () => {
	it("renders a bounded window and keeps the selected row visible", () => {
		const children = Array.from({ length: 200 }, (_, index) =>
			node(`item-${index}`, "item", { label: `Row ${index}` }),
		);
		const markup = render([node("list", "list", { selected: "item-150" }, children)]);
		expect(markup).toContain('data-virtualized="true"');
		expect(markup).toContain("tsp-list-virtual");
		expect(markup).toContain('data-tsp-id="item-150"');
		expect(markup).toContain('aria-selected="true"');
		expect(markup).toContain("tsp-list-spacer");
		expect(markup).toContain("data-motion=\"press\"");
		const rows = markup.match(/class="tsp-item"/g) ?? [];
		expect(rows.length).toBeGreaterThan(0);
		expect(rows.length).toBeLessThan(60);
		expect(markup).toMatch(new RegExp(`height:\\d+px`));
		expect(LIST_ROW_HEIGHT).toBe(25);
	});

	it("keeps small lists fully rendered without virtualization", () => {
		const markup = render([
			node("list", "list", {}, [node("a", "item", { label: "A" }), node("b", "item", { label: "B" })]),
		]);
		expect(markup).not.toContain("tsp-list-virtual");
		expect(markup).not.toContain('data-virtualized="true"');
		expect(markup).toContain("A");
		expect(markup).toContain("B");
	});
});

describe("PickerView virtualization", () => {
	it("windows large picker rows, keeps selection, hits and a sticky group header", () => {
		const items = Array.from({ length: 200 }, (_, index) => ({ id: `m${index}`, label: `alpha ${index}` }));
		const order: (string | { group: string; label: string; count?: number })[] = [
			{ group: "models", label: "Models", count: 200 },
			...items.map(item => item.id),
		];
		const markup = render([
			node("picker", "picker", {
				title: "Models",
				query: "alp",
				items,
				order,
				selected: "m150",
				hits: { m150: [[0, 3]] },
			}),
		]);
		expect(markup).toContain('data-virtualized="true"');
		expect(markup).toContain("tsp-picker-list-virtual");
		expect(markup).toContain('data-item-id="m150"');
		expect(markup).toContain('data-selected="true"');
		expect(markup).toContain('<mark class="tsp-hit">alp</mark>');
		expect(markup).toContain("tsp-picker-sticky-group");
		expect(markup).toContain("tsp-picker-spacer");
		const rows = markup.match(/class="tsp-picker-item"/g) ?? [];
		expect(rows.length).toBeGreaterThan(0);
		expect(rows.length).toBeLessThan(60);
		expect(markup).not.toContain('data-item-id="m0"');
	});

	it("keeps small pickers fully rendered and data-motion hooks on rows", () => {
		const markup = render([
			node("picker", "picker", {
				title: "Small",
				query: "",
				items: [{ id: "a", label: "A" }, { id: "b", label: "B" }],
			}),
		]);
		expect(markup).not.toContain("tsp-picker-list-virtual");
		expect(markup).toContain('data-item-id="a"');
		expect(markup).toContain('data-item-id="b"');
		expect(markup).toContain('data-motion="press"');
		expect(markup).toContain('data-motion="sheet"');
	});
});

describe("split size normalization", () => {
	it("normalizes weights and fills missing shares", () => {
		expect(normalizeSplitSizes([2, 1], 2)).toEqual([2 / 3, 1 / 3]);
		expect(normalizeSplitSizes(undefined, 2)).toEqual([0.5, 0.5]);
		expect(normalizeSplitSizes([0.36, 0.64], 2)).toEqual([0.36, 0.64]);
		const filled = normalizeSplitSizes([0.5, null, 0], 3);
		expect(filled[0]).toBeCloseTo(0.5, 6);
		expect(filled[1]).toBeCloseTo(0.25, 6);
		expect(filled[2]).toBeCloseTo(0.25, 6);
		expect(filled.reduce((sum, value) => sum + value, 0)).toBeCloseTo(1, 6);
	});
});
