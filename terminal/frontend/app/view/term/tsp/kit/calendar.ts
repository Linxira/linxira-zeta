// Copyright 2026, Linxira OS.
// SPDX-License-Identifier: Apache-2.0

/** Calendar and date field math: UTC-stable day arithmetic, month grids, range text. */

export interface Day {
	readonly y: number;
	readonly m: number; // 1–12
	readonly d: number; // 1–31
}

export type CalendarSelection =
	| { readonly kind: "day"; readonly day: Day }
	| { readonly kind: "span"; readonly from: Day; readonly to: Day }
	| { readonly kind: "from"; readonly day: Day };

const MONTHS = [
	"January",
	"February",
	"March",
	"April",
	"May",
	"June",
	"July",
	"August",
	"September",
	"October",
	"November",
	"December",
] as const;
const MONTHS_SHORT = [
	"Jan",
	"Feb",
	"Mar",
	"Apr",
	"May",
	"Jun",
	"Jul",
	"Aug",
	"Sep",
	"Oct",
	"Nov",
	"Dec",
] as const;
const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"] as const;
const WEEKDAY_LETTERS = ["S", "M", "T", "W", "T", "F", "S"] as const;
const DAY_MS = 86_400_000;

function pad(value: number, width = 2): string {
	return String(value).padStart(width, "0");
}

/** Days since the Unix epoch for a calendar day (UTC, no timezone drift). */
export function dayNumber(day: Day): number {
	return Math.floor(Date.UTC(day.y, day.m - 1, day.d) / DAY_MS);
}

function fromNumber(number: number): Day {
	const date = new Date(number * DAY_MS);
	return { y: date.getUTCFullYear(), m: date.getUTCMonth() + 1, d: date.getUTCDate() };
}

/** Parse a `"YYYY-MM-DD"` string into a valid day. */
export function parseDay(value: unknown): Day | undefined {
	if (typeof value !== "string") return undefined;
	const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim());
	if (!match) return undefined;
	const y = Number(match[1]);
	const m = Number(match[2]);
	const d = Number(match[3]);
	if (m < 1 || m > 12 || d < 1) return undefined;
	const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
	if (d > days) return undefined;
	return { y, m, d };
}

/** Format a day as `"YYYY-MM-DD"`. */
export function dayString(day: Day): string {
	return `${pad(day.y, 4)}-${pad(day.m)}-${pad(day.d)}`;
}

/** The local system date (or the host's `today` prop). */
export function todayDay(): Day {
	const now = new Date();
	return { y: now.getFullYear(), m: now.getMonth() + 1, d: now.getDate() };
}

/** Compare two days. */
export function compareDays(a: Day, b: Day): number {
	return dayNumber(a) - dayNumber(b);
}

/** Whether `day` equals `other`. */
export function sameDay(a: Day | undefined, b: Day | undefined): boolean {
	return a !== undefined && b !== undefined && a.y === b.y && a.m === b.m && a.d === b.d;
}

/** First day of `day`'s month. */
export function firstOfMonth(day: Day): Day {
	return { y: day.y, m: day.m, d: 1 };
}

