#!/usr/bin/env bun
/**
 * Package the thin, host-only MyGo Zeta Terminal host.
 *
 * The payload is the Go host, the target-platform `dist/` runtime payload
 * (renderer, matching wavesrv and versioned wsh, schema, zeta-pages; Electron
 * main/preload directories are excluded), bundled built-in plugins (when
 * supplied), the runtime prerequisites note, the user guides, and the license
 * files. There is one host-only package per platform:
 *
 * - Windows: host executable + payload in a zip, plus the NSIS installer
 *   (unless `--skip-installer`).
 * - Linux: host executable + payload in a zip and a tar.zst.
 *
 * Terminal is thin: `zetacode`, `zetaide`, and ACP agent components are never
 * bundled or staged. Zeta Terminal downloads or installs matching components
 * explicitly on demand (GitHub Releases or npm) or uses system packages.
 * Packaging copies only the target platform's `wavesrv`/`wsh` binaries from
 * `dist/bin`, so Windows packages never carry Linux binaries (or vice versa).
 *
 * Output names are `linxira-zeta-terminal-<platform>-<version>` (zip, plus the
 * Windows `.exe` installer and Linux `.tar.zst`). The retired full/pure
 * family-bundle variants and `--cli`/`--ide` options are rejected clearly.
 *
 * Payload validation happens before anything is staged: the frontend title,
 * target `wavesrv`/`wsh` binaries and their embedded `WaveVersion`, and the
 * Terminal manifest version.
 *
 * The pinned MyGo `libghostty-vt` native library for the target platform is
 * verified by SHA-256 and copied beside the host executable in every package;
 * `--ghostty-vt <file>` supplies a pre-downloaded library, otherwise the pinned
 * release asset is fetched into `temp/mygo-natives/<sha256>/<name>` (override
 * with `ZETA_MYGO_NATIVE_CACHE`). Packaging fails rather than shipping without
 * a verified library.
 *
 * Usage:
 *   bun scripts/package-terminal-mygo.ts --platform win-x64 --version 1.6.0 \
 *     --host <zeta-terminal.exe> --dist terminal/dist \
 *     --builtin-plugins packages/coding-agent/dist/builtin-plugins \
 *     --out terminal/make [--makensis makensis] [--ghostty-vt <file>] [--skip-installer]
 *
 * `--skip-installer` (Windows) produces only the zip for non-publishing
 * packaged smoke on hosts without NSIS; normal Windows packaging still
 * requires `makensis` and fails when it is missing.
 */
import * as fs from "node:fs/promises";
import * as path from "node:path";
import { writeZip, type ZipEntry } from "./packaging/zip";

const ROOT = path.resolve(import.meta.dir, "..");

export const GUIDE_FILES = ["user-guide.md", "user-guide.zh-CN.md"] as const;
export const RUNTIME_PREREQUISITES_FILE = "runtime-prerequisites.md";

/** Archive base name without extension: `linxira-zeta-terminal-<platform>-<version>`. */
export function packageArtifactBaseName(platform: string, version: string): string {
	const normalized = version.replace(/^v/, "");
	return `linxira-zeta-terminal-${platform}-${normalized}`;
}

const GHOSTTY_VT_RELEASE_BASE = "https://github.com/egoist/mygo/releases/download/libghostty-vt-befcdfd2c3a1";
const GHOSTTY_VT_CACHE_ENV = "ZETA_MYGO_NATIVE_CACHE";

export interface GhosttyVtArtifact {
	/** File name MyGo's terminal plugin looks for beside the host executable. */
	name: string;
	sha256: string;
	url: string;
}

