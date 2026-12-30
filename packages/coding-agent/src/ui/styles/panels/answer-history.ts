/**
 * Terminal look of the Answers sheet (`col` `zeta.answer.history`): a rounded
 * box titled "Answers" with the session's pinned answers newest first, the
 * selected one marked with a cursor over the selection band, then the key
 * hints. Empty when the terminal has no room for a box.
 */
import type { UiNode } from "@linxiraos/pi-tui";
import { type Block, defineRolePainter, EMPTY_BLOCK, type PaintContext } from "@linxiraos/pi-tui/term/paint";
import { visibleWidth } from "@linxiraos/pi-tui/text/width";
import { sanitizeDisplayLine } from "../../../extensibility/inventory/display-text";
import { answerPinTitle } from "../../dock/answer-pin";
import type { AnswerHistoryModel } from "../../overlays/panels/answer-history-panel";
import { boxRows, termOf } from "./common";

function paintAnswerHistory(node: UiNode, cx: PaintContext): Block {
	const model = termOf<{ history: AnswerHistoryModel }>(node).history;
	if (!model || cx.width < 12) return EMPTY_BLOCK;
	const theme = cx.theme;
	const inner = cx.width - 4;
	const selected = model.selected();
	const content: string[] = [];
	if (model.entries.length === 0) content.push(theme.fg("muted", "No answers pinned yet."));
	for (const [index, entry] of model.entries.entries()) {
		const cursor = index === selected ? theme.fg("accent", "❯") : " ";
		const title = theme.style(index === selected ? "strong" : undefined, sanitizeDisplayLine(answerPinTitle(entry)));
		const meta = theme.fg(
			"dim",
			`${entry.artifact.format === "html" ? "HTML" : "MD"} · ${entry.artifact.source} · ${entry.artifact.url}`,
		);
		const line = `${cursor} ${title}  ${meta}`;
		const fitted = visibleWidth(line) > inner ? `${cursor} ${title}` : line;
		content.push(index === selected ? theme.bg("selectedBg", fitted) : fitted);
	}
	content.push("");
	content.push(theme.fg("dim", "↑/↓ choose · Enter open in Zeta IDE · Esc close"));
	return { rows: boxRows(theme, "Answers", content, cx.width) };
}

defineRolePainter("col", "zeta.answer.history", paintAnswerHistory);
