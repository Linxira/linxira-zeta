import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { __resetDirsFromEnvForTests } from "@linxiraos/pi-utils";
import { ensureStandalonePageHost, stopStandalonePageHost } from "../../src/server/standalone-pages-host";

const previousEnv: Record<string, string | undefined> = {};
const ENV_KEYS = [
	"HOME",
	"USERPROFILE",
	"ZETA_CONFIG_DIR",
	"ZETA_CODING_AGENT_DIR",
	"ZETA_SERVE_REGISTRY",
	"ZETA_SERVE_INSTANCE_DIR",
	"ZETA_PAGES_DIR",
	"ZETA_STATS_PORT",
	"ZETA_PAGE_HOST_PORT",
	"ZETA_PROFILE",
	"PI_PROFILE",
	"XDG_DATA_HOME",
	"XDG_STATE_HOME",
	"XDG_CACHE_HOME",
	"XDG_CONFIG_HOME",
];
let tempRoot = "";
let occupiedPort = 0;
let occupied: ReturnType<typeof Bun.serve> | null = null;

beforeAll(() => {
	for (const key of ENV_KEYS) previousEnv[key] = process.env[key];
	tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "zeta-standalone-pages-"));
	const home = path.join(tempRoot, "home");
	fs.mkdirSync(home, { recursive: true });
	process.env.HOME = home;
	process.env.USERPROFILE = home;
	delete process.env.ZETA_CONFIG_DIR;
	process.env.ZETA_CODING_AGENT_DIR = path.join(home, ".zeta", "agent");
	process.env.ZETA_SERVE_REGISTRY = path.join(tempRoot, "serve.json");
	process.env.ZETA_SERVE_INSTANCE_DIR = path.join(tempRoot, "serve");
	const pagesDir = path.join(tempRoot, "pages");
	fs.mkdirSync(pagesDir, { recursive: true });
	fs.writeFileSync(path.join(pagesDir, "index.html"), "<!doctype html><title>Team</title>");
	process.env.ZETA_PAGES_DIR = pagesDir;
	delete process.env.ZETA_PROFILE;
	delete process.env.PI_PROFILE;
	delete process.env.XDG_DATA_HOME;
	delete process.env.XDG_STATE_HOME;
	delete process.env.XDG_CACHE_HOME;
	delete process.env.XDG_CONFIG_HOME;
	__resetDirsFromEnvForTests();
});

afterEach(() => {
	stopStandalonePageHost();
	occupied?.stop(true);
	occupied = null;
	occupiedPort = 0;
	delete process.env.ZETA_PAGE_HOST_PORT;
	delete process.env.ZETA_STATS_PORT;
});

afterAll(() => {
	for (const key of ENV_KEYS) {
		if (previousEnv[key] === undefined) delete process.env[key];
		else process.env[key] = previousEnv[key];
	}
	__resetDirsFromEnvForTests();
	try {
		fs.rmSync(tempRoot, { recursive: true, force: true });
	} catch {
		// SQLite handles on Windows may keep the temp directory briefly; temp only.
	}
});

function freePort(): number {
	const reservation = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response("reserved") });
	const port = reservation.port ?? 0;
	reservation.stop(true);
	return port;
}

describe("standalone per-process page host", () => {
	test("serves health, identity, and the built Team page without starting serve", async () => {
		process.env.ZETA_STATS_PORT = String(freePort());
		const host = await ensureStandalonePageHost();
		try {
			const health = await fetch(`${host.url}/health`);
			expect(health.status).toBe(200);
			expect(await health.json()).toMatchObject({ ok: true, protocolVersion: 1 });

			const identity = (await (await fetch(`${host.url}/api/server/identity`)).json()) as {
				app: string;
				webUrl?: string;
				statsUrl?: string;
				pages?: { team?: string };
			};
			expect(identity.app).toBe("zeta");
			expect(identity.webUrl).toBe(host.url);
			expect(identity.statsUrl).toBe(host.statsUrl);
			expect(identity.pages?.team).toBe(`${host.url}/pages/team/`);

			const page = await fetch(`${host.url}/pages/team/`);
			expect(page.status).toBe(200);
			expect(page.headers.get("content-type")).toContain("text/html");
			await page.body?.cancel();

			const bootstrap = await fetch(`${host.url}/api/v1/bootstrap`);
			expect(bootstrap.status).toBe(200);
			const cookie = bootstrap.headers.get("set-cookie")?.split(";", 1)[0] ?? "";
			const csrf = bootstrap.headers.get("x-pages-csrf") ?? "";
			expect(cookie).toContain("pages_session=");
			expect(csrf.length).toBeGreaterThan(0);
			await bootstrap.body?.cancel();
			const query = await fetch(`${host.url}/api/v1/query`, {
				method: "POST",
				headers: {
					"content-type": "application/json",
					origin: host.url,
					cookie,
					"x-pages-csrf": csrf,
				},
				body: JSON.stringify({ queryName: "team.graph.get", input: {} }),
			});
			expect(query.status).toBe(200);
			const result = (await query.json()) as { ok?: boolean; result?: { nodes?: unknown[] } };
			expect(result.ok).toBe(true);
			expect(Array.isArray(result.result?.nodes)).toBe(true);

			// The personal Factory reads one body-free projection over the same
			// profile: identity, work, an empty needs-you queue with no producer
			// items, and no room/card bodies.
			const board = await fetch(`${host.url}/api/v1/query`, {
				method: "POST",
				headers: {
					"content-type": "application/json",
					origin: host.url,
					cookie,
					"x-pages-csrf": csrf,
				},
				body: JSON.stringify({ queryName: "board.get", input: {} }),
			});
			expect(board.status).toBe(200);
			const boardResult = (await board.json()) as {
				ok?: boolean;
				result?: {
					identity?: { profile?: string; profileRoot?: string };
					work?: { cards?: unknown[]; warnings?: unknown[] };
					needsYou?: unknown[];
					gaps?: unknown[];
					graph?: { nodes?: unknown[] };
				};
			};
			expect(boardResult.ok).toBe(true);
			expect(boardResult.result?.identity?.profile).toBe("personal");
			expect(boardResult.result?.identity?.profileRoot).toBeUndefined();
			expect(Array.isArray(boardResult.result?.work?.cards)).toBe(true);
			expect(Array.isArray(boardResult.result?.work?.warnings)).toBe(true);
			expect(Array.isArray(boardResult.result?.needsYou)).toBe(true);
			for (const item of boardResult.result?.needsYou ?? []) {
				expect(item).toMatchObject({ source: "session-dialog" });
			}
			expect(boardResult.result?.gaps).toEqual([]);
			expect(Array.isArray(boardResult.result?.graph?.nodes)).toBe(true);
			expect(JSON.stringify(boardResult.result)).not.toContain('"body"');
		} finally {
			host.stop();
		}
	});

	test("falls back to an ephemeral port when the preferred port has a foreign owner", async () => {
		process.env.ZETA_STATS_PORT = String(freePort());
		occupied = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response("foreign") });
		occupiedPort = occupied.port ?? 0;
		process.env.ZETA_PAGE_HOST_PORT = String(occupiedPort);
		const host = await ensureStandalonePageHost();
		try {
			expect(host.port).not.toBe(occupiedPort);
			const foreign = await fetch(`http://127.0.0.1:${occupiedPort}/`);
			expect(await foreign.text()).toBe("foreign");
			const health = await fetch(`${host.url}/health`);
			expect(health.status).toBe(200);
		} finally {
			host.stop();
		}
	});
});
