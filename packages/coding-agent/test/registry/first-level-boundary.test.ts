/**
 * Contracts: the top-level main is the Team's single coordinator. It addresses
 * peer mains and its own direct first-level workers over IRC/history/agent://;
 * nested task descendants remain Team aggregate/structure only and never
 * become direct message, history, or agent:// endpoints.
 */
import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { Settings } from "../../src/config/settings";
import { IrcBus } from "../../src/irc/bus";
import { executeSend } from "../../src/irc/messaging";
import { AgentProtocolHandler } from "../../src/internal-urls/agent-protocol";
import { HistoryProtocolHandler } from "../../src/internal-urls/history-protocol";
import { registerArtifactsDir, resetRegisteredArtifactDirsForTests } from "../../src/internal-urls/registry-helpers";
import type { ResolveContext } from "../../src/internal-urls/types";
import { AgentRegistry, type AgentRegistryApi } from "../../src/registry/agent-registry";
import { isDirectlyAddressable } from "../../src/registry/addressability";
import type { AgentSessionHandle } from "../../src/session/agent-session-handle";
import type { ToolSession } from "../../src/tools";

function fakeSession(): AgentSessionHandle {
	return {
		messages: [],
		isStreaming: false,
		deliverIrcMessage: async () => "injected" as const,
	} as unknown as AgentSessionHandle;
}

/** A coordinator caller bound to the global registry's id. */
function callerContext(id = "Main"): ResolveContext {
	return { session: { getAgentId: () => id } as unknown as ToolSession };
}

/** Enough of a ToolSession for the agent:// write path to reach the boundary. */
function toolSession(id = "Main"): ToolSession {
	return {
		cwd: process.cwd(),
		getAgentId: () => id,
		getSessionFile: () => null,
		agentRegistry: AgentRegistry.global(),
		settings: Settings.isolated(),
		enableIrc: true,
		taskDepth: 0,
	} as unknown as ToolSession;
}

function registerHierarchy(): AgentRegistryApi {
	const registry = AgentRegistry.global();
	registry.register({ id: "Main", displayName: "Main", kind: "main", session: fakeSession(), status: "running" });
	registry.register({ id: "PeerMain", displayName: "Peer", kind: "main", session: fakeSession(), status: "idle" });
	registry.register({
		id: "Worker",
		displayName: "Worker",
		kind: "sub",
		parentId: "Main",
		session: fakeSession(),
		status: "idle",
	});
	registry.register({
		id: "Grandchild",
		displayName: "Grandchild",
		kind: "sub",
		parentId: "Worker",
		session: fakeSession(),
		status: "idle",
	});
	registry.register({
		id: "PeerWorker",
		displayName: "PeerWorker",
		kind: "sub",
		parentId: "PeerMain",
		session: fakeSession(),
		status: "idle",
	});
	return registry;
}

async function withTempDir<T>(fn: (dir: string) => Promise<T>): Promise<T> {
	const dir = await fs.mkdtemp(path.join(os.tmpdir(), "worker-boundary-"));
	try {
		return await fn(dir);
	} finally {
		await fs.rm(dir, { recursive: true, force: true });
	}
}

beforeEach(() => {
	AgentRegistry.resetGlobalForTests();
	IrcBus.resetGlobalForTests();
	resetRegisteredArtifactDirsForTests();
});

afterEach(() => {
	AgentRegistry.resetGlobalForTests();
	IrcBus.resetGlobalForTests();
	resetRegisteredArtifactDirsForTests();
});

