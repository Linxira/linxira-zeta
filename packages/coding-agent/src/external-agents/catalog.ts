/**
 * External-agent catalog (ADR-0214). The catalog lists agents Zeta can detect
 * and drive over ACP; it never vendors, downloads, or implicitly invokes
 * `npx`. ORCA and CC Switch are hosts/managers, not agents, and never appear
 * here as dispatch targets.
 */
import * as fs from "node:fs";
import * as path from "node:path";
import { getAgentDir } from "@linxiraos/pi-utils";

export type ExternalAgentTier = "first-class-acp" | "optional-first-class-acp" | "adapter-limited";

export type ExternalAgentPlatform = "linux" | "win32" | "darwin";

export interface ExternalAgentNpmPackage {
	/** npm package name installed into the managed per-agent tree. */
	readonly name: string;
	/** Exact version to pin; omitted only when upstream has no stable pin yet. */
	readonly version?: string;
}

/**
 * Explicit, user-invoked installation recipe. Detection never runs this and
 * the launcher never invokes npx; `npm` installs go into a per-agent managed
 * tree so the user's global toolchain is never mutated.
 */
export type ExternalAgentInstallSpec =
	| {
			readonly kind: "npm";
			readonly packages: readonly ExternalAgentNpmPackage[];
			readonly binary: string;
	  }
	| {
			readonly kind: "official";
			/** Binary checked after the vendor installer places it on PATH. */
			readonly binary: string;
			/** Human-facing download/installer reference; never executed implicitly. */
			readonly url: string;
			readonly scripts?: Partial<Record<ExternalAgentPlatform, string>>;
	  };

export type ExternalAgentId =
	| "codex"
	| "claude"
	| "opencode"
	| "antigravity"
	| "omp"
	| "pi"
	| "deepseek-harness"
	| "gemini-cli";

export interface ExternalAgentEnvRef {
	/** Credential provider reference resolved through AuthStorage/auth-broker/auth-gateway. */
	readonly providers: readonly string[];
	/** Private environment variable injected into this agent's launch only. */
	readonly envVar: string;
	/** Missing credentials fail launch when required. */
	readonly required?: boolean;
}

export interface ExternalAgentGatewayEnv {
	/** Base-URL env var the agent reads when pointed at Zeta's auth-gateway. */
	readonly baseUrlEnv: string;
	/** Optional bearer env var for the same gateway. */
	readonly tokenEnv?: string;
}

export interface ExternalAgentCatalogEntry {
	readonly id: ExternalAgentId;
	readonly name: string;
	readonly tier: ExternalAgentTier;
	readonly description: string;
	/** npm package that provides the ACP adapter, shown for explicit user installation only. */
	readonly npmPackage?: string;
	/** Executables checked on PATH (or explicit env override), in priority order. */
	readonly binaries: readonly string[];
	/**
	 * Executables that speak ACP. Defaults to `binaries`; set when `binaries`
	 * also lists raw CLIs for install detection (e.g. `codex`, `claude`) that
	 * cannot serve ACP themselves.
	 */
	readonly acpBinaries?: readonly string[];
	/** Arguments appended to the resolved executable (the command itself is never `npx`). */
	readonly acpArgs: readonly string[];
	/** Env var that may pin an explicit absolute binary path. */
	readonly pathEnv: string;
	/** Preferred ACP auth method ids, matched against initialize.authMethods. */
	readonly preferredAuthMethods: readonly string[];
	/** Credential env references injected privately at launch. */
	readonly envRefs: readonly ExternalAgentEnvRef[];
	/** Auth-gateway routing env names, when the agent supports base-URL overrides. */
	readonly gatewayEnv?: ExternalAgentGatewayEnv;
	/** Provider/model families this agent can route when a user requests a model. */
	readonly modelProviders: readonly string[];
	/** Platforms the ACP launcher supports. */
	readonly platforms: readonly ExternalAgentPlatform[];
	/** First-batch agents the owner explicitly prioritized (2026-12-30). */
	readonly firstBatch?: boolean;
	/** Explicit install recipe exposed by `zetacode agents external`; never run automatically. */
	readonly install?: ExternalAgentInstallSpec;
}

