/**
 * Bootstrap-time argv preparser for the global `--profile` / `--alias` flags.
 *
 * Profile selection MUST happen before any module reads `getAgentDir()` (notably
 * `@linxiraos/pi-utils/env`, which eagerly loads `.env` from the agent directory
 * during its own import). The full `parseArgs` from `./args.ts` lives downstream
 * of those imports, so we can't rely on it for profile bootstrap — we have to
 * crack open argv before the lazy command modules load.
 *
 * Because of that, this preparser must respect the same value-consumption
 * contract as `args.ts`: known string-valued flags usually consume the next
 * token even when it starts with `-`, except for string flags that can be
 * shadowed by preloaded boolean extensions (currently `--plan`). Optional-value
 * flags (`--resume`, `--session`, `-r`) consume the next token only when it
 * doesn't look like another flag. Without this, `zetacode --system-prompt --profile
 * foo` silently activates profile `foo`
 * instead of passing the literal `--profile` to the system prompt and `foo`
 * as a positional message.
 *
 * The shared classification lives in {@link ./flag-tables}, imported below,
 * so the bootstrap and `args.ts` reference one source of truth instead of
 * maintaining parallel constants.
 *
 * An unclassified bare long option (one not in any flag table) is treated as a
 * possible extension string flag, but the bootstrap mirrors `parseArgs`'
 * extension-flag rules ({@link ./args}): a string extension flag consumes its
 * successor ONLY when that successor is value-like (does not start with `-`), and
 * a boolean extension flag consumes nothing. So the successor is forwarded
 * untouched (and never read as a global `--profile`/`--alias`) only when it is
 * value-like; a flag-looking successor is left for normal processing, so
 * `zetacode --some-ext-flag --profile work` still selects a profile. Known value-less
 * launch flags ({@link VALUELESS_FLAGS}) are exempt so a trailing profile after
 * them also activates (`zetacode --print --profile work`).
 */

import { isSubcommand, LAUNCH_FLAG_COMMANDS } from "../cli-commands";
import {
	EXTENSION_SHADOWABLE_STRING_FLAGS,
	isUnknownLongValueCandidate,
	OPTIONAL_FLAGS,
	OPTIONAL_VALUE_FLAGS,
	PROFILE_BOOTSTRAP_BOUNDARY_ARG,
	STRING_VALUE_FLAGS,
} from "./flag-tables";

function needsBoundaryAfterGlobalStrip(stripped: readonly string[]): boolean {
	const previous = stripped[stripped.length - 1];
	return (
		previous !== undefined &&
		(OPTIONAL_VALUE_FLAGS.has(previous) ||
			EXTENSION_SHADOWABLE_STRING_FLAGS.has(previous) ||
			isUnknownLongValueCandidate(previous))
	);
}

export interface ProfileBootstrapResult {
	argv: string[];
	profile?: string;
	aliasName?: string;
}

/**
 * First-token launch aliases for the two everyday profiles. `zeta work` and
 * `zetacode work` are the short spellings the Terminal launch buttons show;
 * `--profile work` remains the canonical, script-safe form. Only these two
 * tokens are aliases, and only as the first argv token: a literal prompt
 * spelled `work` still needs `--` (`zeta -- work`).
 */
export const SHORT_PROFILE_ALIASES: Readonly<Record<string, string>> = Object.freeze({
	work: "work",
	personal: "personal",
});

/** The profile a short first-token alias selects, or undefined. */
export function shortProfileAlias(token: string | undefined): string | undefined {
	return token === undefined ? undefined : SHORT_PROFILE_ALIASES[token];
}

/**
 * Subcommands that register their own `--profile` option. The global flag is
 * extracted after every other subcommand, but these parsers own the token
 * (`bench --profile mix`, `browser-relay --profile <name>`), so forwarding it
 * is their documented behavior.
 */
const PROFILE_OWNING_SUBCOMMANDS: Readonly<Record<string, true>> = {
	bench: true,
	"browser-relay": true,
};

