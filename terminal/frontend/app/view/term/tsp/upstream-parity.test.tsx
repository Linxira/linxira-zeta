// Copyright 2026, Linxira OS.
// SPDX-License-Identifier: Apache-2.0

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { TspDocument, TspNode } from "./render-types";
import {
	TspSurface,
	nextPickerRangeRequest,
	parseSplitMin,
	pickerWindowSpec,
	virtualUniformRange,
} from "./renderer";

const CSS = readFileSync(fileURLToPath(new URL("./renderer.css", import.meta.url)), "utf8");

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

describe("picker window and range", () => {
	it("parses and clamps the window prop", () => {
		expect(pickerWindowSpec({ window: { at: 100, size: 5000 } })).toEqual({ at: 100, size: 5000 });
		expect(pickerWindowSpec({ window: { at: -4, size: 10 } })).toEqual({ at: 0, size: 10 });
		expect(pickerWindowSpec({ window: { at: 2_000_000, size: 2_000_000 } })).toEqual({
			at: 1_048_576,
			size: 1_048_576,
		});
		expect(pickerWindowSpec({ window: { at: 0, size: 0 } })).toBeUndefined();
		expect(pickerWindowSpec({})).toBeUndefined();
	});

	it("computes uniform virtual ranges", () => {
		const top = virtualUniformRange(1000, 28, 0, 560);
		expect(top.start).toBe(0);
		expect(top.end).toBe(26);
		expect(top.bottomPad).toBe((1000 - 26) * 28);
		expect(top.total).toBe(28_000);
		const deep = virtualUniformRange(1000, 28, 14_000, 560);
		expect(deep.start).toBe(494);
		expect(deep.end).toBe(526);
		expect(deep.topPad).toBe(494 * 28);
		expect(deep.bottomPad).toBe((1000 - 526) * 28);
		expect(virtualUniformRange(0, 28, 0, 560)).toEqual({ start: 0, end: 0, topPad: 0, bottomPad: 0, total: 0 });
	});

	it("suppresses repeated range requests until the span moves or fills", () => {
		const first = nextPickerRangeRequest(new Set([0, 1]), 0, 4, null);
		expect(first.request).toEqual({ from: 0, to: 4, key: "0:4" });
		expect(first.lastRequest).toBe("0:4");
		const repeat = nextPickerRangeRequest(new Set([0, 1]), 0, 4, "0:4");
		expect(repeat.request).toBeUndefined();
		expect(repeat.lastRequest).toBe("0:4");
		const moved = nextPickerRangeRequest(new Set([0, 1]), 4, 8, "0:4");
		expect(moved.request).toEqual({ from: 4, to: 8, key: "4:8" });
		const back = nextPickerRangeRequest(new Set([0, 1]), 0, 4, "4:8");
		expect(back.request).toEqual({ from: 0, to: 4, key: "0:4" });
		const filled = nextPickerRangeRequest(new Set([0, 1, 2, 3]), 0, 4, "0:4");
		expect(filled.request).toBeUndefined();
		expect(filled.lastRequest).toBeNull();
	});

	it("renders a windowed catalog with placeholders and the selected row", () => {
		const items = Array.from({ length: 20 }, (_, index) => ({
			id: `m${100 + index}`,
			label: `Item ${100 + index}`,
		}));
		const markup = render([
			node("picker", "picker", {
				title: "Models",
				query: "it",
				items,
				order: items.map(item => item.id),
				window: { at: 100, size: 1000 },
				selected: "m110",
				hits: { m110: [[0, 4]] },
			}),
		]);
		expect(markup).toContain('data-windowed="true"');
		expect(markup).toContain('data-virtualized="true"');
		expect(markup).toContain("1000 / 1000");
		expect(markup).toContain('data-item-id="m110"');
		expect(markup).toContain('data-selected="true"');
		expect(markup).toContain('<mark class="tsp-hit">Item</mark>');
		expect(markup).toContain("tsp-picker-placeholder");
		expect(markup).toMatch(/data-slot="\d+"/);
		expect(markup).toContain("tsp-picker-placeholder-bar");
		expect(markup).not.toContain("tsp-picker-group");
		const rows = markup.match(/class="tsp-picker-item"/g) ?? [];
		expect(rows.length).toBeLessThan(60);
		expect(markup).toContain('data-item-id="m100"');
	});

	it("ignores window on tiles and keeps normal catalogs unchanged", () => {
		const tiles = render([
			node("picker", "picker", {
				title: "Tiles",
				layout: "tiles",
				query: "",
				items: [{ id: "a", label: "Alpha" }],
				order: ["a"],
				window: { at: 0, size: 1000 },
			}),
		]);
		expect(tiles).not.toContain('data-windowed="true"');
		expect(tiles).toContain("Alpha");
		const normal = render([
			node("picker", "picker", {
				title: "Normal",
				query: "",
				items: [{ id: "a", label: "Alpha" }],
			}),
		]);
		expect(normal).not.toContain('data-windowed="true"');
		expect(normal).not.toContain("tsp-picker-placeholder");
	});
});