export const EXTERNAL_AGENT_CATALOG: readonly ExternalAgentCatalogEntry[] = [
	{
		id: "codex",
		name: "Codex",
		tier: "first-class-acp",
		description: "OpenAI Codex via its ACP adapter",
		npmPackage: "@agentclientprotocol/codex-acp",
		binaries: ["codex-acp", "codex"],
		acpBinaries: ["codex-acp"],
		acpArgs: [],
		pathEnv: "ZETACODE_EXTERNAL_AGENT_CODEX_PATH",
		preferredAuthMethods: ["api-key", "chat-gpt", "chat-gpt-device-code", "gateway"],
		envRefs: [{ providers: ["openai-codex", "openai"], envVar: "OPENAI_API_KEY", required: false }],
		gatewayEnv: { baseUrlEnv: "OPENAI_BASE_URL", tokenEnv: "OPENAI_API_KEY" },
		modelProviders: ["openai", "openai-codex"],
		platforms: ["linux", "win32", "darwin"],
		firstBatch: true,
		install: {
			kind: "npm",
			packages: [{ name: "@agentclientprotocol/codex-acp", version: "2.18.0" }],
			binary: "codex-acp",
		},
	},
	{
		id: "claude",
		name: "Claude",
		tier: "first-class-acp",
		description: "Anthropic Claude Code via its ACP adapter",
		npmPackage: "@agentclientprotocol/claude-agent-acp",
		binaries: ["claude-agent-acp", "claude"],
		acpBinaries: ["claude-agent-acp"],
		acpArgs: [],
		pathEnv: "ZETACODE_EXTERNAL_AGENT_CLAUDE_PATH",
		preferredAuthMethods: ["claude-ai-login", "claude-login", "console-login", "gateway", "gateway-bedrock"],
		envRefs: [{ providers: ["anthropic"], envVar: "ANTHROPIC_API_KEY", required: false }],
		gatewayEnv: { baseUrlEnv: "ANTHROPIC_BASE_URL", tokenEnv: "ANTHROPIC_API_KEY" },
		modelProviders: ["anthropic"],
		platforms: ["linux", "win32", "darwin"],
		firstBatch: true,
		install: {
			kind: "npm",
			packages: [{ name: "@agentclientprotocol/claude-agent-acp", version: "0.119.2" }],
			binary: "claude-agent-acp",
		},
	},
	{
		id: "opencode",
		name: "OpenCode",
		tier: "first-class-acp",
		description: "OpenCode's built-in ACP server",
		binaries: ["opencode"],
		acpArgs: ["acp"],
		pathEnv: "ZETACODE_EXTERNAL_AGENT_OPENCODE_PATH",
		preferredAuthMethods: ["opencode", "agent"],
		envRefs: [],
		modelProviders: ["opencode", "openai", "anthropic", "google"],
		platforms: ["linux", "win32", "darwin"],
	},
	{
		id: "antigravity",
		name: "Antigravity",
		tier: "first-class-acp",
		description: "Google Antigravity CLI over ACP",
		binaries: ["antigravity", "agy"],
		acpArgs: ["acp"],
		pathEnv: "ZETACODE_EXTERNAL_AGENT_ANTIGRAVITY_PATH",
		preferredAuthMethods: ["google-login", "antigravity", "agent"],
		envRefs: [{ providers: ["google", "antigravity"], envVar: "GEMINI_API_KEY", required: false }],
		gatewayEnv: { baseUrlEnv: "GOOGLE_GEMINI_BASE_URL", tokenEnv: "GEMINI_API_KEY" },
		modelProviders: ["google", "antigravity"],
		platforms: ["linux", "win32", "darwin"],
		firstBatch: true,
		install: {
			kind: "official",
			binary: "agy",
			url: "https://antigravity.google/download#antigravity-cli",
			scripts: {
				linux: "https://antigravity.google/cli/install.sh",
				darwin: "https://antigravity.google/cli/install.sh",
				win32: "https://antigravity.google/cli/install.ps1",
			},
		},
	},
	{
		id: "omp",
		name: "OMP",
		tier: "optional-first-class-acp",
		description: "Oh My Pi as an optional first-class ACP agent",
		binaries: ["omp"],
		acpArgs: ["acp"],
		pathEnv: "ZETACODE_EXTERNAL_AGENT_OMP_PATH",
		preferredAuthMethods: ["agent"],
		envRefs: [{ providers: ["openai", "anthropic"], envVar: "OPENAI_API_KEY", required: false }],
		modelProviders: ["openai", "anthropic"],
		platforms: ["linux", "win32", "darwin"],
		firstBatch: true,
		install: {
			kind: "official",
			binary: "omp",
			url: "https://github.com/can1357/oh-my-pi/releases/latest",
		},
	},
	{
		id: "pi",
		name: "Pi",
		tier: "adapter-limited",
		description: "Pi through the pi-acp adapter (first-batch; installs Pi CLI and adapter)",
		npmPackage: "pi-acp",
		binaries: ["pi-acp"],
		acpArgs: [],
		pathEnv: "ZETACODE_EXTERNAL_AGENT_PI_PATH",
		preferredAuthMethods: ["agent"],
		envRefs: [],
		modelProviders: ["openai", "anthropic"],
		platforms: ["linux", "win32", "darwin"],
		firstBatch: true,
		install: {
			kind: "npm",
			packages: [
				{ name: "@earendil-works/pi-coding-agent", version: "1.10.0" },
				{ name: "pi-acp", version: "0.0.36" },
			],
			binary: "pi-acp",
		},
	},
	{
		id: "deepseek-harness",
		name: "DeepSeek Harness",
		tier: "adapter-limited",
		description: "DeepSeek Harness CLI (dsh --profile acp) through its ACP profile",
		npmPackage: "@deepseek-ai/dsh",
		binaries: ["dsh"],
		acpArgs: ["--profile", "acp"],
		pathEnv: "ZETACODE_EXTERNAL_AGENT_DEEPSEEK_HARNESS_PATH",
		preferredAuthMethods: ["agent"],
		envRefs: [{ providers: ["deepseek"], envVar: "DEEPSEEK_API_KEY", required: false }],
		modelProviders: ["deepseek"],
		platforms: ["linux", "win32", "darwin"],
		firstBatch: true,
		install: {
			kind: "npm",
			packages: [{ name: "@deepseek-ai/dsh", version: "0.3.0-rc.2" }],
			binary: "dsh",
		},
	},
	{
		id: "gemini-cli",
		name: "Gemini CLI",
		tier: "adapter-limited",
		description: "Gemini CLI with experimental ACP mode (limited surface)",
		npmPackage: "@google/gemini-cli",
		binaries: ["gemini"],
		acpArgs: ["--experimental-acp"],
		pathEnv: "ZETACODE_EXTERNAL_AGENT_GEMINI_CLI_PATH",
		preferredAuthMethods: ["oauth-personal", "gemini-api-key", "agent"],
		envRefs: [{ providers: ["google", "gemini"], envVar: "GEMINI_API_KEY", required: false }],
		modelProviders: ["google", "gemini"],
		platforms: ["linux", "win32", "darwin"],
	},
];

