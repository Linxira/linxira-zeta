import { afterEach, beforeAll, describe, expect, it, vi } from "bun:test";
import * as path from "node:path";
import { resetSettingsForTest, Settings } from "@linxiraos/zeta/config/settings";
import { EventController } from "@linxiraos/zeta/modes/controllers/event-controller";
import type { AgentSessionEvent } from "@linxiraos/zeta/session/agent-session";
import type { AnswerArtifactView } from "../../../src/ui/dock/answer-pin";
import { initTheme } from "../../../src/ui/theme/service";
import { createInteractiveModeContext } from "../../helpers/interactive-mode-context";

beforeAll(async () => {
	initTheme();
	await Settings.init({ inMemory: true, cwd: process.cwd() });
});

afterEach(() => {
	resetSettingsForTest();
	vi.restoreAllMocks();
});

function artifact(name: string, source: AnswerArtifactView["source"] = "agent"): AnswerArtifactView {
	return {
		url: `answer://${name}.md`,
		path: path.resolve(".zeta", "answer", `${name}.md`),
		format: "markdown",
		source,
		createdAt: 1_700_000_000_000,
		size: 100,
	};
}

function toolEnd(toolCallId: string, toolName: string, details: unknown, isError = false): AgentSessionEvent {
	return {
		type: "tool_execution_end",
		toolCallId,
		toolName,
		result: { content: [{ type: "text", text: "ok" }], details },
		isError,
	} as Extract<AgentSessionEvent, { type: "tool_execution_end" }>;
}

describe("EventController answer artifacts", () => {
	it("presents details.answer and details.answers through presentAnswerArtifact, skipping errors", async () => {
		const presented: AnswerArtifactView[] = [];
		const ctx = createInteractiveModeContext({
			presentAnswerArtifact: artifact => {
				presented.push(artifact);
			},
		});
		const controller = new EventController(ctx);
		const direct = artifact("direct");
		const bashAnswer = artifact("bash", "btw");
		const failed = artifact("failed");
		await controller.handleEvent(toolEnd("w1", "write", { answer: direct }));
		await controller.handleEvent(toolEnd("b1", "bash", { answers: [bashAnswer] }));
		await controller.handleEvent(toolEnd("w2", "write", { answer: failed }, true));
		expect(presented).toEqual([direct, bashAnswer]);
		controller.dispose();
	});
});
