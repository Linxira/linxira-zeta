/**
 * `calendar` — a real, file-backed calendar store for agent use.
 *
 * The store (parsing, validation, file I/O) lives in `./calendar-store` so the
 * Web Gateway's read-only `/api/calendar` route shares one implementation with
 * the built-in tool. This module owns the tool schema, formatting and dispatch.
 */

import type { AgentTool, AgentToolResult } from "@linxiraos/pi-agent-core";
import { type } from "@linxiraos/zeta-schema";
import { prompt } from "@linxiraos/pi-utils";
import calendarDescription from "../prompts/tools/calendar.md" with { type: "text" };
import type { ToolSession } from ".";
import { ToolError } from "./tool-errors";
import {
	assertEventId,
	type CalendarEvent,
	type CalendarMutationParams,
	calendarFilterFromParams,
	createEventFromParams,
	deleteEvent,
	getProjectCalendarEventsDir,
	loadCalendarEvents,
	readEventFile,
	updateEventFromParams,
} from "./calendar-store";

export * from "./calendar-store";

export type CalendarAction = "list" | "get" | "create" | "update" | "delete";

export interface CalendarToolDetails {
	action: CalendarAction;
	/** Directory holding this project's event files. */
	path: string;
	event?: CalendarEvent;
	events?: CalendarEvent[];
	count?: number;
}

function formatEvent(event: CalendarEvent): string {
	const when =
		event.allDay && event.end === undefined
			? `all day ${event.start}`
			: event.end !== undefined
				? `${event.start} → ${event.end}`
				: event.start;
	const extras = [
		event.location !== undefined ? `@${event.location}` : undefined,
		event.project !== undefined ? `[${event.project}]` : undefined,
		event.tags !== undefined && event.tags.length > 0 ? event.tags.map(tag => `#${tag}`).join(" ") : undefined,
	].filter((part): part is string => part !== undefined);
	return `${when} | ${event.title} (${event.id})${extras.length > 0 ? ` ${extras.join(" ")}` : ""}`;
}

// =============================================================================
// Tool
// =============================================================================

const calendarSchema = type({
	action: type('"list" | "get" | "create" | "update" | "delete"').describe(
		"list: query this project's events; get/update/delete: target one event by id; create: add an event",
	),
	"id?": type("string").describe("event id (required for get, update, delete)"),
	"title?": type("string").describe("event title (required for create)"),
	"start?": type("string").describe(
		"ISO-8601 start (required for create): YYYY-MM-DD or YYYY-MM-DDTHH:mm[:ss][.fff]Z / ±HH:MM",
	),
	"end?": type("string").describe("ISO-8601 end, strictly after start; empty string clears it on update"),
	"allDay?": type("boolean").describe("whether the event spans the whole day; defaults to start being date-only"),
	"location?": type("string").describe("free-form location; empty string clears it on update"),
	"notes?": type("string").describe("free-form notes; empty string clears it on update"),
	"tags?": type("string").array().describe("tags; an empty array clears them on update"),
	"project?": type("string").describe("project label stored on the event (create/update) or used as a list filter"),
	"from?": type("string").describe("list range start, inclusive (ISO-8601)"),
	"to?": type("string").describe("list range end, inclusive (ISO-8601; a bare date covers that whole day)"),
	"limit?": type("number").describe("maximum number of events to return from list"),
}).describe("read and mutate this project's calendar events");

export type CalendarParams = typeof calendarSchema.infer;

/** File-backed calendar scoped to the session project's `.zeta/calendar` store. */
export class CalendarTool implements AgentTool<typeof calendarSchema, CalendarToolDetails> {
	readonly name = "calendar";
	readonly label = "Calendar";
	readonly summary = "List, inspect, create, update, and delete calendar events";
	readonly description = prompt.render(calendarDescription);
	readonly parameters = calendarSchema;
	readonly approval = "read" as const;
	readonly strict = true;
	readonly loadMode = "discoverable" as const;
	// Update/delete read-modify-write one store; sibling calls must not interleave.
	readonly concurrency = "exclusive";

	readonly #session: ToolSession;
	readonly #now: () => Date;

	constructor(session: ToolSession, now: () => Date = () => new Date()) {
		this.#session = session;
		this.#now = now;
	}

	async execute(_toolCallId: string, params: CalendarParams): Promise<AgentToolResult<CalendarToolDetails>> {
		const eventsDir = getProjectCalendarEventsDir(this.#session.cwd);
		const now = this.#now();
		const mutationParams: CalendarMutationParams = params;

		switch (params.action) {
			case "list": {
				const filter = calendarFilterFromParams(params);
				const { events } = await loadCalendarEvents(this.#session.cwd, filter);
				const text =
					events.length === 0
						? "No calendar events."
						: `Calendar events (${events.length}):\n${events.map(event => `- ${formatEvent(event)}`).join("\n")}`;
				return {
					content: [{ type: "text", text }],
					details: { action: "list", path: eventsDir, events, count: events.length },
				};
			}
			case "get": {
				const id = assertEventId(params.id);
				const event = await readEventFile(eventsDir, id);
				return {
					content: [{ type: "text", text: formatEvent(event) }],
					details: { action: "get", path: eventsDir, event },
				};
			}
			case "create": {
				const event = await createEventFromParams(eventsDir, mutationParams, now);
				return {
					content: [{ type: "text", text: `Created calendar event ${event.id}: ${formatEvent(event)}` }],
					details: { action: "create", path: eventsDir, event },
				};
			}
			case "update": {
				const id = assertEventId(params.id);
				const event = await updateEventFromParams(eventsDir, id, mutationParams, now);
				return {
					content: [{ type: "text", text: `Updated calendar event ${event.id}: ${formatEvent(event)}` }],
					details: { action: "update", path: eventsDir, event },
				};
			}
			case "delete": {
				const id = assertEventId(params.id);
				const event = await deleteEvent(eventsDir, id);
				return {
					content: [{ type: "text", text: `Deleted calendar event ${event.id}: ${event.title}` }],
					details: { action: "delete", path: eventsDir, event },
				};
			}
			default:
				throw new ToolError(`calendar: unknown action "${String(params.action)}"`);
		}
	}
}
