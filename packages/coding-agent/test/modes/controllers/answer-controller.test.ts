import { afterEach, describe, expect, it, vi } from "bun:test";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import {
	createRoot,
	type Host,
	type JSXNode,
	resolveChildren,
	type UiEvent,
	type UiNode,
} from "@linxiraos/pi-tui";
import { TempDir } from "@linxiraos/pi-utils";
import { AnswerController } from "@linxiraos/zeta/modes/controllers/answer-controller";
import { ANSWER_ARTIFACT_EVENT_CHANNEL } from "@linxiraos/zeta/answer/answer-artifact";
import {
	requestHostAnswerOpen,
	runZetaIdeHandoff,
	zetaIdeAnswerArgs,
	type ZetaIdeHostBridge,
} from "@linxiraos/zeta/modes/utils/zeta-ide";
import type { AgentMessage } from "@linxiraos/pi-agent-core";
import { type AnswerArtifactView, AnswerPin, AnswerPinModel } from "../../../src/ui/dock/answer-pin";
import { printRows } from "@linxiraos/zeta/ui/print-rows";
import { EventBus } from "@linxiraos/zeta/utils/event-bus";
import { createInteractiveModeContext } from "../../helpers/interactive-mode-context";
import { keyEvent } from "../../helpers/input-harness";

const scratch = path.resolve(import.meta.dir, "../../../../../temp");

function roleOf(node: UiNode): string | undefined {
	const props: unknown = node.props();
	if (props && typeof props === "object" && "role" in props && typeof props.role === "string") return props.role;
	return undefined;
}

function findRole(node: UiNode, role: string): UiNode | undefined {
	if (roleOf(node) === role) return node;
	for (const child of node.children()) {
		const found = findRole(child, role);
		if (found) return found;
	}
	return undefined;
}

function collectRoles(node: UiNode, out: string[] = []): string[] {
	const role = roleOf(node);
	if (role) out.push(role);
	for (const child of node.children()) collectRoles(child, out);
	return out;
}

function withNode<T>(view: JSXNode, run: (node: UiNode) => T): T {
	return createRoot(dispose => {
		try {
			const [node] = resolveChildren(view)();
			if (!node) throw new Error("Expected a rendered node");
			return run(node);
		} finally {
			dispose();
		}
	});
}

function textOf(view: () => JSXNode, width = 100): string {
	return Bun.stripANSI(printRows(view, width).join("\n"));
}

/** Drain the promise queue (microtasks) without wall-clock timers. */
async function settle(): Promise<void> {
	for (let i = 0; i < 12; i++) await Promise.resolve();
}

function customMessage(customType: string, details: unknown): AgentMessage {
	return {
		role: "custom",
		customType,
		content: `${customType} report`,
		display: true,
		details,
		timestamp: Date.now(),
	};
}

async function withWorkspace(run: (root: TempDir) => Promise<void>): Promise<void> {
	await fs.mkdir(scratch, { recursive: true });
	await using root = await TempDir.create(path.join(scratch, "answer-tui-pin-"));
	await run(root);
}

async function writeArtifact(
	root: TempDir,
	name: string,
	format: "html" | "markdown",
	body: string,
	overrides: Partial<AnswerArtifactView> = {},
): Promise<AnswerArtifactView> {
	const ext = format === "html" ? "html" : "md";
	const file = path.join(root.absolute(), ".zeta", "answer", `${name}.${ext}`);
	await fs.mkdir(path.dirname(file), { recursive: true });
	await fs.writeFile(file, body);
	const stat = await fs.stat(file);
	return {
		url: `answer://${name}.${ext}`,
		path: file,
		format,
		source: "agent",
		createdAt: 1_700_000_000_000,
		size: stat.size,
		...overrides,
	};
}

afterEach(() => {
	vi.restoreAllMocks();
});

