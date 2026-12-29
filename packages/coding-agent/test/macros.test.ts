import { afterEach, describe, expect, it } from "bun:test";
import { TempDir } from "@linxiraos/pi-utils";
import {
	assertMacroName,
	deleteMacro,
	listMacros,
	loadMacro,
	macroRecordingStatus,
	recordMacroToolEnd,
	recordMacroToolStart,
	saveMacro,
	startMacroRecording,
	stopMacroRecording,
} from "../src/macros";

const cleanups: Array<() => Promise<void> | void> = [];

afterEach(async () => {
	for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

async function tempDir(): Promise<string> {
	const dir = TempDir.createSync("@zeta-macros-");
	cleanups.push(() => dir.removeSync());
	return dir.path();
}

describe("operation negotiation draft recorder", () => {
	it("records successful top-level tool calls with start-to-start delays", () => {
		const session = {};
		startMacroRecording(session, "Click-Flow");
		recordMacroToolStart(session, "a", "click", { x: 1, y: 2 });
		recordMacroToolEnd(session, "a", { x: 1, y: 2 }, false);
		recordMacroToolStart(session, "b", "click", { x: 3, y: 4 });
		recordMacroToolEnd(session, "b", { x: 3, y: 4 }, false);
		recordMacroToolStart(session, "c", "click", { x: 9, y: 9 });
		recordMacroToolEnd(session, "c", { x: 9, y: 9 }, true);
		recordMacroToolStart(session, "d", "macro_run", { name: "other" });
		recordMacroToolEnd(session, "d", { name: "other" }, false);
		expect(macroRecordingStatus(session)?.steps).toBe(2);

		const macro = stopMacroRecording(session);
		expect(macro?.name).toBe("click-flow");
		expect(macro?.steps).toHaveLength(2);
		expect(macro?.steps[0]).toEqual({ tool: "click", args: { x: 1, y: 2 }, delayMs: 0 });
		expect(macro?.steps[1]?.tool).toBe("click");
		expect(macro?.steps[1]?.args).toEqual({ x: 3, y: 4 });
		expect(macro?.steps[1]?.delayMs).toBeGreaterThanOrEqual(0);
		expect(macroRecordingStatus(session)).toBeUndefined();
	});

	it("rejects duplicate recordings and invalid names", () => {
		const session = {};
		expect(() => assertMacroName("Bad Name")).toThrow("Invalid macro name");
		startMacroRecording(session, "flow");
		expect(() => startMacroRecording(session, "other")).toThrow("Already recording");
		expect(stopMacroRecording(session)?.steps).toEqual([]);
	});
});

describe("operation negotiation draft store", () => {
	it("saves, lists, loads, and deletes drafts under .zeta/macros", async () => {
		const cwd = await tempDir();
		const path = await saveMacro(cwd, {
			version: 1,
			name: "send-text",
			createdAt: "2026-12-29T00:00:00.000Z",
			steps: [{ tool: "click", args: { x: 1, y: 2 }, delayMs: 0 }],
		});
		expect(path).toContain(".zeta");
		expect((await listMacros(cwd)).map(macro => macro.name)).toEqual(["send-text"]);
		expect((await loadMacro(cwd, "send-text")).steps).toHaveLength(1);
		expect(await deleteMacro(cwd, "send-text")).toBe(true);
		expect(await deleteMacro(cwd, "send-text")).toBe(false);
		await expect(loadMacro(cwd, "send-text")).rejects.toThrow("was not found");
	});

	it("rejects recursive draft steps and malformed names", async () => {
		const cwd = await tempDir();
		await expect(
			saveMacro(cwd, {
				version: 1,
				name: "bad",
				createdAt: "2026-12-29T00:00:00.000Z",
				steps: [{ tool: "macro_run", args: { name: "x" }, delayMs: 0 }],
			}),
		).rejects.toThrow("cannot call macro_run");
		await expect(loadMacro(cwd, "../escape")).rejects.toThrow("Invalid macro name");
	});
});
