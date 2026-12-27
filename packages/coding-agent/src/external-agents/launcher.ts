/**
 * Explicit external-agent launcher (ADR-0214). The launcher resolves an
 * already-installed executable, asks the consent store, builds a private
 * environment from credential references, and runs an ACP closed loop over
 * stdio. It never invokes `npx`, never forwards `process.env`, and never sets
 * `clientCapabilities` fs/terminal flags beyond ADR-0126.
 */
import { spawn, type ChildProcess, type SpawnOptions } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { ClientSideConnection, type Client } from "@linxiraos/pi-utils/acp/connection";
import { RequestError } from "@linxiraos/pi-utils/acp";
import {
	PROTOCOL_VERSION,
	type AuthMethod,
	type InitializeResponse,
	type PermissionOption,
	type PromptResponse,
	type RequestPermissionRequest,
	type RequestPermissionResponse,
	type SessionUpdate,
} from "@linxiraos/pi-utils/acp/protocol";
import { ndJsonStream, type Stream } from "@linxiraos/pi-utils/acp/stream";
import type { Settings } from "../config/settings";
import {
	type AuthStorageLike,
	createExternalAgentCredentialBroker,
	type ExternalAgentCredentialBroker,
	type ExternalAgentGatewayTarget,
	resolveExternalAgentEnv,
} from "./broker";
import {
	detectExternalAgent,
	type ExternalAgentCatalogEntry,
	type ExternalAgentDetectOptions,
	externalAgentAcpBinaries,
	externalAgentIdFromSelector,
	getExternalAgentEntry,
	isImplicitPackageRunner,
	isRawExternalAgentCli,
} from "./catalog";
import { authorizeExternalAgentLaunch, externalAgentDefaultConfig, type ExternalAgentConsentDecision } from "./consent";

export class ExternalAgentUnavailableError extends Error {
	constructor(
		readonly agentId: string,
		message: string,
	) {
		super(message);
		this.name = "ExternalAgentUnavailableError";
	}
}

export class ExternalAgentLaunchError extends Error {
	constructor(
		readonly agentId: string,
		message: string,
		options?: ErrorOptions,
	) {
		super(message, options);
		this.name = "ExternalAgentLaunchError";
	}
}

export interface ExternalAgentLaunchOptions {
	readonly settings: Settings;
	readonly agentId: string;
	readonly cwd?: string;
	readonly consent?: ExternalAgentConsentDecision;
	readonly actor?: string;
	readonly broker?: ExternalAgentCredentialBroker;
	/** Credentials storage used when `broker` is omitted. */
	readonly authStorage?: AuthStorageLike;
	readonly gateway?: ExternalAgentGatewayTarget;
	/** Explicit absolute/relative command path; defaults to the detected executable. */
	readonly command?: string;
	/** Explicit argument override (for tests or wrappers); defaults to the catalog ACP args. */
	readonly args?: readonly string[];
	readonly detection?: ExternalAgentDetectOptions;
	readonly envRefs?: Readonly<Record<string, string>>;
}

export interface ExternalAgentLaunchPlan {
	readonly entry: ExternalAgentCatalogEntry;
	readonly command: string;
	readonly args: readonly string[];
	readonly cwd: string;
	/** Private env for this launch only; contains no ambient `process.env` entries. */
	readonly env: Record<string, string>;
}

function requireEntry(agentId: string): ExternalAgentCatalogEntry {
	const entry = getExternalAgentEntry(agentId) ?? getExternalAgentEntry(externalAgentIdFromSelector(agentId) ?? "");
	if (!entry) {
		throw new ExternalAgentUnavailableError(agentId, `Unknown external agent "${agentId}".`);
	}
	return entry;
}

function assertPlatform(entry: ExternalAgentCatalogEntry, platform: NodeJS.Platform): void {
	const normalized = platform === "darwin" ? "darwin" : platform === "win32" ? "win32" : "linux";
	if (!entry.platforms.includes(normalized)) {
		throw new ExternalAgentUnavailableError(entry.id, `${entry.name} is not supported on ${platform}.`);
	}
}

