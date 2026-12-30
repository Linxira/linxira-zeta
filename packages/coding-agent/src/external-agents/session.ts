/**
 * Stable host-owned persistent external ACP agent session (ADR-0214).
 *
 * One `ExternalAgentSession` owns at most one long-lived ACP child process and
 * one ACP session. Launch planning stays explicit and consent-gated, the child
 * receives only a private environment resolved from credential references (no
 * ambient `process.env`, no implicit `npx`), and prompts are queued one at a
 * time over the same connection. A child crash fails the in-flight prompt and
 * the next prompt either resumes through `session/load` (default), restarts a
 * fresh session (`restartPolicy: "fresh"`), or fails clearly
 * (`restartPolicy: "fail"`).
 *
 * `runExternalAgentPrompt` (one-shot `task` dispatch) is a thin wrapper over
 * this class, so launch, consent, auth, and session negotiation are shared.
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
	type NewSessionResponse,
	type PermissionOption,
	type PromptResponse,
	type RequestPermissionRequest,
	type RequestPermissionResponse,
	type SessionConfigOption,
	type SessionUpdate,
} from "@linxiraos/pi-utils/acp/protocol";
import { ndJsonStream, type Stream } from "@linxiraos/pi-utils/acp/stream";
import type { Settings } from "../config/settings";
import {
	type AuthStorageLike,
	createExternalAgentCredentialBroker,
	type ExternalAgentCredentialBroker,
	ExternalAgentAuthError,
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

/** Failure class for a persistent external ACP session. */
export type ExternalAgentSessionFailure = "closed" | "cancelled" | "crashed" | "protocol" | "auth" | "startup";

