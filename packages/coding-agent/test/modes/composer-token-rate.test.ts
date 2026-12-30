import { afterAll, afterEach, beforeAll, describe, expect, it } from "bun:test";
import * as fs from "node:fs";
import * as path from "node:path";
import { Agent } from "@linxiraos/pi-agent-core";
import { type UiNode } from "@linxiraos/pi-tui";
import { paintNode, staticEnvironment } from "@linxiraos/pi-tui/term/paint";
import { describeTree } from "@linxiraos/pi-tui/testing/corpus";
import { TempDir } from "@linxiraos/pi-utils";
import { currentTheme } from "@linxiraos/pi-tui/theme/runtime";
import { visibleWidth } from "@linxiraos/pi-tui/text/width";
import { orderedSettings } from "@linxiraos/zeta/config/all-settings";
import { ModelRegistry } from "@linxiraos/zeta/config/model-registry";
import { resetSettingsForTest, Settings } from "@linxiraos/zeta/config/settings";
import { getUi, SETTINGS_SCHEMA } from "@linxiraos/zeta/config/settings-schema";
import { ZH_SETTING_TEXTS } from "@linxiraos/zeta/config/settings-zh";
import { InteractiveMode } from "@linxiraos/zeta/modes/interactive-mode";
import { cfgComposerInfo, cfgComposerShape, cfgComposerTokenRate } from "@linxiraos/zeta/modes/settings";
import { AgentSession } from "@linxiraos/zeta/session/agent-session";
import { AuthStorage } from "@linxiraos/zeta/session/auth-storage";
import { SessionManager } from "@linxiraos/zeta/session/session-manager";
import { initTheme } from "../../src/ui/theme/service";
import { createModeTerminal, type ModeTerminal } from "../helpers/mode-terminal";

/** A node as the native backend describes it. */
interface Described {
	readonly k: string;
	readonly key?: string;
	readonly p?: Readonly<Record<string, unknown>>;
	readonly c?: readonly Described[];
}

function nodes(root: Described): Described[] {
	return [root, ...(root.c ?? []).flatMap(nodes)];
}

function role(n: Described): string | undefined {
	return n.p?.role as string | undefined;
}

function describeNode(node: UiNode): Described {
	return describeTree(node, staticEnvironment(currentTheme()), 100) as Described;
}

async function settle(): Promise<void> {
	for (let i = 0; i < 4; i++) await Promise.resolve();
}

