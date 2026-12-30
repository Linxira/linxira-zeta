// Copyright 2026, Linxira OS.
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import { breadcrumbFold, breadcrumbSlots, foldedCrumbs } from "./breadcrumb";
import { avatarHue, avatarInitials, avatarSizeClass, avatarStackShown, avatarVariant } from "./avatar";
import { fuzzyHits, parseSelectOptions, selectCursor } from "./select";
import { pickerFitClasses } from "./picker";

describe("breadcrumb folding", () => {
	it("keeps the first and last crumbs and folds the middle", () => {
		expect(breadcrumbFold(3, undefined)).toEqual({ start: 0, end: 0 });
		expect(breadcrumbFold(6, 3)).toEqual({ start: 1, end: 4 });
		expect(foldedCrumbs(6, breadcrumbFold(6, 3))).toEqual([1, 2, 3]);
		expect(breadcrumbFold(5, 1)).toEqual({ start: 0, end: 4 });
		expect(breadcrumbSlots(4, breadcrumbFold(4, 2))).toEqual([
			{ kind: "crumb", index: 0 },
			{ kind: "fold", start: 1, end: 3 },
			{ kind: "crumb", index: 3 },
		]);
		expect(breadcrumbSlots(3, { start: 0, end: 0 })).toEqual([
			{ kind: "crumb", index: 0 },
			{ kind: "crumb", index: 1 },
			{ kind: "crumb", index: 2 },
		]);
	});
});

describe("avatar helpers", () => {
	it("derives initials, hue, size and stack count", () => {
		expect(avatarInitials("Ada Lovelace")).toBe("AL");
		expect(avatarInitials("claude")).toBe("CL");
		expect(avatarInitials("  ")).toBe("");
		expect(avatarHue("seed")).toBe(avatarHue("seed"));
		expect(avatarHue("seed")).toBeGreaterThanOrEqual(0);
		expect(avatarHue("seed")).toBeLessThan(360);
		expect(avatarSizeClass("lg")).toBe("s-lg");
		expect(avatarSizeClass("bogus")).toBe("s-md");
		expect(avatarVariant("square")).toBe("square");
		expect(avatarVariant(undefined)).toBe("circle");
		expect(avatarStackShown(5, 2)).toBe(2);
		expect(avatarStackShown(3, 2)).toBe(3);
		expect(avatarStackShown(4, undefined)).toBe(4);
	});
});

describe("select fuzzy matching and parsing", () => {
	it("highlights substrings first and falls back to subsequences", () => {
		expect(fuzzyHits("Beta", "be")).toEqual([[0, 2]]);
		expect(fuzzyHits("beta", "bt")).toEqual([
			[0, 1],
			[2, 3],
		]);
		expect(fuzzyHits("Alpha", "zz")).toBeUndefined();
		expect(fuzzyHits("Alpha", "")).toBeUndefined();
		expect(selectCursor("query", 2)).toBe(2);
		expect(selectCursor("query", 99)).toBe(5);
		expect(selectCursor("query", undefined)).toBe(5);
	});

	it("parses string and object options including icons and groups", () => {
		const options = parseSelectOptions([
			"alpha",
			{ value: "beta", label: "Beta", detail: "Second", group: "B", icon: "folder", disabled: "locked", mono: true },
			{ label: "no value" },
		]);
		expect(options).toEqual([
			{ value: "alpha", label: "alpha" },
			{
				value: "beta",
				label: "Beta",
				detail: "Second",
				disabled: "locked",
				group: "B",
				icon: "folder",
				mono: true,
			},
		]);
	});
});

describe("picker fit classes", () => {
	it("emits width and placement classes", () => {
		const base = {
			previewPlacement: "side" as const,
			hasPreview: true,
			anchorKind: "composer" as const,
			actions: [{ keys: ["esc"] }],
			flowUp: false,
		};
		expect(pickerFitClasses({ ...base, width: undefined })).toEqual([
			"tsp-picker-at-composer",
			"tsp-picker-moored",
		]);
		const narrow = pickerFitClasses({ ...base, width: 420 });
		expect(narrow).toContain("tsp-picker-narrow");
		expect(narrow).toContain("tsp-picker-pv-hide");
		expect(narrow).toContain("tsp-picker-fold-keys");
		expect(narrow).toContain("tsp-picker-fold-esc");
		const flow = pickerFitClasses({ ...base, width: 900, flowUp: true, anchorKind: "none" });
		expect(flow).toEqual(["tsp-picker-flow-up"]);
	});
});
