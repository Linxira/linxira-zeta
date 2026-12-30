import { describe, expect, it } from "bun:test";
import { VERSION } from "@linxiraos/pi-utils";
import { backendAttachIntent, resolveBackendTarget, resolveStartupTransport } from "../src/backend/attach-intent";
import { clearBackendProbeCache, discoverBackend, discoverBackends, probeBackendIdentity } from "../src/backend/client";
import { ensureHost } from "../src/backend/ensure-host";
import type { ServeRegistration } from "../src/server/serve-registry";
import type { ServeIdentity } from "../src/server/web-gateway/identity";
import { parseArgs } from "../src/cli/args";

function identity(pid: number, version = VERSION, port = 45000 + pid): ServeIdentity {
	return {
		app: "zeta",
		version,
		pid,
		startedAt: new Date().toISOString(),
		webUrl: `http://127.0.0.1:${port}`,
		statsUrl: `http://127.0.0.1:${port + 1}`,
		gatewayUrl: `http://127.0.0.1:${port + 2}`,
	};
}

function registration(pid: number, version = VERSION, port = 45000 + pid): ServeRegistration {
	return {
		pid,
		version,
		webUrl: `http://127.0.0.1:${port}`,
		statsUrl: `http://127.0.0.1:${port + 1}`,
		gatewayUrl: `http://127.0.0.1:${port + 2}`,
		startedAt: new Date().toISOString(),
		cwd: "/repo",
	};
}

function target(pid: number, version = VERSION) {
	const id = identity(pid, version);
	return { baseUrl: id.gatewayUrl ?? id.webUrl!, identity: id };
}

function responseFetch(handlers: Record<string, () => Response | Promise<Response>>): typeof fetch {
	return Object.assign(
		async (input: string | URL | Request) => {
			const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
			const identityHandler = url.match(/^(.*)\/api\/server\/identity$/)?.[1];
			if (identityHandler && handlers[identityHandler]) return handlers[identityHandler]!();
			for (const [prefix, handler] of Object.entries(handlers)) {
				if (url.startsWith(prefix)) return handler();
			}
			return new Response("not found", { status: 404 });
		},
		{ preconnect: () => undefined },
	) as unknown as typeof fetch;
}

describe("fast attach probe budget", () => {
	it("probes registrations in parallel", async () => {
		const regs = [registration(101), registration(102), registration(103)];
		let active = 0;
		let maxActive = 0;
		const probe = async (url: string) => {
			active += 1;
			maxActive = Math.max(maxActive, active);
			await Bun.sleep(15);
			active -= 1;
			const reg = regs.find(entry => entry.webUrl === url)!;
			return identity(reg.pid, VERSION, 46000 + reg.pid);
		};
		const result = await ensureHost({
			registrations: () => regs,
			probe: probe as never,
			isAlive: () => true,
			cwd: "/repo",
		});
		expect(maxActive).toBeGreaterThan(1);
		expect(result).toMatchObject({ action: "reused", pid: 101 });
	});

	it("does not probe duplicate registrations twice", async () => {
		const reg = registration(111);
		const urls: string[] = [];
		const result = await ensureHost({
			registrations: () => [reg, { ...reg }, { ...reg, webUrl: `${reg.webUrl}/` }],
			probe: async (url: string) => {
				urls.push(url);
				return identity(111, VERSION, 46111);
			},
			isAlive: () => true,
			cwd: "/repo",
		});
		expect(result.action).toBe("reused");
		expect(urls).toHaveLength(1);
	});

	it("caches positive discovery results and reuses them for ensureHost", async () => {
		const baseUrl = "http://127.0.0.1:47001";
		let fetches = 0;
		const fetchImpl = responseFetch({
			[baseUrl]: () => {
				fetches += 1;
				return Response.json(identity(201, VERSION, 47001));
			},
		});
		const options = { url: baseUrl, env: {}, timeoutMs: 100, fetchImpl };
		expect((await discoverBackends(options)).map(entry => entry.identity.pid)).toEqual([201]);
		expect((await discoverBackend(options))?.identity.pid).toBe(201);
		const probe = await probeBackendIdentity(baseUrl, { fetchImpl, timeoutMs: 100 });
		expect(probe?.pid).toBe(201);
		expect(fetches).toBe(1);
		clearBackendProbeCache(fetchImpl);
	});

	it("does not double-probe between discovery and ensureHost", async () => {
		const baseUrl = "http://127.0.0.1:47002";
		let probes = 0;
		const fetchImpl = responseFetch({
			[baseUrl]: () => {
				probes += 1;
				return Response.json(identity(202, VERSION, 47002));
			},
		});
		const first = await discoverBackends({ url: baseUrl, env: {}, timeoutMs: 100, fetchImpl });
		expect(first.map(entry => entry.identity.pid)).toEqual([202]);
		const ensured = await probeBackendIdentity(baseUrl, { fetchImpl, timeoutMs: 100 });
		expect(ensured?.pid).toBe(202);
		expect(probes).toBe(1);
		clearBackendProbeCache(fetchImpl);
	});

	it("does not cache failed probes", async () => {
		const baseUrl = "http://127.0.0.1:47003";
		let fetches = 0;
		const fetchImpl = responseFetch({
			[baseUrl]: () => {
				fetches += 1;
				return fetches === 1 ? new Response("down", { status: 503 }) : Response.json(identity(203, VERSION, 47003));
			},
		});
		expect(await discoverBackend({ url: baseUrl, env: {}, timeoutMs: 100, fetchImpl })).toBeNull();
		expect(await discoverBackend({ url: baseUrl, env: {}, timeoutMs: 100, fetchImpl })).not.toBeNull();
		expect(fetches).toBe(2);
		clearBackendProbeCache(fetchImpl);
	});

	it("clears cached identities after a handoff replaces the host", async () => {
		const baseUrl = "http://127.0.0.1:47004";
		const routes: Record<string, () => Response> = {
			[baseUrl]: () => Response.json(identity(204, VERSION, 47004)),
		};
		const fetchImpl = responseFetch(routes);
		expect(await probeBackendIdentity(baseUrl, { fetchImpl, timeoutMs: 100 })).toMatchObject({ pid: 204 });
		routes[baseUrl] = () => Response.json(identity(205, VERSION, 47004));
		clearBackendProbeCache(fetchImpl);
		expect(await probeBackendIdentity(baseUrl, { fetchImpl, timeoutMs: 100 })).toMatchObject({ pid: 205 });
		clearBackendProbeCache(fetchImpl);
	});
});

