import { afterEach, beforeEach, describe, expect, test, vi } from "bun:test";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { getBundledModel } from "@linxiraos/pi-catalog/models";
import { AsyncJobManager } from "../../src/async/job-manager";
import { Settings } from "../../src/config/settings";
import { AgentRegistry } from "../../src/registry/agent-registry";
import { RoomService } from "../../src/rooms/service";
import { resetRoomRuntimeForTests } from "../../src/rooms/transport";
import { SessionManager } from "../../src/session/session-manager";
import type { AgentSession } from "../../src/session/agent-session";
import * as executorModule from "../../src/task/executor";
import type { ExecutorOptions } from "../../src/task/executor";
import type { SingleResult } from "../../src/task/task-details";
import { spawnDenial } from "../../src/task/spawn-policy";
import { cfgTaskMaxRecursionDepth } from "../../src/task/settings";
import { canSpawnAtDepth } from "../../src/task/types";
import {
	parseTeamCatalogMarker,
	readTeamCatalog,
	replaceProjectInCatalog,
	teamPolicyLimits,
} from "../../src/team/catalog";
import { buildTeamStatusReport, handleTeamSubcommand } from "../../src/team/config-ops";
import {
	assertTeamPolicyAdmitted,
	collectTeamDescendants,
	buildTeamWorkerScope,
	resolveTeamSpawnCatalog,
	teamDepthDenial,
	type TeamWorkerScope,
} from "../../src/team/scope";
import {
	auditAndRevertTeamWorkerTurn,
	captureTeamWorkerSnapshots,
	prepareTeamWorkerWorkspace,
} from "../../src/team/workspace";
import { TeamConfigTool } from "../../src/tools/team-config";
import { VibeSessionRegistry } from "../../src/vibe/runtime";
import { ensureTeam, snapshot, type TeamRoomSnapshot } from "../../src/vibe/team-rooms";
import { projectActiveTeamHub, TEAM_HUB_DESCENDANT_CAP } from "../../src/vibe/team-hub-data";
import { projectTeamGraph } from "../../src/server/pages-host/ops/team-projection";
import { runTeamSpawnCommand } from "../../src/team/worker-service";

function catalogDocument(
	overrides: {
		policy?: Record<string, unknown>;
		projects?: unknown[];
		roles?: unknown[];
	} = {},
): Record<string, unknown> {
	return {
		schemaVersion: 2,
		kind: "team",
		teamId: "linxira",
		name: "Linxira",
		projects: overrides.projects ?? [
			{
				id: "zeta",
				name: "zeta",
				kind: "git",
				root: "repos/zeta",
				modules: [
					{ id: "cli", paths: ["packages/coding-agent/**"] },
					{ id: "terminal", paths: ["terminal/**"] },
				],
			},
			{
				id: "handbook",
				name: "handbook",
				kind: "docs",
				root: "docs/handbook",
				modules: [{ id: "adr", paths: ["adr/**"] }],
			},
		],
		roles: overrides.roles ?? [
			{
				id: "integrator",
				purpose: "cross-project integration",
				lifecycle: "resident",
				scopes: [
					{ projectId: "zeta", modules: ["cli"] },
					{ projectId: "handbook", modules: ["adr"] },
				],
				write: true,
			},
			{
				id: "ephemeral-editor",
				purpose: "one-shot handbook edit",
				lifecycle: "ephemeral",
				scopes: [{ projectId: "handbook", modules: ["adr"] }],
				write: true,
			},
			{
				id: "zetacode",
				purpose: "zeta cli edit",
				lifecycle: "resident",
				scopes: [{ projectId: "zeta", modules: ["cli"] }],
				write: true,
			},
		],
		policy: {
			defaultLifecycle: "ephemeral",
			maxResidents: 8,
			allowCrossProjectRead: true,
			requireModuleScope: true,
			...overrides.policy,
		},
	};
}

function makeModelRegistry() {
	const sonnet = getBundledModel("anthropic", "claude-sonnet-4-5");
	const opus = getBundledModel("anthropic", "claude-opus-4-6");
	return {
		getAvailable: () => [sonnet, opus].filter(Boolean),
		hasConfiguredAuth: () => true,
		authStorage: {},
	};
}

