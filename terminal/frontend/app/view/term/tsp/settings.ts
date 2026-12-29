// Copyright 2026, Linxira OS.
// SPDX-License-Identifier: Apache-2.0

/**
 * The `tsp:*` settings contract, read from the window's `fullConfig.settings`.
 *
 * Consumed keys (defaults mirror terminal/pkg/wconfig/defaultconfig/settings.json):
 * - `tsp:native` (true): when false, TSP is disabled: the host passes pty bytes
 *   through untouched, advertises no TSP features and never activates surfaces.
 * - `tsp:foldwork` (true): group transcript tool runs into one disclosure row.
 * - `tsp:foldfinished` (false): force finished tool groups folded.
 * - `tsp:foldthinking` (false): fold thinking blocks' bodies.
 * - `tsp:wrap` (`word`): default text/code wrapping (`word` | `char` | `none`).
 * - `tsp:chatstyle` (`reader`): transcript skin (`reader` | `spine` | `console`).
 * - `tsp:diffstyle` (`inline`): default diff layout (`inline` | `split`).
 * - `tsp:thoughtlines` (true): show thinking blocks; false hides them.
 * - `tsp:contextbar` (true): show context-bar roles; false hides them.
 */
export type TspWrapSetting = "word" | "char" | "none";
export type TspChatStyleSetting = "reader" | "spine" | "console";
export type TspDiffStyleSetting = "inline" | "split";

export interface TspSettings {
	readonly native: boolean;
	readonly foldWork: boolean;
	readonly foldFinished: boolean;
	readonly foldThinking: boolean;
	readonly wrap: TspWrapSetting;
	readonly chatStyle: TspChatStyleSetting;
	readonly diffStyle: TspDiffStyleSetting;
	readonly thoughtLines: boolean;
	readonly contextBar: boolean;
}

export const TSP_SETTINGS_DEFAULTS: TspSettings = Object.freeze({
	native: true,
	foldWork: true,
	foldFinished: false,
	foldThinking: false,
	wrap: "word",
	chatStyle: "reader",
	diffStyle: "inline",
	thoughtLines: true,
	contextBar: true,
});

/** The wire/config keys each {@link TspSettings} field reads. */
export const TSP_SETTINGS_KEYS = {
	native: "tsp:native",
	foldWork: "tsp:foldwork",
	foldFinished: "tsp:foldfinished",
	foldThinking: "tsp:foldthinking",
	wrap: "tsp:wrap",
	chatStyle: "tsp:chatstyle",
	diffStyle: "tsp:diffstyle",
	thoughtLines: "tsp:thoughtlines",
	contextBar: "tsp:contextbar",
} as const;

function boolSetting(record: Readonly<Record<string, unknown>>, key: string, fallback: boolean): boolean {
	const value = record[key];
	return typeof value === "boolean" ? value : fallback;
}

function enumSetting<T extends string>(
	record: Readonly<Record<string, unknown>>,
	key: string,
	allowed: readonly T[],
	fallback: T,
): T {
	const value = record[key];
	return typeof value === "string" && (allowed as readonly string[]).includes(value) ? (value as T) : fallback;
}

/** Normalize the window settings object into the typed TSP preference set. */
export function readTspSettings(settings: unknown): TspSettings {
	const record =
		settings !== null && typeof settings === "object" ? (settings as Readonly<Record<string, unknown>>) : {};
	return {
		native: boolSetting(record, TSP_SETTINGS_KEYS.native, TSP_SETTINGS_DEFAULTS.native),
		foldWork: boolSetting(record, TSP_SETTINGS_KEYS.foldWork, TSP_SETTINGS_DEFAULTS.foldWork),
		foldFinished: boolSetting(record, TSP_SETTINGS_KEYS.foldFinished, TSP_SETTINGS_DEFAULTS.foldFinished),
		foldThinking: boolSetting(record, TSP_SETTINGS_KEYS.foldThinking, TSP_SETTINGS_DEFAULTS.foldThinking),
		wrap: enumSetting(record, TSP_SETTINGS_KEYS.wrap, ["word", "char", "none"], TSP_SETTINGS_DEFAULTS.wrap),
		chatStyle: enumSetting(
			record,
			TSP_SETTINGS_KEYS.chatStyle,
			["reader", "spine", "console"],
			TSP_SETTINGS_DEFAULTS.chatStyle,
		),
		diffStyle: enumSetting(
			record,
			TSP_SETTINGS_KEYS.diffStyle,
			["inline", "split"],
			TSP_SETTINGS_DEFAULTS.diffStyle,
		),
		thoughtLines: boolSetting(record, TSP_SETTINGS_KEYS.thoughtLines, TSP_SETTINGS_DEFAULTS.thoughtLines),
		contextBar: boolSetting(record, TSP_SETTINGS_KEYS.contextBar, TSP_SETTINGS_DEFAULTS.contextBar),
	};
}

/** Merge a partial update over defaults (host/test convenience). */
export function mergeTspSettings(partial: Partial<TspSettings> | undefined): TspSettings {
	return partial ? { ...TSP_SETTINGS_DEFAULTS, ...partial } : TSP_SETTINGS_DEFAULTS;
}

export function sameTspSettings(left: TspSettings, right: TspSettings): boolean {
	return (
		left.native === right.native &&
		left.foldWork === right.foldWork &&
		left.foldFinished === right.foldFinished &&
		left.foldThinking === right.foldThinking &&
		left.wrap === right.wrap &&
		left.chatStyle === right.chatStyle &&
		left.diffStyle === right.diffStyle &&
		left.thoughtLines === right.thoughtLines &&
		left.contextBar === right.contextBar
	);
}
