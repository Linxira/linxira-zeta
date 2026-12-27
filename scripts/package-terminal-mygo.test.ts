import { describe, expect, test } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import {
	collectZipEntries,
	distCopyFilter,
	GHOSTTY_VT_ARTIFACTS,
	ghosttyVtArtifact,
	type GhosttyVtArtifact,
	GUIDE_FILES,
	packageArtifactBaseName,
	packageTerminalMyGo,
	platformBinaryNames,
	resolveGhosttyVt,
	RUNTIME_PREREQUISITES_FILE,
	readWaveVersion,
	runtimePrerequisitesText,
	sha256File,
	type PlatformBinaryNames,
	validateDistPayload,
	validatePayload,
	validateTerminalVersion,
	verifySha256File,
	writePackagedDocs,
} from "./package-terminal-mygo";
import { writeZip } from "./packaging/zip";

const REPO_ROOT = path.resolve(import.meta.dir, "..");
const FIXTURE_GHOSTTY_VT = "zeta deterministic libghostty-vt fixture v1\n";
const FIXTURE_GHOSTTY_VT_SHA256 = "c7c96cd6edf854d3346e9802931ef34bae8b04af7002be63ba973dff660fe78a";

function tempDir(): string {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "zeta-terminal-package-"));
	return dir;
}

function writeFile(file: string, contents: string | Uint8Array): void {
	fs.mkdirSync(path.dirname(file), { recursive: true });
	fs.writeFileSync(file, contents);
}

function waveBinary(version: string): Buffer {
	return Buffer.from(`\x00go1.27.5\x00build\t-ldflags="-s -w -X main.WaveVersion=${version}"\n\x00`, "latin1");
}

function standaloneBinary(platform = "win-x64"): Buffer {
	// Native executable magic for the target platform with no Bun shim
	// markers; probes are injected in unit tests, except where a test
	// deliberately runs a script shim.
	const magic = platform.startsWith("win") ? Buffer.from("MZ", "latin1") : Buffer.from([0x7f, 0x45, 0x4c, 0x46]);
	return Buffer.concat([magic, Buffer.alloc(96, 0)]);
}

function readCentralEntryModes(zipPath: string): Map<string, { host: number; mode: number }> {
	const bytes = fs.readFileSync(zipPath);
	let eocd = -1;
	for (let offset = bytes.length - 22; offset >= 0; offset--) {
		if (bytes.readUInt32LE(offset) === 0x06054b50) {
			eocd = offset;
			break;
		}
	}
	if (eocd < 0) throw new Error(`missing end of central directory in ${zipPath}`);
	const count = bytes.readUInt16LE(eocd + 10);
	let offset = bytes.readUInt32LE(eocd + 16);
	const entries = new Map<string, { host: number; mode: number }>();
	for (let index = 0; index < count; index++) {
		if (bytes.readUInt32LE(offset) !== 0x02014b50) {
			throw new Error(`bad central directory signature at offset ${offset}`);
		}
		const versionMadeBy = bytes.readUInt16LE(offset + 4);
		const externalAttributes = bytes.readUInt32LE(offset + 38);
		const nameLength = bytes.readUInt16LE(offset + 28);
		const extraLength = bytes.readUInt16LE(offset + 30);
		const commentLength = bytes.readUInt16LE(offset + 32);
		const name = bytes.subarray(offset + 46, offset + 46 + nameLength).toString("utf8");
		entries.set(name, { host: versionMadeBy >>> 8, mode: (externalAttributes >>> 16) & 0xffff });
		offset += 46 + nameLength + extraLength + commentLength;
	}
	return entries;
}

interface FixtureOptions {
	platform?: string;
	version?: string;
	terminalManifestVersion?: string;
	title?: string;
	wavesrvVersion?: string;
	wshVersion?: string;
	omitWavesrv?: boolean;
	omitWsh?: boolean;
}

interface PayloadFixture {
	root: string;
	dist: string;
	host: string;
	ghosttyVtFile: string;
	ghosttyVtArtifact: GhosttyVtArtifact;
	platform: string;
	version: string;
	names: PlatformBinaryNames;
}

function payloadFixture(options: FixtureOptions = {}): PayloadFixture {
	const platform = options.platform ?? "win-x64";
	const version = options.version ?? "1.5.27";
	const names = platformBinaryNames(platform, version);
	const root = tempDir();
	writeFile(
		path.join(root, "terminal/package.json"),
		JSON.stringify({ name: "linxira-zeta-terminal", version: options.terminalManifestVersion ?? version }),
	);
	writeFile(path.join(root, "terminal/mygo-trial/guide/user-guide.md"), "# Zeta Terminal User Guide\n");
	writeFile(path.join(root, "terminal/mygo-trial/guide/user-guide.zh-CN.md"), "# Zeta Terminal 用户指南\n");
	for (const name of ["LICENSE", "NOTICE", "THIRD-PARTY-NOTICES.txt"]) {
		writeFile(path.join(root, name), `${name}\n`);
	}

	const dist = path.join(root, "dist");
	writeFile(
		path.join(dist, "frontend/index.html"),
		`<!doctype html><html><head><title>${options.title ?? "Zeta Terminal"}</title></head><body></body></html>`,
	);
	if (!options.omitWavesrv) {
		writeFile(path.join(dist, "bin", names.wavesrvName), waveBinary(options.wavesrvVersion ?? version));
	}
	if (!options.omitWsh) {
		writeFile(path.join(dist, "bin", names.wshName), waveBinary(options.wshVersion ?? version));
	}
	const host = path.join(root, "build", names.hostBinary);
	writeFile(host, standaloneBinary(platform));
	const ghosttyVtFile = path.join(root, "build", "ghostty-vt-fixture.bin");
	writeFile(ghosttyVtFile, FIXTURE_GHOSTTY_VT);
	const ghosttyVtFixture: GhosttyVtArtifact = {
		name: names.isWin ? "ghostty-vt.dll" : "libghostty-vt.so",
		sha256: FIXTURE_GHOSTTY_VT_SHA256,
		url: "https://invalid.example/ghostty-vt-fixture",
	};
	return {
		root,
		dist,
		host,
		ghosttyVtFile,
		ghosttyVtArtifact: ghosttyVtFixture,
		platform,
		version,
		names,
	};
}

