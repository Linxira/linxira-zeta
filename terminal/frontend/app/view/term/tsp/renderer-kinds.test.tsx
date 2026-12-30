// Copyright 2026, Linxira OS.
// SPDX-License-Identifier: Apache-2.0

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { TspDocument, TspNode } from "./render-types";
import { TspSurface, PICKER_ROW_HEIGHT, pickerWindowSpec } from "./renderer";
import { TSP_SETTINGS_DEFAULTS, type TspSettings } from "./settings";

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

function render(
	roots: TspNode[],
	options: { settings?: Partial<TspSettings>; surface?: Record<string, unknown> } = {},
): string {
	return renderToStaticMarkup(
		<TspSurface
			doc={makeDoc(roots)}
			settings={{ ...TSP_SETTINGS_DEFAULTS, ...options.settings }}
			{...options.surface}
		/>,
	);
}

describe("otp", () => {
	it("draws grouped cells, mask, cursor, state and hint", () => {
		const markup = render([
			node("code", "otp", {
				length: 6,
				group: 3,
				text: "1",
				cursor: 1,
				mask: true,
				state: "error",
				hint: "Enter the code",
				variant: "cells",
			}),
		]);
		expect(markup).toContain('data-variant="cells"');
		expect(markup).toContain('data-state="error"');
		expect(markup).toContain('aria-invalid="true"');
		expect(markup).toContain("tsp-otp-sep");
		expect(markup).toContain("tsp-otp-dot");
		expect(markup).not.toContain(">1<");
		const cells = markup.match(/class="tsp-otp-cell[^"]*"/g) ?? [];
		expect(cells).toHaveLength(6);
		expect(markup).toContain('class="tsp-otp-cell filled"');
		expect(markup).toMatch(/class="tsp-otp-cell on"[\s\S]*?tsp-otp-caret/);
		expect(markup).toContain("Enter the code");
	});

	it("draws joined and underline variants and disabled state", () => {
		const markup = render([
			node("a", "otp", { variant: "joined", text: "123456" }),
			node("b", "otp", { variant: "underline", disabled: "Locked", length: 4, group: 2 }),
		]);
		expect(markup).toContain("tsp-otp-joined");
		expect(markup).toContain("tsp-otp-underline disabled");
		expect(markup).toContain('data-variant="underline"');
		expect(markup).toContain("tsp-otp sf-otp tsp-otp-joined full");
		expect(markup).toContain("tsp-otp-ch");
	});
});

describe("avatar and avatars", () => {
	it("draws variants, sizes, provider icons, blob fallbacks and status dots", () => {
		const markup = render([
			node("a1", "avatar", {
				text: "Ada Lovelace",
				seed: "ada",
				variant: "square",
				size: "lg",
				icon: "provider:anthropic",
				status: "success",
				title: "Ada",
			}),
			node("a2", "avatar", { size: "xs" }),
		]);
		expect(markup).toContain("tsp-avatar sf-avatar square s-lg");
		expect(markup).toContain("tsp-avatar sf-avatar circle s-xs blank");
		expect(markup).toContain('data-provider="anthropic"');
		expect(markup).toContain('data-icon="provider:anthropic"');
		expect(markup).toContain("tsp-avatar-dot");
		expect(markup).toContain('data-tone="success"');
		expect(markup).toContain("--tsp-avatar-hue");
	});

	it("stacks avatars with overlap, max and +N, and shows a lone hidden avatar", () => {
		const markup = render([
			node("stack", "avatars", {
				size: "sm",
				max: 2,
				label: "Team",
				items: [
					{ id: "a", text: "Ada Lovelace" },
					{ id: "b", text: "Grace Hopper" },
					{ id: "c", text: "Alan Turing" },
					{ id: "d", text: "Edsger Dijkstra" },
				],
			}),
		]);
		expect(markup).toContain("tsp-avatars sf-avatars s-sm");
		expect(markup).toContain("tsp-avatars-stack av-stack");
		expect(markup).toContain("+2");
		expect(markup).toContain("tsp-avatars-label");
		expect(markup).toContain("Team");
		const lone = render([
			node("stack", "avatars", {
				max: 1,
				items: [
					{ id: "a", text: "Ada Lovelace" },
					{ id: "b", text: "Grace Hopper" },
				],
			}),
		]);
		expect(lone).not.toContain("+1");
		expect(lone).toContain("AL");
		expect(lone).toContain("GH");
	});
});

