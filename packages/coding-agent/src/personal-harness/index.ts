/**
 * Personal Harness surfaces (ADR-0216): chat box, role simulation and explicit
 * repository binding. This is a workspace role, not a ModeId, and adds no
 * persistent store: chat/profile state lives in memory on the session, the
 * persona document remains `<workspace>/PERSONA.md`, and Team personas are
 * reused read-only from the existing Team persona store.
 */
import * as fs from "node:fs/promises";
import * as path from "node:path";
import { setProjectDir } from "@linxiraos/pi-utils";
import type { Settings } from "../config/settings";
import { isDefaultWorkspace, workspacePersonaPath } from "../default-workspace";
import type { AgentSession } from "../session/agent-session";
import { rescopeSessionToCwd } from "../session/cwd-rescope";
import { resolveTeamLocationSync } from "../team/paths";
import { isMainOnlyPersona, listPersonas, resolveEnabledPersona, type TeamPersonaRecord } from "../team/personas";
import { BUILTIN_TOOL_NAMES } from "../tools/builtin-names";
import { cfgPresentEnabled, cfgToolsDisabled } from "../tools/settings";

export const PERSONAL_HARNESS_CHAT_TOOLS = ["web_search", "read"] as const;
/** Working toolset kept by the roleplay surface (plus enabled present/channel tools). */
export const PERSONAL_HARNESS_ROLEPLAY_TOOLS = ["web_search", "read", "write", "edit", "bash", "eval"] as const;
/** Host-provided channel tools retained when the runtime already exposes them. */
export const PERSONAL_HARNESS_ROLEPLAY_CHANNEL_TOOLS = ["channel_send", "workspace_run", "im_control"] as const;

export type PersonalHarnessSurface = "coding" | "chat" | "roleplay";

export interface PersonalHarnessRole {
	readonly label: string;
	readonly text: string;
	readonly source: "persona" | "team" | "file";
}

interface DisabledRestore {
	readonly previousValue: string[];
	readonly previousProvenance: string;
}

interface PersonalHarnessState {
	surface: PersonalHarnessSurface;
	disabledRestore?: DisabledRestore;
	previousActiveTools?: string[];
	role?: PersonalHarnessRole;
	boundRepository?: string;
}

const states = new WeakMap<object, PersonalHarnessState>();

function stateFor(session: AgentSession): PersonalHarnessState {
	let state = states.get(session);
	if (!state) {
		state = { surface: "coding" };
		states.set(session, state);
	}
	return state;
}

/** Current in-memory Personal Harness state (no stored profile). */
export function personalHarnessState(session: AgentSession): Readonly<{
	surface: PersonalHarnessSurface;
	role?: PersonalHarnessRole;
	boundRepository?: string;
}> {
	const state = stateFor(session);
	return {
		surface: state.surface,
		...(state.role ? { role: state.role } : {}),
		...(state.boundRepository ? { boundRepository: state.boundRepository } : {}),
	};
}

/** Tools retained by the chat surface: web_search, optional read, and present when enabled. */
export function personalHarnessChatAllowedTools(settings: Settings): string[] {
	const allowed: string[] = [...PERSONAL_HARNESS_CHAT_TOOLS];
	if (cfgPresentEnabled.get(settings)) allowed.push("present");
	return allowed;
}

/** Tools available on the roleplay surface: small script/web set plus enabled channel tools. */
export function personalHarnessRoleplayAllowedTools(
	settings: Settings,
	enabledBefore: readonly string[] = [],
): string[] {
	const allowed: string[] = [...PERSONAL_HARNESS_ROLEPLAY_TOOLS];
	if (cfgPresentEnabled.get(settings)) allowed.push("present");
	const enabled = new Set(enabledBefore);
	for (const name of PERSONAL_HARNESS_ROLEPLAY_CHANNEL_TOOLS) {
		if (enabled.has(name) && !allowed.includes(name)) allowed.push(name);
	}
	return allowed;
}

