/**
 * Time windows narrowing reads of local history (sessions, prompts, recaps,
 * transcript records). Bounds are Unix milliseconds: `since` inclusive,
 * `until` exclusive; an omitted bound is open.
 */

/** A half-open `[since, until)` span of Unix milliseconds; omitted bounds are open. */
export interface TimeWindow {
	since?: number;
	until?: number;
}

/** Whether the instant `at` falls inside `window`; an absent window holds every instant. */
export function inWindow(at: number, window: TimeWindow | undefined): boolean {
	return (window?.since === undefined || at >= window.since) && (window?.until === undefined || at < window.until);
}

/** `YYYY-MM-DD HH:MM` in local time. */
export function localMinute(at: number): string {
	const time = new Date(at);
	const pad = (value: number) => String(value).padStart(2, "0");
	return `${time.getFullYear()}-${pad(time.getMonth() + 1)}-${pad(time.getDate())} ${pad(time.getHours())}:${pad(time.getMinutes())}`;
}

const WINDOW_AGE_UNIT_MS: Record<string, number> = { m: 60_000, h: 3_600_000, d: 86_400_000, w: 604_800_000 };

/**
 * Unix milliseconds of a `since`/`until` query value: an age before now (`90m`,
 * `36h`, `8d`, `2w`), an ISO date (local midnight), or an ISO date-time (local
 * unless it names a zone). Matches the archive tool's window grammar.
 */
function parseWindowInstant(value: string, name: "since" | "until", now: number, scheme: string): number {
	const text = value.trim();
	const age = /^(\d+(?:\.\d+)?)\s*([mhdw])$/i.exec(text);
	if (age) return now - Number(age[1]) * WINDOW_AGE_UNIT_MS[age[2].toLowerCase()];
	const day = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
	// Date.parse reads a bare date as UTC midnight; a user means their own.
	if (day) return new Date(Number(day[1]), Number(day[2]) - 1, Number(day[3])).getTime();
	const at = Date.parse(text);
	if (Number.isNaN(at)) {
		throw new Error(
			`${scheme}:// ${name} must be an age like "8d", an ISO date (YYYY-MM-DD), or an ISO date-time; got "${value}"`,
		);
	}
	return at;
}

/**
 * The window of `since`/`until` query parameters; `undefined` when neither is
 * given. Throws when a bound is unreadable or `since` is not before `until`.
 */
export function parseTimeWindowQuery(
	scheme: string,
	params: { since: string | null; until: string | null },
	now: number = Date.now(),
): TimeWindow | undefined {
	if (params.since === null && params.until === null) return undefined;
	const window: TimeWindow = {
		since: params.since === null ? undefined : parseWindowInstant(params.since, "since", now, scheme),
		until: params.until === null ? undefined : parseWindowInstant(params.until, "until", now, scheme),
	};
	if (window.since !== undefined && window.until !== undefined && window.since >= window.until) {
		throw new Error(`${scheme}:// since must be before until`);
	}
	return window;
}

/** Whether activity from `first` through `last` overlaps `window`; an absent window overlaps everything. */
export function overlapsWindow(first: number, last: number, window: TimeWindow | undefined): boolean {
	return (
		(window?.since === undefined || last >= window.since) && (window?.until === undefined || first < window.until)
	);
}
