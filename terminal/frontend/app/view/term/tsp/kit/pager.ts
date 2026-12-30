// Copyright 2026, Linxira OS.
// SPDX-License-Identifier: Apache-2.0

/** Pager math: page count, clamped page, range text, seven-slot window and the "more" row. */

export type PagerVariant = "range" | "pages" | "more";

export interface PagerModel {
	readonly variant: PagerVariant;
	/** 1-based program page, not yet clamped. */
	readonly page: number;
	readonly pages?: number;
	readonly total?: number;
	readonly size?: number;
	readonly loading: boolean;
	readonly label: string;
}

export type PagerSlot = { readonly kind: "page"; readonly page: number } | { readonly kind: "gap" };

export interface PagerMoreRow {
	readonly done: boolean;
	readonly text: string;
	readonly left?: string;
	readonly loading: boolean;
}

function count(value: unknown): number | undefined {
	if (typeof value === "number" && Number.isFinite(value)) return Math.max(0, Math.floor(value));
	if (typeof value === "string" && value.trim() !== "") {
		const parsed = Number(value);
		if (Number.isFinite(parsed)) return Math.max(0, Math.floor(parsed));
	}
	return undefined;
}

function str(value: unknown): string {
	return typeof value === "string" ? value : "";
}

/** Read a pager's props into its model. */
export function pagerModel(props: Readonly<Record<string, unknown>>): PagerModel {
	const variant: PagerVariant =
		props.variant === "pages" || props.variant === "more" ? props.variant : "range";
	const total = count(props.total);
	const sizeRaw = count(props.size);
	const size = sizeRaw !== undefined && sizeRaw > 0 ? sizeRaw : undefined;
	const pagesRaw = count(props.pages);
	const pages =
		pagesRaw !== undefined && pagesRaw > 0
			? pagesRaw
			: total !== undefined && size !== undefined
				? Math.max(1, Math.ceil(total / size))
				: undefined;
	return {
		variant,
		page: Math.max(1, count(props.page) ?? 1),
		pages,
		total,
		size,
		loading: props.loading === true,
		label: str(props.label).trim(),
	};
}

/** The last page a step or pill can reach (1 when unknown). */
export function pagerLast(model: PagerModel): number {
	return model.pages ?? 1;
}

/** Clamp a page into the pages there are; the more row only counts loaded pages. */
export function pagerClamp(model: PagerModel, page: number): number {
	const floor = Math.max(1, Math.floor(page));
	if (model.variant === "more") return model.pages === undefined ? floor : Math.min(floor, model.pages);
	return Math.min(floor, pagerLast(model));
}

/** Items per page: `size`, else the total spread over the pages. */
export function pagerPer(model: PagerModel): number | undefined {
	if (model.size !== undefined && model.size > 0) return model.size;
	if (model.total !== undefined && model.pages !== undefined && model.pages > 0) {
		return Math.max(1, Math.ceil(model.total / model.pages));
	}
	return undefined;
}

/** Format a non-negative integer with thousands separators. */
export function formatGroup(value: number): string {
	const digits = String(Math.max(0, Math.floor(value)));
	let out = "";
	for (let index = 0; index < digits.length; index++) {
		if (index > 0 && (digits.length - index) % 3 === 0) out += ",";
		out += digits[index];
	}
	return out;
}

/** Seven-slot page window: first, last, current with neighbours, gaps; every page up to 7. */
export function pagerWindow(page: number, last: number): readonly PagerSlot[] {
	const total = Math.max(1, Math.floor(last));
	const at = Math.max(1, Math.min(total, Math.floor(page)));
	if (total <= 7) {
		return Array.from({ length: total }, (_, index) => ({ kind: "page", page: index + 1 }) as const);
	}
	const slots: PagerSlot[] = [{ kind: "page", page: 1 }];
	const slot = (value: number): PagerSlot => ({ kind: "page", page: value });
	if (at <= 4) {
		for (let value = 2; value <= 5; value++) slots.push(slot(value));
		slots.push({ kind: "gap" });
	} else if (at >= total - 3) {
		slots.push({ kind: "gap" });
		for (let value = total - 4; value < total; value++) slots.push(slot(value));
	} else {
		slots.push({ kind: "gap" });
		for (let value = at - 1; value <= at + 1; value++) slots.push(slot(value));
		slots.push({ kind: "gap" });
	}
	slots.push(slot(total));
	return slots;
}

function noun(model: PagerModel): string {
	return model.label ? ` ${model.label}` : "";
}

export interface PagerRangeText {
	readonly pre: string;
	readonly cur: string;
	readonly of: string;
}

/** The range text at `page`: dim lead, strong part, dim tail. */
export function pagerRangeText(model: PagerModel, page: number): PagerRangeText {
	const suffix = noun(model);
	const per = pagerPer(model);
	if (model.total === 0) return { pre: "", cur: "0", of: `of 0${suffix}` };
	if (model.total !== undefined && per !== undefined) {
		const start = Math.min(model.total, Math.max(0, (page - 1) * per) + 1);
		const end = Math.min(model.total, page * per);
		const cur = start === end ? formatGroup(start) : `${formatGroup(start)}–${formatGroup(end)}`;
		return { pre: "", cur, of: `of ${formatGroup(model.total)}${suffix}` };
	}
	if (model.pages !== undefined) {
		return { pre: "Page", cur: formatGroup(page), of: `of ${formatGroup(model.pages)}${suffix}` };
	}
	return { pre: "Page", cur: formatGroup(page), of: model.label };
}

/** The "more" row at `page` pages loaded. */
export function pagerMore(model: PagerModel, page: number): PagerMoreRow {
	const suffix = noun(model);
	const per = pagerPer(model);
	const leftItems =
		model.total !== undefined && per !== undefined ? Math.max(0, model.total - page * per) : undefined;
	const leftPages = model.pages !== undefined ? Math.max(0, model.pages - page) : undefined;
	const left = leftItems ?? leftPages;
	if (left === 0) {
		return {
			done: true,
			text: model.total !== undefined ? `All ${formatGroup(model.total)}${suffix} shown` : "All shown",
			loading: false,
		};
	}
	const text = model.loading
		? "Loading…"
		: per !== undefined
			? `Show ${formatGroup(leftItems !== undefined ? Math.min(per, leftItems) : per)} more${suffix}`
			: `Show more${suffix}`;
	const leftText =
		leftItems !== undefined
			? `${formatGroup(leftItems)} left`
			: leftPages !== undefined
				? `${formatGroup(leftPages)} ${leftPages === 1 ? "page" : "pages"} left`
				: undefined;
	return { done: false, text, left: leftText, loading: model.loading };
}
