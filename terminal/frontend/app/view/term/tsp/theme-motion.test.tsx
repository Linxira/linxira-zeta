// Copyright 2026, Linxira OS.
// SPDX-License-Identifier: Apache-2.0

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { TspDocument, TspNode } from "./render-types";
import { TspSurface } from "./renderer";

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

describe("surface theming and motion hooks", () => {
	it("publishes the appearance, motion preference and guest palette hooks", () => {
		const dark = renderToStaticMarkup(
			<TspSurface doc={makeDoc([node("main", "col")])} dark reduceMotion />,
		);
		expect(dark).toContain('data-tsp-appearance="dark"');
		expect(dark).toContain('data-tsp-motion="reduce"');

		const light = renderToStaticMarkup(
			<TspSurface doc={makeDoc([node("main", "col")])} dark={false} reduceMotion={false} />,
		);
		expect(light).toContain('data-tsp-appearance="light"');
		expect(light).toContain('data-tsp-motion="full"');

		const guest = renderToStaticMarkup(
			<TspSurface
				doc={makeDoc([node("main", "col")])}
				styles={
					new Map([
						[
							"zeta-theme",
							"@scope{:scope{color-scheme:dark;--tsp-theme-text:rgb(1,2,3);--tsp-theme-background:rgb(4,5,6)}}",
						],
					])
				}
			/>,
		);
		expect(guest).toContain('data-tsp-palette="true"');
		expect(guest).toContain("--tsp-theme-text:rgb(1,2,3)");
		expect(guest).toContain("--tsp-theme-background:rgb(4,5,6)");
	});

	it("exposes data-motion hooks on interactive chrome", () => {
		const markup = renderToStaticMarkup(
			<TspSurface
				doc={makeDoc([
					node("main", "col", {}, [
						node("b", "button", { text: "Go", actions: { click: "go" } }),
						node("m", "menu", { text: "More", open: true, items: ["copy"] }),
						node("t", "tabs", { items: [{ id: "a", label: "A" }], active: "a" }),
						node("c", "card", { head: "Card", collapsible: true }, [node("ct", "text", { text: "body" })]),
						node("l", "list", {}, [node("li", "item", { label: "row" })]),
						node("s", "slider", { value: 50 }),
					]),
				])}
			/>,
		);
		expect(markup.match(/data-motion="press"/g)?.length).toBeGreaterThanOrEqual(5);
		expect(markup).toContain('data-motion="slider"');
	});

	it("keeps semantic tokens, light/dark support and reduced-motion gating in CSS", () => {
		for (const token of [
			"--tsp-info:",
			"--tsp-user:",
			"--tsp-link:",
			"--tsp-code-bg:",
			"--tsp-pre-bg:",
			"--tsp-syntax-keyword:",
			"--tsp-ansi-1:",
			"--tsp-shadow-color:",
			"--tsp-scrim:",
		]) {
			expect(CSS).toContain(token);
		}
		expect(CSS).not.toContain("#d19a66");
		expect(CSS).not.toContain("#c678dd");
		expect(CSS).not.toContain("#61afef");
		expect(CSS).toContain("color-scheme: light;");
		expect(CSS).toContain(".tsp-surface:where([data-tsp-appearance=\"dark\"])");
		expect(CSS).toContain(".tsp-surface.tsp-font-sans,\n.tsp-surface.tsp-sans {");
		expect(CSS).toContain("font: 400 var(--tsp-sans-size) / var(--tsp-sans-line) var(--tsp-ui-font);");
		expect(CSS).toContain("--tsp-ui-font: \"Inter\", system-ui");
		expect(CSS).toContain(".tsp-surface[data-tsp-motion=\"reduce\"] *");
		expect(CSS).toContain("@media (prefers-reduced-motion: reduce)");
		expect(CSS).toContain("scale(var(--tsp-press-scale))");
		expect(CSS).toContain(".tsp-slider-thumb");
	});
});

