// Copyright 2026, Linxira OS.
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import {
	addMonths,
	dayOff,
	dayString,
	daysInMonth,
	longDate,
	monthGrid,
	parseDay,
	parseSelection,
	spanText,
	todayDay,
	weekdayIndex,
	weekdayLetters,
	weekEnding,
} from "./calendar";

describe("calendar math", () => {
	it("parses valid days and rejects malformed ones", () => {
		expect(parseDay("2026-10-30")).toEqual({ y: 2026, m: 10, d: 30 });
		expect(dayString({ y: 2026, m: 1, d: 5 })).toBe("2026-01-05");
		expect(parseDay("2026-02-30")).toBeUndefined();
		expect(parseDay("2026-13-01")).toBeUndefined();
		expect(parseDay("2026-1-1")).toBeUndefined();
		expect(parseDay("bad")).toBeUndefined();
	});

	it("builds month grids for Monday and Sunday weeks", () => {
		// 2026-10-01 is a Thursday.
		const first = { y: 2026, m: 10, d: 1 };
		expect(daysInMonth(2026, 10)).toBe(31);
		expect(weekdayIndex(first, false)).toBe(3);
		expect(weekdayIndex(first, true)).toBe(4);
		const monday = monthGrid(first, false);
		expect(monday.lead).toBe(3);
		expect(monday.days).toHaveLength(31);
		expect(monday.days[0]).toEqual(first);
		expect(monthGrid(first, true).lead).toBe(4);
		expect(weekdayLetters(false)).toEqual(["M", "T", "W", "T", "F", "S", "S"]);
		expect(weekdayLetters(true)).toEqual(["S", "M", "T", "W", "T", "F", "S"]);
	});

	it("steps months, clamps days and builds week strips", () => {
		expect(addMonths({ y: 2026, m: 1, d: 31 }, 1)).toEqual({ y: 2026, m: 2, d: 28 });
		expect(addMonths({ y: 2026, m: 12, d: 15 }, 1)).toEqual({ y: 2027, m: 1, d: 15 });
		const week = weekEnding({ y: 2026, m: 10, d: 30 });
		expect(week).toHaveLength(7);
		expect(dayString(week[0]!)).toBe("2026-10-24");
		expect(dayString(week[6]!)).toBe("2026-10-30");
	});

	it("parses selections and formats range text", () => {
		expect(parseSelection("2026-10-30", false)).toEqual({
			kind: "day",
			day: { y: 2026, m: 10, d: 30 },
		});
		expect(parseSelection(["2026-10-30", "2026-10-24"], true)).toEqual({
			kind: "span",
			from: { y: 2026, m: 10, d: 24 },
			to: { y: 2026, m: 10, d: 30 },
		});
		expect(parseSelection(["2026-10-24"], true)).toEqual({
			kind: "from",
			day: { y: 2026, m: 10, d: 24 },
		});
		expect(longDate({ y: 2026, m: 10, d: 30 })).toBe("Oct 30, 2026");
		expect(spanText({ y: 2026, m: 10, d: 24 }, { y: 2026, m: 10, d: 30 }, false)).toBe("Oct 24 – 30");
		expect(spanText({ y: 2026, m: 9, d: 28 }, { y: 2026, m: 10, d: 4 }, false)).toBe("Sep 28 – Oct 4");
		expect(spanText({ y: 2025, m: 12, d: 30 }, { y: 2026, m: 1, d: 2 }, true)).toBe(
			"Dec 30, 2025 – Jan 2, 2026",
		);
	});

	it("checks min/max bounds and today", () => {
		const min = { y: 2026, m: 10, d: 10 };
		const max = { y: 2026, m: 10, d: 20 };
		expect(dayOff({ y: 2026, m: 10, d: 9 }, min, max)).toBe(true);
		expect(dayOff({ y: 2026, m: 10, d: 15 }, min, max)).toBe(false);
		expect(dayOff({ y: 2026, m: 10, d: 21 }, min, max)).toBe(true);
		expect(parseDay(dayString(todayDay()))).toEqual(todayDay());
	});
});
