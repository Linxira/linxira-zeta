import { describe, expect, it } from "bun:test";
import type { AgentMessage } from "@linxiraos/pi-agent-core";
import type { AssistantMessage, Usage } from "@linxiraos/pi-ai";
import { type TranscriptRecord, TranscriptRecordKind } from "@linxiraos/pi-natives";
import {
	renderTranscriptMessages,
	renderTranscriptRecords,
	TRANSCRIPT_GROUPS,
	type TranscriptDetails,
	type TranscriptViewOptions,
} from "@linxiraos/zeta/session/transcript-view";

const USAGE: Usage = {
	input: 0,
	output: 0,
	cacheRead: 0,
	cacheWrite: 0,
	totalTokens: 0,
	cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
};

/** The default history/session detail: full user and reply text, folded calls, no results. */
const BASE_DETAIL: TranscriptDetails = {
	user: "full",
	assistant: "full",
	thinking: "omit",
	call: "normal",
	result: "omit",
};

function user(text: string, at: number, extra: Record<string, unknown> = {}): AgentMessage {
	return { role: "user", content: [{ type: "text", text }], timestamp: at, ...extra } as AgentMessage;
}

function assistant(
	content: AssistantMessage["content"],
	stopReason: AssistantMessage["stopReason"],
	at: number,
): AssistantMessage {
	return {
		role: "assistant",
		content,
		api: "anthropic-messages",
		provider: "anthropic",
		model: "test-model",
		usage: USAGE,
		stopReason,
		timestamp: at,
	};
}

function toolResult(toolCallId: string, toolName: string, text: string, at: number, isError = false): AgentMessage {
	return {
		role: "toolResult",
		toolCallId,
		toolName,
		content: [{ type: "text", text }],
		isError,
		timestamp: at,
	} as AgentMessage;
}

function options(overrides: Partial<TranscriptViewOptions> = {}): TranscriptViewOptions {
	return {
		budget: Number.POSITIVE_INFINITY,
		detail: BASE_DETAIL,
		turns: undefined,
		window: undefined,
		title: "Transcript",
		group: "turn",
		...overrides,
	};
}

function record(kind: TranscriptRecordKind, at: number, fields: Partial<TranscriptRecord> = {}): TranscriptRecord {
	return { at, kind, ...fields };
}

