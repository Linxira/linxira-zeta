import { describe, expect, it } from "bun:test";
import { isUserAuthoredPrompt, USER_PROMPT_SCHEMA_VERSION, userPromptText } from "@linxiraos/pi-ai";

describe("canonical user-prompt contract", () => {
	it("accepts free-form user prose only", () => {
		expect(isUserAuthoredPrompt({ role: "user" })).toBe(true);
		expect(isUserAuthoredPrompt({ role: "user", synthetic: false, attribution: "user" })).toBe(true);
		// Synthetic continuations, agent-relayed steers, and command/template
		// expansions are generated text; scoring them measures our prompts.
		expect(isUserAuthoredPrompt({ role: "user", synthetic: true })).toBe(false);
		expect(isUserAuthoredPrompt({ role: "user", attribution: "agent" })).toBe(false);
		expect(isUserAuthoredPrompt({ role: "user", promptOrigin: "command" })).toBe(false);
		expect(isUserAuthoredPrompt({ role: "user", promptOrigin: "template" })).toBe(false);
		expect(isUserAuthoredPrompt({ role: "assistant" })).toBe(false);
		expect(isUserAuthoredPrompt({})).toBe(false);
	});

	it("returns string content verbatim and joins text blocks with a newline", () => {
		expect(userPromptText("  keep the spacing  ")).toBe("  keep the spacing  ");
		expect(
			userPromptText([
				{ type: "text", text: "look at src/a.ts" },
				{ type: "text", text: "it throws on load" },
			]),
		).toBe("look at src/a.ts\nit throws on load");
		// Media is not user-authored text; a media-only prompt has none.
		expect(
			userPromptText([
				{ type: "text", text: "what is this?" },
				{ type: "image", data: "AAAA", mimeType: "image/png" },
			]),
		).toBe("what is this?");
		expect(userPromptText([{ type: "image", data: "AAAA", mimeType: "image/png" }])).toBe("");
		expect(userPromptText([])).toBe("");
	});

	it("pins the schema version the extractor implements", () => {
		// Bumping the extractor without bumping the version would let derived
		// rows mix two definitions of "the user's prompt".
		expect(USER_PROMPT_SCHEMA_VERSION).toBe(2);
	});
});
