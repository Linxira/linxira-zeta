// Copyright 2026, Linxira OS.
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import {
	TSP_MAX_STYLESHEET_BYTES,
	TSP_MAX_STYLESHEET_TOTAL_BYTES,
	isStylesheetName,
	scopeStylesheet,
	scopeStylesheetDetailed,
	scopeStylesheets,
	utf8ByteLength,
} from "./style-scope";

const SCOPE = ":r0:";
const PREFIX = `:where([data-tsp-scope="${SCOPE}"])`;

/** A syntactically valid sheet of exactly `bytes` UTF-8 bytes. */
function paddedSheet(bytes: number): string {
	const rule = ".x{color:red}";
	return rule + " ".repeat(bytes - rule.length);
}

describe("utf8ByteLength", () => {
	it("counts UTF-8 bytes, including surrogate pairs", () => {
		expect(utf8ByteLength("abc")).toBe(3);
		expect(utf8ByteLength("界")).toBe(3);
		expect(utf8ByteLength("🧲")).toBe(4);
		expect(utf8ByteLength("a界🧲")).toBe(8);
		expect(utf8ByteLength("\ud800")).toBe(3);
	});
});

describe("stylesheet names", () => {
	it("accepts the wire grammar and rejects path-like names", () => {
		expect(isStylesheetName("theme")).toBe(true);
		expect(isStylesheetName("zeta-theme_2")).toBe(true);
		expect(isStylesheetName("")).toBe(false);
		expect(isStylesheetName("bad name")).toBe(false);
		expect(isStylesheetName("../theme")).toBe(false);
		expect(isStylesheetName("x".repeat(65))).toBe(false);
	});
});

