// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const themeScss = readFileSync(fileURLToPath(new URL("./theme.scss", import.meta.url)), "utf8");
const tailwindCss = readFileSync(fileURLToPath(new URL("../tailwindsetup.css", import.meta.url)), "utf8");

function cssValue(source: string, name: string): string | undefined {
    return new RegExp(`--${name}:\\s*([\\s\\S]*?);`).exec(source)?.[1].replace(/\s+/g, " ").trim();
}

describe("Zeta chrome palette", () => {
    it("uses the unified accent roles for chrome success/palette slots", () => {
        expect(cssValue(themeScss, "success-color")).toBe("#3ecf8e");
        expect(cssValue(themeScss, "conn-icon-color-8")).toBe("var(--accent-mark)");
        expect(cssValue(themeScss, "sysinfo-cpu-color")).toBe("var(--accent-mark)");
        expect(cssValue(tailwindCss, "color-success")).toBe("#3ecf8e");
        expect(cssValue(themeScss, "accent-mark")).toBe("#5a8cff");
        expect(cssValue(themeScss, "accent-ink")).toBe("#9dbcff");
        expect(cssValue(themeScss, "accent-fill")).toBe("#2a5fe0");
        expect(cssValue(tailwindCss, "color-accent")).toBe("#5a8cff");
        expect(cssValue(themeScss, "accent-color")).toBe("var(--accent-mark)");
    });

    it("declares color-scheme and real elevation tokens", () => {
        expect(themeScss).toContain("color-scheme: dark;");
        expect(cssValue(themeScss, "shadow-menu")).not.toBe("none");
        expect(cssValue(themeScss, "shadow-modal")).not.toBe("none");
        expect(cssValue(themeScss, "rim")).toBeDefined();
        expect(cssValue(themeScss, "card-shadow")).not.toBe("none");
        expect(themeScss).not.toContain("box-shadow: box-shadow:");
    });

    it("keeps ANSI terminal colors on the Tern dark palette", () => {
        expect(cssValue(themeScss, "term-green")).toBe("#3ecf8e");
        expect(cssValue(themeScss, "term-bright-green")).toBe("#6fe3b0");
        expect(cssValue(tailwindCss, "ansi-green")).toBe("#3ecf8e");
        expect(cssValue(tailwindCss, "ansi-red")).toBe("#ff6166");
    });

    it("no longer carries the upstream chrome success green", () => {
        expect(themeScss).not.toContain("rgb(78, 154, 6)");
        expect(tailwindCss).not.toContain("rgb(78, 154, 6)");
    });
});

describe("monospace font stack contract", () => {
    const requiredFamilies = [
        "Sarasa Mono SC",
        "Noto Sans Mono CJK SC",
        "Source Han Mono SC",
        "Cascadia Code",
        "JetBrains Mono",
        "Hack",
    ];

    it.each([
        ["theme --fixed-font", cssValue(themeScss, "fixed-font")],
        ["tailwind --font-mono", cssValue(tailwindCss, "font-mono")],
    ])("%s lists every multilingual family and ends with monospace", (_label, stack) => {
        expect(stack).toBeDefined();
        for (const family of requiredFamilies) {
            expect(stack).toContain(`"${family}"`);
        }
        expect(stack?.trimEnd().endsWith("monospace")).toBe(true);
    });
});
