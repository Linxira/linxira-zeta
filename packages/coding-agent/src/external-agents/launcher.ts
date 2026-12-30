/**
 * Explicit external-agent launcher (ADR-0214). One-shot `task` dispatch is a
 * thin wrapper over the host-owned persistent {@link ExternalAgentSession}, so
 * launch planning, consent, private env, auth negotiation, and ACP session
 * lifecycle stay in one place. It never invokes `npx`, never forwards
 * `process.env`, and never sets `clientCapabilities` fs/terminal flags.
 */
import type { spawn } from "node:child_process";
import type { PromptResponse, RequestPermissionRequest, SessionUpdate } from "@linxiraos/pi-utils/acp/protocol";
import { externalAgentIdFromSelector, getExternalAgentEntry } from "./catalog";
import type { ExternalAgentConsentDecision } from "./consent";
import {
	ExternalAgentLaunchError,
	ExternalAgentSession,
	type ExternalAgentLaunchOptions,
	ExternalAgentUnavailableError,
} from "./session";

export {
	ExternalAgentLaunchError,
	ExternalAgentSession,
	ExternalAgentSessionError,
	ExternalAgentUnavailableError,
	planExternalAgentLaunch,
	resolveExternalAgentModelSelection,
	selectExternalAgentAuthMethod,
	type ExternalAgentLaunchOptions,
	type ExternalAgentLaunchPlan,
	type ExternalAgentPromptOptions,
	type ExternalAgentPromptResult,
	type ExternalAgentRestartPolicy,
	type ExternalAgentSessionFailure,
	type ExternalAgentSessionInfo,
	type ExternalAgentSessionOptions,
	type ExternalAgentSessionState,
} from "./session";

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
 * Run one external ACP agent prompt over stdio. The session manager performs
 * the ACP handshake (`initialize` with empty client capabilities, negotiated
 * auth, `session/new`), applies a supported model config when requested, and
 * streams the final assistant text back through the caller's tool/Team result
 * contract. The child and ACP session are always closed before returning.
 */
export async function runExternalAgentPrompt(
	options: RunExternalAgentPromptOptions,
): Promise<RunExternalAgentPromptResult> {
	if (options.signal?.aborted) {
		const entry =
			getExternalAgentEntry(options.agentId) ??
			getExternalAgentEntry(externalAgentIdFromSelector(options.agentId) ?? "");
		if (!entry)
			throw new ExternalAgentUnavailableError(options.agentId, `Unknown external agent "${options.agentId}".`);
		throw new ExternalAgentLaunchError(entry.id, `${entry.name} launch was aborted before start.`);
	}
	const session = new ExternalAgentSession({
		settings: options.settings,
		agentId: options.agentId,
		...(options.cwd !== undefined ? { cwd: options.cwd } : {}),
		...(options.consent !== undefined ? { consent: options.consent } : {}),
		...(options.actor !== undefined ? { actor: options.actor } : {}),
		...(options.broker !== undefined ? { broker: options.broker } : {}),
		...(options.authStorage !== undefined ? { authStorage: options.authStorage } : {}),
		...(options.gateway !== undefined ? { gateway: options.gateway } : {}),
		...(options.command !== undefined ? { command: options.command } : {}),
		...(options.args !== undefined ? { args: options.args } : {}),
		...(options.detection !== undefined ? { detection: options.detection } : {}),
		...(options.envRefs !== undefined ? { envRefs: options.envRefs } : {}),
		...(options.model !== undefined ? { model: options.model } : {}),
		...(options.authMethod !== undefined ? { authMethod: options.authMethod } : {}),
		...(options.spawnFn !== undefined ? { spawnFn: options.spawnFn } : {}),
		...(options.onUpdate !== undefined ? { onUpdate: options.onUpdate } : {}),
		...(options.maxOutputChars !== undefined ? { maxOutputChars: options.maxOutputChars } : {}),
		...(options.onPermission !== undefined ? { onPermission: options.onPermission } : {}),
		restartPolicy: "fail",
	});
	try {
		const result = await session.prompt(options.prompt, {
			...(options.signal !== undefined ? { signal: options.signal } : {}),
			...(options.onUpdate !== undefined ? { onUpdate: options.onUpdate } : {}),
			...(options.onPermission !== undefined ? { onPermission: options.onPermission } : {}),
			...(options.maxOutputChars !== undefined ? { maxOutputChars: options.maxOutputChars } : {}),
		});
		return {
			agentId: result.agentId,
			sessionId: result.sessionId,
			...(result.authMethod !== undefined ? { authMethod: result.authMethod } : {}),
			...(result.model !== undefined ? { model: result.model } : {}),
			text: result.text,
			stopReason: result.stopReason,
			updates: result.updates,
		};
	} finally {
		await session.close().catch(() => {});
	}
}
