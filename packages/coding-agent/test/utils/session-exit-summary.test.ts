import { describe, expect, test } from "bun:test";
import { stripVTControlCharacters } from "node:util";
import { formatSessionExitSummary } from "../../src/utils/session-exit-summary";

describe("formatSessionExitSummary", () => {
	test("renders a minimal exit hint with the resume command and no past-session stats", () => {
		const text = stripVTControlCharacters(
			formatSessionExitSummary({
				title: "Fix UI bugs",
				resumeCommand: "zeta --resume abc123",
			}),
		);
		expect(text).toContain("ζ Zeta");
		expect(text).toContain("session ended");
		expect(text).toContain("Fix UI bugs");
		expect(text).toContain("Resume this session with");
		expect(text).toContain("$ zeta --resume abc123");
		expect(text).not.toContain("╭");
		expect(text).not.toContain("messages");
		expect(text).not.toContain("tokens");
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
