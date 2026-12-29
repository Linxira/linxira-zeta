import { describe, expect, test } from "bun:test";
import { stripVTControlCharacters } from "node:util";
import { formatSessionExitSummary } from "../../src/utils/session-exit-summary";

describe("formatSessionExitSummary", () => {
	test("renders a session card with usage and resume command", () => {
		const text = stripVTControlCharacters(
			formatSessionExitSummary({
				title: "Fix UI bugs",
				cwd: "C:/repo",
				model: "deepseek-v4.1-flash",
				messages: 12,
				toolCalls: 4,
				tokens: 25400,
				cost: 0.1234,
				resumeCommand: "zeta --resume abc123",
			}),
		);
		expect(text).toContain("ζ Zeta");
		expect(text).toContain("session ended");
		expect(text).toContain("Fix UI bugs");
		expect(text).toContain("C:/repo");
		expect(text).toContain("deepseek-v4.1-flash · 12 messages · 4 tool calls · 25.4k tokens · $0.1234");
		expect(text).toContain("Resume this session with");
		expect(text).toContain("$ zeta --resume abc123");
	});

	test("uses attach command when the session is backend-owned", () => {
		const text = stripVTControlCharacters(
			formatSessionExitSummary({ attachCommand: "zetacode --attach-session backend-1" }),
		);
		expect(text).toContain("Attach to this session with");
		expect(text).toContain("zetacode --attach-session backend-1");
		expect(text).not.toContain("Resume this session with");
	});
});
