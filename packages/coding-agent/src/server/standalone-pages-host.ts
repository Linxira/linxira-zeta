/**
 * Standalone per-process page host.
 *
 * Standalone `zeta` has no `zetacode serve` process, but its Team/Rooms/IM/
 * Models/Board/Plugins/Settings/Remote pages are still the same scoped Pages
 * contract. This module mounts that contract in-process on an ephemeral
 * loopback listener:
 *
 * - `/api/v1/*` and `/health` go to the existing `pagesHost()`;
 * - `/api/*` goes to `webGatewayFetch` (the same in-process bridge Pages ops
 *   use, so no second gateway listener is opened);
 * - `/pages/*`, `/zeta-pages/*` and direct entries serve the built bundle;
 * - `/stats*` proxies to the shared Stats Dashboard.
 *
 * It never binds a fixed shared port and never stops a foreign listener; the
 * listener dies with the standalone process. A port-owner conflict on an
 * optional preferred port falls back to an ephemeral port.
 */
import type { Server } from "bun";
import { logger } from "@linxiraos/pi-utils";
import { hostPortsFromEnv } from "../backend/ports";
import { pagesHost, isPagesRequest, isPagesWsUpgradeRequest, type PagesWsData } from "./pages-host";
import { resolvePagesDir, resolvePagesSurfacePath, servePagesWebApp } from "./pages-web-app";
import { handleStatsRequest, isStatsApiPath, isStatsProxyPath } from "./stats-proxy";
import { ensureSharedStatsHost, type SharedStatsHost } from "./stats-host";
import { registerServeInstanceUrls } from "./web-gateway/identity";
import { webGatewayFetch } from "./web-gateway";

export interface StandalonePageHost {
	readonly url: string;
	readonly port: number;
	readonly statsUrl: string;
	stop: () => void;
}

let active: StandalonePageHost | null = null;
let starting: Promise<StandalonePageHost> | null = null;

function preferredPort(): number {
	const raw = process.env.ZETA_PAGE_HOST_PORT?.trim();
	if (!raw || !/^\d+$/.test(raw)) return 0;
	const port = Number(raw);
	return Number.isSafeInteger(port) && port > 0 && port <= 65_535 ? port : 0;
}

function bindPageServer(port: number, pagesDir: string | null, stats: SharedStatsHost): Server<PagesWsData> | null {
	try {
		return Bun.serve<PagesWsData>({
			hostname: "127.0.0.1",
			port,
			idleTimeout: 0,
			websocket: {
				open(ws) {
					if (ws.data.kind === "pages") pagesHost().attachSocket(ws.data.sessionId, ws);
				},
				message() {},
				close(ws) {
					if (ws.data.kind === "pages") pagesHost().detachSocket(ws.data.sessionId, ws);
				},
			},
			fetch: async (req, srv) => {
				const remoteAddr = srv?.requestIP(req)?.address;
				if (isPagesWsUpgradeRequest(req)) {
					const response = await pagesHost().upgrade(req, srv, remoteAddr);
					return response ?? new Response(null);
				}
				if (isPagesRequest(req)) return pagesHost().handle(req, remoteAddr);
				const pathname = new URL(req.url).pathname;
				if (isStatsProxyPath(pathname) || isStatsApiPath(pathname)) {
					return handleStatsRequest(req, { enabled: true, origin: stats.url });
				}
				if (pathname.startsWith("/api/")) return webGatewayFetch(req, remoteAddr);
				const pagePath = pagesDir ? resolvePagesSurfacePath(pathname) : null;
				if (pagesDir && pagePath) {
					const rewritten = new URL(req.url);
					rewritten.pathname = pagePath;
					return servePagesWebApp(
						new Request(rewritten.toString(), { method: req.method, headers: req.headers }),
						pagesDir,
					);
				}
				return new Response("Not found", { status: 404 });
			},
		});
	} catch (error) {
		if (error instanceof Error && "code" in error && error.code === "EADDRINUSE") return null;
		throw error;
	}
}

async function start(options: { language?: string }): Promise<StandalonePageHost> {
	const stats = await ensureSharedStatsHost({
		...(options.language ? { language: options.language } : {}),
		port: hostPortsFromEnv().statsPort,
	});
	const pagesDir = resolvePagesDir();
	const preferred = preferredPort();
	let server = preferred > 0 ? bindPageServer(preferred, pagesDir, stats) : null;
	if (!server && preferred > 0) {
		logger.debug("Standalone page host preferred port is occupied; using an ephemeral port", {
			port: preferred,
		});
	}
	if (!server) server = bindPageServer(0, pagesDir, stats);
	if (!server) {
		stats.stop();
		throw new Error("Could not bind the standalone page host on loopback");
	}
	const startedAt = new Date();
	const port = server.port ?? 0;
	const url = `http://127.0.0.1:${port}`;
	registerServeInstanceUrls({ webUrl: url, statsUrl: stats.url, gatewayUrl: null }, startedAt);
	const host: StandalonePageHost = {
		url,
		port,
		statsUrl: stats.url,
		stop: () => {
			if (active !== host) return;
			active = null;
			server.stop(true);
			stats.stop();
			registerServeInstanceUrls(null);
		},
	};
	active = host;
	return host;
}

/** Start or return this process's page host. */
export async function ensureStandalonePageHost(options: { language?: string } = {}): Promise<StandalonePageHost> {
	if (active) return active;
	if (starting) return starting;
	starting = start(options).finally(() => {
		starting = null;
	});
	return starting;
}

/** Stop this process's page host (tests and explicit shutdown). */
export function stopStandalonePageHost(): void {
	active?.stop();
}

/** Test seam: clear the singleton without touching an externally injected host. */
export function setStandalonePageHostForTest(host: StandalonePageHost | null): void {
	active = host;
}
