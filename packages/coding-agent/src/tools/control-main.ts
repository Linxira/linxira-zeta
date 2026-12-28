import type { AgentTool, AgentToolContext, AgentToolResult } from "@linxiraos/pi-agent-core";
import { prompt } from "@linxiraos/pi-utils";
import { type } from "@linxiraos/zeta-schema";
import {
	appendMainControlAudit,
	callerFromAgent,
	MainDelegationService,
	type ResolvedMainTarget,
} from "../main-delegation/runtime";
import {
	type ControlMainResult,
	type MainAssignmentStatus,
	type MainControlCommand,
	type MainDelegationResultEnvelope,
} from "../main-delegation/types";
import controlMainDescription from "../prompts/tools/control-main.md" with { type: "text" };
import type { ToolSession } from "./registry";
import { ToolAbortError, ToolError } from "./tool-errors";

/** How long the explicit permission prompt may wait before it counts as a denial. */
const CONTROL_PERMISSION_TIMEOUT_MS = 120_000;

const controlMainSchema = type({
	target: type("string > 0").describe(
		"exact main peer: agent id, live session id, or workspace-qualified main address (<workspace>/<agentId>)",
	),
	command: type('"mode.enter:vibe" | "mode.enter:team" | "mode.exit"').describe(
		"allowlisted controlled mode command applied by the target through its own mode controller",
	),
	"reason?": type("string > 0").describe("optional short reason shown in the user approval prompt"),
	"timeoutMs?": type("number >= 1000").describe(
		"maximum wait for the target's local execution/ack in milliseconds; default 30000",
	),
});

export type ControlMainParams = typeof controlMainSchema.infer;

export interface ControlMainToolDetails {
	op: "control_main";
	command: MainControlCommand;
	assignmentId?: string;
	target: {
		agentId: string;
		key: string;
		address?: string;
		local: boolean;
	};
	status: MainAssignmentStatus | "denied";
	result?: ControlMainResult;
	envelope?: MainDelegationResultEnvelope;
	error?: string;
}

function targetDetails(target: ResolvedMainTarget): ControlMainToolDetails["target"] {
	return {
		agentId: target.agentId,
		key: target.key,
		...(target.address ? { address: target.address } : {}),
		local: target.local,
	};
}

interface ControlPermissionInput {
	session: ToolSession;
	callerAgentId: string;
	callerSessionId?: string;
	callerCwd: string;
	target: ResolvedMainTarget;
	command: MainControlCommand;
	reason?: string;
}

/** Explicit per-call user confirmation; never inferred from text or an assignment body. */
async function requireControlPermission(
	input: ControlPermissionInput,
	context: AgentToolContext | undefined,
	signal: AbortSignal | undefined,
): Promise<"allow-once" | "deny" | "no-ui" | "timeout"> {
	const ui = context?.ui;
	if (!ui || context?.hasUI === false || !input.session.hasUI) return "no-ui";
	const origin = `${input.callerAgentId}${input.callerSessionId ? ` (session ${input.callerSessionId})` : ""} at ${input.callerCwd}`;
	const full = [
		"Controlled mode command",
		"",
		`From: ${origin}`,
		`To: ${input.target.key}${input.target.address && input.target.address !== input.target.key ? ` (${input.target.address})` : ""}`,
		`Command: ${input.command}`,
		...(input.reason ? [`Reason: ${input.reason}`] : []),
		"",
		"The target applies this through its own mode controller and may refuse conflicts or busy state.",
		"This approval covers only this one command; no other authority is transferred.",
	].join("\n");
	const timeoutController = new AbortController();
	const timeoutTimer = setTimeout(() => timeoutController.abort(), CONTROL_PERMISSION_TIMEOUT_MS);
	const approvalSignal = signal ? AbortSignal.any([signal, timeoutController.signal]) : timeoutController.signal;
	const race = Promise.withResolvers<string | undefined>();
	const abortListener = (): void => race.resolve(undefined);
	signal?.addEventListener("abort", abortListener, { once: true });
	const fallbackTimer = setTimeout(() => race.resolve(undefined), CONTROL_PERMISSION_TIMEOUT_MS);
	let dialog: Promise<string | undefined>;
	try {
		dialog = ui.select(full, ["Allow once", "Deny"], {
			signal: approvalSignal,
			timeout: Math.round(CONTROL_PERMISSION_TIMEOUT_MS / 1000),
		});
	} catch {
		clearTimeout(timeoutTimer);
		clearTimeout(fallbackTimer);
		signal?.removeEventListener("abort", abortListener);
		return "timeout";
	}
	dialog.catch(() => undefined);
	let choice: string | undefined;
	try {
		choice = await Promise.race([dialog, race.promise]);
	} finally {
		clearTimeout(timeoutTimer);
		clearTimeout(fallbackTimer);
		signal?.removeEventListener("abort", abortListener);
	}
	if (signal?.aborted) throw new ToolAbortError();
	if (choice === "Allow once") return "allow-once";
	if (choice === "Deny") return "deny";
	return "timeout";
}

