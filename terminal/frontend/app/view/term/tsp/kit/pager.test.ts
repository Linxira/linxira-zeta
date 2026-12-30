// Copyright 2026, Linxira OS.
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import {
	formatGroup,
	pagerClamp,
	pagerLast,
	pagerModel,
	pagerMore,
	pagerRangeText,
	pagerWindow,
} from "./pager";

describe("pager math", () => {
	it("derives pages from total and size and clamps the page", () => {
		const model = pagerModel({ total: 312, size: 50, page: 9 });
		expect(model.pages).toBe(7);
		expect(pagerLast(model)).toBe(7);
		expect(pagerClamp(model, model.page)).toBe(7);
		expect(pagerClamp(model, 0)).toBe(1);
		const pages = pagerModel({ pages: 26, page: 3 });
		expect(pagerLast(pages)).toBe(26);
		expect(pagerModel({ variant: "more", total: 312, size: 50, page: 2 }).variant).toBe("more");
	});

	it("keeps the seven-slot page window", () => {
		const shown = (page: number, last: number) =>
			pagerWindow(page, last)
				.map(slot => (slot.kind === "page" ? String(slot.page) : "…"))
				.join(" ");
		expect(shown(1, 1)).toBe("1");
		expect(shown(3, 7)).toBe("1 2 3 4 5 6 7");
		expect(shown(3, 26)).toBe("1 2 3 4 5 … 26");
		expect(shown(5, 26)).toBe("1 … 4 5 6 … 26");
		expect(shown(23, 26)).toBe("1 … 22 23 24 25 26");
		expect(shown(26, 26)).toBe("1 … 22 23 24 25 26");
		expect(shown(5, 8)).toBe("1 … 4 5 6 7 8");
	});

	it("formats counts and range text", () => {
		expect(formatGroup(0)).toBe("0");
		expect(formatGroup(312)).toBe("312");
		expect(formatGroup(1_048_576)).toBe("1,048,576");
		const model = pagerModel({ total: 312, size: 50, page: 2, label: "rows" });
		expect(pagerRangeText(model, 2)).toEqual({ pre: "", cur: "51–100", of: "of 312 rows" });
		expect(pagerRangeText(pagerModel({ total: 0, size: 50 }), 1)).toEqual({
			pre: "",
			cur: "0",
			of: "of 0",
		});
		expect(pagerRangeText(pagerModel({ pages: 26 }), 3)).toEqual({
			pre: "Page",
			cur: "3",
			of: "of 26",
		});
	});

	it("computes the more row and its done state", () => {
		const model = pagerModel({ variant: "more", total: 312, size: 50, page: 2, label: "rows" });
		const more = pagerMore(model, 2);
		expect(more.done).toBe(false);
		expect(more.text).toBe("Show 50 more rows");
		expect(more.left).toBe("212 left");
		expect(pagerMore({ ...model, loading: true }, 2).text).toBe("Loading…");
		expect(pagerMore(model, 7)).toEqual({
			done: true,
			text: "All 312 rows shown",
			loading: false,
		});
	});
});
