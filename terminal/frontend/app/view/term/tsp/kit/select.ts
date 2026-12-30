// Copyright 2026, Linxira OS.
// SPDX-License-Identifier: Apache-2.0

/** Select option parsing and fuzzy matching (substring first, then subsequence). */

export interface SelectOption {
	readonly value: string;
	readonly label: unknown;
	readonly detail?: unknown;
	readonly disabled?: boolean | string;
	readonly group?: string;
	readonly icon?: string;
	readonly mono?: boolean;
}

/** Parse the wire `options` array: strings or `{value,label,detail,disabled,group,icon}` objects. */
export function parseSelectOptions(raw: unknown): SelectOption[] {
	if (!Array.isArray(raw)) return [];
	const options: SelectOption[] = [];
	for (const item of raw) {
		if (typeof item === "string") {
			options.push({ value: item, label: item });
			continue;
		}
		if (item === null || typeof item !== "object" || Array.isArray(item)) continue;
		const record = item as Readonly<Record<string, unknown>>;
		const value = typeof record.value === "string" ? record.value : "";
		if (!value) continue;
		const label =
			typeof record.label === "string" || Array.isArray(record.label) ? record.label : value;
		options.push({
			value,
			label,
			detail:
				typeof record.detail === "string" || Array.isArray(record.detail) ? record.detail : undefined,
			disabled:
				record.disabled === true || typeof record.disabled === "string" ? record.disabled : undefined,
			group: typeof record.group === "string" ? record.group : undefined,
			icon: typeof record.icon === "string" && record.icon ? record.icon : undefined,
			mono: record.mono === true ? true : undefined,
		});
	}
	return options;
}

/**
 * Case-insensitive highlights for `query` in `label`: every substring match
 * first; when there is no substring, a greedy subsequence match's characters.
 */
export function fuzzyHits(label: string, query: string): readonly (readonly [number, number])[] | undefined {
	const needle = query.trim().toLowerCase();
	if (!needle || label.length === 0) return undefined;
	const haystack = label.toLowerCase();
	const hits: [number, number][] = [];
	let from = 0;
	while (from <= haystack.length) {
		const at = haystack.indexOf(needle, from);
		if (at < 0) break;
		hits.push([at, at + needle.length]);
		from = at + Math.max(1, needle.length);
	}
	if (hits.length > 0) return hits;
	let cursor = 0;
	for (const char of needle) {
		const at = haystack.indexOf(char, cursor);
		if (at < 0) return undefined;
		hits.push([at, at + 1]);
		cursor = at + 1;
	}
	return hits;
}

/** Clamp a UTF-16 cursor prop into the query string. */
export function selectCursor(query: string, cursor: unknown): number {
	const length = query.length;
	if (typeof cursor !== "number" || !Number.isFinite(cursor)) return length;
	return Math.max(0, Math.min(length, Math.floor(cursor)));
}
