/**
 * Route mapping for the scoped external pages: the board is a first-class
 * entry at `/pages/board/`, `/board` and the mounted bundle alias, and the
 * serve identity advertises it.
 */
import { afterAll, afterEach, describe, expect, test } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { PAGE_NAMES, pageUrlFromIdentity } from "../../src/cli/pages-cli";
import {
	isPageTargetId,
	PAGE_SURFACE_TARGETS,
	PAGE_TARGET_IDS,
	PAGE_TARGETS,
	pageTarget,
	pageTargetUrl,
	type PageTargetId,
} from "../../src/server/page-targets";
import { classifyRequest } from "../../src/server/zeta-server";
import { registerServeInstanceUrls, serveIdentity } from "../../src/server/web-gateway/identity";
import {
	PAGES_CSP,
	PAGES_SURFACE_MANIFEST,
	pagesSurfacePath,
	resolvePagesDir,
	resolvePagesSurfacePath,
} from "../../src/server/pages-web-app";

const previousPagesDir = process.env.ZETA_PAGES_DIR;
const tempDirs: string[] = [];

function pagesBundle(contents: string | undefined): string {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "zeta-pages-surface-"));
	tempDirs.push(dir);
	if (contents !== undefined) fs.writeFileSync(path.join(dir, "index.html"), contents, "utf8");
	process.env.ZETA_PAGES_DIR = dir;
	return dir;
}

function request(pathname: string): Request {
	return new Request(`http://127.0.0.1:43143${pathname}`);
}

afterEach(() => {
	registerServeInstanceUrls(null);
	if (previousPagesDir === undefined) delete process.env.ZETA_PAGES_DIR;
	else process.env.ZETA_PAGES_DIR = previousPagesDir;
});

afterAll(() => {
	for (const dir of tempDirs) fs.rmSync(dir, { recursive: true, force: true });
});

