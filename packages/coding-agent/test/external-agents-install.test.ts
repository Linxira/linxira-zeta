import { describe, expect, it } from "bun:test";
import * as fs from "node:fs";
import * as path from "node:path";
import {
	detectExternalAgent,
	EXTERNAL_AGENT_CATALOG,
	getExternalAgentEntry,
	installExternalAgent,
	listExternalAgents,
	removeExternalAgent,
} from "@linxiraos/zeta/external-agents";
import { TempDir } from "@linxiraos/pi-utils";

function tempDir(prefix: string): TempDir {
	return TempDir.createSync(prefix);
}

function fakeNpmRunner(binary: string, result: { exitCode?: number; stderr?: string } = {}) {
	const calls: Array<{ command: string; args: readonly string[]; cwd: string }> = [];
	const runner = async (command: { command: string; args: readonly string[]; cwd: string }) => {
		calls.push(command);
		if ((result.exitCode ?? 0) === 0) {
			const binDir = path.join(command.cwd, "node_modules", ".bin");
			fs.mkdirSync(binDir, { recursive: true });
			const name = process.platform === "win32" ? `${binary}.cmd` : binary;
			const binPath = path.join(binDir, name);
			fs.writeFileSync(binPath, "#!/usr/bin/env node\n");
			// npm links .bin entries as executables; a plain 0644 file would fail
			// POSIX managed detection (mode & 0o111), so mirror npm's mode here.
			fs.chmodSync(binPath, 0o755);
		}
		return { exitCode: result.exitCode ?? 0, stdout: "", stderr: result.stderr ?? "" };
	};
	return { runner, calls };
}

describe("external-agent first batch and managed installs", () => {
	it("aligns the first batch with the DSH Go comparison and pins missing install recipes", () => {
		const firstBatch = EXTERNAL_AGENT_CATALOG.filter(entry => entry.firstBatch === true).map(entry => entry.id);
		expect(firstBatch).toEqual(
			expect.arrayContaining(["codex", "claude", "antigravity", "omp", "pi", "deepseek-harness"]),
		);
		const dsh = getExternalAgentEntry("deepseek-harness")!;
		expect(dsh.binaries).toEqual(["dsh"]);
		expect(dsh.acpArgs).toEqual(["--profile", "acp"]);
		expect(dsh.install).toEqual({
			kind: "npm",
			packages: [{ name: "@deepseek-ai/dsh", version: "0.3.0-rc.2" }],
			binary: "dsh",
		});
		const pi = getExternalAgentEntry("pi")!;
		expect(pi.install).toEqual({
			kind: "npm",
			packages: [
				{ name: "@earendil-works/pi-coding-agent", version: "1.10.0" },
				{ name: "pi-acp", version: "0.0.36" },
			],
			binary: "pi-acp",
		});
		expect(getExternalAgentEntry("antigravity")!.install).toMatchObject({
			kind: "official",
			binary: "agy",
		});
		expect(getExternalAgentEntry("omp")!.install).toMatchObject({ kind: "official", binary: "omp" });
	});

	it("detects a managed npm install before falling back to PATH and never spawns", () => {
		using dir = tempDir("@zeta-ext-managed-");
		const root = path.join(dir.path(), "agents");
		const binaryName = process.platform === "win32" ? "codex-acp.cmd" : "codex-acp";
		const managed = path.join(root, "codex", "node_modules", ".bin", binaryName);
		fs.mkdirSync(path.dirname(managed), { recursive: true });
		fs.writeFileSync(managed, "stub");
		const detection = detectExternalAgent(getExternalAgentEntry("codex")!, {
			env: { PATH: "" },
			managedRoot: root,
			platform: process.platform as NodeJS.Platform,
			exists: candidate => candidate === managed,
		});
		expect(detection).toMatchObject({
			installed: true,
			command: managed,
			source: "managed",
			acpCommand: managed,
			acpSource: "managed",
		});
	});

	it("installs into a staging tree, verifies the binary, swaps atomically, and removes only managed state", async () => {
		using dir = tempDir("@zeta-ext-install-");
		const root = path.join(dir.path(), "agents");
		const { runner, calls } = fakeNpmRunner("codex-acp");
		const installed = await installExternalAgent({
			agentId: "codex",
			confirm: true,
			root,
			runner,
		});
		expect(installed.status).toBe("installed");
		if (installed.status !== "installed") throw new Error("expected installed");
		expect(calls).toHaveLength(1);
		expect(calls[0]!.args).toEqual([
			"install",
			"--prefix",
			".",
			"--no-audit",
			"--no-fund",
			"--no-progress",
			"@agentclientprotocol/codex-acp@2.18.0",
		]);
		expect(fs.existsSync(installed.binaryPath)).toBe(true);
		const packageJson = JSON.parse(fs.readFileSync(path.join(installed.path, "package.json"), "utf8")) as {
			dependencies: Record<string, string>;
		};
		expect(packageJson.dependencies).toEqual({ "@agentclientprotocol/codex-acp": "2.18.0" });
		const listed = listExternalAgents({ root, env: { PATH: "" } });
		const codex = listed.find(entry => entry.id === "codex")!;
		expect(codex.installed).toBe(true);
		expect(codex.source).toBe("managed");
		expect(codex.firstBatch).toBe(true);

		const removed = await removeExternalAgent({ agentId: "codex", confirm: true, root });
		expect(removed.status).toBe("removed");
		expect(fs.existsSync(path.join(root, "codex"))).toBe(false);
		expect((await removeExternalAgent({ agentId: "codex", confirm: true, root })).status).toBe("absent");
	});

	it("requires explicit confirmation, returns manual official guidance, and preserves the previous tree on failure", async () => {
		using dir = tempDir("@zeta-ext-install-safety-");
		const root = path.join(dir.path(), "agents");
		const { runner } = fakeNpmRunner("codex-acp");
		await expect(installExternalAgent({ agentId: "codex", confirm: false, root, runner })).rejects.toThrow(/--yes/);
		await expect(removeExternalAgent({ agentId: "codex", confirm: false, root })).rejects.toThrow(/--yes/);
		const manual = await installExternalAgent({
			agentId: "antigravity",
			confirm: true,
			root,
			runner: async () => {
				throw new Error("vendor installer must never run");
			},
		});
		expect(manual).toMatchObject({ status: "manual", agentId: "antigravity", binary: "agy" });

		const target = path.join(root, "codex");
		fs.mkdirSync(target, { recursive: true });
		fs.writeFileSync(path.join(target, "marker.txt"), "keep");
		const failing = fakeNpmRunner("codex-acp", { exitCode: 7, stderr: "registry unavailable" });
		await expect(
			installExternalAgent({ agentId: "codex", confirm: true, root, runner: failing.runner }),
		).rejects.toThrow(/registry unavailable/);
		expect(fs.readFileSync(path.join(target, "marker.txt"), "utf8")).toBe("keep");
	});
});