/** Hosts/managers named by the owner as NOT agents; kept only to make the boundary testable. */
export const EXTERNAL_AGENT_HOSTS = [
	{ id: "orca", name: "ORCA", kind: "host-manager" },
	{ id: "cc-switch", name: "CC Switch", kind: "host-manager" },
	{ id: "dsh-go", name: "DSH Go", kind: "not-an-agent" },
] as const;

export function getExternalAgentEntry(id: string): ExternalAgentCatalogEntry | undefined {
	const normalized = id.trim().toLowerCase();
	return EXTERNAL_AGENT_CATALOG.find(entry => entry.id === normalized);
}

/** Normalize `external:<id>` / `<id>` selectors to a catalog id; undefined for non-agents. */
export function externalAgentIdFromSelector(selector: string | undefined): ExternalAgentId | undefined {
	if (!selector) return undefined;
	const trimmed = selector.trim().toLowerCase();
	const withoutPrefix = trimmed.startsWith("external:") ? trimmed.slice("external:".length) : trimmed;
	if (EXTERNAL_AGENT_HOSTS.some(host => host.id === withoutPrefix)) return undefined;
	return getExternalAgentEntry(withoutPrefix)?.id;
}

export interface ExternalAgentDetection {
	readonly id: ExternalAgentId;
	/** True when any catalog executable (ACP adapter or raw CLI) is installed. */
	readonly installed: boolean;
	/** Resolved absolute executable path when installed (ACP adapter preferred). */
	readonly command?: string;
	readonly source?: "env" | "path" | "managed";
	/**
	 * Resolved ACP-capable executable. Undefined when only a raw CLI was
	 * detected: raw CLIs are reported as installed but cannot serve ACP.
	 */
	readonly acpCommand?: string;
	readonly acpSource?: "env" | "path" | "managed";
}

