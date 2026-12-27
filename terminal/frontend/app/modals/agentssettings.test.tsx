// Copyright 2026, Linxira OS
// SPDX-License-Identifier: Apache-2.0

import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setLocale } from "../../i18n";

const mocks = vi.hoisted(() => ({
    PanelAgents: vi.fn(async (): Promise<unknown[]> => []),
    PanelInstallAgentComponent: vi.fn(
        async (_agentId: string, _confirm: boolean): Promise<unknown> => ({})
    ),
    PanelUninstallAgentComponent: vi.fn(async (_agentId: string, _confirm: boolean): Promise<void> => {}),
}));

vi.mock("@/store/services", () => ({ AgentService: mocks }));

import { AgentsSettings, AgentsSettingsModel } from "./agentssettings";

const CODEX_ENTRY = {
    id: "codex",
    name: "Codex",
    tier: "first-class-acp",
    description: "OpenAI Codex via its ACP adapter",
    acpCommand: ["codex-acp"],
    installPackage: "@agentclientprotocol/codex-acp",
    installVersion: "2.18.0",
};

const ZETACODE_ENTRY = {
    id: "zetacode",
    name: "Zeta Code",
    tier: "bundled",
    description: "Zeta's own ACP agent",
    acpCommand: ["zetacode", "acp"],
};

describe("AgentsSettings", () => {
    afterEach(() => {
        setLocale("en");
        vi.unstubAllGlobals();
    });

    beforeEach(() => {
        mocks.PanelAgents.mockReset();
        mocks.PanelInstallAgentComponent.mockReset();
        mocks.PanelUninstallAgentComponent.mockReset();
        mocks.PanelAgents.mockResolvedValue([CODEX_ENTRY, ZETACODE_ENTRY]);
        mocks.PanelInstallAgentComponent.mockResolvedValue({});
        mocks.PanelUninstallAgentComponent.mockResolvedValue(undefined);
    });

    it("loads and renders the agent catalog", async () => {
        const model = new AgentsSettingsModel();
        await model.load();

        expect(mocks.PanelAgents).toHaveBeenCalledTimes(1);
        expect(model.getAgents().map((entry) => entry.id)).toEqual(["codex", "zetacode"]);
        expect(model.getError()).toBeNull();

        const markup = renderToStaticMarkup(<AgentsSettings model={model} />);
        expect(markup).toContain('data-testid="agents-settings"');
        expect(markup).toContain("Codex");
        expect(markup).toContain("OpenAI Codex via its ACP adapter");
        expect(markup).toContain("@agentclientprotocol/codex-acp@2.18.0");
        expect(markup).toContain('data-agent-id="zetacode"');
        // Agents without a managed npm component expose no install controls.
        expect(markup.match(/>Install</g)).toHaveLength(1);
        expect(markup.match(/>Uninstall</g)).toHaveLength(1);
    });

    it("asks for confirmation before installing and passes confirm=true", async () => {
        const model = new AgentsSettingsModel();
        const confirm = vi.fn((_message: string) => true);

        await model.install(CODEX_ENTRY, confirm);

        expect(confirm).toHaveBeenCalledTimes(1);
        expect(confirm.mock.calls[0][0]).toContain("@agentclientprotocol/codex-acp@2.18.0");
        expect(mocks.PanelInstallAgentComponent).toHaveBeenCalledTimes(1);
        expect(mocks.PanelInstallAgentComponent).toHaveBeenCalledWith("codex", true);
        expect(model.getBusyId()).toBeNull();
        expect(model.getError()).toBeNull();
    });

    it("does not install when confirmation is declined", async () => {
        const model = new AgentsSettingsModel();
        const confirm = vi.fn((_message: string) => false);

        await model.install(CODEX_ENTRY, confirm);

        expect(confirm).toHaveBeenCalledTimes(1);
        expect(mocks.PanelInstallAgentComponent).not.toHaveBeenCalled();
    });

    it("asks for confirmation before uninstalling and passes confirm=true", async () => {
        const model = new AgentsSettingsModel();
        const confirm = vi.fn((_message: string) => true);

        await model.uninstall(CODEX_ENTRY, confirm);

        expect(confirm).toHaveBeenCalledTimes(1);
        expect(confirm.mock.calls[0][0]).toContain("@agentclientprotocol/codex-acp");
        expect(mocks.PanelUninstallAgentComponent).toHaveBeenCalledTimes(1);
        expect(mocks.PanelUninstallAgentComponent).toHaveBeenCalledWith("codex", true);
        expect(model.getBusyId()).toBeNull();
        expect(model.getError()).toBeNull();
    });

    it("does not uninstall when confirmation is declined", async () => {
        const model = new AgentsSettingsModel();
        const confirm = vi.fn((_message: string) => false);

        await model.uninstall(CODEX_ENTRY, confirm);

        expect(confirm).toHaveBeenCalledTimes(1);
        expect(mocks.PanelUninstallAgentComponent).not.toHaveBeenCalled();
    });

    it("shows catalog load errors in the page", async () => {
        mocks.PanelAgents.mockRejectedValue(new Error("agents.json is unreadable"));
        const model = new AgentsSettingsModel();

        await model.load();

        expect(model.getError()).toBe("agents.json is unreadable");
        const markup = renderToStaticMarkup(<AgentsSettings model={model} />);
        expect(markup).toContain('role="alert"');
        expect(markup).toContain("agents.json is unreadable");
    });

    it("shows install errors and clears the busy state", async () => {
        mocks.PanelInstallAgentComponent.mockRejectedValue(new Error("npm install failed"));
        const model = new AgentsSettingsModel();

        await model.install(CODEX_ENTRY, () => true);

        expect(model.getError()).toBe("npm install failed");
        expect(model.getBusyId()).toBeNull();
        const markup = renderToStaticMarkup(<AgentsSettings model={model} />);
        expect(markup).toContain("npm install failed");
    });

    it("shows uninstall errors", async () => {
        mocks.PanelUninstallAgentComponent.mockRejectedValue(new Error("uninstall failed"));
        const model = new AgentsSettingsModel();

        await model.uninstall(CODEX_ENTRY, () => true);

        expect(model.getError()).toBe("uninstall failed");
        const markup = renderToStaticMarkup(<AgentsSettings model={model} />);
        expect(markup).toContain("uninstall failed");
    });

    it("renders the close button only when a close handler is provided", () => {
        const model = new AgentsSettingsModel();
        const withClose = renderToStaticMarkup(<AgentsSettings model={model} onClose={() => {}} />);
        expect(withClose).toContain('aria-label="Close"');
        expect(withClose).toContain('title="Close"');
        expect(withClose).toContain("fa-xmark");

        const withoutClose = renderToStaticMarkup(<AgentsSettings model={model} />);
        expect(withoutClose).not.toContain('aria-label="Close"');
    });

    it("uses window.confirm by default for explicit actions", async () => {
        const windowConfirm = vi.fn(() => true);
        vi.stubGlobal("window", { confirm: windowConfirm });
        const model = new AgentsSettingsModel();

        await model.install(CODEX_ENTRY);

        expect(windowConfirm).toHaveBeenCalledTimes(1);
        expect(mocks.PanelInstallAgentComponent).toHaveBeenCalledWith("codex", true);
    });
});
