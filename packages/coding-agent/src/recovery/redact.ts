/**
 * Redaction for Safe Mode diagnostics.
 *
 * The diagnostics bundle is meant to be handed to a user-launched external
 * repair agent, so it must never carry credentials, `.env` contents, private
 * keys, or the user's home path. Redaction is structural (secret-looking keys
 * lose their values entirely) and textual (provider token shapes, URL
 * credentials, private-key blocks), and it runs before anything is written.
 */

import * as os from "node:os";

const SECRET_KEY_RE =
	/api[_-]?key|apikey|auth[_-]?token|access[_-]?token|refresh[_-]?token|client[_-]?secret|secret[_-]?key|private[_-]?key|passw(?:or)?d|passwd|credential|authorization|cookie|bearer|session[_-]?key|signing[_-]?key|encryption[_-]?key/i;

const VALUE_RULES: Array<[RegExp, string]> = [
	[/-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g, "[REDACTED PRIVATE KEY]"],
	[/\b(?:sk|rk|pk)-[A-Za-z0-9_-]{16,}\b/g, "[REDACTED]"],
	[/\bgh[pousr]_[A-Za-z0-9]{16,}\b/g, "[REDACTED]"],
	[/\bgithub_pat_[A-Za-z0-9_]{20,}\b/g, "[REDACTED]"],
	[/\bxox[abprs]-[A-Za-z0-9-]{10,}\b/g, "[REDACTED]"],
	[/\bAKIA[0-9A-Z]{16}\b/g, "[REDACTED]"],
	[/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{4,}\b/g, "[REDACTED JWT]"],
	[/\bBearer\s+[A-Za-z0-9._~+/-]{8,}=*/gi, "Bearer [REDACTED]"],
	[/(https?:\/\/)[^\s/@]+:[^\s/@]+@/g, "$1[REDACTED]@"],
	[/([?&](?:api[_-]?key|token|secret|password|access_token|refresh_token)=)[^&\s]+/gi, "$1[REDACTED]"],
	[/\b[A-Fa-f0-9]{40,}\b/g, "[REDACTED]"],
];

/** Longest diagnostic string kept before truncation, after redaction. */
const MAX_REDACTED_STRING = 1_000;

export interface RedactionOptions {
	/** Home directory to collapse to `~`; defaults to the current user's home. */
	home?: string;
	/** Extra literal values that must never appear, e.g. test fixtures. */
	extraSecrets?: readonly string[];
}

export interface RedactedValue<T> {
	value: T;
	redactions: number;
}

function escapeRegExp(value: string): string {
	return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function homeVariants(home: string): string[] {
	const variants = new Set<string>([home]);
	variants.add(home.replace(/\\/g, "/"));
	variants.add(home.replace(/\//g, "\\"));
	return [...variants].filter(value => value.length > 1).sort((a, b) => b.length - a.length);
}

function redactString(input: string, home: string, extraSecrets: readonly string[]): [string, number] {
	let text = input;
	let redactions = 0;
	for (const [pattern, replacement] of VALUE_RULES) {
		text = text.replace(pattern, () => {
			redactions += 1;
			return replacement;
		});
	}
	for (const secret of extraSecrets) {
		if (secret.length === 0) continue;
		const pattern = new RegExp(escapeRegExp(secret), "g");
		text = text.replace(pattern, () => {
			redactions += 1;
			return "[REDACTED]";
		});
	}
	for (const variant of homeVariants(home)) {
		const pattern = new RegExp(escapeRegExp(variant), "gi");
		text = text.replace(pattern, () => {
			redactions += 1;
			return "~";
		});
	}
	if (text.length > MAX_REDACTED_STRING) {
		text = `${text.slice(0, MAX_REDACTED_STRING)}…`;
	}
	return [text, redactions];
}

/** Redact a JSON-like value, dropping the value of every secret-looking key. */
export function redactValue<T>(value: T, options: RedactionOptions = {}): RedactedValue<T> {
	const home = options.home ?? os.homedir();
	const extraSecrets = options.extraSecrets ?? [];
	let redactions = 0;

	const walk = (input: unknown): unknown => {
		if (typeof input === "string") {
			const [text, count] = redactString(input, home, extraSecrets);
			redactions += count;
			return text;
		}
		if (Array.isArray(input)) return input.map(walk);
		if (input !== null && typeof input === "object") {
			const output: Record<string, unknown> = {};
			for (const [key, entry] of Object.entries(input as Record<string, unknown>)) {
				if (SECRET_KEY_RE.test(key)) {
					output[key] = "[REDACTED]";
					if (entry !== null && entry !== undefined && entry !== "") redactions += 1;
					continue;
				}
				output[key] = walk(entry);
			}
			return output;
		}
		return input;
	};

	return { value: walk(value) as T, redactions };
}
