/**
 * Explicit external-agent installation and management.
 *
 * This module is the Zeta counterpart of ORCA/CC Switch/DSH Go's long-lived
 * agent management: it never detects-and-installs, never mutates the user's
 * global npm tree, and never runs a package runner through the launcher. An
 * explicit user action installs an exact package/version set into a per-agent
 * staging directory, verifies the expected ACP binary, and atomically swaps it
 * into the managed tree. Official vendor installers are reported as explicit
 * instructions rather than downloaded/executed here.
 */
import { spawn } from "node:child_process";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import {
	detectExternalAgents,
	EXTERNAL_AGENT_CATALOG,
	externalAgentManagedRoot,
	getExternalAgentEntry,
	type ExternalAgentCatalogEntry,
	type ExternalAgentInstallSpec,
	type ExternalAgentPlatform,
} from "./catalog";

export interface ExternalAgentInstallCommand {
	readonly command: string;
	readonly args: readonly string[];
	readonly cwd: string;
	readonly env?: Readonly<Record<string, string>>;
}

export interface ExternalAgentInstallCommandResult {
	readonly exitCode: number;
	readonly stdout: string;
	readonly stderr: string;
}

export type ExternalAgentInstallRunner = (
	command: ExternalAgentInstallCommand,
	options: { readonly signal?: AbortSignal },
) => Promise<ExternalAgentInstallCommandResult> | ExternalAgentInstallCommandResult;

export interface ExternalAgentInstallOptions {
	readonly agentId: string;
	/** Explicit user confirmation is mandatory; programmatic callers cannot bypass it. */
	readonly confirm: boolean;
	readonly root?: string;
	readonly env?: Readonly<Record<string, string | undefined>>;
	readonly platform?: NodeJS.Platform;
	readonly runner?: ExternalAgentInstallRunner;
	readonly signal?: AbortSignal;
}

export interface ExternalAgentRemovalOptions {
	readonly agentId: string;
	readonly confirm: boolean;
	readonly root?: string;
	readonly env?: Readonly<Record<string, string | undefined>>;
}

export type ExternalAgentInstallOutcome =
	| {
			readonly status: "installed";
			readonly agentId: string;
			readonly path: string;
			readonly binaryPath: string;
			readonly packages: readonly string[];
	  }
	| {
			readonly status: "manual";
			readonly agentId: string;
			readonly binary: string;
			readonly url: string;
			readonly script?: string;
			readonly hint: string;
	  };

export type ExternalAgentRemovalOutcome =
	| { readonly status: "removed"; readonly agentId: string; readonly path: string }
	| { readonly status: "absent"; readonly agentId: string; readonly path: string };

export interface ExternalAgentManagedStatus {
	readonly id: string;
	readonly name: string;
	readonly tier: ExternalAgentCatalogEntry["tier"];
	readonly firstBatch: boolean;
	readonly description: string;
	readonly installed: boolean;
	readonly source?: "env" | "path" | "managed";
	readonly command?: string;
	readonly acpCommand?: string;
	readonly install?: ExternalAgentInstallSpec;
	readonly hint?: string;
}

function normalizePlatform(platform: NodeJS.Platform | undefined): ExternalAgentPlatform {
	const value = platform ?? process.platform;
	return value === "win32" ? "win32" : value === "darwin" ? "darwin" : "linux";
}

function executableNames(binary: string, platform: ExternalAgentPlatform): string[] {
	if (platform !== "win32") return [binary];
	if (/\.(?:exe|cmd|bat|ps1)$/i.test(binary)) return [binary];
	return [`${binary}.exe`, `${binary}.cmd`, `${binary}.bat`, binary];
}

function fileExists(filePath: string): Promise<boolean> {
	return fs
		.stat(filePath)
		.then(stat => stat.isFile())
		.catch(() => false);
}

function npmSpecs(spec: Extract<ExternalAgentInstallSpec, { readonly kind: "npm" }>): string[] {
	return spec.packages.map(pkg => (pkg.version ? `${pkg.name}@${pkg.version}` : pkg.name));
}

