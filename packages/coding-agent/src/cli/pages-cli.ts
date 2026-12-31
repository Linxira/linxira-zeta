/**
 * `zetacode pages open <target>` — open a scoped page target on the Zeta host
 * that owns this profile.
 *
 * IDs, paths and URL resolution come from the one `PAGE_TARGETS` registry
 * (`../server/page-targets`); this module only decides which host answers:
 *
 * - an attached backend's own origin (`baseUrl`) — the owning serve, never a
 *   different registered instance;
 * - otherwise the same-profile registered local `zetacode serve`;
 * - pure Zeta may mount its in-process page host (ADR-0237) when the caller
 *   allows it; nothing here guesses a port or starts a second Stats service.
 *
 * No page is served by this command itself.
 */
import { ZETA_WEB_PORT } from "@linxiraos/pi-utils";
import {
	isPageTargetId,
	PAGE_TARGET_IDS,
	pageTarget,
	pageTargetUrl,
	type PageTargetHost,
	type PageTargetId,
} from "../server/page-targets";
import {
	activeServeProfileScope,
	discoverServeInstance,
	probeServeIdentity,
	serveIdentityMatchesProfile,
} from "../server/serve-registry";
import type { ServeIdentity } from "../server/web-gateway/identity";
import { openPath } from "../utils/open";

export const PAGE_NAMES: readonly PageName[] = PAGE_TARGET_IDS;
export type PageName = PageTargetId;

export function isPageName(value: string): value is PageName {
	return isPageTargetId(value);
}

/** The target's page URL on `identity`, or undefined when it has none. */
export function pageUrlFromIdentity(identity: ServeIdentity, name: PageName): string | undefined {
	return pageTargetUrl(identity, name);
}

export interface OpenPageOptions {
	/** Hand the URL to the system browser (default true). */
	open?: boolean;
	/**
	 * Origin of the Serve that owns this session (an attached backend). When
	 * set, that instance is the only one considered: a silent switch to a
	 * different registered serve would show another port's state.
	 */
	baseUrl?: string;
	registryFile?: string;
	/**
	 * Pure Zeta: mount this process's in-process page host (ADR-0237) instead
	 * of requiring a `zetacode serve`. `zetacode` never passes this.
	 */
	ensureLocalHost?: boolean;
	/** Stats target only: open this session's trace route in the dashboard. */
	trace?: string;
}

export interface OpenPageResult {
	url: string;
	opened: boolean;
}

const NO_HOST_MESSAGE = "Start zetacode serve, then retry / 请先启动 zetacode serve 后重试";

function unavailableMessage(name: PageName): string {
	if (pageTarget(name).kind === "stats") return "This Zeta host does not expose the Stats dashboard";
	// Keep the historic wording: a live host without advertised pages is not a
	// missing serve, and the two states need different operator actions.
	return `This serve does not advertise the ${name} page`;
}

/**
 * Resolve the host that will answer `name`; throws with an operator-actionable
 * message instead of falling back to a guessed port or a foreign profile.
 */
async function resolvePageHost(options: OpenPageOptions): Promise<PageTargetHost> {
	if (options.baseUrl) {
		const base = options.baseUrl.replace(/\/+$/u, "");
		const identity = await probeServeIdentity(base);
		if (!identity) {
			throw new Error(
				`Zeta host unavailable at ${base} — this session's serve is not answering. ` +
					"Start zetacode serve for the same profile, then retry / 无法连接本会话的 Zeta host，请启动同 profile 的 zetacode serve 后重试",
			);
		}
		if (!serveIdentityMatchesProfile(identity, activeServeProfileScope())) {
			throw new Error(
				`Zeta host at ${base} belongs to another profile; pages never cross profiles / 该 host 属于其他 profile，页面不会跨 profile 打开`,
			);
		}
		// Resolve against the origin this session is actually attached to, not
		// the identity's self-reported URL: a forwarded/tunnelled attach reaches
		// the same listener under a different origin.
		return { webUrl: base };
	}
	if (options.ensureLocalHost === true) {
		// Lazy boundary: the page host pulls the web-gateway/stats graph and
		// would form a slash-command → gateway → ACP-builtins import cycle.
		const { ensureStandalonePageHost } = await import("../server/standalone-pages-host");
		const host = await ensureStandalonePageHost();
		return { webUrl: host.url, statsUrl: host.statsUrl };
	}
	const discovery = await discoverServeInstance({
		targetUrl: `http://127.0.0.1:${ZETA_WEB_PORT}`,
		...(options.registryFile ? { registryFile: options.registryFile } : {}),
	});
	if (discovery.identity) return discovery.identity;
	if (discovery.staleRegistration) {
		throw new Error(
			`Zeta host unavailable — the registered serve (pid ${discovery.staleRegistration.pid}) is not answering. ` +
				"Restart zetacode serve, then retry / 已注册的 zetacode serve 未响应，请重新启动后重试",
		);
	}
	throw new Error(NO_HOST_MESSAGE);
}

/**
 * The one target resolver: discover/ensure the owning host, resolve `name`
 * (page bundle target or Stats), and optionally hand the URL to the system
 * browser. A missing or unresponsive host is an error, never a guessed URL.
 *
 * `/pages`, `zetacode pages open`, `/trace` and the Terminal `page.open`
 * bridge all end up here or at {@link pageTargetUrl}.
 */
export async function openPageTarget(name: PageName, options: OpenPageOptions = {}): Promise<OpenPageResult> {
	const host = await resolvePageHost(options);
	const url = pageTargetUrl(host, name, options.trace ? { trace: options.trace } : {});
	if (!url) throw new Error(unavailableMessage(name));
	const opened = options.open !== false;
	if (opened) openPath(url);
	return { url, opened };
}
