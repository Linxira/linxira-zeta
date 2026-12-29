import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { VERSION } from "@linxiraos/pi-utils";
import { STATS_DASHBOARD_HEADER, STATS_DASHBOARD_SECURITY_VERSION } from "@linxiraos/pi-stats/port-conflict";
import { ensureSharedStatsHost } from "../../src/server/stats-host";
import * as serveRegistry from "../../src/server/serve-registry";

const servers: Array<ReturnType<typeof Bun.serve>> = [];

afterEach(() => {
	for (const server of servers.splice(0)) server.stop(true);
});

describe("shared stats hosting", () => {
	test("reuses the live serve's published stats dashboard instead of binding a second writer", async () => {
		const stats = Bun.serve({
			port: 0,
			hostname: "127.0.0.1",
			fetch: request =>
				new URL(request.url).pathname === "/api/status"
					? new Response("ok", { headers: { [STATS_DASHBOARD_HEADER]: STATS_DASHBOARD_SECURITY_VERSION } })
					: new Response("dashboard"),
		});
		servers.push(stats);
		const url = `http://127.0.0.1:${stats.port}`;
		spyOn(serveRegistry, "discoverServeInstance").mockResolvedValue({
			identity: {
				app: "zeta",
				version: VERSION,
				pid: process.pid,
				startedAt: new Date().toISOString(),
				statsUrl: url,
			},
			registration: null,
			staleRegistration: null,
			probedUrl: url,
		});

		const host = await ensureSharedStatsHost({ reuseServe: true });
		try {
			expect(host.reused).toBe(true);
			expect(host.url).toBe(url);
			expect(host.port).toBe(stats.port ?? 0);
			// The reused dashboard stays alive after a no-op stop.
			host.stop();
			const response = await fetch(`${url}/api/status`);
			expect(response.status).toBe(200);
			await response.body?.cancel();
		} finally {
			spyOn(serveRegistry, "discoverServeInstance").mockRestore();
		}
	});
});
