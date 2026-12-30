/** @jsxImportSource @linxiraos/pi-tui */
/**
 * The async-activity fold: background job and subagent reports that arrive
 * while a direct answer is pinned (or the reader scrolled the transcript up)
 * collapse under one `zeta.notice.async` tool row instead of stacking their
 * own transcript blocks. Expanding it brings the intact report blocks back
 * (they are stowed, not rewritten); the terminal look is the existing
 * presented-row painter (`src/ui/styles/figures/presented.ts`).
 */
import { type JSXNode, type Signal } from "@linxiraos/pi-tui";
import { sanitizeText } from "@linxiraos/pi-utils";
import type { AgentMessage } from "@linxiraos/pi-agent-core";
import { isRecord } from "@linxiraos/pi-utils";
import { ASYNC_RESULT_MESSAGE_TYPE } from "../../session/async-job-delivery";
import { ASYNC_NOTIFY_MESSAGE_TYPE } from "../../session/transcript/messages";
import { previewLine, TRUNCATE_LENGTHS } from "../../utils/render-utils";
import "../styles/figures/presented";

/** The controller-facing state of one async-activity fold. */
export interface AsyncActivityFoldModel {
	/** Folded: the grouped report blocks are stowed (hidden until expanded). */
	readonly folded: Signal<boolean>;
	/** Reports grouped so far. */
	readonly count: Signal<number>;
	/** One-line summary of the newest report. */
	readonly latest: Signal<string | undefined>;
	/** A toggle on the header asks the transcript to stow or show the grouped blocks. */
	onToggle(folded: boolean): void;
}

/** Whether `message` is one of the background reports async activity grouping collects. */
export function isAsyncActivityMessage(
	message: AgentMessage,
): message is Extract<AgentMessage, { role: "custom" | "hookMessage" }> {
	if (message.role !== "custom" && message.role !== "hookMessage") return false;
	return message.customType === ASYNC_RESULT_MESSAGE_TYPE || message.customType === ASYNC_NOTIFY_MESSAGE_TYPE;
}

/** One line for the fold header and the answer pin's unread affordance. */
export function asyncActivityLabel(message: AgentMessage): string {
	if (message.role !== "custom" && message.role !== "hookMessage") return "Background update";
	const details = isRecord(message.details) ? message.details : {};
	if (message.customType === ASYNC_RESULT_MESSAGE_TYPE) {
		const jobs = Array.isArray(details.jobs) ? details.jobs.filter(isRecord) : [details];
		if (jobs.length > 1) return `${jobs.length} background jobs finished`;
		const job = jobs[0] ?? {};
		const status = typeof job.status === "string" ? job.status : "completed";
		const kind = typeof job.type === "string" ? job.type : "job";
		const rawName =
			typeof job.label === "string" && job.label.trim()
				? job.label
				: typeof job.jobId === "string" && job.jobId.trim()
					? job.jobId
					: kind;
		const verb = status === "failed" ? "failed" : status === "cancelled" ? "cancelled" : "completed";
		return `Background ${kind} ${previewLine(sanitizeText(rawName), TRUNCATE_LENGTHS.TITLE)} ${verb}`;
	}
	if (message.customType === ASYNC_NOTIFY_MESSAGE_TYPE) {
		const reports = Array.isArray(details.reports) ? details.reports.filter(isRecord) : [];
		if (reports.length > 1) return `${reports.length} background outputs`;
		const report = reports[0];
		const type = report?.type === "service" ? "Supervised process output" : "Background job output";
		const id = typeof report?.id === "string" ? previewLine(sanitizeText(report.id), TRUNCATE_LENGTHS.SHORT) : "";
		return id ? `${type} ${id}` : type;
	}
	return "Background update";
}

/** The fold header row: the existing `zeta.notice.async` compact look with live count and latest report. */
export function AsyncActivityFoldBlock(props: { readonly model: AsyncActivityFoldModel }): JSXNode {
	const { model } = props;
	const label = (): string => (model.count() === 1 ? "1 background update" : `${model.count()} background updates`);
	const detail = (): string | undefined => model.latest();
	return (
		<tool
			name="updates"
			role="zeta.notice.async"
			title={label}
			target={detail}
			status="done"
			frame="inline"
			collapsible
			collapsed={() => model.folded()}
			preview="none"
			onToggle={collapsed => model.onToggle(collapsed)}
			term={() => {
				const head = label();
				const latest = detail();
				return {
					summary: [{ t: head, s: "toolTitle strong" }, ...(latest ? [{ t: ` ${latest}`, s: "muted" }] : [])],
				};
			}}
		/>
	);
}