export const GHOSTTY_VT_ARTIFACTS: Record<string, GhosttyVtArtifact> = {
	"win-x64": {
		name: "ghostty-vt.dll",
		sha256: "53e8e2dd979702e8f2c48107af19be5a76efc2e88eb7cf1097218e899665da41",
		url: `${GHOSTTY_VT_RELEASE_BASE}/libghostty-vt-windows-amd64.dll`,
	},
	"win-arm64": {
		name: "ghostty-vt.dll",
		sha256: "de56a362f12cce8be38e883ffc8aec90a890e0574eb73aac6e833a60fda26064",
		url: `${GHOSTTY_VT_RELEASE_BASE}/libghostty-vt-windows-arm64.dll`,
	},
	"linux-x64": {
		name: "libghostty-vt.so",
		sha256: "9dcd8af0de67778a561f436cb673a9fb1738be8fa00849dad49606baed1e57d7",
		url: `${GHOSTTY_VT_RELEASE_BASE}/libghostty-vt-linux-amd64.so`,
	},
	"linux-arm64": {
		name: "libghostty-vt.so",
		sha256: "fb163f8f123206956751f1c4f0303b40899513b7dc171a8ab8d85ba7cd541bc0",
		url: `${GHOSTTY_VT_RELEASE_BASE}/libghostty-vt-linux-arm64.so`,
	},
};

export function ghosttyVtArtifact(platform: string): GhosttyVtArtifact {
	const isWin = platform.startsWith("win");
	const arch = platform.endsWith("-arm64") ? "arm64" : "x64";
	const artifact = GHOSTTY_VT_ARTIFACTS[`${isWin ? "win" : "linux"}-${arch}`];
	if (!artifact) throw new Error(`unsupported platform for libghostty-vt: ${platform}`);
	return artifact;
}

function arg(name: string): string | undefined {
	const index = process.argv.indexOf(`--${name}`);
	if (index >= 0) return process.argv[index + 1];
	const inline = process.argv.find(value => value.startsWith(`--${name}=`));
	return inline?.split("=", 2)[1];
}

function flag(name: string): boolean {
	const inline = process.argv.find(value => value.startsWith(`--${name}=`));
	if (inline) {
		const value = inline.slice(name.length + 3).toLowerCase();
		return value !== "0" && value !== "false";
	}
	return process.argv.includes(`--${name}`);
}

function required(name: string): string {
	const value = arg(name);
	if (!value) throw new Error(`missing --${name}`);
	return value;
}

export interface PlatformBinaryNames {
	isWin: boolean;
	arch: "x64" | "arm64";
	goos: "windows" | "linux";
	ext: "" | ".exe";
	hostBinary: string;
	wavesrvName: string;
	wshName: string;
}

export function platformBinaryNames(platform: string, version: string): PlatformBinaryNames {
	const isWin = platform.startsWith("win");
	const arch = platform.endsWith("-arm64") ? "arm64" : "x64";
	const goos = isWin ? "windows" : "linux";
	const ext = isWin ? ".exe" : "";
	return {
		isWin,
		arch,
		goos,
		ext,
		hostBinary: `zeta-terminal${ext}`,
		wavesrvName: `wavesrv.${arch}${ext}`,
		wshName: `wsh-${version}-${goos}.${arch}${ext}`,
	};
}

async function requireRegularFile(file: string, what: string): Promise<number> {
	let stat;
	try {
		stat = await fs.stat(file);
	} catch {
		throw new Error(`${what} not found: ${file}`);
	}
	if (!stat.isFile() || stat.size <= 0) {
		throw new Error(`${what} is empty or not a file: ${file}`);
	}
	return stat.size;
}

/**
 * Extract the `main.WaveVersion` linked into a wavesrv/wsh binary. The Go
 * linker stores `-ldflags ... -X main.WaveVersion=<version>` in the build
 * info section, so this works for cross-built binaries without executing them.
 */