function resolveCommand(entry: ExternalAgentCatalogEntry, options: ExternalAgentLaunchOptions): string {
	const detectionOptions = options.detection ?? {};
	const platform = detectionOptions.platform ?? process.platform;
	const detection = detectExternalAgent(entry, detectionOptions);
	const rawCliError = (command: string) =>
		new ExternalAgentUnavailableError(
			entry.id,
			`${entry.name}: "${command}" is the raw CLI, not an ACP adapter; install ${
				entry.npmPackage ?? externalAgentAcpBinaries(entry).join(" / ")
			} explicitly or point ${entry.pathEnv} at the ACP adapter executable (Zeta never runs npx).`,
		);
	const explicit = options.command?.trim();
	if (explicit && isRawExternalAgentCli(entry, explicit)) throw rawCliError(explicit);
	const requested = explicit || detection.acpCommand;
	if (!requested) {
		if (detection.installed && detection.command) throw rawCliError(detection.command);
		throw new ExternalAgentUnavailableError(
			entry.id,
			`${entry.name} is not installed. Install it explicitly (${entry.npmPackage ?? entry.binaries.join(" / ")}); Zeta never downloads or runs npx.`,
		);
	}
	if (isImplicitPackageRunner(requested)) {
		const message = `${entry.name}: refusing package-runner launcher "${requested}". Use an installed executable path.`;
		if (entry.acpArgs.some(isImplicitPackageRunner)) throw new ExternalAgentLaunchError(entry.id, message);
		throw new ExternalAgentUnavailableError(entry.id, message);
	}
	if (isRawExternalAgentCli(entry, requested)) throw rawCliError(requested);
	const absolute = path.isAbsolute(requested) ? requested : path.resolve(options.cwd ?? process.cwd(), requested);
	const exists = detectionOptions.exists ?? ((candidate: string) => fs.existsSync(candidate));
	if (!exists(absolute)) {
		throw new ExternalAgentUnavailableError(entry.id, `${entry.name} executable not found at ${absolute}.`);
	}
	assertPlatform(entry, platform);
	return absolute;
}

interface ScriptResolutionContext {
	readonly entry: ExternalAgentCatalogEntry;
	readonly platform: NodeJS.Platform;
	readonly env: Readonly<Record<string, string | undefined>>;
	readonly cwd: string;
	readonly exists: (candidate: string) => boolean;
}

function readFileHead(filePath: string, maxBytes: number): string | undefined {
	try {
		const stat = fs.statSync(filePath);
		if (!stat.isFile()) return undefined;
		const length = Math.min(maxBytes, stat.size);
		if (length <= 0) return "";
		const fd = fs.openSync(filePath, "r");
		try {
			const buffer = Buffer.alloc(length);
			const bytes = fs.readSync(fd, buffer, 0, length, 0);
			return buffer.subarray(0, bytes).toString("utf8");
		} finally {
			fs.closeSync(fd);
		}
	} catch {
		return undefined;
	}
}

