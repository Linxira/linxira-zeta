/**
 * Web Gateway — read-only project calendar (`<cwd>/.zeta/calendar/events/`).
 *
 * Route registered in `../web-gateway.ts`:
 *
 *   GET /api/calendar?cwd=…&from=…&to=…&project=…&limit=…
 *       → `{ cwd, events, warnings }`
 *
 * The store and validation live in `../../tools/calendar-store` so the built-in
 * `calendar` tool and this route share one parser. Mutations stay with the
 * agent tool for now; this route never writes.
 */

import { type CalendarListParams, calendarFilterFromParams, loadCalendarEvents } from "../../tools/calendar-store";
import { resolveRoot } from "./project-root";

function json(data: unknown, status = 200): Response {
	return Response.json(data, { status });
}

function messageOf(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

/** GET /api/calendar → `{ cwd, events, warnings }`. */
export async function handleCalendarList(req: Request): Promise<Response> {
	if (req.method !== "GET") return json({ error: "Method not allowed" }, 405);
	const search = new URL(req.url).searchParams;
	let limit: number | undefined;
	const rawLimit = search.get("limit");
	if (rawLimit !== null) {
		const trimmed = rawLimit.trim();
		if (!/^[1-9]\d*$/.test(trimmed)) return json({ error: 'calendar: list "limit" must be a positive integer' }, 400);
		limit = Number(trimmed);
		if (!Number.isSafeInteger(limit)) return json({ error: 'calendar: list "limit" is too large' }, 400);
	}
	const params: CalendarListParams = {
		...(search.has("from") ? { from: search.get("from") ?? "" } : {}),
		...(search.has("to") ? { to: search.get("to") ?? "" } : {}),
		...(search.has("project") ? { project: search.get("project") ?? "" } : {}),
		...(limit !== undefined ? { limit } : {}),
	};
	let filter;
	try {
		filter = calendarFilterFromParams(params);
	} catch (error) {
		return json({ error: messageOf(error) }, 400);
	}
	const root = await resolveRoot(req);
	try {
		const { events, warnings } = await loadCalendarEvents(root, filter);
		return json({ cwd: root, events, warnings });
	} catch (error) {
		return json({ error: messageOf(error) }, 500);
	}
}