function platformInstallHint(entry: ExternalAgentCatalogEntry, platform: ExternalAgentPlatform): string | undefined {
	if (!entry.install) return undefined;
	if (entry.install.kind === "npm") {
		const specs = npmSpecs(entry.install);
		return `Explicit install into Zeta's managed tree: zetacode agents external install ${entry.id} --yes (${specs.join(" + ")})`;
	}
	const script = entry.install.scripts?.[platform] ?? entry.install.scripts?.linux;
	return `Install ${entry.name} with its official installer${script ? `: ${script}` : ` (${entry.install.url})`}; Zeta never downloads or executes vendor installers implicitly.`;
}

function defaultRunner(): ExternalAgentInstallRunner {
	return async (command, { signal }) => {
		const child = spawn(command.command, [...command.args], {
			cwd: command.cwd,
			env: { ...process.env, ...command.env },
			stdio: ["ignore", "pipe", "pipe"],
			windowsHide: true,
			shell: process.platform === "win32",
		});
		let stdout = "";
		let stderr = "";
		const append = (current: string, chunk: Buffer) => `${current}${chunk.toString("utf8")}`.slice(-64 * 1024);
		child.stdout?.on("data", chunk => {
			stdout = append(stdout, chunk as Buffer);
		});
		child.stderr?.on("data", chunk => {
			stderr = append(stderr, chunk as Buffer);
		});
		const abort = () => child.kill();
		signal?.addEventListener("abort", abort, { once: true });
		try {
			const { promise, resolve, reject } = Promise.withResolvers<number>();
			child.once("error", reject);
			child.once("close", code => resolve(code ?? 1));
			const exitCode = await promise;
			return { exitCode, stdout, stderr };
		} finally {
			signal?.removeEventListener("abort", abort);
		}
	};
}

function npmCommand(platform: NodeJS.Platform): string {
	return platform === "win32" ? "npm.cmd" : "npm";
}

function assertConfirm(confirm: boolean, action: string, agentId: string): void {
	if (confirm !== true) {
		throw new Error(
			`${action} ${agentId} requires explicit confirmation (pass --yes); detection/list never installs or removes agents.`,
		);
	}
}

function requireEntry(agentId: string): ExternalAgentCatalogEntry {
	const entry = getExternalAgentEntry(agentId);
	if (!entry) throw new Error(`Unknown external agent "${agentId}".`);
	return entry;
}

/**
 * Install or update one npm-managed agent into `root/<id>` using an explicit
 * package/version set. The previous tree survives any failed install and is
 * restored if the atomic swap fails.
 */