describe("breadcrumb", () => {
	it("folds the middle, marks the current crumb and emits data-href", () => {
		const items = [
			{ id: "root", label: "Root", icon: "folder", href: "/root" },
			{ id: "a", label: "Alpha" },
			{ id: "b", label: "Beta" },
			{ id: "c", label: "Gamma" },
		];
		const markup = render([node("bc", "breadcrumb", { items, max: 3, variant: "chevron" })]);
		expect(markup).toContain("tsp-breadcrumb sf-breadcrumb");
		expect(markup).toContain('data-variant="chevron"');
		expect(markup).toContain("tsp-bc-fold");
		expect(markup).toContain("tsp-bc-more");
		expect(markup).toContain('data-item="root"');
		expect(markup).toContain('data-href="/root"');
		expect(markup).toContain('aria-current="page"');
		expect(markup).toContain("Gamma");
		expect(markup).not.toContain("Alpha");
		const path = render([node("bc", "breadcrumb", { items, variant: "path" })]);
		expect(path).toContain("tsp-breadcrumb sf-breadcrumb path");
		expect(path).toContain('data-variant="path"');
		expect(path).toContain(">Root<");
		expect(path).not.toContain("tsp-bc-ic");
	});
});

describe("pager", () => {
	it("draws range, pages, more and loading states", () => {
		const range = render([node("p", "pager", { total: 312, size: 50, page: 2, label: "rows" })]);
		expect(range).toContain("tsp-pager sf-pager tsp-pager-range");
		expect(range).toContain("51–100");
		expect(range).toContain("of 312 rows");
		expect(range).toContain("tsp-pager-step prev");
		const pages = render([node("p", "pager", { variant: "pages", pages: 26, page: 5 })]);
		expect(pages).toContain("tsp-pager-pg gap");
		expect(pages).toContain('aria-current="page"');
		expect(pages).toContain('data-go="4"');
		const more = render([
			node("p", "pager", { variant: "more", total: 312, size: 50, page: 2, label: "rows" }),
		]);
		expect(more).toContain("tsp-pager-more");
		expect(more).toContain("Show 50 more rows");
		expect(more).toContain("212 left");
		const loading = render([node("p", "pager", { variant: "more", total: 312, size: 50, page: 2, loading: true })]);
		expect(loading).toContain("Loading…");
		expect(loading).toContain('aria-busy="true"');
	});
});

describe("calendar and date", () => {
	it("draws a month grid with weekStart, today, bounds, marks and selection", () => {
		const markup = render([
			node("cal", "calendar", {
				today: "2026-10-15",
				value: "2026-10-20",
				min: "2026-10-05",
				max: "2026-10-25",
				weekStart: "sun",
				marks: ["2026-10-12", { date: "2026-10-14", tone: "success" }],
				cursor: "2026-10-16",
			}),
		]);
		expect(markup).toContain("tsp-calendar sf-calendar");
		expect(markup).toContain('data-variant="month"');
		expect(markup).toContain("October 2026");
		expect(markup).toContain('data-day="2026-10-15"');
		expect(markup).toContain("tsp-cal-day today");
		expect(markup).toContain('data-day="2026-10-20"');
		expect(markup).toContain("tsp-cal-day sel");
		expect(markup).toContain("tsp-cal-day off");
		expect(markup).toContain("tsp-cal-day cur");
		expect(markup).toContain('data-tone="success"');
		expect(markup).toContain("tsp-cal-pad");
	});

	it("draws the week strip with presets and the date popover", () => {
		const week = render([
			node("cal", "calendar", {
				variant: "week",
				range: true,
				today: "2026-10-30",
				value: ["2026-10-24", "2026-10-30"],
				presets: [{ id: "7d", label: "Last 7 days" }, { id: "30d", label: "Last 30 days" }],
				preset: "7d",
			}),
		]);
		expect(week).toContain('data-variant="week"');
		expect(week).toContain("tsp-cal-presets");
		expect(week).toContain("Last 7 days");
		expect(week).toContain("tsp-cal-preset on");
		expect(week).toContain("Oct 24 – 30");
		const date = render([
			node("d", "date", { value: "2026-10-30", open: true, placeholder: "Pick a date" }),
		]);
		expect(date).toContain("tsp-date sf-date open");
		expect(date).toContain("Oct 30, 2026");
		expect(date).toContain("tsp-date-pop");
		expect(date).toContain("tsp-cal-month");
		const closed = render([node("d", "date", { placeholder: "Pick a date" })]);
		expect(closed).not.toContain("tsp-date-pop");
		expect(closed).toContain("tsp-date-val ph");
	});
});