describe("composer.tokenRate", () => {
	let tempDir: TempDir;
	let authStorage: AuthStorage;
	let session: AgentSession;
	let settings: Settings;
	let term: ModeTerminal;
	let mode: InteractiveMode;

	beforeAll(async () => {
		initTheme();
		resetSettingsForTest();
		tempDir = TempDir.createSync("@pi-composer-token-rate-");
		settings = await Settings.init({ inMemory: true, cwd: tempDir.path() });
		authStorage = await AuthStorage.create(path.join(tempDir.path(), "testauth.db"));
		const modelRegistry = new ModelRegistry(authStorage);
		const model = modelRegistry.find("anthropic", "claude-sonnet-4-5");
		if (!model) throw new Error("Expected claude-sonnet-4-5 to exist in registry");
		session = new AgentSession({
			agent: new Agent({ initialState: { model, systemPrompt: ["Test"], tools: [], messages: [] } }),
			sessionManager: SessionManager.create(tempDir.path(), tempDir.path()),
			settings,
			modelRegistry,
		});
		term = createModeTerminal({ settings });
		mode = new InteractiveMode(session, "test", undefined, undefined, undefined, undefined, term.frame);
	});

	afterEach(async () => {
		mode.clearWorking();
		session.tokenRate.reset();
		cfgComposerTokenRate.clearOverride(settings);
		cfgComposerInfo.clearOverride(settings);
		cfgComposerShape.set(settings, "band");
		mode.syncComposerShape();
		mode.statusLine.refresh();
		await settle();
	});

	afterAll(async () => {
		mode?.stop();
		await term?.frame.shell.stop().catch(() => undefined);
		term?.dispose();
		await session?.dispose();
		authStorage?.close();
		tempDir?.removeSync();
		resetSettingsForTest();
	});

	const composerRate = () => nodes(describeNode(mode.composer.node)).find(n => role(n) === "zeta.composer.rate");
	const infoRate = () => nodes(describeNode(mode.composer.node)).find(n => role(n) === "zeta.composer.info.rate");
	const workingTrailer = (): string | undefined => {
		const row = mode.hud.status.row();
		return row?.kind === "working" ? row.spec.trailer?.() : undefined;
	};
	const plain = (text: string | undefined): string => Bun.stripANSI(text ?? "");

	it("registers composer.tokenRate under appearance/Composer with default false and docs/zh parity", () => {
		const matches = orderedSettings().filter(setting => setting.id === "composer.tokenRate");
		expect(matches).toHaveLength(1);
		expect(matches[0]).toMatchObject({ type: "boolean", default: false });
		expect(cfgComposerTokenRate.get(settings)).toBe(false);
		expect(getUi("composer.tokenRate")).toMatchObject({
			tab: "appearance",
			group: "Composer",
			label: "Generation Rate",
		});
		expect(Object.hasOwn(SETTINGS_SCHEMA, "composer.tokenRate")).toBe(true);
		expect(ZH_SETTING_TEXTS["composer.tokenRate"]?.label).toBeTruthy();
		expect(ZH_SETTING_TEXTS["composer.tokenRate"]?.description).toBeTruthy();
		const doc = fs.readFileSync(path.join(import.meta.dir, "../../../../docs/settings-catalog-ui.md"), "utf8");
		expect(doc).toContain("`composer.tokenRate`");
		expect(doc).toContain("`composer.info`");
		const infoMatches = orderedSettings().filter(setting => setting.id === "composer.info");
		expect(infoMatches).toHaveLength(1);
		expect(infoMatches[0]).toMatchObject({ type: "boolean", default: false });
		expect(cfgComposerInfo.get(settings)).toBe(false);
		expect(getUi("composer.info")).toMatchObject({
			tab: "appearance",
			group: "Composer",
			label: "Composer Info Row",
		});
		expect(ZH_SETTING_TEXTS["composer.info"]?.label).toBeTruthy();
		expect(ZH_SETTING_TEXTS["composer.info"]?.description).toBeTruthy();
	});

	it("hides the composer rate, info rate, working trailer and idle trailer while off", async () => {
		session.tokenRate.seed(1_000, 10_000);
		mode.ensureWorkingRow();
		mode.statusLine.refresh();
		await settle();

		expect(composerRate()).toBeUndefined();
		expect(infoRate()).toBeUndefined();
		expect(workingTrailer()).toBeUndefined();
		expect(mode.hud.status.idleTrailer()).toBeUndefined();
	});

	it("shows the live rate across composer, info row, working trailer and idle trailer, then holds and clears", async () => {
		cfgComposerTokenRate.override(settings, true);
		cfgComposerInfo.override(settings, true);
		session.tokenRate.seed(1_000, 10_000);
		mode.ensureWorkingRow();
		mode.statusLine.refresh();
		await settle();

		expect(composerRate()).toMatchObject({
			k: "rate",
			p: { role: "zeta.composer.rate", value: 100, unit: "tok/s", title: "Generation rate" },
		});
		const bar = nodes(describeNode(mode.composer.node)).find(n => role(n) === "zeta.composer.bar");
		const keys = (bar?.c ?? []).map(n => n.key);
		expect(keys.indexOf("rate")).toBeGreaterThan(keys.indexOf("model"));
		expect(infoRate()).toMatchObject({
			k: "rate",
			p: { role: "zeta.composer.info.rate", value: 100, unit: "tok/s", title: "Generation rate" },
		});
		expect(plain(workingTrailer())).toContain("100.0 tok/s");
		expect(mode.hud.status.idleTrailer()).toBeUndefined();

		// The meter moves: the composer slot, info row and working row follow it.
		session.tokenRate.seed(500, 10_000);
		mode.statusLine.refresh();
		await settle();
		expect(composerRate()?.p).toMatchObject({ value: 50 });
		expect(infoRate()?.p).toMatchObject({ value: 50 });
		expect(plain(workingTrailer())).toContain("50.0 tok/s");

		// Between turns the idle trailer keeps the last reading.
		mode.clearWorking("turn");
		mode.statusLine.refresh();
		await settle();
		expect(plain(mode.hud.status.idleTrailer())).toContain("50.0 tok/s");

		// A reset blanks every live surface.
		session.tokenRate.reset();
		mode.statusLine.refresh();
		await settle();
		expect(composerRate()).toBeUndefined();
		expect(infoRate()).toBeUndefined();
		expect(mode.hud.status.idleTrailer()).toBeUndefined();
	});

	it("keeps the band-mode session title and pin while gating only the tok/s readout", async () => {
		await session.sessionManager.setSessionName("Band Rate Session");
		mode.applySessionPin(session.sessionManager.getSessionId(), true);
		mode.ensureWorkingRow();
		cfgComposerTokenRate.override(settings, true);
		session.tokenRate.seed(1_000, 10_000);
		mode.statusLine.refresh();
		await settle();

		const withRate = plain(workingTrailer());
		expect(withRate).toContain("100.0 tok/s");
		expect(withRate).toContain("Band Rate Session");
		expect(withRate).toContain(currentTheme().symbols.symbol("icon.pin"));

		mode.clearWorking("turn");
		mode.statusLine.refresh();
		await settle();
		const idleWithRate = plain(mode.hud.status.idleTrailer());
		expect(idleWithRate).toContain("100.0 tok/s");
		expect(idleWithRate).toContain("Band Rate Session");
		expect(idleWithRate).toContain(currentTheme().symbols.symbol("icon.pin"));

		cfgComposerTokenRate.override(settings, false);
		mode.statusLine.refresh();
		await settle();
		const withoutRate = plain(mode.hud.status.idleTrailer());
		expect(withoutRate).not.toContain("tok/s");
		expect(withoutRate).toContain("Band Rate Session");
		expect(withoutRate).toContain(currentTheme().symbols.symbol("icon.pin"));

		mode.ensureWorkingRow();
		const workingWithoutRate = plain(workingTrailer());
		expect(workingWithoutRate).not.toContain("tok/s");
		expect(workingWithoutRate).toContain("Band Rate Session");
		expect(workingWithoutRate).toContain(currentTheme().symbols.symbol("icon.pin"));
	});

	it("keeps the rate slot across every composer shape", async () => {
		cfgComposerTokenRate.override(settings, true);
		session.tokenRate.seed(1_000, 10_000);
		mode.statusLine.refresh();
		await settle();

		for (const shape of ["band", "box", "claude", "pi", "borderless", "rule", "field", "rail"]) {
			cfgComposerShape.set(settings, shape);
			mode.syncComposerShape();
			expect(composerRate()?.p).toMatchObject({ value: 100, unit: "tok/s" });
			const rows = paintNode(staticEnvironment(currentTheme()), mode.composer.node, 100).rows;
			for (const row of rows) expect(visibleWidth(row)).toBeLessThanOrEqual(100);
		}
	});
});