describe("first-level worker addressability policy", () => {
	it("allows peer mains and direct children while denying grandchildren", () => {
		const registry = registerHierarchy();
		const main = registry.get("Main")!;
		const worker = registry.get("Worker")!;
		const peerMain = registry.get("PeerMain")!;
		const grandchild = registry.get("Grandchild")!;
		const peerWorker = registry.get("PeerWorker")!;

		expect(isDirectlyAddressable(main, peerMain)).toBe(true);
		expect(isDirectlyAddressable(main, worker)).toBe(true);
		expect(isDirectlyAddressable(main, grandchild)).toBe(false);
		expect(isDirectlyAddressable(main, peerWorker)).toBe(false);
		// A first-level worker still coordinates with its own child.
		expect(isDirectlyAddressable(worker, grandchild)).toBe(true);
		expect(
			registry
				.listVisibleTo("Main")
				.map(ref => ref.id)
				.sort(),
		).toEqual(["PeerMain", "Worker"]);
	});

	it("delivers peer-main and direct-child messages but refuses a grandchild over IRC", async () => {
		const registry = registerHierarchy();
		const bus = new IrcBus(registry);

		expect((await bus.send({ from: "Main", to: "PeerMain", body: "peer ping" })).outcome).not.toBe("failed");
		expect((await bus.send({ from: "Main", to: "Worker", body: "work order" })).outcome).not.toBe("failed");

		const denied = await bus.send({ from: "Main", to: "Grandchild", body: "grandchild ping" });
		expect(denied.outcome).toBe("failed");
		expect(denied.error).toContain("first-level boundary");

		const toolDenied = await executeSend(
			{ registry, senderId: "Main" },
			{ to: "Grandchild", message: "no direct line" },
		);
		expect(toolDenied.isError).toBe(true);
		expect(toolDenied.content[0]).toMatchObject({ text: expect.stringContaining("first-level boundary") });
		expect(() => bus.park({ from: "Main", to: "Grandchild", body: "parked ping" })).toThrow(/first-level boundary/);
	});

	it("fans a coordinator broadcast out to only its addressable peers", async () => {
		const registry = registerHierarchy();
		const delivered: string[] = [];
		for (const id of ["PeerMain", "Worker", "Grandchild", "PeerWorker"]) {
			registry.get(id)!.session = {
				messages: [],
				isStreaming: false,
				deliverIrcMessage: async (message: { to: string }) => {
					delivered.push(message.to);
					return "injected" as const;
				},
			} as unknown as AgentSessionHandle;
		}

		const result = await executeSend({ registry, senderId: "Main" }, { to: "all", message: "status please" });
		expect(result.isError).not.toBe(true);
		expect(delivered.sort()).toEqual(["PeerMain", "Worker"]);
	});
});

describe("history:// first-level boundary", () => {
	it("serves a direct child but rejects a grandchild transcript", async () => {
		registerHierarchy();
		const handler = new HistoryProtocolHandler();
		const context = callerContext();

		const worker = await handler.resolve(new URL("history://Worker") as never, context);
		expect(worker.content).toContain("# Worker");

		await expect(handler.resolve(new URL("history://Grandchild") as never, context)).rejects.toThrow(
			/first-level boundary/,
		);
		await expect(handler.locate(new URL("history://Grandchild") as never, context)).resolves.toBeNull();
	});

	it("omits nested descendants from the index and disk merge", async () => {
		registerHierarchy();
		const handler = new HistoryProtocolHandler();
		const index = await handler.resolve(new URL("history://") as never, callerContext());
		expect(index.content).toContain("Worker");
		expect(index.content).not.toContain("Grandchild");
		expect(index.content).not.toContain("PeerWorker");
	});
});

describe("agent:// first-level boundary", () => {
	it("reads a direct child's output but refuses a grandchild's", async () => {
		await withTempDir(async dir => {
			await fs.writeFile(path.join(dir, "Worker.md"), "direct child output");
			await fs.writeFile(path.join(dir, "Grandchild.md"), "grandchild output");
			registerArtifactsDir(dir);
			const registry = registerHierarchy();
			for (const id of ["Main", "Worker", "Grandchild"]) {
				registry.get(id)!.sessionFile = path.join(dir, `${id}.jsonl`);
			}
			const handler = new AgentProtocolHandler();

			const child = await handler.resolve(new URL("agent://Worker") as never, callerContext());
			expect(child.content).toBe("direct child output");

			await expect(handler.resolve(new URL("agent://Grandchild") as never, callerContext())).rejects.toThrow(
				/first-level boundary/,
			);
			await expect(handler.locate(new URL("agent://Grandchild") as never, callerContext())).resolves.toBeNull();

			const deniedWrite = await handler
				.write(new URL("agent://Grandchild") as never, "nested ping", { session: toolSession() })
				.catch(error => error as Error);
			expect(deniedWrite).toBeInstanceOf(Error);
			expect((deniedWrite as Error).message).toContain("first-level boundary");
		});
	});
});
