// Copyright 2026, Linxira OS.
// SPDX-License-Identifier: Apache-2.0

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { ansi256Rgb, ansiSegments } from "./renderer";

const CSS = readFileSync(fileURLToPath(new URL("./renderer.css", import.meta.url)), "utf8");

function only(source: string) {
	const segments = ansiSegments(source);
	return segments.map(segment => segment.text).join("");
}

describe("ansiSegments extended SGR", () => {
	it("supports 256-color and truecolor foregrounds and backgrounds", () => {
		const index = ansiSegments("\x1b[38;5;196mA\x1b[0m");
		expect(index[0]!.className).toContain("tsp-ansi-fg-rgb");
		expect(index[0]!.style).toMatchObject({ "--tsp-ansi-fg": "rgb(255 0 0)" });

		const bgIndex = ansiSegments("\x1b[48;5;21mB\x1b[0m");
		expect(bgIndex[0]!.className).toContain("tsp-ansi-bg-rgb");
		expect(bgIndex[0]!.style).toMatchObject({ "--tsp-ansi-bg": "rgb(0 0 255)" });

		const rgb = ansiSegments("\x1b[38;2;12;34;56mC\x1b[0m");
		expect(rgb[0]!.style).toMatchObject({ "--tsp-ansi-fg": "rgb(12 34 56)" });

		const rgbBg = ansiSegments("\x1b[48;2;200;10;20mD\x1b[0m");
		expect(rgbBg[0]!.style).toMatchObject({ "--tsp-ansi-bg": "rgb(200 10 20)" });

		const colon = ansiSegments("\x1b[38:2::1:2:3mE\x1b[38:5:196mF\x1b[0m");
		expect(colon[0]!.style).toMatchObject({ "--tsp-ansi-fg": "rgb(1 2 3)" });
		expect(colon[1]!.style).toMatchObject({ "--tsp-ansi-fg": "rgb(255 0 0)" });
	});

	it("resets foreground (39) and background (49) independently", () => {
		const segments = ansiSegments("\x1b[31;44mA\x1b[39mB\x1b[49mC");
		expect(segments).toHaveLength(3);
		expect(segments[0]!.className).toContain("tsp-ansi-fg-red");
		expect(segments[0]!.className).toContain("tsp-ansi-bg-blue");
		expect(segments[1]!.className).not.toContain("tsp-ansi-fg-");
		expect(segments[1]!.className).toContain("tsp-ansi-bg-blue");
		expect(segments[2]!.className).not.toContain("tsp-ansi-fg-");
		expect(segments[2]!.className).not.toContain("tsp-ansi-bg-");
	});

	it("supports conceal, blink, double underline and overline attributes", () => {
		const conceal = ansiSegments("\x1b[8mhidden\x1b[28mshown");
		expect(conceal[0]!.className).toContain("tsp-ansi-conceal");
		expect(conceal[1]!.className).not.toContain("tsp-ansi-conceal");

		const blink = ansiSegments("\x1b[5mslow\x1b[6mrapid\x1b[25moff");
		expect(blink[0]!.className).toContain("tsp-ansi-blink");
		expect(blink[1]!.className).toContain("tsp-ansi-rapid-blink");
		expect(blink[2]!.className).not.toContain("blink");

		const double = ansiSegments("\x1b[21mdouble\x1b[24mplain");
		expect(double[0]!.className).toContain("tsp-ansi-double-underline");
		expect(double[1]!.className).not.toContain("tsp-ansi-double-underline");

		const overline = ansiSegments("\x1b[53mover\x1b[55mplain");
		expect(overline[0]!.className).toContain("tsp-ansi-overline");
		expect(overline[1]!.className).not.toContain("tsp-ansi-overline");
	});

	it("consumes underline-color arguments and swaps inverse colors", () => {
		const underline = ansiSegments("\x1b[58;5;196;1mB\x1b[0m");
		expect(underline[0]!.className).toContain("tsp-ansi-bold");
		expect(underline[0]!.className).not.toContain("tsp-ansi-fg-rgb");
		expect(underline[0]!.style).toBeUndefined();

		const inverse = ansiSegments("\x1b[31;44;7mX\x1b[0m");
		expect(inverse[0]!.className).toContain("tsp-ansi-fg-blue");
		expect(inverse[0]!.className).toContain("tsp-ansi-bg-red");
	});

	it("maps the 256-color cube and gray ramp", () => {
		expect(ansi256Rgb(16)).toEqual({ r: 0, g: 0, b: 0 });
		expect(ansi256Rgb(196)).toEqual({ r: 255, g: 0, b: 0 });
		expect(ansi256Rgb(231)).toEqual({ r: 255, g: 255, b: 255 });
		expect(ansi256Rgb(232)).toEqual({ r: 8, g: 8, b: 8 });
		expect(ansi256Rgb(255)).toEqual({ r: 238, g: 238, b: 238 });
		expect(ansi256Rgb(15)).toBeUndefined();
		expect(only("\x1b[38;5;9mred\x1b[0m")).toBe("red");
	});
});

describe("ANSI CSS follows the active palette", () => {
	it("uses semantic ANSI tokens instead of fixed Tango values", () => {
		expect(CSS).toContain("--tsp-ansi-1: var(--tsp-theme-ansi-1, var(--term-red");
		expect(CSS).toContain(".tsp-ansi-fg-red {\n    color: var(--tsp-ansi-1);");
		expect(CSS).toContain(".tsp-ansi-bg-bright-blue {\n    background: var(--tsp-ansi-12);");
		expect(CSS).not.toMatch(/\.tsp-ansi-fg-red\s*\{\s*color:\s*var\(--term-red\)/);
		expect(CSS).toContain(".tsp-ansi-fg-rgb {\n    color: var(--tsp-ansi-fg);");
		expect(CSS).toContain(".tsp-ansi-bg-rgb {\n    background: var(--tsp-ansi-bg);");
	});
});
