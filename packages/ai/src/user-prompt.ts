/**
 * One definition of a persisted user prompt for every reader of the session
 * store: the `history://`/`session://` transcript readers, tracking's
 * user-message binding, and Stats prompt-quality ingestion.
 *
 * A transcript exposes every user-role entry — synthetic continuations,
 * agent-attributed steers, and slash-command/prompt-template expansions
 * included — because a reader must be able to show what happened. Free-form
 * prose is the narrower subset: text the user actually wrote. Analytics and
 * scoring count only that subset, and they must extract its text exactly as
 * the transcript readers do; {@link USER_PROMPT_SCHEMA_VERSION} pins that
 * agreement so derived rows can be re-derived instead of mixing two
 * definitions.
 */
import type { InputContent } from "./types";

/**
 * Version of the canonical user-prompt contract: which persisted entries are
 * free-form prompts and how their text is extracted. Bump it when
 * {@link isUserAuthoredPrompt} or {@link userPromptText} changes meaning.
 *
 * - 1 (implicit): each consumer filtered and joined text blocks on its own;
 *   multi-block user content was concatenated without a separator by ingest.
 * - 2: one shared predicate (synthetic, `attribution: "agent"`, and
 *   `promptOrigin` command/template expansions excluded) and text blocks
 *   joined with a newline, which is what the history reader returns.
 */
export const USER_PROMPT_SCHEMA_VERSION = 2;

/** The fields that decide whether a user-role message is free-form user prose. */
export interface UserPromptMetadata {
	role?: unknown;
	synthetic?: unknown;
	attribution?: unknown;
	promptOrigin?: unknown;
}

/**
 * Whether a user-role message is free-form prose the user wrote.
 *
 * Synthetic continuations, agent-attributed steers (a parent agent relaying
 * text), and slash-command/prompt-template expansions are not: their text was
 * generated, so scoring it measures our own prompts rather than the user's.
 */
export function isUserAuthoredPrompt(message: UserPromptMetadata): boolean {
	if (message.role !== "user") return false;
	if (message.synthetic) return false;
	if (message.attribution === "agent") return false;
	if (message.promptOrigin) return false;
	return true;
}

/**
 * Exact text of a user prompt: string content verbatim, block content with its
 * text blocks joined by newlines. Media blocks are not text and contribute
 * nothing, so a prompt of only media yields an empty string.
 */
export function userPromptText(content: string | readonly InputContent[]): string {
	if (typeof content === "string") return content;
	const texts: string[] = [];
	for (const block of content) {
		if (block.type === "text" && typeof block.text === "string") texts.push(block.text);
	}
	return texts.join("\n");
}
