/**
 * The plain-text `/learn` index: the narrow-terminal fallback and the
 * ACP/RPC/print body. It never mounts a deck and never executes a demo.
 */

import { formatMessage, M } from "../i18n";
import { hintUsage } from "../utils/usage-counter";
import { doneName, isTeachingCardId, seenName, TEACHING_CARD_IDS, type TeachingCardId } from "./card-ids";
import { cardIndex, isCardDone, isCardLocked, readyCount, type TeachingState, teachingCard } from "./cards";

const CHAPTER_LABEL = [
	M.learnChapterGetGoing,
	M.learnChapterDoWork,
	M.learnChapterKeepControl,
	M.learnChapterGoFurther,
];

const CHAPTER_AT = new Map<number, number>([
	[0, 0],
	[3, 1],
	[7, 2],
	[10, 3],
]);

/** The exact unknown-id usage line. */
export function unknownCardMessage(value: string): string {
	return formatMessage(M.learnUnknownCardFmt, value, TEACHING_CARD_IDS.join(", "));
}

/** `Learn Zeta`, progress, every chapter and card, and (headless) the TUI hint. */
export function teachingIndexText(ctx?: TeachingState): string {
	const ready = ctx ? readyCount(ctx) : TEACHING_CARD_IDS.length;
	const lines = [
		M.learnTitle,
		formatMessage(M.learnReadyFmt, String(ready), String(TEACHING_CARD_IDS.length)),
		"",
		M.learnSubtitle,
		"",
	];
	for (const id of TEACHING_CARD_IDS) {
		const at = cardIndex(id);
		const chapter = CHAPTER_AT.get(at);
		if (chapter !== undefined) {
			if (at > 0) lines.push("");
			lines.push(CHAPTER_LABEL[chapter]!);
		}
		const done = ctx ? isCardDone(ctx, id) : hintUsage.get(doneName(id)) > 0;
		const locked = ctx ? isCardLocked(ctx, id) : false;
		const seen = hintUsage.get(seenName(id)) > 0;
		const glyph = done ? "✓" : locked ? "·" : "○";
		const status = done
			? M.learnStatusDone
			: locked
				? M.learnStatusLocked
				: seen
					? M.learnStatusSeen
					: M.learnStatusReady;
		lines.push(`  ${glyph}  ${M[teachingCard(id).title]}  ${status}`);
	}
	lines.push("", M.learnIndexFooter);
	return lines.join("\n");
}

/** Validate a `/learn` argument; undefined for no argument. */
export function parseCardArgument(arg: string): TeachingCardId | "unknown" | undefined {
	const trimmed = arg.trim();
	if (trimmed === "") return undefined;
	return isTeachingCardId(trimmed) ? trimmed : "unknown";
}
