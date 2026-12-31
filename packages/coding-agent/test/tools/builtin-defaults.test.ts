import { describe, expect, test } from "bun:test";
import { Settings } from "@linxiraos/zeta/config/settings";
import { resolveBuiltinToolPlan, type ToolSession } from "@linxiraos/zeta/tools";
import { BUILTIN_TOOL_HELP, BUILTIN_TOOL_NAMES } from "@linxiraos/zeta/tools/builtin-names";
import { isBuiltinAllowedByToolProfile } from "@linxiraos/zeta/tools/tool-policy";

describe("BUILTIN_TOOL_HELP", () => {
	// `zetacode --help` groups tools by this map; it must match what a default session actually gets.
	test("matches the tools a top-level session allows under default settings", async () => {
		const session: ToolSession = {
			cwd: "/tmp",
			hasUI: true,
			getSessionFile: () => null,
			getSessionSpawns: () => "*",
			settings: Settings.isolated(),
			skipPythonPreflight: true,
		};
		const plan = await resolveBuiltinToolPlan(session);
		// `detected` tools depend on host capabilities, such as judge availability.
		const settled = BUILTIN_TOOL_NAMES.filter(name => BUILTIN_TOOL_HELP[name].defaultState !== "detected");
		const actual = Object.fromEntries(settled.map(name => [name, plan.isAllowed(name) ? "on" : "off"]));
		const declared = Object.fromEntries(settled.map(name => [name, BUILTIN_TOOL_HELP[name].defaultState]));
		expect(actual).toEqual(declared);
	});

	// ADR-0129: selection quality must not change the documented preset sizes.
	test("keeps the documented tools.profile tiers at 4/5/12", () => {
		const tier = (profile: "super-minimal" | "minimal" | "standard") =>
			BUILTIN_TOOL_NAMES.filter(
				name =>
					name !== "mcp_manage" &&
					isBuiltinAllowedByToolProfile(name, Settings.isolated({ "tools.profile": profile })),
			).sort();

		expect(tier("super-minimal")).toEqual(["bash", "edit", "read", "write"]);
		expect(tier("minimal")).toEqual(["bash", "edit", "read", "web_search", "write"]);
		expect(tier("standard")).toEqual([
			"ask",
			"bash",
			"edit",
			"find",
			"glob",
			"grep",
			"read",
			"task",
			"todo",
			"wait",
			"web_search",
			"write",
		]);
	});
});