function mockMainSession(options: {
	agentId: string;
	sessionManager: SessionManager;
	settings: Settings;
	asyncJobManager: AsyncJobManager;
}): AgentSession {
	return {
		getAgentId: () => options.agentId,
		getTeamModeState: () => ({ enabled: true }),
		getVibeModeState: () => undefined,
		sessionManager: options.sessionManager,
		settings: options.settings,
		modelRegistry: makeModelRegistry(),
		asyncJobManager: options.asyncJobManager,
		costGate: undefined,
		model: undefined,
		getSessionAgents: () => [],
		serviceTierByFamily: {},
		getPromptCacheKeyForModel: () => undefined,
		getPlanModeState: () => undefined,
		getGoalModeState: () => undefined,
		getHindsightSessionState: () => undefined,
		getMnemopiSessionState: () => undefined,
		promptTemplates: [],
		skills: [],
		preparedExtensions: undefined,
		extensionPaths: undefined,
		isDisposed: false,
	} as unknown as AgentSession;
}

function resultFor(options: ExecutorOptions, output: string): SingleResult {
	return {
		index: 0,
		id: options.id,
		agent: options.agent.name,
		agentSource: options.agent.source,
		task: options.task ?? "",
		exitCode: 0,
		output,
		stderr: "",
		truncated: false,
		durationMs: 1,
		tokens: 0,
		requests: 1,
	};
}

async function initGitRepo(repoRoot: string): Promise<void> {
	await fs.mkdir(path.join(repoRoot, "packages/coding-agent"), { recursive: true });
	await fs.writeFile(path.join(repoRoot, "base.txt"), "base\n", "utf8");
	await fs.writeFile(path.join(repoRoot, "packages/coding-agent/README.md"), "readme\n", "utf8");
	const git = async (args: string[]) => {
		const child = Bun.spawn(["git", ...args], { cwd: repoRoot, stdout: "ignore", stderr: "ignore" });
		await child.exited;
	};
	await git(["init", "-q", "-b", "main"]);
	await git(["add", "."]);
	await git(["-c", "user.email=test@example.com", "-c", "user.name=Test", "commit", "-qm", "init"]);
}