describe("menubar and nav", () => {
	it("draws menubar titles, icon and the open menu popover", () => {
		const markup = render([
			node("mb", "menubar", {
				variant: "pill",
				icon: "omp",
				open: "file",
				menus: [
					{ id: "file", label: "File", items: [{ id: "new", label: "New", keys: ["cmd", "N"] }, "-", { id: "save", label: "Save" }] },
					{ id: "view", label: "View", items: [{ id: "zoom", label: "Zoom", checked: true }] },
				],
			}),
		]);
		expect(markup).toContain("tsp-menubar sf-menubar tsp-menubar-pill");
		expect(markup).toContain("tsp-mb-mark");
		expect(markup).toContain('data-menu="file"');
		expect(markup).toContain('aria-expanded="true"');
		expect(markup).toContain("tsp-mb-pop");
		expect(markup).toContain("New");
		expect(markup).toContain("tsp-menu-separator");
		expect(markup).toContain("tsp-menu-item");
	});

	it("draws nav pills and links with counts, icons, sub panels and underline", () => {
		const pills = render([
			node("nav", "nav", {
				active: "files",
				items: [
					{ id: "home", label: "Home", icon: "folder" },
					{ id: "files", label: "Files", count: 3, items: [{ id: "recent", label: "Recent" }] },
				],
			}),
		]);
		expect(pills).toContain("tsp-nav sf-nav tsp-nav-pills");
		expect(pills).toContain("tsp-nav-bar inked");
		expect(pills).toContain("tsp-nav-item on");
		expect(pills).toContain("tsp-nav-count");
		expect(pills).toContain("tsp-nav-ink");
		expect(pills).toContain('aria-current="page"');
		const links = render([
			node("nav", "nav", {
				variant: "links",
				open: "files",
				items: [
					{
						id: "files",
						label: "Files",
						items: [{ id: "recent", label: "Recent", detail: "Recently opened", icon: "clock" }],
					},
				],
			}),
		]);
		expect(links).toContain("tsp-nav-links");
		expect(links).toContain("tsp-nav-pop");
		expect(links).toContain("tsp-nav-entry");
		expect(links).toContain("Recently opened");
		expect(links).toContain("tsp-nav-detail");
	});
});

describe("carousel", () => {
	it("draws slides, track index, captions, arrows, dots and strip", () => {
		const slides = [
			node("s1", "text", { text: "First", title: "One" }),
			node("s2", "text", { text: "Second", title: "Two" }),
		];
		const peek = render([node("c", "carousel", { index: 1, variant: "peek" }, slides)]);
		expect(peek).toContain("tsp-carousel sf-carousel tsp-carousel-peek");
		expect(peek).toContain('data-variant="peek"');
		expect(peek).toContain("--tsp-carousel-i:1");
		expect(peek).toContain("tsp-carousel-slide on");
		expect(peek).toContain("tsp-carousel-count");
		expect(peek).toContain("2 / 2");
		expect(peek).toContain("Two");
		const arrows = render([node("c", "carousel", { variant: "arrows", loop: true }, slides)]);
		expect(arrows).toContain("tsp-carousel-arrows");
		expect(arrows).toContain("tsp-carousel-dots");
		const strip = render([node("c", "carousel", { variant: "strip", h: 120 }, slides)]);
		expect(strip).toContain("tsp-carousel-strip");
		expect(strip).toContain("tsp-carousel-thumb");
		expect(strip).toContain("--tsp-carousel-h:120px");
	});
});

