/**
 * Terminal look of the waiting sequence (`col` `zeta.waiting`): the activity
 * row when a yielded run waits on background jobs. Tern draws the native
 * child tree; a text terminal gets the same two-line-minimum sequence:
 *
 *   ⎋ Waiting for background job <id>                <project>
 *   └─ ⟳ Running <description> ▸ <artifact>
 *   … Show all (N)                                       [when collapsed]
 */
import type { UiNode } from "@linxiraos/pi-tui";
import { type Block, defineRolePainter, type PaintContext, roleOf } from "@linxiraos/pi-tui/term/paint";
import { truncate, visibleWidth } from "@linxiraos/pi-tui/text/width";

function paintWaiting(node: UiNode, cx: PaintContext): Block {
	const props = node.props();
	const expanded = props.expanded === true;
	const project = typeof props.project === "string" && props.project.length > 0 ? props.project : undefined;
	const items = node.children().filter(child => roleOf(child) === "zeta.waiting.item");
	const primary = items[0];
	const itemProps = primary?.props();
	const jobId =
		(typeof props.jobId === "string" && props.jobId) ||
		(typeof itemProps?.jobId === "string" && itemProps.jobId) ||
		"…";
	const desc =
		(typeof itemProps?.description === "string" && itemProps.description) ||
		(typeof props.description === "string" && props.description) ||
		"background work";
	const artifact =
		(typeof itemProps?.artifact === "string" && itemProps.artifact) ||
		(typeof props.artifact === "string" && props.artifact);
	const headerText = `⎋ Waiting for background job ${jobId}`;
	const projectText = project ? truncate(project, Math.max(8, Math.floor(cx.width * 0.4))) : "";
	const drawableHeader = projectText
		? truncate(headerText, Math.max(10, cx.width - visibleWidth(projectText) - 1))
		: truncate(headerText, cx.width);
	const gap = Math.max(1, cx.width - visibleWidth(drawableHeader) - visibleWidth(projectText));
	const header = projectText ? `${drawableHeader}${" ".repeat(gap)}${projectText}` : drawableHeader;
	const rows: string[] = [header];
	const visible = expanded ? items : items.slice(0, 1);
	for (const item of visible) {
		const current = item.props();
		const itemDescription =
			typeof current.description === "string" && current.description ? current.description : desc;
		const itemArtifact = typeof current.artifact === "string" && current.artifact ? current.artifact : artifact;
		rows.push(truncate(`└─ ⟳ Running ${itemDescription}${itemArtifact ? ` ▸ ${itemArtifact}` : ""}`, cx.width));
	}
	if (items.length === 0) {
		rows.push(truncate(`└─ ⟳ Running ${desc}${artifact ? ` ▸ ${artifact}` : ""}`, cx.width));
	}
	if (items.length > 1) rows.push(truncate(expanded ? "   Show less" : `   … Show all (${items.length})`, cx.width));
	return { rows };
}

defineRolePainter("col", "zeta.waiting", paintWaiting);