function buildSurfaceToolPlan(
	baseAllowed: readonly string[],
	enabledBefore: readonly string[],
	previousDisabled: readonly string[],
): { allowed: string[]; disabled: string[] } {
	const previousDisabledSet = new Set(previousDisabled);
	// tools.disabled is absolute: never re-enable a tool the user disabled.
	const allowed = baseAllowed.filter(name => !previousDisabledSet.has(name));
	const allowedSet = new Set(allowed);
	const disabled = new Set(previousDisabled);
	for (const name of [...BUILTIN_TOOL_NAMES, ...enabledBefore]) {
		if (!allowedSet.has(name)) disabled.add(name);
	}
	for (const name of allowedSet) disabled.delete(name);
	return { allowed, disabled: [...disabled].sort() };
}

/**
 * Compute the `tools.disabled` override for the chat surface from the live
 * enabled set and the setting's current value. Pure helper for tests.
 */
export function planPersonalHarnessChatTools(
	settings: Settings,
	enabledBefore: readonly string[],
	previousDisabled: readonly string[],
): { allowed: string[]; disabled: string[] } {
	return buildSurfaceToolPlan(personalHarnessChatAllowedTools(settings), enabledBefore, previousDisabled);
}

/** Compute the `tools.disabled` override for the roleplay surface. Pure helper for tests. */
export function planPersonalHarnessRoleplayTools(
	settings: Settings,
	enabledBefore: readonly string[],
	previousDisabled: readonly string[],
): { allowed: string[]; disabled: string[] } {
	return buildSurfaceToolPlan(
		personalHarnessRoleplayAllowedTools(settings, enabledBefore),
		enabledBefore,
		previousDisabled,
	);
}

export interface PersonalHarnessChatResult {
	readonly changed: boolean;
	readonly allowed: readonly string[];
	readonly disabled: readonly string[];
}

async function restorePersonalHarnessSurfaceTools(session: AgentSession, state: PersonalHarnessState): Promise<void> {
	const restore = state.disabledRestore;
	if (restore?.previousProvenance === "runtime") {
		cfgToolsDisabled.override(session.settings, restore.previousValue);
	} else {
		cfgToolsDisabled.clearOverride(session.settings);
	}
	await session.reconcileBuiltinTools({ refreshPrompt: false });
	if (state.previousActiveTools && state.previousActiveTools.length > 0) {
		await session.setActiveToolsByName(state.previousActiveTools);
	}
}

async function enterPersonalHarnessSurface(
	session: AgentSession,
	target: "chat" | "roleplay",
): Promise<PersonalHarnessChatResult> {
	const state = stateFor(session);
	const settings = session.settings;
	if (state.surface === target) {
		return {
			changed: false,
			allowed:
				target === "chat"
					? personalHarnessChatAllowedTools(settings)
					: personalHarnessRoleplayAllowedTools(settings, session.getEnabledToolNames()),
			disabled: cfgToolsDisabled.get(settings),
		};
	}
	if (state.surface !== "coding") await restorePersonalHarnessSurfaceTools(session, state);
	const previousDisabled = cfgToolsDisabled.get(settings);
	const previousProvenance = cfgToolsDisabled.provenance(settings);
	const enabledBefore = session.getEnabledToolNames();
	const plan =
		target === "chat"
			? planPersonalHarnessChatTools(settings, enabledBefore, previousDisabled)
			: planPersonalHarnessRoleplayTools(settings, enabledBefore, previousDisabled);

	state.previousActiveTools = [...enabledBefore];
	state.disabledRestore = { previousValue: [...previousDisabled], previousProvenance };
	cfgToolsDisabled.override(settings, plan.disabled);
	await session.reconcileBuiltinTools({ refreshPrompt: false });
	await session.setActiveToolsByName(plan.allowed);
	await session.setPersonalHarnessPrompt({ surface: "chat" });
	state.surface = target;
	return { changed: true, allowed: plan.allowed, disabled: plan.disabled };
}

/** Enter the Personal Harness chat box surface: narrow tools and switch the prompt. */
export async function enterPersonalHarnessChat(session: AgentSession): Promise<PersonalHarnessChatResult> {
	return enterPersonalHarnessSurface(session, "chat");
}

/** Enter the Personal Harness roleplay surface: general prompt + small working/script toolset. */
export async function enterPersonalHarnessRoleplay(session: AgentSession): Promise<PersonalHarnessChatResult> {
	return enterPersonalHarnessSurface(session, "roleplay");
}

