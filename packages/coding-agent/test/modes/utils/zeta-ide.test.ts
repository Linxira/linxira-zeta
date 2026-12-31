import { describe, expect, it } from "bun:test";
import type { InteractiveModeContext } from "../../../src/modes/types";
import { openInHostZetaIde, zetaIdeHostFields, type ZetaIdeHostChannel } from "../../../src/modes/utils/zeta-ide";
import { BUILTIN_ZETA_SLASH_COMMANDS } from "../../../src/slash-commands/builtin-zeta";
import type { ParsedSlashCommand, TuiSlashCommandRuntime } from "../../../src/slash-commands/types";

interface HostCall {
	readonly cmd: string;
	readonly fields: Readonly<Record<string, unknown>> | undefined;
}

function fakeHost(features: readonly string[], answer = true) {
	const calls: HostCall[] = [];
	const host: ZetaIdeHostChannel = {
		feature: name => features.includes(name),
		hostCommand: (cmd, fields) => {
			calls.push({ cmd, fields });
			return answer;
		},
	};
	return { host, calls };
}

function tuiHandler(name: string) {
	const spec = BUILTIN_ZETA_SLASH_COMMANDS.find(command => command.name === name);
	if (!spec?.handleTui) throw new Error(`missing TUI handler for /${name}`);
	return spec.handleTui as (command: ParsedSlashCommand, runtime: TuiSlashCommandRuntime) => Promise<void> | void;
}

function runtimeWithHost(host: ZetaIdeHostChannel | undefined): {
	readonly runtime: TuiSlashCommandRuntime;
	readonly warnings: string[];
} {
	const warnings: string[] = [];
	const ctx = {
		shell: { host },
		showWarning: (text: string) => warnings.push(text),
		showError: () => {},
		sessionManager: { getCwd: () => process.cwd() },
	} as unknown as InteractiveModeContext;
	return { runtime: { ctx }, warnings };
}

describe("IDE host handoff", () => {
	it("omits empty arguments and keeps the answer format", () => {
		expect(zetaIdeHostFields({ mode: "ide" })).toEqual({ mode: "ide" });
		expect(zetaIdeHostFields({ mode: "ide", arg: "  src/main.ts:12:4  " })).toEqual({
			mode: "ide",
			arg: "src/main.ts:12:4",
		});
		expect(zetaIdeHostFields({ mode: "answer", arg: "out/report.md", format: "markdown" })).toEqual({
			mode: "answer",
			arg: "out/report.md",
			format: "markdown",
		});
		expect(zetaIdeHostFields({ mode: "markdown", arg: "docs/Guide.md", format: "html" })).toEqual({
			mode: "markdown",
			arg: "docs/Guide.md",
		});
	});

	it("only sends ide.open when the host advertises host-ide", () => {
		const absent = fakeHost([]);
		expect(openInHostZetaIde(absent.host, { mode: "ide" })).toBe(false);
		expect(absent.calls).toHaveLength(0);

		const adversarial = fakeHost(["host-ide"], false);
		expect(openInHostZetaIde(adversarial.host, { mode: "ide" })).toBe(false);
		expect(adversarial.calls).toEqual([{ cmd: "ide.open", fields: { mode: "ide" } }]);

		expect(openInHostZetaIde(undefined, { mode: "ide" })).toBe(false);
		expect(openInHostZetaIde({ feature: () => true }, { mode: "ide" })).toBe(false);

		const supported = fakeHost(["host-ide"]);
		expect(openInHostZetaIde(supported.host, { mode: "ide", arg: "README.md" })).toBe(true);
		expect(supported.calls).toEqual([{ cmd: "ide.open", fields: { mode: "ide", arg: "README.md" } }]);
	});

	it("routes /ide through the host-ide split instead of suspending", async () => {
		const { host, calls } = fakeHost(["host-ide"]);
		const { runtime } = runtimeWithHost(host);
		await tuiHandler("ide")({ name: "ide", args: "src/main.ts:12:4", text: "/ide src/main.ts:12:4" }, runtime);
		expect(calls).toEqual([{ cmd: "ide.open", fields: { mode: "ide", arg: "src/main.ts:12:4" } }]);
	});

	it("opens a workspace-only /ide as a bare IDE request", async () => {
		const { host, calls } = fakeHost(["host-ide"]);
		const { runtime } = runtimeWithHost(host);
		await tuiHandler("ide")({ name: "ide", args: "", text: "/ide" }, runtime);
		expect(calls).toEqual([{ cmd: "ide.open", fields: { mode: "ide" } }]);
	});

	it("routes /markdown through the host-ide viewer", async () => {
		const { host, calls } = fakeHost(["host-ide"]);
		const { runtime } = runtimeWithHost(host);
		await tuiHandler("markdown")(
			{ name: "markdown", args: "docs/My Notes.md", text: "/markdown docs/My Notes.md" },
			runtime,
		);
		expect(calls).toEqual([{ cmd: "ide.open", fields: { mode: "markdown", arg: "docs/My Notes.md" } }]);
	});

	it("keeps the /markdown usage warning without a host query", async () => {
		const { host, calls } = fakeHost(["host-ide"]);
		const { runtime, warnings } = runtimeWithHost(host);
		await tuiHandler("markdown")({ name: "markdown", args: "", text: "/markdown" }, runtime);
		expect(calls).toHaveLength(0);
		expect(warnings).toHaveLength(1);
	});
});
