/**
 * The 12 `/learn` cards: copy keys, static demos, prerequisites, actions and
 * completion predicates. Nothing here executes a tool or calls a model; the
 * demo strings are snapshots rendered by the deck.
 *
 * Progress lives in `hint_usage` under `learn.seen.<id>` / `learn.done.<id>`.
 * Completion predicates credit features the user already used before opening
 * the deck, so returning users are not asked to repeat them.
 */

import { cfgTodoEnabled } from "../tools/settings";
import { cfgEvalPy, cfgPythonInterpreter } from "../eval/settings";
import { getCachedPythonKernelAvailability } from "../eval/py/kernel";
import { M, type Messages } from "../i18n";
import type { AgentSession } from "../session/agent-session";
import type { AgentViewSession } from "../session/agent-session-handle";
import type { Settings } from "../config/settings";
import type { SessionManager } from "../session/session-manager";
import { commandUsage, hintUsage } from "../utils/usage-counter";
import { resolveEditMode } from "../utils/edit-mode";
import { TEACHING_CARD_IDS, type TeachingCardId, type TeachingChapterId, doneName } from "./card-ids";

/**
 * Live state the cards read. `InteractiveModeContext` satisfies it, and the
 * headless command can build the same shape from its narrowed runtime.
 */
export interface TeachingState {
	readonly session: AgentSession;
	readonly viewSession: AgentViewSession;
	readonly settings: Settings;
	readonly sessionManager: SessionManager;
	readonly planModeEnabled: boolean;
	readonly goalModeEnabled: boolean;
	readonly vibeModeEnabled: boolean;
	readonly teamModeEnabled: boolean;
	readonly safeMode: boolean;
}

/** Catalogue keys whose value is copy (the catalogue also holds formatter functions). */
export type TeachingTextKey = {
	[K in keyof Messages]: Messages[K] extends string ? K : never;
}[keyof Messages];

/** The static demo pane: a before/after pair, or one block when `after` is absent. */
export interface TeachingDemoSpec {
	readonly before: TeachingTextKey;
	readonly after?: TeachingTextKey;
}

export type TeachingActionKind = "prefill" | "insertText" | "focusComposer" | "cycleEffort" | "openAgentHub";

export interface TeachingActionSpec {
	readonly id: string;
	readonly label: TeachingTextKey;
	readonly kind: TeachingActionKind;
	/** Prefilled composer text (never sent). */
	readonly prompt?: string;
	/** A reason shown in place of the action when it is unavailable. */
	disabledReason?(ctx: TeachingState): string | undefined;
	/** A caution shown under the label (the action still only prefills). */
	warning?(ctx: TeachingState): string | undefined;
	/** Keep the action enabled while the card's hard prerequisite is unmet. */
	readonly allowWhenLocked?: boolean;
}

export interface TeachingCardSpec {
	readonly id: TeachingCardId;
	readonly chapter: TeachingChapterId;
	readonly title: TeachingTextKey;
	/** Body choice: model and shell cards have a second variant. */
	body(ctx: TeachingState): TeachingTextKey;
	readonly demo: TeachingDemoSpec;
	readonly exactCalls?: (ctx: TeachingState, demoTag: string) => readonly string[];
	readonly exactCallPlural?: boolean;
	/** An unmet hard prerequisite locks the card (and only `Try it`). */
	hardPrereq(ctx: TeachingState): string | undefined;
	/** Extra explanation shown on the card page, e.g. how to enable the board tool. */
	prereqDetail?(ctx: TeachingState): string | undefined;
	/** Manual completion plus auto-credit for an already-used feature. */
	completion(ctx: TeachingState): boolean;
	readonly actions: readonly TeachingActionSpec[];
}

const hasTool = (ctx: TeachingState, name: string): boolean => ctx.viewSession.getToolByName(name) !== undefined;