function extractNpmScriptTarget(text: string, powershell: boolean): string | undefined {
	// Match only the JS payload, never the `%dp0%\node.exe` runtime probe line.
	const pattern = powershell
		? /"\$basedir[\\/]([^"\r\n]+?\.(?:mjs|cjs|js))"/i
		: /%dp0%[\\/]([^"\r\n]+?\.(?:mjs|cjs|js))/i;
	return pattern.exec(text)?.[1]?.trim();
}

function findNodeRuntime(ctx: ScriptResolutionContext, shimDir: string): string | undefined {
	if (ctx.platform === "win32") {
		const sibling = path.join(shimDir, "node.exe");
		if (ctx.exists(sibling)) return sibling;
	}
	const names = ctx.platform === "win32" ? ["node.exe", "node"] : ["node"];
	const pathValue = ctx.env.PATH ?? ctx.env.Path ?? ctx.env.path ?? "";
	const delimiter = ctx.platform === "win32" ? ";" : ":";
	for (const dir of pathValue.split(delimiter).filter(Boolean)) {
		for (const name of names) {
			const candidate = path.resolve(ctx.cwd, dir, name);
			if (ctx.exists(candidate)) return candidate;
		}
	}
	return undefined;
}

function missingNodeError(entry: ExternalAgentCatalogEntry, launcher: string): ExternalAgentUnavailableError {
	return new ExternalAgentUnavailableError(
		entry.id,
		`${entry.name}: ${launcher} is a Node.js launcher, but node was not found on PATH; install Node.js or point ${entry.pathEnv} at an executable or JS entry.`,
	);
}

/**
 * Resolve npm/POSIX script launchers to `node <script> args` so spawning never
 * needs a shell and works with a private env that has no ambient PATH. On
 * Windows `child_process.spawn` cannot execute `.cmd`/`.bat` shims directly,
 * and POSIX shebang scripts depend on a PATH lookup for `node`.
 */
function resolveSpawnCommand(
	entry: ExternalAgentCatalogEntry,
	command: string,
	args: readonly string[],
	options: ExternalAgentLaunchOptions,
): { command: string; args: readonly string[] } {
	const detectionOptions = options.detection ?? {};
	const platform = detectionOptions.platform ?? process.platform;
	const ctx: ScriptResolutionContext = {
		entry,
		platform,
		env: detectionOptions.env ?? process.env,
		cwd: path.resolve(options.cwd ?? process.cwd()),
		exists: detectionOptions.exists ?? ((candidate: string) => fs.existsSync(candidate)),
	};
	const lower = command.toLowerCase();
	if (lower.endsWith(".cmd") || lower.endsWith(".bat") || lower.endsWith(".ps1")) {
		const text = readFileHead(command, 64 * 1024);
		if (text === undefined) {
			throw new ExternalAgentLaunchError(entry.id, `${entry.name}: cannot read script launcher ${command}.`);
		}
		const target = extractNpmScriptTarget(text, lower.endsWith(".ps1"));
		if (!target) {
			throw new ExternalAgentUnavailableError(
				entry.id,
				`${entry.name}: ${command} is a script launcher that is not a recognized npm JS shim; point ${entry.pathEnv} at the adapter executable or JS entry.`,
			);
		}
		const resolvedTarget = path.resolve(path.dirname(command), target.replace(/\\/g, path.sep));
		if (!ctx.exists(resolvedTarget)) {
			throw new ExternalAgentUnavailableError(
				entry.id,
				`${entry.name}: script launcher ${command} points at missing target ${resolvedTarget}.`,
			);
		}
		const runtime = findNodeRuntime(ctx, path.dirname(command));
		if (!runtime) throw missingNodeError(entry, command);
		return { command: runtime, args: [resolvedTarget, ...args] };
	}
	if (lower.endsWith(".js") || lower.endsWith(".mjs") || lower.endsWith(".cjs")) {
		const runtime = findNodeRuntime(ctx, path.dirname(command));
		if (!runtime) throw missingNodeError(entry, command);
		return { command: runtime, args: [command, ...args] };
	}
	const head = readFileHead(command, 256);
	if (head?.startsWith("#!") && /\bnode(?:\.exe)?\b/i.test(head.split(/\r?\n/, 1)[0] ?? "")) {
		const runtime = findNodeRuntime(ctx, path.dirname(command));
		if (!runtime) throw missingNodeError(entry, command);
		return { command: runtime, args: [command, ...args] };
	}
	return { command, args: [...args] };
}

/** Plan an explicit launch without spawning: validates consent, install, command and private env. */
export async function planExternalAgentLaunch(options: ExternalAgentLaunchOptions): Promise<ExternalAgentLaunchPlan> {
	const entry = requireEntry(options.agentId);
	const authorization = authorizeExternalAgentLaunch(options.settings, entry.id, {
		...(options.consent ? { decision: options.consent } : {}),
		...(options.actor ? { actor: options.actor } : {}),
	});
	if (!authorization.allowed) {
		throw new ExternalAgentLaunchError(entry.id, authorization.reason ?? `${entry.name} launch is not authorized.`);
	}
	const defaultConfig = externalAgentDefaultConfig(options.settings, entry.id);
	const configRefs = defaultConfig.envRefs;
	const broker =
		options.broker ?? (options.authStorage ? createExternalAgentCredentialBroker(options.authStorage) : undefined);
	const { env } = await resolveExternalAgentEnv(entry, {
		...(broker ? { broker } : {}),
		...(options.gateway ? { gateway: options.gateway } : {}),
		...(options.envRefs || configRefs ? { envRefs: { ...configRefs, ...options.envRefs } } : {}),
	});
	const command = resolveCommand(entry, options);
	const resolved = resolveSpawnCommand(entry, command, options.args ?? entry.acpArgs, options);
	const cwd = path.resolve(options.cwd ?? process.cwd());
	return { entry, command: resolved.command, args: resolved.args, cwd, env };
}

/** Resolve the ACP auth method from `initialize.authMethods`; never hardcode `"agent"`. */
export function selectExternalAgentAuthMethod(
	entry: ExternalAgentCatalogEntry,
	authMethods: readonly AuthMethod[] | undefined,
	options: { readonly requested?: string; readonly defaultMethod?: string } = {},
): AuthMethod | undefined {
	if (!authMethods || authMethods.length === 0) return undefined;
	const requested = options.requested?.trim();
	if (requested) {
		const found = authMethods.find(method => method.id === requested);
		if (!found) {
			const available = authMethods.map(method => method.id).join(", ") || "none";
			throw new ExternalAgentLaunchError(
				entry.id,
				`${entry.name}: auth method "${requested}" is not advertised by the agent (advertised: ${available}).`,
			);
		}
		if (found.type === "terminal") {
			throw new ExternalAgentLaunchError(
				entry.id,
				`${entry.name}: auth method "${requested}" requires terminal login, which external-agent dispatch does not support; log in with the agent CLI first or configure an API key/gateway.`,
			);
		}
		return found;
	}
	// Terminal auth hands a foreign login flow our process tree; ADR-0126 keeps it off.
	const selectable = authMethods.filter(method => method.type !== "terminal");
	if (selectable.length === 0) return undefined;
	const fallbackDefault = options.defaultMethod?.trim();
	if (fallbackDefault) {
		const found = selectable.find(method => method.id === fallbackDefault);
		if (found) return found;
	}
	for (const preferred of entry.preferredAuthMethods) {
		const found = selectable.find(method => method.id === preferred);
		if (found) return found;
	}
	return selectable[0];
}

/** Choose an optional model route only when requested and supported by this agent. */
export function resolveExternalAgentModelSelection(
	entry: ExternalAgentCatalogEntry,
	requestedModel: string | undefined,
	defaultModel?: string,
): string | undefined {
	const selector = (requestedModel ?? defaultModel)?.trim();
	if (!selector) return undefined;
	const provider = selector.includes("/") ? selector.slice(0, selector.indexOf("/")).toLowerCase() : undefined;
	if (!provider) return entry.modelProviders.length === 1 ? selector : undefined;
	return entry.modelProviders.includes(provider) ? selector : undefined;
}

/** Match a provider-prefixed selector (e.g. `openai/gpt-5.1-codex`) to an adapter's bare model value. */
function matchModelOptionValue(
	selectedModel: string,
	choices: readonly { readonly value: string }[],
): string | undefined {
	const normalized = selectedModel.trim().toLowerCase();
	if (!normalized) return undefined;
	const slash = normalized.indexOf("/");
	const bare = slash >= 0 ? normalized.slice(slash + 1) : undefined;
	for (const choice of choices) {
		if (choice.value.trim().toLowerCase() === normalized) return choice.value;
	}
	if (!bare) return undefined;
	for (const choice of choices) {
		const value = choice.value.trim().toLowerCase();
		if (value === bare || value.endsWith(`/${bare}`)) return choice.value;
	}
	const tokens = bare.split("/").pop()?.split("-").filter(Boolean) ?? [];
	const tokenMatches = choices.filter(choice => tokens.includes(choice.value.trim().toLowerCase()));
	return tokenMatches.length === 1 ? tokenMatches[0].value : undefined;
}

function permissionResponse(
	options: readonly PermissionOption[],
	decision: ExternalAgentConsentDecision,
): RequestPermissionResponse {
	const wanted =
		decision === "always_allow"
			? (["allow_always", "allow_once"] as const)
			: decision === "allow_once"
				? (["allow_once", "allow_always"] as const)
				: (["reject_once", "reject_always"] as const);
	for (const kind of wanted) {
		const option = options.find(candidate => candidate.kind === kind);
		if (option) return { outcome: { outcome: "selected", optionId: option.optionId } };
	}
	return { outcome: { outcome: "cancelled" } };
}

function nodeStreams(child: ChildProcess): Stream {
	if (!child.stdin || !child.stdout) {
		throw new Error("ACP child process has no stdio pipes");
	}
	// Writes report failures through the callback below; keep the stream from emitting an unhandled 'error'.
	child.stdin.on("error", () => {});
	const writable = new WritableStream<Uint8Array>({
		write(chunk) {
			const { promise, resolve, reject } = Promise.withResolvers<void>();
			child.stdin!.write(chunk, error => (error ? reject(error) : resolve()));
			return promise;
		},
		close() {
			child.stdin!.end();
			return Promise.resolve();
		},
		abort() {
			child.stdin!.destroy();
			return Promise.resolve();
		},
	});
	const readable = new ReadableStream<Uint8Array>({
		start(controller) {
			const fail = (error: Error) => {
				try {
					controller.error(error);
				} catch {}
			};
			child.once("error", fail);
			child.stdout!.on("data", chunk => {
				try {
					controller.enqueue(new Uint8Array(chunk));
				} catch {}
			});
			child.stdout!.on("end", () => {
				try {
					controller.close();
				} catch {}
			});
			child.stdout!.on("error", fail);
		},
	});
	return ndJsonStream(writable, readable);
}

export interface RunExternalAgentPromptOptions extends ExternalAgentLaunchOptions {
	readonly prompt: string;
	/** Per-message ACP permission policy; absent denies every request. */
	readonly onPermission?: (
		request: RequestPermissionRequest,
	) => ExternalAgentConsentDecision | Promise<ExternalAgentConsentDecision>;
	/** Optional model selector; sent through ACP config when supported, else the main model stays. */
	readonly model?: string;
	readonly authMethod?: string;
	readonly signal?: AbortSignal;
	readonly spawnFn?: typeof spawn;
	readonly onUpdate?: (update: SessionUpdate) => void;
	readonly maxOutputChars?: number;
}

export interface RunExternalAgentPromptResult {
	readonly agentId: string;
	readonly sessionId: string;
	readonly authMethod?: string;
	readonly model?: string;
	readonly text: string;
	readonly stopReason: PromptResponse["stopReason"];
	readonly updates: readonly SessionUpdate[];
}

/**
 * Run one external ACP agent prompt over stdio. The ACP handshake negotiates
 * `initialize.authMethods`, declares empty client capabilities, creates a
 * session, applies a supported model config when requested, and streams the
 * final assistant text back through the caller's tool/Team result contract.
 */
export async function runExternalAgentPrompt(
	options: RunExternalAgentPromptOptions,
): Promise<RunExternalAgentPromptResult> {
	if (options.signal?.aborted) {
		const cancelled = requireEntry(options.agentId);
		throw new ExternalAgentLaunchError(cancelled.id, `${cancelled.name} launch was aborted before start.`);
	}
	const plan = await planExternalAgentLaunch(options);
	const entry = plan.entry;
	const spawnFn = options.spawnFn ?? spawn;
	const spawnOptions: SpawnOptions = {
		cwd: plan.cwd,
		env: { ...plan.env },
		stdio: ["pipe", "pipe", "pipe"],
		windowsHide: true,
		shell: false,
	};
	let child: ChildProcess;
	try {
		child = spawnFn(plan.command, [...plan.args], spawnOptions);
	} catch (error) {
		throw new ExternalAgentLaunchError(
			entry.id,
			`Failed to start ${entry.name}: ${error instanceof Error ? error.message : String(error)}`,
			{ cause: error },
		);
	}
	let stderr = "";
	child.stderr?.on("data", chunk => {
		stderr = `${stderr}${String(chunk)}`.slice(-4000);
	});
	const updates: SessionUpdate[] = [];
	let text = "";
	const defaultConfig = externalAgentDefaultConfig(options.settings, entry.id);
	const connection = new ClientSideConnection(
		(conn): Client => ({
			requestPermission: async request => {
				const decision = options.onPermission ? await options.onPermission(request) : "deny";
				// `always_allow` for an ACP request is scoped to this run's permission prompt,
				// not a launch consent grant; a separate audit line records it.
				if (decision === "always_allow") {
					authorizeExternalAgentLaunch(options.settings, entry.id, {
						decision: "allow_once",
						actor: options.actor ?? "user",
					});
				}
				void conn;
				return permissionResponse(request.options, decision);
			},
			sessionUpdate: notification => {
				const update = notification.update;
				updates.push(update);
				options.onUpdate?.(update);
				if (
					update.sessionUpdate === "agent_message_chunk" &&
					update.content.type === "text" &&
					typeof update.content.text === "string"
				) {
					text += update.content.text;
				}
			},
		}),
		nodeStreams(child),
	);
	let sessionId: string | undefined;
	const abortListener = () => {
		void connection.cancel({ sessionId: sessionId ?? "" }).catch(() => {});
		child.kill();
	};
	options.signal?.addEventListener("abort", abortListener, { once: true });
	try {
		const initialized: InitializeResponse = await connection.initialize({
			protocolVersion: PROTOCOL_VERSION,
			clientCapabilities: {},
			clientInfo: { name: "zeta", version: "1.5.44" },
		});
		const negotiatedAuthMethod = selectExternalAgentAuthMethod(entry, initialized.authMethods ?? [], {
			...(options.authMethod ? { requested: options.authMethod } : {}),
			...(defaultConfig.authMethod ? { defaultMethod: defaultConfig.authMethod } : {}),
		});
		const authRequested = Boolean(options.authMethod?.trim() || defaultConfig.authMethod?.trim());
		const hasInjectedCredentials = Object.keys(plan.env).length > 0;
		let authenticatedAuthMethod: AuthMethod | undefined;
		if (negotiatedAuthMethod && (authRequested || hasInjectedCredentials)) {
			await connection.authenticate({ methodId: negotiatedAuthMethod.id });
			authenticatedAuthMethod = negotiatedAuthMethod;
		}
		let session;
		try {
			session = await connection.newSession({ cwd: plan.cwd, mcpServers: [] });
		} catch (error) {
			// Without injected credentials, prefer the adapter's own stored login.
			// Authenticate and retry only when the agent explicitly asks for it.
			if (
				!authenticatedAuthMethod &&
				negotiatedAuthMethod &&
				error instanceof RequestError &&
				error.code === -32000
			) {
				await connection.authenticate({ methodId: negotiatedAuthMethod.id });
				authenticatedAuthMethod = negotiatedAuthMethod;
				session = await connection.newSession({ cwd: plan.cwd, mcpServers: [] });
			} else {
				throw error;
			}
		}
		sessionId = session.sessionId;
		const selectedModel = resolveExternalAgentModelSelection(entry, options.model, defaultConfig.model);
		if (selectedModel && session.configOptions) {
			const modelOption = session.configOptions.find(
				option => option.type === "select" && (option.id === "model" || option.category === "model"),
			);
			if (modelOption && modelOption.type === "select") {
				const value = matchModelOptionValue(selectedModel, modelOption.options);
				if (value) {
					await connection.setSessionConfigOption({
						sessionId: session.sessionId,
						configId: modelOption.id,
						value,
					});
				}
			}
		}
		const response = await connection.prompt({
			sessionId: session.sessionId,
			prompt: [{ type: "text", text: options.prompt }],
		});
		const maxChars = options.maxOutputChars ?? 200_000;
		return {
			agentId: entry.id,
			sessionId: session.sessionId,
			...(authenticatedAuthMethod ? { authMethod: authenticatedAuthMethod.id } : {}),
			...(selectedModel ? { model: selectedModel } : {}),
			text: text.length > maxChars ? `${text.slice(0, maxChars)}\n…` : text,
			stopReason: response.stopReason,
			updates,
		};
	} catch (error) {
		const detail = stderr.trim() ? `\n${stderr.trim()}` : "";
		throw new ExternalAgentLaunchError(
			entry.id,
			`${entry.name} ACP run failed: ${error instanceof Error ? error.message : String(error)}${detail}`,
			{ cause: error },
		);
	} finally {
		options.signal?.removeEventListener("abort", abortListener);
		if (sessionId) {
			await connection.closeSession({ sessionId }).catch(() => {});
		}
		try {
			child.kill();
		} catch {}
	}
}