describe("Team catalog recursion policy and linked projects", () => {
	test("parses defaults, validates limits, and reports them in status", () => {
		const parsed = parseTeamCatalogMarker(catalogDocument());
		expect(parsed.policy).toMatchObject({ maxDepth: 3, maxWorkers: 32, maxEphemeral: 0 });
		const explicit = parseTeamCatalogMarker(
			catalogDocument({ policy: { maxDepth: 4, maxWorkers: 0, maxEphemeral: 2 } }),
		);
		expect(teamPolicyLimits(explicit.policy)).toEqual({ maxDepth: 4, maxWorkers: 0, maxEphemeral: 2 });
		expect(() => parseTeamCatalogMarker(catalogDocument({ policy: { maxDepth: -1 } }))).toThrow(
			/maxDepth.*non-negative integer/,
		);
		expect(() => parseTeamCatalogMarker(catalogDocument({ policy: { maxWorkers: 1.5 } }))).toThrow(
			/maxWorkers.*non-negative integer/,
		);
		expect(() => parseTeamCatalogMarker(catalogDocument({ policy: { maxEphemeral: "two" } }))).toThrow(
			/maxEphemeral.*non-negative integer/,
		);
		const markerWithoutPolicy = catalogDocument();
		delete (markerWithoutPolicy as Record<string, unknown>).policy;
		expect(parseTeamCatalogMarker(markerWithoutPolicy).policy).toMatchObject({
			maxDepth: 3,
			maxWorkers: 32,
			maxEphemeral: 0,
		});
	});

	test("linked external projects accept absolute roots and reject them without linked", () => {
		const linkedProject = {
			id: "external",
			name: "external",
			kind: "git",
			root: path.join(os.tmpdir(), "linked-repo").replace(/\\/g, "/"),
			modules: [{ id: "root", paths: ["**"] }],
			linked: true,
		};
		const parsed = parseTeamCatalogMarker(catalogDocument({ projects: [linkedProject], roles: [] }));
		expect(parsed.projects[0]).toMatchObject({ id: "external", linked: true });
		expect(() =>
			parseTeamCatalogMarker(catalogDocument({ projects: [{ ...linkedProject, linked: false }], roles: [] })),
		).toThrow(/project-relative globs|must not escape/);
		const base = parseTeamCatalogMarker(catalogDocument());
		const next = replaceProjectInCatalog(base, linkedProject);
		expect(next.projects.find(project => project.id === "external")?.linked).toBe(true);
		expect(next.policy).toMatchObject({ maxDepth: 3, maxWorkers: 32 });
	});

	test("assertTeamPolicyAdmitted enforces depth, workers and ephemeral caps", () => {
		const catalog = parseTeamCatalogMarker(
			catalogDocument({ policy: { maxDepth: 3, maxWorkers: 2, maxEphemeral: 1 } }),
		);
		expect(() =>
			assertTeamPolicyAdmitted(catalog, {
				parentDepth: 0,
				lifecycle: "resident",
				activeWorkers: 0,
				activeEphemeral: 0,
			}),
		).not.toThrow();
		expect(() =>
			assertTeamPolicyAdmitted(catalog, {
				parentDepth: 2,
				lifecycle: "resident",
				activeWorkers: 0,
				activeEphemeral: 0,
			}),
		).not.toThrow();
		expect(() =>
			assertTeamPolicyAdmitted(catalog, {
				parentDepth: 3,
				lifecycle: "resident",
				activeWorkers: 0,
				activeEphemeral: 0,
			}),
		).toThrow(/maxDepth reached/);
		expect(() =>
			assertTeamPolicyAdmitted(catalog, {
				parentDepth: 0,
				lifecycle: "resident",
				activeWorkers: 2,
				activeEphemeral: 0,
			}),
		).toThrow(/maxWorkers reached/);
		expect(() =>
			assertTeamPolicyAdmitted(catalog, {
				parentDepth: 0,
				lifecycle: "ephemeral",
				activeWorkers: 0,
				activeEphemeral: 1,
			}),
		).toThrow(/maxEphemeral reached/);
		const unlimited = parseTeamCatalogMarker(
			catalogDocument({ policy: { maxDepth: 1, maxWorkers: 0, maxEphemeral: 0 } }),
		);
		expect(() =>
			assertTeamPolicyAdmitted(unlimited, {
				parentDepth: 0,
				lifecycle: "ephemeral",
				activeWorkers: 999,
				activeEphemeral: 999,
			}),
		).not.toThrow();
		expect(() =>
			assertTeamPolicyAdmitted(unlimited, {
				parentDepth: 1,
				lifecycle: "resident",
				activeWorkers: 0,
				activeEphemeral: 0,
			}),
		).toThrow(/maxDepth reached/);
		expect(canSpawnAtDepth(3, 1)).toBe(true);
		expect(canSpawnAtDepth(3, 2)).toBe(true);
		expect(canSpawnAtDepth(3, 3)).toBe(false);
		// The worker settings overlay propagates the Team maxDepth to nested task spawns.
		const derived = Settings.isolated({ "task.maxRecursionDepth": 3 });
		expect(cfgTaskMaxRecursionDepth.get(derived)).toBe(3);
	});

	test("collectTeamDescendants returns parents before children and excludes roots", () => {
		const nodes = [
			{ id: "main", parentId: undefined },
			{ id: "w1", parentId: "main" },
			{ id: "w2", parentId: "main" },
			{ id: "c1", parentId: "w1" },
			{ id: "g1", parentId: "c1" },
			{ id: "other", parentId: "main" },
		];
		const descendants = collectTeamDescendants(nodes, new Set(["w1", "w2"]));
		expect(descendants.map(node => node.id)).toEqual(["c1", "g1"]);
	});

	test("status includes recursive worker policy and linked projects are listed", async () => {
		const root = await fs.mkdtemp(path.join(os.tmpdir(), "zeta-team-status-policy-"));
		try {
			await fs.mkdir(path.join(root, ".zeta"), { recursive: true });
			await fs.writeFile(
				path.join(root, ".zeta", "team.json"),
				JSON.stringify(catalogDocument({ policy: { maxDepth: 4, maxWorkers: 16, maxEphemeral: 3 } })),
				"utf8",
			);
			const status = await buildTeamStatusReport({ cwd: root, workers: [] });
			expect(status.data.workerPolicy).toEqual({ maxDepth: 4, maxWorkers: 16, maxEphemeral: 3 });
			expect(status.text).toContain("maxDepth=4");
			expect(status.text).toContain("maxWorkers=16");
			expect(status.text).toContain("maxEphemeral=3");
		} finally {
			await fs.rm(root, { recursive: true, force: true });
		}
	});

	test("/team link registers an external repo and writes its team-member marker", async () => {
		const root = await fs.mkdtemp(path.join(os.tmpdir(), "zeta-team-link-"));
		const external = path.join(root, "external-repo");
		const teamRoot = path.join(root, "team");
		try {
			await fs.mkdir(path.join(teamRoot, ".zeta"), { recursive: true });
			await fs.mkdir(external, { recursive: true });
			await fs.writeFile(
				path.join(teamRoot, ".zeta", "team.json"),
				JSON.stringify(catalogDocument({ projects: [], roles: [] })),
				"utf8",
			);
			const linked = await handleTeamSubcommand(["link", external, "--id", "linked-repo"], { cwd: teamRoot });
			expect(linked).toMatchObject({ ok: true });
			expect(linked?.text).toContain('Linked external dir project "linked-repo"');
			const read = await readTeamCatalog(teamRoot);
			const project = read?.catalog?.projects.find(entry => entry.id === "linked-repo");
			expect(project).toMatchObject({ linked: true, kind: "dir" });
			const marker = JSON.parse(
				await fs.readFile(path.join(external, ".zeta", "team-member.json"), "utf8"),
			) as Record<string, unknown>;
			expect(marker).toMatchObject({ kind: "team-member", repoName: "linked-repo", teamId: "linxira" });
			const resolution = resolveTeamSpawnCatalog(external);
			expect(resolution.kind).toBe("catalog");
			if (resolution.kind === "catalog") expect(resolution.teamRoot).toBe(await fs.realpath(teamRoot));
		} finally {
			await fs.rm(root, { recursive: true, force: true });
		}
	});
});