describe("resolvePagesSurfacePath", () => {
	test("maps every resume entry and alias to the resume client route", () => {
		expect(resolvePagesSurfacePath("/pages/resume/")).toBe("/resume");
		expect(resolvePagesSurfacePath("/pages/resume")).toBe("/resume");
		expect(resolvePagesSurfacePath("/resume")).toBe("/resume");
		expect(resolvePagesSurfacePath("/resume/")).toBe("/resume");
		expect(resolvePagesSurfacePath("/zeta-pages/resume")).toBe("/resume");
		expect(resolvePagesSurfacePath("/zeta-pages/resume/")).toBe("/resume");
	});

	test("maps every factory entry and alias to the factory client route", () => {
		expect(resolvePagesSurfacePath("/pages/factory/")).toBe("/factory");
		expect(resolvePagesSurfacePath("/pages/factory")).toBe("/factory");
		expect(resolvePagesSurfacePath("/factory")).toBe("/factory");
		expect(resolvePagesSurfacePath("/factory/")).toBe("/factory");
		expect(resolvePagesSurfacePath("/zeta-pages/factory")).toBe("/factory");
		expect(resolvePagesSurfacePath("/zeta-pages/factory/")).toBe("/factory");
	});

	test("maps every board entry and alias to the board client route", () => {
		expect(resolvePagesSurfacePath("/pages/board/")).toBe("/board");
		expect(resolvePagesSurfacePath("/pages/board")).toBe("/board");
		expect(resolvePagesSurfacePath("/board")).toBe("/board");
		expect(resolvePagesSurfacePath("/board/")).toBe("/board");
		expect(resolvePagesSurfacePath("/zeta-pages/board")).toBe("/board");
	});

	test("keeps the existing entries and asset mounts", () => {
		expect(resolvePagesSurfacePath("/pages/home/")).toBe("/home");
		expect(resolvePagesSurfacePath("/home")).toBe("/home");
		expect(resolvePagesSurfacePath("/pages/team/")).toBe("/team");
		expect(resolvePagesSurfacePath("/pages/rooms/")).toBe("/rooms");
		expect(resolvePagesSurfacePath("/pages/im/")).toBe("/im");
		expect(resolvePagesSurfacePath("/pages/models/")).toBe("/models");
		expect(resolvePagesSurfacePath("/pages/assets/app.js")).toBe("/assets/app.js");
		expect(resolvePagesSurfacePath("/zeta-pages/assets/app.js")).toBe("/assets/app.js");
		expect(resolvePagesSurfacePath("/")).toBe("/home");
		expect(resolvePagesSurfacePath("/settings")).toBe("/settings");
	});

	test("maps every settings entry and alias to the settings client route", () => {
		expect(resolvePagesSurfacePath("/pages/settings/")).toBe("/settings");
		expect(resolvePagesSurfacePath("/pages/settings")).toBe("/settings");
		expect(resolvePagesSurfacePath("/settings")).toBe("/settings");
		expect(resolvePagesSurfacePath("/settings/")).toBe("/settings");
		expect(resolvePagesSurfacePath("/zeta-pages/settings")).toBe("/settings");
		expect(resolvePagesSurfacePath("/zeta-pages/settings/")).toBe("/settings");
	});

	test("maps every plugins entry and alias to the plugins client route", () => {
		expect(resolvePagesSurfacePath("/pages/plugins/")).toBe("/plugins");
		expect(resolvePagesSurfacePath("/pages/plugins")).toBe("/plugins");
		expect(resolvePagesSurfacePath("/plugins")).toBe("/plugins");
		expect(resolvePagesSurfacePath("/plugins/")).toBe("/plugins");
		expect(resolvePagesSurfacePath("/zeta-pages/plugins")).toBe("/plugins");
		expect(resolvePagesSurfacePath("/zeta-pages/plugins/")).toBe("/plugins");
	});

	test("maps every help entry and alias to the help client route", () => {
		expect(resolvePagesSurfacePath("/pages/help/")).toBe("/help");
		expect(resolvePagesSurfacePath("/pages/help")).toBe("/help");
		expect(resolvePagesSurfacePath("/help")).toBe("/help");
		expect(resolvePagesSurfacePath("/help/")).toBe("/help");
		expect(resolvePagesSurfacePath("/zeta-pages/help")).toBe("/help");
		expect(resolvePagesSurfacePath("/zeta-pages/help/")).toBe("/help");
	});
});

describe("classifyRequest page entries", () => {
	test("the pages CSP permits same-origin Stats frames and connections", () => {
		expect(PAGES_CSP).toContain("frame-src 'self'");
		expect(PAGES_CSP).toContain("connect-src 'self'");
	});

	test("the board and the other direct entries stay on the pages surface", () => {
		expect(classifyRequest(request("/pages/board/"), true, true)).toEqual({ type: "pages-static" });
		expect(classifyRequest(request("/board"), true, true)).toEqual({ type: "pages-static" });
		expect(classifyRequest(request("/zeta-pages/board"), true, true)).toEqual({ type: "pages-static" });
		expect(classifyRequest(request("/pages/board/"), true, false)).toEqual({ type: "unavailable" });
		expect(classifyRequest(request("/home"), true, true)).toEqual({ type: "pages-static" });
		expect(classifyRequest(request("/factory"), true, true)).toEqual({ type: "pages-static" });
		expect(classifyRequest(request("/pages/factory/"), true, true)).toEqual({ type: "pages-static" });
		expect(classifyRequest(request("/team"), true, true)).toEqual({ type: "pages-static" });
		expect(classifyRequest(request("/pages/plugins/"), true, true)).toEqual({ type: "pages-static" });
		expect(classifyRequest(request("/plugins"), true, true)).toEqual({ type: "pages-static" });
		expect(classifyRequest(request("/zeta-pages/plugins"), true, true)).toEqual({ type: "pages-static" });
		expect(classifyRequest(request("/"), true, true)).toEqual({ type: "pages-static" });
		expect(classifyRequest(request("/settings"), true, true)).toEqual({ type: "pages-static" });
		expect(classifyRequest(request("/settings/"), true, true)).toEqual({ type: "pages-static" });
		expect(classifyRequest(request("/pages/settings/"), true, true)).toEqual({ type: "pages-static" });
		expect(classifyRequest(request("/zeta-pages/settings"), true, true)).toEqual({ type: "pages-static" });
		expect(classifyRequest(request("/settings"), true, false)).toEqual({ type: "unavailable" });
		expect(classifyRequest(request("/resume"), true, true)).toEqual({ type: "pages-static" });
		expect(classifyRequest(request("/pages/resume/"), true, true)).toEqual({ type: "pages-static" });
		expect(classifyRequest(request("/zeta-pages/resume"), true, true)).toEqual({ type: "pages-static" });
		expect(classifyRequest(request("/help"), true, true)).toEqual({ type: "pages-static" });
		expect(classifyRequest(request("/pages/help/"), true, true)).toEqual({ type: "pages-static" });
		expect(classifyRequest(request("/zeta-pages/help"), true, true)).toEqual({ type: "pages-static" });
		expect(classifyRequest(request("/help"), true, false)).toEqual({ type: "unavailable" });
	});

	test("the pages host owns /health and /api/v1/* ahead of the gateway", () => {
		expect(classifyRequest(request("/health"), true, true)).toEqual({ type: "pages" });
		expect(classifyRequest(request("/api/v1/bootstrap"), true, true)).toEqual({ type: "pages" });
		expect(classifyRequest(request("/api/v1/query"), true, true)).toEqual({ type: "pages" });
		expect(classifyRequest(request("/api/v1/query"), false, false)).toEqual({ type: "pages" });
		expect(classifyRequest(request("/api/agents"), false, true)).toEqual({ type: "unavailable" });
	});
});

