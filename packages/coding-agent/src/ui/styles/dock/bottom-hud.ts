/**
 * Terminal look of the closed sidebar's bottom HUD (`row` `zeta.hud.bottom`):
 * with layout `stacked` (default) the plan sits above running agents with one
 * blank row between; with `split` the plan is on the left and the agents on
 * the right, each half `Math.floor((width - 1) / 2)` cells with a one-cell
 * gap. Split falls back to stacked under 60 columns, and under 40 only the
 * halves' header rows draw. The half with nothing to show takes the whole
 * width.
 *
 * Each half shows its whole bounded content: the plan's stage window and the
 * running agents. The pointer bands the header (when the half itself is
 * hovered) and every hovered clickable row (`selectedBg`, via `bgFill`),
 * keeping each row's exact text and width. Nothing here touches the transcript.
 */
import type { UiNode } from "@linxiraos/pi-tui";
import { type Block, defineRolePainter, EMPTY_BLOCK, type Hit, type PaintContext } from "@linxiraos/pi-tui/term/paint";
import { padTo } from "@linxiraos/pi-tui/text/width";
import type { BottomHudModel } from "../../dock/bottom-hud";
import { termOf } from "../messages/fill";
import { terminalPaddingX } from "../terminal-padding";

/** Below this many columns the split layout falls back to stacked. */
export const BOTTOM_HUD_SPLIT_MIN = 60;
/** Below this many columns only the halves' headers draw. */
export const BOTTOM_HUD_HEADER_MIN = 40;

const TODO_ROLE = "zeta.hud.bottom.todo";
const AGENTS_ROLE = "zeta.hud.bottom.agents";

/** A node's wire role. */
function roleOf(node: UiNode): string | undefined {
	const role = node.props().role;
	return typeof role === "string" ? role : undefined;
}

/** `block` cut to `rows`, dropping hits that would land below the cut. */
function clipBlock(block: Block, rows: number): Block {
	const keep = Math.max(0, Math.min(rows, block.rows.length));
	if (keep === block.rows.length) return block;
	const hits = block.hits
		?.filter(hit => hit.row < keep)
		.map(hit => ({ ...hit, height: Math.min(hit.height, keep - hit.row) }));
	return { rows: block.rows.slice(0, keep), ...(hits && hits.length > 0 ? { hits } : {}) };
}

/**
 * The rows a half bands for the pointer: the header when the half itself is
 * hovered, else every row under a hovered clickable child hit. Buttons band
 * themselves (`buttonBlock`), and non-clickable hits (a tree row's tooltip)
 * keep their own hover look.
 */
function hoveredRows(cx: PaintContext, node: UiNode, hits: readonly Hit[] | undefined): Set<number> {
	const rows = new Set<number>();
	if (cx.hovered(node)) rows.add(0);
	for (const hit of hits ?? []) {
		if (hit.act === undefined || hit.node === node || hit.node.kind === "button") continue;
		const hover = cx.hovered(hit.node);
		if (!hover) continue;
		if (hover.act !== undefined && hit.act !== undefined && hover.act !== hit.act) continue;
		for (let row = Math.max(0, hit.row); row < hit.row + hit.height; row++) rows.add(row);
	}
	return rows;
}

/**
 * Paint one half at `width`, crop it to `visible` rows, band the hovered rows
 * with the selection background and inset its cells by the terminal padding.
 */
function paintHalf(cx: PaintContext, node: UiNode, width: number, visible: number): Block {
	// A one-cell terminal still draws its own column: never let the inset push a row past `width`.
	const inset = Math.min(terminalPaddingX(), Math.max(0, width - 1));
	const pad = " ".repeat(inset);
	const content = Math.max(1, width - inset);
	const block = clipBlock(cx.paint(node, content), visible);
	const banded = hoveredRows(cx, node, block.hits);
	const rows = block.rows.map((row, index) => {
		const painted = banded.has(index) ? cx.theme.bgFill("selectedBg", row) : row;
		return `${pad}${painted}`;
	});
	const hits = block.hits?.map(hit => ({ ...hit, col: hit.col + inset }));
	return { rows, ...(hits && hits.length > 0 ? { hits } : {}) };
}

/** Two halves side by side, one cell apart; hits shift to their columns. */
function joinHalves(left: Block, right: Block, width: number): Block {
	const half = Math.floor((width - 1) / 2);
	if (half < 1) return left.rows.length > 0 ? left : right;
	const height = Math.max(left.rows.length, right.rows.length);
	const rows: string[] = [];
	for (let row = 0; row < height; row++) {
		const line = `${padTo(left.rows[row] ?? "", half)} ${right.rows[row] ?? ""}`;
		rows.push(line.trimEnd() === "" ? "" : line.trimEnd());
	}
	const hits: Hit[] = [...(left.hits ?? []), ...(right.hits ?? []).map(hit => ({ ...hit, col: hit.col + half + 1 }))];
	return { rows, ...(hits.length > 0 ? { hits } : {}) };
}

/** The halves stacked with one blank row between; hits shift down. */
function stackHalves(top: Block, bottom: Block): Block {
	if (top.rows.length === 0) return bottom;
	if (bottom.rows.length === 0) return top;
	const offset = top.rows.length + 1;
	const hits: Hit[] = [...(top.hits ?? []), ...(bottom.hits ?? []).map(hit => ({ ...hit, row: hit.row + offset }))];
	return {
		rows: [...top.rows, "", ...bottom.rows],
		...(hits.length > 0 ? { hits } : {}),
	};
}

function paintBottomHud(node: UiNode, cx: PaintContext): Block {
	const model = termOf<{ bottomHud: BottomHudModel }>(node).bottomHud;
	if (!model) return EMPTY_BLOCK;
	const children = node.children();
	const todoNode = children.find(child => roleOf(child) === TODO_ROLE);
	const agentsNode = children.find(child => roleOf(child) === AGENTS_ROLE);
	if (!todoNode && !agentsNode) return EMPTY_BLOCK;
	const headersOnly = cx.width < BOTTOM_HUD_HEADER_MIN;
	const visible = headersOnly ? 1 : Number.MAX_SAFE_INTEGER;
	const split = model.layout() === "split" && cx.width >= BOTTOM_HUD_SPLIT_MIN;

	if (!split) {
		const todo = todoNode ? paintHalf(cx, todoNode, cx.width, visible) : EMPTY_BLOCK;
		const agents = agentsNode ? paintHalf(cx, agentsNode, cx.width, visible) : EMPTY_BLOCK;
		return stackHalves(todo, agents);
	}

	const half = Math.floor((cx.width - 1) / 2);
	const todo = todoNode ? paintHalf(cx, todoNode, half, visible) : EMPTY_BLOCK;
	const agents = agentsNode ? paintHalf(cx, agentsNode, half, visible) : EMPTY_BLOCK;
	// A half with nothing to show leaves the whole row to the other one.
	if (todo.rows.length === 0 && agents.rows.length === 0) return EMPTY_BLOCK;
	if (todo.rows.length === 0) return paintHalf(cx, agentsNode!, cx.width, visible);
	if (agents.rows.length === 0) return paintHalf(cx, todoNode!, cx.width, visible);
	return joinHalves(todo, agents, cx.width);
}

defineRolePainter("row", "zeta.hud.bottom", paintBottomHud);
