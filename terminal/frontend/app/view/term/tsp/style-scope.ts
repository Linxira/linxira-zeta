// Copyright 2026, Linxira OS.
// SPDX-License-Identifier: Apache-2.0

/**
 * Guest stylesheet limits and per-surface scoping.
 *
 * A TSP program installs stylesheets with `s`; the wire contract says their
 * selectors are confined to the surface and that one surface may hold at most
 * 256 KiB of CSS across every sheet. The host enforces the limits when it
 * stores a sheet; this module also scopes a stored sheet before it reaches the
 * document.
 *
 * The scoper confines selectors with a zero-specificity `:where([data-tsp-scope=…])`
 * prefix so a guest sheet does not inflate its specificity over the host's
 * rules. A sheet's own `@keyframes` become private to its scope and sheet,
 * named `@layer` blocks are namespaced per surface while keeping cascade
 * order, and declarations that reach outside the surface (`url()`,
 * `position: fixed`, `position: var()`) are dropped and reported.
 */

import { TSP_MAX_STYLESHEET_BYTES, TSP_MAX_STYLESHEET_TOTAL_BYTES } from "./protocol";

export { TSP_MAX_STYLESHEET_BYTES, TSP_MAX_STYLESHEET_TOTAL_BYTES } from "./protocol";

/** Attribute the surface root and its scoped `<style>` elements carry. */
export const TSP_STYLE_SCOPE_ATTR = "data-tsp-scope";
/** Sheet names the wire permits: 1–64 of `A-Z a-z 0-9 _ -`. */
export const TSP_STYLESHEET_NAME = /^[A-Za-z0-9_-]{1,64}$/;

/** One dropped declaration or rejected construct, reported to the guest. */
export interface TspStyleError {
	readonly sheet: string;
	readonly message: string;
	/** 1-based line in the original sheet. */
	readonly line: number;
	/** 1-based column in the original sheet. */
	readonly column: number;
}

/** The scoped CSS plus every dropped-declaration diagnostic. */
export interface TspScopedStylesheetResult {
	readonly css: string;
	readonly errors: readonly TspStyleError[];
}

/** At-rules whose block holds ordinary style rules. */
const NESTING_AT_RULES: Readonly<Record<string, true>> = {
	media: true,
	supports: true,
	container: true,
	"starting-style": true,
};
/** Declaration properties that can execute or bind to host objects. */
const FORBIDDEN_PROPERTIES: Readonly<Record<string, true>> = {
	behavior: true,
	"-moz-binding": true,
	// Electron/Chromium window-drag regions: a surface must not move the
	// host window from guest CSS.
	"-webkit-app-region": true,
	"app-region": true,
};
const PROPERTY = /^(?:--[A-Za-z0-9_-]+|-?[A-Za-z][A-Za-z0-9-]*)$/;
/**
 * Properties a rule whose subject is the surface root may set. The root is the
 * only element paint containment cannot contain, so a guest theme can paint
 * and inherit tokens there but cannot reposition the pane or raise it above
 * the host chrome. Native palette CSS only needs custom properties and
 * `color-scheme`; the inherited typography properties keep user themes useful.
 */
const ROOT_SAFE_PROPERTY =
	/^(?:--[A-Za-z0-9_-]+|color-scheme|color|background|background-color|background-image|font|font-family|font-size|font-style|font-variant|font-weight|line-height|letter-spacing|word-spacing|text-align|text-transform|text-rendering|white-space|word-break|overflow-wrap|direction|writing-mode|tab-size|caret-color|accent-color|opacity)$/i;