export const EXTERNAL_AGENTS_DIR_ENV = "ZETA_EXTERNAL_AGENTS_DIR";

/** Root for explicit per-agent managed installs; never the user's global npm tree. */
export function externalAgentManagedRoot(
	options: { readonly env?: Readonly<Record<string, string | undefined>>; readonly root?: string } = {},
): string {
	const explicit = options.root?.trim();
	if (explicit) return path.resolve(explicit);
	const fromEnv = (options.env ?? process.env)[EXTERNAL_AGENTS_DIR_ENV]?.trim();
	if (fromEnv) return path.resolve(fromEnv);
	return path.join(getAgentDir(), "external-agents");
}

export interface ExternalAgentDetectOptions {
	/** Injected environment (detection only; launch never receives this map). */
	readonly env?: Readonly<Record<string, string | undefined>>;
	readonly platform?: NodeJS.Platform;
	readonly cwd?: string;
	/** Test/lifecycle seam: override the managed per-agent install root. */
	readonly managedRoot?: string;
	/** Test seam: replace filesystem probing. */
	readonly exists?: (candidate: string) => boolean;
}

/** Executables that provide ACP; raw-CLI-only entries fall back to `binaries`. */
export function externalAgentAcpBinaries(entry: ExternalAgentCatalogEntry): readonly string[] {
	return entry.acpBinaries && entry.acpBinaries.length > 0 ? entry.acpBinaries : entry.binaries;
}

function executableStem(name: string): string {
	return name
		.trim()
		.toLowerCase()
		.replace(/\.(?:exe|cmd|bat|ps1)$/i, "");
}

/** True when the path names a catalog raw CLI fallback (e.g. `codex`, `claude`) rather than its ACP adapter. */
export function isRawExternalAgentCli(entry: ExternalAgentCatalogEntry, commandOrPath: string): boolean {
	const stem = executableStem(path.basename(commandOrPath));
	const acpStems = new Set(externalAgentAcpBinaries(entry).map(executableStem));
	if (acpStems.has(stem)) return false;
	return entry.binaries.some(binary => executableStem(binary) === stem);
}

function executableCandidates(name: string, platform: NodeJS.Platform): string[] {
	if (platform !== "win32") return [name];
	if (/\.(?:exe|cmd|bat)$/i.test(name)) return [name];
	return [`${name}.exe`, `${name}.cmd`, `${name}.bat`, name];
}

function looksLikeExecutable(candidate: string, platform: NodeJS.Platform): boolean {
	if (platform === "win32") return true;
	try {
		const stat = fs.statSync(candidate);
		if (!stat.isFile()) return false;
		return (stat.mode & 0o111) !== 0 || candidate.toLowerCase().endsWith(".exe");
	} catch {
		return false;
	}
}