export class ExternalAgentSessionError extends ExternalAgentLaunchError {
	constructor(
		agentId: string,
		message: string,
		readonly failure: ExternalAgentSessionFailure,
		options?: ErrorOptions,
	) {
		super(agentId, message, options);
		this.name = "ExternalAgentSessionError";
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

export type ExternalAgentRestartPolicy = "resume" | "fresh" | "fail";

export type ExternalAgentSessionState = "idle" | "starting" | "running" | "failed" | "closed";

export interface ExternalAgentSessionOptions extends ExternalAgentLaunchOptions {
	/** Optional model selector; sent through ACP config when supported. */
	readonly model?: string;
	/** Optional explicit ACP auth method id; defaults to the configured/catalog preference. */
	readonly authMethod?: string;
	/** Per-message ACP permission policy; absent denies every request. */
	readonly onPermission?: (
		request: RequestPermissionRequest,
	) => ExternalAgentConsentDecision | Promise<ExternalAgentConsentDecision>;
	readonly spawnFn?: typeof spawn;
	readonly onUpdate?: (update: SessionUpdate) => void;
	readonly maxOutputChars?: number;
	/** Crash/restart behavior; default `"resume"` (loadSession when supported, else fail clearly). */
	readonly restartPolicy?: ExternalAgentRestartPolicy;
	/** ACP session id to load on the first start instead of creating a new session. */
	readonly resumeSessionId?: string;
	/** Grace waiting for a cancelled prompt to settle before the child is torn down (ms). */
	readonly cancelGraceMs?: number;
	/** Grace waiting for child exit/closeSession during shutdown (ms). */
	readonly closeGraceMs?: number;
	/** Precomputed launch plan consumed by the first start; restarts re-plan consent/env. */
	readonly launchPlan?: ExternalAgentLaunchPlan;
}

export interface ExternalAgentSessionInfo {
	readonly agentId: string;
	readonly sessionId: string;
	readonly authMethod?: string;
	readonly model?: string;
	readonly resumed: boolean;
}

export interface ExternalAgentPromptOptions {
	readonly signal?: AbortSignal;
	/** Per-prompt permission override; falls back to the session option, then denies. */
	readonly onPermission?: (
		request: RequestPermissionRequest,
	) => ExternalAgentConsentDecision | Promise<ExternalAgentConsentDecision>;
	readonly onUpdate?: (update: SessionUpdate) => void;
	readonly maxOutputChars?: number;
	/** Optional per-prompt model selector; applied when the live session exposes model config. */
	readonly model?: string;
}

export interface ExternalAgentPromptResult {
	readonly agentId: string;
	readonly sessionId: string;
	readonly authMethod?: string;
	readonly model?: string;
	readonly text: string;
	readonly stopReason: PromptResponse["stopReason"];
	readonly updates: readonly SessionUpdate[];
	readonly usage?: PromptResponse["usage"];
	readonly resumed: boolean;
	readonly durationMs: number;
}

const DEFAULT_CANCEL_GRACE_MS = 5_000;
const DEFAULT_CLOSE_GRACE_MS = 3_000;
const CLIENT_INFO = { name: "zeta", version: "1.5.44" } as const;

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

function supportsLoadSession(capabilities: InitializeResponse["agentCapabilities"]): boolean {
	return capabilities?.loadSession === true;
}

function isChildRunning(child: ChildProcess): boolean {
	return child.exitCode === null && child.signalCode === null;
}

function asyncWaitForExit(child: ChildProcess, timeoutMs: number): Promise<boolean> {
	if (!isChildRunning(child)) return Promise.resolve(true);
	const { promise, resolve } = Promise.withResolvers<boolean>();
	const timer = setTimeout(
		() => {
			child.removeListener("exit", onExit);
			resolve(false);
		},
		Math.max(1, timeoutMs),
	);
	timer.unref?.();
	const onExit = () => {
		clearTimeout(timer);
		resolve(true);
	};
	child.once("exit", onExit);
	return promise;
}

async function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T | undefined> {
	const timeout = Promise.withResolvers<undefined>();
	const timer = setTimeout(() => timeout.resolve(undefined), Math.max(1, timeoutMs));
	timer.unref?.();
	try {
		return await Promise.race([promise, timeout.promise]);
	} finally {
		clearTimeout(timer);
	}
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

interface ActivePrompt {
	readonly onPermission?: ExternalAgentSessionOptions["onPermission"];
	readonly onUpdate?: (update: SessionUpdate) => void;
	readonly updates: SessionUpdate[];
	text: string;
	cancelRequested: boolean;
	cancelTimer?: NodeJS.Timeout;
	readonly done: { readonly promise: Promise<void>; readonly resolve: () => void };
	readonly signal?: AbortSignal;
	abortListener?: () => void;
}

/**
 * One persistent ACP agent process + session. Prompts are serialized through
 * an internal queue; permission requests are denied unless the caller supplies
 * an explicit policy. Nothing here reads `process.env` for the child: the
 * launch plan's private env is the only environment passed to spawn.
 */
export class ExternalAgentSession {
	readonly entry: ExternalAgentCatalogEntry;
	readonly agentId: string;

	readonly #options: ExternalAgentSessionOptions;
	readonly #entry: ExternalAgentCatalogEntry;
	#pendingPlan?: ExternalAgentLaunchPlan;
	#requestedModel?: string;
	#selectedModel?: string;
	#authMethod?: string;
	#configOptions?: SessionConfigOption[];
	#sessionId?: string;
	#resumed = false;
	#lastFailure?: string;
	#stderr = "";
	#child?: ChildProcess;
	#connection?: ClientSideConnection;
	#failed = false;
	#unrecoverable = false;
	#closed = false;
	#starting = false;
	#promptActive = false;
	#everStarted = false;
	#startPromise?: Promise<void>;
	#closing?: Promise<void>;
	#active?: ActivePrompt;
	#queueTail: Promise<void> = Promise.resolve();

	constructor(options: ExternalAgentSessionOptions) {
		this.#entry = requireEntry(options.agentId);
		this.entry = this.#entry;
		this.agentId = this.#entry.id;
		this.#options = { ...options, agentId: this.#entry.id };
		this.#pendingPlan = options.launchPlan;
		this.#requestedModel = options.model;
	}

	/** Current lifecycle state of the host-owned child/session. */
	get state(): ExternalAgentSessionState {
		if (this.#closed) return "closed";
		if (this.#promptActive) return "running";
		if (this.#starting) return "starting";
		if (this.#failed) return "failed";
		return "idle";
	}

	/** True while the ACP child is alive and the current session can accept prompts. */
	get isAlive(): boolean {
		if (this.#closed || this.#failed) return false;
		const child = this.#child;
		const connection = this.#connection;
		return Boolean(
			child && isChildRunning(child) && connection && !connection.signal.aborted && this.#sessionId !== undefined,
		);
	}

	/** True when a future prompt may start or resume (false after close/unrecoverable failure). */
	get canContinue(): boolean {
		if (this.#closed || this.#unrecoverable) return false;
		if (this.#failed) return (this.#options.restartPolicy ?? "resume") !== "fail";
		return true;
	}

	get sessionId(): string | undefined {
		return this.#sessionId;
	}

	get authMethod(): string | undefined {
		return this.#authMethod;
	}

	get model(): string | undefined {
		return this.#selectedModel;
	}

	get lastFailure(): string | undefined {
		return this.#lastFailure;
	}

	/** True after the child has been spawned at least once (even if startup failed). */
	get hasStarted(): boolean {
		return this.#everStarted;
	}

	/** Start (or resume) the child and ACP session without sending a prompt. */
	async start(): Promise<ExternalAgentSessionInfo> {
		await this.#ensureStarted();
		return this.#info();
	}

	#info(): ExternalAgentSessionInfo {
		const sessionId = this.#sessionId;
		if (!sessionId) {
			throw new ExternalAgentSessionError(
				this.#entry.id,
				`${this.#entry.name} session has not been created.`,
				"startup",
			);
		}
		return {
			agentId: this.#entry.id,
			sessionId,
			...(this.#authMethod ? { authMethod: this.#authMethod } : {}),
			...(this.#selectedModel ? { model: this.#selectedModel } : {}),
			resumed: this.#resumed,
		};
	}

	/**
	 * Queue one prompt. Prompts run strictly one at a time; an aborted signal
	 * cancels via `session/cancel` and tears down the child only if the agent
	 * fails to settle within the cancellation grace.
	 */
	async prompt(prompt: string, options: ExternalAgentPromptOptions = {}): Promise<ExternalAgentPromptResult> {
		const text = prompt;
		if (!text.trim()) {
			throw new ExternalAgentSessionError(this.#entry.id, "External agent prompt must not be empty.", "protocol");
		}
		if (this.#closed) {
			throw new ExternalAgentSessionError(this.#entry.id, `${this.#entry.name} session is closed.`, "closed");
		}
		if (options.signal?.aborted) {
			throw new ExternalAgentSessionError(
				this.#entry.id,
				`${this.#entry.name} prompt was cancelled before start.`,
				"cancelled",
			);
		}
		const previous = this.#queueTail;
		const gate = Promise.withResolvers<void>();
		this.#queueTail = previous.then(() => gate.promise);
		await previous;
		try {
			if (this.#closed) {
				throw new ExternalAgentSessionError(this.#entry.id, `${this.#entry.name} session is closed.`, "closed");
			}
			if (options.signal?.aborted) {
				throw new ExternalAgentSessionError(
					this.#entry.id,
					`${this.#entry.name} prompt was cancelled before start.`,
					"cancelled",
				);
			}
			return await this.#runPrompt(text, options);
		} finally {
			gate.resolve();
		}
	}

	/**
	 * Request cancellation of the in-flight prompt through ACP `session/cancel`.
	 * The prompt promise either resolves with `stopReason: "cancelled"` or
	 * rejects with a cancelled session error if the child must be shut down.
	 */
	async cancel(): Promise<void> {
		const active = this.#active;
		if (!active) return;
		this.#requestCancel(active);
	}

	/**
	 * Apply a model selector to the live session when it exposes model config,
	 * and remember it for the next (re)start. Returns true when applied live.
	 */
	async applyModel(modelSelector: string | undefined): Promise<boolean> {
		this.#requestedModel = modelSelector;
		if (!this.isAlive || !this.#connection || !this.#sessionId) return false;
		const result = await this.#applyModelSelection(modelSelector);
		return result.liveUpdated;
	}

	/** Close the ACP session and terminate the child; idempotent and bounded. */
	async close(): Promise<void> {
		if (this.#closing) return this.#closing;
		this.#closed = true;
		this.#closing = (async () => {
			const active = this.#active;
			if (active) this.#requestCancel(active);
			const starting = this.#startPromise;
			if (starting) {
				await withTimeout(
					starting.catch(() => {}),
					Math.max(1, this.#options.cancelGraceMs ?? DEFAULT_CANCEL_GRACE_MS),
				);
			}
			if (active) {
				await withTimeout(active.done.promise, Math.max(1, this.#options.cancelGraceMs ?? DEFAULT_CANCEL_GRACE_MS));
			}
			await withTimeout(this.#queueTail, Math.max(1, this.#options.cancelGraceMs ?? DEFAULT_CANCEL_GRACE_MS));
			await this.#teardownChild({ closeSession: true });
			this.#pendingPlan = undefined;
			this.#configOptions = undefined;
		})();
		return this.#closing;
	}

	async [Symbol.asyncDispose](): Promise<void> {
		await this.close();
	}

	#failureError(error: unknown, failure: ExternalAgentSessionFailure): Error {
		if (
			error instanceof ExternalAgentLaunchError ||
			error instanceof ExternalAgentUnavailableError ||
			error instanceof ExternalAgentAuthError
		) {
			return error;
		}
		const detail = this.#stderr.trim() ? `\n${this.#stderr.trim()}` : "";
		const message = error instanceof Error ? error.message : String(error);
		return new ExternalAgentSessionError(
			this.#entry.id,
			`${this.#entry.name} ACP run failed: ${message}${detail}`,
			failure,
			{ cause: error },
		);
	}

	#childExitDetail(): string {
		const code = this.#child?.exitCode;
		const signal = this.#child?.signalCode;
		const detail =
			code !== null && code !== undefined ? `exit code ${code}` : signal ? `signal ${signal}` : this.#lastFailure;
		return detail ? ` (${detail})` : "";
	}

	async #ensureStarted(): Promise<void> {
		if (this.#closed) {
			throw new ExternalAgentSessionError(this.#entry.id, `${this.#entry.name} session is closed.`, "closed");
		}
		if (this.isAlive && this.#sessionId) return;
		if (this.#startPromise) {
			await this.#startPromise;
			return;
		}
		if (this.#failed && (this.#options.restartPolicy ?? "resume") === "fail") {
			throw new ExternalAgentSessionError(
				this.#entry.id,
				`${this.#entry.name} session failed and will not restart${this.#lastFailure ? `: ${this.#lastFailure}` : "."}`,
				"crashed",
			);
		}
		if (this.#unrecoverable) {
			throw new ExternalAgentSessionError(
				this.#entry.id,
				`${this.#entry.name} session is unrecoverable${this.#lastFailure ? `: ${this.#lastFailure}` : "."}`,
				"crashed",
			);
		}
		this.#startPromise = this.#startInternal().finally(() => {
			this.#startPromise = undefined;
		});
		await this.#startPromise;
	}

	async #startInternal(): Promise<void> {
		if (this.#closed) {
			throw new ExternalAgentSessionError(this.#entry.id, `${this.#entry.name} session is closed.`, "closed");
		}
		this.#starting = true;
		const isRestart = this.#everStarted;
		// A prior dead child must not leak into this attempt.
		await this.#teardownChild({ closeSession: false });
		const policy = this.#options.restartPolicy ?? "resume";
		let resumeCandidate = !this.#everStarted
			? this.#options.resumeSessionId
			: policy === "fresh"
				? undefined
				: this.#sessionId;
		try {
			const plan = this.#pendingPlan ?? (await planExternalAgentLaunch(this.#options));
			this.#pendingPlan = undefined;
			if (this.#closed) {
				throw new ExternalAgentSessionError(
					this.#entry.id,
					`${this.#entry.name} session closed during startup.`,
					"closed",
				);
			}
			this.#stderr = "";
			const spawnFn = this.#options.spawnFn ?? spawn;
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
				this.#failed = true;
				this.#lastFailure = error instanceof Error ? error.message : String(error);
				throw this.#failureError(error, "startup");
			}
			this.#child = child;
			this.#everStarted = true;
			this.#failed = false;
			child.stderr?.on("data", chunk => {
				this.#stderr = `${this.#stderr}${String(chunk)}`.slice(-4000);
			});
			child.once("error", error => {
				if (child !== this.#child) return;
				this.#failed = true;
				this.#lastFailure = error.message;
			});
			child.once("exit", (code, signal) => {
				if (child !== this.#child || this.#closed) return;
				this.#failed = true;
				this.#lastFailure = `child exited with code ${code ?? "null"}${signal ? ` (signal ${signal})` : ""}`;
			});

			let connection: ClientSideConnection | undefined;
			let sessionId: string | undefined;
			let phase: ExternalAgentSessionFailure = "startup";
			let resumed = false;
			let authenticatedAuthMethod: AuthMethod | undefined;
			let responseConfigOptions: SessionConfigOption[] | undefined;
			try {
				connection = new ClientSideConnection(
					(conn): Client => ({
						requestPermission: async request => {
							const handler = this.#active?.onPermission ?? this.#options.onPermission;
							const decision = handler ? await handler(request) : "deny";
							// `always_allow` for an ACP request is scoped to this prompt's permission
							// request, not a launch consent grant; a separate audit line records it.
							if (decision === "always_allow") {
								authorizeExternalAgentLaunch(this.#options.settings, this.#entry.id, {
									decision: "allow_once",
									actor: this.#options.actor ?? "user",
								});
							}
							void conn;
							return permissionResponse(request.options, decision);
						},
						sessionUpdate: notification => {
							const active = this.#active;
							if (!active) return;
							if (this.#sessionId && notification.sessionId && notification.sessionId !== this.#sessionId) {
								return;
							}
							const update = notification.update;
							active.updates.push(update);
							if (
								update.sessionUpdate === "agent_message_chunk" &&
								update.content.type === "text" &&
								typeof update.content.text === "string"
							) {
								active.text += update.content.text;
							}
							active.onUpdate?.(update);
						},
					}),
					nodeStreams(child),
				);
				this.#connection = connection;
				const initialized: InitializeResponse = await connection.initialize({
					protocolVersion: PROTOCOL_VERSION,
					clientCapabilities: {},
					clientInfo: { ...CLIENT_INFO },
				});
				if (this.#closed) {
					throw new ExternalAgentSessionError(
						this.#entry.id,
						`${this.#entry.name} session closed during startup.`,
						"closed",
					);
				}

				const defaultConfig = externalAgentDefaultConfig(this.#options.settings, this.#entry.id);
				const negotiatedAuthMethod = selectExternalAgentAuthMethod(this.#entry, initialized.authMethods ?? [], {
					...(this.#options.authMethod ? { requested: this.#options.authMethod } : {}),
					...(defaultConfig.authMethod ? { defaultMethod: defaultConfig.authMethod } : {}),
				});
				const authRequested = Boolean(this.#options.authMethod?.trim() || defaultConfig.authMethod?.trim());
				const hasInjectedCredentials = Object.keys(plan.env).length > 0;
				if (negotiatedAuthMethod && (authRequested || hasInjectedCredentials)) {
					phase = "auth";
					await connection.authenticate({ methodId: negotiatedAuthMethod.id });
					authenticatedAuthMethod = negotiatedAuthMethod;
				}

				phase = "protocol";
				const cwd = plan.cwd;
				const loadSupported = supportsLoadSession(initialized.agentCapabilities);
				const createOrResume = async (): Promise<void> => {
					if (resumeCandidate) {
						if (!loadSupported) {
							if (policy === "fresh") {
								resumeCandidate = undefined;
							} else {
								throw new ExternalAgentSessionError(
									this.#entry.id,
									`${this.#entry.name} does not advertise session/load; cannot resume ACP session "${resumeCandidate}". Use restartPolicy "fresh" to start a new session.`,
									"protocol",
								);
							}
						} else {
							try {
								const loaded = await connection!.loadSession({
									sessionId: resumeCandidate,
									cwd,
									mcpServers: [],
								});
								sessionId = resumeCandidate;
								resumed = true;
								responseConfigOptions = loaded.configOptions ?? undefined;
								return;
							} catch (error) {
								if (error instanceof RequestError && error.code === -32000) throw error;
								if (policy === "fresh") {
									resumeCandidate = undefined;
								} else {
									throw error;
								}
							}
						}
					}
					let created: NewSessionResponse;
					try {
						created = await connection!.newSession({ cwd, mcpServers: [] });
					} catch (error) {
						if (
							!authenticatedAuthMethod &&
							negotiatedAuthMethod &&
							error instanceof RequestError &&
							error.code === -32000
						) {
							phase = "auth";
							await connection!.authenticate({ methodId: negotiatedAuthMethod.id });
							authenticatedAuthMethod = negotiatedAuthMethod;
							phase = "protocol";
							created = await connection!.newSession({ cwd, mcpServers: [] });
						} else {
							throw error;
						}
					}
					sessionId = created.sessionId;
					responseConfigOptions = created.configOptions ?? undefined;
				};
				try {
					await createOrResume();
				} catch (error) {
					if (
						!authenticatedAuthMethod &&
						negotiatedAuthMethod &&
						error instanceof RequestError &&
						error.code === -32000
					) {
						phase = "auth";
						await connection.authenticate({ methodId: negotiatedAuthMethod.id });
						authenticatedAuthMethod = negotiatedAuthMethod;
						phase = "protocol";
						await createOrResume();
					} else {
						throw error;
					}
				}
				if (!sessionId) {
					throw new ExternalAgentSessionError(
						this.#entry.id,
						`${this.#entry.name} ACP session negotiation returned no session id.`,
						"protocol",
					);
				}
				this.#sessionId = sessionId;
				this.#resumed = resumed;
				this.#authMethod = authenticatedAuthMethod?.id;
				this.#configOptions = responseConfigOptions;
				if (this.#closed) {
					throw new ExternalAgentSessionError(
						this.#entry.id,
						`${this.#entry.name} session closed during startup.`,
						"closed",
					);
				}
				await this.#applyModelSelection(this.#requestedModel);
			} catch (error) {
				this.#failed = true;
				this.#lastFailure = `${error instanceof Error ? error.message : String(error)}${this.#stderr.trim() ? `\n${this.#stderr.trim()}` : ""}`;
				if (isRestart && this.#sessionId) this.#unrecoverable = true;
				await this.#teardownChild({
					closeSession: Boolean(sessionId),
					...(connection ? { connection } : {}),
					...(child ? { child } : {}),
					...(sessionId ? { sessionId } : {}),
				});
				throw this.#failureError(error, phase);
			}
		} finally {
			this.#starting = false;
		}
	}

	async #applyModelSelection(
		requestedModel: string | undefined,
	): Promise<{ selected?: string; liveUpdated: boolean }> {
		const defaultConfig = externalAgentDefaultConfig(this.#options.settings, this.#entry.id);
		const selected = resolveExternalAgentModelSelection(this.#entry, requestedModel, defaultConfig.model);
		if (!selected) return { liveUpdated: false };
		this.#selectedModel = selected;
		const connection = this.#connection;
		const sessionId = this.#sessionId;
		if (!connection || !sessionId || !this.#configOptions) return { selected, liveUpdated: false };
		const modelOption = this.#configOptions.find(
			option => option.type === "select" && (option.id === "model" || option.category === "model"),
		);
		if (!modelOption || modelOption.type !== "select") return { selected, liveUpdated: false };
		const value = matchModelOptionValue(selected, modelOption.options);
		if (!value) return { selected, liveUpdated: false };
		const updated = await connection.setSessionConfigOption({
			sessionId,
			configId: modelOption.id,
			value,
		});
		if (updated.configOptions) this.#configOptions = updated.configOptions;
		return { selected, liveUpdated: true };
	}

	async #runPrompt(prompt: string, options: ExternalAgentPromptOptions): Promise<ExternalAgentPromptResult> {
		await this.#ensureStarted();
		const connection = this.#connection;
		const sessionId = this.#sessionId;
		if (!connection || !sessionId) {
			throw new ExternalAgentSessionError(
				this.#entry.id,
				`${this.#entry.name} ACP session is not available.`,
				"startup",
			);
		}
		if (options.model !== undefined) {
			try {
				await this.#applyModelSelection(options.model);
			} catch (error) {
				throw this.#failureError(error, "protocol");
			}
		}
		const startedAt = Date.now();
		const updates: SessionUpdate[] = [];
		const active: ActivePrompt = {
			...(options.onPermission ? { onPermission: options.onPermission } : {}),
			...(options.onUpdate ? { onUpdate: options.onUpdate } : {}),
			updates,
			text: "",
			cancelRequested: false,
			done: Promise.withResolvers<void>(),
			...(options.signal ? { signal: options.signal } : {}),
		};
		this.#active = active;
		this.#promptActive = true;
		const onAbort = () => this.#requestCancel(active);
		if (options.signal) {
			if (options.signal.aborted) onAbort();
			else options.signal.addEventListener("abort", onAbort, { once: true });
			active.abortListener = onAbort;
		}
		try {
			const response = await connection.prompt({
				sessionId,
				prompt: [{ type: "text", text: prompt }],
			});
			const maxChars = options.maxOutputChars ?? this.#options.maxOutputChars ?? 200_000;
			const text = active.text.length > maxChars ? `${active.text.slice(0, maxChars)}\n…` : active.text;
			return {
				agentId: this.#entry.id,
				sessionId,
				...(this.#authMethod ? { authMethod: this.#authMethod } : {}),
				...(this.#selectedModel ? { model: this.#selectedModel } : {}),
				text,
				stopReason: response.stopReason,
				updates,
				...(response.usage ? { usage: response.usage } : {}),
				resumed: this.#resumed,
				durationMs: Date.now() - startedAt,
			};
		} catch (error) {
			if (active.cancelRequested || (error instanceof RequestError && error.code === -32800)) {
				if (!this.isAlive && this.#sessionId) this.#failed = true;
				const detail = this.#stderr.trim() ? `\n${this.#stderr.trim()}` : "";
				throw this.#failureError(
					new ExternalAgentSessionError(
						this.#entry.id,
						`${this.#entry.name} prompt was cancelled.${detail}`,
						"cancelled",
						{ cause: error },
					),
					"cancelled",
				);
			}
			if (!this.isAlive) {
				this.#failed = true;
				const detail = this.#stderr.trim() ? `\n${this.#stderr.trim()}` : "";
				throw this.#failureError(
					new ExternalAgentSessionError(
						this.#entry.id,
						`${this.#entry.name} ACP run failed: child process exited unexpectedly${this.#childExitDetail()}${detail}`,
						"crashed",
						{ cause: error },
					),
					"crashed",
				);
			}
			throw this.#failureError(error, "protocol");
		} finally {
			clearTimeout(active.cancelTimer);
			if (active.signal && active.abortListener) active.signal.removeEventListener("abort", active.abortListener);
			if (this.#active === active) this.#active = undefined;
			this.#promptActive = false;
			active.done.resolve();
		}
	}

	#requestCancel(active: ActivePrompt): void {
		if (active.cancelRequested) return;
		active.cancelRequested = true;
		const connection = this.#connection;
		const sessionId = this.#sessionId;
		if (connection && sessionId) {
			void connection.cancel({ sessionId }).catch(() => {});
		}
		const grace = Math.max(1, this.#options.cancelGraceMs ?? DEFAULT_CANCEL_GRACE_MS);
		active.cancelTimer = setTimeout(() => {
			if (this.#active !== active) return;
			this.#failed = true;
			this.#lastFailure = "prompt cancellation timed out; ACP child was shut down";
			void this.#teardownChild({ closeSession: false }).catch(() => {});
		}, grace);
		active.cancelTimer.unref?.();
	}

	async #teardownChild(
		options: {
			closeSession?: boolean;
			connection?: ClientSideConnection;
			child?: ChildProcess;
			sessionId?: string;
			graceMs?: number;
		} = {},
	): Promise<void> {
		const connection = options.connection ?? this.#connection;
		const child = options.child ?? this.#child;
		const sessionId = options.sessionId ?? this.#sessionId;
		const graceMs = options.graceMs ?? this.#options.closeGraceMs ?? DEFAULT_CLOSE_GRACE_MS;
		if (options.closeSession && connection && sessionId && child && isChildRunning(child)) {
			await withTimeout(
				connection.closeSession({ sessionId }).catch(() => undefined),
				graceMs,
			);
		}
		if (this.#connection === connection) this.#connection = undefined;
		if (this.#child === child) this.#child = undefined;
		if (!child) return;
		if (isChildRunning(child)) {
			try {
				child.kill();
			} catch {}
			if (!(await asyncWaitForExit(child, graceMs))) {
				try {
					child.kill("SIGKILL");
				} catch {}
				await asyncWaitForExit(child, 500);
			}
		}
		try {
			child.stdin?.destroy();
		} catch {}
		try {
			child.stdout?.destroy();
		} catch {}
		try {
			child.stderr?.destroy();
		} catch {}
	}
}