describe("AnswerPin presentation", () => {
	it("draws a card on wide terminals and a compact one-line pin on narrow or folded ones", () => {
		const model = new AnswerPinModel();
		const artifact: AnswerArtifactView = {
			url: "answer://summary.md",
			path: path.resolve(scratch, ".zeta", "answer", "summary.md"),
			format: "markdown",
			title: "Release summary",
			question: "What changed in the release?",
			source: "agent",
			createdAt: 1_700_000_000_000,
			size: 2048,
		};
		model.show({
			artifact,
			status: "complete",
			body: "## Summary\nAll checks pass.",
			updatedAt: 1_700_000_000_001,
		});

		const wide = AnswerPin({ model, columns: () => 100 });
		withNode(wide, wideNode => {
			expect(wideNode.kind).toBe("card");
			expect(roleOf(wideNode)).toBe("zeta.answer.pin");
			expect(collectRoles(wideNode)).toEqual(
				expect.arrayContaining([
					"zeta.answer.format",
					"zeta.answer.title",
					"zeta.answer.status",
					"zeta.answer.question",
					"zeta.answer.body",
					"zeta.answer.action.open",
					"zeta.answer.action.history",
					"zeta.answer.action.fold",
					"zeta.answer.action.dismiss",
				]),
			);
		});
		const wideText = textOf(() => wide, 100);
		expect(wideText).toContain("[MD]");
		expect(wideText).toContain("Release summary");
		expect(wideText).toContain("What changed in the release?");
		expect(wideText).toContain("All checks pass.");
		expect(wideText).toContain("Complete");
		expect(wideText).toContain("History");

		const narrow = AnswerPin({ model, columns: () => 52 });
		withNode(narrow, narrowNode => {
			expect(narrowNode.kind).toBe("row");
			expect(roleOf(narrowNode)).toBe("zeta.answer.pin.compact");
		});
		const narrowRows = printRows(() => narrow, 52).map(row => Bun.stripANSI(row));
		expect(narrowRows.filter(row => row.trim().length > 0)).toHaveLength(1);
		const line = narrowRows.find(row => row.includes("Release summary")) ?? "";
		expect(line).toContain("[MD]");
		expect(line).toContain("Complete");

		// Folding on a wide terminal uses the same one-line compact row.
		model.toggleFold();
		const folded = AnswerPin({ model, columns: () => 100 });
		withNode(folded, node => expect(roleOf(node)).toBe("zeta.answer.pin.compact"));
	});

	it("shows the streaming status, format badge and unread activity affordance", () => {
		const model = new AnswerPinModel();
		const artifact: AnswerArtifactView = {
			url: "answer://report.html",
			path: path.resolve(scratch, ".zeta", "answer", "report.html"),
			format: "html",
			title: "Audit report",
			source: "btw",
			createdAt: 1_700_000_000_000,
			size: 4096,
		};
		model.show({ artifact, status: "streaming", updatedAt: 1_700_000_000_001 });
		model.noteActivity("Background job output tests");
		const view = AnswerPin({ model, columns: () => 100 });
		withNode(view, node => {
			expect(collectRoles(node)).toContain("zeta.answer.html");
			expect(collectRoles(node)).toContain("zeta.answer.activity");
		});
		const text = textOf(() => view, 100);
		expect(text).toContain("[HTML]");
		expect(text).toContain("Answering…");
		expect(text).toContain("1 new update");
	});
});

describe("requestHostAnswerOpen", () => {
	const artifact: AnswerArtifactView = {
		url: "answer://hosted.html",
		path: path.resolve(scratch, ".zeta", "answer", "hosted.html"),
		format: "html",
		source: "agent",
		createdAt: 1_700_000_000_000,
		size: 64,
	};

	it("opens only through a host advertising host-ide and keeps the answer fields", () => {
		expect(requestHostAnswerOpen(undefined, artifact)).toBe(false);
		expect(requestHostAnswerOpen({ feature: () => false }, artifact)).toBe(false);
		expect(requestHostAnswerOpen({ feature: name => name === "host-ide" }, artifact)).toBe(false);
		const calls: Array<{ cmd: string; fields: Readonly<Record<string, unknown>> | undefined }> = [];
		const opened = requestHostAnswerOpen(
			{
				feature: name => name === "host-ide",
				hostCommand: (cmd, fields) => {
					calls.push({ cmd, fields });
					return true;
				},
			},
			artifact,
		);
		expect(opened).toBe(true);
		expect(calls).toEqual([
			{ cmd: "ide.open", fields: { mode: "answer", format: "html", arg: artifact.path } },
		]);
	});
});