/** Leave chat/roleplay, restoring the prior tools.disabled layer and tool selection. */
export async function leavePersonalHarnessChat(session: AgentSession): Promise<boolean> {
	const state = stateFor(session);
	if (state.surface === "coding") return false;
	await restorePersonalHarnessSurfaceTools(session, state);
	await session.setPersonalHarnessPrompt({ surface: "coding" });
	state.surface = "coding";
	state.disabledRestore = undefined;
	state.previousActiveTools = undefined;
	return true;
}

export interface PersonalHarnessActionResult {
	readonly ok: boolean;
	readonly message: string;
}

function stripQuotes(value: string): string {
	const trimmed = value.trim();
	if (trimmed.length >= 2 && trimmed.startsWith('"') && trimmed.endsWith('"')) return trimmed.slice(1, -1);
	return trimmed;
}

async function readPersonaDocument(cwd: string): Promise<{ path: string; text: string } | null> {
	const filePath = workspacePersonaPath(cwd);
	try {
		const text = (await fs.readFile(filePath, "utf8")).trim();
		return text ? { path: filePath, text } : null;
	} catch (error) {
		if ((error as NodeJS.ErrnoException)?.code === "ENOENT") return null;
		throw error;
	}
}

function teamRootFor(cwd: string): string | undefined {
	try {
		return resolveTeamLocationSync(cwd)?.teamRoot;
	} catch {
		return undefined;
	}
}

function teamPersonaLabel(record: TeamPersonaRecord): string {
	return record.name && record.name !== record.id ? `${record.name} (${record.id})` : record.id;
}

/**
 * Resolve a role selection against the existing persona sources: PERSONA.md,
 * Team personas under the workspace's Team root (read-only), or a markdown
 * persona file path. No personal persona store is created.
 */
export async function resolvePersonalHarnessRole(
	cwd: string,
	selector: string,
): Promise<
	| { readonly kind: "persona"; readonly label: string; readonly text: string; readonly fromDefaultWorkspace: boolean }
	| { readonly kind: "team"; readonly label: string; readonly text: string }
	| { readonly kind: "file"; readonly label: string; readonly text: string }
	| { readonly kind: "clear" }
	| { readonly kind: "error"; readonly message: string }
> {
	const key = stripQuotes(selector);
	const lower = key.toLowerCase();
	if (!key || lower === "default" || lower === "persona.md") {
		const doc = await readPersonaDocument(cwd);
		if (!doc) {
			return { kind: "error", message: `No PERSONA.md found at ${workspacePersonaPath(cwd)}.` };
		}
		return {
			kind: "persona",
			label: "PERSONA.md",
			text: doc.text,
			fromDefaultWorkspace: isDefaultWorkspace(cwd),
		};
	}
	if (lower === "off" || lower === "none") return { kind: "clear" };

	const teamRoot = teamRootFor(cwd);
	if (teamRoot) {
		const record = resolveEnabledPersona(teamRoot, key);
		if (record && isMainOnlyPersona(record)) {
			return {
				kind: "error",
				message: `Team persona "${record.id}" is main-only and cannot be used as a Personal Harness role.`,
			};
		}
		if (record) {
			return { kind: "team", label: teamPersonaLabel(record), text: record.identity.instructions };
		}
	}

	const filePath = path.resolve(cwd, key);
	try {
		const stat = await fs.stat(filePath);
		if (stat.isFile()) {
			const text = (await fs.readFile(filePath, "utf8")).trim();
			if (text) return { kind: "file", label: path.basename(filePath), text };
		}
	} catch {
		// Not a persona file path; report available roles below.
	}

	const available = teamRoot
		? listPersonas(teamRoot)
				.filter(record => record.enabled && !isMainOnlyPersona(record))
				.map(record => record.id)
		: [];
	return {
		kind: "error",
		message:
			`Unknown Personal Harness role "${key}". Available: PERSONA.md (default)` +
			(available.length > 0 ? `, Team personas: ${available.join(", ")}` : "") +
			", or a markdown file path.",
	};
}

