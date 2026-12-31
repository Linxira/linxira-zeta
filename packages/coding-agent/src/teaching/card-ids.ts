/**
 * Stable identifiers of the `/learn` deck. They are persisted as
 * `hint_usage` names (`learn.seen.<id>`, `learn.done.<id>`), so never rename
 * one; add a new card id instead.
 */

export const TEACHING_CARD_IDS = [
	"start",
	"composer",
	"model",
	"tools",
	"edits",
	"shell",
	"plan",
	"todo",
	"board",
	"sessions",
	"agents",
	"usage",
] as const;

export type TeachingCardId = (typeof TEACHING_CARD_IDS)[number];

export const TEACHING_CHAPTER_IDS = ["get-going", "do-work", "keep-control", "go-further"] as const;

export type TeachingChapterId = (typeof TEACHING_CHAPTER_IDS)[number];

/** Cards per chapter, in deck order. */
export const TEACHING_CHAPTERS: ReadonlyArray<{
	readonly id: TeachingChapterId;
	readonly cards: readonly TeachingCardId[];
}> = [
	{ id: "get-going", cards: ["start", "composer", "model"] },
	{ id: "do-work", cards: ["tools", "edits", "shell", "plan"] },
	{ id: "keep-control", cards: ["todo", "board", "sessions"] },
	{ id: "go-further", cards: ["agents", "usage"] },
];

export function isTeachingCardId(value: string): value is TeachingCardId {
	return (TEACHING_CARD_IDS as readonly string[]).includes(value);
}

/** `learn.seen.<id>` / `learn.done.<id>`, the persisted progress names. */
export function seenName(id: TeachingCardId): `learn.seen.${TeachingCardId}` {
	return `learn.seen.${id}`;
}

export function doneName(id: TeachingCardId): `learn.done.${TeachingCardId}` {
	return `learn.done.${id}`;
}
