/**
 * Terminal look of the pinned answer (`card` `zeta.answer.pin`, `row`
 * `zeta.answer.pin.compact`): a blank row, then the format tag, title, status
 * (a spinner while it streams, a check when complete), question, a short
 * Markdown preview or HTML note, the source/url/size meta line, any unread
 * async-update badge, and a hint row of the card's actions with click hits.
 * A folded card or a terminal narrower than {@link ANSWER_PIN_COMPACT_COLUMNS}
 * draws the one-line compact pin instead.
 */
import type { UiNode } from "@linxiraos/pi-tui";
import { type Block, defineRolePainter, EMPTY_BLOCK, type PaintContext } from "@linxiraos/pi-tui/term/paint";
import type { Theme } from "@linxiraos/pi-tui/theme/contract";
import { replaceTabs, truncate, visibleWidth, wrap } from "@linxiraos/pi-tui/text/width";
import { formatBytes } from "@linxiraos/pi-utils";
import { sanitizeDisplayLine, sanitizeDisplayText } from "../../../extensibility/inventory/display-text";
import {
	ANSWER_PIN_COMPACT_COLUMNS,
	type AnswerPinEntry,
	type AnswerPinModel,
	answerPinTitle,
	answerPinUpdates,
} from "../../dock/answer-pin";
import { terminalPaddingX } from "../terminal-padding";
import { activityFrame, hintHits, layoutHintSegments, type HintSegment, termOf } from "../panels/common";

function formatBadge(theme: Theme, format: AnswerPinEntry["artifact"]["format"]): string {
	return format === "html" ? theme.fg("accent", "[HTML]") : theme.fg("toolTitle", "[MD]");
}

function statusLine(theme: Theme, cx: PaintContext, status: AnswerPinEntry["status"]): string {
	if (status === "streaming") return `${theme.fg("accent", activityFrame(cx))} ${theme.fg("accent", "Answering…")}`;
	return theme.fg("success", `${theme.symbols.symbol("status.success")} Complete`);
}

function compactBlock(node: UiNode, cx: PaintContext, model: AnswerPinModel, entry: AnswerPinEntry): Block {
	const theme = cx.theme;
	const padN = terminalPaddingX();
	const pad = " ".repeat(padN);
	const inner = Math.max(1, cx.width - padN * 2);
	const updates = model.activityCount();
	const segments: HintSegment[] = [
		{
			text: `${formatBadge(theme, entry.artifact.format)} ${theme.style("strong", sanitizeDisplayLine(answerPinTitle(entry)))} ${statusLine(theme, cx, entry.status)}`,
		},
		...(updates > 0
			? [{ text: theme.fg("warning", answerPinUpdates(updates)), act: "answer.activity" as const }]
			: []),
		{ text: theme.fg("muted", model.folded() ? "▸" : "▾"), act: "answer.fold" },
		{ text: theme.fg("muted", "↗"), act: "answer.open" },
		{ text: theme.fg("muted", "✕"), act: "answer.dismiss" },
	];
	const layout = layoutHintSegments(segments, " ");
	const clipped = visibleWidth(layout.text) >= inner;
	const ranges = layout.ranges.filter(range => range.end <= inner && (!clipped || range.start < inner));
	const row = `${pad}${truncate(layout.text, inner)}`;
	return { rows: ["", row], hits: hintHits(ranges, { row: 1, col: padN, width: inner, node }) };
}

function paintAnswerPin(node: UiNode, cx: PaintContext): Block {
	const model = termOf<{ pin: AnswerPinModel }>(node).pin;
	const entry = model?.entry();
	if (!model || !entry) return EMPTY_BLOCK;
	if (model.folded() || cx.width < ANSWER_PIN_COMPACT_COLUMNS) return compactBlock(node, cx, model, entry);
	const theme = cx.theme;
	const padN = terminalPaddingX();
	const pad = " ".repeat(padN);
	const inner = Math.max(1, cx.width - padN * 2);
	const { artifact } = entry;
	const title = sanitizeDisplayLine(answerPinTitle(entry));
	const updates = model.activityCount();
	const rows: string[] = [""];
	const head = `${formatBadge(theme, artifact.format)} ${theme.style("strong", title)}  ${statusLine(theme, cx, entry.status)}`;
	rows.push(`${pad}${truncate(head, inner)}`);
	const question = artifact.question?.trim();
	if (question && question !== title) {
		const lines = wrap(theme.fg("muted", sanitizeDisplayLine(question)), inner).slice(0, 2);
		for (const line of lines) rows.push(`${pad}${line}`);
	}
	const body = entry.body?.trim();
	if (artifact.format === "markdown" && body) {
		const lines = sanitizeDisplayText(body)
			.split(/\r?\n/)
			.map(line => replaceTabs(line))
			.filter(line => line.trim().length > 0);
		let shown = 0;
		for (const line of lines) {
			if (shown >= 3) break;
			for (const wrapped of wrap(theme.fg("dim", line), inner)) {
				if (shown >= 3) break;
				rows.push(`${pad}${wrapped}`);
				shown++;
			}
		}
	} else if (artifact.format === "html") {
		rows.push(`${pad}${truncate(theme.fg("dim", `▣ HTML answer · ${artifact.url}`), inner)}`);
	}
	const meta = `${artifact.source} · ${artifact.url} · ${formatBytes(artifact.size)}`;
	const updateBadge = updates > 0 ? `  ${theme.fg("warning", answerPinUpdates(updates))}` : "";
	rows.push(`${pad}${truncate(`${theme.fg("dim", meta)}${updateBadge}`, inner)}`);
	const segments: HintSegment[] = [
		{ text: "↗ open", act: "answer.open" },
		{ text: "History", act: "answer.history" },
		...(updates > 0 ? [{ text: answerPinUpdates(updates), act: "answer.activity" as const }] : []),
		{ text: model.folded() ? "Expand" : "Fold", act: "answer.fold" },
		{ text: "Dismiss", act: "answer.dismiss" },
	];
	const layout = layoutHintSegments(segments, " · ");
	const actionRow = rows.length;
	rows.push(`${pad}${truncate(layout.text, inner)}`);
	const ranges = layout.ranges.filter(range => range.end <= inner);
	return { rows, hits: hintHits(ranges, { row: actionRow, col: padN, width: inner, node }) };
}

defineRolePainter("card", "zeta.answer.pin", paintAnswerPin);
defineRolePainter("row", "zeta.answer.pin.compact", paintAnswerPin);