describe("fast attach startup semantics", () => {
	it("keeps explicit --attach fail-closed on version mismatch", async () => {
		await expect(
			resolveStartupTransport({ attach: true } as never, ["--attach"], {
				interactive: true,
				backendEnabled: true,
				ensureHost: async () => ({ pid: 1, webUrl: "http://127.0.0.1:1", gatewayUrl: null }),
				discoverAll: async () => [target(301, "0.0.1")],
			}),
		).rejects.toMatchObject({ code: "version-mismatch" });
	});

	it("keeps explicit --attach fail-closed when no host answers", async () => {
		await expect(
			resolveStartupTransport(parseArgs(["--attach"]), ["--attach"], {
				interactive: true,
				backendEnabled: true,
				registryFile: "/tmp/zeta-fast-attach-empty-registry.json",
				discoverAll: async () => [],
			}),
		).rejects.toMatchObject({ code: "unavailable" });
	});

	it("keeps implicit fallback to local when no host is reachable and startup is disabled", async () => {
		const transport = await resolveStartupTransport(parseArgs(["-p", "hello"]), ["-p", "hello"], {
			interactive: false,
			print: true,
			backendEnabled: true,
			discoverAll: async () => [],
		});
		expect(transport).toEqual({ kind: "in-process" });
	});

	it("does not re-probe after ensureHost starts a new host", async () => {
		let discovered = 0;
		const ensured = {
			action: "started",
			pid: 402,
			webUrl: "http://127.0.0.1:47401",
			gatewayUrl: "http://127.0.0.1:47403",
			identity: identity(402, VERSION, 47401),
		};
		const transport = await resolveStartupTransport(parseArgs([]), [], {
			interactive: true,
			backendEnabled: true,
			registryFile: "/tmp/zeta-fast-attach-missing-registry.json",
			ensureHost: async () => ensured,
			discoverAll: async () => {
				discovered += 1;
				return [];
			},
		});
		expect(discovered).toBe(1);
		expect(transport).toMatchObject({
			kind: "backend",
			target: { backend: { baseUrl: ensured.gatewayUrl, identity: ensured.identity } },
		});
	});

	it("resolves session ownership across each discovered backend once", async () => {
		const first = target(501);
		const second = target(502);
		const calls: string[] = [];
		const fetchImpl = responseFetch({
			[first.baseUrl]: () => {
				calls.push("first");
				return Response.json({ sessions: [{ id: "wanted", cwd: "/repo", modified: "2026-01-02T00:00:00Z" }] });
			},
			[second.baseUrl]: () => {
				calls.push("second");
				return Response.json({ sessions: [{ id: "other", cwd: "/repo", modified: "2026-01-01T00:00:00Z" }] });
			},
		});
		const resolved = await resolveBackendTarget(
			{ sessionId: "wanted", newSession: false, explicit: false },
			{ fetchImpl, discoverAll: async () => [first, second] },
		);
		expect(resolved?.backend.identity.pid).toBe(501);
		expect(calls).toHaveLength(2);
	});
});