/**
 * Strip `--profile` / `--alias` from argv while preserving the surrounding
 * argument structure, returning the residual argv to hand to the launch parser
 * and the captured flag values.
 *
 * The two flags are global and are applied before command routing, including
 * when they appear *after* a registered subcommand: `zetacode config --profile
 * work` scopes `config` instead of forwarding `--profile` to its strict parser
 * (the documented contract). `--` remains the literal escape; everything after
 * it is forwarded verbatim, so a subcommand argument that happens to spell
 * `--profile` can always be passed literally.
 *
 * Before a subcommand, value-consumption rules mirror `args.ts` so a global
 * flag is never stolen from a known launch string flag (`zetacode
 * --system-prompt --profile foo` keeps `--profile` as the prompt). After the
 * subcommand boundary, only the two bootstrap-owned tokens are recognized;
 * every other token belongs to the command and is forwarded untouched.
 *
 * `launch` and `acp` are explicit spellings of launch-shaped commands, so
 * `zetacode launch --profile work` and `zetacode acp --profile work` still
 * select profile `work`.
 *
 * Throws when either flag is supplied without a value.
 */
export function extractProfileFlags(argv: readonly string[]): ProfileBootstrapResult {
	const stripped: string[] = [];
	let profile: string | undefined;
	let shortAliasProfile: string | undefined;
	let aliasName: string | undefined;
	let passThrough = false;
	let sawSubcommand = false;
	let subcommand: string | undefined;
	let canDispatchSubcommand = true;
	let insertBoundaryBeforeNextValue = false;

	const selectProfile = (value: string): void => {
		if (shortAliasProfile !== undefined && shortAliasProfile !== value) {
			throw new Error(`--profile ${value} cannot be combined with the short ${shortAliasProfile} profile.`);
		}
		profile = value;
	};

	for (let index = 0; index < argv.length; index += 1) {
		const arg = argv[index];

		if (passThrough) {
			stripped.push(arg);
			continue;
		}

		// After a registered subcommand, the bootstrap still owns `--profile`
		// and `--alias` (global flags are applied before command routing), but
		// nothing else: subcommand flags and positionals are forwarded verbatim.
		if (sawSubcommand) {
			const profileStaysLocal = subcommand !== undefined && PROFILE_OWNING_SUBCOMMANDS[subcommand] === true;
			if (arg === "--") {
				passThrough = true;
				stripped.push(arg);
				continue;
			}
			if (arg === "--profile" && !profileStaysLocal) {
				const value = argv[index + 1];
				if (!value || value.startsWith("-")) {
					throw new Error("--profile requires a profile name");
				}
				selectProfile(value);
				index += 1;
				continue;
			}
			if (arg.startsWith("--profile=") && !profileStaysLocal) {
				const value = arg.slice("--profile=".length);
				if (!value) throw new Error("--profile requires a profile name");
				selectProfile(value);
				continue;
			}
			if (arg === "--alias") {
				const value = argv[index + 1];
				if (!value || value.startsWith("-")) {
					throw new Error("--alias requires a command name");
				}
				aliasName = value;
				index += 1;
				continue;
			}
			if (arg.startsWith("--alias=")) {
				const value = arg.slice("--alias=".length);
				if (!value) throw new Error("--alias requires a command name");
				aliasName = value;
				continue;
			}
			stripped.push(arg);
			continue;
		}

		// `zetacode work` / `zetacode personal`: the first argv token is the
		// short profile spelling. It is consumed here, before the token can be
		// mistaken for a launch prompt or subcommand. The residual first token
		// (e.g. `acp`) still dispatches normally. `--` above is checked first,
		// so `zetacode -- work` keeps the literal prompt.
		if (index === 0) {
			const alias = shortProfileAlias(arg);
			if (alias !== undefined) {
				profile = alias;
				shortAliasProfile = alias;
				continue;
			}
		}

		if (insertBoundaryBeforeNextValue) {
			if (!arg.startsWith("-")) {
				stripped.push(PROFILE_BOOTSTRAP_BOUNDARY_ARG);
			}
			insertBoundaryBeforeNextValue = false;
		}

		// `--` ends option processing. Anything that follows is forwarded verbatim
		// so users can pass arbitrary tokens (including a literal `--profile`) to
		// downstream tools without the bootstrap stealing them.
		if (arg === "--") {
			passThrough = true;
			stripped.push(arg);
			continue;
		}

		if (arg === "--profile") {
			const value = argv[index + 1];
			if (!value || value.startsWith("-")) {
				throw new Error("--profile requires a profile name");
			}
			selectProfile(value);
			insertBoundaryBeforeNextValue = needsBoundaryAfterGlobalStrip(stripped);
			index += 1;
			continue;
		}
		if (arg.startsWith("--profile=")) {
			const value = arg.slice("--profile=".length);
			if (!value) {
				throw new Error("--profile requires a profile name");
			}
			selectProfile(value);
			insertBoundaryBeforeNextValue = needsBoundaryAfterGlobalStrip(stripped);
			continue;
		}
		if (arg === "--alias") {
			const value = argv[index + 1];
			if (!value || value.startsWith("-")) {
				throw new Error("--alias requires a command name");
			}
			aliasName = value;
			insertBoundaryBeforeNextValue = needsBoundaryAfterGlobalStrip(stripped);
			index += 1;
			continue;
		}
		if (arg.startsWith("--alias=")) {
			const value = arg.slice("--alias=".length);
			if (!value) {
				throw new Error("--alias requires a command name");
			}
			aliasName = value;
			insertBoundaryBeforeNextValue = needsBoundaryAfterGlobalStrip(stripped);
			continue;
		}

		// Known string flags normally consume flag-looking values (for example
		// `--system-prompt --profile foo` means the system prompt is literally
		// `--profile`). A small allow-list of built-ins can be shadowed by boolean
		// extensions before extension metadata is loaded; those mirror extension
		// consumption here so `--plan --profile work` still activates `work`.
		if (EXTENSION_SHADOWABLE_STRING_FLAGS.has(arg)) {
			canDispatchSubcommand = false;
			stripped.push(arg);
			const next = argv[index + 1];
			if (next !== undefined && !next.startsWith("-")) {
				stripped.push(next);
				index += 1;
			}
			continue;
		}

		// Forward both the flag and its value untouched so the downstream parser
		// gets exactly what the user typed. Critical for `--system-prompt
		// --profile foo`: the bootstrap must NOT interpret `--profile` here, it
		// belongs to `--system-prompt`.
		if (STRING_VALUE_FLAGS.has(arg)) {
			canDispatchSubcommand = false;
			stripped.push(arg);
			if (index + 1 < argv.length) {
				stripped.push(argv[index + 1]);
				index += 1;
			}
			continue;
		}

		if (OPTIONAL_VALUE_FLAGS.has(arg)) {
			canDispatchSubcommand = false;
			stripped.push(arg);
			const config = OPTIONAL_FLAGS[arg];
			const next = argv[index + 1];
			if (next !== undefined && !next.startsWith("-") && !(config.rejectEmpty === true && next.length === 0)) {
				stripped.push(next);
				index += 1;
			}
			continue;
		}

		// An unclassified bare long option (`--xxx` with no `=`) may be an extension
		// string flag that consumes the next token as its value. The bootstrap runs
		// before extensions load, so it cannot consult the extension flag table; it
		// therefore mirrors the value-consumption rule `parseArgs` applies to
		// extension flags (./args.ts): a string extension flag consumes its successor
		// ONLY when that successor is value-like (does not start with `-`), and a
		// boolean extension flag consumes nothing. So protect (forward + skip) the
		// successor only when it is value-like — `zetacode --bar val --profile work` keeps
		// `val` with `--bar` and still extracts the trailing profile — and otherwise
		// forward just the flag, letting the loop process a flag-looking successor so
		// a trailing global flag still applies (`zetacode --some-ext-bool --profile work`
		// selects profile `work`). A `--` successor is deliberately NOT protected
		// here: it falls through to the end-of-options arm above, keeping `--` a
		// single, consistent meaning instead of being swallowed as a flag value.
		// Known value-less launch flags are exempt so a trailing profile still
		// activates (`zetacode --print --profile work`).
		if (isUnknownLongValueCandidate(arg)) {
			canDispatchSubcommand = false;
			stripped.push(arg);
			const next = argv[index + 1];
			if (next !== undefined && !next.startsWith("-")) {
				stripped.push(next);
				index += 1;
			}
			continue;
		}

		// Only the first residual argv token can be the dispatched subcommand. Once
		// any other token has been forwarded, later subcommand names are launch text.
		// `launch` and `acp` are explicit spellings of launch-shaped commands, so
		// global launch flags that follow them must still be extracted.
		if (canDispatchSubcommand && isSubcommand(arg) && LAUNCH_FLAG_COMMANDS[arg] !== true) {
			sawSubcommand = true;
			subcommand = arg;
		}
		canDispatchSubcommand = false;
		stripped.push(arg);
	}

	return { argv: stripped, profile, aliasName };
}
