import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import { TempDir } from "@linxiraos/pi-utils";
import { readTeamAudit } from "../../src/team/audit";
import { ensureTeamCatalog, buildDefaultTeamCatalog } from "../../src/team/bootstrap";
import {
	parseTeamCatalogMarker,
	readTeamMarkerFile,
	teamMarkerFile,
	writeTeamMarkerFileAtomic,
} from "../../src/team/catalog";
import { handleTeamSubcommand } from "../../src/team/config-ops";

let tempDir: TempDir;
let previousDefaultWorkspace: string | undefined;

beforeEach(() => {
	tempDir = TempDir.createSync("@pi-team-bootstrap-");
	previousDefaultWorkspace = process.env.ZETA_DEFAULT_WORKSPACE;
});

afterEach(() => {
	if (previousDefaultWorkspace === undefined) delete process.env.ZETA_DEFAULT_WORKSPACE;
	else process.env.ZETA_DEFAULT_WORKSPACE = previousDefaultWorkspace;
	tempDir.removeSync();
});

async function gitProject(name: string): Promise<string> {
	const project = path.join(tempDir.path(), name);
	await fs.mkdir(path.join(project, ".git"), { recursive: true });
	return project;
}

describe("ensureTeamCatalog", () => {
	test("creates a minimal v2 catalog at the git project root, atomically and audited", async () => {
		const project = await gitProject("fresh-repo");
		const result = await ensureTeamCatalog(project, { source: "slash", actor: "Main" });
		expect(result.status).toBe("created");
		expect(result.created).toBe(true);
		expect(result.teamRoot).toBe(project);
		expect(result.markerFile).toBe(teamMarkerFile(project));

		const marker = await readTeamMarkerFile(project);
		expect(marker?.schemaVersion).toBe(2);
		if (marker?.schemaVersion !== 2) throw new Error("expected a v2 marker");
		expect(marker.teamId).toBe("fresh-repo");
		expect(marker.name).toBe("fresh-repo");
		expect(marker.projects).toEqual([
			{
				id: "fresh-repo",
				name: "fresh-repo",
				kind: "git",
				root: ".",
				modules: [{ id: "root", paths: ["**"] }],
			},
		]);
		expect(marker.roles.map(role => role.id)).toEqual(["worker"]);
		expect(marker.roles[0]?.write).toBe(true);
		expect(parseTeamCatalogMarker(marker)).toEqual(marker);

		const entries = await fs.readdir(path.join(project, ".zeta"));
		expect(entries.filter(entry => entry.endsWith(".tmp"))).toEqual([]);
		const audit = readTeamAudit(project);
		expect(audit).toHaveLength(1);
		expect(audit[0]).toMatchObject({
			action: "team.init",
			outcome: "ok",
			source: "slash",
			teamId: "fresh-repo",
			actor: "Main",
			created: true,
		});

		const again = await ensureTeamCatalog(project, { source: "startup" });
		expect(again.status).toBe("existing");
		expect(again.created).toBe(false);
		expect(again.catalog).toEqual(marker);
		expect(readTeamAudit(project)).toHaveLength(1);
	});

	test("uses the git root when invoked from a subdirectory", async () => {
		const project = await gitProject("mono-repo");
		const nested = path.join(project, "packages", "app");
		await fs.mkdir(nested, { recursive: true });
		const result = await ensureTeamCatalog(nested);
		expect(result.status).toBe("created");
		expect(result.teamRoot).toBe(project);
		expect(await readTeamMarkerFile(project)).not.toBeNull();
	});

	test("check mode reports missing without writing", async () => {
		const project = await gitProject("check-repo");
		const result = await ensureTeamCatalog(project, { source: "slash", create: false });
		expect(result.status).toBe("missing");
		expect(result.created).toBe(false);
		expect(result.catalog?.projects[0]?.id).toBe("check-repo");
		expect(await readTeamMarkerFile(project)).toBeNull();
	});

	test("never overwrites an existing v1 marker", async () => {
		const project = await gitProject("legacy-repo");
		const legacy = { schemaVersion: 1 as const, kind: "team" as const, teamId: "legacy", name: "Legacy" };
		await writeTeamMarkerFileAtomic(teamMarkerFile(project), legacy);
		const result = await ensureTeamCatalog(project);
		expect(result.status).toBe("existing");
		expect(result.teamId).toBe("legacy");
		expect(result.catalog).toBeUndefined();
		expect(await readTeamMarkerFile(project)).toEqual(legacy);
	});

	test("refuses directories outside a git project", async () => {
		const plain = path.join(tempDir.path(), "plain-dir");
		await fs.mkdir(plain, { recursive: true });
		await expect(ensureTeamCatalog(plain)).rejects.toThrow(/not inside a git project/);
	});

	test("refuses the Personal Harness workspace", async () => {
		const workspace = path.join(tempDir.path(), "harness-workspace");
		await fs.mkdir(path.join(workspace, ".git"), { recursive: true });
		process.env.ZETA_DEFAULT_WORKSPACE = workspace;
		await expect(ensureTeamCatalog(workspace)).rejects.toThrow(/Personal Harness/);
		const child = path.join(workspace, "notes");
		await fs.mkdir(child, { recursive: true });
		await expect(ensureTeamCatalog(child)).rejects.toThrow(/Personal Harness/);
		expect(await readTeamMarkerFile(workspace)).toBeNull();
	});

	test("refuses a Team base repository", async () => {
		const root = path.join(tempDir.path(), "team-root");
		await writeTeamMarkerFileAtomic(teamMarkerFile(root), buildDefaultTeamCatalog(root, { teamId: "root-team" }));
		const base = path.join(root, "repos", "app");
		await fs.mkdir(path.join(base, ".git"), { recursive: true });
		await expect(ensureTeamCatalog(base)).rejects.toThrow(/base repository/);
	});
});

describe("/team init", () => {
	test("initializes a fresh repo, checks without writing, and reports an existing Team", async () => {
		const project = await gitProject("slash-init");
		const check = await handleTeamSubcommand(["init", "--check"], { cwd: project });
		expect(check?.ok).toBe(true);
		expect(check?.text).toContain("not initialized");
		expect(await readTeamMarkerFile(project)).toBeNull();

		const created = await handleTeamSubcommand(["init"], { cwd: project });
		expect(created?.ok).toBe(true);
		expect(created?.text).toContain('Initialized Team "slash-init"');
		expect(await readTeamMarkerFile(project)).not.toBeNull();

		const existing = await handleTeamSubcommand(["init"], { cwd: project });
		expect(existing?.ok).toBe(true);
		expect(existing?.text).toContain("already initialized");
	});

	test("reports a refusal without creating a marker", async () => {
		const plain = path.join(tempDir.path(), "slash-refuse");
		await fs.mkdir(plain, { recursive: true });
		const outcome = await handleTeamSubcommand(["init"], { cwd: plain });
		expect(outcome?.ok).toBe(false);
		expect(outcome?.text).toContain("Team init failed");
		expect(await readTeamMarkerFile(plain)).toBeNull();
	});
});
