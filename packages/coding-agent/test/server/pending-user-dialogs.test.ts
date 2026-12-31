/**
 * The Factory's "needs you" producer: a wrapper records exactly the answerable
 * extension-UI dialogs that are open, and drops the row as soon as the dialog
 * settles. No dialog, no row.
 */
import { describe, expect, test } from "bun:test";
import type { AgentSession } from "@linxiraos/zeta/session/agent-session";
import { AgentSessionWrapper } from "../../src/server/web-gateway/agents";

function fakeSession(): AgentSession {
	const noop = (): void => {};
	return {
		model: null,
		agent: { state: { systemPrompt: [], thinkingLevel: undefined }, hasQueuedMessages: () => false },
		isStreaming: false,
		isCompacting: false,
		isBashRunning: false,
		hasAdmittedSubmission: false,
		autoCompactionEnabled: true,
		autoRetryEnabled: true,
		settings: { "compaction.enabled": false },
		sessionManager: {
			getSessionName: () => "test",
			getCwd: () => process.cwd(),
			onEntryAppended: undefined,
			buildSessionContext: () => ({ mode: "none" }),
			getLeafId: () => null,
		},
		goalRuntime: { clearAccounting: noop },
		getQueuedMessages: () => ({ steering: [], followUp: [], liveSteered: 0 }),
		getPlanModeState: () => undefined,
		getGoalModeState: () => undefined,
		getVibeModeState: () => undefined,
		getTeamModeState: () => undefined,
		isGuidedGoalInterviewActive: () => false,
		getTodoPhases: () => [],
		getActiveToolNames: () => [],
		getContextUsage: () => undefined,
		getStateVersion: () => 1,
		setGoalModeState: noop,
		subscribe: () => noop,
		setBeforeNextUserTurn: noop,
		setAfterUserTurn: noop,
		registerSessionChangeCallback: () => noop,
		addDisposer: noop,
	} as unknown as AgentSession;
}

function wrapper(): AgentSessionWrapper {
	return new AgentSessionWrapper(fakeSession(), "pending-dialog-session", null);
}

describe("pending user dialogs", () => {
	test("records an open answerable dialog with the producer's method", () => {
		const session = wrapper();
		session.dispatchUiRequest({
			type: "extension_ui_request",
			id: "req-ask",
			method: "ask",
			questions: [],
		});
		const dialogs = session.pendingUserDialogs();
		expect(dialogs).toHaveLength(1);
		expect(dialogs[0]).toMatchObject({ id: "req-ask", method: "ask" });
		expect(Number.isFinite(dialogs[0]?.since)).toBe(true);
	});

	test("ignores fire-and-forget frames and drops a dialog once it settles", () => {
		const session = wrapper();
		session.dispatchUiRequest({ type: "extension_ui_request", id: "note", method: "notify", message: "hi" });
		expect(session.pendingUserDialogs()).toEqual([]);

		session.registerUiRequest(
			"req-confirm",
			() => {},
			() => {},
		);
		session.dispatchUiRequest({
			type: "extension_ui_request",
			id: "req-confirm",
			method: "confirm",
			title: "Run it?",
			message: "details never projected",
		});
		expect(session.pendingUserDialogs().map(dialog => dialog.method)).toEqual(["confirm"]);

		expect(session.resolveUiRequest("req-confirm", { cancelled: true })).toBe(true);
		expect(session.pendingUserDialogs()).toEqual([]);
	});
});
