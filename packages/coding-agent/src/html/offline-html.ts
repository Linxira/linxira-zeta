/**
 * Offline-safe HTML validation shared by `present` reports and `answer://` HTML artifacts.
 *
 * The policy is deliberately a deny-list gate: one self-contained document with inline
 * CSS/SVG only; every script, form, frame, external resource, and non-anchor link is
 * refused before anything is written. The strict CSP meta is always injected so a
 * document-supplied policy can only add constraints, never replace ours.
 */

export const OFFLINE_HTML_MAX_CHARS = 2 * 1024 * 1024;
export const OFFLINE_HTML_MAX_BYTES = 2 * 1024 * 1024;
export const OFFLINE_HTML_CSP =
	"default-src 'none'; img-src data:; style-src 'unsafe-inline'; font-src 'none'; connect-src 'none'; script-src 'none'; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'";

/**
 * Validate HTML for offline, script-free presentation. Returns the original
 * markup (with a strict CSP meta injected when absent) or throws with the
 * offending capability. `subject` names the caller in error messages
 * (`present html ...`, `answer html ...`).
 */
export function validateOfflineHtml(html: string, subject: string): string {
	const label = `${subject} html`;
	if (html.trim().length === 0) throw new Error(`${label} must not be empty.`);
	if (html.length > OFFLINE_HTML_MAX_CHARS) {
		throw new Error(`${label} exceeds the ${OFFLINE_HTML_MAX_CHARS} character limit.`);
	}
	if (/\u0000/.test(html)) throw new Error(`${label} contains a NUL byte.`);
	const forbidden: readonly [RegExp, string][] = [
		// Namespace prefixes (`<svg:script>`) are still a script element to the parser.
		[/<\s*(?:[a-z0-9_-]+:)?script\b/i, "scripts"],
		[/<\s*(?:iframe|frame|frameset|object|embed|applet)\b/i, "embedded frames or objects"],
		[/<\s*(?:[a-z0-9_-]+:)?foreignObject\b/i, "foreignObject HTML islands"],
		[/<\s*(?:link|base)\b/i, "external document resources"],
		[/<\s*meta\b[^>]*http-equiv\s*=\s*["']?refresh/i, "meta refresh"],
		[/\son[a-z0-9_-]+\s*=/i, "inline event handlers"],
		[/javascript\s*:/i, "javascript: URLs"],
		[/@import\b/i, "CSS @import"],
		[/\b(?:src|srcset|poster|data|action|formaction)\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, "resource attributes"],
		[/\b(?:href|xlink:href)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi, "external links"],
		[/url\s*\(\s*["']?(?!data:image\/(?:png|jpeg|gif|webp|avif)|#)[^)]*\)/i, "remote CSS resources"],
		[
			/<\s*(?:img|video|audio|source|track)\b[^>]*\b(?:src|srcset)\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi,
			"remote media",
		],
		[/<\s*form\b/i, "forms"],
	];
	for (const [pattern, label] of forbidden) {
		if (label === "external links") {
			for (const attr of html.matchAll(pattern)) {
				const target = String(attr[1] ?? attr[2] ?? attr[3] ?? "").trim();
				if (!target.startsWith("#")) {
					throw new Error(`${subject} html cannot contain external or non-anchor links (${target}).`);
				}
			}
			continue;
		}
		if (label === "resource attributes" || label === "remote media") {
			for (const attr of html.matchAll(pattern)) {
				const match = attr[0];
				if (/^srcset\s*=/i.test(match)) {
					throw new Error(`${subject} html cannot contain external resources (${match}).`);
				}
				const eq = match.lastIndexOf("=");
				const value =
					eq === -1
						? ""
						: match
								.slice(eq + 1)
								.trim()
								.replace(/^["']|["']$/g, "");
				if (/^data:image\/(?:png|jpeg|gif|webp|avif);/i.test(value)) continue;
				throw new Error(`${subject} html cannot contain external resources (${match}).`);
			}
			continue;
		}
		if (pattern.test(html)) throw new Error(`${subject} html cannot contain ${label}.`);
	}
	// Our strict policy is always present; a document-supplied CSP is an
	// additional constraint (browsers intersect policies), never a replacement.
	const cspMeta = `<meta http-equiv="Content-Security-Policy" content="${OFFLINE_HTML_CSP}">`;
	const headClose = /<\/head\s*>/i.exec(html);
	if (headClose) return `${html.slice(0, headClose.index)}${cspMeta}${html.slice(headClose.index)}`;
	return `${cspMeta}${html}`;
}
