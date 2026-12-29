// Copyright 2026, Linxira OS.
// SPDX-License-Identifier: Apache-2.0

import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { TspDocument, TspNode } from "./render-types";
import {
	TspSurface,
	formatSliderValue,
	sliderEventValue,
	sliderKeyValue,
	sliderMoveThumb,
	sliderNearestThumb,
	sliderSnap,
	sliderSpec,
	sliderText,
	sliderValues,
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

describe("slider spec", () => {
	it("derives default step and decimals from the span", () => {
		const unit = sliderSpec({ min: 0, max: 1 });
		expect(unit.step).toBeCloseTo(0.01, 10);
		expect(unit.decimals).toBe(2);
		const percent = sliderSpec({ min: 0, max: 100 });
		expect(percent.step).toBe(1);
		expect(percent.decimals).toBe(0);
		const wide = sliderSpec({ min: 0, max: 2000 });
		expect(wide.step).toBe(10);
		const explicit = sliderSpec({ min: 0, max: 1, step: 0.1 });
		expect(explicit.step).toBe(0.1);
		expect(explicit.decimals).toBe(1);
	});

	it("clamps, snaps and orders values", () => {
		const spec = sliderSpec({ min: 0, max: 10, step: 1 });
		expect(sliderSnap(spec, 4.6)).toBe(5);
		expect(sliderSnap(spec, -3)).toBe(0);
		expect(sliderSnap(spec, 99)).toBe(10);
		expect(sliderValues(spec, { value: 4.4 })).toEqual([4, 4]);
		const rangeSpec = sliderSpec({ min: 0, max: 10, step: 1, value: [8, 2] });
		expect(rangeSpec.range).toBe(true);
		expect(sliderValues(rangeSpec, { value: [8, 2] })).toEqual([2, 8]);
	});

	it("formats numbers, units, percentages and durations", () => {
		const attached = sliderSpec({ min: 0, max: 100, step: 1, unit: "%" });
		expect(formatSliderValue(attached, 72)).toBe("72%");
		const spaced = sliderSpec({ min: 9, max: 24, step: 1, unit: "px" });
		expect(formatSliderValue(spaced, 13)).toBe("13 px");
		const percent = sliderSpec({ min: 0, max: 1, step: 0.1, format: "percent" });
		expect(formatSliderValue(percent, 0.9)).toBe("90%");
		const duration = sliderSpec({ min: 0, max: 2000, step: 50, format: "duration" });
		expect(formatSliderValue(duration, 200)).toBe("200 ms");
		expect(formatSliderValue(duration, 1200)).toBe("1.2 s");
		expect(formatSliderValue(duration, 90_000)).toBe("1 min 30 s");
		const range = sliderSpec({ min: 0, max: 2000, step: 50, value: [200, 1200], format: "duration" });
		expect(sliderText(range, [200, 1200])).toBe("200 ms – 1.2 s");
	});

	it("builds ticks from booleans, counts, arrays and accent steps", () => {
		const count = sliderSpec({ min: 0, max: 100, ticks: 4 });
		expect(count.ticks).toEqual([0, 0.25, 0.5, 0.75, 1]);
		const every = sliderSpec({ min: 0, max: 1, step: 0.25, ticks: true });
		expect(every.ticks).toEqual([0, 0.25, 0.5, 0.75, 1]);
		const list = sliderSpec({ min: 0, max: 10, ticks: [0, 5, 10] });
		expect(list.ticks).toEqual([0, 0.5, 1]);
		const accent = sliderSpec({ min: 0, max: 1, step: 0.1, variant: "accent" });
		expect(accent.ticks).toHaveLength(11);
		expect(sliderSpec({ min: 0, max: 1, step: 0.1 }).ticks).toEqual([]);
	});

	it("moves and snaps thumbs with pointer and keyboard semantics", () => {
		const spec = sliderSpec({ min: 0, max: 100, step: 10, value: [20, 80] });
		expect(sliderMoveThumb(spec, [20, 80], 0, 90)).toEqual([80, 80]);
		expect(sliderMoveThumb(spec, [20, 80], 1, 5)).toEqual([20, 20]);
		expect(sliderNearestThumb(spec, [20, 80], 30)).toBe(0);
		expect(sliderNearestThumb(spec, [20, 80], 70)).toBe(1);
		expect(sliderKeyValue(spec, [20, 80], 0, "ArrowRight")).toEqual([30, 80]);
		expect(sliderKeyValue(spec, [20, 80], 1, "End")).toEqual([20, 100]);
		expect(sliderKeyValue(spec, [20, 80], 0, "Home")).toEqual([0, 80]);
		expect(sliderKeyValue(spec, [20, 80], 0, "x")).toBeUndefined();
		expect(sliderEventValue(spec, [20, 80])).toEqual([20, 80]);
		expect(sliderEventValue(sliderSpec({ min: 0, max: 1, step: 0.1 }), [0.6, 0.6])).toBe(0.6);
	});
});

describe("slider view", () => {
	it("renders the default look with label, track, thumb and value", () => {
		const markup = render([
			node("opacity", "slider", { label: "Opacity", value: 72, step: 1, unit: "%" }),
		]);
		expect(markup).toContain("tsp-slider");
		expect(markup).not.toContain("tsp-meter");
		expect(markup).toContain("tsp-slider-label");
		expect(markup).toContain("Opacity");
		expect(markup).toContain('role="slider"');
		expect(markup).toContain('aria-valuenow="72"');
		expect(markup).toContain('aria-valuetext="72%"');
		expect(markup).toContain("tsp-slider-value");
		expect(markup).toContain("72%");
		expect(markup).toContain('data-motion="slider"');
	});

	it("renders a range with two thumbs and formatted end values", () => {
		const markup = render([
			node("latency", "slider", {
				label: "Latency",
				min: 0,
				max: 2000,
				step: 50,
				value: [200, 1200],
				format: "duration",
			}),
		]);
		expect(markup).toContain("tsp-slider-range");
		expect(markup).toContain("tsp-slider-thumb lo");
		expect(markup).toContain("tsp-slider-thumb hi");
		expect(markup).toContain('aria-valuenow="200"');
		expect(markup).toContain('aria-valuenow="1200"');
		expect(markup).toContain("200 ms – 1.2 s");
		expect(markup.match(/role="slider"/g)).toHaveLength(2);
	});

	it("renders accent ticks, end labels, bubbles and disabled reasons", () => {
		const markup = render([
			node("temp", "slider", {
				label: "Temperature",
				variant: "accent",
				min: 0,
				max: 1,
				step: 0.1,
				value: 0.6,
			}),
			node("volume", "slider", {
				label: "Volume",
				value: 40,
				disabled: "Muted by the host",
			}),
		]);
		expect(markup).toContain("tsp-slider-accent");
		expect(markup).toContain("tsp-slider-ticked");
		expect(markup).toContain("tsp-slider-tick");
		expect(markup).toContain("tsp-slider-ends");
		expect(markup).toContain("tsp-slider-bubble");
		expect(markup).toContain(">0.6<");
		expect(markup).toContain("tsp-slider-disabled");
		expect(markup).toContain('title="Muted by the host"');
		expect(markup).toContain('aria-disabled="true"');
		expect(markup).toContain('tabindex="-1"');
	});
});