describe("scopeStylesheet", () => {
	it("prefixes selectors with zero-specificity :where and maps document roots", () => {
		const css = scopeStylesheet(
			".card{color:red}:root{--tone:red}html body .x{padding:1px}body.dark>.y{margin:0}",
			SCOPE,
		);
		expect(css).toContain(`${PREFIX} .card{color:red}`);
		expect(css).toContain(`${PREFIX}{--tone:red}`);
		expect(css).not.toContain("html body");
		expect(css).toContain(`${PREFIX}.dark>.y{margin:0}`);
		expect(css).not.toContain(`[data-tsp-scope="${SCOPE}"] .card`);
	});

	it("lets a root rule theme the surface but not reposition the pane", () => {
		const result = scopeStylesheetDetailed(
			":root{position:fixed;inset:0;z-index:99999;color:red;--tone:blue}.card{position:fixed;inset:0}",
			SCOPE,
			"theme",
		);
		expect(result.css).toContain(`${PREFIX}{color:red;--tone:blue}`);
		expect(result.css).not.toContain(":root");
		expect(result.css).not.toContain("position:fixed");
		expect(result.css).not.toContain("inset:0;z-index");
		// Children are confined by paint containment; fixed is dropped and reported.
		expect(result.css).toContain(`${PREFIX} .card{inset:0}`);
		expect(result.errors.some(error => error.message.includes("position: fixed"))).toBe(true);
	});

	it("keeps nested conditional and scope blocks", () => {
		const css = scopeStylesheet(
			"@media (min-width: 1px){.a{color:red}}@supports (display:grid){.b{display:grid}}@scope{:scope{--x:1}.c{color:blue}}",
			SCOPE,
		);
		expect(css).toContain(`@media (min-width: 1px){${PREFIX} .a{color:red}}`);
		expect(css).toContain(`@supports (display:grid){${PREFIX} .b{display:grid}}`);
		expect(css).toContain(`${PREFIX}{--x:1}`);
		expect(css).toContain(`${PREFIX} .c{color:blue}`);
	});

	it("namespaces layer blocks and statements while preserving order", () => {
		const css = scopeStylesheetDetailed(
			"@layer reset, guest;@layer guest{.a{color:red}}@layer{.b{color:blue}}",
			SCOPE,
			"theme",
		).css;
		expect(css).toContain("@layer tsp-l-_r0_-theme-reset,tsp-l-_r0_-theme-guest;");
		expect(css).toContain(`@layer tsp-l-_r0_-theme-guest{${PREFIX} .a{color:red}}`);
		expect(css).toContain(`@layer{${PREFIX} .b{color:blue}}`);
	});

	it("keeps sheet-owned @keyframes private and rewrites animation references", () => {
		const result = scopeStylesheetDetailed(
			[
				"@keyframes spin{from{opacity:0;background:url(https://x/a.png)}to{opacity:1}}",
				".a{animation:spin 1s ease-in-out infinite}",
				".b{animation-name:spin, global-pulse}",
				".c{animation:global-pulse 2s, spin 200ms linear}",
				".d{-webkit-animation:spin 1s}",
			].join(""),
			SCOPE,
			"motion",
		);
		expect(result.css).toContain("@keyframes tsp-kf-_r0_-motion-spin{from{opacity:0}to{opacity:1}}");
		expect(result.css).toContain(
			`${PREFIX} .a{animation:tsp-kf-_r0_-motion-spin 1s ease-in-out infinite}`,
		);
		expect(result.css).toContain(`${PREFIX} .b{animation-name:tsp-kf-_r0_-motion-spin, global-pulse}`);
		expect(result.css).toContain(
			`${PREFIX} .c{animation:global-pulse 2s, tsp-kf-_r0_-motion-spin 200ms linear}`,
		);
		expect(result.css).toContain(`${PREFIX} .d{-webkit-animation:tsp-kf-_r0_-motion-spin 1s}`);
		expect(result.errors.some(error => error.message.includes("url()"))).toBe(true);
		expect(result.errors.every(error => error.sheet === "motion")).toBe(true);
	});

	it("keeps the native palette's @scope theme", () => {
		const css = scopeStylesheet(
			"@scope{:scope{color-scheme:dark;--tsp-theme-text:rgb(1,2,3)}.tsp-tok-text{color:var(--tsp-theme-text)}.tsp-tok-background{background-color:rgb(4,5,6)}}",
			SCOPE,
		);
		expect(css).toContain(`${PREFIX}{color-scheme:dark;--tsp-theme-text:rgb(1,2,3)}`);
		expect(css).toContain(`${PREFIX} .tsp-tok-text{color:var(--tsp-theme-text)}`);
		expect(css).toContain(`${PREFIX} .tsp-tok-background{background-color:rgb(4,5,6)}`);
	});

	it("drops document-global at-rules, resource loads and fixed/var positions with errors", () => {
		const result = scopeStylesheetDetailed(
			[
				"@import url(https://example.com/x.css);",
				"@font-face{font-family:x;src:url(https://example.com/x.woff2)}",
				"@page{margin:0}",
				"@property --x{syntax:'<length>';inherits:false;initial-value:0}",
				".remote{background:url(https://example.com/x.png)}",
				".local{background:url('data:image/png;base64,AA')}",
				".fixed{position:fixed;inset:0}",
				".varpos{position:var(--where)}",
				".escaped{background:\\75 rl(https://example.com/x.png)}",
				".drag{-webkit-app-region:drag;app-region:drag;color:red}",
				".fn{background:image('https://example.com/x.png');color:green}",
				".attr{content:attr(data-x);color:orange}",
				".script{background:javascript:alert(1);color:purple}",
			].join(""),
			SCOPE,
			"limits",
		);
		const css = result.css;
		expect(css).not.toContain("@import");
		expect(css).not.toContain("@font-face");
		expect(css).not.toContain("@page");
		expect(css).not.toContain("@property");
		expect(css).not.toContain("https://example.com");
		expect(css).not.toContain("url(");
		expect(css).not.toContain(".local");
		expect(css).not.toContain("position:fixed");
		expect(css).not.toContain(".varpos");
		expect(css).not.toContain(".escaped");
		expect(css).toContain(`${PREFIX} .drag{color:red}`);
		expect(css).not.toContain("app-region");
		expect(css).toContain(`${PREFIX} .fn{color:green}`);
		expect(css).toContain(`${PREFIX} .attr{color:orange}`);
		expect(css).toContain(`${PREFIX} .script{color:purple}`);
		expect(css).not.toContain("attr(");
		expect(css).not.toContain("javascript:");
		const messages = result.errors.map(error => error.message);
		expect(messages.filter(message => message.includes("url()")).length).toBeGreaterThanOrEqual(3);
		expect(messages).toContain("position: fixed dropped");
		expect(messages).toContain("position: var() dropped");
		expect(result.errors.every(error => error.line >= 1 && error.column >= 1)).toBe(true);
	});

	it("does not let a selector reach a surface sibling", () => {
		const css = scopeStylesheet(
			[
				"+ .outside{color:red}",
				"~ .outside{color:red}",
				":root + .outside{color:red}",
				":root:has(+ .outside){color:red}",
				"| .outside{color:red}",
				">>> .outside{color:red}",
				".inside>.x{color:blue}",
			].join(""),
			SCOPE,
		);
		expect(css).not.toContain(".outside");
		expect(css).toContain(`${PREFIX} .inside>.x{color:blue}`);
	});

	it("drops a malformed header instead of emitting it unscoped", () => {
		const css = scopeStylesheet(
			".safe{color:red}@media x} .evil{background:url(https://example.com/x)} .later{color:blue}",
			SCOPE,
		);
		expect(css).toContain(`${PREFIX} .safe{color:red}`);
		expect(css).toContain(`${PREFIX} .later{color:blue}`);
		expect(css).not.toContain(".evil");
		expect(css).not.toContain("https://example.com");
	});

	it("keeps a selector list spread over lines", () => {
		const css = scopeStylesheet(".card,\n  .panel{color:red}", SCOPE);
		expect(css).toContain(`${PREFIX} .card,${PREFIX} .panel{color:red}`);
	});

	it("drops comments and malformed tails without losing earlier rules", () => {
		const css = scopeStylesheet(".a{color:red}/* a comment */ .b{color:blue} .tail{", SCOPE);
		expect(css).toContain(`${PREFIX} .a{color:red}`);
		expect(css).toContain(`${PREFIX} .b{color:blue}`);
		expect(css).not.toContain("comment");
	});

	it("reports line and column for dropped declarations", () => {
		const result = scopeStylesheetDetailed(".a{color:red}\n.b{\n  background:url(https://x/y.png)\n}", SCOPE, "layout");
		expect(result.errors).toHaveLength(1);
		expect(result.errors[0]).toMatchObject({ sheet: "layout", line: 3, column: 3 });
		expect(result.errors[0]!.message).toContain("url()");
	});
});

describe("scopeStylesheets", () => {
	it("enforces the per-sheet and per-surface byte budgets", () => {
		expect(TSP_MAX_STYLESHEET_BYTES * 4).toBe(TSP_MAX_STYLESHEET_TOTAL_BYTES);
		const sheet = paddedSheet(TSP_MAX_STYLESHEET_BYTES);
		const styles = new Map([
			["one", sheet],
			["two", sheet],
			["three", sheet],
			["four", sheet],
			["five", sheet],
			["huge", "b".repeat(TSP_MAX_STYLESHEET_BYTES + 1)],
			["bad name", ".x{}"],
		]);
		const scoped = scopeStylesheets(styles, SCOPE);
		expect(scoped.map(item => item.name)).toEqual(["one", "two", "three", "four"]);
	});

	it("lets a later small sheet through when the budget allows it", () => {
		const styles = new Map([
			["one", paddedSheet(60 * 1024)],
			["two", ".x{color:red}"],
		]);
		expect(scopeStylesheets(styles, SCOPE).map(item => item.name)).toEqual(["one", "two"]);
	});
});
