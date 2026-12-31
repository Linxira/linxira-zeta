/** @jsxImportSource @linxiraos/pi-tui */
/**
 * The `/learn` deck body: index, one card with its static demo, the action
 * menu, and the draft-replace / demo-reset confirmation. Keyboard only; the
 * focused report sheet owns the keys through {@link TeachingDeckModel.key}.
 */

import type { JSXNode } from "@linxiraos/pi-tui";
import type { TspSpan } from "@linxiraos/pi-wire";
import type { Keybinding } from "../../../config/keybindings/app-keybindings";
import { formatMessage, M } from "../../../i18n";
import { type TeachingCardId, TEACHING_CHAPTERS, TEACHING_CARD_IDS } from "../../../teaching/card-ids";
import { cardIndex, readyCount, teachingCard } from "../../../teaching/cards";
import type { TeachingDeckModel } from "../../../modes/view-model/overlays/teaching-deck";
import type { InteractiveModeContext } from "../../../modes/types";
import { activeKeyStyle, formatKeyHints } from "../../keys/hints";
import { expandTipKeys } from "../../welcome/tips";

const CHAPTER_LABEL = {
	"get-going": () => M.learnChapterGetGoing,
	"do-work": () => M.learnChapterDoWork,
	"keep-control": () => M.learnChapterKeepControl,
	"go-further": () => M.learnChapterGoFurther,
} as const;

/** Literal fallback when an action placeholder has no binding. */
const ACTION_FALLBACK: Readonly<Record<string, string>> = {
	"tui.input.submit": "the send key",
	"tui.input.newLine": "the newline key",
	"app.history.search": "the history key",
	"app.model.cycleForward": "the model key",
	"app.model.selectTemporary": "the temporary-model key",
	"app.thinking.cycle": "the effort key",
	"app.thinking.toggle": "the thinking key",
	"app.tools.expand": "the expand key",
	"app.tools.toggleVisibility": "the tool-visibility key",
	"app.interrupt": "Escape",
	"app.agents.hub": "the Agent Hub key",
};

function expandedText(text: string, ctx: InteractiveModeContext): string {
	return expandTipKeys(text, {
		...activeKeyStyle(),
		action: action => {
			// Card placeholders are fixed action ids; the keymap owns their bindings.
			const binding = action as Keybinding;
			const keys = ctx.keybindings.keysFor(binding);
			return keys.length > 0 ? formatKeyHints(keys) : ACTION_FALLBACK[action];
		},
	});
}

