/**
 * Task/Team closed-loop adapter for external ACP agents (ADR-0214). A task
 * item whose agent selector names an external catalog entry is resolved by
 * the same preflight and run through the same StructuredSubagentResult shape
 * as an internal child, while launch stays explicit and consent-gated.
 */
import type { SingleResult } from "../task/task-details";
import type { StructuredSubagentRequest, StructuredSubagentResult } from "../task/structured-subagent";
import { externalAgentIdFromSelector, getExternalAgentEntry } from "./catalog";
import { runExternalAgentPrompt, type RunExternalAgentPromptOptions } from "./launcher";

function externalPrompt(request: StructuredSubagentRequest): string {
	const parts: string[] = [];
	if (request.context?.trim()) parts.push(request.context.trim());
	if (request.steps?.length) parts.push(request.steps.join("\n\n"));
	else parts.push(request.assignment);
	return parts.filter(Boolean).join("\n\n");
}

/** Launch/detection overrides passed through for host wiring and deterministic tests. */
export type ExternalStructuredSubagentOptions = Omit<
	RunExternalAgentPromptOptions,
	"settings" | "agentId" | "prompt" | "cwd" | "actor" | "model" | "signal"
>;

/**
 * Run one external agent prompt and return the same `StructuredSubagentResult`
 * contract the task/Team closed loop uses for internal children. Consent and
 * credential resolution happen in `planExternalAgentLaunch`; nothing here
 * forwards ambient environment or bypasses the broker.
 */
export async function runExternalStructuredSubagent(
	request: StructuredSubagentRequest,
	agentId: string,
	options: ExternalStructuredSubagentOptions = {},
): Promise<StructuredSubagentResult> {
	const normalizedId = externalAgentIdFromSelector(agentId);
	const entry = normalizedId ? getExternalAgentEntry(normalizedId) : undefined;
	if (!entry) throw new Error(`Unknown external agent "${agentId}".`);
	const startedAt = Date.now();
	const model = request.perCallModel ?? (typeof request.model === "string" ? request.model : request.model?.[0]);
	const response = await runExternalAgentPrompt({
		...options,
		settings: request.session.settings,
		agentId: entry.id,
		prompt: externalPrompt(request),
		cwd: request.session.cwd,
		actor: "agent",
		...(model ? { model } : {}),
		...(request.signal ? { signal: request.signal } : {}),
	});
	const durationMs = Date.now() - startedAt;
	const id = request.identity?.id ?? `external-${entry.id}`;
	const exitCode = response.stopReason === "cancelled" ? 1 : 0;
	const result: SingleResult = {
		index: request.index ?? 0,
		id,
		agent: entry.id,
		agentSource: "bundled",
		task: request.assignment,
		assignment: request.assignment,
		...(request.identity?.label ? { description: request.identity.label } : {}),
		exitCode,
		output: response.text,
		stderr: "",
		truncated: false,
		durationMs,
		tokens: 0,
		requests: 1,
		...(model ? { modelOverride: model } : {}),
		...(response.model ? { resolvedModel: response.model } : {}),
		...(response.authMethod ? { resolvedModelRoute: `external:${entry.id}:${response.authMethod}` } : {}),
		...(response.stopReason === "cancelled" ? { aborted: true } : {}),
	};
	const agent = {
		name: entry.id,
		displayName: entry.name,
		description: entry.description,
		systemPrompt: "",
		source: "bundled" as const,
		blocking: true,
	};
	const policy: StructuredSubagentResult["policy"] = {
		discovery: { agents: [agent], projectAgentsDir: null },
		agentName: entry.id,
		agent,
		effectiveAgent: agent,
		structured: false,
		schema: { schema: undefined, source: "none", mode: "permissive", outputSchemaOverridesAgent: false },
		planMode: false,
		isIsolated: false,
		mergeMode: "branch",
		applyChanges: false,
		enableLsp: false,
		enableIrc: false,
	};
	return {
		result,
		policy,
		mergeSummary: "",
		changesApplied: null,
		mergeFailed: false,
		artifactsDir: request.session.getArtifactsDir?.() ?? "",
		temporaryArtifacts: false,
	};
}

/** True when a task selector names an external catalog agent (`codex` or `external:codex`). */
export function isExternalSubagentSelector(selector: string | undefined): boolean {
	return externalAgentIdFromSelector(selector) !== undefined;
}