describe("Team spawn policy, multi-repo materialization and nested descendants", () => {
	let root: string;
	let manager: AsyncJobManager;
	let sessionManager: SessionManager;
	let previousRoomsDb: string | undefined;
	let sequence = 0;
	const registered: string[] = [];

	beforeEach(async () => {
		sequence += 1;
		AgentRegistry.resetGlobalForTests();
		VibeSessionRegistry.resetGlobalForTests();
		previousRoomsDb = process.env.ZETA_ROOMS_DB;
		root = await fs.mkdtemp(path.join(os.tmpdir(), "zeta-team-recursion-"));
		process.env.ZETA_ROOMS_DB = path.join(root, "rooms.db");
		RoomService.resetGlobalForTests();
		resetRoomRuntimeForTests();
		manager = new AsyncJobManager({ onJobComplete: () => {} });
		sessionManager = SessionManager.create(root, path.join(root, "sessions"));
		sessionManager.appendMessage({ role: "user", content: "seed", timestamp: Date.now() });
		await sessionManager.ensureOnDisk();
		await sessionManager.flush();
		await fs.mkdir(path.join(root, ".zeta"), { recursive: true });
		await fs.mkdir(path.join(root, "docs/handbook/adr"), { recursive: true });
		await fs.writeFile(path.join(root, "docs/handbook/adr/001.md"), "original\n", "utf8");
		await initGitRepo(path.join(root, "repos/zeta"));
	});

	afterEach(async () => {
		vi.restoreAllMocks();
		await manager.dispose({ timeoutMs: 100 });
		await sessionManager.close().catch(() => undefined);
		for (const id of registered.splice(0)) AgentRegistry.global().unregister(id);
		VibeSessionRegistry.resetGlobalForTests();
		AgentRegistry.resetGlobalForTests();
		RoomService.resetGlobalForTests();
		resetRoomRuntimeForTests();
		if (previousRoomsDb === undefined) delete process.env.ZETA_ROOMS_DB;
		else process.env.ZETA_ROOMS_DB = previousRoomsDb;
		await fs.rm(root, { recursive: true, force: true });
	});

	async function writeCatalog(policy: Record<string, unknown> = {}): Promise<void> {
		await fs.writeFile(path.join(root, ".zeta", "team.json"), JSON.stringify(catalogDocument({ policy })), "utf8");
	}

	async function spawnHarness(hold = false): Promise<{
		mainSession: AgentSession;
		mainId: string;
		scope: TeamRoomSnapshot["ownerScope"];
		captured: ExecutorOptions[];
		release: () => void;
	}> {
		const mainId = `MainR-${sequence}`;
		const settings = Settings.isolated({ "task.enableLsp": false, "task.isolation.enabled": false });
		const mainSession = mockMainSession({
			agentId: mainId,
			sessionManager,
			settings,
			asyncJobManager: manager,
		});
		AgentRegistry.global().register({
			id: mainId,
			displayName: mainId,
			kind: "main",
			status: "idle",
			session: mainSession as never,
			sessionFile: sessionManager.getSessionFile() ?? null,
		});
		registered.push(mainId);
		const scope = {
			ownerId: mainId,
			parentSessionId: sessionManager.getSessionId(),
			parentSessionFile: sessionManager.getSessionFile() ?? null,
		};
		ensureTeam(scope);
		VibeSessionRegistry.global().activateScope(scope, true, {
			getAgentId: () => mainId,
			getSessionId: () => scope.parentSessionId,
			getSessionFile: () => scope.parentSessionFile,
		});
		const captured: ExecutorOptions[] = [];
		const gate = Promise.withResolvers<void>();
		vi.spyOn(executorModule, "runSubprocess").mockImplementation(async options => {
			captured.push(options);
			if (hold) await gate.promise;
			return resultFor(options, "ready");
		});
		return { mainSession, mainId, scope, captured, release: gate.resolve };
	}

	test("Team mode without a catalog refuses a worker spawn and points at /team init", async () => {
		// This fixture has no .zeta/team.json: the Team scope is admitted but the
		// catalog is missing, so the spawn must fail closed instead of degrading
		// to a plain Vibe worker (no role, module scope, lease, or audit).
		const { mainSession, scope } = await spawnHarness();
		const attempt = await runTeamSpawnCommand(mainSession, ["zetacode", "--name", "orphan-worker"]);
		expect(attempt.ok).toBe(false);
		expect(attempt.text).toContain("Team mode is active but no Team catalog");
		expect(attempt.text).toContain("/team init");
		expect(VibeSessionRegistry.global().view(scope)).toHaveLength(0);
	});

	test("maxDepth=3 admits L3 and refuses L4 at the exact nested-spawn boundary", async () => {
		await writeCatalog();
		const read = await readTeamCatalog(root);
		const catalog = read?.catalog;
		expect(catalog?.policy.maxDepth).toBe(3);
		if (!catalog) return;
		// Direct Team admission: a child at level 3 is admitted, level 4 is not.
		expect(() =>
			assertTeamPolicyAdmitted(catalog, {
				parentDepth: 2,
				lifecycle: "resident",
				activeWorkers: 0,
				activeEphemeral: 0,
			}),
		).not.toThrow();
		expect(() =>
			assertTeamPolicyAdmitted(catalog, {
				parentDepth: 3,
				lifecycle: "resident",
				activeWorkers: 0,
				activeEphemeral: 0,
			}),
		).toThrow(/next level 4 > maxDepth 3/);
		// Nested task spawns carry the worker scope; the same boundary applies
		// from the catalog even when the session missed the settings overlay.
		const workerScope = buildTeamWorkerScope({
			teamRoot: root,
			catalog,
			role: catalog.roles.find(entry => entry.id === "zetacode")!,
			projectId: "zeta",
			workspaceRoot: path.join(root, "worktrees/zeta/zetacode/home"),
		});
		const settings = Settings.isolated({ "task.maxRecursionDepth": 3 });
		const sessionAt = (parentDepth: number) => ({
			settings,
			taskDepth: parentDepth,
			getSessionSpawns: () => "*",
			teamWriteScope: workerScope,
		});
		expect(teamDepthDenial(root, 2)).toBeUndefined();
		expect(teamDepthDenial(root, 3)).toMatch(/next level 4 > maxDepth 3/);
		expect(spawnDenial(sessionAt(2), "task")).toBeUndefined();
		expect(spawnDenial(sessionAt(3), "task")).toMatch(/Team maxDepth reached \(next level 4 > maxDepth 3\)/);
		// Even a widened task recursion setting cannot admit L4 in a Team tree:
		// the catalog policy is the authority, not the settings overlay.
		const widened = Settings.isolated({ "task.maxRecursionDepth": 8 });
		expect(spawnDenial({ ...sessionAt(3), settings: widened }, "task")).toMatch(
			/Team maxDepth reached \(next level 4 > maxDepth 3\)/,
		);
	});

	test("multi-repo spawn materializes all role projects and passes only declared roots as additionalDirectories", async () => {
		await writeCatalog();
		const { mainSession, scope, captured } = await spawnHarness();
		const result = await runTeamSpawnCommand(mainSession, ["integrator", "--name", "integrator-1"]);
		expect(result).toMatchObject({ ok: true });
		expect(result.text).toContain("Spawned good first-level worker");
		for (const job of manager.getRunningJobs()) await job.promise;
		const options = captured.find(entry => entry.id === "integrator-1");
		expect(options).toBeDefined();
		if (!options) return;
		expect(options.maxRecursionDepth).toBe(3);
		const teamRoot = await fs.realpath(root);
		const primaryWorkspace = await fs.realpath(path.join(teamRoot, "worktrees/zeta/integrator/home"));
		const secondaryWorkspace = await fs.realpath(path.join(teamRoot, "worktrees/handbook/integrator/home"));
		expect(options.cwd).toBe(primaryWorkspace);
		expect(options.additionalDirectories).toEqual([secondaryWorkspace]);
		expect((await fs.readFile(path.join(primaryWorkspace, "base.txt"), "utf8")).trim()).toBe("base");
		expect(await fs.readFile(path.join(secondaryWorkspace, "adr/001.md"), "utf8")).toBe("original\n");
		const teamScope = options.teamWriteScope;
		expect(teamScope?.bindings.map(binding => binding.projectId)).toEqual(["zeta", "handbook"]);
		for (const binding of teamScope?.bindings ?? []) {
			expect((await fs.stat(binding.workspaceRoot)).isDirectory()).toBe(true);
		}
		const workers = VibeSessionRegistry.global().view(scope);
		expect(workers.find(worker => worker.id === "integrator-1")?.projectId).toBe("zeta");
	});

	test("spawn admission enforces maxDepth, maxWorkers and maxEphemeral", async () => {
		await writeCatalog({ maxDepth: 0 });
		const depthHarness = await spawnHarness();
		const depthZero = await runTeamSpawnCommand(depthHarness.mainSession, ["zetacode", "--name", "blocked-depth"]);
		expect(depthZero.ok).toBe(false);
		expect(depthZero.text).toContain("maxDepth reached");

		await fs.rm(path.join(root, ".zeta", "team.json"));
		await writeCatalog({ maxWorkers: 2 });
		VibeSessionRegistry.resetGlobalForTests();
		AgentRegistry.resetGlobalForTests();
		for (const id of registered.splice(0)) AgentRegistry.global().unregister(id);
		RoomService.resetGlobalForTests();
		resetRoomRuntimeForTests();
		const workerHarness = await spawnHarness(true);
		const first = await runTeamSpawnCommand(workerHarness.mainSession, ["zetacode", "--name", "worker-one"]);
		expect(first.ok).toBe(true);
		// A nested task descendant counts toward maxWorkers even before a second
		// direct worker exists: one worker + one descendant reaches the cap of 2.
		AgentRegistry.global().register({
			id: `nested-count-${sequence}`,
			displayName: "Nested Count",
			kind: "sub",
			parentId: "worker-one",
			status: "idle",
			session: null,
		});
		registered.push(`nested-count-${sequence}`);
		const second = await runTeamSpawnCommand(workerHarness.mainSession, ["integrator", "--name", "worker-two"]);
		expect(second.ok).toBe(false);
		expect(second.text).toContain("maxWorkers reached");
		workerHarness.release();
		for (const job of manager.getRunningJobs()) await job.promise;

		await fs.rm(path.join(root, ".zeta", "team.json"));
		await writeCatalog({ maxEphemeral: 1 });
		VibeSessionRegistry.resetGlobalForTests();
		AgentRegistry.resetGlobalForTests();
		for (const id of registered.splice(0)) AgentRegistry.global().unregister(id);
		RoomService.resetGlobalForTests();
		resetRoomRuntimeForTests();
		const ephemeralHarness = await spawnHarness(true);
		const eph1 = await runTeamSpawnCommand(ephemeralHarness.mainSession, ["ephemeral-editor", "--name", "eph-one"]);
		expect(eph1.ok).toBe(true);
		const eph2 = await runTeamSpawnCommand(ephemeralHarness.mainSession, [
			"integrator",
			"--lifecycle",
			"ephemeral",
			"--name",
			"eph-two",
		]);
		expect(eph2.ok).toBe(false);
		expect(eph2.text).toContain("maxEphemeral reached");
		ephemeralHarness.release();
		for (const job of manager.getRunningJobs()) await job.promise;
	});

	test("multi-project shell audit reverts out-of-scope changes in secondary projects", async () => {
		await writeCatalog();
		const catalog = parseTeamCatalogMarker(catalogDocument());
		const role = catalog.roles.find(entry => entry.id === "integrator")!;
		const primary = await prepareTeamWorkerWorkspace({
			teamRoot: root,
			catalog,
			role,
			projectId: "zeta",
		});
		const secondary = await prepareTeamWorkerWorkspace({
			teamRoot: root,
			catalog,
			role,
			projectId: "handbook",
		});
		const scope: TeamWorkerScope = buildTeamWorkerScope({
			teamRoot: root,
			catalog,
			role,
			projectId: "zeta",
			workspaceRoot: primary.workspaceRoot,
		});
		expect(scope.bindings.map(binding => binding.projectId)).toEqual(["zeta", "handbook"]);
		expect(scope.bindings[1]?.workspaceRoot).toBe(secondary.workspaceRoot);
		const before = await captureTeamWorkerSnapshots(scope);
		await fs.mkdir(path.join(primary.workspaceRoot, "packages/coding-agent"), { recursive: true });
		await fs.writeFile(path.join(primary.workspaceRoot, "packages/coding-agent/a.ts"), "a\n", "utf8");
		await fs.writeFile(path.join(secondary.workspaceRoot, "adr/001.md"), "edited\n", "utf8");
		await fs.mkdir(path.join(secondary.workspaceRoot, "outside"), { recursive: true });
		await fs.writeFile(path.join(secondary.workspaceRoot, "outside/leak.md"), "leak\n", "utf8");
		const report = await auditAndRevertTeamWorkerTurn(scope, before);
		expect(report.violations).toEqual(["handbook:outside/leak.md"]);
		expect(report.reverted).toEqual(["handbook:outside/leak.md"]);
		expect(
			await fs.stat(path.join(secondary.workspaceRoot, "outside/leak.md")).catch(() => undefined),
		).toBeUndefined();
		expect(await fs.readFile(path.join(secondary.workspaceRoot, "adr/001.md"), "utf8")).toBe("edited\n");
		expect(await fs.readFile(path.join(primary.workspaceRoot, "packages/coding-agent/a.ts"), "utf8")).toBe("a\n");
	});

	test("nested task descendants are projected into Team Hub and graph with parent links and a cap", async () => {
		const mainId = `MainH-${sequence}`;
		const workerId = `WorkerH-${sequence}`;
		const childId = `ChildH-${sequence}`;
		const grandchildId = `GrandchildH-${sequence}`;
		const unrelatedId = `UnrelatedH-${sequence}`;
		const registry = new AgentRegistry();
		registry.register({ id: mainId, displayName: "Main", kind: "main", status: "idle", session: null });
		registry.register({
			id: workerId,
			displayName: "Worker",
			kind: "sub",
			parentId: mainId,
			status: "running",
			session: null,
			sessionFile: "/tmp/worker.jsonl",
		});
		registry.register({
			id: childId,
			displayName: "Nested Child",
			kind: "sub",
			parentId: workerId,
			status: "running",
			session: null,
			sessionFile: "/tmp/child.jsonl",
		});
		registry.register({
			id: grandchildId,
			displayName: "Nested Grandchild",
			kind: "sub",
			parentId: childId,
			status: "idle",
			session: null,
			sessionFile: "/tmp/grandchild.jsonl",
		});
		registry.register({
			id: unrelatedId,
			displayName: "Main Task Child",
			kind: "sub",
			parentId: mainId,
			status: "idle",
			session: null,
			sessionFile: "/tmp/unrelated.jsonl",
		});
		const at = new Date(0).toISOString();
		const rooms: TeamRoomSnapshot = {
			teamKey: `team-h-${sequence}`,
			ownerScope: {
				ownerId: mainId,
				parentSessionId: `hub-${sequence}`,
				parentSessionFile: `/tmp/hub-${sequence}.jsonl`,
			},
			owner: { agentId: mainId, role: "owner", label: "Main" },
			subrooms: [],
			subroomRecommendation: {
				threshold: 20,
				workerCount: 1,
				recommended: false,
				message: "Single Team room is the default.",
			},
			teamRoomEnabled: true,
			team: {
				room: "team",
				roomId: `team_room_${sequence}`,
				name: "Team",
				createdAt: at,
				updatedAt: at,
				events: [],
				lastSeq: 0,
				unreadBy: {},
				members: [
					{ agentId: mainId, role: "owner", label: "Main" },
					{ agentId: workerId, role: "worker", label: "Worker", moduleRole: "integrator" },
				],
			},
			mains: {
				room: "mains",
				roomId: `mains_room_${sequence}`,
				name: "Mains",
				createdAt: at,
				updatedAt: at,
				events: [],
				lastSeq: 0,
				unreadBy: {},
				members: [],
			},
		};
		const workerView = {
			id: workerId,
			identity: { role: "integrator", generation: 1, lifecycle: "resident" as const },
			cli: "good" as const,
			state: "running" as const,
			createdAt: 1,
			lastActivityAt: 2,
			turns: 1,
			queued: 0,
		};
		const hub = projectActiveTeamHub(rooms, [workerView], registry);
		const byId = new Map(hub.agents.map(agent => [agent.id, agent]));
		expect(byId.get(workerId)).toMatchObject({ kind: "worker", parentId: mainId });
		expect(byId.get(childId)).toMatchObject({ kind: "worker", parentId: workerId, lifecycle: "resident" });
		expect(byId.get(grandchildId)).toMatchObject({ kind: "worker", parentId: childId, lifecycle: "resident" });
		expect(byId.has(unrelatedId)).toBe(false);

		const graph = projectTeamGraph(
			{
				mains: [],
				teams: [{ snapshot: hub, sourceSessionId: rooms.ownerScope.parentSessionId }],
				workspaceNames: new Map(),
				generatedAt: new Date(0),
				version: "v1",
			},
			{},
		);
		const nodeById = new Map(graph.nodes.map(node => [node.nodeId, node]));
		const childNode = nodeById.get(`team:${rooms.teamKey}:agent:${childId}`);
		const grandchildNode = nodeById.get(`team:${rooms.teamKey}:agent:${grandchildId}`);
		expect(childNode).toMatchObject({
			kind: "subagent",
			parentNodeId: `team:${rooms.teamKey}:agent:${workerId}`,
		});
		expect(childNode?.kind === "subagent" ? childNode.worker : undefined).toBeUndefined();
		expect(grandchildNode).toMatchObject({
			kind: "subagent",
			parentNodeId: `team:${rooms.teamKey}:agent:${childId}`,
		});
		expect(
			graph.edges.some(
				edge =>
					edge.kind === "spawn" &&
					edge.from === `team:${rooms.teamKey}:agent:${workerId}` &&
					edge.to === `team:${rooms.teamKey}:agent:${childId}`,
			),
		).toBe(true);

		// The projection is bounded: overflowing descendants are truncated and flagged.
		const many = new AgentRegistry();
		many.register({ id: mainId, displayName: "Main", kind: "main", status: "idle", session: null });
		many.register({
			id: workerId,
			displayName: "Worker",
			kind: "sub",
			parentId: mainId,
			status: "running",
			session: null,
		});
		for (let index = 0; index < TEAM_HUB_DESCENDANT_CAP + 5; index++) {
			many.register({
				id: `desc-${index}`,
				displayName: `Desc ${index}`,
				kind: "sub",
				parentId: workerId,
				status: "idle",
				session: null,
			});
		}
		const capped = projectActiveTeamHub(rooms, [workerView], many);
		expect(capped.descendantsTruncated).toBe(5);
		expect(capped.agents.filter(agent => agent.parentId === workerId)).toHaveLength(TEAM_HUB_DESCENDANT_CAP);
		const cappedGraph = projectTeamGraph(
			{
				mains: [],
				teams: [{ snapshot: capped, sourceSessionId: rooms.ownerScope.parentSessionId }],
				workspaceNames: new Map(),
				generatedAt: new Date(0),
				version: "v1",
			},
			{},
		);
		expect(cappedGraph.truncated).toBe(true);
	});

	test("team_config team.peers admits explicit main peers into the mains room", async () => {
		await writeCatalog();
		const { mainSession, mainId, scope } = await spawnHarness();
		const peerId = `PeerMain-${sequence}`;
		AgentRegistry.global().register({
			id: peerId,
			displayName: peerId,
			kind: "main",
			status: "idle",
			session: null,
		});
		registered.push(peerId);
		const tool = new TeamConfigTool({
			cwd: root,
			hasUI: false,
			settings: Settings.isolated(),
			getAgentId: () => mainId,
			getSessionId: () => scope.parentSessionId,
			getSessionFile: () => scope.parentSessionFile,
			getSessionSpawns: () => "*",
			taskDepth: 0,
		} as never);
		const admitted = await tool.execute("peer-1", { op: "team.peers", mains: [peerId] });
		expect(JSON.stringify(admitted.content)).toContain(peerId);
		expect(
			snapshot(scope)
				.mains.members.map(member => member.agentId)
				.sort(),
		).toEqual([mainId, peerId].sort());
		await expect(tool.execute("peer-2", { op: "team.peers", mains: ["not-a-main"] })).rejects.toThrow(
			/not a registered main agent/,
		);
		void mainSession;
	});
});