function spansFromExpanded(expanded: string): TspSpan[] {
	const spans: TspSpan[] = [];
	for (const part of expanded.split(/(`[^`]+`)/)) {
		if (part === "") continue;
		spans.push(part.startsWith("`") && part.endsWith("`") ? { t: part.slice(1, -1), s: "code" } : { t: part });
	}
	return spans;
}

function prose(text: string, ctx: InteractiveModeContext): TspSpan[] {
	return spansFromExpanded(expandedText(text, ctx));
}

function demoPane(label: string | undefined, text: string): JSXNode {
	return (
		<col key={label ?? "demo"} grow={1} gap="xs">
			{label ? <text spans={[{ t: label, s: "dim" }]} /> : null}
			<text spans={[{ t: text }]} wrap="word" />
		</col>
	);
}

/** One line of the deck; `selected` draws the accent marker. */
function rowLine(selected: boolean, spans: TspSpan[], role?: string): JSXNode {
	return (
		<text role={role} spans={[{ t: selected ? "› " : "  ", s: selected ? "accent" : "dim" }, ...spans]} wrap="word" />
	);
}

export function TeachingDeck(props: {
	readonly model: TeachingDeckModel;
	readonly ctx: InteractiveModeContext;
}): JSXNode {
	const model = props.model;
	const ctx = props.ctx;
	const rev = model.revision;
	const mode = model.mode;
	const size = ctx.shell.size;

	const statusLabel = (id: TeachingCardId): string => {
		rev();
		if (model.isDone(id)) return M.learnStatusDone;
		if (model.isLocked(id)) return M.learnStatusLocked;
		if (model.isSeen(id)) return M.learnStatusSeen;
		return M.learnStatusReady;
	};

	const indexView = () => {
		rev();
		const ready = readyCount(ctx);
		const recommended = model.recommended();
		return (
			<col key="index" role="zeta.learn.index" gap="sm">
				<row align="center" gap="sm">
					<text spans={[{ t: M.learnTitle, s: "accent strong" }]} />
					<spacer grow={1} />
					<text
						spans={[
							{ t: formatMessage(M.learnReadyFmt, String(ready), String(TEACHING_CARD_IDS.length)), s: "dim" },
						]}
					/>
				</row>
				<text spans={[{ t: M.learnSubtitle, s: "muted" }]} wrap="word" />
				{TEACHING_CHAPTERS.map(chapter => (
					<col key={chapter.id} gap="xs">
						<text role="zeta.learn.chapter" spans={[{ t: CHAPTER_LABEL[chapter.id](), s: "success strong" }]} />
						{chapter.cards.map(id => {
							const selected = model.selected() === cardIndex(id);
							const isRecommended = recommended === id;
							const glyph = model.isDone(id) ? "✓" : model.isLocked(id) ? "·" : "○";
							const label = statusLabel(id);
							return rowLine(
								selected,
								[
									{ t: isRecommended ? "→ " : "  ", s: "accent" },
									{ t: `${glyph}  `, s: model.isDone(id) ? "success" : model.isLocked(id) ? "dim" : "muted" },
									selected ? { t: M[teachingCard(id).title], s: "accent" } : { t: M[teachingCard(id).title] },
									{ t: `  ${label}`, s: "dim" },
									...(isRecommended ? [{ t: ` · ${M.learnRecommended}`, s: "accent" }] : []),
								],
								"zeta.learn.card",
							);
						})}
					</col>
				))}
				<text spans={[{ t: M.learnIndexFooter, s: "dim" }]} />
			</col>
		);
	};

	const cardView = () => {
		rev();
		const card = model.card;
		const spec = teachingCard(card);
		const fullBody = expandedText(M[spec.body(ctx)], ctx);
		const bodyRows = Math.max(4, size().rows - 18);
		const lines = fullBody.split("\n");
		const start = Math.min(model.scroll(), Math.max(0, lines.length - bodyRows));
		const body = spansFromExpanded(lines.slice(start, start + bodyRows).join("\n"));
		const fixture = model.fixture();
		const prereq = spec.hardPrereq(ctx);
		const detail = spec.prereqDetail?.(ctx);
		const chapter = CHAPTER_LABEL[spec.chapter]();
		const index = cardIndex(card) + 1;
		const columns = size().columns;
		const exact = model.exactOpen() ? model.exactCalls() : [];
		return (
			<col key="card" role="zeta.learn.cardPage" gap="sm">
				<text
					spans={[
						{
							t: formatMessage(M.learnCardHeaderFmt, String(index), String(TEACHING_CARD_IDS.length), chapter),
							s: "dim",
						},
					]}
				/>
				<text spans={[{ t: M[spec.title], s: "accent strong" }]} />
				<text spans={body} wrap="word" />
				{prereq ? <text spans={[{ t: prereq, s: "warning" }]} wrap="word" /> : null}
				{detail ? <text spans={[{ t: detail, s: "dim" }]} wrap="word" /> : null}
				{fixture?.status === "missing" ? <text spans={[{ t: M.learnDemoUnavailable, s: "warning" }]} /> : null}
				{fixture?.status === "error" ? (
					<text spans={[{ t: M.learnFixtureError, s: "warning" }]} wrap="word" />
				) : null}
				{fixture?.status === "edited" ? <text spans={[{ t: M.learnDemoEdited, s: "warning" }]} /> : null}
				<text role="zeta.learn.demoHead" spans={[{ t: M.learnDemoHead, s: "dim" }]} />
				{spec.demo.after ? (
					columns >= 92 ? (
						<row key="demo" gap="lg" align="start">
							{demoPane(M.learnBefore, M[spec.demo.before])}
							{demoPane(M.learnAfter, M[spec.demo.after])}
						</row>
					) : (
						<col key="demo" gap="sm">
							{demoPane(M.learnBefore, M[spec.demo.before])}
							{demoPane(M.learnAfter, M[spec.demo.after])}
						</col>
					)
				) : (
					<col key="demo" gap="xs">
						<text spans={[{ t: M[spec.demo.before] }]} wrap="word" />
					</col>
				)}
				{exact.length > 0 ? (
					<col key="exact" gap="xs">
						{exact.map((call, i) => (
							<text key={`e${i}`} role="zeta.learn.exact" spans={[{ t: call, s: "code" }]} wrap="word" />
						))}
					</col>
				) : null}
				<text spans={[{ t: M.learnCardFooter, s: "dim" }]} />
			</col>
		);
	};

	const actionsView = () => {
		rev();
		const rows = model.actionRows();
		return (
			<col key="actions" role="zeta.learn.actions" gap="sm">
				<text spans={[{ t: M.learnActionsTitle, s: "accent strong" }]} />
				{rows.map((row, index) => {
					const selected = model.actionSelected() === index;
					const spans: TspSpan[] = [
						row.disabledReason
							? { t: row.label, s: "dim" }
							: selected
								? { t: row.label, s: "accent" }
								: { t: row.label },
					];
					if (row.disabledReason) spans.push({ t: ` — ${row.disabledReason}`, s: "warning" });
					if (row.warning) spans.push({ t: `\n${row.warning}`, s: "dim" });
					return rowLine(selected, spans, "zeta.learn.action");
				})}
				{model.notice() ? <text spans={[{ t: model.notice() ?? "", s: "warning" }]} wrap="word" /> : null}
				<text spans={[{ t: M.learnActionsFooter, s: "dim" }]} />
			</col>
		);
	};

	const confirmView = () => {
		rev();
		const reset = model.confirmKind() === "reset";
		const title = reset ? M.learnDemoEdited : M.learnReplaceTitle;
		const body = reset ? M.learnDemoResetConfirm : M.learnReplaceBody;
		const confirm = reset ? M.learnActionResetDemo : M.learnReplaceConfirm;
		const keep = reset ? M.learnKeepDemo : M.learnKeepDraft;
		return (
			<col key="confirm" role="zeta.learn.confirm" gap="sm">
				<text spans={[{ t: title, s: "accent strong" }]} />
				<text spans={[{ t: body, s: "muted" }]} wrap="word" />
				{rowLine(model.confirmSelected() === 0, [{ t: confirm, s: model.confirmSelected() === 0 ? "accent" : "" }])}
				{rowLine(model.confirmSelected() === 1, [{ t: keep, s: model.confirmSelected() === 1 ? "accent" : "" }])}
				<text spans={[{ t: M.learnConfirmFooter, s: "dim" }]} />
			</col>
		);
	};

	return (
		<col role="zeta.learn" gap="md">
			{mode() === "index"
				? indexView()
				: mode() === "card"
					? cardView()
					: mode() === "actions"
						? actionsView()
						: confirmView()}
		</col>
	);
}