describe("Terminal package payload validation", () => {
	test("accepts complete Windows and Linux host-only payloads without CLI, IDE, or Zetacode manifest", async () => {
		for (const platform of ["win-x64", "linux-x64"]) {
			const fixture = payloadFixture({ platform });
			const validated = await validatePayload({
				root: fixture.root,
				platform: fixture.platform,
				version: fixture.version,
				dist: fixture.dist,
			});
			expect(validated.wavesrvVersion).toBe("1.5.27");
			expect(validated.wshVersion).toBe("1.5.27");
			expect(path.basename(validated.wavesrvPath)).toBe(fixture.names.wavesrvName);
			expect(path.basename(validated.wshPath)).toBe(fixture.names.wshName);
			expect(fs.existsSync(path.join(fixture.root, "packages/coding-agent/package.json"))).toBe(false);
			expect(fs.existsSync(path.join(fixture.root, "build", "zetacode.exe"))).toBe(false);
			expect(fs.existsSync(path.join(fixture.root, "build", "zetaide.exe"))).toBe(false);
		}
	});

	test("rejects retired --variant/--cli/--ide options clearly", async () => {
		const fixture = payloadFixture();
		const base = {
			root: fixture.root,
			platform: fixture.platform,
			version: fixture.version,
			dist: fixture.dist,
		};
		for (const removed of [{ variant: "full" }, { variant: "pure" }, { cli: fixture.host }, { ide: fixture.host }]) {
			await expect(
				validatePayload({ ...base, ...removed } as unknown as Parameters<typeof validatePayload>[0]),
			).rejects.toThrow(
				/not supported: Zeta Terminal packages are host-only; zetacode\/zetaide are downloaded on demand/u,
			);
		}
	});

	test("rejects a non-Zeta Terminal frontend build", async () => {
		const fixture = payloadFixture({ title: "Wave Terminal" });
		await expect(
			validateDistPayload({ platform: fixture.platform, version: fixture.version, dist: fixture.dist }),
		).rejects.toThrow(/not a Zeta Terminal build/u);
	});

	test("requires the platform wavesrv binary at the package version", async () => {
		const stale = payloadFixture({ wavesrvVersion: "1.5.26" });
		await expect(
			validateDistPayload({ platform: stale.platform, version: stale.version, dist: stale.dist }),
		).rejects.toThrow(/WaveVersion 1\.5\.26 != package version 1\.5\.27/u);

		const missing = payloadFixture({ omitWavesrv: true });
		await expect(
			validateDistPayload({ platform: missing.platform, version: missing.version, dist: missing.dist }),
		).rejects.toThrow(/required windows wavesrv binary not found/u);
	});

	test("requires the target wsh binary when wsh files exist and rejects stale wsh versions", async () => {
		const stale = payloadFixture({ wshVersion: "1.5.26" });
		await expect(
			validateDistPayload({ platform: stale.platform, version: stale.version, dist: stale.dist }),
		).rejects.toThrow(/WaveVersion 1\.5\.26 != package version 1\.5\.27/u);

		const staleOnly = payloadFixture({ omitWsh: true });
		writeFile(path.join(staleOnly.dist, "bin", "wsh-1.5.26-windows.x64.exe"), waveBinary("1.5.26"));
		await expect(
			validateDistPayload({ platform: staleOnly.platform, version: staleOnly.version, dist: staleOnly.dist }),
		).rejects.toThrow(/required windows wsh binary for 1\.5\.27 not found/u);

		const minimal = payloadFixture({ omitWsh: true });
		const validated = await validateDistPayload({
			platform: minimal.platform,
			version: minimal.version,
			dist: minimal.dist,
		});
		expect(validated.wshPath).toBe("");
		expect(validated.wavesrvVersion).toBe("1.5.27");
	});

	test("rejects Terminal manifest drift and validates the Terminal version", async () => {
		const fixture = payloadFixture();
		await expect(validateTerminalVersion(fixture.root, fixture.version)).resolves.toBeUndefined();

		const drifted = payloadFixture({ terminalManifestVersion: "1.5.26" });
		await expect(
			validatePayload({
				root: drifted.root,
				platform: drifted.platform,
				version: drifted.version,
				dist: drifted.dist,
			}),
		).rejects.toThrow(/does not match terminal\/package\.json 1\.5\.26/u);
		await expect(validateTerminalVersion(drifted.root, drifted.version)).rejects.toThrow(
			/does not match terminal\/package\.json 1\.5\.26/u,
		);
	});

	test("reads linked WaveVersion markers", () => {
		expect(readWaveVersion(waveBinary("1.5.27"))).toBe("1.5.27");
		expect(readWaveVersion(Buffer.from("plain bytes", "latin1"))).toBeUndefined();
	});
});