/** Number of days in a month (`m` 1–12). */
export function daysInMonth(y: number, m: number): number {
	return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

/** Add `delta` days to a day. */
export function addDays(day: Day, delta: number): Day {
	return fromNumber(dayNumber(day) + Math.trunc(delta));
}

/** Add `delta` months, clamping the day to the target month's length. */
export function addMonths(day: Day, delta: number): Day {
	const total = day.y * 12 + (day.m - 1) + Math.trunc(delta);
	const y = Math.floor(total / 12);
	const m = ((total % 12) + 12) % 12 + 1;
	const d = Math.min(day.d, daysInMonth(y, m));
	return { y, m, d };
}

/** Day of week: 0 Sunday … 6 Saturday. */
export function weekday(day: Day): number {
	return new Date(Date.UTC(day.y, day.m - 1, day.d)).getUTCDay();
}

/** Weekday column index for the configured week start. */
export function weekdayIndex(day: Day, sundayFirst: boolean): number {
	const wd = weekday(day);
	return sundayFirst ? wd : (wd + 6) % 7;
}

/** Parse a `"YYYY-MM"` month prop into its first day. */
export function parseMonth(value: unknown): Day | undefined {
	if (typeof value !== "string") return undefined;
	const match = /^(\d{4})-(\d{2})$/.exec(value.trim());
	if (!match) return undefined;
	const y = Number(match[1]);
	const m = Number(match[2]);
	if (m < 1 || m > 12) return undefined;
	return { y, m, d: 1 };
}

/** Format a month day as `"YYYY-MM"`. */
export function monthString(day: Day): string {
	return `${pad(day.y, 4)}-${pad(day.m)}`;
}

/** The month grid: leading pad cells and every day of the month. */
export function monthGrid(first: Day, sundayFirst: boolean): { readonly lead: number; readonly days: Day[] } {
	const lead = weekdayIndex(firstOfMonth(first), sundayFirst);
	const count = daysInMonth(first.y, first.m);
	const days = Array.from({ length: count }, (_, index) => ({
		y: first.y,
		m: first.m,
		d: index + 1,
	}));
	return { lead, days };
}

/** The seven days ending at `end` (week strip). */
export function weekEnding(end: Day): Day[] {
	return Array.from({ length: 7 }, (_, index) => addDays(end, index - 6));
}

/** Weekday letters for a week start (month grid header). */
export function weekdayLetters(sundayFirst: boolean): string[] {
	const start = sundayFirst ? 0 : 1;
	return Array.from({ length: 7 }, (_, index) => WEEKDAY_LETTERS[(start + index) % 7]);
}

/** A single weekday letter for a date (week strip header). */
export function weekdayLetter(day: Day): string {
	return WEEKDAY_LETTERS[weekday(day)];
}

/** The full weekday name for a date. */
export function weekdayName(day: Day): string {
	return WEEKDAYS[weekday(day)];
}

/** `"October 2026"`. */
export function monthYear(first: Day): string {
	return `${MONTHS[first.m - 1]} ${first.y}`;
}

/** `"Oct 30"`. */
export function shortDate(day: Day): string {
	return `${MONTHS_SHORT[day.m - 1]} ${day.d}`;
}

/** `"Oct 30, 2026"`. */
export function longDate(day: Day): string {
	return `${MONTHS_SHORT[day.m - 1]} ${day.d}, ${day.y}`;
}

/** Range in words: `"Oct 24 – 30"`, `"Sep 28 – Oct 4"`, with years when asked. */
export function spanText(a: Day, b: Day, year: boolean): string {
	if (sameDay(a, b)) return year ? longDate(a) : shortDate(a);
	if (a.y !== b.y) return `${longDate(a)} – ${longDate(b)}`;
	const end = a.m === b.m ? String(b.d) : shortDate(b);
	const tail = year ? `, ${b.y}` : "";
	return `${shortDate(a)} – ${end}${tail}`;
}

/** Parse a calendar `value` prop (a day or `[from, to]`) into a selection. */
export function parseSelection(value: unknown, range: boolean): CalendarSelection | undefined {
	if (typeof value === "string") {
		const day = parseDay(value);
		if (!day) return undefined;
		return range ? { kind: "span", from: day, to: day } : { kind: "day", day };
	}
	if (Array.isArray(value)) {
		const a = parseDay(value[0]);
		if (!a) return undefined;
		const b = parseDay(value[1]);
		if (!range) return { kind: "day", day: a };
		if (!b) return { kind: "from", day: a };
		return compareDays(a, b) <= 0 ? { kind: "span", from: a, to: b } : { kind: "span", from: b, to: a };
	}
	return undefined;
}

/** Whether a day is outside `min`/`max`. */
export function dayOff(day: Day, min: Day | undefined, max: Day | undefined): boolean {
	if (min && compareDays(day, min) < 0) return true;
	if (max && compareDays(day, max) > 0) return true;
	return false;
}

/** The selection's anchor day (start by default, end when asked), else today. */
export function selectionAnchor(selection: CalendarSelection | undefined, today: Day, end: boolean): Day {
	if (!selection) return today;
	if (selection.kind === "day" || selection.kind === "from") return selection.day;
	return end ? selection.to : selection.from;
}

/** The day of month a range/selection refers to for the week strip. */
export function selectionEnds(selection: CalendarSelection | undefined, today: Day): { readonly from: Day; readonly to: Day } {
	if (!selection) {
		const to = today;
		return { from: addDays(to, -6), to };
	}
	if (selection.kind === "day" || selection.kind === "from") {
		return { from: selection.day, to: selection.day };
	}
	return { from: selection.from, to: selection.to };
}