function toolPrefill(id: string, label: TeachingTextKey, prompt: string): TeachingActionSpec {
	return {
		id,
		label,
		kind: "prefill",
		prompt,
		disabledReason: ctx => (ctx.safeMode ? M.learnSafeModeNote : undefined),
	};
}

function userTurns(ctx: TeachingState): number {
	return ctx.viewSession.messages.filter(message => message.role === "user").length;
}

function hasToolResult(ctx: TeachingState): boolean {
	return ctx.viewSession.messages.some(message => message.role === "toolResult");
}

function hasExecRun(ctx: TeachingState): boolean {
	return ctx.viewSession.messages.some(
		message => message.role === "bashExecution" || message.role === "pythonExecution",
	);
}

function hasToolCall(ctx: TeachingState, name: string): boolean {
	for (const message of ctx.viewSession.messages) {
		if (message.role === "toolResult" && "toolName" in message && message.toolName === name) return true;
		if (message.role !== "assistant" || !Array.isArray(message.content)) continue;
		for (const part of message.content) {
			if (part.type === "toolCall" && "name" in part && part.name === name) return true;
		}
	}
	return false;
}

const commandUsed = (name: string): boolean => commandUsage.get(name) > 0;

const noReasoning = (ctx: TeachingState): boolean => ctx.viewSession.getAvailableEffortSelectors().length <= 1;

function pythonAvailable(ctx: TeachingState): boolean {
	if (!cfgEvalPy.get(ctx.settings)) return false;
	const interpreter = cfgPythonInterpreter.get(ctx.settings)?.trim() || undefined;
	return getCachedPythonKernelAvailability(ctx.sessionManager.getCwd(), interpreter)?.ok !== false;
}

/** `M.learnCardToolsDemoAfter` et al. stay stable; only the exact call changes with the tag. */
function editExactCall(tag: string): string {
	return `edit({\n  input: "[local://learn/demo/greeting.py#${tag}]\\nPUT 2.=2:\\n+    return f\\"Hi, {name}!\\"\\n"\n})`;
}

const READ_EXACT = 'read({ path: "local://learn/demo/greeting.py" })';

const BOARD_EXACT: readonly string[] = [
	'board({ action: "list" })',
	`board({
  action: "create",
  title: "Write a changelog",
  column: "todo",
  tags: ["docs"],
  body: "Summarize the 1.5.49 changes."
})`,
	'board({ action: "move", id: "add-json-flag", column: "done" })',
];

const TASK_EXACT = `task({
  context: "Demo only. Read local://learn/demo/greeting.py; do not edit anything.",
  tasks: [{
    name: "DemoScout",
    agent: "scout",
    task: "List the public functions in local://learn/demo/greeting.py and quote line 2.",
    solutionSpace: "one answer: function list and one quoted line; no design choices"
  }]
})`;

