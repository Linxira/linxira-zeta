/**
 * Composer hints: the placeholder of the empty composer, surfacing a gesture
 * that matters right now (background agents are running, effort can change).
 *
 * Hints are checked in priority order; the first that applies wins. A hint
 * retires for good once the user has performed its gesture
 * {@link ComposerHint.learnedAfter} times: the host records each use under the
 * hint's id and reports counts through {@link ComposerHintContext.uses}.
 */
import type { TspSpan } from "@linxiraos/pi-wire";
import type { KeybindingsManager } from "../../../config/keybindings/keybindings";
import { M } from "../../../i18n";
import type { TeachingCardId } from "../../../teaching/card-ids";
import { formatDoubleTap, formatKeyHint } from "../../../ui/keys/hints";

/** Stable hint ids; persisted as usage-counter keys, so never rename one. */
export type ComposerHintId =
	| "agents"
	| "effort"
	| "learn"
	| "learn.fixture"
	| `learn.seen.${TeachingCardId}`
	| `learn.done.${TeachingCardId}`;

/** Live state hint conditions read. */
export interface ComposerHintContext {
	/** Subagents running in the background. */
	readonly runningAgents: number;
	/** The view is focused on a subagent session instead of the main one. */
	readonly focusedOnAgent: boolean;
	/** The viewed session already has messages. */
	readonly conversationStarted: boolean;
	/** Setup completed at least once (`setupVersion > 0`). */
	readonly setupComplete: boolean;
	/** Quiet startup: no proactive offers. */
	readonly quiet: boolean;
	/** An on-disk session is being resumed. */
	readonly resuming: boolean;
	/** This TUI is attached to a backend. */
	readonly attached: boolean;
	/** Safe mode or `--no-tools`: no proactive teaching offer. */
	readonly safeMode: boolean;
	readonly keybindings: KeybindingsManager;
	/** Times the user has performed the gesture a hint teaches. */
	uses(id: ComposerHintId): number;
}

/** A gesture tip: `key` drawn highlighted, `label` saying what it does. */
interface ComposerHint {
	readonly id: ComposerHintId;
	/** Uses of the gesture after which the hint stops showing. */
	readonly learnedAfter: number;
	resolve(ctx: ComposerHintContext): { key: string; label: string } | undefined;
}

/** Registered hints, highest priority first. */
const COMPOSER_HINTS: readonly ComposerHint[] = [
	{
		// The only proactive teaching offer: one draw in a fresh local TUI.
		id: "learn",
		learnedAfter: 1,
		resolve: ctx => {
			if (ctx.conversationStarted) return undefined;
			if (!ctx.setupComplete) return undefined;
			if (ctx.quiet || ctx.resuming || ctx.attached || ctx.safeMode) return undefined;
			if (ctx.uses("learn") >= 1) return undefined;
			return { key: "/", label: M.composerLearnHint };
		},
	},
	{
		// The ←← gesture of the input controller: the agent hub from the main session.
		id: "agents",
		learnedAfter: 3,
		resolve: ctx => {
			if (ctx.runningAgents === 0 || ctx.focusedOnAgent) return undefined;
			return {
				key: formatDoubleTap("left"),
				label:
					ctx.runningAgents === 1
						? M.composerOneRunningAgentHint
						: M.composerRunningAgentsHintFmt.replace("%s", String(ctx.runningAgents)),
			};
		},
	},
	{
		id: "effort",
		learnedAfter: 3,
		resolve: ctx => {
			if (ctx.conversationStarted) return undefined;
			const key = ctx.keybindings.keysFor("app.thinking.cycle")[0];
			return key ? { key: formatKeyHint(key), label: M.composerThinkingEffortHint } : undefined;
		},
	},
];

/** A hint chosen for this draw: its id for retirement, and the spans to paint. */
export interface ComposerHintResolution {
	readonly id: ComposerHintId;
	readonly spans: TspSpan[];
}

/** The highest-priority applicable, not yet learned hint. */
export function resolveComposerHint(ctx: ComposerHintContext): ComposerHintResolution | undefined {
	for (const hint of COMPOSER_HINTS) {
		if (ctx.uses(hint.id) >= hint.learnedAfter) continue;
		const resolved = hint.resolve(ctx);
		if (resolved) {
			return {
				id: hint.id,
				spans: [{ t: resolved.key, s: "accent" }, { t: " " }, { t: resolved.label, s: "dim em" }],
			};
		}
	}
	return undefined;
}
