import type { AgentTool, AgentToolContext, AgentToolResult } from "@linxiraos/pi-agent-core";
import { prompt } from "@linxiraos/pi-utils";
import { type } from "@linxiraos/zeta-schema";
import {
	callerFromAgent,
	type DelegateTaskRequest,
	MainDelegationService,
	type ResolvedMainTarget,
} from "../main-delegation/runtime";
import { formatResultEnvelope, type MainDelegationResultEnvelope } from "../main-delegation/types";
import delegateMainDescription from "../prompts/tools/delegate-main.md" with { type: "text" };
import type { ToolSession } from "./registry";
import { ToolError } from "./tool-errors";

const delegateMainSchema = type({
	target: type("string > 0").describe(
		"exact main peer: agent id, live session id, or workspace-qualified main address (<workspace>/<agentId>)",
	),
	task: type("string > 0").describe("self-contained bounded task for the target main agent"),
	"mode?": type('"sync" | "async"').describe(
		"sync (default) waits for the correlated result; async returns an assignment/job id immediately and completes through AsyncJobManager",
	),
	"timeoutMs?": type("number >= 1000").describe(
		"maximum wait for the correlated result in milliseconds; default 300000, max 3600000",
	),
	"outputSchema?": type("object").describe(
		"optional JSON schema; the target is asked to end with a fenced ```json block matching it",
	),
	"label?": type("string > 0").describe("short label for the async job row"),
});

export type DelegateMainParams = typeof delegateMainSchema.infer;

export interface DelegateMainToolDetails {
	op: "delegate_main";
	mode: "sync" | "async";
	assignmentId: string;
	jobId?: string;
	target: {
		agentId: string;
		key: string;
		address?: string;
		local: boolean;
	};
	envelope?: MainDelegationResultEnvelope;
}

function targetDetails(target: ResolvedMainTarget): DelegateMainToolDetails["target"] {
	return {
		agentId: target.agentId,
		key: target.key,
		...(target.address ? { address: target.address } : {}),
		local: target.local,
	};
}

/**
 * `delegate_main` — bounded task assignment from a main coordinator to one
 * exact live main peer. The correlated result is returned in sync mode or
 * delivered through the existing AsyncJobManager path in async mode; ordinary
 * target conversation never reports back, and no authority is transferred.
 */
export class DelegateMainTool implements AgentTool<typeof delegateMainSchema, DelegateMainToolDetails> {
	readonly name = "delegate_main";
	readonly approval = "exec" as const;
	readonly label = "Delegate Main";
	readonly summary = "Delegate a bounded task to another main agent and correlate its result";
	readonly description = prompt.render(delegateMainDescription);
	readonly parameters = delegateMainSchema;
	readonly strict = true;
	readonly loadMode = "discoverable";
	readonly interruptible = true;

	constructor(
		private readonly session: ToolSession,
		private readonly service?: MainDelegationService,
	) {}

	async execute(
		toolCallId: string,
		params: DelegateMainParams,
		signal?: AbortSignal,
		_onUpdate?: unknown,
		_context?: AgentToolContext,
	): Promise<AgentToolResult<DelegateMainToolDetails>> {
		const session = this.session;
		if ((session.taskDepth ?? 0) > 0) {
			throw new ToolError("delegate_main is only available to a main coordinator session.");
		}
		const caller = callerFromAgent(session.getAgentId?.(), session.getSessionId?.());
		const service = this.service ?? MainDelegationService.global();
		const mode = params.mode ?? "sync";
		const request: DelegateTaskRequest = {
			caller,
			target: params.target,
			task: params.task,
			mode,
			...(params.timeoutMs !== undefined ? { timeoutMs: params.timeoutMs } : {}),
			...(params.outputSchema !== undefined ? { outputSchema: params.outputSchema } : {}),
			...(signal ? { signal } : {}),
			...(params.label ? { label: params.label } : {}),
			toolCallId,
			...(mode === "async" && session.asyncJobManager ? { jobManager: session.asyncJobManager } : {}),
		};
		const result = await service.delegateTask(request);
		if (result.mode === "async") {
			return {
				content: [
					{
						type: "text",
						text:
							`Delegated to ${result.target.key} (assignment ${result.assignmentId}, job ${result.jobId}). ` +
							"The result will arrive through the async job completion path.",
					},
				],
				details: {
					op: "delegate_main",
					mode: "async",
					assignmentId: result.assignmentId,
					jobId: result.jobId,
					target: targetDetails(result.target),
				},
			};
		}
		const envelope = result.envelope;
		const text = formatResultEnvelope(envelope);
		return {
			content: [{ type: "text", text }],
			details: {
				op: "delegate_main",
				mode: "sync",
				assignmentId: envelope.assignmentId,
				target: targetDetails(result.target),
				envelope,
			},
			...(envelope.status === "completed" ? {} : { isError: true }),
		};
	}
}