/** Every card, in deck/chapter order. */
export const TEACHING_CARDS: ReadonlyArray<TeachingCardSpec> = [
	{
		id: "start",
		chapter: "get-going",
		title: "learnCardStartTitle",
		body: () => "learnCardStartBody",
		demo: { before: "learnCardStartDemoBefore", after: "learnCardStartDemoAfter" },
		hardPrereq: () => undefined,
		completion: ctx => userTurns(ctx) > 0,
		actions: [{ id: "focus", label: "learnActionFocusComposer", kind: "focusComposer" }],
	},
	{
		id: "composer",
		chapter: "get-going",
		title: "learnCardComposerTitle",
		body: () => "learnCardComposerBody",
		demo: { before: "learnCardComposerDemoBefore", after: "learnCardComposerDemoAfter" },
		hardPrereq: () => undefined,
		completion: () => commandUsed("help"),
		actions: [
			{ id: "at", label: "learnActionTryAt", kind: "insertText" },
			{ id: "help", label: "learnActionPrefillHelp", kind: "prefill", prompt: "/help" },
		],
	},
	{
		id: "model",
		chapter: "get-going",
		title: "learnCardModelTitle",
		body: ctx => (noReasoning(ctx) ? "learnCardModelBodyNoReasoning" : "learnCardModelBody"),
		demo: { before: "learnCardModelDemoBefore", after: "learnCardModelDemoAfter" },
		hardPrereq: ctx => (ctx.viewSession.model ? undefined : M.learnNoModel),
		completion: () => hintUsage.get("effort") > 0 || commandUsed("model"),
		actions: [
			{
				id: "effort",
				label: "learnActionCycleEffort",
				kind: "cycleEffort",
				disabledReason: ctx => (noReasoning(ctx) ? M.learnNoReasoning : undefined),
			},
			{ id: "model", label: "learnActionPrefillModel", kind: "prefill", prompt: "/model" },
		],
	},
	{
		id: "tools",
		chapter: "do-work",
		title: "learnCardToolsTitle",
		body: () => "learnCardToolsBody",
		demo: { before: "learnCardToolsDemoBefore", after: "learnCardToolsDemoAfter" },
		exactCalls: () => [READ_EXACT],
		hardPrereq: ctx => (hasTool(ctx, "read") ? undefined : M.learnNoReadTool),
		completion: ctx => hasToolResult(ctx),
		actions: [
			toolPrefill("read", "learnActionTryRead", "Read local://learn/demo/greeting.py and explain what greet does."),
		],
	},
	{
		id: "edits",
		chapter: "do-work",
		title: "learnCardEditsTitle",
		body: () => "learnCardEditsBody",
		demo: { before: "learnCardEditsDemoBefore", after: "learnCardEditsDemoAfter" },
		exactCalls: (_ctx, tag) => [editExactCall(tag)],
		hardPrereq: ctx =>
			hasTool(ctx, "edit") && resolveEditMode(ctx.viewSession) !== "none" ? undefined : M.learnNoEditTool,
		completion: ctx => hasToolCall(ctx, "edit") || hasToolCall(ctx, "write"),
		actions: [
			toolPrefill(
				"edit",
				"learnActionTryEdit",
				'Change "Hello" to "Hi" in local://learn/demo/greeting.py, show the diff, and read the file back.',
			),
		],
	},
	{
		id: "shell",
		chapter: "do-work",
		title: "learnCardShellTitle",
		body: ctx => (pythonAvailable(ctx) ? "learnCardShellBody" : "learnCardShellBodyNoPython"),
		demo: { before: "learnCardShellDemo" },
		hardPrereq: ctx => (hasTool(ctx, "bash") ? undefined : M.learnNoBashTool),
		completion: ctx => hasExecRun(ctx),
		actions: [
			toolPrefill("shell", "learnActionTryShell", "!printf 'hello from Zeta\\n'"),
			{
				...toolPrefill("python", "learnActionTryPython", '$print("hello from Zeta")'),
				disabledReason: ctx =>
					ctx.safeMode ? M.learnSafeModeNote : pythonAvailable(ctx) ? undefined : M.learnPythonUnavailable,
			},
		],
	},
	{
		id: "plan",
		chapter: "do-work",
		title: "learnCardPlanTitle",
		body: () => "learnCardPlanBody",
		demo: { before: "learnCardPlanDemo" },
		hardPrereq: ctx => (ctx.vibeModeEnabled || ctx.teamModeEnabled ? M.learnNeedsIdleMode : undefined),
		prereqDetail: ctx =>
			ctx.planModeEnabled || ctx.goalModeEnabled
				? M.learnPlanAlreadyActive
				: ctx.vibeModeEnabled || ctx.teamModeEnabled
					? M.learnNeedsIdleMode
					: undefined,
		completion: ctx => ctx.planModeEnabled || ctx.goalModeEnabled || commandUsed("plan"),
		actions: [
			toolPrefill(
				"plan",
				"learnActionTryPlan",
				"/plan Add a --json flag to local://learn/demo/greeting.py and update its test.",
			),
			{
				id: "plan-review",
				label: "learnActionOpenPlanReview",
				kind: "prefill",
				prompt: "/plan-review",
				disabledReason: ctx => (ctx.planModeEnabled || ctx.goalModeEnabled ? undefined : M.learnPlanNotActive),
			},
		],
	},
	{
		id: "todo",
		chapter: "keep-control",
		title: "learnCardTodoTitle",
		body: () => "learnCardTodoBody",
		demo: { before: "learnCardTodoDemo" },
		hardPrereq: ctx =>
			cfgTodoEnabled.get(ctx.settings) && hasTool(ctx, "todo") ? undefined : M.learnNeedsTodosEnabled,
		completion: ctx => hasToolCall(ctx, "todo"),
		actions: [
			toolPrefill(
				"todo",
				"learnActionTryTodo",
				"Make a three-step todo for adding a --json flag to local://learn/demo/greeting.py, then start the first step.",
			),
			{ id: "todo-command", label: "learnActionOpenTodo", kind: "prefill", prompt: "/todo" },
		],
	},
	{
		id: "board",
		chapter: "keep-control",
		title: "learnCardBoardTitle",
		body: () => "learnCardBoardBody",
		demo: { before: "learnCardBoardDemo" },
		exactCalls: () => BOARD_EXACT,
		exactCallPlural: true,
		hardPrereq: ctx => (hasTool(ctx, "board") ? undefined : M.learnNeedsBoardTool),
		prereqDetail: ctx => (hasTool(ctx, "board") ? undefined : M.learnBoardToolReason),
		completion: ctx => hasToolCall(ctx, "board"),
		actions: [
			{
				id: "board-page",
				label: "learnActionOpenBoardPage",
				kind: "prefill",
				prompt: "/pages board",
				allowWhenLocked: true,
			},
			{
				...toolPrefill(
					"board",
					"learnActionTryBoardCard",
					'Create a board card "Write a changelog" in todo, then move "add-json-flag" to done.',
				),
				warning: ctx => M.learnBoardWriteWarningFmt.replace("%s", ctx.sessionManager.getCwd()),
				disabledReason: ctx =>
					ctx.safeMode ? M.learnSafeModeNote : hasTool(ctx, "board") ? undefined : M.learnNeedsBoardTool,
			},
		],
	},
	{
		id: "sessions",
		chapter: "keep-control",
		title: "learnCardSessionsTitle",
		body: () => "learnCardSessionsBody",
		demo: { before: "learnCardSessionsDemo" },
		hardPrereq: ctx => (ctx.sessionManager.isSessionOnDisk() ? undefined : M.learnNoSessionFile),
		completion: () => commandUsed("resume") || commandUsed("tree") || commandUsed("history"),
		actions: [
			{
				id: "resume",
				label: "learnActionTryResume",
				kind: "prefill",
				prompt: "/resume",
				allowWhenLocked: true,
			},
			{
				id: "btw",
				label: "learnActionTryBtw",
				kind: "prefill",
				prompt: "/btw What does the demo project do?",
				allowWhenLocked: true,
			},
			{
				id: "history",
				label: "learnActionOpenHistory",
				kind: "prefill",
				prompt: "/history",
				allowWhenLocked: true,
			},
		],
	},
	{
		id: "agents",
		chapter: "go-further",
		title: "learnCardAgentsTitle",
		body: () => "learnCardAgentsBody",
		demo: { before: "learnCardAgentsDemoBefore", after: "learnCardAgentsDemoAfter" },
		exactCalls: () => [TASK_EXACT],
		hardPrereq: ctx => (hasTool(ctx, "task") ? undefined : M.learnNeedsTaskTool),
		completion: ctx => hintUsage.get("agents") > 0 || hasToolCall(ctx, "task"),
		actions: [
			{ id: "hub", label: "learnActionOpenAgentHub", kind: "openAgentHub" },
			{
				...toolPrefill(
					"task",
					"learnActionTrySubagent",
					"Send a scout subagent to list the public functions in local://learn/demo/greeting.py; do not edit anything.",
				),
				warning: () => M.learnAgentTokenWarning,
				disabledReason: ctx =>
					ctx.safeMode ? M.learnSafeModeNote : hasTool(ctx, "task") ? undefined : M.learnNeedsTaskTool,
			},
		],
	},
	{
		id: "usage",
		chapter: "go-further",
		title: "learnCardUsageTitle",
		body: () => "learnCardUsageBody",
		demo: { before: "learnCardUsageDemoBefore", after: "learnCardUsageDemoAfter" },
		hardPrereq: ctx => (ctx.viewSession.messages.length > 0 ? undefined : M.learnNeedsMessage),
		completion: () => commandUsed("usage") || commandUsed("compact") || commandUsed("shake"),
		actions: [
			{
				id: "usage",
				label: "learnActionTryUsage",
				kind: "prefill",
				prompt: "/usage",
				disabledReason: ctx => (ctx.viewSession.messages.length > 0 ? undefined : M.learnNeedsMessage),
			},
			{
				id: "shake",
				label: "learnActionTryShake",
				kind: "prefill",
				prompt: "/shake",
				disabledReason: ctx =>
					ctx.viewSession.messages.length === 0
						? M.learnNeedsMessage
						: hasToolResult(ctx) || hasExecRun(ctx)
							? undefined
							: M.learnNeedsToolOutput,
			},
		],
	},
];

