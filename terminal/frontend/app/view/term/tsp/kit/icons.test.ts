// Copyright 2026, Linxira OS.
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import { isKnownIcon, providerGlyph, providerSlug, resolveIcon, roleIconName } from "./icons";

describe("icon resolution", () => {
	it("resolves direct names, dotted symbols and omp aliases", () => {
		expect(resolveIcon("folder").glyph).toBe("▤");
		expect(resolveIcon("icon.folder").glyph).toBe("▤");
		expect(resolveIcon("status.error").glyph).toBe("⊗");
		expect(resolveIcon("success").glyph).toBe("✓");
		expect(resolveIcon("tool.webSearch").glyph).toBe("↗");
		expect(resolveIcon("bash").glyph).toBe(">_");
		expect(isKnownIcon("folder")).toBe(true);
	});

	it("resolves provider logos and normalizes provider ids", () => {
		expect(providerSlug("llama.cpp")).toBe("llama-cpp");
		expect(providerGlyph("anthropic")).toEqual({ glyph: "✳", fallback: false });
		expect(resolveIcon("provider:anthropic")).toEqual({
			glyph: "✳",
			provider: "anthropic",
			fallback: false,
		});
		expect(resolveIcon("provider:llama.cpp").glyph).toBe("▲");
		expect(resolveIcon("provider:google-ai-ultra").glyph).toBe("✦");
		const unknown = resolveIcon("provider:acme-labs");
		expect(unknown.provider).toBe("acme-labs");
		expect(unknown.fallback).toBe(true);
		expect(unknown.glyph).toBe("AC");
	});

	it("never returns a blank glyph for an unknown non-empty icon", () => {
		const unknown = resolveIcon("totally-unknown-icon");
		expect(unknown.fallback).toBe(true);
		expect(unknown.glyph).toBe("◇");
		expect(resolveIcon("").glyph).toBe("");
	});

	it("maps roles and lens families to icon names", () => {
		expect(roleIconName("omp.tool.bash")).toBe("terminal");
		expect(roleIconName("omp.tool.web_search")).toBe("globe");
		expect(roleIconName("lens.git.log")).toBe("branch");
		expect(roleIconName("lens.unknown")).toBe("terminal");
		expect(roleIconName("zeta.composer")).toBeUndefined();
	});
});