describe("AnswerController", () => {
	it("pins a direct answer, pauses transcript follow, and auto-opens the real workspace path after typing stops", async () => {
		await withWorkspace(async root => {
			const ctx = createInteractiveModeContext({ sessionManager: { getCwd: () => root.absolute() } });
			const opened: Array<{ artifact: AnswerArtifactView; cwd: string }> = [];
			const controller = new AnswerController(ctx, {
				openInIde: async (artifact, options) => {
					opened.push({ artifact, cwd: options.cwd });
					return { ok: true, exitCode: 0 };
				},
			});
			const pause = vi.spyOn(ctx.shell, "setTranscriptFollowPaused");
			const first = await writeArtifact(root, "one", "markdown", "# One\nbody", {
				title: "First answer",
				source: "btw",
			});

			controller.acceptArtifact(first);
			expect(ctx.hud.answerPin.entry()?.artifact.path).toBe(first.path);
			expect(pause).toHaveBeenCalledWith(true);
			expect(opened).toHaveLength(0);
			await settle();
			expect(opened).toHaveLength(1);
			expect(opened[0]?.artifact.path).toBe(first.path);
			expect(opened[0]?.cwd).toBe(root.absolute());

			// Typing in the composer defers the handoff until the draft clears.
			ctx.composer.setText("still typing");
			const second = await writeArtifact(root, "two", "markdown", "# Two", { title: "Second answer" });
			controller.acceptArtifact(second);
			await settle();
			expect(opened).toHaveLength(1);
			expect(ctx.hud.answerPin.entry()?.artifact.path).toBe(second.path);
			ctx.composer.setText("");
			await settle();
			expect(opened).toHaveLength(2);
			expect(opened[1]?.artifact.path).toBe(second.path);

			ctx.hud.answerPin.dismiss();
			expect(ctx.hud.answerPin.entry()).toBeUndefined();
			expect(pause).toHaveBeenLastCalledWith(false);
			controller.dispose();
		});
	});

	it("hands Markdown artifacts to --view-markdown and HTML artifacts to the IDE with the real workspace path", async () => {
		const windows = process.platform === "win32";
		await withWorkspace(async root => {
			const bin = root.join("zetaide bin");
			await fs.mkdir(bin, { recursive: true });
			const command = path.join(bin, windows ? "zetaide.cmd" : "zetaide");
			await Bun.write(
				command,
				windows
					? '@echo off\r\nif "%~1"=="--help" (\r\n echo Usage: zetaide [--ide] [--no-restore] [--view-markdown=PATH]\r\n exit /b 0\r\n)\r\n> observed.txt echo %*\r\nexit /b 0\r\n'
					: '#!/bin/sh\nif [ "$1" = "--help" ]; then\n  echo "Usage: zetaide [--ide] [--no-restore] [--view-markdown=PATH]"\n  exit 0\nfi\nprintf "%s\\n" "$@" > observed.txt\nexit 0\n',
			);
			if (!windows) await fs.chmod(command, 0o755);
			const prior = process.env.ZETA_BIN_DIR;
			process.env.ZETA_BIN_DIR = bin;
			try {
				const observed = root.join("observed.txt");
				const markdown = await writeArtifact(root, "notes", "markdown", "# Notes", { title: "Notes" });
				expect(zetaIdeAnswerArgs(markdown)).toEqual([`--view-markdown=${markdown.path}`]);
				const mdResult = await runZetaIdeHandoff({ suspend: run => run() }, zetaIdeAnswerArgs(markdown), {
					cwd: root.absolute(),
				});
				expect(mdResult).toEqual({ ok: true, exitCode: 0 });
				expect(await Bun.file(observed).text()).toContain(`--view-markdown=${markdown.path}`);

				await fs.rm(observed, { force: true });
				const html = await writeArtifact(root, "report", "html", "<!doctype html><h1>Report</h1>", {
					title: "Report",
				});
				expect(zetaIdeAnswerArgs(html)).toEqual(["--ide", "--no-restore", "--", html.path]);
				const htmlResult = await runZetaIdeHandoff({ suspend: run => run() }, zetaIdeAnswerArgs(html), {
					cwd: root.absolute(),
				});
				expect(htmlResult).toEqual({ ok: true, exitCode: 0 });
				expect(await Bun.file(observed).text()).toContain(`--ide --no-restore -- ${html.path}`);
			} finally {
				if (prior === undefined) delete process.env.ZETA_BIN_DIR;
				else process.env.ZETA_BIN_DIR = prior;
			}
		});
	});

	it("consumes answer_artifact events from the host event bus once per artifact", async () => {
		await withWorkspace(async root => {
			const bus = new EventBus();
			const ctx = createInteractiveModeContext({
				sessionManager: { getCwd: () => root.absolute() },
				eventBus: bus,
			});
			const opened: AnswerArtifactView[] = [];
			const controller = new AnswerController(ctx, {
				openInIde: async artifact => {
					opened.push(artifact);
					return { ok: true, exitCode: 0 };
				},
			});
			const artifact = await writeArtifact(root, "event", "markdown", "# Event", { title: "Event answer" });
			bus.emit(ANSWER_ARTIFACT_EVENT_CHANNEL, { type: "answer_artifact", artifact });
			expect(ctx.hud.answerPin.entry()?.artifact.path).toBe(artifact.path);
			await settle();
			expect(opened).toHaveLength(1);
			// The same artifact delivered again by a direct hook does not re-open it.
			controller.acceptArtifact(artifact);
			await settle();
			expect(opened).toHaveLength(1);
			controller.dispose();
		});
	});

	it("keeps the pinned answer visible when async reports arrive and folds them into one expandable activity row", async () => {
		await withWorkspace(async root => {
			const ctx = createInteractiveModeContext({ sessionManager: { getCwd: () => root.absolute() } });
			const controller = new AnswerController(ctx, {
				openInIde: async () => ({ ok: true, exitCode: 0 }),
			});
			const artifact = await writeArtifact(root, "answer", "markdown", "# Direct answer\nDetails", {
				title: "Direct answer",
				question: "What is the status?",
			});
			controller.acceptArtifact(artifact);
			await settle();

			const pinSlot = () => ctx.shell.dock.slot("answerPin").view();
			expect(pinSlot()).toBeDefined();
			const pinView = () => pinSlot() ?? null;
			expect(textOf(pinView, 100)).toContain("Direct answer");

			const firstReport = ctx.presentMessage(
				customMessage("async-result", { jobId: "job-1", type: "bash", status: "completed", label: "bun test" }),
			);
			expect(firstReport).toBeDefined();
			expect(ctx.hud.answerPin.entry()?.artifact.path).toBe(artifact.path);
			expect(ctx.hud.answerPin.activityCount()).toBe(1);
			expect(ctx.shell.transcript.stowed(firstReport!)).toBe(true);
			const blocksAfterFirst = ctx.shell.transcript.blocks();
			const header = blocksAfterFirst[blocksAfterFirst.indexOf(firstReport!) - 1];
			expect(header).toBeDefined();
			withNode(header!.node, node => {
				expect(findRole(node, "zeta.notice.async")).toBeDefined();
			});
			expect(textOf(pinView, 100)).toContain("1 new update");

			const secondReport = ctx.presentMessage(
				customMessage("async-notify", {
					reports: [{ type: "service", id: "web", lines: ["ready"], omitted: 0 }],
				}),
			);
			if (!firstReport || !secondReport) throw new Error("Expected async report blocks");
			expect(ctx.hud.answerPin.activityCount()).toBe(2);
			expect(ctx.shell.transcript.stowed(secondReport)).toBe(true);
			const headers = ctx.shell.transcript
				.blocks()
				.filter(block => withNode(block.node, node => findRole(node, "zeta.notice.async") !== undefined));
			expect(headers).toHaveLength(1);
			const headerView = () => headers[0]!.node;
			const headerText = textOf(headerView, 100);
			expect(headerText).toContain("2 background updates");
			expect(headerText).toContain("Supervised process output web");
			expect(textOf(pinView, 100)).toContain("2 new updates");

			// Expanding the fold brings the intact report blocks back.
			const toggleEvent: Extract<UiEvent, { type: "toggle" }> = { type: "toggle", key: "", collapsed: false };
			withNode(headers[0]!.node, node => {
				findRole(node, "zeta.notice.async")?.handlers.onToggle?.(false, toggleEvent);
			});
			expect(ctx.shell.transcript.stowed(firstReport)).toBe(false);
			expect(ctx.shell.transcript.stowed(secondReport)).toBe(false);
			expect(ctx.shell.transcript.blocks()).toContain(firstReport);
			expect(ctx.shell.transcript.blocks()).toContain(secondReport);

			const scroll = vi.spyOn(ctx.shell, "scrollTranscript").mockReturnValue(true);
			ctx.hud.answerPin.onReviewActivity?.();
			expect(scroll).toHaveBeenCalledWith("end");
			expect(ctx.hud.answerPin.activityCount()).toBe(0);

			// Once dismissed, new reports append normally rather than folding.
			ctx.hud.answerPin.dismiss();
			const third = ctx.presentMessage(
				customMessage("async-result", { jobId: "job-3", type: "bash", status: "completed", label: "lint" }),
			);
			expect(third).toBeDefined();
			expect(ctx.shell.transcript.stowed(third!)).toBe(false);
			controller.dispose();
		});
	});

	it("asks a hosted Terminal to open the answer instead of suspending for zetaide", async () => {
		await withWorkspace(async root => {
			const ctx = createInteractiveModeContext({ sessionManager: { getCwd: () => root.absolute() } });
			const calls: Array<{ cmd: string; fields: Readonly<Record<string, unknown>> | undefined }> = [];
			const host: ZetaIdeHostBridge = {
				feature: name => name === "host-ide",
				hostCommand: (cmd, fields) => {
					calls.push({ cmd, fields });
					return true;
				},
			};
			// The fixture only implements the two members the handoff reads.
			Object.defineProperty(ctx.shell, "host", {
				configurable: true,
				get: () => host as unknown as Host,
			});
			let localOpens = 0;
			const controller = new AnswerController(ctx, {
				openInIde: async () => {
					localOpens++;
					return { ok: true, exitCode: 0 };
				},
			});
			const artifact = await writeArtifact(root, "hosted", "markdown", "# Hosted", { title: "Hosted answer" });
			controller.acceptArtifact(artifact);
			await settle();
			expect(localOpens).toBe(0);
			expect(calls).toEqual([
				{ cmd: "ide.open", fields: { mode: "answer", format: "markdown", arg: artifact.path } },
			]);
			expect(host.hostCommand?.("ide.open", {})).toBe(true);
			Reflect.deleteProperty(ctx.shell, "host");
			controller.dispose();
		});
	});

	it("keeps the local zetaide handoff when the host declines or lacks host-ide", async () => {
		await withWorkspace(async root => {
			const ctx = createInteractiveModeContext({ sessionManager: { getCwd: () => root.absolute() } });
			const artifact = await writeArtifact(root, "local", "markdown", "# Local", { title: "Local answer" });
			let localOpens = 0;
			const controller = new AnswerController(ctx, {
				openInIde: async () => {
					localOpens++;
					return { ok: true, exitCode: 0 };
				},
			});

			const declining: ZetaIdeHostBridge = { feature: name => name === "host-ide", hostCommand: () => false };
			Object.defineProperty(ctx.shell, "host", {
				configurable: true,
				get: () => declining as unknown as Host,
			});
			controller.acceptArtifact(artifact);
			await settle();
			expect(localOpens).toBe(1);

			const noFeature: ZetaIdeHostBridge = { feature: () => false, hostCommand: () => true };
			Object.defineProperty(ctx.shell, "host", {
				configurable: true,
				get: () => noFeature as unknown as Host,
			});
			controller.acceptArtifact({ ...artifact, createdAt: artifact.createdAt + 1 });
			await settle();
			expect(localOpens).toBe(2);
			Reflect.deleteProperty(ctx.shell, "host");
			controller.dispose();
		});
	});

	it("opens the Answers history sheet and activates an entry", async () => {
		await withWorkspace(async root => {
			const ctx = createInteractiveModeContext({ sessionManager: { getCwd: () => root.absolute() } });
			const opened: string[] = [];
			const controller = new AnswerController(ctx, {
				openInIde: async artifact => {
					opened.push(artifact.path);
					return { ok: true, exitCode: 0 };
				},
			});
			const artifact = await writeArtifact(root, "history", "markdown", "# History", { title: "History answer" });
			controller.acceptArtifact(artifact);
			await settle();
			opened.length = 0;
			controller.showHistory();
			const overlay = ctx.shell.overlays.top();
			expect(overlay).toBeDefined();
			const overlayNode = overlay!.node;
			const sheetText = textOf(() => overlayNode, 80);
			expect(sheetText).toContain("History answer");
			overlayNode.handlers.onKey?.(keyEvent("enter"));
			await settle();
			expect(opened).toEqual([artifact.path]);
			controller.dispose();
		});
	});
});