/**
 * `control_main` — execute one allowlisted mode command on another main only
 * after explicit per-call user approval. The target applies it through its own
 * mode controller, checks its own conflicts, and records an audit entry; the
 * ordinary `mode` tool restrictions stay intact.
 */
export class ControlMainTool implements AgentTool<typeof controlMainSchema, ControlMainToolDetails> {
	readonly name = "control_main";
	/** The explicit per-call user gate below is the permission; see ask_session's rationale. */
	readonly approval = { tier: "exec", policy: "allow" } as const;
	readonly label = "Control Main";
	readonly summary = "Run one user-approved mode command on another main agent";
	readonly description = prompt.render(controlMainDescription);
	readonly parameters = controlMainSchema;
	readonly strict = true;
	readonly loadMode = "discoverable";
	readonly interruptible = true;

	constructor(
		private readonly session: ToolSession,
		private readonly service?: MainDelegationService,
	) {}

	async execute(
		_toolCallId: string,
		params: ControlMainParams,
		signal?: AbortSignal,
		_onUpdate?: unknown,
		context?: AgentToolContext,
	): Promise<AgentToolResult<ControlMainToolDetails>> {
		const session = this.session;
		if ((session.taskDepth ?? 0) > 0) {
			throw new ToolError("control_main is only available to a main coordinator session.");
		}
		const caller = callerFromAgent(session.getAgentId?.(), session.getSessionId?.());
		const service = this.service ?? MainDelegationService.global();
		const target = await service.resolveTarget(params.target, caller, "control_main");
		const targetRef = {
			agentId: target.agentId,
			...(target.sessionId ? { sessionId: target.sessionId } : {}),
			...(target.workspaceId ? { workspaceId: target.workspaceId } : {}),
			...(target.address ? { address: target.address } : {}),
		};
		const actorRef = {
			agentId: caller.agentId,
			...(caller.sessionId ? { sessionId: caller.sessionId } : {}),
			...(caller.workspaceId ? { workspaceId: caller.workspaceId } : {}),
		};
		const decision = await requireControlPermission(
			{
				session,
				callerAgentId: caller.agentId,
				...(caller.sessionId ? { callerSessionId: caller.sessionId } : {}),
				callerCwd: session.cwd,
				target,
				command: params.command,
				...(params.reason ? { reason: params.reason } : {}),
			},
			context,
			signal,
		);
		if (decision !== "allow-once") {
			appendMainControlAudit(session.sessionManager, {
				timestamp: new Date().toISOString(),
				phase: "decision",
				actor: actorRef,
				target: targetRef,
				command: params.command,
				decision,
			});
			if (decision === "no-ui") {
				throw new ToolError(
					"control_main requires an explicit interactive user approval prompt, and this session has no UI. No command was sent.",
				);
			}
			if (decision === "deny") {
				throw new ToolError("control_main denied by user; no command was sent.");
			}
			throw new ToolError("control_main permission was not answered; no command was sent.");
		}
		appendMainControlAudit(session.sessionManager, {
			timestamp: new Date().toISOString(),
			phase: "decision",
			actor: actorRef,
			target: targetRef,
			command: params.command,
			decision,
		});
		const outcome = await service.runControl({
			caller,
			target: params.target,
			command: params.command,
			...(params.timeoutMs !== undefined ? { timeoutMs: params.timeoutMs } : {}),
			...(signal ? { signal } : {}),
		});
		const envelope = outcome.envelope;
		const control: ControlMainResult =
			envelope.control ??
			({
				ok: false,
				command: params.command,
				code: "failed",
				message: envelope.error ?? `Control command did not complete (${envelope.status}).`,
			} satisfies ControlMainResult);
		appendMainControlAudit(session.sessionManager, {
			timestamp: new Date().toISOString(),
			phase: "result",
			actor: actorRef,
			target: targetRef,
			command: params.command,
			assignmentId: envelope.assignmentId,
			result: control,
			...(control.ok ? {} : { error: control.message }),
		});
		const details: ControlMainToolDetails = {
			op: "control_main",
			command: params.command,
			assignmentId: envelope.assignmentId,
			target: targetDetails(outcome.target),
			status: control.ok ? "completed" : envelope.status === "completed" ? "failed" : envelope.status,
			result: control,
			envelope,
		};
		if (control.ok) {
			return {
				content: [
					{
						type: "text",
						text: `Control command ${params.command} applied to ${outcome.target.key}: ${control.message}`,
					},
				],
				details,
			};
		}
		return {
			content: [
				{
					type: "text",
					text: `Control command ${params.command} on ${outcome.target.key} failed (${control.code}): ${control.message}`,
				},
			],
			details,
			isError: true,
		};
	}
}