const CARD_BY_ID = new Map(TEACHING_CARD_IDS.map(id => [id, TEACHING_CARDS.find(card => card.id === id)!]));

export function teachingCard(id: TeachingCardId): TeachingCardSpec {
	return CARD_BY_ID.get(id)!;
}

export function cardIndex(id: TeachingCardId): number {
	return TEACHING_CARD_IDS.indexOf(id);
}

export function isCardDone(ctx: TeachingState, id: TeachingCardId): boolean {
	return hintUsage.get(doneName(id)) > 0;
}

export function isCardLocked(ctx: TeachingState, id: TeachingCardId): boolean {
	return teachingCard(id).hardPrereq(ctx) !== undefined;
}

export function readyCount(ctx: TeachingState): number {
	return TEACHING_CARD_IDS.filter(id => !isCardLocked(ctx, id)).length;
}

/** The card the deck preselects and marks with `→`. */
export function recommendedCard(ctx: TeachingState): TeachingCardId {
	if (hintUsage.get("learn") === 0) return "start";
	if (!isCardDone(ctx, "start")) return "start";
	if (!isCardDone(ctx, "composer")) return "composer";
	if (noReasoning(ctx) === false && hintUsage.get("effort") === 0 && !isCardLocked(ctx, "model")) return "model";
	const turns = userTurns(ctx);
	if (turns >= 2 && !ctx.planModeEnabled && !ctx.goalModeEnabled && !isCardLocked(ctx, "plan")) {
		if (!isCardDone(ctx, "plan")) return "plan";
	}
	const context = ctx.viewSession.getContextUsage?.();
	if ((context?.percent ?? 0) >= 50 && !isCardDone(ctx, "usage") && !isCardLocked(ctx, "usage")) return "usage";
	for (const card of TEACHING_CARDS) {
		if (!isCardDone(ctx, card.id) && !isCardLocked(ctx, card.id)) return card.id;
	}
	return "start";
}

/** Credit cards whose feature was already used, once per card. */
export function autoCredit(ctx: TeachingState): void {
	for (const card of TEACHING_CARDS) {
		if (hintUsage.get(doneName(card.id)) > 0) continue;
		if (card.completion(ctx)) hintUsage.record(doneName(card.id));
	}
}

/** Actions with unavailable entries filtered out, for the deck's action menu. */
export function availableActions(
	ctx: TeachingState,
	card: TeachingCardSpec,
): ReadonlyArray<{ action: TeachingActionSpec; disabledReason?: string; warning?: string }> {
	return card.actions.map(action => ({
		action,
		disabledReason: action.disabledReason?.(ctx),
		warning: action.warning?.(ctx),
	}));
}