describe("Terminal package docs and dist filter", () => {
	test("copies both guides and writes host-only runtime prerequisites", async () => {
		const fixture = payloadFixture();
		const stage = path.join(tempDir(), "stage");
		const files = await writePackagedDocs(stage, fixture.root, fixture.version);
		expect(files).toEqual([...GUIDE_FILES, RUNTIME_PREREQUISITES_FILE]);
		for (const name of GUIDE_FILES) {
			expect(fs.existsSync(path.join(stage, "docs", name))).toBe(true);
		}
		const prerequisites = fs.readFileSync(path.join(stage, "docs", RUNTIME_PREREQUISITES_FILE), "utf8");
		expect(prerequisites).toContain("thin, host-only package");
		expect(prerequisites).toContain("WebView2 Runtime");
		expect(prerequisites).toContain("GTK 4 and WebKitGTK 6.0");
		expect(prerequisites).toContain("PowerShell 7+");
		expect(prerequisites).toContain("ZETA_TERMINAL_CDP_PORT");
		expect(prerequisites).toContain("ghostty-vt.dll");
		expect(prerequisites).toContain("libghostty-vt.so");
		expect(prerequisites).toContain("no download is attempted at runtime");
		expect(prerequisites).toContain("does not bundle `zetacode`, `zetaide`, or ACP agent components");
		expect(prerequisites).toContain("explicitly on demand");
		expect(prerequisites).toContain("ACP agent components are downloaded per agent from npm on demand and are");
		expect(prerequisites).toContain("never prebundled");
		expect(prerequisites).toContain("Arch Linux");
		expect(prerequisites).toContain("target platform's `wavesrv`");
		expect(prerequisites).not.toMatch(/full family bundle|Terminal-only package|--variant/u);
		expect(runtimePrerequisitesText("1.5.27")).toContain("Zeta Terminal 1.5.27");
	});

	test("filters maps, backups, companions, Electron main/preload, and other-platform dist/bin binaries", () => {
		const win = distCopyFilter("1.5.27", "win-x64");
		expect(win(path.join("dist", "bin", "wavesrv.x64.exe"))).toBe(true);
		expect(win(path.join("dist", "bin", "wsh-1.5.27-windows.x64.exe"))).toBe(true);
		expect(win(path.join("dist", "bin", "wavesrv.x64"))).toBe(false);
		expect(win(path.join("dist", "bin", "wsh-1.5.27-linux.x64"))).toBe(false);
		expect(win(path.join("dist", "bin", "wsh-1.5.26-windows.x64.exe"))).toBe(false);
		expect(win(path.join("dist", "bin", "zetacode.exe"))).toBe(false);
		expect(win(path.join("dist", "zetacode.exe"))).toBe(false);
		expect(win(path.join("dist", "zetaide.exe"))).toBe(false);
		expect(win(path.join("dist", "zetaide"))).toBe(false);
		expect(win(path.join("dist", "frontend", "index.html"))).toBe(true);
		expect(win(path.join("dist", "schema", "settings.json"))).toBe(true);
		expect(win(path.join("dist", "zeta-pages", "index.html"))).toBe(true);
		expect(win(path.join("dist", "main", "index.js"))).toBe(false);
		expect(win(path.join("dist", "preload", "index.cjs"))).toBe(false);
		expect(win(path.join("dist", "frontend", "index.js.map"))).toBe(false);
		expect(win(path.join("dist", "frontend", "index.js.bak"))).toBe(false);
		expect(win(path.join("dist", "builder-debug.yml"))).toBe(false);

		const linux = distCopyFilter("1.5.27", "linux-x64");
		expect(linux(path.join("dist", "bin", "wavesrv.x64"))).toBe(true);
		expect(linux(path.join("dist", "bin", "wsh-1.5.27-linux.x64"))).toBe(true);
		expect(linux(path.join("dist", "bin", "wavesrv.x64.exe"))).toBe(false);
		expect(linux(path.join("dist", "bin", "wsh-1.5.27-windows.x64.exe"))).toBe(false);
		expect(linux(path.join("dist", "bin", "helper.exe"))).toBe(false);
		expect(linux(path.join("dist", "bin", "zetacode"))).toBe(false);
		expect(linux(path.join("dist", "zetacode"))).toBe(false);
		expect(linux(path.join("dist", "zetaide"))).toBe(false);
		expect(linux(path.join("dist", "main", "chunks", "x.js"))).toBe(false);
		expect(linux(path.join("dist", "preload", "preload-webview.cjs"))).toBe(false);

		// Without a platform, the historical version-only filter remains.
		const legacy = distCopyFilter("1.5.27");
		expect(legacy(path.join("dist", "bin", "wsh-1.5.27-linux.x64"))).toBe(true);
		expect(legacy(path.join("dist", "bin", "wavesrv.x64"))).toBe(true);
		expect(legacy(path.join("dist", "bin", "wsh-1.5.26-windows.x64.exe"))).toBe(false);
	});

	test("uses canonical host-only artifact names", () => {
		expect(packageArtifactBaseName("linux-x64", "1.6.0")).toBe("linxira-zeta-terminal-linux-x64-1.6.0");
		expect(packageArtifactBaseName("linux-x64", "v1.6.0")).toBe("linxira-zeta-terminal-linux-x64-1.6.0");
		expect(packageArtifactBaseName("win-x64", "1.6.0")).toBe("linxira-zeta-terminal-win-x64-1.6.0");
	});

	test("installer installs and uninstalls the host-only payload without companions", () => {
		const installer = fs.readFileSync(path.join(REPO_ROOT, "terminal/build/installer-mygo.nsi"), "utf8");
		expect(installer).toContain('OutFile "linxira-zeta-terminal-win-x64-${APP_VERSION}.exe"');
		expect(installer).toContain('File "zeta-terminal.exe"');
		expect(installer).toContain('File "ghostty-vt.dll"');
		expect(installer).toContain('File /r "docs"');
		expect(installer).toContain('File /r "dist"');
		expect(installer).toContain('Delete "$INSTDIR\\zeta-terminal.exe"');
		expect(installer).toContain('Delete "$INSTDIR\\ghostty-vt.dll"');
		expect(installer).toContain('RMDir /r "$INSTDIR\\docs"');
		expect(installer).toContain('RMDir /r "$INSTDIR\\dist"');
		expect(installer).not.toContain("zetacode.exe");
		expect(installer).not.toContain("zetaide.exe");
		expect(installer).not.toMatch(/full family bundle|--variant/iu);
		expect(installer).toContain("thin host-only package");
		expect(installer).toContain("WebView2 Runtime");
		expect(installer).toContain("PowerShell 7+");
	});
});

