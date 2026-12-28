/**
 * Terminal look of the sidebar's subagent panel (`col` `zeta.sidebar.subagents`):
 * the default layout stacks the header and each running-agent row. While the
 * pointer is over a child (the hub header or an agent row), that child's rows
 * take the theme's selection background (`selectedBg`) so the clickable row
 * reads as a target. The rows keep their exact text and width; without hover
 * the output is unchanged, and every child hit stays in place.
 */
import type { UiNode } from "@linxiraos/pi-tui";
import { type Block, defineRolePainter, EMPTY_BLOCK, type PaintContext } from "@linxiraos/pi-tui/term/paint";
import { stack } from "@linxiraos/pi-tui/term/painters/layout";

defineRolePainter("col", "zeta.sidebar.subagents", (node: UiNode, cx: PaintContext): Block => {
	const children = node.children();
	if (children.length === 0) return EMPTY_BLOCK;
	const blocks = children.map(child => {
		const block = cx.paint(child, cx.width);
		if (!cx.hovered(child) || block.rows.length === 0) return block;
		return { ...block, rows: block.rows.map(row => cx.theme.bgFill("selectedBg", row)) };
	});
	return stack(blocks, 0);
});
