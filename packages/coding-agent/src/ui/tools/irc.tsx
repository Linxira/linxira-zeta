/** @jsxImportSource @linxiraos/pi-tui */
/**
 * IRC message cards: live agent-to-agent traffic in the transcript —
 * incoming DMs (`IRC ⟵ Anna`), auto-replies sent on this session's behalf
 * (`IRC ⟶ Ben auto`), relayed traffic between other agents and workpool
 * fan-outs — with the message's age and its Markdown body.
 *
 * Terminal look: `zeta.irc.*` cards (`src/ui/styles/tools/irc.ts`); the
 * transcript's expand state reaches it as `term.expanded`.
 */
import type { TspSpan } from "@linxiraos/pi-wire";
import type { JSXNode } from "@linxiraos/pi-tui";
import type { Theme } from "@linxiraos/pi-tui/theme/contract";
import { currentTheme } from "@linxiraos/pi-tui/theme/runtime";
import { cleanText } from "./agent-common";

export interface IrcMessage {
	readonly kind: "incoming" | "autoreply" | "relay" | "workpool";
	readonly from?: string;
	readonly to?: string;
	readonly body?: string;
	readonly replyTo?: string;
	/** When the message was sent (ms since epoch). */
	readonly timestamp?: number;
	readonly pool?: string;
	readonly mode?: string;
}

/**
 * The IRC direction arrow is its own symbol pair: the terminal's general
 * `nav.back`/`nav.forward` glyphs include long and private-use arrows that some
 * fonts draw into the next cell, colliding with the agent name. `irc.in` /
 * `irc.out` stay short in every preset and always carry a space on both sides.
 */
export function ircArrow(theme: Theme, direction: "in" | "out"): string {
	return theme.symbols.symbol(direction === "in" ? "irc.in" : "irc.out") || (direction === "in" ? "←" : "→");
}

/** An IRC heading with the preset's short directional glyph. */
export function ircTitle(card: IrcMessage, theme: Theme): string {
	const from = cleanText(card.from?.trim() || "?");
	const to = cleanText(card.to?.trim() || "?");
	switch (card.kind) {
		case "incoming":
			return `IRC ${ircArrow(theme, "in")} ${from}`;
		case "autoreply":
			return `IRC ${ircArrow(theme, "out")} ${to}`;
		case "workpool":
			return `Pool ${cleanText(card.pool?.trim() || "?")} ${ircArrow(theme, "out")} ${to}`;
		case "relay":
			return `IRC ${from} ${ircArrow(theme, "out")} ${to}`;
	}
}

/** One IRC message as a card. `expanded` is the transcript's expand state. */
export function IrcMessageCard(props: { readonly message: IrcMessage; readonly expanded?: () => boolean }): JSXNode {
	const card = props.message;
	const body = card.body ?? "";
	const tail: TspSpan[] = [];
	if (card.kind === "autoreply") tail.push({ s: "muted", t: " auto" });
	if (card.kind === "workpool" && card.mode) tail.push({ s: "muted", t: ` ${cleanText(card.mode)}` });
	if (card.replyTo) tail.push({ s: "muted", t: " reply" });
	const expanded = props.expanded;
	return (
		<card
			role={`zeta.irc.${card.kind}`}
			tone="info"
			head={() => [{ s: "toolTitle strong", t: ircTitle(card, currentTheme()) }, ...tail]}
			collapsible={body.trim().length > 0}
			preview={{ lines: 3 }}
			term={() => ({ message: card, expanded: expanded?.() === true })}
		>
			{card.timestamp ? (
				<row gap="xs">
					<elapsed age={Math.max(0, Date.now() - card.timestamp)} since={card.timestamp} format="short" />
					<text spans={[{ s: "dim", t: "ago" }]} />
				</row>
			) : undefined}
			{body.trim() ? <md text={body} /> : undefined}
		</card>
	);
}
