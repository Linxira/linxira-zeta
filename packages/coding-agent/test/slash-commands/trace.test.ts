/**
 * `/trace` is the direct command for the Stats target: it resolves the same
 * dashboard `/pages stats` opens on the serve that owns this profile, with the
 * session's trace route — never a second dashboard process and never a guessed
 * port.
 */
import { afterEach, beforeEach, describe, expect, it, spyOn, vi } from "bun:test";
import { VERSION } from "@linxiraos/pi-utils";
import { setLanguage } from "../../src/i18n";
import * as serveRegistry from "../../src/server/serve-registry";
import type { ServeDiscovery } from "../../src/server/serve-registry";
import type { ServeIdentity } from "../../src/server/web-gateway/identity";
import { executeAcpBuiltinSlashCommand } from "../../src/slash-commands/acp-builtins";
import type { SlashCommandRuntime } from "../../src/slash-commands/types";
import * as opener from "../../src/utils/open";

const WEB_URL = "http://127.0.0.1:43141";
const SESSION_FILE = "C:/Users/me/.zeta/sessions/session-1.jsonl";
const SERVE_IDENTITY: ServeIdentity = {
	app: "zeta",
	version: VERSION,
	pid: process.pid,
	startedAt: new Date().toISOString(),
	webUrl: WEB_URL,
	statsUrl: "http://127.0.0.1:43147",
};
const SERVE_DISCOVERY: ServeDiscovery = {
	identity: SERVE_IDENTITY,
	registration: null,
	staleRegistration: null,
	probedUrl: WEB_URL,
};
const MISSING_SERVE: ServeDiscovery = {
	identity: null,
	registration: null,
	staleRegistration: null,
	probedUrl: null,
};

function traceRuntime(sessionFile: string | undefined) {
	const outputs: string[] = [];
	const runtime = {
		session: { sessionFile },
		output: (text: string) => {
			outputs.push(text);
		},
	} as unknown as SlashCommandRuntime;
	return { outputs, runtime };
}

beforeEach(() => setLanguage("en"));
afterEach(() => {
	setLanguage("en");
	vi.restoreAllMocks();
});

describe("/trace Stats target", () => {
	it("prints the same-origin trace route of the discovered serve", async () => {
		const openSpy = spyOn(opener, "openPath").mockImplementation(() => {});
		spyOn(serveRegistry, "discoverServeInstance").mockResolvedValue(SERVE_DISCOVERY);
		const { outputs, runtime } = traceRuntime(SESSION_FILE);

		const result = await executeAcpBuiltinSlashCommand("/trace", runtime);

		expect(result).toEqual({ consumed: true });
		expect(outputs).toEqual([`${WEB_URL}/stats/#/traces?s=${encodeURIComponent(SESSION_FILE)}`]);
		// Text mode reports the URL; the browser is only opened by the TUI.
		expect(openSpy).not.toHaveBeenCalled();
	});

	it("uses the dashboard origin of a stats-only serve", async () => {
		const identity: ServeIdentity = { ...SERVE_IDENTITY, webUrl: undefined };
		spyOn(serveRegistry, "discoverServeInstance").mockResolvedValue({
			...SERVE_DISCOVERY,
			identity,
		});
		const { outputs, runtime } = traceRuntime(SESSION_FILE);

		await executeAcpBuiltinSlashCommand("/trace", runtime);

		expect(outputs).toEqual(["http://127.0.0.1:43147/#/traces?s=" + encodeURIComponent(SESSION_FILE)]);
	});

	it("reports a missing host instead of starting a dashboard", async () => {
		const openSpy = spyOn(opener, "openPath").mockImplementation(() => {});
		spyOn(serveRegistry, "discoverServeInstance").mockResolvedValue(MISSING_SERVE);
		const { outputs, runtime } = traceRuntime(SESSION_FILE);

		const result = await executeAcpBuiltinSlashCommand("/trace", runtime);

		expect(result).toEqual({ consumed: true, failed: true });
		expect(outputs[0]).toContain("zetacode serve");
		expect(openSpy).not.toHaveBeenCalled();
	});

	it("asks for a first message when the session has no file yet", async () => {
		const discoverSpy = spyOn(serveRegistry, "discoverServeInstance");
		const { outputs, runtime } = traceRuntime(undefined);

		const result = await executeAcpBuiltinSlashCommand("/trace", runtime);

		expect(result).toEqual({ consumed: true });
		expect(outputs).toEqual(["No session file yet — send a message first."]);
		expect(discoverSpy).not.toHaveBeenCalled();
	});
});
