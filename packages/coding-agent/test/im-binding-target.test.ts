import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { imBindingTargetError, isEligibleImBindingTarget } from "../src/channels/im-binding-target";
import { AgentRegistry, type AgentRef } from "../src/registry/agent-registry";

let ids: string[] = [];

function register(id: string, kind: "main" | "sub", parentId?: string, longTerm?: boolean): AgentRef {
	const ref = AgentRegistry.global().register({
		id,
		displayName: id,
		kind,
		...(parentId ? { parentId } : {}),
		...(longTerm ? { longTerm: true } : {}),
		status: "idle",
		session: null,
	});
	ids.push(id);
	return ref;
}

beforeEach(() => {
	ids = [];
	AgentRegistry.resetGlobalForTests();
});

afterEach(() => {
	for (const id of ids) AgentRegistry.global().unregister(id);
	AgentRegistry.resetGlobalForTests();
});

describe("IM binding targets (ADR-0233)", () => {
	test("main agents and direct long-term children are eligible; ordinary subagents are rejected", () => {
		const main = register("Main-1", "main");
		const direct = register("Worker-direct", "sub", main.id, true);
		const ordinary = register("Worker-ordinary", "sub", main.id);
		const nested = register("Worker-nested", "sub", direct.id, true);

		expect(isEligibleImBindingTarget(main)).toBe(true);
		expect(isEligibleImBindingTarget(direct)).toBe(true);
		expect(isEligibleImBindingTarget(ordinary)).toBe(false);
		expect(isEligibleImBindingTarget(nested)).toBe(false);

		expect(imBindingTargetError("Main-1", main)).toBeUndefined();
		expect(imBindingTargetError("Worker-direct", direct)).toBeUndefined();
		expect(imBindingTargetError("Worker-ordinary", ordinary)).toMatch(/main conversation/);
		expect(imBindingTargetError("Worker-nested", nested)).toMatch(/direct child/);
	});

	test("unregistered conversations are allowed as legacy main/native targets", () => {
		expect(isEligibleImBindingTarget(undefined)).toBe(true);
		expect(imBindingTargetError("legacy-session", undefined)).toBeUndefined();
	});
});