describe("new control and layout shapes", () => {
	it("renders switch variants and field rows", () => {
		const markup = renderToStaticMarkup(
			<TspSurface
				doc={makeDoc([
					node("main", "col", {}, [
						node("sw", "switch", { label: "Wrap", hint: "Soft-wrap", on: true }),
						node("swc", "switch", { variant: "compact", label: "Follow", on: false }),
						node("sws", "switch", { variant: "segment", label: "Theme", labels: ["Light", "Dark"], on: true }),
						node("f", "field", { label: "Port", error: "Must be 1–65535", required: true }, [
							node("fi", "input", { text: "70000" }),
						]),
						node("fr", "field", { variant: "row", label: "Auto-update", hint: "Daily" }, [
							node("fs", "switch", { on: true }),
						]),
					]),
				])}
			/>,
		);
		expect(markup).toContain('role="switch"');
		expect(markup).toContain('aria-checked="true"');
		expect(markup).toContain("tsp-switch-compact");
		expect(markup).toContain("tsp-switch-seg");
		expect(markup).toContain("Light");
		expect(markup).toContain("Dark");
		expect(markup).toContain("tsp-form-field-bad");
		expect(markup).toContain("tsp-form-field-req");
		expect(markup).toContain('role="alert"');
		expect(markup).toContain("tsp-form-field-row");
	});

	it("renders empty variants, skeleton shapes, scroll, split and select", () => {
		const markup = renderToStaticMarkup(
			<TspSurface
				doc={makeDoc([
					node("main", "col", {}, [
						node("e1", "empty", { title: "Nothing here", text: "Try again", icon: "search" }, [
							node("eb", "button", { text: "Retry", actions: { click: "retry" } }),
						]),
						node("e2", "empty", { variant: "inline", frame: true, text: "No matches" }),
						node("e3", "empty", { variant: "drop", over: true, title: "Drop files" }),
						node("sk1", "skeleton", { shape: "rows", rows: 3, variant: "pulse" }),
						node("sk2", "skeleton", { shape: "block" }),
						node("sc", "scroll", { variant: "fade", stick: "end", gap: "sm", max: { h: "8lines" } }, [
							node("st", "text", { text: "line" }),
						]),
						node("sp", "split", { sizes: [0.4, 0.6], variant: "gutter" }, [
							node("p1", "text", { text: "left" }),
							node("p2", "text", { text: "right" }),
						]),
						node("sel", "select", {
							label: "Model",
							value: "b",
							open: true,
							options: ["a", { value: "b", label: "Beta", detail: "fast" }],
						}),
					]),
				])}
			/>,
		);
		expect(markup).toContain("tsp-empty-center");
		expect(markup).toContain("tsp-empty-inline");
		expect(markup).toContain("tsp-empty-framed");
		expect(markup).toContain("tsp-empty-drop");
		expect(markup).toContain("tsp-empty-over");
		expect(markup).toContain("Retry");
		expect(markup).toContain("tsp-skeleton-rows");
		expect(markup).toContain("tsp-skeleton-pulse");
		expect(markup).toContain("tsp-skeleton-block");
		expect(markup).toContain("tsp-scroll-fade");
		expect(markup).toContain('data-stick="end"');
		expect(markup).toContain("tsp-split");
		expect(markup).toContain("tsp-split-gutter");
		expect(markup).toContain('role="separator"');
		expect(markup).toContain('aria-valuenow="40"');
		expect(markup).toContain("tsp-select");
		expect(markup).toContain("tsp-select-menu");
		expect(markup).toContain("Beta");
		expect(markup).toContain("fast");
	});

	it("keeps the picker-backed select shape working", () => {
		const markup = renderToStaticMarkup(
			<TspSurface
				doc={makeDoc([
					node("select", "select", { title: "Models", items: [{ id: "m1", label: "alpha" }], query: "" }),
				])}
			/>,
		);
		expect(markup).toContain("tsp-picker");
		expect(markup).toContain("alpha");
	});
});