export function readWaveVersion(bytes: Uint8Array): string | undefined {
	const text = new TextDecoder("latin1").decode(bytes);
	const linked = text.match(/\bmain\.WaveVersion=([^\s"'\\]+)/u);
	if (linked?.[1]) return linked[1];
	const generic = text.match(/\bWaveVersion=([0-9][0-9A-Za-z.+-]*)/u);
	return generic?.[1];
}

export interface DistPayloadInfo {
	wavesrvPath: string;
	wavesrvVersion: string;
	wshPath: string;
	wshVersion: string;
}

export async function validateDistPayload(options: {
	platform: string;
	version: string;
	dist: string;
}): Promise<DistPayloadInfo> {
	const { platform, version, dist } = options;
	const names = platformBinaryNames(platform, version);
	// A stale upstream `terminal/dist` must never be packaged as Zeta Terminal:
	// its default web tab and Electron-only APIs do not belong to this host.
	const indexHtmlPath = path.join(dist, "frontend", "index.html");
	let indexHtml: string;
	try {
		indexHtml = await fs.readFile(indexHtmlPath, "utf8");
	} catch {
		throw new Error(`missing Terminal frontend build: ${indexHtmlPath}`);
	}
	if (!/<title>\s*Zeta Terminal\s*<\/title>/iu.test(indexHtml)) {
		throw new Error(
			`${indexHtmlPath} is not a Zeta Terminal build (title must be "Zeta Terminal"); rebuild terminal/frontend first`,
		);
	}

	const wavesrvPath = path.join(dist, "bin", names.wavesrvName);
	await requireRegularFile(wavesrvPath, `required ${names.goos} wavesrv binary`);
	const wavesrvVersion = readWaveVersion(await fs.readFile(wavesrvPath));
	if (!wavesrvVersion) {
		throw new Error(`cannot read main.WaveVersion from ${wavesrvPath}; rebuild the Terminal backend for ${version}`);
	}
	if (wavesrvVersion !== version) {
		throw new Error(
			`${wavesrvPath}: WaveVersion ${wavesrvVersion} != package version ${version}; rebuild the Terminal backend for ${version}`,
		);
	}

	const wshPath = path.join(dist, "bin", names.wshName);
	let wshVersion = "";
	try {
		await requireRegularFile(wshPath, `required ${names.goos} wsh binary for ${version}`);
	} catch (error) {
		// A minimal dist may not carry shell-integration binaries. If any wsh
		// binary is present, however, the target platform's matching version
		// must exist: packaging must not ship only stale wsh files.
		let wshEntries: string[] = [];
		try {
			wshEntries = (await fs.readdir(path.join(dist, "bin"))).filter(name => name.startsWith("wsh-"));
		} catch {
			wshEntries = [];
		}
		if (wshEntries.length > 0) throw error;
		return { wavesrvPath, wavesrvVersion, wshPath: "", wshVersion };
	}
	wshVersion = readWaveVersion(await fs.readFile(wshPath)) ?? "";
	if (!wshVersion) {
		throw new Error(`cannot read main.WaveVersion from ${wshPath}; rebuild wsh for ${version}`);
	}
	if (wshVersion !== version) {
		throw new Error(
			`${wshPath}: WaveVersion ${wshVersion} != package version ${version}; rebuild wsh for ${version}`,
		);
	}
	return { wavesrvPath, wavesrvVersion, wshPath, wshVersion };
}

export async function readPackageVersion(root: string, rel: string): Promise<string> {
	let manifest: { version?: unknown };
	try {
		manifest = JSON.parse(await fs.readFile(path.join(root, rel), "utf8")) as { version?: unknown };
	} catch {
		throw new Error(`${rel}: unreadable package manifest`);
	}
	if (typeof manifest.version !== "string" || manifest.version.trim() === "") {
		throw new Error(`${rel}: missing package version`);
	}
	return manifest.version.trim();
}

export async function validateTerminalVersion(root: string, version: string): Promise<void> {
	const terminalVersion = await readPackageVersion(root, "terminal/package.json");
	if (terminalVersion !== version) {
		throw new Error(
			`--version ${version} does not match terminal/package.json ${terminalVersion}; pass the Terminal line version`,
		);
	}
}

async function pathExists(file: string): Promise<boolean> {
	try {
		await fs.stat(file);
		return true;
	} catch {
		return false;
	}
}

export function sha256Hex(bytes: Uint8Array): string {
	return new Bun.CryptoHasher("sha256").update(bytes).digest("hex");
}

export async function sha256File(file: string): Promise<string> {
	return sha256Hex(await fs.readFile(file));
}

export async function verifySha256File(file: string, expectedSha256: string, what = "file"): Promise<void> {
	const expected = expectedSha256.toLowerCase();
	const actual = await sha256File(file);
	if (actual !== expected) {
		throw new Error(
			`${what} SHA-256 mismatch for ${file}: expected ${expected}, got ${actual}; refusing to ship an unverified file`,
		);
	}
}

export interface ResolveGhosttyVtOptions {
	root: string;
	platform: string;
	/** Pre-downloaded library supplied with --ghostty-vt; verified against the pinned hash. */
	file?: string;
	/** Cache root override; defaults to ZETA_MYGO_NATIVE_CACHE or <root>/temp/mygo-natives. */
	cacheDir?: string;
	/** Artifact metadata override for deterministic tests; defaults to the pinned platform map. */
	artifact?: GhosttyVtArtifact;
	/** Fetch implementation override for deterministic tests; defaults to global fetch. */
	fetchImpl?: (url: string) => Promise<Response>;
}

export interface ResolvedGhosttyVt {
	path: string;
	name: string;
	sha256: string;
}

export async function resolveGhosttyVt(options: ResolveGhosttyVtOptions): Promise<ResolvedGhosttyVt> {
	const artifact = options.artifact ?? ghosttyVtArtifact(options.platform);
	const expected = artifact.sha256.toLowerCase();
	if (options.file) {
		const file = path.resolve(options.file);
		await requireRegularFile(file, "libghostty-vt native library");
		await verifySha256File(file, expected, `libghostty-vt (${artifact.name})`);
		return { path: file, name: artifact.name, sha256: expected };
	}
	const envCache = process.env[GHOSTTY_VT_CACHE_ENV];
	const cacheRoot = path.resolve(
		options.cacheDir ?? (envCache?.trim() ? envCache : undefined) ?? path.join(options.root, "temp", "mygo-natives"),
	);
	const cached = path.join(cacheRoot, expected, artifact.name);
	if (await pathExists(cached)) {
		try {
			await verifySha256File(cached, expected, `cached libghostty-vt (${artifact.name})`);
			return { path: cached, name: artifact.name, sha256: expected };
		} catch {
			// A corrupt cache entry must never be shipped; fetch the pinned asset again.
			await fs.rm(cached, { force: true });
		}
	}
	const fetchImpl = options.fetchImpl ?? fetch;
	let response: Response;
	try {
		response = await fetchImpl(artifact.url);
	} catch (error) {
		throw new Error(
			`cannot download libghostty-vt ${artifact.name} from ${artifact.url}: ${error instanceof Error ? error.message : String(error)}; pass --ghostty-vt <file> or populate ${cached}`,
		);
	}
	if (!response.ok) {
		throw new Error(
			`cannot download libghostty-vt ${artifact.name} from ${artifact.url}: HTTP ${response.status}; pass --ghostty-vt <file> or populate ${cached}`,
		);
	}
	const bytes = new Uint8Array(await response.arrayBuffer());
	const actual = sha256Hex(bytes);
	if (actual !== expected) {
		throw new Error(
			`downloaded libghostty-vt ${artifact.name} SHA-256 mismatch from ${artifact.url}: expected ${expected}, got ${actual}; refusing to ship an unverified native library`,
		);
	}
	await fs.mkdir(path.dirname(cached), { recursive: true });
	await fs.writeFile(cached, bytes);
	return { path: cached, name: artifact.name, sha256: expected };
}

function removedOptionsError(removed: readonly string[]): Error {
	const flags = removed.map(name => `--${name}`);
	return new Error(
		`${flags.join(", ")} ${flags.length === 1 ? "is" : "are"} not supported: Zeta Terminal packages are host-only; zetacode/zetaide are downloaded on demand in Terminal, not bundled`,
	);
}

function assertNoRemovedOptions(options: object): void {
	const raw = options as Record<string, unknown>;
	const found = (["variant", "cli", "ide"] as const).filter(name => raw[name] !== undefined);
	if (found.length > 0) throw removedOptionsError(found);
}

export interface ValidatePayloadOptions {
	root?: string;
	platform: string;
	version: string;
	dist: string;
}

export type ValidatedPayload = DistPayloadInfo;

export async function validatePayload(options: ValidatePayloadOptions): Promise<ValidatedPayload> {
	assertNoRemovedOptions(options);
	const root = options.root ?? ROOT;
	await validateTerminalVersion(root, options.version);
	return validateDistPayload({
		platform: options.platform,
		version: options.version,
		dist: options.dist,
	});
}

export async function validateBuiltinPlugins(pluginsDir: string): Promise<void> {
	let plugins: Array<{ isDirectory(): boolean; name: string }>;
	try {
		plugins = await fs.readdir(pluginsDir, { withFileTypes: true });
	} catch {
		throw new Error(`built-in plugin payload not found: ${pluginsDir}`);
	}
	if (!plugins.some(entry => entry.isDirectory())) {
		throw new Error(`built-in plugin payload has no plugin directories: ${pluginsDir}`);
	}
}

function distRelativePath(source: string): string {
	const normalized = source.replaceAll("\\", "/").replace(/^\.\//u, "");
	const marker = "/dist/";
	const index = normalized.lastIndexOf(marker);
	if (index >= 0) return normalized.slice(index + marker.length);
	if (normalized === "dist" || normalized.endsWith("/dist")) return "";
	if (normalized.startsWith("dist/")) return normalized.slice("dist/".length);
	return normalized;
}

export function distCopyFilter(version: string, platform?: string): (source: string) => boolean {
	const normalizedVersion = version.replace(/^v/, "");
	const names = platform ? platformBinaryNames(platform, normalizedVersion) : undefined;
	return source => {
		const name = path.basename(source);
		if (source.endsWith(".map") || source.endsWith(".bak") || name === "builder-debug.yml") return false;
		// Thin host-only packages never carry companion zetacode/zetaide binaries.
		if (/^(?:zetacode|zetaide)(?:\.exe)?$/iu.test(name)) return false;
		const segments = distRelativePath(source).split("/").filter(Boolean);
		// The MyGo host serves dist/frontend and launches dist/bin; Electron's
		// main/preload bundles are rollback-only and are not shipped.
		if (segments[0] === "main" || segments[0] === "preload") return false;
		if (segments[0] === "bin" && segments.length >= 2) {
			if (names) {
				// Never carry other-platform or stale wavesrv/wsh binaries.
				return name === names.wavesrvName || name === names.wshName;
			}
			if (name.startsWith("wsh-") && !name.startsWith(`wsh-${normalizedVersion}-`)) return false;
		}
		return true;
	};
}

export function runtimePrerequisitesText(version: string): string {
	return `# Zeta Terminal runtime prerequisites

Zeta Terminal ${version} — this thin, host-only package ships the native MyGo host and the \`dist/\` runtime payload. It does not bundle \`zetacode\`, \`zetaide\`, or ACP agent components.

## Windows 10/11 x64

- Microsoft Edge WebView2 Runtime is required for the native window and for
  embedded browser blocks.
- Nushell is recommended. PowerShell 7+ (\`pwsh.exe\`) is the only supported
  PowerShell; Windows PowerShell 5.1 and \`cmd.exe\` are not supported.
- Optional: set \`ZETA_TERMINAL_CDP_PORT\` to a port in 1-65535 to choose the
  preferred WebView2 CDP loopback port. A busy preferred port is replaced with a
  free loopback port before the endpoint is advertised to sessions. Port \`0\`
  selects an ephemeral CDP port and does not advertise an automation endpoint.

## Linux x64

- GTK 4 and WebKitGTK 6.0 runtime packages are required. No Chromium is bundled.
- Nushell is recommended; Bash, Zsh and Fish are also supported.
- WebKitGTK has no CDP endpoint, so agent browser automation uses the external
  Chromium/CDP fallback.
- On Arch Linux, install \`zetacode\`/\`zetaide\` as system packages or let Zeta
  Terminal download matching components on demand; neither is bundled here.

## Runtime payload

- Keep \`dist/\` beside the \`zeta-terminal\` executable with the versioned
  \`dist/bin/\` binaries intact. Only the target platform's \`wavesrv\` and
  \`wsh\` binaries are packaged; cross-platform binaries and Electron-only
  \`dist/main\`/\`dist/preload\` directories are excluded.
- The pinned \`libghostty-vt\` native library (\`ghostty-vt.dll\` on Windows,
  \`libghostty-vt.so\` on Linux) is bundled beside the host executable.
  Terminal blocks load it locally; no download is attempted at runtime.

## Components on demand

- \`zetacode\` and \`zetaide\` are not preinstalled. Zeta Terminal downloads or
  installs matching versions explicitly on demand (GitHub Releases or npm), or
  you can provide them through system packages or \`PATH\`.
- ACP agent components are downloaded per agent from npm on demand and are
  never prebundled.
- Package updates are disabled in this beta line; update through the package
  manager or install a new build.
`;
}

export async function writePackagedDocs(stageDir: string, root: string = ROOT, version = ""): Promise<string[]> {
	const docsDir = path.join(stageDir, "docs");
	await fs.mkdir(docsDir, { recursive: true });
	const guideDir = path.join(root, "terminal/mygo-trial/guide");
	for (const name of GUIDE_FILES) {
		await fs.copyFile(path.join(guideDir, name), path.join(docsDir, name));
	}
	await fs.writeFile(path.join(docsDir, RUNTIME_PREREQUISITES_FILE), runtimePrerequisitesText(version), "utf8");
	return [...GUIDE_FILES, RUNTIME_PREREQUISITES_FILE];
}

async function collect(root: string, dir = root): Promise<ZipEntry[]> {
	const entries: ZipEntry[] = [];
	for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
		const full = path.join(dir, entry.name);
		if (entry.isDirectory()) entries.push(...(await collect(root, full)));
		else if (entry.isFile()) entries.push({ name: path.relative(root, full).replaceAll("\\", "/"), file: full });
	}
	return entries.sort((a, b) => a.name.localeCompare(b.name));
}

export async function collectZipEntries(stage: string, names: PlatformBinaryNames): Promise<ZipEntry[]> {
	const entries = await collect(stage);
	if (names.isWin) return entries;
	const ghosttyVtName = ghosttyVtArtifact(`linux-${names.arch}`).name;
	return entries.map(entry => {
		const executable =
			entry.name === names.hostBinary || entry.name === ghosttyVtName || entry.name.startsWith("dist/bin/");
		return executable ? { ...entry, mode: 0o755 } : entry;
	});
}

async function resolveMakensis(command: string): Promise<string> {
	const hint = "install NSIS or pass --skip-installer to build only the zip for non-publishing packaged smoke";
	if (command.includes("/") || command.includes("\\")) {
		try {
			const stat = await fs.stat(command);
			if (stat.isFile()) return command;
		} catch {
			// Fall through to the shared error below.
		}
		throw new Error(`makensis not found: ${command}; ${hint}`);
	}
	const found = Bun.which(command);
	if (!found) throw new Error(`makensis not found in PATH: ${command}; ${hint}`);
	return found;
}

export interface PackageTerminalOptions {
	root?: string;
	platform: string;
	version: string;
	host: string;
	dist: string;
	builtinPlugins?: string;
	out: string;
	makensis?: string;
	skipInstaller?: boolean;
	ghosttyVt?: string;
	ghosttyVtCacheDir?: string;
	ghosttyVtArtifact?: GhosttyVtArtifact;
	fetchImpl?: (url: string) => Promise<Response>;
}

export interface PackageTerminalResult {
	stage: string;
	zipPath: string;
	ghosttyVtPath: string;
	installerPath?: string;
	archivePath?: string;
}

export async function packageTerminalMyGo(options: PackageTerminalOptions): Promise<PackageTerminalResult> {
	assertNoRemovedOptions(options);
	const root = path.resolve(options.root ?? ROOT);
	const platform = options.platform;
	const version = options.version.replace(/^v/, "");
	const host = path.resolve(options.host);
	const dist = path.resolve(options.dist);
	const builtinPlugins = options.builtinPlugins ? path.resolve(options.builtinPlugins) : undefined;
	const out = path.resolve(options.out);
	const skipInstaller = options.skipInstaller ?? false;
	const names = platformBinaryNames(platform, version);

	await requireRegularFile(host, "MyGo host binary");
	if (builtinPlugins) await validateBuiltinPlugins(builtinPlugins);
	await validatePayload({
		root,
		platform,
		version,
		dist,
	});
	// Windows host-only packages ship the zip plus the NSIS installer. Linux
	// packages ship the zip plus tar.zst and never require NSIS.
	const installer = names.isWin && !skipInstaller ? await resolveMakensis(options.makensis ?? "makensis") : undefined;
	const ghosttyVt = await resolveGhosttyVt({
		root,
		platform,
		file: options.ghosttyVt,
		cacheDir: options.ghosttyVtCacheDir,
		artifact: options.ghosttyVtArtifact,
		fetchImpl: options.fetchImpl,
	});

	const stage = path.join(out, `stage-${platform}`);
	await fs.rm(stage, { recursive: true, force: true });
	await fs.mkdir(stage, { recursive: true });
	const stagedHost = path.join(stage, names.hostBinary);
	await fs.copyFile(host, stagedHost);
	const stagedGhosttyVt = path.join(stage, ghosttyVt.name);
	await fs.copyFile(ghosttyVt.path, stagedGhosttyVt);
	await fs.cp(dist, path.join(stage, "dist"), {
		recursive: true,
		// Source maps, backups, Electron main/preload and other-platform
		// wavesrv/wsh binaries are excluded; keep the target platform payload.
		filter: distCopyFilter(version, platform),
	});
	if (builtinPlugins) {
		await fs.cp(builtinPlugins, path.join(stage, "dist", "builtin-plugins"), { recursive: true });
	}
	for (const name of ["LICENSE", "NOTICE", "THIRD-PARTY-NOTICES.txt"]) {
		await fs.copyFile(path.join(root, name), path.join(stage, name));
	}
	await writePackagedDocs(stage, root, version);
	if (!names.isWin && process.platform !== "win32") {
		await fs.chmod(stagedHost, 0o755);
		await fs.chmod(stagedGhosttyVt, 0o755);
		const binDir = path.join(stage, "dist", "bin");
		for (const entry of await fs.readdir(binDir, { withFileTypes: true })) {
			if (entry.isFile()) await fs.chmod(path.join(binDir, entry.name), 0o755);
		}
	}

	const baseName = packageArtifactBaseName(platform, version);
	const zipPath = path.join(out, `${baseName}.zip`);
	await writeZip(await collectZipEntries(stage, names), zipPath);

	let installerPath: string | undefined;
	let archivePath: string | undefined;
	if (installer) {
		await fs.copyFile(path.join(root, "terminal/build/installer-mygo.nsi"), path.join(stage, "installer-mygo.nsi"));
		const proc = Bun.spawn([installer, `-DAPP_VERSION=${version}`, "installer-mygo.nsi"], {
			cwd: stage,
			stdout: "inherit",
			stderr: "inherit",
		});
		const code = await proc.exited;
		if (code !== 0) throw new Error(`makensis exited ${code}`);
		const exeName = `${baseName}.exe`;
		installerPath = path.join(out, exeName);
		await fs.rename(path.join(stage, exeName), installerPath);
	} else if (!names.isWin) {
		const tarName = `${baseName}.tar.zst`;
		archivePath = path.join(out, tarName);
		const proc = Bun.spawn(["tar", "--zstd", "-cf", archivePath, "-C", stage, "."], {
			stdout: "inherit",
			stderr: "inherit",
		});
		const code = await proc.exited;
		if (code !== 0) throw new Error(`tar --zstd exited ${code}`);
	}

	return {
		stage,
		zipPath,
		ghosttyVtPath: stagedGhosttyVt,
		installerPath,
		archivePath,
	};
}

async function main(): Promise<void> {
	const removed = (["variant", "cli", "ide"] as const).filter(name =>
		process.argv.some(value => value === `--${name}` || value.startsWith(`--${name}=`)),
	);
	if (removed.length > 0) throw removedOptionsError(removed);
	const platform = required("platform");
	const version = required("version");
	const result = await packageTerminalMyGo({
		platform,
		version,
		host: required("host"),
		dist: required("dist"),
		builtinPlugins: arg("builtin-plugins"),
		out: arg("out") ?? "terminal/make",
		makensis: arg("makensis"),
		ghosttyVt: arg("ghostty-vt"),
		skipInstaller: flag("skip-installer"),
	});
	const artifacts = [result.zipPath, result.installerPath, result.archivePath].filter(
		(file): file is string => file !== undefined,
	);
	const sizes = await Promise.all(
		artifacts.map(async file => `${path.basename(file)}: ${(await fs.stat(file)).size} B`),
	);
	console.log(sizes.join("\n"));
}

if (import.meta.main) {
	main().catch(error => {
		console.error(`package-terminal-mygo: ${error instanceof Error ? error.message : String(error)}`);
		process.exit(1);
	});
}
