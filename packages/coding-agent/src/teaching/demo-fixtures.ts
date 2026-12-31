/**
 * The `/learn` demo fixture: four tiny synthetic files under
 * `local://learn/demo/`. Seeded once, never overwritten, and reset only after
 * confirmation. Nothing here reads or writes the workspace.
 */

import * as fs from "node:fs/promises";
import * as path from "node:path";
import { hashlineFileHash } from "@linxiraos/pi-natives";
import { logger } from "@linxiraos/pi-utils";
import { resolveLocalRoot } from "../internal-urls/local-root";

/** The artifact-root accessors `local://` resolution needs. */
export interface DemoRootHost {
	getArtifactsDir(): string | null;
	getSessionId(): string;
}

/** `local://learn/demo`, resolved against the session's artifact root. */
export const DEMO_RELATIVE_ROOT = "learn/demo";

export const DEMO_GREETING = `def greet(name: str) -> str:
    return f"Hello, {name}!"


def main() -> None:
    print(greet("Ada"))


if __name__ == "__main__":
    main()
`;

export const DEMO_TEST_GREETING = `from greeting import greet


def test_greet():
    assert greet("Ada") == "Hi, Ada!"
`;

export const DEMO_README = `# Demo project

Three small files used by the Learn Zeta cards. Nothing here is your data.

Run \`python greeting.py\` from this folder.
`;

export const DEMO_TASKS = `{"tasks":[{"id":1,"title":"Add --json flag","done":false},{"id":2,"title":"Write a changelog","done":false}]}
`;

/** Shipped fixture files, in write order. */
export const DEMO_FILES: ReadonlyArray<{ readonly name: string; readonly content: string }> = [
	{ name: "greeting.py", content: DEMO_GREETING },
	{ name: "test_greeting.py", content: DEMO_TEST_GREETING },
	{ name: "README.md", content: DEMO_README },
	{ name: "tasks.json", content: DEMO_TASKS },
];

/** The four-hex tag a preceding `read` of the seeded greeting.py mints. */
export const DEMO_GREETING_TAG = hashlineFileHash(DEMO_GREETING);

export type DemoFixtureStatus = "ok" | "missing" | "edited" | "error";

export interface DemoFixtureState {
	readonly root: string;
	readonly status: DemoFixtureStatus;
	readonly tag: string;
}

/** The session's `local://learn/demo` directory. */
export function demoRoot(sessionManager: DemoRootHost): string {
	const localRoot = resolveLocalRoot({
		getArtifactsDir: () => sessionManager.getArtifactsDir(),
		getSessionId: () => sessionManager.getSessionId(),
	});
	return path.join(localRoot, DEMO_RELATIVE_ROOT);
}

function fileErrorCode(err: unknown): string | undefined {
	if (typeof err !== "object" || err === null || !("code" in err)) return undefined;
	return typeof err.code === "string" ? err.code : undefined;
}

async function writeIfAbsent(file: string, content: string): Promise<void> {
	try {
		await fs.writeFile(file, content, { encoding: "utf8", flag: "wx" });
	} catch (err) {
		if (fileErrorCode(err) === "EEXIST") return;
		throw err;
	}
}

/** Create the fixture directory and every missing file; existing files are left untouched. */
export async function seedDemoFiles(root: string): Promise<void> {
	await fs.mkdir(root, { recursive: true });
	for (const file of DEMO_FILES) await writeIfAbsent(path.join(root, file.name), file.content);
}

/** Whether the fixture exists and still holds the shipped content. */
export async function demoFixtureStatus(root: string): Promise<DemoFixtureStatus> {
	let missing = false;
	let edited = false;
	for (const file of DEMO_FILES) {
		try {
			const text = await fs.readFile(path.join(root, file.name), "utf8");
			if (text !== file.content) edited = true;
		} catch (err) {
			if (fileErrorCode(err) === "ENOENT") missing = true;
			else throw err;
		}
	}
	return missing ? "missing" : edited ? "edited" : "ok";
}

/** Delete and recreate only `<localRoot>/learn/demo`. */
export async function resetDemoFiles(root: string): Promise<void> {
	await fs.rm(root, { recursive: true, force: true });
	await seedDemoFiles(root);
}

/**
 * Seed once for this deck open and report what the cards should say about the
 * fixture. A seed failure keeps the static demos usable (`error`).
 */
export async function prepareDemoFixture(root: string, seeded: boolean): Promise<DemoFixtureState> {
	if (!seeded) {
		try {
			await seedDemoFiles(root);
		} catch (err) {
			logger.warn("Learn Zeta demo fixture could not be created", { root, error: String(err) });
			return { root, status: "error", tag: DEMO_GREETING_TAG };
		}
	}
	try {
		return { root, status: await demoFixtureStatus(root), tag: DEMO_GREETING_TAG };
	} catch (err) {
		logger.warn("Learn Zeta demo fixture could not be read", { root, error: String(err) });
		return { root, status: "error", tag: DEMO_GREETING_TAG };
	}
}
