/**
 * IM agent-profile preset expansion.
 *
 * Profiles are declarative: `tools.preset` names a built-in tool surface and
 * `tools.builtin` may carry an explicit override (legacy migrated profiles
 * always do). Expansion happens once, at session creation, so the admission
 * policy the SDK receives is already concrete.
 *
 * Precedence:
 *   1. A non-empty `tools.builtin` wins verbatim (trimmed/deduped). It is the
 *      operator's explicit contract and is never widened by the preset.
 *   2. Otherwise, a named preset expands to its built-in allowlist.
 *   3. With neither, the allowlist is empty: a profile declares its whole tool
 *      surface, so an empty list means "no built-in tools", not "ambient".
 *
 * Preset entries are filtered to names the runtime actually registers as
 * built-ins (`BUILTIN_TOOL_NAMES`). Channel tools such as `channel_send` join
 * the surface only when the runtime exposes them as built-ins; names that do
 * not exist here are never emitted silently. Tool settings and host hooks still
 * gate availability (e.g. `present.enabled`, `im_control` only with an IM
 * channel hook, `channel_send` only with a channel sink).
 */
import { BUILTIN_TOOL_NAMES } from "../tools/builtin-names";

export type AgentProfilePreset = "companion" | "read-only-chat" | "roleplay";

const VALID_BUILTINS: ReadonlySet<string> = new Set(BUILTIN_TOOL_NAMES);

/**
 * Built-in tool names each preset permits. `present` and `im_control` are
 * allowlisted optimistically: the runtime's normal availability predicates
 * (`present.enabled`, `session.imControl`) decide whether they actually mount.
 */
const PRESET_BUILTINS: Readonly<Record<AgentProfilePreset, readonly string[]>> = {
	"read-only-chat": ["read", "web_search", "present"],
	roleplay: [
		"read",
		"write",
		"edit",
		"bash",
		"web_search",
		"eval",
		"present",
		"im_control",
		"channel_send",
		"workspace_run",
	],
	companion: [
		"read",
		"write",
		"edit",
		"bash",
		"glob",
		"grep",
		"find",
		"task",
		"wait",
		"todo",
		"mode",
		"time",
		"calendar",
		"ask",
		"ask_session",
		"web_search",
		"lsp",
		"ast_edit",
		"ast_grep",
		"eval",
		"debug",
		"memory_edit",
		"retain",
		"recall",
		"reflect",
		"learn",
		"manage_skill",
		"persona_manage",
		"present",
		"im_control",
		"channel_send",
		"workspace_run",
	],
};

function dedupeNames(values: readonly string[] | undefined): string[] {
	const seen = new Set<string>();
	const out: string[] = [];
	for (const raw of values ?? []) {
		const name = raw.trim();
		if (name.length === 0 || seen.has(name)) continue;
		seen.add(name);
		out.push(name);
	}
	return out;
}

/** Built-in allowlist a preset expands to, limited to names the runtime registers. */
export function resolveAgentProfilePresetBuiltins(preset: AgentProfilePreset | undefined): string[] {
	if (preset === undefined) return [];
	const names = PRESET_BUILTINS[preset];
	if (!names) return [];
	return dedupeNames(names).filter(name => VALID_BUILTINS.has(name));
}

/** Concrete built-in allowlist for a profile's `tools` block; see module precedence. */
export function resolveAgentProfileBuiltins(tools: {
	readonly builtin?: readonly string[];
	readonly preset?: AgentProfilePreset;
}): string[] {
	const explicit = dedupeNames(tools.builtin);
	if (explicit.length > 0) return explicit;
	return resolveAgentProfilePresetBuiltins(tools.preset);
}
