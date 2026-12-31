/**
 * Profile ownership of a persisted session.
 *
 * A named profile has its own config root, agent directory, and sessions
 * directory, so path scoping already keeps personal and work sessions apart.
 * The header stamp is the second lock: a transcript copied or moved outside
 * its root, or reached through `--session-dir` / an explicit path, is still
 * refused when another profile tries to resume it. Payloads expose the same
 * tag so Terminal can bind a tab to one profile and label it.
 *
 * Sessions written before the stamp existed carry no tag. They are treated as
 * unowned legacy files: readable wherever they already live, never assumed to
 * belong to the other profile.
 */

import { getActiveProfile, getAgentDir, getConfigRootDir, getSessionsDir } from "@linxiraos/pi-utils/dirs";

/** Header tag for the default (personal) profile. */
export const DEFAULT_SESSION_PROFILE = "default";

/** Profile tag written into a new session header; `default` means personal. */
export function sessionProfileTag(profile: string | undefined = getActiveProfile()): string {
	return profile ?? DEFAULT_SESSION_PROFILE;
}

/** Human-facing profile name for messages and payloads (`default` → `personal`). */
export function sessionProfileDisplayName(profile: string | undefined): string {
	const tag = sessionProfileTag(profile);
	return tag === DEFAULT_SESSION_PROFILE ? "personal" : tag;
}

/** Whether a stamped session may be listed/resumed by the active profile. Legacy, unstamped files pass. */
export function isSessionVisibleInActiveProfile(profile: string | undefined): boolean {
	return profile === undefined || profile === sessionProfileTag();
}

/**
 * Profile identity and roots for startup/status payloads consumed by Terminal.
 * `name` is the canonical session tag (`default` = personal); `displayName`
 * is the operator-facing label.
 */
export interface SessionProfileIdentity {
	readonly name: string;
	readonly displayName: string;
	readonly root: string;
	readonly agentDir: string;
	readonly sessionsDir: string;
}

/** The active profile's identity and roots; paths are absolute. */
export function activeSessionProfileIdentity(): SessionProfileIdentity {
	return {
		name: sessionProfileTag(),
		displayName: sessionProfileDisplayName(getActiveProfile()),
		root: getConfigRootDir(),
		agentDir: getAgentDir(),
		sessionsDir: getSessionsDir(),
	};
}

/** Thrown when a session stamped for one profile is opened under another. */
export class SessionProfileMismatchError extends Error {
	readonly sessionProfile: string;
	readonly activeProfile: string;

	constructor(sessionProfile: string, activeProfile: string, filePath?: string) {
		const launch =
			sessionProfile === DEFAULT_SESSION_PROFILE
				? "open it without --profile (personal)"
				: `open it with --profile ${sessionProfile}`;
		super(
			`Session belongs to the ${sessionProfileDisplayName(sessionProfile)} profile, but this process runs the ` +
				`${sessionProfileDisplayName(activeProfile)} profile. To resume it, ${launch}.` +
				(filePath ? ` Session file: ${filePath}` : ""),
		);
		this.name = "SessionProfileMismatchError";
		this.sessionProfile = sessionProfile;
		this.activeProfile = activeProfile;
	}
}

/**
 * Refuse a stamped session opened by another profile. `stamp` is the header's
 * `profile` field; `undefined` is a legacy session and always passes.
 */
export function assertSessionProfileAccess(stamp: string | undefined, filePath?: string): void {
	if (stamp === undefined) return;
	const active = sessionProfileTag();
	if (stamp !== active) throw new SessionProfileMismatchError(stamp, active, filePath);
}
