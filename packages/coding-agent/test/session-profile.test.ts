import { afterEach, describe, expect, it } from "bun:test";
import { setProfile } from "@linxiraos/pi-utils/dirs";
import {
	activeSessionProfileIdentity,
	assertSessionProfileAccess,
	DEFAULT_SESSION_PROFILE,
	isSessionVisibleInActiveProfile,
	SessionProfileMismatchError,
	sessionProfileDisplayName,
	sessionProfileTag,
} from "../src/session/session-profile";

describe("session profile ownership", () => {
	afterEach(() => {
		setProfile(undefined);
	});

	it("labels the default profile as personal and a named profile by name", () => {
		expect(sessionProfileTag()).toBe(DEFAULT_SESSION_PROFILE);
		expect(sessionProfileDisplayName(undefined)).toBe("personal");
		setProfile("work");
		expect(sessionProfileTag()).toBe("work");
		expect(sessionProfileDisplayName("work")).toBe("work");
	});

	it("keeps legacy unstamped sessions readable and refuses a stamped mismatch", () => {
		expect(isSessionVisibleInActiveProfile(undefined)).toBe(true);
		expect(() => assertSessionProfileAccess("work")).toThrow(SessionProfileMismatchError);
		expect(() => assertSessionProfileAccess("work", "work.jsonl")).toThrow(/Session file: work\.jsonl/);
		setProfile("work");
		expect(isSessionVisibleInActiveProfile("work")).toBe(true);
		expect(() => assertSessionProfileAccess("work")).not.toThrow();
		expect(() => assertSessionProfileAccess(DEFAULT_SESSION_PROFILE)).toThrow(/personal profile/);
	});

	it("reports the active profile identity for status payloads", () => {
		setProfile("work");
		const identity = activeSessionProfileIdentity();
		expect(identity.name).toBe("work");
		expect(identity.displayName).toBe("work");
	});
});