export async function installExternalAgent(options: ExternalAgentInstallOptions): Promise<ExternalAgentInstallOutcome> {
	const entry = requireEntry(options.agentId);
	const platform = normalizePlatform(options.platform);
	const spec = entry.install;
	if (!spec) {
		throw new Error(
			`${entry.name} has no managed install recipe; install it with its official distribution and point ${entry.pathEnv} at the ACP executable.`,
		);
	}
	if (spec.kind === "official") {
		assertConfirm(options.confirm, "Installing", entry.id);
		const script = spec.scripts?.[platform] ?? spec.scripts?.linux;
		return {
			status: "manual",
			agentId: entry.id,
			binary: spec.binary,
			url: spec.url,
			...(script ? { script } : {}),
			hint: platformInstallHint(entry, platform) ?? `Install ${entry.name} explicitly from ${spec.url}.`,
		};
	}
	assertConfirm(options.confirm, "Installing", entry.id);
	const root = externalAgentManagedRoot({
		...(options.root === undefined ? {} : { root: options.root }),
		...(options.env === undefined ? {} : { env: options.env }),
	});
	const target = path.join(root, entry.id);
	const staging = path.join(root, `.${entry.id}.staging-${process.pid}-${Date.now()}`);
	const backup = path.join(root, `.${entry.id}.backup-${process.pid}-${Date.now()}`);
	const packages = npmSpecs(spec);
	const runner = options.runner ?? defaultRunner();
	try {
		await fs.mkdir(staging, { recursive: true });
		await fs.writeFile(
			path.join(staging, "package.json"),
			`${JSON.stringify(
				{
					name: `zeta-external-agent-${entry.id}`,
					private: true,
					dependencies: Object.fromEntries(spec.packages.map(pkg => [pkg.name, pkg.version ?? "latest"])),
				},
				null,
				2,
			)}\n`,
			"utf8",
		);
		const result = await runner(
			{
				command: npmCommand(options.platform ?? process.platform),
				args: ["install", "--prefix", ".", "--no-audit", "--no-fund", "--no-progress", ...packages],
				cwd: staging,
				...(options.env
					? {
							env: Object.fromEntries(Object.entries(options.env).filter(([, v]) => v !== undefined)) as Record<
								string,
								string
							>,
						}
					: {}),
			},
			{ ...(options.signal ? { signal: options.signal } : {}) },
		);
		if (result.exitCode !== 0) {
			const detail = `${result.stderr}\n${result.stdout}`.trim().slice(-2000);
			throw new Error(
				`npm install ${packages.join(" + ")} failed (exit ${result.exitCode})${detail ? `: ${detail}` : ""}`,
			);
		}
		if (options.signal?.aborted) throw new Error("External-agent install was cancelled.");
		const binDir = path.join(staging, "node_modules", ".bin");
		let binaryPath: string | undefined;
		for (const candidateName of executableNames(spec.binary, platform)) {
			const candidate = path.join(binDir, candidateName);
			if (await fileExists(candidate)) {
				binaryPath = candidate;
				break;
			}
		}
		if (!binaryPath) {
			throw new Error(
				`${entry.name}: npm install completed but the expected ACP binary "${spec.binary}" was not found under node_modules/.bin; check the package version.`,
			);
		}
		const hadTarget = await fs
			.stat(target)
			.then(() => true)
			.catch(() => false);
		if (hadTarget) await fs.rename(target, backup);
		try {
			await fs.rename(staging, target);
		} catch (error) {
			if (hadTarget) await fs.rename(backup, target).catch(() => {});
			throw error;
		}
		await fs.rm(backup, { recursive: true, force: true }).catch(() => {});
		return {
			status: "installed",
			agentId: entry.id,
			path: target,
			binaryPath: path.join(target, "node_modules", ".bin", path.basename(binaryPath)),
			packages,
		};
	} finally {
		await fs.rm(staging, { recursive: true, force: true }).catch(() => {});
	}
}

/** Remove only Zeta's managed per-agent tree; global/PATH installs are untouched. */
export async function removeExternalAgent(options: ExternalAgentRemovalOptions): Promise<ExternalAgentRemovalOutcome> {
	const entry = requireEntry(options.agentId);
	assertConfirm(options.confirm, "Removing", entry.id);
	const root = externalAgentManagedRoot({
		...(options.root === undefined ? {} : { root: options.root }),
		...(options.env === undefined ? {} : { env: options.env }),
	});
	const target = path.join(root, entry.id);
	const exists = await fs
		.stat(target)
		.then(() => true)
		.catch(() => false);
	if (!exists) return { status: "absent", agentId: entry.id, path: target };
	await fs.rm(target, { recursive: true, force: true });
	return { status: "removed", agentId: entry.id, path: target };
}

/** Catalog + detection + install recipe, with no secrets and no process spawning. */
export function listExternalAgents(
	options: {
		readonly root?: string;
		readonly env?: Readonly<Record<string, string | undefined>>;
		readonly platform?: NodeJS.Platform;
	} = {},
): ExternalAgentManagedStatus[] {
	const platform = normalizePlatform(options.platform);
	const detections = new Map(
		detectExternalAgents({
			...(options.root === undefined ? {} : { managedRoot: options.root }),
			...(options.env === undefined ? {} : { env: options.env }),
			...(options.platform === undefined ? {} : { platform: options.platform }),
		}).map(detection => [detection.id, detection]),
	);
	return EXTERNAL_AGENT_CATALOG.map(entry => {
		const detection = detections.get(entry.id);
		return {
			id: entry.id,
			name: entry.name,
			tier: entry.tier,
			firstBatch: entry.firstBatch === true,
			description: entry.description,
			installed: detection?.installed === true,
			...(detection?.source ? { source: detection.source } : {}),
			...(detection?.command ? { command: detection.command } : {}),
			...(detection?.acpCommand ? { acpCommand: detection.acpCommand } : {}),
			...(entry.install ? { install: entry.install } : {}),
			...(platformInstallHint(entry, platform) ? { hint: platformInstallHint(entry, platform) } : {}),
		};
	});
}
