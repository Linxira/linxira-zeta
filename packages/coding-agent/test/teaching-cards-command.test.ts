import { afterEach, beforeAll, describe, expect, test, vi } from "bun:test";
import { M } from "../src/i18n";
import { CommandController } from "../src/modes/controllers/command-controller";
import { executeBuiltinSlashCommand, lookupBuiltinSlashCommand } from "../src/slash-commands/builtin-registry";
import type { SlashCommandRuntime } from "../src/slash-commands/types";
import { initTheme } from "../src/ui/theme/service";
import { hintUsage } from "../src/utils/usage-counter";
import { describeTree } from "@linxiraos/pi-tui/testing/corpus";
import { staticEnvironment } from "@linxiraos/pi-tui/term/paint";
import { currentTheme } from "@linxiraos/pi-tui/theme/runtime";
import { createInteractiveModeContext } from "./helpers/interactive-mode-context";

interface Described {
	readonly k: string;
	readonly p?: Record<string, unknown>;
	readonly c?: readonly Described[];
}

beforeAll(() => {
	initTheme();
});

afterEach(() => {
	vi.restoreAllMocks();
});

function wireDeck(ctx: ReturnType<typeof createInteractiveModeContext>): CommandController {
	const controller = new CommandController(ctx);
	ctx.showTeachingDeck = cardId => controller.showTeachingDeck(cardId);
	return controller;
}

function textOf(node: Described): string {
	const out: string[] = [];
	const walk = (current: Described) => {
		const spans = current.p?.spans;
		if (Array.isArray(spans)) {
			for (const span of spans) if (span && typeof span === "object" && "t" in span) out.push(String(span.t));
		}
		if (typeof current.p?.text === "string") out.push(current.p.text);
		for (const child of current.c ?? []) walk(child);
	};
	walk(node);
	return out.join("\n");
}

describe("/learn command", () => {
	test("opens the deck natively in the report-sheet role and restores composer focus on close", async () => {
		const ctx = createInteractiveModeContext();
		wireDeck(ctx);
		vi.spyOn(ctx.shell, "native").mockReturnValue(true);
		const opened = await executeBuiltinSlashCommand("/learn", { ctx });
		expect(opened).toBe(true);
		expect(ctx.shell.overlays.open()).toBe(true);

		const overlay = ctx.shell.overlays.top()!;
		expect(overlay.node.props()).toMatchObject({ role: "zeta.overlay.report", size: "lg", modal: true });
		expect(textOf(describeTree(overlay.node, staticEnvironment(currentTheme())) as Described)).toContain(
			M.learnTitle,
		);
		expect(hintUsage.get("learn.fixture")).toBeGreaterThan(0);

		overlay.close();
		expect(ctx.shell.focused()).toBe(ctx.composer.field);
	});

	test("text TUI mounts the deck as a full-screen page", async () => {
		const ctx = createInteractiveModeContext();
		wireDeck(ctx);
		await executeBuiltinSlashCommand("/learn", { ctx });
		expect(ctx.shell.overlays.top()!.node.props()).toMatchObject({ role: "zeta.app.screen", size: "full" });
	});

	test("/tour is the same command and /learn <card> opens that card", async () => {
		expect(lookupBuiltinSlashCommand("tour")).toBe(lookupBuiltinSlashCommand("learn"));
		const ctx = createInteractiveModeContext();
		wireDeck(ctx);
		await executeBuiltinSlashCommand("/tour tools", { ctx });
		expect(ctx.shell.overlays.open()).toBe(true);
		const overlay = ctx.shell.overlays.top()!;
		expect(textOf(describeTree(overlay.node, staticEnvironment(currentTheme())) as Described)).toContain(
			M.learnCardToolsTitle,
		);
	});

	test("an unknown card id returns the exact usage error and opens nothing", async () => {
		const ctx = createInteractiveModeContext();
		await executeBuiltinSlashCommand("/learn nope", { ctx });
		expect(ctx.showWarning).toHaveBeenCalledWith(
			M.learnUnknownCardFmt
				.replace("%s", "nope")
				.replace("%s", "start, composer, model, tools, edits, shell, plan, todo, board, sessions, agents, usage"),
		);
		expect(ctx.shell.overlays.open()).toBe(false);
	});

	test("headless /learn prints the plain-text index and the TUI hint", async () => {
		const spec = lookupBuiltinSlashCommand("learn")!;
		const headless = createInteractiveModeContext();
		const output: string[] = [];
		await spec.handle?.({ name: "learn", args: "", text: "/learn" }, {
			session: headless.session,
			sessionManager: headless.sessionManager,
			settings: headless.settings,
			cwd: process.cwd(),
			output: (text: string) => {
				output.push(text);
			},
		} as unknown as SlashCommandRuntime);
		const text = output.join("\n");
		expect(text).toContain(M.learnTitle);
		expect(text).toContain(M.learnChapterGetGoing);
		expect(text).toContain(M.learnHeadlessHint);
	});

	test("attached sessions refuse with the exact attach message", async () => {
		const ctx = createInteractiveModeContext();
		ctx.backendAttach = {} as never;
		await executeBuiltinSlashCommand("/learn", { ctx });
		expect(ctx.showWarning).toHaveBeenCalledWith(M.learnAttachNotice);
		expect(ctx.shell.overlays.open()).toBe(false);
	});

	test("streaming turns and open dialogs refuse with their notices", async () => {
		const streaming = createInteractiveModeContext({ session: { isStreaming: true } });
		await executeBuiltinSlashCommand("/learn", { ctx: streaming });
		expect(streaming.showWarning).toHaveBeenCalledWith(M.learnStreamingNotice);

		const dialog = createInteractiveModeContext();
		dialog.composerOwner = { node: {} as never, owns: () => true };
		await executeBuiltinSlashCommand("/learn", { ctx: dialog });
		expect(dialog.showWarning).toHaveBeenCalledWith(M.learnDialogNotice);
	});

	test("a narrow terminal falls back to the report index", async () => {
		const ctx = createInteractiveModeContext();
		vi.spyOn(ctx.shell, "size").mockReturnValue({ columns: 40, rows: 10 });
		await executeBuiltinSlashCommand("/learn", { ctx });
		expect(ctx.showCommandReport).toHaveBeenCalledWith(
			expect.objectContaining({ title: M.learnTitle, body: expect.any(Function) }),
		);
	});

	test("a session switch closes the deck through clearCommandReport", async () => {
		const ctx = createInteractiveModeContext();
		const controller = new CommandController(ctx);
		vi.spyOn(ctx.shell, "native").mockReturnValue(true);
		await controller.showTeachingDeck();
		expect(ctx.shell.overlays.open()).toBe(true);
		controller.clearCommandReport();
		expect(ctx.shell.overlays.open()).toBe(false);
		expect(ctx.shell.focused()).toBe(ctx.composer.field);
	});
});
