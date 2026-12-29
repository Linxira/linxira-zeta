import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { removeWithRetries } from "@linxiraos/pi-utils";
import {
	normalizeTeamMainTools,
	parseTeamCatalogMarker,
	readTeamCatalog,
	replaceTeamMainTools,
	writeTeamMarkerFileAtomic,
} from "../../src/team/catalog";
import { handleTeamSubcommand } from "../../src/team/config-ops";

function catalogDocument(mainTools?: string[]): Record<string, unknown> {
	return {
		schemaVersion: 2,
		kind: "team",
		teamId: "linxira",
		name: "Linxira",
		projects: [
			{
				id: "zeta",
				name: "zeta",
				kind: "git",
				root: "repos/zeta",
				modules: [{ id: "cli", paths: ["packages/coding-agent/**"] }],
			},
		],
		roles: [],
		policy: {
			defaultLifecycle: "ephemeral",
			maxResidents: 4,
			allowCrossProjectRead: true,
			requireModuleScope: true,
			...(mainTools === undefined ? {} : { mainTools }),
		},
	};
}

describe("Team main tool policy", () => {
	let root: string;

	beforeEach(async () => {
		root = await fs.mkdtemp(path.join(os.tmpdir(), "zeta-team-main-tools-"));
		await fs.mkdir(path.join(root, ".zeta"), { recursive: true });
		await writeTeamMarkerFileAtomic(path.join(root, ".zeta", "team.json"), catalogDocument() as never);
	});

	afterEach(async () => {
		await removeWithRetries(root);
	});

	test("normalizes, validates and persists policy.mainTools", () => {
		expect(normalizeTeamMainTools(["Edit", "search", "edit"])).toEqual(["edit", "grep"]);
		expect(() => normalizeTeamMainTools(["not-a-tool"])).toThrow(/unknown built-in tool/);

		const parsed = parseTeamCatalogMarker(catalogDocument(["edit", "write"]));
		expect(parsed.policy.mainTools).toEqual(["edit", "write"]);
		expect(() => parseTeamCatalogMarker(catalogDocument(["nope"]))).toThrow(/unknown built-in tool/);

		const next = replaceTeamMainTools(parsed, ["edit", "bash"]);
		expect(next.policy.mainTools).toEqual(["edit", "bash"]);
		expect(next.policy.maxResidents).toBe(4);
	});

	test("slash commands list/add/remove/set/reset main tools", async () => {
		const added = await handleTeamSubcommand(["main", "tools", "add", "edit", "write"], { cwd: root });
		expect(added).toMatchObject({ ok: true });
		expect(added?.text).toContain("edit, write");
		expect((await readTeamCatalog(root))?.catalog?.policy.mainTools).toEqual(["edit", "write"]);

		const listed = await handleTeamSubcommand(["main", "tools"], { cwd: root });
		expect(listed?.text).toContain("edit, write");

		const removed = await handleTeamSubcommand(["main", "tools", "remove", "edit"], { cwd: root });
		expect(removed).toMatchObject({ ok: true });
		expect((await readTeamCatalog(root))?.catalog?.policy.mainTools).toEqual(["write"]);

		const set = await handleTeamSubcommand(["main", "tools", "set", "bash", "search"], { cwd: root });
		expect(set).toMatchObject({ ok: true });
		expect((await readTeamCatalog(root))?.catalog?.policy.mainTools).toEqual(["bash", "grep"]);

		const reset = await handleTeamSubcommand(["main", "tools", "reset"], { cwd: root });
		expect(reset).toMatchObject({ ok: true });
		expect((await readTeamCatalog(root))?.catalog?.policy.mainTools).toBeUndefined();
	});

	test("rejects unknown tools and malformed actions", async () => {
		const unknown = await handleTeamSubcommand(["main", "tools", "add", "not-a-tool"], { cwd: root });
		expect(unknown).toMatchObject({ ok: false });
		expect(unknown?.text).toContain("unknown built-in tool");

		const empty = await handleTeamSubcommand(["main", "tools", "add"], { cwd: root });
		expect(empty).toMatchObject({ ok: false });

		const bad = await handleTeamSubcommand(["main", "tools", "explode"], { cwd: root });
		expect(bad).toMatchObject({ ok: false });
	});
});