function findOnPath(
	binaries: readonly string[],
	env: Readonly<Record<string, string | undefined>>,
	platform: NodeJS.Platform,
	cwd: string,
	exists: (candidate: string) => boolean,
): { command: string; source: "path" } | undefined {
	const pathValue = env.PATH ?? env.Path ?? env.path ?? "";
	const dirs = pathValue.split(platform === "win32" ? ";" : ":").filter(Boolean);
	for (const binary of binaries) {
		for (const dir of dirs) {
			for (const candidateName of executableCandidates(binary, platform)) {
				const candidate = path.resolve(cwd, dir, candidateName);
				if (exists(candidate)) return { command: candidate, source: "path" };
			}
		}
	}
	return undefined;
}

/** Detect one catalog agent without spawning anything or installing anything. */
export function detectExternalAgent(
	entry: ExternalAgentCatalogEntry,
	options: ExternalAgentDetectOptions = {},
): ExternalAgentDetection {
	const env = options.env ?? process.env;
	const platform = options.platform ?? process.platform;
	const cwd = options.cwd ?? process.cwd();
	const exists =
		options.exists ?? ((candidate: string) => fs.existsSync(candidate) && looksLikeExecutable(candidate, platform));
	const acpBinaries = externalAgentAcpBinaries(entry);
	const acpStems = new Set(acpBinaries.map(executableStem));
	const rawBinaries = entry.binaries.filter(binary => !acpStems.has(executableStem(binary)));
	const pinned = env[entry.pathEnv]?.trim();
	if (pinned) {
		const resolved = path.isAbsolute(pinned) ? pinned : path.resolve(cwd, pinned);
		if (exists(resolved)) {
			const acpCapable = !isRawExternalAgentCli(entry, resolved);
			return {
				id: entry.id,
				installed: true,
				command: resolved,
				source: "env",
				...(acpCapable ? { acpCommand: resolved, acpSource: "env" as const } : {}),
			};
		}
	}
	const managedRoot = externalAgentManagedRoot({
		env,
		...(options.managedRoot === undefined ? {} : { root: options.managedRoot }),
	});
	const managedBin = entry.install?.binary ?? acpBinaries[0];
	if (managedBin) {
		const managedDir = path.join(managedRoot, entry.id, "node_modules", ".bin");
		for (const candidateName of executableCandidates(managedBin, platform)) {
			const candidate = path.join(managedDir, candidateName);
			if (exists(candidate)) {
				return {
					id: entry.id,
					installed: true,
					command: candidate,
					source: "managed",
					acpCommand: candidate,
					acpSource: "managed",
				};
			}
		}
	}
	const acpFound = findOnPath(acpBinaries, env, platform, cwd, exists);
	if (acpFound) {
		return {
			id: entry.id,
			installed: true,
			command: acpFound.command,
			source: acpFound.source,
			acpCommand: acpFound.command,
			acpSource: acpFound.source,
		};
	}
	const rawFound = rawBinaries.length > 0 ? findOnPath(rawBinaries, env, platform, cwd, exists) : undefined;
	if (rawFound) {
		return { id: entry.id, installed: true, command: rawFound.command, source: rawFound.source };
	}
	return { id: entry.id, installed: false };
}

/** Detect every catalog agent (catalog order). */
export function detectExternalAgents(options: ExternalAgentDetectOptions = {}): ExternalAgentDetection[] {
	return EXTERNAL_AGENT_CATALOG.map(entry => detectExternalAgent(entry, options));
}

/** True when an entry's launcher is a package runner (catalog entries must never use one). */
export function isImplicitPackageRunner(command: string): boolean {
	const base = path
		.basename(command)
		.toLowerCase()
		.replace(/\.(?:cmd|exe|bat|ps1)$/i, "");
	return base === "npx" || base === "pnpx" || base === "bunx" || base === "yarn" || base === "pnpm";
}
