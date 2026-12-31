/**
 * Serve discovery and single-Serve ownership are scoped to the active profile
 * root. A work client must never reuse (or claim) the personal Serve, and vice
 * versa, even when both use the same default ports.
 */
import { afterEach, describe, expect, it } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { VERSION } from "@linxiraos/pi-utils";
import { getActiveProfile, getProfileRootDir, setProfile } from "@linxiraos/pi-utils/dirs";
import {
	discoverServeInstance,
	planServeStart,
	serveIdentityMatchesProfile,
	serveInstanceDir,
	serveOwnershipPath,
	serveRegistryPath,
	writeServeRegistration,
	type ServeProfileScope,
	type ServeRegistration,
} from "../../src/server/serve-registry";
import type { ServeIdentity } from "../../src/server/web-gateway/identity";

const WORK_SCOPE: ServeProfileScope = { profile: "work", profileRoot: "/home/me/.zeta-work" };

function registration(overrides: Partial<ServeRegistration> = {}): ServeRegistration {
	return {
		pid: 4545,
		version: VERSION,
		webUrl: "http://127.0.0.1:46501",
		statsUrl: "http://127.0.0.1:46507",
		gatewayUrl: "http://127.0.0.1:46503",
		startedAt: new Date().toISOString(),
		cwd: "/repo",
		...overrides,
	};
}

function identity(overrides: Partial<ServeIdentity> = {}): ServeIdentity {
	return {
		app: "zeta",
		version: VERSION,
		pid: 4545,
		startedAt: new Date().toISOString(),
		webUrl: "http://127.0.0.1:46501",
		statsUrl: "http://127.0.0.1:46507",
		gatewayUrl: "http://127.0.0.1:46503",
		...overrides,
	};
}

function fakeFetch(routes: ReadonlyMap<string, ServeIdentity>): typeof fetch {
	return (async (input: string | URL | Request) => {
		const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
		const base = url.replace(/\/api\/server\/identity$/u, "");
		const match = routes.get(base);
		return match ? Response.json(match) : new Response("not found", { status: 404 });
	}) as unknown as typeof fetch;
}

function tempRegistry(): { dir: string; file: string; instanceDir: string } {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "zeta-serve-profile-scope-"));
	return { dir, file: path.join(dir, "serve.json"), instanceDir: path.join(dir, "serve") };
}

const originalProfile = getActiveProfile();
const originalProfileEnv = process.env.ZETA_PROFILE;
const originalAgentDirEnv = process.env.ZETA_CODING_AGENT_DIR;

afterEach(() => {
	setProfile(originalProfile);
	if (originalProfileEnv === undefined) delete process.env.ZETA_PROFILE;
	else process.env.ZETA_PROFILE = originalProfileEnv;
	if (originalAgentDirEnv === undefined) delete process.env.ZETA_CODING_AGENT_DIR;
	else process.env.ZETA_CODING_AGENT_DIR = originalAgentDirEnv;
});

describe("profile-scoped serve registry root", () => {
	it("keeps the registry, instance directory and ownership claim inside the active profile root", () => {
		setProfile("work");
		const workRoot = getProfileRootDir("work");
		expect(workRoot).not.toBe(getProfileRootDir(undefined));
		expect(serveRegistryPath({})).toBe(path.join(workRoot, "serve.json"));
		expect(serveInstanceDir({})).toBe(path.join(workRoot, "serve"));
		expect(serveOwnershipPath(serveRegistryPath({}))).toBe(path.join(workRoot, "serve-owner.json"));

		setProfile(undefined);
		expect(serveRegistryPath({})).toBe(path.join(getProfileRootDir(undefined), "serve.json"));
	});
});

describe("profile-scoped serve discovery and planning", () => {
	it("compares the advertised profile root, falling back to the profile name", () => {
		expect(serveIdentityMatchesProfile({ profile: "work" }, WORK_SCOPE)).toBe(true);
		expect(serveIdentityMatchesProfile({ profile: "personal" }, WORK_SCOPE)).toBe(false);
		expect(serveIdentityMatchesProfile({ profileRoot: "/home/me/.zeta-work/" }, WORK_SCOPE)).toBe(true);
		expect(serveIdentityMatchesProfile({ profileRoot: "/home/me/.zeta" }, WORK_SCOPE)).toBe(false);
		// A server older than the profile fields cannot be scoped; stay compatible.
		expect(serveIdentityMatchesProfile({}, WORK_SCOPE)).toBe(true);
	});

	it("never reuses another profile's Serve and reports the profile mismatch", async () => {
		const { dir, file } = tempRegistry();
		try {
			const targetUrl = "http://127.0.0.1:46001";
			const personal = identity({
				pid: 9001,
				profile: "personal",
				profileRoot: "/home/me/.zeta",
				webUrl: targetUrl,
			});
			const discovery = await discoverServeInstance({
				targetUrl,
				registryFile: file,
				isAlive: () => true,
				fetchImpl: fakeFetch(new Map([[targetUrl, personal]])),
				timeoutMs: 100,
				profile: WORK_SCOPE,
			});

			expect(discovery.identity).toBeNull();
			expect(discovery.foreignIdentity?.pid).toBe(personal.pid);

			const plan = planServeStart({ discovery, targetUrl, currentVersion: VERSION, profile: WORK_SCOPE });
			expect(plan.action).toBe("profile-mismatch");
			if (plan.action === "profile-mismatch") expect(plan.identity.pid).toBe(personal.pid);
		} finally {
			fs.rmSync(dir, { recursive: true, force: true });
		}
	});

	it("still finds this profile's registered Serve when another profile holds the target port", async () => {
		const { dir, file, instanceDir } = tempRegistry();
		try {
			fs.mkdirSync(instanceDir, { recursive: true });
			const targetUrl = "http://127.0.0.1:46011";
			const personal = identity({
				pid: 9002,
				profile: "personal",
				profileRoot: "/home/me/.zeta",
				webUrl: targetUrl,
			});
			const work = registration({
				pid: 9003,
				webUrl: "http://127.0.0.1:46012",
				statsUrl: "http://127.0.0.1:46017",
				gatewayUrl: "http://127.0.0.1:46013",
			});
			writeServeRegistration(work, file, instanceDir);
			const workIdentity = identity({
				pid: work.pid,
				profile: "work",
				profileRoot: "/home/me/.zeta-work",
				webUrl: work.webUrl,
			});
			const routes = new Map<string, ServeIdentity>([
				[targetUrl, personal],
				[work.webUrl, workIdentity],
			]);

			const discovery = await discoverServeInstance({
				targetUrl,
				registryFile: file,
				isAlive: () => true,
				fetchImpl: fakeFetch(routes),
				timeoutMs: 100,
				profile: WORK_SCOPE,
			});

			expect(discovery.identity?.pid).toBe(work.pid);
			expect(discovery.registration?.pid).toBe(work.pid);
			const plan = planServeStart({ discovery, targetUrl, currentVersion: VERSION, profile: WORK_SCOPE });
			expect(plan.action).toBe("reuse");
			if (plan.action === "reuse") expect(plan.identity.pid).toBe(work.pid);
		} finally {
			fs.rmSync(dir, { recursive: true, force: true });
		}
	});
});