/** Read/list/switch the Personal Harness role simulation on a session. */
export async function switchPersonalHarnessRole(
	session: AgentSession,
	selector: string,
): Promise<PersonalHarnessActionResult> {
	const state = stateFor(session);
	const cwd = session.sessionManager.getCwd();
	const key = selector.trim();
	if (!key) {
		const current = state.role;
		const doc = await readPersonaDocument(cwd);
		if (current) {
			return { ok: true, message: `Active role: ${current.label} (${current.source}).\n\n${current.text}` };
		}
		if (doc) {
			return { ok: true, message: `Active role: PERSONA.md (default workspace persona).\n\n${doc.text}` };
		}
		return { ok: true, message: `No active role. No PERSONA.md at ${workspacePersonaPath(cwd)}.` };
	}

	const resolved = await resolvePersonalHarnessRole(cwd, key);
	if (resolved.kind === "error") return { ok: false, message: resolved.message };
	if (resolved.kind === "clear") {
		state.role = undefined;
		await session.setPersonalHarnessPrompt({ rolePersona: null });
		return { ok: true, message: "Personal Harness role simulation cleared." };
	}
	if (resolved.kind === "persona" && resolved.fromDefaultWorkspace) {
		// buildSystemPrompt already loads PERSONA.md for the default workspace; avoid duplicating it.
		state.role = { label: resolved.label, text: resolved.text, source: "persona" };
		await session.setPersonalHarnessPrompt({ rolePersona: null });
		return { ok: true, message: `Using PERSONA.md as the Personal Harness role (${resolved.label}).` };
	}
	const source = resolved.kind === "team" ? "team" : resolved.kind === "file" ? "file" : "persona";
	const role: PersonalHarnessRole = { label: resolved.label, text: resolved.text, source };
	state.role = role;
	await session.setPersonalHarnessPrompt({ rolePersona: { label: role.label, text: role.text } });
	return {
		ok: true,
		message:
			`Personal Harness role switched to ${role.label} (${source}). ` +
			(source === "team" ? "Team persona data is reused read-only." : ""),
	};
}

export interface PersonalHarnessBindResult extends PersonalHarnessActionResult {
	readonly cwd?: string;
}

/**
 * Explicitly bind the Personal Harness session to a repository and return to
 * Coding Agent behavior. Without a binding the session stays in the default
 * workspace. Uses the existing session cwd switch/rescope path.
 */
export async function bindPersonalHarnessRepository(
	session: AgentSession,
	repoArg: string,
	changeCwd?: (target: string) => Promise<string>,
): Promise<PersonalHarnessBindResult> {
	const raw = stripQuotes(repoArg);
	if (!raw) return { ok: false, message: "Usage: /bind <repo>" };
	const cwd = session.sessionManager.getCwd();
	const target = path.resolve(cwd, raw);
	try {
		const stat = await fs.stat(target);
		if (!stat.isDirectory()) return { ok: false, message: `Not a directory: ${target}` };
	} catch {
		return { ok: false, message: `Directory does not exist: ${target}` };
	}
	if (session.isStreaming) return { ok: false, message: "Cannot bind while streaming." };

	const previousCwd = cwd;
	const previousSame =
		(process.platform === "win32" ? path.resolve(previousCwd).toLowerCase() : path.resolve(previousCwd)) ===
		(process.platform === "win32" ? target.toLowerCase() : target);
	try {
		if (!previousSame) {
			if (changeCwd) {
				await changeCwd(target);
			} else {
				session.sessionManager.setCwdWithoutRelocation(target);
				setProjectDir(target);
				try {
					await rescopeSessionToCwd(session, session.settings, target);
				} catch (error) {
					session.sessionManager.setCwdWithoutRelocation(previousCwd);
					setProjectDir(previousCwd);
					try {
						await rescopeSessionToCwd(session, session.settings, previousCwd, { restore: true });
					} catch {
						// Keep the original cwd; the switch error is the authoritative failure.
					}
					throw error;
				}
			}
		}
	} catch (error) {
		return { ok: false, message: `Bind failed: ${error instanceof Error ? error.message : String(error)}` };
	}

	await leavePersonalHarnessChat(session);
	const state = stateFor(session);
	state.role = undefined;
	state.boundRepository = target;
	await session.setPersonalHarnessPrompt({ surface: "coding", rolePersona: null });
	await session.refreshBaseSystemPrompt();
	return { ok: true, message: `Bound to ${target}. Coding Agent mode active.`, cwd: target };
}
