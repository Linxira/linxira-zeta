/**
 * `zetacode pages open` resolves every target through the shared page-target
 * registry and the owning host; these tests exercise the CLI entry directly
 * (the TUI wrapper is covered in `test/slash-commands/pages.test.ts`).
 */
import { afterEach, describe, expect, it, spyOn, vi } from "bun:test";
import { VERSION } from "@linxiraos/pi-utils";
import { openPageTarget, PAGE_NAMES, pageUrlFromIdentity } from "../../src/cli/pages-cli";
import * as serveRegistry from "../../src/server/serve-registry";
import type { ServeDiscovery } from "../../src/server/serve-registry";
import type { ServeIdentity } from "../../src/server/web-gateway/identity";
import * as opener from "../../src/utils/open";

const WEB_URL = "http://127.0.0.1:43141";

const IDENTITY: ServeIdentity = {
	app: "zeta",
	version: VERSION,
	pid: process.pid,
	startedAt: new Date().toISOString(),
	webUrl: WEB_URL,
	statsUrl: "http://127.0.0.1:43147",
};

const DISCOVERY: ServeDiscovery = {
	identity: IDENTITY,
	registration: null,
	staleRegistration: null,
	probedUrl: WEB_URL,
};

const MISSING: ServeDiscovery = {
	identity: null,
	registration: null,
	staleRegistration: null,
	probedUrl: null,
};

afterEach(() => {
	vi.restoreAllMocks();
});

describe("zetacode pages open", () => {
	it("lists the page bundle plus Stats", () => {
		expect([...PAGE_NAMES]).toContain("board");
		expect([...PAGE_NAMES]).toContain("stats");
	});

	it("resolves the Stats target on the discovered host without opening a browser", async () => {
		const openSpy = spyOn(opener, "openPath").mockImplementation(() => {});
		spyOn(serveRegistry, "discoverServeInstance").mockResolvedValue(DISCOVERY);

		const result = await openPageTarget("stats", { open: false });

		expect(result).toEqual({ url: `${WEB_URL}/stats/`, opened: false });
		expect(openSpy).not.toHaveBeenCalled();
	});

	it("adds the session trace route for /trace", async () => {
		spyOn(serveRegistry, "discoverServeInstance").mockResolvedValue(DISCOVERY);
		const result = await openPageTarget("stats", { open: false, trace: "/tmp/session 1.jsonl" });
		expect(result.url).toBe(`${WEB_URL}/stats/#/traces?s=%2Ftmp%2Fsession%201.jsonl`);
	});

	it("reports a missing host explicitly", async () => {
		spyOn(serveRegistry, "discoverServeInstance").mockResolvedValue(MISSING);
		await expect(openPageTarget("board", { open: false })).rejects.toThrow("zetacode serve");
	});

	it("reports a registered host that stopped answering", async () => {
		spyOn(serveRegistry, "discoverServeInstance").mockResolvedValue({
			...MISSING,
			staleRegistration: { pid: 4242, webUrl: WEB_URL } as ServeDiscovery["staleRegistration"],
		});
		await expect(openPageTarget("board", { open: false })).rejects.toThrow("not answering");
	});

	it("resolves Stats on the attached origin", async () => {
		spyOn(serveRegistry, "probeServeIdentity").mockResolvedValue(IDENTITY);
		const result = await openPageTarget("stats", { baseUrl: "http://127.0.0.1:45011", open: false });
		expect(result.url).toBe("http://127.0.0.1:45011/stats/");
	});

	it("binds an attached host and never falls back to another port", async () => {
		const openSpy = spyOn(opener, "openPath").mockImplementation(() => {});
		const discoverSpy = spyOn(serveRegistry, "discoverServeInstance");
		spyOn(serveRegistry, "probeServeIdentity").mockResolvedValue(null);

		await expect(openPageTarget("team", { baseUrl: "http://127.0.0.1:45011" })).rejects.toThrow("host unavailable");
		expect(discoverSpy).not.toHaveBeenCalled();
		expect(openSpy).not.toHaveBeenCalled();
	});

	it("resolves pages and Stats from an advertised identity", () => {
		expect(pageUrlFromIdentity(IDENTITY, "board")).toBe(`${WEB_URL}/pages/board/`);
		expect(pageUrlFromIdentity(IDENTITY, "stats")).toBe(`${WEB_URL}/stats/`);
		const statsOnly: ServeIdentity = { ...IDENTITY, webUrl: undefined };
		expect(pageUrlFromIdentity(statsOnly, "stats")).toBe("http://127.0.0.1:43147/");
		expect(pageUrlFromIdentity(statsOnly, "board")).toBeUndefined();
	});
});
