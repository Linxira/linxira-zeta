// Copyright 2026, Linxira OS.
// SPDX-License-Identifier: Apache-2.0

/** Breadcrumb folding: which middle crumbs collapse into the "…" menu. */

export interface CrumbFold {
	readonly start: number;
	readonly end: number;
}

/**
 * The crumbs `max` folds out of a trail of `len`: none while it fits (or
 * without a `max`), else the middle, keeping the first crumb and the last
 * `max - 1` (with `max` 1, only the last).
 */
export function breadcrumbFold(len: number, max: unknown): CrumbFold {
	if (typeof max !== "number" || !Number.isFinite(max) || max <= 0) return { start: 0, end: 0 };
	const limit = Math.floor(max);
	const total = Math.max(0, Math.floor(len));
	if (total <= limit) return { start: 0, end: 0 };
	if (limit === 1) return { start: 0, end: Math.max(0, total - 1) };
	const keepLast = limit - 1;
	const end = Math.max(1, total - keepLast);
	return end > 1 ? { start: 1, end } : { start: 0, end: 0 };
}

export type CrumbSlot =
	| { readonly kind: "crumb"; readonly index: number }
	| { readonly kind: "fold"; readonly start: number; readonly end: number };

/** The drawn trail: crumbs in order with one fold slot where the middle collapsed. */
export function breadcrumbSlots(len: number, fold: CrumbFold): readonly CrumbSlot[] {
	const total = Math.max(0, Math.floor(len));
	if (total === 0) return [];
	if (fold.end <= fold.start) {
		return Array.from({ length: total }, (_, index) => ({ kind: "crumb", index }) as const);
	}
	const slots: CrumbSlot[] = [];
	for (let index = 0; index < fold.start; index++) slots.push({ kind: "crumb", index });
	slots.push({ kind: "fold", start: fold.start, end: fold.end });
	for (let index = fold.end; index < total; index++) slots.push({ kind: "crumb", index });
	return slots;
}

/** Folded indices as a contiguous list. */
export function foldedCrumbs(len: number, fold: CrumbFold): number[] {
	const out: number[] = [];
	for (let index = Math.max(0, fold.start); index < Math.min(len, fold.end); index++) out.push(index);
	return out;
}
