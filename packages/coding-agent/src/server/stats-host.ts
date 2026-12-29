/**
 * Shared Stats Dashboard hosting.
 *
 * `serve` is the preferred owner when it is running: every other surface
 * (`zetacode stats`, a standalone page host) discovers the live serve's
 * published `statsUrl` and reuses it instead of opening a second writer on
 * `stats.db`. When no serve is alive, the caller starts its own dashboard
 * through the existing conflict-safe `startServer` path (reuse a compatible
 * dashboard, bind an ephemeral port beside a foreign holder).
 */
import { logger, ZETA_WEB_PORT } from "@linxiraos/pi-utils";
import { STATS_DASHBOARD_HEADER, STATS_DASHBOARD_SECURITY_VERSION } from "@linxiraos/pi-stats/port-conflict";
import { formatStatsDashboardUrl, startServer, type StartServerOptions } from "@linxiraos/pi-stats";
import { hostPortsFromEnv } from "../backend/ports";
import { discoverServeInstance } from "./serve-registry";

const PROBE_TIMEOUT_MS = 1_500;

export interface SharedStatsHost {
	readonly url: string;
	readonly hostname: string;
	readonly port: number;
	/** True when another process owns the dashboard and this process must not run ingest. */
	readonly reused: boolean;
	stop: () => void;
}

async function dashboardAnswers(origin: string): Promise<boolean> {
	try {
		const response = await fetch(`${origin.replace(/\/+$/, "")}/api/status`, {
			headers: { [STATS_DASHBOARD_HEADER]: STATS_DASHBOARD_SECURITY_VERSION },
			signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
		});
		await response.body?.cancel();
		return (
			response.status === 200 && response.headers.get(STATS_DASHBOARD_HEADER) === STATS_DASHBOARD_SECURITY_VERSION
		);
	} catch {
		return false;
	}
}

/** The live serve's published dashboard URL when it answers as a current dashboard. */
export async function findSharedServeStatsUrl(): Promise<string | undefined> {
	try {
		const discovery = await discoverServeInstance({
			targetUrl: `http://127.0.0.1:${ZETA_WEB_PORT}`,
		});
		const url = discovery.identity?.statsUrl;
		if (!url) return undefined;
		return (await dashboardAnswers(url)) ? url : undefined;
	} catch (error) {
		logger.debug("Shared stats host discovery failed", { error: String(error) });
		return undefined;
	}
}

export async function ensureSharedStatsHost(
	options: {
		language?: string;
		port?: number;
		hostname?: string;
		judge?: StartServerOptions["judge"];
		/** False forces a local dashboard (explicit non-loopback/custom host). */
		reuseServe?: boolean;
	} = {},
): Promise<SharedStatsHost> {
	const requestedPort = options.port ?? hostPortsFromEnv().statsPort;
	if (options.reuseServe !== false) {
		const shared = await findSharedServeStatsUrl();
		if (shared) {
			const parsed = new URL(shared);
			const port = Number(parsed.port) || (parsed.protocol === "https:" ? 443 : 80);
			return {
				url: shared,
				hostname: parsed.hostname,
				port,
				reused: true,
				stop: () => {},
			};
		}
	}
	const handle = await startServer(requestedPort, options.hostname, {
		...(options.language ? { language: options.language } : {}),
		...(options.judge ? { judge: options.judge } : {}),
	});
	return {
		url: formatStatsDashboardUrl(handle.hostname, handle.port),
		hostname: handle.hostname,
		port: handle.port,
		reused: handle.reused,
		stop: () => {
			if (!handle.reused) handle.stop();
		},
	};
}