describe("grouped transcript turns", () => {
	it("groups an initial prompt, mid-run steering, and the run's final reply into one turn", () => {
		const messages: AgentMessage[] = [
			user("initial request", 1_000),
			assistant(
				[
					{ type: "text", text: "checking the config" },
					{ type: "toolCall", id: "call-1", name: "read", arguments: { path: "src/config.ts" } },
				],
				"toolUse",
				2_000,
			),
			toolResult("call-1", "read", "const config = 1;", 3_000),
			user("also check the tests", 4_000, { steering: true }),
			assistant([{ type: "text", text: "final answer" }], "stop", 5_000),
			user("next request", 6_000),
			assistant([{ type: "text", text: "next answer" }], "stop", 7_000),
		];

		const view = renderTranscriptMessages(messages, options());
		expect(view.turns).toBe(2);
		expect(view.text).toContain("2 turns");
		expect(view.text).toContain("user: initial request");
		expect(view.text).toContain("user (steer): also check the tests");
		expect(view.text).toContain("assistant: final answer");
		expect(view.text).toContain("[1 earlier assistant message folded]");
		expect(view.text).not.toContain("checking the config");
		expect(view.text).toMatch(/call read: src\/config\.ts · ✓17/);
		expect(view.text).not.toContain("no final reply");
		expect(view.text).toContain("user: next request");
		expect(view.text).toContain("assistant: next answer");

		const order = ["user: initial request", "user (steer): also check the tests", "assistant: final answer"].map(
			part => view.text.indexOf(part),
		);
		expect(order.every(index => index >= 0)).toBe(true);
		expect([...order].sort((a, b) => a - b)).toEqual(order);
	});

	it("groups unflagged mid-run additions from messages and scanner records", () => {
		const messages: AgentMessage[] = [
			user("first", 1_000),
			assistant(
				[{ type: "toolCall", id: "c1", name: "bash", arguments: { command: "bun test" } }],
				"toolUse",
				2_000,
			),
			toolResult("c1", "bash", "ok", 3_000),
			user("mid-run addition", 4_000),
			assistant([{ type: "text", text: "done" }], "stop", 5_000),
		];

		const fromMessages = renderTranscriptMessages(messages, options());
		expect(fromMessages.turns).toBe(1);
		expect(fromMessages.text).toContain("user: first");
		expect(fromMessages.text).toContain("user (follow-up): mid-run addition");
		expect(fromMessages.text).toContain("assistant: done");

		const records: TranscriptRecord[] = [
			record(TranscriptRecordKind.User, 1_000, { text: "first", entry: "u1" }),
			record(TranscriptRecordKind.Assistant, 2_000, { text: "working", entry: "a1" }),
			record(TranscriptRecordKind.Call, 2_000, {
				tool: "read",
				callId: "c1",
				args: JSON.stringify({ path: "src/a.ts" }),
				entry: "a1",
			}),
			record(TranscriptRecordKind.Result, 3_000, {
				tool: "read",
				callId: "c1",
				text: "contents",
				isError: false,
			}),
			record(TranscriptRecordKind.User, 4_000, { text: "mid-run addition", entry: "u2" }),
			record(TranscriptRecordKind.Assistant, 5_000, { text: "final answer", entry: "a2" }),
		];

		const fromRecords = renderTranscriptRecords(records, options());
		expect(fromRecords.turns).toBe(1);
		expect(fromRecords.text).toContain("user: first");
		expect(fromRecords.text).toContain("user (mid-run): mid-run addition");
		expect(fromRecords.text).toContain("assistant: final answer");
		expect(fromRecords.text).toContain("[1 earlier assistant message folded]");
		expect(fromRecords.text).not.toContain("working");
	});

	it("keeps multiple user messages in order with their sources and composes with only=user", () => {
		const messages: AgentMessage[] = [
			user("first prompt", 1_000),
			assistant([{ type: "toolCall", id: "c1", name: "bash", arguments: { command: "echo 1" } }], "toolUse", 2_000),
			toolResult("c1", "bash", "1", 3_000),
			user("steer prompt", 4_000, { steering: true }),
			assistant([{ type: "toolCall", id: "c2", name: "read", arguments: { path: "a.ts" } }], "toolUse", 5_000),
			toolResult("c2", "read", "a", 6_000),
			user("follow-up prompt", 7_000),
			assistant([{ type: "text", text: "final reply" }], "stop", 8_000),
		];

		const grouped = renderTranscriptMessages(messages, options());
		expect(grouped.turns).toBe(1);
		expect(grouped.text.match(/#1 · /g)?.length).toBe(3);
		const order = [
			"user: first prompt",
			"user (steer): steer prompt",
			"user (follow-up): follow-up prompt",
			"assistant: final reply",
		].map(part => grouped.text.indexOf(part));
		expect(order.every(index => index >= 0)).toBe(true);
		expect([...order].sort((a, b) => a - b)).toEqual(order);

		const only = renderTranscriptMessages(messages, options({ only: "user" }));
		expect(only.turns).toBe(1);
		expect(only.text).toContain("Detail: user full, assistant omit, thinking omit, call omit, result omit");
		expect(only.text).toContain("user: first prompt");
		expect(only.text).toContain("user (steer): steer prompt");
		expect(only.text).toContain("user (follow-up): follow-up prompt");
		expect(only.text).not.toContain("final reply");
		expect(only.text).not.toMatch(/^call /m);
		expect(only.text).not.toContain("earlier assistant");
		const onlyOrder = ["user: first prompt", "user (steer): steer prompt", "user (follow-up): follow-up prompt"].map(
			part => only.text.indexOf(part),
		);
		expect([...onlyOrder].sort((a, b) => a - b)).toEqual(onlyOrder);
	});

	it("reopens the same turn when steering lands after a final-looking reply", () => {
		const messages: AgentMessage[] = [
			user("start", 1_000),
			assistant([{ type: "text", text: "first answer" }], "stop", 2_000),
			user("actually also this", 3_000, { steering: true }),
			assistant([{ type: "text", text: "revised answer" }], "stop", 4_000),
		];

		const view = renderTranscriptMessages(messages, options());
		expect(view.turns).toBe(1);
		expect(view.text).toContain("user: start");
		expect(view.text).toContain("user (steer): actually also this");
		expect(view.text).toContain("assistant: revised answer");
		expect(view.text).not.toContain("first answer");
		expect(view.text).toContain("[1 earlier assistant message folded]");
		expect(view.text).not.toContain("no final reply");
	});

	it("folds tools by detail policy and keeps raw detail at detail=full or without grouping", () => {
		const messages: AgentMessage[] = [
			user("update files", 1_000),
			assistant(
				[
					{ type: "text", text: "editing" },
					{
						type: "toolCall",
						id: "c-write",
						name: "write",
						arguments: { path: "src/a.ts", content: "RAW-WRITE-CONTENT" },
					},
					{ type: "toolCall", id: "c-read-1", name: "read", arguments: { path: "src/a.ts" } },
					{ type: "toolCall", id: "c-read-2", name: "read", arguments: { path: "src/b.ts" } },
					{ type: "toolCall", id: "c-bash", name: "bash", arguments: { command: "bun test" } },
				],
				"toolUse",
				2_000,
			),
			toolResult("c-write", "write", "wrote", 3_000),
			toolResult("c-read-1", "read", "A-CONTENT", 4_000),
			toolResult("c-read-2", "read", "B-CONTENT", 5_000),
			toolResult("c-bash", "bash", "RAW-BASH-OUTPUT", 6_000),
			assistant([{ type: "text", text: "all done" }], "stop", 7_000),
		];

		const normal = renderTranscriptMessages(messages, options());
		expect(normal.text).toContain("call write: src/a.ts · ✓5");
		expect(normal.text).toMatch(/call read ×2: src\/\{a\.ts, b\.ts\} · ✓18/);
		expect(normal.text).toContain("call bash: bun test · ✓15");
		expect(normal.text).not.toContain("RAW-WRITE-CONTENT");
		expect(normal.text).not.toContain("RAW-BASH-OUTPUT");
		expect(normal.text).not.toContain("A-CONTENT");
		expect(normal.text).not.toContain("editing");
		expect(normal.text).toContain("[1 earlier assistant message folded]");
		expect(normal.text).toContain("assistant: all done");

		const folded = renderTranscriptMessages(messages, options({ detail: { call: "brief", result: "omit" } }));
		expect(folded.text).toContain("calls: write ✓5, read ×2 ✓18, bash ✓15");
		expect(folded.text).not.toContain("src/a.ts");
		expect(folded.text).not.toContain("RAW-WRITE-CONTENT");

		const full = renderTranscriptMessages(messages, options({ detail: "full" }));
		expect(full.text).toContain('"path":"src/a.ts"');
		expect(full.text).toContain("RAW-WRITE-CONTENT");
		expect(full.text).toContain("A-CONTENT");
		expect(full.text).toContain("RAW-BASH-OUTPUT");
		expect(full.text).toContain("assistant: all done");
		expect(full.text).toContain("[1 earlier assistant message folded]");
		expect(full.text).not.toContain("editing");

		const old = renderTranscriptMessages(messages, options({ detail: "full", group: undefined }));
		expect(old.turns).toBe(1);
		expect(old.text).toContain("assistant: editing");
		expect(old.text).toContain("assistant: all done");
		expect(old.text).not.toContain("earlier assistant message folded");
	});

	it("emits an explicit no-final-reply marker for aborted or interrupted runs", () => {
		const aborted: AgentMessage[] = [
			user("start work", 1_000),
			assistant([{ type: "toolCall", id: "c1", name: "read", arguments: { path: "src/a.ts" } }], "toolUse", 2_000),
			toolResult("c1", "read", "contents", 3_000),
			assistant([], "aborted", 4_000),
			user("try again", 5_000),
			assistant([{ type: "text", text: "second answer" }], "stop", 6_000),
		];

		const view = renderTranscriptMessages(aborted, options());
		expect(view.turns).toBe(2);
		expect(view.text).toContain("user: start work");
		expect(view.text).toMatch(/call read: src\/a\.ts · ✓8/);
		expect(view.text).toContain("[no final reply — aborted]");
		expect(view.text.match(/^assistant:/gm)?.length).toBe(1);
		expect(view.text.indexOf("[no final reply — aborted]")).toBeLessThan(view.text.indexOf("user: try again"));
		expect(view.text).toContain("user: try again");
		expect(view.text).toContain("assistant: second answer");

		const open = renderTranscriptMessages(
			[
				user("started", 1_000),
				assistant(
					[{ type: "toolCall", id: "c1", name: "bash", arguments: { command: "sleep 60" } }],
					"toolUse",
					2_000,
				),
				toolResult("c1", "bash", "done", 3_000),
			],
			options(),
		);
		expect(open.turns).toBe(1);
		expect(open.text).toContain("[no final reply — aborted/interrupted]");
		expect(open.text).not.toMatch(/^assistant:/gm);

		const partial = renderTranscriptMessages(
			[user("write something", 1_000), assistant([{ type: "text", text: "partial draft" }], "aborted", 2_000)],
			options(),
		);
		expect(partial.text).toContain("assistant (aborted): partial draft");
		expect(partial.text).toContain("[no final reply — aborted]");
		expect(partial.text).not.toContain("[no final reply — aborted/interrupted]");

		const records: TranscriptRecord[] = [
			record(TranscriptRecordKind.User, 1_000, { text: "start", entry: "u1" }),
			record(TranscriptRecordKind.Assistant, 2_000, { text: "working", entry: "a1" }),
			record(TranscriptRecordKind.Call, 2_000, {
				tool: "read",
				callId: "c1",
				args: JSON.stringify({ path: "a.ts" }),
				entry: "a1",
			}),
			record(TranscriptRecordKind.Result, 3_000, {
				tool: "read",
				callId: "c1",
				text: "abc",
				isError: false,
			}),
		];
		const fromRecords = renderTranscriptRecords(records, options());
		expect(fromRecords.turns).toBe(1);
		expect(fromRecords.text).toContain("[1 earlier assistant message folded]");
		expect(fromRecords.text).toContain("[no final reply — aborted/interrupted]");
		expect(fromRecords.text).not.toContain("assistant: working");
	});

	it("shows only the final visible reply for a run with multiple assistant messages", () => {
		const messages: AgentMessage[] = [
			user("investigate", 1_000),
			assistant(
				[
					{ type: "text", text: "step one" },
					{ type: "toolCall", id: "c1", name: "read", arguments: { path: "src/a.ts" } },
				],
				"toolUse",
				2_000,
			),
			toolResult("c1", "read", "A", 3_000),
			assistant(
				[
					{ type: "text", text: "step two" },
					{ type: "toolCall", id: "c2", name: "bash", arguments: { command: "bun test" } },
				],
				"toolUse",
				4_000,
			),
			toolResult("c2", "bash", "ok", 5_000),
			assistant([{ type: "text", text: "final answer" }], "stop", 6_000),
		];

		const view = renderTranscriptMessages(messages, options());
		expect(view.turns).toBe(1);
		expect(view.text).toContain("[2 earlier assistant messages folded]");
		expect(view.text).toContain("assistant: final answer");
		expect(view.text).not.toContain("step one");
		expect(view.text).not.toContain("step two");
		expect(view.text).toContain("call read: src/a.ts · ✓1");
		expect(view.text).toContain("call bash: bun test · ✓2");

		const order = [
			"user: investigate",
			"[2 earlier assistant messages folded]",
			"call read: src/a.ts",
			"call bash: bun test",
			"assistant: final answer",
		].map(part => view.text.indexOf(part));
		expect(order.every(index => index >= 0)).toBe(true);
		expect([...order].sort((a, b) => a - b)).toEqual(order);

		const fullAssistant = renderTranscriptMessages(messages, options({ detail: { assistant: "full" } }));
		expect(fullAssistant.text).toContain("assistant: final answer");
		expect(fullAssistant.text).not.toContain("step one");
		expect(fullAssistant.text).not.toContain("step two");
	});

	it("composes with turns, time windows, only=user, and budget", () => {
		const base = 1_700_000_000_000;
		const messages: AgentMessage[] = [
			user("turn one initial", base + 1_000),
			assistant(
				[{ type: "toolCall", id: "c1", name: "read", arguments: { path: "a.ts" } }],
				"toolUse",
				base + 2_000,
			),
			toolResult("c1", "read", "a", base + 3_000),
			user("turn one steer", base + 4_000, { steering: true }),
			assistant([{ type: "text", text: "turn one final" }], "stop", base + 5_000),
			user("turn two initial", base + 10_000),
			assistant([{ type: "text", text: "turn two final" }], "stop", base + 11_000),
			user("turn three initial", base + 20_000),
			assistant([{ type: "text", text: "turn three final" }], "stop", base + 21_000),
		];

		const first = renderTranscriptMessages(messages, options({ turns: 1 }));
		expect(first.turns).toBe(3);
		expect(first.text).toContain("turn 1 of 3");
		expect(first.text).toContain("user: turn one initial");
		expect(first.text).toContain("user (steer): turn one steer");
		expect(first.text).toContain("assistant: turn one final");
		expect(first.text).not.toContain("turn two initial");
		expect(first.text).not.toContain("turn three initial");

		const last = renderTranscriptMessages(messages, options({ turns: -1 }));
		expect(last.text).toContain("turn 3 of 3");
		expect(last.text).toContain("user: turn three initial");
		expect(last.text).not.toContain("turn one initial");

		const range = renderTranscriptMessages(messages, options({ turns: [2, 3] }));
		expect(range.text).toContain("turns 2–3 of 3");
		expect(range.text).toContain("turn two final");
		expect(range.text).toContain("turn three final");
		expect(range.text).not.toContain("turn one initial");

		const windowed = renderTranscriptMessages(
			messages,
			options({ window: { since: base + 4_000, until: base + 5_000 } }),
		);
		expect(windowed.turns).toBe(3);
		expect(windowed.text).toContain("user: turn one initial");
		expect(windowed.text).toContain("user (steer): turn one steer");
		expect(windowed.text).toContain("assistant: turn one final");
		expect(windowed.text).not.toContain("turn two initial");

		const emptyWindow = renderTranscriptMessages(
			messages,
			options({ window: { since: base + 6_000, until: base + 9_000 } }),
		);
		expect(emptyWindow.text).toContain("no turn selected of 3 turns");

		const onlyUsers = renderTranscriptMessages(messages, options({ turns: 1, only: "user" }));
		expect(onlyUsers.text).toContain("Detail: user full, assistant omit, thinking omit, call omit, result omit");
		expect(onlyUsers.text).toContain("user: turn one initial");
		expect(onlyUsers.text).toContain("user (steer): turn one steer");
		expect(onlyUsers.text).not.toContain("turn one final");
		expect(onlyUsers.text).not.toContain("call read");

		const long = "x".repeat(2_000);
		const budgeted = renderTranscriptMessages(
			[
				user(`initial ${long}`, base + 1_000),
				assistant(
					[{ type: "toolCall", id: "c1", name: "read", arguments: { path: "a.ts" } }],
					"toolUse",
					base + 2_000,
				),
				toolResult("c1", "read", "a".repeat(500), base + 3_000),
				user(`steer ${long}`, base + 4_000, { steering: true }),
				assistant([{ type: "text", text: `final ${long}` }], "stop", base + 5_000),
			],
			options({ detail: "auto", budget: 500 }),
		);
		expect(budgeted.text.length).toBeLessThanOrEqual(500);
		expect(budgeted.text).toContain("Detail:");
		expect(budgeted.omitted).toBeGreaterThan(0);
		expect(budgeted.text).toContain("dropped from the middle");
		expect(budgeted.text).toMatch(/\[… \d+ records? dropped/);

		const abortedBudget = renderTranscriptMessages(
			[
				user(`initial ${long}`, base + 1_000),
				assistant(
					[{ type: "toolCall", id: "c1", name: "read", arguments: { path: "a.ts" } }],
					"toolUse",
					base + 2_000,
				),
				toolResult("c1", "read", "a".repeat(500), base + 3_000),
				user(`steer ${long}`, base + 4_000, { steering: true }),
				assistant([], "aborted", base + 5_000),
			],
			options({ detail: "auto", budget: 500 }),
		);
		expect(abortedBudget.text.length).toBeLessThanOrEqual(500);
		expect(abortedBudget.text).toContain("[no final reply — aborted]");
	});

	it("keeps records before the first user prompt as their own ungrouped turn", () => {
		const records: TranscriptRecord[] = [
			record(TranscriptRecordKind.Assistant, 500, { text: "preamble", entry: "a0" }),
			record(TranscriptRecordKind.User, 1_000, { text: "question", entry: "u1" }),
			record(TranscriptRecordKind.Assistant, 2_000, { text: "answer", entry: "a1" }),
		];
		const view = renderTranscriptRecords(records, options());
		expect(view.turns).toBe(1);
		expect(view.text).toContain("assistant: preamble");
		expect(view.text).toContain("user: question");
		expect(view.text).toContain("assistant: answer");
		expect(view.text).not.toContain("earlier assistant message folded");
		expect(view.text).not.toContain("no final reply");
	});

	it("leaves default transcript rendering unchanged", () => {
		const messages: AgentMessage[] = [
			user("hello", 1_000),
			assistant([{ type: "text", text: "hi" }], "stop", 2_000),
			user("again", 3_000),
			assistant([{ type: "text", text: "yes" }], "stop", 4_000),
		];
		const plain = renderTranscriptMessages(messages, options({ group: undefined }));
		const grouped = renderTranscriptMessages(messages, options());
		expect(grouped.turns).toBe(plain.turns);
		expect(grouped.text).toBe(plain.text);

		const records: TranscriptRecord[] = [
			record(TranscriptRecordKind.User, 1_000, { text: "hello", entry: "u1" }),
			record(TranscriptRecordKind.Assistant, 2_000, { text: "hi", entry: "a1" }),
			record(TranscriptRecordKind.User, 3_000, { text: "again", entry: "u2" }),
			record(TranscriptRecordKind.Assistant, 4_000, { text: "yes", entry: "a2" }),
		];
		expect(renderTranscriptRecords(records, options()).text).toBe(
			renderTranscriptRecords(records, options({ group: undefined })).text,
		);
		expect(TRANSCRIPT_GROUPS).toContain("turn");
	});
});