describe("Terminal package staging", () => {
	const packageBase = (fixture: PayloadFixture, out: string) => ({
		root: fixture.root,
		platform: fixture.platform,
		version: fixture.version,
		host: fixture.host,
		dist: fixture.dist,
		ghosttyVt: fixture.ghosttyVtFile,
		ghosttyVtArtifact: fixture.ghosttyVtArtifact,
		out,
		skipInstaller: true,
	});
	const artifactNames = (out: string): string[] =>
		fs.existsSync(out) ? fs.readdirSync(out).filter(name => /\.(?:zip|exe|tar\.zst)$/u.test(name)) : [];

	test("host-only Windows packaging is zip-only with --skip-installer and excludes companions and foreign payloads", async () => {
		const fixture = payloadFixture();
		// Cross-platform binaries, companion binaries, and Electron-only
		// directories in dist must not reach a Windows host-only package.
		writeFile(path.join(fixture.dist, "bin", "wavesrv.x64"), waveBinary(fixture.version));
		writeFile(path.join(fixture.dist, "bin", "wsh-1.5.27-linux.x64"), waveBinary(fixture.version));
		writeFile(path.join(fixture.dist, "bin", "zetacode.exe"), "companion");
		writeFile(path.join(fixture.dist, "bin", "zetaide.exe"), "companion");
		writeFile(path.join(fixture.dist, "zetacode.exe"), "companion");
		writeFile(path.join(fixture.dist, "zetaide.exe"), "companion");
		writeFile(path.join(fixture.dist, "main", "index.js"), "electron main");
		writeFile(path.join(fixture.dist, "preload", "index.cjs"), "electron preload");
		writeFile(path.join(fixture.dist, "frontend", "index.js.map"), "map");
		const out = path.join(tempDir(), "out");
		const result = await packageTerminalMyGo(packageBase(fixture, out));
		expect(path.basename(result.zipPath)).toBe("linxira-zeta-terminal-win-x64-1.5.27.zip");
		expect(result.installerPath).toBeUndefined();
		expect(result.archivePath).toBeUndefined();
		expect(fs.existsSync(result.zipPath)).toBe(true);
		expect(fs.readFileSync(result.zipPath).subarray(0, 2).toString("latin1")).toBe("PK");
		const topLevel = fs.readdirSync(out);
		expect(topLevel).toContain(path.basename(result.zipPath));
		expect(topLevel.some(name => name.endsWith(".exe") || name.endsWith(".tar.zst"))).toBe(false);
		expect(fs.existsSync(path.join(result.stage, "installer-mygo.nsi"))).toBe(false);
		expect(fs.existsSync(path.join(result.stage, "zetacode.exe"))).toBe(false);
		expect(fs.existsSync(path.join(result.stage, "zetaide.exe"))).toBe(false);
		expect(result.ghosttyVtPath).toBe(path.join(result.stage, fixture.ghosttyVtArtifact.name));
		expect(path.dirname(result.ghosttyVtPath)).toBe(path.dirname(path.join(result.stage, fixture.names.hostBinary)));
		expect(fs.existsSync(result.ghosttyVtPath)).toBe(true);
		expect(fs.readFileSync(result.ghosttyVtPath, "utf8")).toBe(FIXTURE_GHOSTTY_VT);

		expect(fs.readdirSync(path.join(result.stage, "dist", "bin")).sort()).toEqual(
			[fixture.names.wavesrvName, fixture.names.wshName].sort(),
		);
		expect(fs.existsSync(path.join(result.stage, "dist", "main"))).toBe(false);
		expect(fs.existsSync(path.join(result.stage, "dist", "preload"))).toBe(false);
		expect(fs.existsSync(path.join(result.stage, "dist", "frontend", "index.js.map"))).toBe(false);
		const prerequisites = fs.readFileSync(path.join(result.stage, "docs", RUNTIME_PREREQUISITES_FILE), "utf8");
		expect(prerequisites).toContain("does not bundle `zetacode`, `zetaide`, or ACP agent components");
		for (const metadata of ["LICENSE", "NOTICE", "THIRD-PARTY-NOTICES.txt"]) {
			expect(fs.existsSync(path.join(result.stage, metadata))).toBe(true);
		}

		const central = readCentralEntryModes(result.zipPath);
		expect(central.get(fixture.ghosttyVtArtifact.name)).toEqual({ host: 3, mode: 0o100644 });
		expect(central.has("zetacode.exe")).toBe(false);
		expect(central.has("zetaide.exe")).toBe(false);
		expect(central.has("zetacode")).toBe(false);
		expect(central.has("zetaide")).toBe(false);
		expect(central.has(`dist/bin/${fixture.names.wavesrvName}`)).toBe(true);
		expect(central.has(`dist/bin/${fixture.names.wshName}`)).toBe(true);
		expect(central.has("dist/bin/wavesrv.x64")).toBe(false);
		expect(central.has("dist/bin/wsh-1.5.27-linux.x64")).toBe(false);
		expect(central.has("dist/bin/zetacode.exe")).toBe(false);
		expect(central.has("dist/bin/zetaide.exe")).toBe(false);
		expect(central.has("dist/zetacode.exe")).toBe(false);
		expect(central.has("dist/zetaide.exe")).toBe(false);
		expect(central.has("dist/main/index.js")).toBe(false);
		expect(central.has("dist/preload/index.cjs")).toBe(false);
		expect(central.has("dist/frontend/index.js.map")).toBe(false);
		expect(central.has("docs/runtime-prerequisites.md")).toBe(true);
	});

	test("default Windows packaging requires makensis and leaves no artifacts when missing", async () => {
		const fixture = payloadFixture();
		const out = path.join(tempDir(), "out");
		await expect(
			packageTerminalMyGo({
				...packageBase(fixture, out),
				skipInstaller: false,
				makensis: "zeta-definitely-missing-makensis",
			}),
		).rejects.toThrow(/makensis not found in PATH.*--skip-installer/su);
		expect(artifactNames(out)).toEqual([]);
	});

	test("rejects retired --variant/--cli/--ide and missing inputs without artifacts", async () => {
		const fixture = payloadFixture();
		for (const removed of [{ variant: "full" }, { variant: "pure" }, { cli: fixture.host }, { ide: fixture.host }]) {
			const out = path.join(tempDir(), "out");
			await expect(
				packageTerminalMyGo({
					...packageBase(fixture, out),
					...removed,
				} as unknown as Parameters<typeof packageTerminalMyGo>[0]),
			).rejects.toThrow(
				/not supported: Zeta Terminal packages are host-only; zetacode\/zetaide are downloaded on demand/u,
			);
			expect(artifactNames(out)).toEqual([]);
		}

		const missingHostOut = path.join(tempDir(), "out");
		await expect(
			packageTerminalMyGo({
				...packageBase(fixture, missingHostOut),
				host: path.join(fixture.root, "missing-zeta-terminal.exe"),
			}),
		).rejects.toThrow(/MyGo host binary not found/u);
		expect(artifactNames(missingHostOut)).toEqual([]);

		const missingPluginsOut = path.join(tempDir(), "out");
		await expect(
			packageTerminalMyGo({
				...packageBase(fixture, missingPluginsOut),
				builtinPlugins: path.join(fixture.root, "missing-builtin-plugins"),
			}),
		).rejects.toThrow(/built-in plugin payload not found/u);
		expect(artifactNames(missingPluginsOut)).toEqual([]);
	});

	test("CLI rejects --cli, --ide, and --variant clearly", async () => {
		const script = path.join(REPO_ROOT, "scripts/package-terminal-mygo.ts");
		for (const args of [
			["--cli", "zetacode.exe"],
			["--ide=zetaide.exe"],
			["--variant", "full"],
			["--variant=pure"],
		]) {
			const proc = Bun.spawn([process.execPath, script, ...args], {
				cwd: REPO_ROOT,
				stdout: "pipe",
				stderr: "pipe",
				windowsHide: true,
			});
			const [stderr, code] = await Promise.all([new Response(proc.stderr).text(), proc.exited]);
			expect(code).toBe(1);
			expect(stderr).toContain("not supported: Zeta Terminal packages are host-only");
		}
	});

	test("stages built-in plugins when supplied", async () => {
		const fixture = payloadFixture();
		const plugins = path.join(tempDir(), "builtin-plugins");
		writeFile(path.join(plugins, "example-panel", "plugin.json"), '{"id":"example-panel"}\n');
		writeFile(path.join(plugins, "example-panel", "index.js"), "export default {};\n");
		const out = path.join(tempDir(), "out");
		const result = await packageTerminalMyGo({
			...packageBase(fixture, out),
			builtinPlugins: plugins,
		});
		expect(fs.existsSync(path.join(result.stage, "dist", "builtin-plugins", "example-panel", "plugin.json"))).toBe(
			true,
		);
		const central = readCentralEntryModes(result.zipPath);
		expect(central.has("dist/builtin-plugins/example-panel/plugin.json")).toBe(true);
		expect(central.has("dist/builtin-plugins/example-panel/index.js")).toBe(true);
	});

	test("Linux host-only package produces zip and tar.zst with filtered dist/bin", async () => {
		const fixture = payloadFixture({ platform: "linux-x64" });
		writeFile(path.join(fixture.dist, "bin", "wavesrv.x64.exe"), waveBinary(fixture.version));
		writeFile(path.join(fixture.dist, "bin", "wsh-1.5.27-windows.x64.exe"), waveBinary(fixture.version));
		writeFile(path.join(fixture.dist, "bin", "zetacode"), "companion");
		writeFile(path.join(fixture.dist, "bin", "zetaide"), "companion");
		writeFile(path.join(fixture.dist, "zetacode"), "companion");
		writeFile(path.join(fixture.dist, "zetaide"), "companion");
		writeFile(path.join(fixture.dist, "preload", "index.cjs"), "electron preload");
		const out = path.join(tempDir(), "out");
		const result = await packageTerminalMyGo({
			root: fixture.root,
			platform: "linux-x64",
			version: fixture.version,
			host: fixture.host,
			dist: fixture.dist,
			ghosttyVt: fixture.ghosttyVtFile,
			ghosttyVtArtifact: fixture.ghosttyVtArtifact,
			out,
		});
		expect(path.basename(result.zipPath)).toBe("linxira-zeta-terminal-linux-x64-1.5.27.zip");
		expect(result.archivePath).toBeDefined();
		expect(path.basename(result.archivePath ?? "")).toBe("linxira-zeta-terminal-linux-x64-1.5.27.tar.zst");
		expect(result.installerPath).toBeUndefined();
		expect(fs.existsSync(result.zipPath)).toBe(true);
		expect(fs.statSync(result.archivePath ?? result.zipPath).size).toBeGreaterThan(0);
		expect(fs.existsSync(path.join(result.stage, "zetacode"))).toBe(false);
		expect(fs.existsSync(path.join(result.stage, "zetaide"))).toBe(false);
		expect(fs.existsSync(path.join(result.stage, "docs", RUNTIME_PREREQUISITES_FILE))).toBe(true);
		expect(fs.readdirSync(path.join(result.stage, "dist", "bin")).sort()).toEqual(
			[fixture.names.wavesrvName, fixture.names.wshName].sort(),
		);
		expect(fs.existsSync(path.join(result.stage, "dist", "preload"))).toBe(false);
		const central = readCentralEntryModes(result.zipPath);
		expect(central.has("zetacode")).toBe(false);
		expect(central.has("zetaide")).toBe(false);
		expect(central.has("dist/bin/zetacode")).toBe(false);
		expect(central.has("dist/bin/zetaide")).toBe(false);
		expect(central.has("dist/zetacode")).toBe(false);
		expect(central.has("dist/zetaide")).toBe(false);
		expect(central.has(`dist/bin/${fixture.names.wavesrvName}`)).toBe(true);
		expect(central.has(`dist/bin/${fixture.names.wshName}`)).toBe(true);
		expect(central.has("dist/bin/wavesrv.x64.exe")).toBe(false);
		expect(central.has("dist/bin/wsh-1.5.27-windows.x64.exe")).toBe(false);
		expect(central.has("dist/preload/index.cjs")).toBe(false);
		expect(central.get(fixture.names.hostBinary)?.mode).toBe(0o100755);
		expect(central.get(`dist/bin/${fixture.names.wavesrvName}`)?.mode).toBe(0o100755);
		if (process.platform !== "win32") {
			expect(fs.statSync(path.join(result.stage, fixture.names.hostBinary)).mode & 0o111).not.toBe(0);
		}
	});
});