describe("card and section parity", () => {
	it("renders head icon, meta, end child, status chip and clamped preview", () => {
		const markup = render([
			node(
				"card",
				"card",
				{
					head: "title",
					end: "actions",
					icon: "server",
					meta: "24 · 2 degraded",
					status: "running",
					collapsible: true,
					collapsed: true,
					preview: { lines: 2 },
				},
				[
					node("title", "text", { text: "Services" }),
					node("actions", "row", {}, [node("refresh", "button", { text: "Refresh" })]),
					node("body", "text", { text: "line1\nline2\nline3\nline4" }),
				],
			),
		]);
		expect(markup).toContain("tsp-card-ic");
		expect(markup).toContain('data-icon="server"');
		expect(markup).toContain("tsp-card-title");
		expect(markup).toContain("Services");
		expect(markup).toContain("tsp-card-meta");
		expect(markup).toContain("24 · 2 degraded");
		expect(markup).toContain("tsp-card-end");
		expect(markup).toContain("Refresh");
		expect(markup).toContain("tsp-card-chip");
		expect(markup).toContain("Running");
		expect(markup).toContain("tsp-card-clamped");
		expect(markup).toContain("tsp-card-body-clamped");
		expect(markup).toContain("tsp-more");
		expect(markup).toContain("2 more lines");
		expect(markup.indexOf("Services")).toBeLessThan(markup.indexOf("line1"));
	});

	it("derives a role icon, draws collapsed cards without collapsible open, and labels errors", () => {
		const roleCard = render([
			node("c1", "card", { role: "lens.git.log", head: "History", status: "error", collapsed: true }, [
				node("t", "text", { text: "body" }),
			]),
		]);
		expect(roleCard).toContain('data-icon="branch"');
		expect(roleCard).toContain("Failed");
		expect(roleCard).toContain("body");
		expect(roleCard).not.toContain("tsp-card-clamped");
		expect(roleCard).not.toContain("tsp-card-noic");
		const noHead = render([node("c2", "card", {}, [node("t2", "text", { text: "plain" })])]);
		expect(noHead).toContain("tsp-card-nohead");
		expect(noHead).toContain("tsp-card-noic");
		expect(noHead).not.toContain("tsp-card-head");
	});

	it("renders section head children, chevron and collapsed bodies", () => {
		const markup = render([
			node("sec", "section", { head: "shead", collapsible: true, collapsed: true }, [
				node("shead", "text", { text: "Details" }),
				node("sb", "text", { text: "Body text" }),
			]),
			node("sec2", "section", { head: "Open" }, [node("sb2", "text", { text: "Visible" })]),
		]);
		expect(markup).toContain("Details");
		expect(markup).toContain("tsp-disclosure");
		expect(markup).not.toContain("Body text");
		expect(markup).toContain("Visible");
		expect(markup).toContain("tsp-section-collapsible");
		expect(markup).toContain("tsp-section-collapsed");
	});

	it("renders rule variants with icon, time, tone and end child", () => {
		const markup = render([
			node("r1", "rule", { label: "Yesterday" }),
			node("r2", "rule", {
				variant: "note",
				label: "Checkpoint",
				icon: "history",
				time: "14:02",
				end: "restore",
			}, [node("restore", "button", { text: "Restore" })]),
			node("r3", "rule", { variant: "pin", label: "Pin", time: "14:02", tone: "accent" }),
			node("r4", "rule"),
		]);
		expect(markup).toContain("tsp-rule-line");
		expect(markup).toContain('role="separator"');
		expect(markup).toContain("tsp-rule-note");
		expect(markup).toContain("tsp-rule-framed");
		expect(markup).toContain('role="group"');
		expect(markup).toContain("Restore");
		expect(markup).toContain('data-icon="history"');
		expect(markup).toContain("14:02");
		expect(markup).toContain("tsp-rule-pin");
		expect(markup).toContain("tsp-rule-pill");
		expect(markup).toContain("tsp-rule-bare");
	});
});