describe("serve identity and the pages command", () => {
	test("advertises pages only when the bundle exists", () => {
		registerServeInstanceUrls({
			webUrl: "http://127.0.0.1:43143",
			statsUrl: "http://127.0.0.1:43147",
			gatewayUrl: "http://127.0.0.1:43143",
		});
		pagesBundle("<!doctype html><title>pages</title>");
		expect(resolvePagesDir()).not.toBeNull();
		expect(serveIdentity().profile).toBeDefined();
		expect(serveIdentity().pages?.home).toBe("http://127.0.0.1:43143/pages/home/");
		expect(serveIdentity().pages?.factory).toBe("http://127.0.0.1:43143/pages/factory/");
		expect(serveIdentity().pages?.board).toBe("http://127.0.0.1:43143/pages/board/");
		expect(serveIdentity().pages?.models).toBe("http://127.0.0.1:43143/pages/models/");
		expect(serveIdentity().pages?.plugins).toBe("http://127.0.0.1:43143/pages/plugins/");
		expect(serveIdentity().pages?.settings).toBe("http://127.0.0.1:43143/pages/settings/");
		expect(serveIdentity().pages?.resume).toBe("http://127.0.0.1:43143/pages/resume/");

		pagesBundle(undefined);
		expect(resolvePagesDir()).toBeNull();
		const identity = serveIdentity();
		expect(identity.webUrl).toBe("http://127.0.0.1:43143");
		expect(identity.pages).toBeUndefined();
	});

	test("identity and PAGE_NAMES agree with the canonical page surface manifest", () => {
		registerServeInstanceUrls({
			webUrl: "http://127.0.0.1:43143",
			statsUrl: "http://127.0.0.1:43147",
			gatewayUrl: "http://127.0.0.1:43143",
		});
		pagesBundle("<!doctype html><title>pages</title>");
		const pages = serveIdentity().pages;
		expect(pages).toBeDefined();
		const ids = PAGES_SURFACE_MANIFEST.map(entry => entry.id);
		expect(ids).toEqual([
			"home",
			"factory",
			"resume",
			"team",
			"rooms",
			"im",
			"models",
			"board",
			"plugins",
			"settings",
			"remote",
			"help",
			"business",
		]);
		expect(new Set(ids).size).toBe(ids.length);
		// `PAGE_NAMES` is the full target list: the bundle pages plus Stats.
		expect([...PAGE_NAMES].map(String).sort()).toEqual([...ids, "stats"].sort());
		expect(Object.keys(pages ?? {}).sort()).toEqual([...ids].sort());
		for (const entry of PAGES_SURFACE_MANIFEST) {
			expect(entry.path).toBe(`/${entry.id}`);
			expect(pages?.[entry.id]).toBe(`http://127.0.0.1:43143${pagesSurfacePath(entry.id)}`);
			expect(resolvePagesSurfacePath(`/pages/${entry.id}`)).toBe(entry.path);
			expect(resolvePagesSurfacePath(`/pages/${entry.id}/`)).toBe(entry.path);
			expect(resolvePagesSurfacePath(`/zeta-pages/${entry.id}`)).toBe(entry.path);
			expect(resolvePagesSurfacePath(`/zeta-pages/${entry.id}/`)).toBe(entry.path);
			expect(resolvePagesSurfacePath(entry.path)).toBe(entry.path);
			expect(resolvePagesSurfacePath(`${entry.path}/`)).toBe(entry.path);
			expect(resolvePagesSurfacePath("/")).toBe("/home");
		}
	});

	test("PAGE_NAMES carries board, models, plugins, settings, remote and help, and the command resolves advertised and fallback URLs", () => {
		expect(PAGE_NAMES).toContain("home");
		expect(PAGE_NAMES).toContain("factory");
		expect(PAGE_NAMES).toContain("resume");
		expect(PAGE_NAMES).toContain("models");
		expect(PAGE_NAMES).toContain("board");
		expect(PAGE_NAMES).toContain("plugins");
		expect(PAGE_NAMES).toContain("settings");
		expect(PAGE_NAMES).toContain("remote");
		expect(PAGE_NAMES).toContain("help");
		expect(PAGE_NAMES).toContain("business");
		const identity = {
			app: "zeta",
			version: "0.0.0",
			pid: 1,
			startedAt: new Date().toISOString(),
			webUrl: "http://127.0.0.1:43143/",
			pages: {
				resume: "http://127.0.0.1:43143/pages/resume/",
				team: "",
				rooms: "",
				im: "",
				models: "http://127.0.0.1:43143/pages/models/",
				board: "http://127.0.0.1:43143/pages/board/",
				plugins: "http://127.0.0.1:43143/pages/plugins/",
				settings: "http://127.0.0.1:43143/pages/settings/",
				remote: "http://127.0.0.1:43143/pages/remote/",
				help: "http://127.0.0.1:43143/pages/help/",
			},
		};
		expect(pageUrlFromIdentity(identity, "models")).toBe("http://127.0.0.1:43143/pages/models/");
		expect(pageUrlFromIdentity(identity, "board")).toBe("http://127.0.0.1:43143/pages/board/");
		expect(pageUrlFromIdentity(identity, "plugins")).toBe("http://127.0.0.1:43143/pages/plugins/");
		expect(pageUrlFromIdentity(identity, "settings")).toBe("http://127.0.0.1:43143/pages/settings/");
		expect(pageUrlFromIdentity(identity, "remote")).toBe("http://127.0.0.1:43143/pages/remote/");
		expect(pageUrlFromIdentity(identity, "help")).toBe("http://127.0.0.1:43143/pages/help/");
		const fallback = { ...identity, pages: undefined };
		expect(pageUrlFromIdentity(fallback, "models")).toBe("http://127.0.0.1:43143/pages/models/");
		expect(pageUrlFromIdentity(fallback, "board")).toBe("http://127.0.0.1:43143/pages/board/");
		expect(pageUrlFromIdentity(fallback, "plugins")).toBe("http://127.0.0.1:43143/pages/plugins/");
		expect(pageUrlFromIdentity(fallback, "settings")).toBe("http://127.0.0.1:43143/pages/settings/");
		expect(pageUrlFromIdentity(fallback, "remote")).toBe("http://127.0.0.1:43143/pages/remote/");
		expect(pageUrlFromIdentity(fallback, "help")).toBe("http://127.0.0.1:43143/pages/help/");
	});
});