const ROOT_SELECTOR = /^(?::root|html|body|:scope)(?![\w-])/i;
const NEXT_ROOT_SELECTOR = /^\s*(?:(?:>|~|\+)\s*)?(?::root|html|body|:scope)(?![\w-])/i;
const URL_FUNCTION = /url\s*\(/i;
const IMAGE_SET_FUNCTION = /-?webkit-image-set\s*\(|image-set\s*\(/i;
/** Image functions that can take a URL as a string, and attribute substitution. */
const STRING_URL_FUNCTION = /(?:^|[^-\w])(?:image|element|attr)\s*\(|-moz-element\s*\(/i;
const SCRIPT_SCHEME = /(?:javascript|vbscript|progid)\s*:/i;
const KEYFRAMES_HEADER = /^@(?:-[a-z]+-)?keyframes\s+([A-Za-z_][\w-]*)\s*$/i;
const KEYFRAME_SELECTOR = /^(?:from|to|\d+(?:\.\d+)?%)(?:\s*,\s*(?:from|to|\d+(?:\.\d+)?%))*$/i;

/** UTF-8 byte length without allocating an encoded copy. */
export function utf8ByteLength(text: string): number {
	let bytes = 0;
	for (let index = 0; index < text.length; index++) {
		const code = text.charCodeAt(index);
		if (code < 0x80) bytes += 1;
		else if (code < 0x800) bytes += 2;
		else if (code >= 0xd800 && code <= 0xdbff && index + 1 < text.length) {
			const next = text.charCodeAt(index + 1);
			if (next >= 0xdc00 && next <= 0xdfff) {
				bytes += 4;
				index++;
			} else {
				bytes += 3;
			}
		} else bytes += 3;
	}
	return bytes;
}

/** True when `name` is a wire-legal stylesheet name. */
export function isStylesheetName(name: unknown): name is string {
	return typeof name === "string" && TSP_STYLESHEET_NAME.test(name);
}

export interface TspScopedStylesheet {
	readonly name: string;
	readonly css: string;
}

/**
 * Scope every sheet of one surface, dropping names/sizes the host should have
 * rejected already. The 256 KiB total is counted over the stored source, so a
 * caller cannot bypass it by handing the renderer an unbounded map.
 */
export function scopeStylesheets(
	styles: ReadonlyMap<string, string> | undefined,
	scope: string,
): readonly TspScopedStylesheet[] {
	if (!styles || styles.size === 0) return [];
	const out: TspScopedStylesheet[] = [];
	let total = 0;
	for (const [name, css] of styles) {
		if (!isStylesheetName(name) || typeof css !== "string" || css.length === 0) continue;
		const bytes = utf8ByteLength(css);
		if (bytes > TSP_MAX_STYLESHEET_BYTES || total + bytes > TSP_MAX_STYLESHEET_TOTAL_BYTES) continue;
		total += bytes;
		const scoped = scopeStylesheet(css, scope);
		if (scoped) out.push({ name, css: scoped });
	}
	return out;
}

/** Rewrite every selector of a sheet so it matches only inside `scope`. */
export function scopeStylesheet(css: string, scope: string): string {
	return scopeStylesheetDetailed(css, scope).css;
}

/** Rewrite a sheet and report every declaration dropped as reaching outside the surface. */
export function scopeStylesheetDetailed(css: string, scope: string, sheetName = ""): TspScopedStylesheetResult {
	if (typeof css !== "string" || css.length === 0) return { css: "", errors: [] };
	const scopeToken = sanitizeIdent(scope) || "s";
	const sheetToken = sheetName ? sanitizeIdent(sheetName) : "";
	const prefix = `:where([${TSP_STYLE_SCOPE_ATTR}="${cssString(scope)}"])`;
	const clean = stripComments(css);
	if (!clean.trim()) return { css: "", errors: [] };
	const lineStarts = computeLineStarts(clean);
	const keyframeSuffix = sheetToken ? `-${sheetToken}` : "";
	const privateKeyframe = (name: string) =>
		`tsp-kf-${scopeToken}${keyframeSuffix}-${sanitizeIdent(name) || "anim"}`;
	const layerPrefix = `tsp-l-${scopeToken}${keyframeSuffix}-`;
	const ownKeyframes = collectKeyframeNames(clean);
	const ctx: ParseContext = {
		prefix,
		sheetName,
		clean,
		lineStarts,
		errors: [],
		ownKeyframes,
		privateKeyframe,
		layerPrefix,
	};
	const out = parseRules(clean, ctx);
	return { css: out, errors: ctx.errors };
}

interface ParseContext {
	readonly prefix: string;
	readonly sheetName: string;
	readonly clean: string;
	readonly lineStarts: readonly number[];
	readonly errors: TspStyleError[];
	readonly ownKeyframes: ReadonlySet<string>;
	readonly privateKeyframe: (name: string) => string;
	readonly layerPrefix: string;
}

/** A quoted CSS string value; `useId` values may contain punctuation React chose. */
function cssString(value: string): string {
	return value.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/[\r\n\f]/g, " ");
}

/** Keep only CSS identifier characters for private animation/layer names. */
function sanitizeIdent(value: string): string {
	return value.replace(/[^A-Za-z0-9_-]/g, "_").replace(/^(\d)/, "_$1");
}

/** Line-start offsets for 1-based diagnostic positions. */
function computeLineStarts(text: string): number[] {
	const starts = [0];
	for (let index = 0; index < text.length; index++) {
		if (text[index] === "\n") starts.push(index + 1);
	}
	return starts;
}

/** Report one dropped declaration at its source offset. */
function reportError(ctx: ParseContext, offset: number, message: string): void {
	const clamped = Math.max(0, Math.min(ctx.clean.length, offset));
	let low = 0;
	let high = ctx.lineStarts.length - 1;
	while (low < high) {
		const mid = (low + high + 1) >> 1;
		if (ctx.lineStarts[mid]! <= clamped) low = mid;
		else high = mid - 1;
	}
	ctx.errors.push({
		sheet: ctx.sheetName,
		message,
		line: low + 1,
		column: clamped - ctx.lineStarts[low]! + 1,
	});
}

/** Remove comments while preserving offsets and line numbers. */
function stripComments(css: string): string {
	let out = "";
	let index = 0;
	while (index < css.length) {
		const char = css[index];
		if (char === '"' || char === "'") {
			const end = skipString(css, index);
			out += css.slice(index, end);
			index = end;
		} else if (char === "/" && css[index + 1] === "*") {
			const end = css.indexOf("*/", index + 2);
			const stop = end < 0 ? css.length : end + 2;
			for (let at = index; at < stop; at++) out += css[at] === "\n" ? "\n" : " ";
			index = stop;
		} else {
			out += char;
			index++;
		}
	}
	return out;
}

/** Index after the closing quote of the string starting at `start`. */
function skipString(css: string, start: number): number {
	const quote = css[start];
	let index = start + 1;
	while (index < css.length) {
		const char = css[index];
		if (char === "\\") {
			index += 2;
			continue;
		}
		index++;
		if (char === quote) return index;
	}
	return css.length;
}

/** Split on `separator` at the top level, respecting strings and brackets. */
function splitTopLevel(text: string, separator: string): string[] {
	return splitTopLevelEntries(text, separator).map(entry => entry.text);
}

interface SplitEntry {
	readonly text: string;
	readonly start: number;
}

/** Split on `separator` at the top level, keeping each part's source offset. */
function splitTopLevelEntries(text: string, separator: string): SplitEntry[] {
	const parts: SplitEntry[] = [];
	let start = 0;
	let parens = 0;
	let brackets = 0;
	for (let index = 0; index < text.length; index++) {
		const char = text[index];
		if (char === '"' || char === "'") {
			index = skipString(text, index) - 1;
			continue;
		}
		if (char === "(") parens++;
		else if (char === ")") parens = Math.max(0, parens - 1);
		else if (char === "[") brackets++;
		else if (char === "]") brackets = Math.max(0, brackets - 1);
		else if (char === separator && parens === 0 && brackets === 0) {
			parts.push({ text: text.slice(start, index), start });
			start = index + 1;
		}
	}
	parts.push({ text: text.slice(start), start });
	return parts;
}

/** Collect every `@keyframes` name in a sheet before rewriting animation references. */
function collectKeyframeNames(css: string): ReadonlySet<string> {
	const names = new Set<string>();
	const pattern = /@(?:-[a-z]+-)?keyframes\s+([A-Za-z_][\w-]*)/gi;
	let match: RegExpExecArray | null;
	while ((match = pattern.exec(css)) !== null) {
		if (match[1]) names.add(match[1]);
	}
	return names;
}

/** Parse a block of rules and return the scoped CSS. */
function parseRules(css: string, ctx: ParseContext, baseOffset = 0): string {
	let out = "";
	let index = 0;
	while (index < css.length) {
		while (index < css.length && /\s/.test(css[index]!)) index++;
		if (index >= css.length) break;
		if (css[index] === "}") {
			index++;
			continue;
		}
		const headerStart = index;
		let open = -1;
		let statementEnd = -1;
		let parens = 0;
		let brackets = 0;
		for (; index < css.length; index++) {
			const char = css[index]!;
			if (char === '"' || char === "'") {
				index = skipString(css, index) - 1;
				continue;
			}
			if (char === "(") parens++;
			else if (char === ")") parens = Math.max(0, parens - 1);
			else if (char === "[") brackets++;
			else if (char === "]") brackets = Math.max(0, brackets - 1);
			else if (parens === 0 && brackets === 0) {
				if (char === "{") {
					open = index;
					break;
				}
				if (char === ";") {
					statementEnd = index;
					break;
				}
			}
		}
		if (open < 0) {
			// A statement at-rule (`@layer a, b;`) or a malformed tail.
			if (statementEnd >= 0) {
				const statement = css.slice(headerStart, statementEnd).trim();
				const layer = /^@layer\s+(.+)$/i.exec(statement);
				if (layer) {
					const names = splitTopLevel(layer[1]!, ",")
						.map(part => namespaceLayer(part, ctx.layerPrefix))
						.filter((name): name is string => name !== undefined);
					if (names.length > 0) out += `@layer ${names.join(",")};`;
				}
				index = statementEnd + 1;
			} else break;
			continue;
		}
		const header = css.slice(headerStart, open).trim();
		let depth = 1;
		let close = open + 1;
		for (; close < css.length; close++) {
			const char = css[close]!;
			if (char === '"' || char === "'") {
				close = skipString(css, close) - 1;
				continue;
			}
			if (char === "{") depth++;
			else if (char === "}") {
				depth--;
				if (depth === 0) break;
			}
		}
		if (depth !== 0) break; // unbalanced block: drop the rest
		const body = css.slice(open + 1, close);
		const bodyOffset = baseOffset + open + 1;
		index = close + 1;
		// A `}` before the block opens means the input was malformed; emitting
		// that header would let it close our rule and leave the following rule
		// unscoped. Never echo a brace or statement separator from a header.
		if (!header || /[{};]/.test(header)) continue;
		if (header.startsWith("@")) {
			const name = /^@([A-Za-z-]+)/.exec(header)?.[1]?.toLowerCase();
			if (name === "scope") {
				// A prelude would make `:scope` mean something else; the native
				// palette uses the implicit form, which scopes to our prefix.
				if (/^@scope\s*$/i.test(header)) out += parseRules(body, ctx, bodyOffset);
			} else if (name === "layer") {
				const layerName = header.replace(/^@layer\b/i, "").trim();
				const inner = parseRules(body, ctx, bodyOffset);
				if (!inner) continue;
				if (!layerName) {
					out += `@layer{${inner}}`;
				} else {
					const namespaced = namespaceLayer(layerName, ctx.layerPrefix);
					if (namespaced) out += `@layer ${namespaced}{${inner}}`;
				}
			} else if (name === "keyframes" || /^@-[a-z]+-keyframes$/i.test(header)) {
				const match = KEYFRAMES_HEADER.exec(header);
				const original = match?.[1];
				if (!original) continue;
				const frames = parseKeyframeFrames(body, ctx, bodyOffset);
				if (frames) out += `@keyframes ${ctx.privateKeyframe(original)}{${frames}}`;
			} else if (name && NESTING_AT_RULES[name]) {
				const inner = parseRules(body, ctx, bodyOffset);
				if (inner) out += `${header}{${inner}}`;
			}
			// Every other at-rule (`@import`, `@font-face`, `@page`,
			// `@property`, …) is dropped: it either loads a resource or
			// registers a document-global name the guest must not own.
			continue;
		}
		const selectors = scopeSelectorList(header, ctx.prefix);
		if (selectors.root.length > 0) {
			const declarations = sanitizeDeclarations(body, bodyOffset, true, ctx);
			if (declarations) out += `${selectors.root.join(",")}{${declarations}}`;
		}
		if (selectors.descendant.length > 0) {
			const declarations = sanitizeDeclarations(body, bodyOffset, false, ctx);
			if (declarations) out += `${selectors.descendant.join(",")}{${declarations}}`;
		}
	}
	return out;
}

/** Namespace one layer name (`a.b` -> `<prefix>a.b`); anonymous names stay empty. */
function namespaceLayer(raw: string, prefix: string): string | undefined {
	const name = raw.trim();
	if (!name) return undefined;
	const segments = name.split(".");
	if (segments.some(segment => !/^[A-Za-z0-9_-]+$/.test(segment))) return undefined;
	segments[0] = `${prefix}${segments[0]}`;
	return segments.join(".");
}

/** Parse the frame blocks of an `@keyframes` body. */
function parseKeyframeFrames(css: string, ctx: ParseContext, baseOffset: number): string {
	let out = "";
	let index = 0;
	while (index < css.length) {
		while (index < css.length && /\s/.test(css[index]!)) index++;
		if (index >= css.length) break;
		if (css[index] === "}") {
			index++;
			continue;
		}
		const headerStart = index;
		let open = -1;
		for (; index < css.length; index++) {
			const char = css[index]!;
			if (char === '"' || char === "'") {
				index = skipString(css, index) - 1;
				continue;
			}
			if (char === "{") {
				open = index;
				break;
			}
			if (char === "}") break;
		}
		if (open < 0) break;
		const header = css.slice(headerStart, open).trim();
		let depth = 1;
		let close = open + 1;
		for (; close < css.length; close++) {
			const char = css[close]!;
			if (char === '"' || char === "'") {
				close = skipString(css, close) - 1;
				continue;
			}
			if (char === "{") depth++;
			else if (char === "}") {
				depth--;
				if (depth === 0) break;
			}
		}
		if (depth !== 0) break;
		const body = css.slice(open + 1, close);
		index = close + 1;
		if (!KEYFRAME_SELECTOR.test(header)) continue;
		const declarations = sanitizeDeclarations(body, baseOffset + open + 1, false, ctx);
		if (declarations) out += `${header}{${declarations}}`;
	}
	return out;
}

interface ScopedSelectorList {
	/** Selectors whose subject is the surface root itself. */
	readonly root: string[];
	/** Selectors that must match a descendant of the surface root. */
	readonly descendant: string[];
}

/** Scope a comma-separated selector list; an unusable selector drops only itself. */
function scopeSelectorList(header: string, prefix: string): ScopedSelectorList {
	const selectors: ScopedSelectorList = { root: [], descendant: [] };
	for (const part of splitTopLevel(header, ",")) {
		const scoped = scopeSelector(part, prefix);
		if (scoped) selectors[scoped.root ? "root" : "descendant"].push(scoped.text);
	}
	return selectors;
}

interface ScopedSelector {
	readonly text: string;
	/** The selector's subject is the surface root (not a descendant of it). */
	readonly root: boolean;
}

/** Scope one selector, mapping document roots onto the surface root. */
function scopeSelector(selector: string, prefix: string): ScopedSelector | null {
	const value = selector.trim();
	if (!value || value.length > 4096) return null;
	// CSS whitespace (tab, newline, form feed, carriage return) is legal in a
	// selector; other control characters are not.
	if (/[\u0000-\u0008\u000b\u000e-\u001f\u007f]/.test(value)) return null;
	// A brace would close the rule we are about to emit.
	if (/[{};]/.test(value)) return null;
	// CSS escapes can spell `url(` or a root selector without matching our
	// text checks; guest selectors and values do not need them.
	if (value.includes("\\")) return null;
	// A leading sibling, column or shadow combinator would reach outside the
	// prefix once applied (`[scope] + .x` matches the surface's sibling).
	if (/^[+~|/]|^>>>/.test(value)) return null;
	const root = ROOT_SELECTOR.exec(value);
	if (root) {
		const rest = value.slice(root[0].length);
		if (NEXT_ROOT_SELECTOR.test(rest)) return null;
		// `html + .x` and friends have no safe descendant meaning.
		if (/^\s*[+~|/]/.test(rest)) return null;
		// A root subject's `:has()` may inspect the surface's siblings.
		if (/:has\s*\(/i.test(rest)) return null;
		// `:root.dark` has the root as its subject; `:root .x` does not.
		return { text: `${prefix}${rest}`, root: !hasTopLevelCombinator(rest) };
	}
	return { text: `${prefix} ${value}`, root: false };
}

/** True when a selector has a top-level descendant/sibling/column combinator. */
function hasTopLevelCombinator(value: string): boolean {
	let parens = 0;
	let brackets = 0;
	for (let index = 0; index < value.length; index++) {
		const char = value[index]!;
		if (char === '"' || char === "'") {
			index = skipString(value, index) - 1;
			continue;
		}
		if (char === "(") parens++;
		else if (char === ")") parens = Math.max(0, parens - 1);
		else if (char === "[") brackets++;
		else if (char === "]") brackets = Math.max(0, brackets - 1);
		else if (
			parens === 0 &&
			brackets === 0 &&
			(/\s/.test(char) || char === ">" || char === "+" || char === "~" || char === "|")
		) {
			return true;
		}
	}
	return false;
}

/** Keep safe declarations; drop script hooks, URL loads and fixed positioning. */
function sanitizeDeclarations(
	body: string,
	bodyOffset: number,
	rootSubject: boolean,
	ctx: ParseContext,
): string {
	const declarations: string[] = [];
	for (const part of splitTopLevelEntries(body, ";")) {
		const text = part.text;
		const colon = topLevelColon(text);
		if (colon < 0) continue;
		const property = text.slice(0, colon).trim();
		let value = text.slice(colon + 1).trim();
		if (!property || !value) continue;
		if (!PROPERTY.test(property)) continue;
		const leading = text.length - text.trimStart().length;
		const offset = bodyOffset + part.start + leading;
		const lower = property.toLowerCase();
		if (FORBIDDEN_PROPERTIES[lower]) {
			reportError(ctx, offset, `forbidden property dropped: ${property}`);
			continue;
		}
		if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value)) continue;
		if (/[{}]/.test(value)) continue;
		if (value.includes("\\")) {
			reportError(ctx, offset, /(?:url|rl)\s*\(/i.test(value) ? "url() dropped" : "escaped value dropped");
			continue;
		}
		if (/expression\s*\(/i.test(value)) {
			reportError(ctx, offset, "expression() dropped");
			continue;
		}
		if (IMAGE_SET_FUNCTION.test(value)) {
			reportError(ctx, offset, "image-set() dropped");
			continue;
		}
		if (STRING_URL_FUNCTION.test(value)) {
			reportError(ctx, offset, "unsafe value dropped");
			continue;
		}
		if (SCRIPT_SCHEME.test(value)) {
			reportError(ctx, offset, "script scheme dropped");
			continue;
		}
		if (URL_FUNCTION.test(value)) {
			reportError(ctx, offset, "url() dropped");
			continue;
		}
		if (lower === "position") {
			const normalized = value.toLowerCase();
			if (/^fixed(?:\s*!important)?$/.test(normalized)) {
				reportError(ctx, offset, "position: fixed dropped");
				continue;
			}
			if (/var\s*\(/i.test(value)) {
				reportError(ctx, offset, "position: var() dropped");
				continue;
			}
		}
		if (rootSubject && !ROOT_SAFE_PROPERTY.test(property)) continue;
		if (lower === "animation-name" || lower.endsWith("-animation-name")) {
			value = rewriteAnimationNames(value, ctx);
		} else if (lower === "animation" || lower.endsWith("-animation")) {
			value = rewriteAnimationShorthand(value, ctx);
		}
		declarations.push(`${property}:${value}`);
	}
	return declarations.join(";");
}

/** The first top-level colon in a declaration. */
function topLevelColon(text: string): number {
	let parens = 0;
	let brackets = 0;
	for (let index = 0; index < text.length; index++) {
		const char = text[index]!;
		if (char === '"' || char === "'") {
			index = skipString(text, index) - 1;
			continue;
		}
		if (char === "(") parens++;
		else if (char === ")") parens = Math.max(0, parens - 1);
		else if (char === "[") brackets++;
		else if (char === "]") brackets = Math.max(0, brackets - 1);
		else if (char === ":" && parens === 0 && brackets === 0) return index;
	}
	return -1;
}

/** Rewrite own keyframe names in an `animation-name` list. */
function rewriteAnimationNames(value: string, ctx: ParseContext): string {
	return splitTopLevel(value, ",")
		.map(item => {
			const trimmed = item.trim();
			if (!trimmed) return item;
			const quoted = /^(["'])(.*)\1$/.exec(trimmed);
			if (quoted) {
				const name = quoted[2] ?? "";
				return ctx.ownKeyframes.has(name) ? `"${ctx.privateKeyframe(name)}"` : item;
			}
			return ctx.ownKeyframes.has(trimmed) ? ctx.privateKeyframe(trimmed) : item;
		})
		.join(",");
}

/** Rewrite own keyframe names in an `animation` shorthand, leaving functions/quotes intact. */
function rewriteAnimationShorthand(value: string, ctx: ParseContext): string {
	return splitTopLevel(value, ",")
		.map(item => rewriteAnimationItem(item, ctx))
		.join(",");
}

function rewriteAnimationItem(item: string, ctx: ParseContext): string {
	let out = "";
	let index = 0;
	while (index < item.length) {
		const char = item[index]!;
		if (/\s/.test(char) || char === ",") {
			out += char;
			index++;
			continue;
		}
		if (char === '"' || char === "'") {
			const end = skipString(item, index);
			const raw = item.slice(index, end);
			const name = raw.slice(1, -1);
			out += ctx.ownKeyframes.has(name) ? `"${ctx.privateKeyframe(name)}"` : raw;
			index = end;
			continue;
		}
		if (char === "(") {
			let depth = 1;
			let end = index + 1;
			while (end < item.length && depth > 0) {
				const next = item[end]!;
				if (next === '"' || next === "'") {
					end = skipString(item, end);
					continue;
				}
				if (next === "(") depth++;
				else if (next === ")") depth--;
				end++;
			}
			out += item.slice(index, end);
			index = end;
			continue;
		}
		let end = index;
		while (end < item.length && !/[\s(),"']/.test(item[end]!)) end++;
		const token = item.slice(index, end);
		out += ctx.ownKeyframes.has(token) ? ctx.privateKeyframe(token) : token;
		index = end;
	}
	return out;
}
