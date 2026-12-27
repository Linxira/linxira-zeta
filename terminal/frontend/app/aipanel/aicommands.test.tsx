// Copyright 2026, Linxira OS
// SPDX-License-Identifier: Apache-2.0

import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AcpAvailableCommand } from "./acp-panel-config";

const mocks = vi.hoisted(() => ({
    PanelAgents: vi.fn(async (): Promise<unknown[]> => []),
    PanelStart: vi.fn(async (_cwd: string) => {}),
    PanelStartFor: vi.fn(async (_panelId: string, _agentId: string, _cwd: string) => {}),
    PanelPrompt: vi.fn(async (_text: string) => {}),
    PanelPromptFor: vi.fn(async (_panelId: string, _text: string) => {}),
    PanelCancel: vi.fn(async () => {}),
    PanelCancelFor: vi.fn(async (_panelId: string) => {}),
    PanelConfig: vi.fn(
        async (): Promise<Record<string, unknown>> => ({
            blockid: "",
            sessionid: "",
            configoptions: [],
        })
    ),
    PanelConfigFor: vi.fn(
        async (_panelId: string): Promise<Record<string, unknown>> => ({
            blockid: "",
            sessionid: "",
            configoptions: [],
        })
    ),
    PanelListSessions: vi.fn(async () => ({ sessions: [], nextCursor: "" })),
    PanelListSessionsFor: vi.fn(async (_panelId: string) => ({ sessions: [], nextCursor: "" })),
    PanelLoadSession: vi.fn(async (_sessionId: string) => ({ sessionid: "", configoptions: [], updates: [] })),
    PanelLoadSessionFor: vi.fn(async (_panelId: string, _sessionId: string) => ({
        sessionid: "",
        configoptions: [],
        updates: [],
    })),
    PanelPendingPermissions: vi.fn(async () => [] as unknown[]),
    PanelPendingPermissionsFor: vi.fn(async (_panelId: string) => [] as unknown[]),
    PanelRespondPermission: vi.fn(async (_requestId: string, _optionId: string) => {}),
    PanelRespondPermissionFor: vi.fn(async (_panelId: string, _requestId: string, _optionId: string) => {}),
    PanelSetConfigOption: vi.fn(async (_configId: string, _value: string) => {}),
    PanelSetConfigOptionFor: vi.fn(async (_panelId: string, _configId: string, _value: string) => {}),
    PanelSetModel: vi.fn(async (_modelId: string) => {}),
    PanelSetModelFor: vi.fn(async (_panelId: string, _modelId: string) => {}),
    PanelCloseFor: vi.fn(async (_panelId: string) => {}),
}));

vi.mock("@/app/store/services", () => ({ AgentService: mocks }));
vi.mock("@/app/store/wps", () => ({
    waveEventSubscribeSingle: () => () => {},
}));
vi.mock("@/util/fetchutil", () => ({
    fetch: vi.fn(),
}));

import { AICommandsBar } from "./aicommands";
import { AIModeDropdown } from "./aimode";
import { AIPanelHeader } from "./aipanelheader";
import { AcpPanelProvider } from "./acp-panel-context";
import { AcpPanelChat, useAcpChat } from "./useacpchat";
import { WaveAIModel } from "./waveai-model";

const COMMANDS: AcpAvailableCommand[] = [
    { name: "help", description: "Show help", hint: "[topic]" },
    { name: "model", description: "Choose a model" },
];

function CommandsFromChat({ panelId }: { panelId: string }) {
    const { availableCommands } = useAcpChat({ panelId });
    return <AICommandsBar commands={availableCommands} />;
}

describe("AICommandsBar", () => {
    it("renders advertised commands with their input hints", () => {
        const markup = renderToStaticMarkup(<AICommandsBar commands={COMMANDS} />);

        expect(markup).toContain("Commands (2)");
        expect(markup).toContain("/help");
        expect(markup).toContain("[topic]");
        expect(markup).toContain("/model");
        expect(markup).toContain('data-command="help"');
        expect(markup).toContain('title="Show help"');
    });

    it("renders nothing before commands are advertised", () => {
        expect(renderToStaticMarkup(<AICommandsBar commands={[]} />)).toBe("");
    });

    it("renders commands stored in the panel config", async () => {
        AcpPanelChat.resetInstance();
        mocks.PanelAgents.mockResolvedValue([]);
        mocks.PanelConfigFor.mockResolvedValue({
            blockid: "",
            sessionid: "panel-session",
            configoptions: [],
            availablecommands: [
                { name: "help", description: "Show help", input: { hint: "[topic]" } },
                { name: "model", description: "Choose a model" },
            ],
        });
        const chat = AcpPanelChat.getInstance("panel-a");
        await chat.init();

        const markup = renderToStaticMarkup(
            <AcpPanelProvider panelId="panel-a">
                <CommandsFromChat panelId="panel-a" />
            </AcpPanelProvider>
        );

        expect(markup).toContain("Commands (2)");
        expect(markup).toContain("/help");
        expect(markup).toContain("[topic]");
        expect(markup).toContain("/model");
    });
});

describe("AIModeDropdown agent selector", () => {
    beforeEach(() => {
        vi.stubGlobal("window", {
            addEventListener: () => {},
            removeEventListener: () => {},
            innerWidth: 1024,
        });
        mocks.PanelAgents.mockResolvedValue([
            { id: "zetacode", name: "Zeta Code", acpCommand: ["zetacode", "acp"] },
            { id: "codex", name: "Codex", acpCommand: ["codex-acp"], tier: "first-class-acp" },
        ]);
        mocks.PanelConfigFor.mockResolvedValue({
            blockid: "",
            sessionid: "panel-session",
            configoptions: [],
        });
    });

    afterEach(() => {
        WaveAIModel.resetInstance();
        AcpPanelChat.resetInstance();
        vi.unstubAllGlobals();
    });

    it("shows the selected agent from the panel catalog", async () => {
        AcpPanelChat.resetInstance();
        const chat = AcpPanelChat.getInstance("panel-a");
        await chat.init();

        const markup = renderToStaticMarkup(
            <AcpPanelProvider panelId="panel-a">
                <AIModeDropdown />
            </AcpPanelProvider>
        );

        expect(markup).toContain("Zeta Code");
        expect(markup).toContain('title="Agent: Zeta Code"');
    });

    it("renders the visible close control wired to the panel close action", async () => {
        AcpPanelChat.resetInstance();
        const chat = AcpPanelChat.getInstance("panel-a");
        await chat.init();

        const markup = renderToStaticMarkup(
            <AcpPanelProvider panelId="panel-a">
                <AIPanelHeader />
            </AcpPanelProvider>
        );

        expect(markup).toContain('aria-label="Close"');
        expect(markup).toContain("fa-xmark");
        expect(markup).toContain('title="Hide Zeta Assistant"');
    });
});
