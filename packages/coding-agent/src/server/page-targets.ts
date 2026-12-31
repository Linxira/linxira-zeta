/**
 * One registry for every page target a Zeta surface can open.
 *
 * A target is a *surface*, never a new panel: the Serve-hosted pages
 * (`/pages/<id>/`) and the same-origin Stats dashboard (`/stats/`) are both
 * mounted by the same-profile local host. Serve serves and advertises this
 * table (`pages-web-app.ts`, `web-gateway/identity.ts`), and the TUI, the CLI
 * and Terminal `page.open` resolve their IDs and URLs through it instead of
 * carrying copies. Terminal keeps a mirrored ID list in Go (it cannot import
 * this module); a drift test compares the two.
 *
 * The module is dependency-free on purpose: the static page bundle, the
 * gateway, the CLI and slash commands all import it, so it must not pull the
 * server graph into any of them.
 */

/** Every openable target, including the Stats dashboard. */
export type PageTargetId =
	| "home"
	| "factory"
	| "resume"
	| "team"
	| "rooms"
	| "im"
	| "models"
	| "board"
	| "plugins"
	| "settings"
	| "remote"
	| "help"
	| "business"
	| "stats";

/** Targets served by the static `/pages/*` bundle (everything but Stats). */
export type PageSurfaceId = Exclude<PageTargetId, "stats">;

/** `pages` = built bundle route; `stats` = the same-origin Stats Dashboard. */
export type PageTargetKind = "pages" | "stats";

export interface PageTargetDefinition {
	readonly id: PageTargetId;
	readonly kind: PageTargetKind;
	/** Direct short path on the owning host origin (`/board`, `/stats`). */
	readonly path: string;
}

/** A static-bundle target; Stats is deliberately absent. */
export interface PageSurfaceTarget extends PageTargetDefinition {
	readonly id: PageSurfaceId;
	readonly kind: "pages";
}

/**
 * Canonical table. Order is the CLI/TUI listing order and the page bundle
 * navigation order; Stats is last because it is a dashboard, not a page route.
 */
export const PAGE_TARGETS = [
	{ id: "home", kind: "pages", path: "/home" },
	{ id: "factory", kind: "pages", path: "/factory" },
	{ id: "resume", kind: "pages", path: "/resume" },
	{ id: "team", kind: "pages", path: "/team" },
	{ id: "rooms", kind: "pages", path: "/rooms" },
	{ id: "im", kind: "pages", path: "/im" },
	{ id: "models", kind: "pages", path: "/models" },
	{ id: "board", kind: "pages", path: "/board" },
	{ id: "plugins", kind: "pages", path: "/plugins" },
	{ id: "settings", kind: "pages", path: "/settings" },
	{ id: "remote", kind: "pages", path: "/remote" },
	{ id: "help", kind: "pages", path: "/help" },
	{ id: "business", kind: "pages", path: "/business" },
	{ id: "stats", kind: "stats", path: "/stats" },
] as const satisfies readonly PageTargetDefinition[];

/** Every target ID, in listing order. */
export const PAGE_TARGET_IDS: readonly PageTargetId[] = PAGE_TARGETS.map(target => target.id);

/** The static-bundle targets (`/pages/*`, direct entries, identity `pages`). */
export const PAGE_SURFACE_TARGETS: readonly PageSurfaceTarget[] = (
	PAGE_TARGETS as readonly PageTargetDefinition[]
).filter((target): target is PageSurfaceTarget => target.kind === "pages");

const TARGET_BY_ID = new Map<string, PageTargetDefinition>(PAGE_TARGETS.map(target => [target.id, target]));

/** Definition for `id`; throws on a name the registry does not carry. */
export function pageTarget(id: PageTargetId): PageTargetDefinition {
	const target = TARGET_BY_ID.get(id);
	if (!target) throw new Error(`Unknown page target: ${id}`);
	return target;
}

/** Whether `value` names a registered target (the shared allowlist check). */
export function isPageTargetId(value: string): value is PageTargetId {
	return TARGET_BY_ID.has(value);
}

/** Stable ADR-0101 bundle path for a surface target (`/pages/<id>/`). */
export function pageSurfacePath(id: PageSurfaceId): string {
	return `/pages/${id}/`;
}

/**
 * What the resolver needs from a host: the Serve identity, an ensured local
 * page host, or an attached backend. Structural so `ServeIdentity` and the
 * standalone host both fit without this module importing either.
 */
export interface PageTargetHost {
	/** Front door origin (pages plus the `/stats` proxy). */
	readonly webUrl?: string;
	/** Stats Dashboard listener, used only when there is no front door. */
	readonly statsUrl?: string;
	/** Advertised `/pages/<id>/` URLs when the bundle is servable. */
	readonly pages?: Readonly<Partial<Record<PageSurfaceId, string | undefined>>>;
}

export interface PageTargetUrlOptions {
	/** Stats only: open this session's trace route inside the dashboard. */
	readonly trace?: string;
}

function originOf(url: string | undefined): string | undefined {
	const trimmed = url?.trim();
	if (!trimmed) return undefined;
	return trimmed.replace(/\/+$/u, "");
}

function appendTrace(url: string, trace: string | undefined): string {
	return trace ? `${url}#/traces?s=${encodeURIComponent(trace)}` : url;
}

/**
 * URL to open for `id` on `host`, or `undefined` when the host cannot serve
 * it. No port is guessed: a page comes from the host's advertised URL (or its
 * advertised front door), and Stats prefers the same-origin `/stats/` ingress
 * so a forwarded or remotely attached front door still reaches the dashboard.
 */
export function pageTargetUrl(
	host: PageTargetHost,
	id: PageTargetId,
	options: PageTargetUrlOptions = {},
): string | undefined {
	const target = pageTarget(id);
	if (target.kind === "stats") {
		const web = originOf(host.webUrl);
		if (web) return appendTrace(`${web}/stats/`, options.trace);
		// A `--stats-only` serve has no front door; its dashboard is the door.
		const stats = originOf(host.statsUrl);
		return stats ? appendTrace(`${stats}/`, options.trace) : undefined;
	}
	// The kind check above narrows the table to its static-bundle entries.
	const surface = target as PageSurfaceTarget;
	const advertised = host.pages?.[surface.id];
	if (advertised) return advertised;
	const web = originOf(host.webUrl);
	return web ? `${web}${pageSurfacePath(surface.id)}` : undefined;
}
