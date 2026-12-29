import * as fs from "node:fs/promises";
import * as path from "node:path";
import { isRecord } from "@linxiraos/pi-utils";
import { assertMacroName, type MacroStep, type RecordedMacro } from "./recorder";

export const MAX_MACRO_STEPS = 10_000;

export interface MacroSummary {
	name: string;
	path: string;
	steps: number;
	createdAt: string;
}

export function macrosDir(cwd: string): string {
	return path.join(cwd, ".zeta", "macros");
}

export function macroPath(cwd: string, name: string): string {
	return path.join(macrosDir(cwd), `${assertMacroName(name)}.json`);
}

function validateStep(value: unknown, index: number): MacroStep {
	if (!isRecord(value)) throw new Error(`Macro step ${index + 1} must be an object.`);
	const tool = value.tool;
	if (typeof tool !== "string" || tool.trim().length === 0) {
		throw new Error(`Macro step ${index + 1} must name a tool.`);
	}
	if (tool === "macro_run") {
		throw new Error(`Macro step ${index + 1} cannot call macro_run recursively.`);
	}
	if (!isRecord(value.args)) throw new Error(`Macro step ${index + 1} args must be an object.`);
	const delayMs = value.delayMs;
	if (typeof delayMs !== "number" || !Number.isFinite(delayMs) || delayMs < 0) {
		throw new Error(`Macro step ${index + 1} delayMs must be a finite number >= 0.`);
	}
	return { tool, args: value.args, delayMs };
}

export function validateMacro(value: unknown): RecordedMacro {
	if (!isRecord(value)) throw new Error("Macro must be a JSON object.");
	if (value.version !== 1) throw new Error(`Unsupported macro version: ${String(value.version)}.`);
	if (typeof value.name !== "string") throw new Error("Macro name is required.");
	const name = assertMacroName(value.name);
	if (typeof value.createdAt !== "string" || value.createdAt.trim().length === 0) {
		throw new Error("Macro createdAt is required.");
	}
	if (!Array.isArray(value.steps)) throw new Error("Macro steps must be an array.");
	if (value.steps.length > MAX_MACRO_STEPS) {
		throw new Error(`Macro has ${value.steps.length} steps; the maximum is ${MAX_MACRO_STEPS}.`);
	}
	return {
		version: 1,
		name,
		createdAt: value.createdAt,
		steps: value.steps.map(validateStep),
	};
}

export async function saveMacro(cwd: string, macro: RecordedMacro): Promise<string> {
	const validated = validateMacro(macro);
	const dir = macrosDir(cwd);
	await fs.mkdir(dir, { recursive: true });
	const target = macroPath(cwd, validated.name);
	const temporary = `${target}.${process.pid}.${Date.now()}.tmp`;
	await fs.writeFile(temporary, `${JSON.stringify(validated, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
	await fs.rename(temporary, target);
	await fs.chmod(target, 0o600).catch(() => {});
	return target;
}

export async function loadMacro(cwd: string, name: string): Promise<RecordedMacro> {
	const target = macroPath(cwd, name);
	let text: string;
	try {
		text = await fs.readFile(target, "utf8");
	} catch (error) {
		if ((error as NodeJS.ErrnoException)?.code === "ENOENT") {
			throw new Error(`Macro "${assertMacroName(name)}" was not found in ${macrosDir(cwd)}.`);
		}
		throw error;
	}
	let parsed: unknown;
	try {
		parsed = JSON.parse(text);
	} catch (error) {
		throw new Error(
			`Macro "${assertMacroName(name)}" is not valid JSON: ${error instanceof Error ? error.message : String(error)}`,
		);
	}
	const macro = validateMacro(parsed);
	if (macro.name !== assertMacroName(name)) {
		throw new Error(`Macro file name mismatch: expected "${assertMacroName(name)}", found "${macro.name}".`);
	}
	return macro;
}

export async function listMacros(cwd: string): Promise<MacroSummary[]> {
	const dir = macrosDir(cwd);
	let entries: string[];
	try {
		entries = await fs.readdir(dir);
	} catch (error) {
		if ((error as NodeJS.ErrnoException)?.code === "ENOENT") return [];
		throw error;
	}
	const summaries: MacroSummary[] = [];
	for (const entry of entries.sort()) {
		if (!entry.endsWith(".json")) continue;
		const name = entry.slice(0, -".json".length);
		try {
			const macro = await loadMacro(cwd, name);
			summaries.push({
				name: macro.name,
				path: macroPath(cwd, macro.name),
				steps: macro.steps.length,
				createdAt: macro.createdAt,
			});
		} catch {
			// Ignore malformed or non-macro JSON files in the directory.
		}
	}
	return summaries;
}

export async function deleteMacro(cwd: string, name: string): Promise<boolean> {
	const target = macroPath(cwd, name);
	try {
		await fs.unlink(target);
		return true;
	} catch (error) {
		if ((error as NodeJS.ErrnoException)?.code === "ENOENT") return false;
		throw error;
	}
}