describe("scroll, split and select parity", () => {
	it("renders scroll report, pinned pill and fade attrs", () => {
		const markup = render([
			node("sc", "scroll", { variant: "fade", stick: "end", pinned: false, noun: "line", report: true }, [
				node("t", "text", { text: "line" }),
			]),
		]);
		expect(markup).toContain("tsp-scroll-fade");
		expect(markup).toContain("tsp-scroll-unpinned");
		expect(markup).toContain('data-report="true"');
		expect(markup).toContain('data-pinned="false"');
		expect(markup).toContain("tsp-scroll-pill");
		expect(markup).toContain('data-edge-top="false"');
		expect(markup).toContain('data-edge-bottom="false"');
	});

	it("parses split min units and applies them to panes", () => {
		expect(parseSplitMin("20ch")).toEqual({ kind: "ch", value: 20 });
		expect(parseSplitMin("8lines")).toEqual({ kind: "lines", value: 8 });
		expect(parseSplitMin(0.2)).toEqual({ kind: "fraction", value: 0.2 });
		expect(parseSplitMin("bad")).toBeUndefined();
		const row = render([
			node("sp", "split", { sizes: [0.4, 0.6], min: ["20ch", "30ch"] }, [
				node("p1", "text", { text: "left" }),
				node("p2", "text", { text: "right" }),
			]),
		]);
		expect(row).toContain("min-width:20ch");
		expect(row).toContain("min-width:30ch");
		const col = render([
			node("sp2", "split", { dir: "col", min: ["4lines", "6lines"] }, [
				node("p3", "text", { text: "top" }),
				node("p4", "text", { text: "bottom" }),
			]),
		]);
		expect(col).toContain("min-height:calc(4 * var(--tsp-line-height, 1.5em))");
	});

	it("renders select combobox search, groups, counts and filter hits", () => {
		const markup = render([
			node("sel", "select", {
				label: "Model",
				search: true,
				open: true,
				query: "be",
				value: "beta",
				total: 10,
				options: [
					{ value: "alpha", label: "Alpha", group: "A" },
					{ value: "beta", label: "Beta", group: "B" },
					{ value: "gamma", label: "Gamma", group: "B" },
				],
			}),
		]);
		expect(markup).toContain("tsp-select-trigger-search");
		expect(markup).toContain("tsp-select-search");
		expect(markup).toContain("tsp-select-q");
		expect(markup).toContain(">be<span");
		expect(markup).toContain("tsp-select-caret");
		expect(markup).not.toContain("<input");
		expect(markup).not.toContain("tsp-select-input");
		expect(markup).toContain("tsp-select-count");
		expect(markup).toContain("3 of 10");
		expect(markup).toContain("tsp-select-group");
		expect(markup).toContain('<mark class="tsp-hit">Be</mark>');
		expect(markup).toContain("tsp-select-option sel");
	});
});

describe("motion element polish", () => {
	it("renders spinner mark, dots, orbit and frame strips", () => {
		const markup = render([
			node("s1", "spinner", { style: "mark", label: "Working" }),
			node("s2", "spinner", { style: "dots" }),
			node("s3", "spinner", { style: "orbit" }),
			node("s4", "spinner", { style: "braille" }),
		]);
		expect(markup).toContain("tsp-spindle");
		expect(markup).toContain("tsp-dots");
		expect(markup).toContain("tsp-orbit");
		expect(markup).toContain("tsp-spin-strip");
		expect(markup).toContain("Working");
		expect(markup).toContain('role="img"');
	});

	it("renders shimmer modes, palettes and token spans", () => {
		const markup = render([
			node("sh", "shimmer", {
				spans: [{ t: "Thinking", s: "strong" }, { t: "…" }],
				mode: "kitt",
				palette: { low: "muted", mid: "info", high: "accent" },
			}),
		]);
		expect(markup).toContain("tsp-shimmer kitt");
		expect(markup).toContain("tsp-fx-shimmer");
		expect(markup).toContain("--sh-lo:var(--tsp-fg-3)");
		expect(markup).toContain("--sh-mid:var(--tsp-info)");
		expect(markup).toContain("--sh-hi:var(--tsp-accent)");
		expect(markup).toContain("tsp-tok-strong");
		expect(markup).toContain('aria-label="Thinking…"');
	});

	it("renders meter waves with live bars, static peaks and mark actions", () => {
		const live = render([
			node("m1", "meter", { value: 0.6, style: "wave" }),
			node("m2", "meter", { value: 0, style: "wave" }),
			node("m3", "meter", { value: 0.5, style: "wave", peaks: [0, 1, 0] }),
			node("m4", "meter", {
				value: 0.5,
				marks: [{ at: 0.9, title: "quota", act: "open-quota" }],
			}),
		]);
		expect(live).toContain("tsp-meter-wave");
		expect(live).toContain('data-empty="true"');
		expect(live).toContain("tsp-meter-mark-action");
		const bars = live.match(/<i /g) ?? [];
		expect(bars.length).toBeGreaterThanOrEqual(20);
		expect(CSS).toContain("--accent-fill");
		expect(CSS).toContain("--shadow-menu");
		expect(CSS).toContain(".tsp-spindle");
		expect(CSS).toContain(".tsp-meter-wave");
	});
});