describe("Terminal package zip modes", () => {
	test("zip writer writes entry modes and defaults to 0644", async () => {
		const dir = tempDir();
		const executable = path.join(dir, "tool");
		const regular = path.join(dir, "readme.txt");
		writeFile(executable, "#!/bin/sh\necho ok\n");
		writeFile(regular, "hello\n");
		const zip = path.join(dir, "modes.zip");
		await writeZip(
			[
				{ name: "bin/tool", file: executable, mode: 0o755 },
				{ name: "docs/readme.txt", file: regular },
			],
			zip,
		);
		const entries = readCentralEntryModes(zip);
		expect(entries.get("bin/tool")).toEqual({ host: 3, mode: 0o100755 });
		expect(entries.get("docs/readme.txt")).toEqual({ host: 3, mode: 0o100644 });
	});

	test("Linux stage marks host, ghostty-vt, and dist/bin binaries executable; Windows keeps defaults", async () => {
		const linux = payloadFixture({ platform: "linux-x64" });
		const stage = path.join(linux.root, "stage");
		writeFile(path.join(stage, linux.names.hostBinary), standaloneBinary("linux-x64"));
		writeFile(path.join(stage, "zetacode"), "companion");
		writeFile(path.join(stage, "zetaide"), "companion");
		writeFile(path.join(stage, linux.ghosttyVtArtifact.name), FIXTURE_GHOSTTY_VT);
		writeFile(path.join(stage, "dist/bin", linux.names.wavesrvName), waveBinary(linux.version));
		writeFile(path.join(stage, "dist/bin", linux.names.wshName), waveBinary(linux.version));
		writeFile(path.join(stage, "docs/user-guide.md"), "# guide\n");
		const entries = await collectZipEntries(stage, linux.names);
		const zip = path.join(tempDir(), "linux.zip");
		await writeZip(entries, zip);
		const central = readCentralEntryModes(zip);
		expect(central.get(linux.names.hostBinary)).toEqual({ host: 3, mode: 0o100755 });
		expect(central.get(linux.ghosttyVtArtifact.name)).toEqual({ host: 3, mode: 0o100755 });
		expect(central.get(`dist/bin/${linux.names.wavesrvName}`)?.mode).toBe(0o100755);
		expect(central.get(`dist/bin/${linux.names.wshName}`)?.mode).toBe(0o100755);
		expect(central.get("docs/user-guide.md")?.mode).toBe(0o100644);
		expect(central.get("zetacode")?.mode).toBe(0o100644);
		expect(central.get("zetaide")?.mode).toBe(0o100644);
		expect(central.get(linux.names.hostBinary)?.host).toBe(3);

		const windows = payloadFixture({ platform: "win-x64" });
		const winStage = path.join(windows.root, "stage");
		writeFile(path.join(winStage, windows.names.hostBinary), standaloneBinary());
		writeFile(path.join(winStage, "zetacode.exe"), "companion");
		writeFile(path.join(winStage, windows.ghosttyVtArtifact.name), FIXTURE_GHOSTTY_VT);
		writeFile(path.join(winStage, "dist/bin", windows.names.wavesrvName), waveBinary(windows.version));
		const winEntries = await collectZipEntries(winStage, windows.names);
		expect(winEntries.every(entry => entry.mode === undefined)).toBe(true);
	});
});