describe("page target registry", () => {
	test("one table carries every target, in listing order", () => {
		expect(PAGE_TARGETS.map(target => target.id)).toEqual([
			"home",
			"factory",
			"resume",
			"team",
			"rooms",
			"im",
			"models",
			"board",
			"plugins",
			"settings",
			"remote",
			"help",
			"business",
			"stats",
		]);
		expect(new Set(PAGE_TARGET_IDS).size).toBe(PAGE_TARGET_IDS.length);
		expect(PAGE_TARGETS.filter(target => target.kind === "stats").map(target => target.id)).toEqual(["stats"]);
		for (const target of PAGE_TARGETS) {
			expect(target.path).toBe(`/${target.id}`);
			expect(pageTarget(target.id)).toBe(target);
			expect(isPageTargetId(target.id)).toBe(true);
		}
		expect(isPageTargetId("nope")).toBe(false);
		expect(() => pageTarget("nope" as PageTargetId)).toThrow();
		expect(PAGE_SURFACE_TARGETS.map(target => target.id)).toEqual(PAGES_SURFACE_MANIFEST.map(entry => entry.id));
	});

	test("pages come from the advertised URL or the host front door", () => {
		expect(pageTargetUrl({ webUrl: "http://127.0.0.1:43143/" }, "board")).toBe("http://127.0.0.1:43143/pages/board/");
		expect(
			pageTargetUrl(
				{ webUrl: "http://127.0.0.1:43143", pages: { board: "http://127.0.0.1:43143/custom/board/" } },
				"board",
			),
		).toBe("http://127.0.0.1:43143/custom/board/");
		expect(pageTargetUrl({}, "board")).toBeUndefined();
	});

	test("Stats resolves through the owning host, never a guessed port", () => {
		expect(pageTargetUrl({ webUrl: "http://127.0.0.1:43143/" }, "stats")).toBe("http://127.0.0.1:43143/stats/");
		// A `--stats-only` serve has no front door; its dashboard origin answers.
		expect(pageTargetUrl({ statsUrl: "http://127.0.0.1:43147/" }, "stats")).toBe("http://127.0.0.1:43147/");
		expect(pageTargetUrl({}, "stats")).toBeUndefined();
		expect(pageTargetUrl({ webUrl: "http://127.0.0.1:43143" }, "stats", { trace: "/tmp/a b.jsonl" })).toBe(
			"http://127.0.0.1:43143/stats/#/traces?s=%2Ftmp%2Fa%20b.jsonl",
		);
		// The same-origin ingress stays classified as Stats on the main listener.
		expect(classifyRequest(request("/stats/"), true, true)).toEqual({ type: "stats" });
		expect(classifyRequest(request("/stats"), true, false)).toEqual({ type: "stats" });
	});

	test("the Terminal allowlist mirrors this registry", () => {
		const go = fs.readFileSync(
			new URL("../../../../terminal/mygo-trial/native/shell/host_actions.go", import.meta.url),
			"utf8",
		);
		const constants = new Map<string, string>();
		for (const match of go.matchAll(/^\t(hostPage\w+)\s+=\s+"([^"]+)"/gmu)) constants.set(match[1]!, match[2]!);
		const block = go.match(/var hostPageTargets = \[\]hostPageTarget\{([\s\S]*?)\n\}/u)?.[1] ?? "";
		const entries = [...block.matchAll(/\{id: (hostPage\w+)(, native: true)?\}/gu)].map(match => ({
			id: constants.get(match[1]!),
			native: match[2] !== undefined,
		}));
		expect(entries.map(entry => entry.id)).toEqual([...PAGE_TARGET_IDS]);
		// The Terminal opens its in-app sheets for settings/help; every other
		// target is the hosted page (plugins falls back natively when offline).
		expect(entries.filter(entry => entry.native).map(entry => entry.id)).toEqual(["settings", "help"]);
	});
});
