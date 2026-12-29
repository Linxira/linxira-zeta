/**
 * `/api/calendar` through the real gateway dispatcher: read-only listing of
 * `<cwd>/.zeta/calendar/events/` with range/project/limit filters, corrupt-file
 * warnings and the gateway's 400/405 error contract.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import { isRecord, TempDir } from "@linxiraos/pi-utils";
import { webGatewayFetch } from "../../src/server/web-gateway";

let directory: TempDir;

beforeEach(() => {
	directory = TempDir.createSync("@pi-calendar-gateway-");
});

afterEach(() => {
	directory.removeSync();
});

function call(pathname: string, init?: RequestInit): Promise<Response> {
	return webGatewayFetch(new Request(`http://127.0.0.1:43143${pathname}`, init), "127.0.0.1");
}

async function writeEvent(root: string, event: Record<string, unknown>): Promise<void> {
	const dir = path.join(root, ".zeta", "calendar", "events");
	await fs.mkdir(dir, { recursive: true });
	await fs.writeFile(path.join(dir, `${String(event.id)}.json`), JSON.stringify(event), "utf8");
}

function event(id: string, title: string, start: string, extra: Record<string, unknown> = {}): Record<string, unknown> {
	return {
		id,
		title,
		start,
		allDay: start.length === 10,
		createdAt: "2026-12-01T00:00:00.000Z",
		updatedAt: "2026-12-01T00:00:00.000Z",
		...extra,
	};
}

interface CalendarListBody {
	readonly cwd: string;
	readonly events: ReadonlyArray<{ readonly id: string }>;
	readonly warnings: ReadonlyArray<{ readonly file: string; readonly reason: string }>;
}

async function readList(response: Response): Promise<CalendarListBody> {
	const value: unknown = await response.json();
	if (!isRecord(value) || typeof value.cwd !== "string" || !Array.isArray(value.events)) {
		throw new Error("invalid calendar list body");
	}
	const events = value.events.map(item => {
		if (!isRecord(item) || typeof item.id !== "string") throw new Error("invalid calendar event");
		return { id: item.id };
	});
	const warnings = Array.isArray(value.warnings)
		? value.warnings.map(item => {
				if (!isRecord(item) || typeof item.file !== "string" || typeof item.reason !== "string") {
					throw new Error("invalid calendar warning");
				}
				return { file: item.file, reason: item.reason };
			})
		: [];
	return { cwd: value.cwd, events, warnings };
}

async function readError(response: Response): Promise<string> {
	const value: unknown = await response.json();
	if (!isRecord(value) || typeof value.error !== "string") return "";
	return value.error;
}

describe("/api/calendar", () => {
	test("lists sorted events, filters ranges/project/limit and reports corrupt files", async () => {
		const root = directory.path();
		await writeEvent(root, event("b-event", "Beta", "2026-12-10T09:00:00Z", { project: "alpha" }));
		await writeEvent(root, event("a-event", "Alpha all day", "2026-12-10", { tags: ["plan"] }));
		await writeEvent(root, event("c-event", "Gamma", "2026-12-11T15:30:00+08:00", { project: "beta" }));
		await fs.writeFile(
			path.join(root, ".zeta", "calendar", "events", "broken.json"),
			JSON.stringify({ id: "broken", title: "", start: "not-a-date" }),
			"utf8",
		);

		const all = await call(`/api/calendar?cwd=${encodeURIComponent(root)}`);
		expect(all.status).toBe(200);
		const allBody = await readList(all);
		expect(allBody.cwd).toBe(path.resolve(root));
		expect(allBody.events.map(e => e.id)).toEqual(["a-event", "b-event", "c-event"]);
		expect(allBody.warnings).toHaveLength(1);
		expect(allBody.warnings[0]?.file).toBe("broken.json");

		const day = await call(`/api/calendar?cwd=${encodeURIComponent(root)}&from=2026-12-10&to=2026-12-10`);
		expect((await readList(day)).events.map(e => e.id)).toEqual(["a-event", "b-event"]);

		const project = await call(`/api/calendar?cwd=${encodeURIComponent(root)}&project=beta&limit=1`);
		expect((await readList(project)).events.map(e => e.id)).toEqual(["c-event"]);

		const limited = await call(`/api/calendar?cwd=${encodeURIComponent(root)}&limit=2`);
		expect((await readList(limited)).events.map(e => e.id)).toEqual(["a-event", "b-event"]);
	});

	test("missing store is empty and invalid query parameters return 400", async () => {
		const root = directory.path();
		const empty = await call(`/api/calendar?cwd=${encodeURIComponent(root)}`);
		expect(empty.status).toBe(200);
		expect(await readList(empty)).toEqual({ cwd: path.resolve(root), events: [], warnings: [] });

		for (const query of ["limit=0", "limit=abc", "from=2026-02-30", "from=2026-12-12&to=2026-12-10"]) {
			const response = await call(`/api/calendar?cwd=${encodeURIComponent(root)}&${query}`);
			expect(response.status).toBe(400);
			expect(await readError(response)).toContain("calendar:");
		}
	});

	test("only GET is allowed and the header cwd is honored", async () => {
		const root = directory.path();
		await writeEvent(root, event("one", "One", "2026-12-10T09:00:00Z"));

		const post = await call("/api/calendar", { method: "POST" });
		expect(post.status).toBe(405);
		expect(await readError(post)).toBe("Method not allowed");

		const header = await call("/api/calendar", { headers: { "x-zeta-cwd": root } });
		expect(header.status).toBe(200);
		const body = await readList(header);
		expect(body.cwd).toBe(path.resolve(root));
		expect(body.events.map(e => e.id)).toEqual(["one"]);
	});
});