describe("layout common props and surface metadata", () => {
	it("handles basis ch/lines, max.h clip, void stacks, unknown classes, href and data-role", () => {
		const markup = render([
			node("col", "col", { basis: "20ch" }, [
				node("row", "row", { basis: "4lines", gap: "huge", align: "weird", justify: "edge" }, [
					node("t", "text", { text: "hello", href: "https://example.com" }),
				]),
				node("empty", "col", {}, []),
				node("clipped", "col", { max: { h: "3lines" } }, [
					node("inner", "text", { text: "line", role: "zeta.composer.context" }),
				]),
			]),
		]);
		expect(markup).toContain("flex-basis:calc(20 * var(--tsp-cw, 1ch))");
		expect(markup).toContain("flex-basis:calc(4 * var(--tsp-line-height, 1.5em))");
		expect(markup).toContain("tsp-gap-huge");
		expect(markup).toContain("tsp-align-weird");
		expect(markup).toContain("tsp-justify-edge");
		expect(markup).toContain("tsp-void sf-void");
		expect(markup).toContain("tsp-clip sf-clip");
		expect(markup).toContain('data-tsp-clip="true"');
		expect(markup).toContain('data-href="https://example.com"');
		expect(markup).toContain('data-role="zeta.composer.context"');
		expect(markup).not.toContain(' role="zeta.composer.context"');
	});

	it("emits surface role/app/scope/mode/kept on root and regions and chat styling", () => {
		const markup = render(
			[
				node("root", "col", {}, [
					node("main", "col", {}, [node("t", "text", { text: "hi" })]),
					node("dock", "col", {}, []),
				]),
			],
			{
				surface: {
					surfaceRole: "omp.session",
					surfaceApp: "hermes",
					surfaceChat: true,
					surfaceMode: "screen",
					surfaceKept: true,
					font: "sans",
				},
			},
		);
		expect(markup).toContain('data-surface="omp.session"');
		expect(markup).toContain('data-app="hermes"');
		expect(markup).toContain('data-mode="screen"');
		expect(markup).toContain('data-kept="true"');
		expect(markup).toContain('data-tsp-chat="true"');
		expect(markup).toContain("tsp-chat sf-chat");
		expect(markup).toContain("tsp-sans sf-sans");
		expect(markup).toContain("sf-region sf-main");
		expect(markup).toMatch(/data-tsp-region="main"[\s\S]*?data-scope="/);
	});
});

describe("settings wiring and performance hooks", () => {
	it("folds thinking blocks with an expandable disclosure default and no forced CSS hide", () => {
		const nodes = [
			node("think", "section", { role: "zeta.thinking", head: "Thought" }, [
				node("body", "text", { text: "secret reasoning" }),
			]),
		];
		const folded = render(nodes, { settings: { foldThinking: true } });
		expect(folded).toContain('data-tsp-foldthinking="true"');
		expect(folded).toContain('aria-expanded="false"');
		expect(folded).not.toContain("secret reasoning");
		const open = render(nodes, { settings: { foldThinking: false } });
		expect(open).toContain('data-open="true"');
		expect(open).toContain("secret reasoning");
		expect(CSS).not.toMatch(/data-tsp-foldthinking="true"[^{]*\{[^}]*display:\s*none/);
		expect(CSS).toContain('[data-role="zeta.composer.context"]');
		expect(CSS).toContain('[data-role="zeta.composer.usage"]');
		expect(CSS).toContain('[data-role="zeta.status"]');
		expect(CSS).toContain('[data-role^="omp.thinking"]');
	});

	it("renders content-visibility and sans rules in the host sheet", () => {
		expect(CSS).toContain("content-visibility: auto");
		expect(CSS).toContain("contain-intrinsic-size");
		expect(CSS).toContain("--tsp-sans-line");
		expect(CSS).toContain("min-width: 0");
		expect(CSS).toContain(".tsp-clip.tsp-clipped");
		expect(CSS).toContain("tsp-picker-flow-up");
	});
});

describe("select keys-only search and picker windows", () => {
	it("draws query, cursor, count, empty text and fuzzy hits without an input", () => {
		const markup = render([
			node("sel", "select", {
				label: "Model",
				search: true,
				open: true,
				query: "bt",
				cursor: 1,
				total: 10,
				value: "beta",
				options: [
					{ value: "alpha", label: "Alpha", group: "A", icon: "folder" },
					{ value: "beta", label: "Beta", group: "B" },
				],
			}),
		]);
		expect(markup).not.toContain("<input");
		expect(markup).toContain("tsp-select-q");
		expect(markup).toContain('class="tsp-select-caret"');
		expect(markup).toContain(">b<span");
		expect(markup).toContain("</span>t</span>");
		expect(markup).toContain("2 of 10");
		expect(markup).toContain('<mark class="tsp-hit">B</mark>e<mark class="tsp-hit">t</mark>a');
		expect(markup).toContain('data-icon="folder"');
		const empty = render([
			node("sel", "select", { search: true, open: true, query: "zz", empty: "Nothing here", options: [] }),
		]);
		expect(empty).toContain("Nothing here");
	});

	it("virtualizes picker cards with the cards row height and mirrors flow up", () => {
		expect(PICKER_ROW_HEIGHT.cards).toBe(54);
		const items = Array.from({ length: 200 }, (_, index) => ({
			id: `m${index}`,
			label: `Model ${index}`,
		}));
		const cards = render([
			node("picker", "picker", {
				title: "Models",
				layout: "cards",
				query: "",
				items,
				order: items.map(item => item.id),
				window: { at: 1000, size: 1000 },
			}),
		]);
		expect(pickerWindowSpec({ window: { at: 0, size: 1000 } })).toEqual({ at: 0, size: 1000 });
		expect(cards).toContain('data-layout="cards"');
		expect(cards).toContain('data-windowed="true"');
		expect(cards).toContain('data-virtualized="true"');
		expect(cards).toContain("tsp-picker-placeholder-card");
		expect(cards).toContain("tsp-picker-cards");
		expect((cards.match(/data-item-id="m/g) ?? []).length).toBeLessThan(60);
		const flow = render([
			node("picker", "picker", {
				title: "Up",
				query: "",
				flow: "up",
				items: [
					{ id: "a", label: "A" },
					{ id: "b", label: "B" },
					{ id: "c", label: "C" },
				],
				order: ["a", "b", "c"],
			}),
		]);
		expect(flow).toContain("tsp-picker-flow-up");
		expect(flow).toContain('data-flow="up"');
		expect(flow.indexOf('data-item-id="c"')).toBeLessThan(flow.indexOf('data-item-id="a"'));
	});
});

describe("meter part tokens and threshold level", () => {
	it("colors parts from their token and emits data-level", () => {
		const markup = render([
			node("m", "meter", {
				value: 0.85,
				thresholds: { warn: 0.5, bad: 0.8 },
				parts: [
					{ value: 0.4, token: "info" },
					{ value: 0.2, token: "track" },
				],
			}),
		]);
		expect(markup).toContain('data-level="bad"');
		expect(markup).toContain('data-token="info"');
		expect(markup).toContain("var(--tsp-tok-info, var(--tsp-info, var(--tsp-accent)))");
		expect(markup).toContain("tsp-meter-part-gap");
	});
});

describe("unknown icons", () => {
	it("draws a fallback glyph instead of a blank icon", () => {
		const markup = render([node("ic", "icon", { name: "not-a-real-icon" })]);
		expect(markup).toContain('data-fallback="true"');
		expect(markup).toContain("◇");
	});
});