describe("Terminal package libghostty-vt", () => {
	test("pins the MyGo native libraries used by the beta.15 host for x64 and arm64", () => {
		expect(GHOSTTY_VT_ARTIFACTS).toEqual({
			"win-x64": {
				name: "ghostty-vt.dll",
				sha256: "53e8e2dd979702e8f2c48107af19be5a76efc2e88eb7cf1097218e899665da41",
				url: "https://github.com/egoist/mygo/releases/download/libghostty-vt-befcdfd2c3a1/libghostty-vt-windows-amd64.dll",
			},
			"win-arm64": {
				name: "ghostty-vt.dll",
				sha256: "de56a362f12cce8be38e883ffc8aec90a890e0574eb73aac6e833a60fda26064",
				url: "https://github.com/egoist/mygo/releases/download/libghostty-vt-befcdfd2c3a1/libghostty-vt-windows-arm64.dll",
			},
			"linux-x64": {
				name: "libghostty-vt.so",
				sha256: "9dcd8af0de67778a561f436cb673a9fb1738be8fa00849dad49606baed1e57d7",
				url: "https://github.com/egoist/mygo/releases/download/libghostty-vt-befcdfd2c3a1/libghostty-vt-linux-amd64.so",
			},
			"linux-arm64": {
				name: "libghostty-vt.so",
				sha256: "fb163f8f123206956751f1c4f0303b40899513b7dc171a8ab8d85ba7cd541bc0",
				url: "https://github.com/egoist/mygo/releases/download/libghostty-vt-befcdfd2c3a1/libghostty-vt-linux-arm64.so",
			},
		});
		expect(ghosttyVtArtifact("win-x64").name).toBe("ghostty-vt.dll");
		expect(ghosttyVtArtifact("win-arm64").name).toBe("ghostty-vt.dll");
		expect(ghosttyVtArtifact("linux-x64").name).toBe("libghostty-vt.so");
		expect(ghosttyVtArtifact("linux-arm64").name).toBe("libghostty-vt.so");
	});

	test("verifies SHA-256 and rejects mismatched or missing explicit files", async () => {
		const fixture = payloadFixture();
		expect(await sha256File(fixture.ghosttyVtFile)).toBe(FIXTURE_GHOSTTY_VT_SHA256);
		await expect(
			verifySha256File(fixture.ghosttyVtFile, FIXTURE_GHOSTTY_VT_SHA256, "libghostty-vt"),
		).resolves.toBeUndefined();
		await expect(verifySha256File(fixture.ghosttyVtFile, "0".repeat(64), "libghostty-vt")).rejects.toThrow(
			/libghostty-vt SHA-256 mismatch.*refusing to ship/su,
		);

		const tampered = path.join(tempDir(), "tampered.so");
		writeFile(tampered, Buffer.concat([Buffer.from(FIXTURE_GHOSTTY_VT), Buffer.from("tampered")]));
		await expect(
			resolveGhosttyVt({
				root: fixture.root,
				platform: fixture.platform,
				file: tampered,
				artifact: fixture.ghosttyVtArtifact,
			}),
		).rejects.toThrow(/libghostty-vt.*SHA-256 mismatch/su);
		await expect(
			resolveGhosttyVt({
				root: fixture.root,
				platform: fixture.platform,
				file: path.join(fixture.root, "missing-vt.so"),
				artifact: fixture.ghosttyVtArtifact,
			}),
		).rejects.toThrow(/libghostty-vt native library not found/u);
	});

	test("accepts an explicit verified file and downloads verified artifacts into cache", async () => {
		const fixture = payloadFixture();
		const explicit = await resolveGhosttyVt({
			root: fixture.root,
			platform: fixture.platform,
			file: fixture.ghosttyVtFile,
			artifact: fixture.ghosttyVtArtifact,
		});
		expect(explicit).toEqual({
			path: path.resolve(fixture.ghosttyVtFile),
			name: fixture.ghosttyVtArtifact.name,
			sha256: FIXTURE_GHOSTTY_VT_SHA256,
		});

		const root = tempDir();
		const cacheDir = path.join(tempDir(), "cache");
		const artifact = fixture.ghosttyVtArtifact;
		const bytes = Buffer.from(FIXTURE_GHOSTTY_VT);
		let downloads = 0;
		const downloaded = await resolveGhosttyVt({
			root,
			platform: "win-x64",
			cacheDir,
			artifact,
			fetchImpl: async () => {
				downloads++;
				return new Response(bytes);
			},
		});
		const expectedCache = path.join(cacheDir, FIXTURE_GHOSTTY_VT_SHA256, artifact.name);
		expect(downloaded.path).toBe(expectedCache);
		expect(downloads).toBe(1);
		expect(fs.readFileSync(expectedCache, "utf8")).toBe(FIXTURE_GHOSTTY_VT);

		const cached = await resolveGhosttyVt({
			root,
			platform: "win-x64",
			cacheDir,
			artifact,
			fetchImpl: async () => {
				throw new Error("cache hit must not use the network");
			},
		});
		expect(cached.path).toBe(expectedCache);

		const corruptCache = path.join(cacheDir, FIXTURE_GHOSTTY_VT_SHA256, artifact.name);
		fs.writeFileSync(corruptCache, "corrupt cache");
		const redownloaded = await resolveGhosttyVt({
			root,
			platform: "win-x64",
			cacheDir,
			artifact,
			fetchImpl: async () => new Response(bytes),
		});
		expect(redownloaded.path).toBe(expectedCache);
		expect(fs.readFileSync(expectedCache, "utf8")).toBe(FIXTURE_GHOSTTY_VT);

		const badCache = path.join(tempDir(), "bad-cache");
		await expect(
			resolveGhosttyVt({
				root,
				platform: "win-x64",
				cacheDir: badCache,
				artifact,
				fetchImpl: async () => new Response("wrong bytes"),
			}),
		).rejects.toThrow(/downloaded libghostty-vt.*SHA-256 mismatch/su);
		expect(fs.existsSync(path.join(badCache, FIXTURE_GHOSTTY_VT_SHA256, artifact.name))).toBe(false);

		await expect(
			resolveGhosttyVt({
				root,
				platform: "win-x64",
				cacheDir: path.join(tempDir(), "http-error-cache"),
				artifact,
				fetchImpl: async () => new Response("missing", { status: 404 }),
			}),
		).rejects.toThrow(/HTTP 404.*--ghostty-vt/su);
	});

	test("uses the repo-local native cache by default and honors ZETA_MYGO_NATIVE_CACHE", async () => {
		const fixture = payloadFixture({ platform: "linux-x64" });
		const artifact = fixture.ghosttyVtArtifact;
		const bytes = Buffer.from(FIXTURE_GHOSTTY_VT);
		const root = tempDir();
		const local = await resolveGhosttyVt({
			root,
			platform: "linux-x64",
			artifact,
			fetchImpl: async () => new Response(bytes),
		});
		expect(local.path).toBe(path.join(root, "temp", "mygo-natives", FIXTURE_GHOSTTY_VT_SHA256, artifact.name));
		expect(fs.existsSync(local.path)).toBe(true);

		const envCache = path.join(tempDir(), "env-cache");
		const previous = process.env.ZETA_MYGO_NATIVE_CACHE;
		process.env.ZETA_MYGO_NATIVE_CACHE = envCache;
		try {
			const fromEnv = await resolveGhosttyVt({
				root: tempDir(),
				platform: "linux-x64",
				artifact,
				fetchImpl: async () => new Response(bytes),
			});
			expect(fromEnv.path).toBe(path.join(envCache, FIXTURE_GHOSTTY_VT_SHA256, artifact.name));
			expect(fs.existsSync(fromEnv.path)).toBe(true);
		} finally {
			if (previous === undefined) delete process.env.ZETA_MYGO_NATIVE_CACHE;
			else process.env.ZETA_MYGO_NATIVE_CACHE = previous;
		}
	});
});
