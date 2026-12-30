// Copyright 2026, Linxira OS.
// SPDX-License-Identifier: Apache-2.0

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { TspDocument, TspNode } from "./render-types";
import { TspSurface, buildClickActionEvent } from "./renderer";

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

/** The opening tag of the element carrying `id` as its host node id. */
function openingTag(markup: string, id: string): string {
	const match = new RegExp(`<[^>]*data-tsp-id="${id}"[^>]*>`).exec(markup);
	if (!match) throw new Error(`missing rendered node ${id}`);
	return match[0];
}

describe("TspSurface icon props", () => {
	it("renders answer-pin action icons as clickable role/tone-aware controls", () => {
		const markup = render([
			node("pin", "card", { role: "zeta.answer.pin", tone: "accent" }, [
				node("head", "row", { role: "zeta.answer.head", align: "center", gap: "sm" }, [
					node("open", "icon", {
						name: "open",
						role: "zeta.answer.action.open",
						title: "Open in Zeta IDE",
						actions: { click: "answer.open" },
					}),
					node("history", "icon", {
						name: "clock",
						role: "zeta.answer.action.history",
						title: "Answer history",
						actions: { click: "answer.history" },
					}),
					node("fold", "icon", {
						name: "chev",
						role: "zeta.answer.action.fold",
						title: "Fold to one line",
						actions: { click: "answer.fold" },
					}),
					node("dismiss", "icon", {
						name: "x",
						role: "zeta.answer.action.dismiss",
						title: "Dismiss answer",
						aria: "Dismiss answer",
						actions: { click: "answer.dismiss" },
					}),
				]),
				node("status", "icon", {
					name: "check",
					role: "zeta.answer.status",
					tone: "success",
					title: "Complete",
					aria: "Complete",
				}),
			]),
		]);

		const open = openingTag(markup, "open");
		expect(open).toContain('data-role="zeta.answer.action.open"');
		expect(open).toContain('data-actions-click="answer.open"');
		expect(open).toContain('data-icon="open"');
		expect(open).toContain('role="button"');
		expect(open).toContain('tabindex="0"');
		expect(open).toContain('title="Open in Zeta IDE"');
		expect(open).toContain('aria-label="Open in Zeta IDE"');

		expect(openingTag(markup, "history")).toContain('data-actions-click="answer.history"');
		expect(openingTag(markup, "history")).toContain('data-role="zeta.answer.action.history"');
		expect(openingTag(markup, "fold")).toContain('data-actions-click="answer.fold"');
		expect(openingTag(markup, "fold")).toContain('data-role="zeta.answer.action.fold"');
		expect(openingTag(markup, "dismiss")).toContain('data-actions-click="answer.dismiss"');
		expect(openingTag(markup, "dismiss")).toContain('data-role="zeta.answer.action.dismiss"');
		expect(openingTag(markup, "dismiss")).toContain('aria-label="Dismiss answer"');

		const status = openingTag(markup, "status");
		expect(status).toContain('data-role="zeta.answer.status"');
		expect(status).toContain('data-tone="success"');
		expect(status).toContain('role="img"');
		expect(status).toContain('aria-label="Complete"');
		expect(status).toContain('title="Complete"');
		expect(status).not.toContain("data-actions-click");
		expect(status).not.toContain("tabindex");
	});

	it("reports an icon click as the node's action event", () => {
		const open = node("open", "icon", { name: "open", actions: { click: "answer.open" } });
		expect(buildClickActionEvent(open)).toEqual({ ev: "action", id: "open", act: "answer.open" });
		expect(buildClickActionEvent(open, ["shift"])).toEqual({
			ev: "action",
			id: "open",
			act: "answer.open",
			mods: ["shift"],
		});
		expect(buildClickActionEvent(node("check", "icon", { name: "check" }))).toBeUndefined();
	});

	it("keeps a plain icon labelled by its name and out of the tab order", () => {
		const markup = render([node("plain", "icon", { name: "check" })]);
		const plain = openingTag(markup, "plain");
		expect(plain).toContain('role="img"');
		expect(plain).toContain('aria-label="check"');
		expect(plain).toContain('title="check"');
		expect(plain).not.toContain("data-actions-click");
		expect(plain).not.toContain("tabindex");
		expect(plain).not.toContain("data-tone");
	});
});

describe("TspSurface spinner props", () => {
	it("keeps spinner role, tone and accessible names", () => {
		const markup = render([
			node("spin", "spinner", { role: "zeta.answer.status", style: "starburst", tone: "accent" }),
			node("warn", "spinner", { style: "dots", tone: "warning", label: "Repairing", aria: "Repair running" }),
			node("plain", "spinner", { style: "orbit", label: [{ t: "Working", s: "muted" }] }),
			node("click", "spinner", {
				role: "zeta.spin",
				style: "mark",
				tone: "success",
				actions: { click: "spin.open" },
			}),
		]);

		const spin = openingTag(markup, "spin");
		expect(spin).toContain('data-role="zeta.answer.status"');
		expect(spin).toContain('data-tone="accent"');
		expect(spin).toContain('role="img"');
		expect(spin).toContain('aria-label="Loading..."');
		expect(spin).not.toContain("data-actions-click");

		const warn = openingTag(markup, "warn");
		expect(warn).toContain('data-tone="warning"');
		expect(warn).toContain('aria-label="Repair running"');
		expect(markup).toContain("tsp-dots");
		expect(markup).toContain("Repairing");

		const plain = openingTag(markup, "plain");
		expect(plain).toContain('aria-label="Working"');
		expect(plain).not.toContain("data-tone");
		expect(markup).toContain("tsp-orbit");

		const click = openingTag(markup, "click");
		expect(click).toContain('data-role="zeta.spin"');
		expect(click).toContain('data-tone="success"');
		expect(click).toContain('data-actions-click="spin.open"');
		expect(click).toContain('role="button"');
		expect(click).toContain('tabindex="0"');
	});

	it("colors icon and spinner tones from the shared tone variable", () => {
		expect(CSS).toMatch(/\.tsp-surface \.tsp-icon\[data-tone\]\s*\{[^}]*color:\s*var\(--tsp-tone\)/);
		expect(CSS).toMatch(/\.tsp-surface \.tsp-spinner\[data-tone\]\s*\{[^}]*color:\s*var\(--tsp-tone\)/);
	});
});
