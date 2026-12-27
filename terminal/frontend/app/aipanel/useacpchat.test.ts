// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getLocale, setLocale } from "../../i18n";
import { EMPTY_ACP_PANEL_CONFIG } from "./acp-panel-config";

const mocks = vi.hoisted(() => ({
    PanelAgents: vi.fn(async (): Promise<unknown[]> => []),
    PanelStart: vi.fn(async (_cwd: string) => {}),
    PanelStartFor: vi.fn(async (_panelId: string, _agentId: string, _cwd: string) => {}),
    PanelStartAgent: vi.fn(async (_panelId: string, _agentId: string, _cwd: string) => {}),
    PanelPrompt: vi.fn(async (_text: string) => {}),
    PanelPromptFor: vi.fn(async (_panelId: string, _text: string) => {}),
    PanelCancel: vi.fn(async () => {}),
    PanelCancelFor: vi.fn(async (_panelId: string) => {}),
    PanelConfig: vi.fn(
        async (..._args: unknown[]): Promise<Record<string, unknown>> => ({
            blockid: "",
            sessionid: "",
            configoptions: [] as unknown[],
        })
    ),
    PanelConfigFor: vi.fn(
        async (_panelId: string): Promise<Record<string, unknown>> => ({
            blockid: "",
            sessionid: "",
            configoptions: [] as unknown[],
        })
    ),
    PanelSetConfigOption: vi.fn(async (_configId: string, _value: string) => {}),
    PanelSetConfigOptionFor: vi.fn(async (_panelId: string, _configId: string, _value: string) => {}),
    PanelSetModel: vi.fn(async (_modelId: string) => {}),
    PanelSetModelFor: vi.fn(async (_panelId: string, _modelId: string) => {}),
    PanelListSessions: vi.fn(async (): Promise<Record<string, unknown>> => ({ sessions: [] as unknown[], nextCursor: "" })),
    PanelListSessionsFor: vi.fn(
        async (_panelId: string): Promise<Record<string, unknown>> => ({ sessions: [] as unknown[], nextCursor: "" })
    ),
    PanelLoadSession: vi.fn(
        async (_sessionId: string): Promise<Record<string, unknown>> => ({
            sessionid: "",
            configoptions: [] as unknown[],
            updates: [] as unknown[],
        })
    ),
    PanelLoadSessionFor: vi.fn(
        async (_panelId: string, _sessionId: string): Promise<Record<string, unknown>> => ({
            sessionid: "",
            configoptions: [] as unknown[],
            updates: [] as unknown[],
        })
    ),
    PanelPendingPermissions: vi.fn(async () => [] as unknown[]),
    PanelPendingPermissionsFor: vi.fn(async (_panelId: string) => [] as unknown[]),
    PanelRespondPermission: vi.fn(async (_requestId: string, _optionId: string) => {}),
    PanelRespondPermissionFor: vi.fn(async (_panelId: string, _requestId: string, _optionId: string) => {}),
    PanelCloseFor: vi.fn(async (_panelId: string) => {}),
    PanelStatusFor: vi.fn(async (_panelId: string) => ({ blockid: "", status: "idle", version: 0 })),
}));

const handlers = vi.hoisted(() => new Map<string, Set<(event: { data?: unknown }) => void>>());

vi.mock("@/app/store/services", () => ({ AgentService: mocks }));
vi.mock("@/app/store/wps", () => ({
    waveEventSubscribeSingle: ({
        eventType,
        scope,
        handler,
    }: {
        eventType: string;
        scope?: string;
        handler: (event: { data?: unknown }) => void;
    }) => {
        const key = `${scope ?? ""}|${eventType}`;
        let set = handlers.get(key);
        if (!set) {
            set = new Set();
            handlers.set(key, set);
        }
        set.add(handler);
        return () => {
            set.delete(handler);
            if (set.size === 0) {
                handlers.delete(key);
            }
        };
    },
}));

import { AcpPanelChat } from "./useacpchat";

function emit(eventType: string, data?: unknown, scope = "agent:panel"): void {
    const subs = handlers.get(`${scope}|${eventType}`);
    if (!subs) {
        return;
    }
    for (const handler of [...subs]) {
        handler({ data });
    }
}

const CONFIG_OPTIONS = [
    {
        id: "model",
        name: "Model",
        category: "model",
        type: "select",
        currentValue: "fake/basic",
        options: [
            { value: "fake/basic", name: "Fake Basic" },
            { value: "fake/advanced", name: "Fake Advanced" },
        ],
    },
    {
        id: "thinking",
        name: "Thinking",
        category: "thought_level",
        type: "select",
        currentValue: "off",
        options: [
            { value: "off", name: "Off" },
            { value: "high", name: "High" },
        ],
    },
];

const PERMISSION_REQUEST = {
    requestid: "req-1",
    sessionid: "panel-session",
    toolcall: { toolCallId: "tool-1", title: "Run command", name: "bash", kind: "execute" },
    options: [
        { optionId: "allow_once", name: "Allow", kind: "allow_once" },
        { optionId: "reject_once", name: "Reject", kind: "reject_once" },
    ],
};

async function beginChat(panelId?: string): Promise<AcpPanelChat> {
    AcpPanelChat.resetInstance();
    const chat = AcpPanelChat.getInstance(panelId);
    await chat.init();
    return chat;
}

describe("AcpPanelChat panel state", () => {
    afterEach(() => setLocale("en"));

    beforeEach(() => {
        handlers.clear();
        for (const mock of Object.values(mocks)) {
            mock.mockClear();
        }
        mocks.PanelAgents.mockResolvedValue([]);
        mocks.PanelConfig.mockResolvedValue({
            blockid: "",
            sessionid: "panel-session",
            configoptions: CONFIG_OPTIONS,
        });
        mocks.PanelConfigFor.mockResolvedValue({
            blockid: "",
            sessionid: "panel-session",
            configoptions: CONFIG_OPTIONS,
        });
        mocks.PanelListSessions.mockResolvedValue({ sessions: [], nextCursor: "" });
        mocks.PanelListSessionsFor.mockResolvedValue({ sessions: [], nextCursor: "" });
        mocks.PanelLoadSession.mockResolvedValue({
            sessionid: "panel-session",
            configoptions: CONFIG_OPTIONS,
            updates: [],
        });
        mocks.PanelLoadSessionFor.mockResolvedValue({
            sessionid: "panel-session",
            configoptions: CONFIG_OPTIONS,
            updates: [],
        });
        mocks.PanelPendingPermissions.mockResolvedValue([]);
        mocks.PanelPendingPermissionsFor.mockResolvedValue([]);
    });

    it("loads model and thinking state from PanelConfig", async () => {
        const chat = await beginChat();

        expect(chat.getConfigReady()).toBe(true);
        expect(chat.getConfig().sessionId).toBe("panel-session");
        expect(chat.getConfig().model?.currentValue).toBe("fake/basic");
        expect(chat.getConfig().thinking?.currentValue).toBe("off");
    });

    it("keeps legacy singleton RPCs and event scope when no panelId is given", async () => {
        const chat = await beginChat();

        expect(chat.getPanelId()).toBe("default");
        expect(mocks.PanelStart).toHaveBeenCalledWith("");
        expect(mocks.PanelStartFor).not.toHaveBeenCalled();
        expect(mocks.PanelConfig).toHaveBeenCalledTimes(1);
        expect(mocks.PanelPendingPermissions).toHaveBeenCalledTimes(1);
        expect(handlers.has("agent:panel|agent:config")).toBe(true);
        expect(handlers.has("agent:panel|agent:status")).toBe(true);

        await chat.setModel("fake/advanced");
        await chat.setThinking("high");
        await chat.listSessions();
        await chat.switchSession("older-session");
        await chat.sendMessage({ parts: [{ type: "text", text: "hello" }] });
        chat.stop();

        expect(mocks.PanelSetModel).toHaveBeenCalledWith("fake/advanced");
        expect(mocks.PanelSetConfigOption).toHaveBeenCalledWith("thinking", "high");
        expect(mocks.PanelListSessions).toHaveBeenCalledTimes(1);
        expect(mocks.PanelLoadSession).toHaveBeenCalledWith("older-session");
        expect(mocks.PanelPrompt).toHaveBeenCalledWith("hello");
        expect(mocks.PanelCancel).toHaveBeenCalledTimes(1);
        expect(mocks.PanelSetModelFor).not.toHaveBeenCalled();
        expect(mocks.PanelSetConfigOptionFor).not.toHaveBeenCalled();
        expect(mocks.PanelListSessionsFor).not.toHaveBeenCalled();
        expect(mocks.PanelLoadSessionFor).not.toHaveBeenCalled();
        expect(mocks.PanelPromptFor).not.toHaveBeenCalled();
        expect(mocks.PanelCancelFor).not.toHaveBeenCalled();
    });

    it("uses per-panel RPCs and the per-panel event scope for non-default panels", async () => {
        const chat = await beginChat("panel-a");

        expect(chat.getPanelId()).toBe("panel-a");
        expect(mocks.PanelStartFor).toHaveBeenCalledWith("panel-a", "zetacode", "");
        expect(mocks.PanelStart).not.toHaveBeenCalled();
        expect(mocks.PanelConfigFor).toHaveBeenCalledWith("panel-a");
        expect(mocks.PanelPendingPermissionsFor).toHaveBeenCalledWith("panel-a");
        expect(handlers.has("agent:panel:panel-a|agent:config")).toBe(true);
        expect(handlers.has("agent:panel:panel-a|agent:status")).toBe(true);
        expect(handlers.has("agent:panel|agent:status")).toBe(false);

        await chat.setModel("fake/advanced");
        await chat.setThinking("high");
        expect(mocks.PanelSetModelFor).toHaveBeenCalledWith("panel-a", "fake/advanced");
        expect(mocks.PanelSetConfigOptionFor).toHaveBeenCalledWith("panel-a", "thinking", "high");

        mocks.PanelListSessionsFor.mockResolvedValue({
            sessions: [{ sessionId: "older-session", title: "Older Chat" }],
            nextCursor: "",
        });
        const sessions = await chat.listSessions();
        expect(mocks.PanelListSessionsFor).toHaveBeenCalledWith("panel-a");
        expect(sessions.map((session) => session.sessionId)).toEqual(["older-session"]);

        await chat.switchSession("older-session");
        expect(mocks.PanelLoadSessionFor).toHaveBeenCalledWith("panel-a", "older-session");

        await chat.sendMessage({ parts: [{ type: "text", text: "hello" }] });
        expect(mocks.PanelPromptFor).toHaveBeenCalledWith("panel-a", "hello");

        chat.stop();
        expect(mocks.PanelCancelFor).toHaveBeenCalledWith("panel-a");

        emit("agent:permission", PERMISSION_REQUEST, "agent:panel:panel-a");
        expect(chat.respondToToolApproval("tool-1", "user-approved")).toBe(true);
        expect(mocks.PanelRespondPermissionFor).toHaveBeenCalledWith("panel-a", "req-1", "allow_once");

        expect(mocks.PanelSetModel).not.toHaveBeenCalled();
        expect(mocks.PanelSetConfigOption).not.toHaveBeenCalled();
        expect(mocks.PanelListSessions).not.toHaveBeenCalled();
        expect(mocks.PanelLoadSession).not.toHaveBeenCalled();
        expect(mocks.PanelPrompt).not.toHaveBeenCalled();
        expect(mocks.PanelCancel).not.toHaveBeenCalled();
        expect(mocks.PanelRespondPermission).not.toHaveBeenCalled();
    });

    it("applies agent:config snapshots pushed after setup", async () => {
        const chat = await beginChat();

        emit("agent:config", {
            sessionid: "panel-session",
            configoptions: [
                {
                    id: "thinking",
                    name: "Thinking",
                    category: "thought_level",
                    type: "select",
                    currentValue: "high",
                    options: [
                        { value: "off", name: "Off" },
                        { value: "high", name: "High" },
                    ],
                },
            ],
        });

        expect(chat.getConfig().thinking?.currentValue).toBe("high");
        expect(chat.getConfig().model).toBeNull();
    });

    it("follows the agent language config without a terminal restart", async () => {
        const chat = await beginChat();

        emit("agent:config", {
            sessionid: "panel-session",
            configoptions: [
                {
                    id: "language",
                    name: "Language",
                    category: "language",
                    type: "select",
                    currentValue: "zh",
                    options: [
                        { value: "en", name: "English" },
                        { value: "zh", name: "中文" },
                    ],
                },
            ],
        });

        expect(chat.getConfig().language?.currentValue).toBe("zh");
        expect(getLocale()).toBe("zh-CN");

        emit("agent:config", {
            sessionid: "panel-session",
            configoptions: [
                {
                    id: "language",
                    name: "Language",
                    category: "language",
                    type: "select",
                    currentValue: "fr",
                    options: [{ value: "fr", name: "Français" }],
                },
            ],
        });
        expect(getLocale()).toBe("zh-CN");
    });

    it("loads available commands from config snapshots and refreshes them from events", async () => {
        mocks.PanelConfigFor.mockResolvedValue({
            blockid: "",
            sessionid: "panel-session",
            configoptions: CONFIG_OPTIONS,
            availablecommands: [
                { name: "help", description: "Show help", input: { hint: "[topic]" } },
                { name: "model", description: "Choose a model" },
            ],
        });
        const chat = await beginChat("panel-a");

        expect(chat.getAvailableCommands()).toEqual([
            { name: "help", description: "Show help", hint: "[topic]" },
            { name: "model", description: "Choose a model" },
        ]);
        expect(chat.getConfig().availableCommands.map((command) => command.name)).toEqual(["help", "model"]);

        emit(
            "agent:config",
            {
                sessionid: "panel-session",
                configoptions: CONFIG_OPTIONS,
                availablecommands: [{ name: "reload", description: "Reload plugins" }],
            },
            "agent:panel:panel-a"
        );
        expect(chat.getAvailableCommands().map((command) => command.name)).toEqual(["reload"]);

        emit(
            "agent:update",
            {
                update: {
                    sessionUpdate: "available_commands_update",
                    availableCommands: [{ name: "fresh", description: "Fresh command", input: { hint: "args" } }],
                },
            },
            "agent:panel:panel-a"
        );
        expect(chat.getAvailableCommands()).toEqual([
            { name: "fresh", description: "Fresh command", hint: "args" },
        ]);
    });

    it("loads the agent catalog and starts the selected agent for a panel", async () => {
        mocks.PanelAgents.mockResolvedValue([
            { id: "zetacode", name: "Zeta Code", acpCommand: ["zetacode", "acp"] },
            { id: "codex", name: "Codex", acpCommand: ["codex-acp"], tier: "first-class-acp" },
        ]);
        const chat = await beginChat("panel-a");

        expect(chat.getAgents().map((agent) => agent.id)).toEqual(["zetacode", "codex"]);
        expect(chat.getSelectedAgentId()).toBe("zetacode");
        expect(mocks.PanelStartFor).toHaveBeenCalledWith("panel-a", "zetacode", "");

        mocks.PanelStartFor.mockClear();
        mocks.PanelConfigFor.mockClear();
        await chat.selectAgent("codex");

        expect(chat.getSelectedAgentId()).toBe("codex");
        expect(mocks.PanelStartFor).toHaveBeenCalledWith("panel-a", "codex", "");
        expect(mocks.PanelConfigFor).toHaveBeenCalledWith("panel-a");
    });

    it("falls back to the first catalog agent when the default is missing", async () => {
        mocks.PanelAgents.mockResolvedValue([{ id: "codex", name: "Codex", acpCommand: ["codex-acp"] }]);
        const chat = await beginChat("panel-b");

        expect(chat.getSelectedAgentId()).toBe("codex");
        expect(mocks.PanelStartFor).toHaveBeenCalledWith("panel-b", "codex", "");
    });

    it("starts the selected agent on the legacy default panel through PanelStartFor", async () => {
        mocks.PanelAgents.mockResolvedValue([
            { id: "zetacode", name: "Zeta Code", acpCommand: ["zetacode", "acp"] },
            { id: "codex", name: "Codex", acpCommand: ["codex-acp"] },
        ]);
        const chat = await beginChat();
        expect(mocks.PanelStart).toHaveBeenCalledWith("");

        mocks.PanelStart.mockClear();
        mocks.PanelStartFor.mockClear();
        await chat.selectAgent("codex");

        expect(mocks.PanelStartFor).toHaveBeenCalledWith("default", "codex", "");
        expect(mocks.PanelStart).not.toHaveBeenCalled();
    });

    it("isolates transcript, status, config, and permissions across panel instances", async () => {
        mocks.PanelAgents.mockResolvedValue([
            { id: "zetacode", name: "Zeta Code", acpCommand: ["zetacode", "acp"] },
            { id: "codex", name: "Codex", acpCommand: ["codex-acp"] },
        ]);
        mocks.PanelConfigFor.mockImplementation(async (panelId: string) =>
            panelId === "panel-a"
                ? {
                      blockid: "",
                      sessionid: "session-a",
                      configoptions: CONFIG_OPTIONS,
                      availablecommands: [{ name: "a-cmd", description: "A command" }],
                  }
                : {
                      blockid: "",
                      sessionid: "session-b",
                      configoptions: CONFIG_OPTIONS,
                      availablecommands: [{ name: "b-cmd", description: "B command" }],
                  }
        );
        AcpPanelChat.resetInstance();
        const panelA = AcpPanelChat.getInstance("panel-a");
        const panelB = AcpPanelChat.getInstance("panel-b");
        expect(panelA).not.toBe(panelB);
        await Promise.all([panelA.init(), panelB.init()]);

        expect(panelA.getConfig().sessionId).toBe("session-a");
        expect(panelB.getConfig().sessionId).toBe("session-b");
        expect(panelA.getAvailableCommands().map((command) => command.name)).toEqual(["a-cmd"]);
        expect(panelB.getAvailableCommands().map((command) => command.name)).toEqual(["b-cmd"]);

        await panelA.sendMessage({ parts: [{ type: "text", text: "hello a" }] });
        expect(panelA.getMessages()).toHaveLength(2);
        expect(panelB.getMessages()).toHaveLength(0);
        expect(mocks.PanelPromptFor).toHaveBeenCalledWith("panel-a", "hello a");
        expect(mocks.PanelPromptFor).not.toHaveBeenCalledWith("panel-b", expect.anything());

        emit(
            "agent:config",
            {
                sessionid: "session-b",
                configoptions: CONFIG_OPTIONS,
                availablecommands: [{ name: "b-new", description: "B updated" }],
            },
            "agent:panel:panel-b"
        );
        expect(panelA.getAvailableCommands().map((command) => command.name)).toEqual(["a-cmd"]);
        expect(panelB.getAvailableCommands().map((command) => command.name)).toEqual(["b-new"]);

        emit("agent:permission", PERMISSION_REQUEST, "agent:panel:panel-a");
        expect(panelA.getStatus()).toBe("streaming");
        expect(panelB.getStatus()).toBe("ready");
        expect(panelA.respondToToolApproval("tool-1", "user-denied")).toBe(true);
        expect(panelB.respondToToolApproval("tool-1", "user-denied")).toBe(false);
        expect(mocks.PanelRespondPermissionFor).toHaveBeenCalledWith("panel-a", "req-1", "reject_once");

        await panelA.close();
        expect(mocks.PanelCloseFor).toHaveBeenCalledWith("panel-a");
        expect(panelA.getMessages()).toHaveLength(0);
        expect(panelB.getConfig().sessionId).toBe("session-b");
    });

    it("closes the panel session through PanelCloseFor and resets local state", async () => {
        const chat = await beginChat("panel-a");
        expect(handlers.has("agent:panel:panel-a|agent:status")).toBe(true);

        await chat.close();

        expect(mocks.PanelCloseFor).toHaveBeenCalledTimes(1);
        expect(mocks.PanelCloseFor).toHaveBeenCalledWith("panel-a");
        expect(chat.getConfig()).toEqual(EMPTY_ACP_PANEL_CONFIG);
        expect(chat.getConfigReady()).toBe(false);
        expect(chat.getMessages()).toEqual([]);
        expect(chat.getStatus()).toBe("ready");
        expect(handlers.has("agent:panel:panel-a|agent:status")).toBe(false);

        mocks.PanelStartFor.mockClear();
        await chat.init();
        expect(mocks.PanelStartFor).toHaveBeenCalledWith("panel-a", "zetacode", "");
    });

    it("serializes effort changes through PanelSetConfigOption", async () => {
        const chat = await beginChat();

        await chat.setThinking("high");

        expect(mocks.PanelSetConfigOption).toHaveBeenCalledTimes(1);
        expect(mocks.PanelSetConfigOption).toHaveBeenCalledWith("thinking", "high");
    });

    it("serializes model changes through PanelSetModel", async () => {
        const chat = await beginChat();

        await chat.setModel("fake/advanced");

        expect(mocks.PanelSetModel).toHaveBeenCalledTimes(1);
        expect(mocks.PanelSetModel).toHaveBeenCalledWith("fake/advanced");
    });

    it("queues a prompt while a turn is active and dispatches it on idle", async () => {
        const chat = await beginChat();

        await chat.sendMessage({ parts: [{ type: "text", text: "first" }] });
        await chat.sendMessage({ parts: [{ type: "text", text: "second" }] });

        expect(mocks.PanelPrompt).toHaveBeenCalledTimes(1);
        expect(mocks.PanelPrompt).toHaveBeenNthCalledWith(1, "first");
        expect(chat.getQueuedPrompts().map((prompt) => prompt.text)).toEqual(["second"]);

        emit("agent:status", { status: "idle" });
        await vi.waitFor(() => expect(mocks.PanelPrompt).toHaveBeenCalledTimes(2));
        expect(mocks.PanelPrompt).toHaveBeenNthCalledWith(2, "second");
        expect(chat.getQueuedPrompts()).toHaveLength(0);
    });

    it("keeps queued prompts visible and lets the user remove one", async () => {
        const chat = await beginChat();

        await chat.sendMessage({ parts: [{ type: "text", text: "first" }] });
        await chat.sendMessage({ parts: [{ type: "text", text: "second" }] });
        chat.removeQueuedPrompt(chat.getQueuedPrompts()[0].id);

        expect(chat.getQueuedPrompts()).toHaveLength(0);
        expect(mocks.PanelPrompt).toHaveBeenCalledTimes(1);
    });

    it("clears the queue when the user stops the turn", async () => {
        const chat = await beginChat();

        await chat.sendMessage({ parts: [{ type: "text", text: "first" }] });
        await chat.sendMessage({ parts: [{ type: "text", text: "second" }] });
        chat.stop();

        expect(chat.getQueuedPrompts()).toHaveLength(0);
        expect(mocks.PanelCancel).toHaveBeenCalledTimes(1);
        expect(mocks.PanelPrompt).toHaveBeenCalledTimes(1);
    });

    it("lists and stores sessions for the picker", async () => {
        mocks.PanelListSessions.mockResolvedValue({
            sessions: [
                { sessionId: "older-session", title: "Older Chat", _meta: { messageCount: 4 } },
                { sessionId: "panel-session", title: "Current Chat" },
            ],
            nextCursor: "",
        });
        const chat = await beginChat();

        const sessions = await chat.listSessions();

        expect(sessions.map((session) => session.sessionId)).toEqual(["older-session", "panel-session"]);
        expect(chat.getSessions()).toEqual(sessions);
        expect(chat.getSessionsLoading()).toBe(false);
    });

    it("switches sessions with the replayed transcript and loaded config", async () => {
        mocks.PanelLoadSession.mockResolvedValue({
            sessionid: "older-session",
            configoptions: [
                {
                    id: "model",
                    name: "Model",
                    category: "model",
                    type: "select",
                    currentValue: "fake/advanced",
                    options: [{ value: "fake/advanced", name: "Fake Advanced" }],
                },
                {
                    id: "thinking",
                    name: "Thinking",
                    category: "thought_level",
                    type: "select",
                    currentValue: "high",
                    options: [{ value: "high", name: "High" }],
                },
            ],
            updates: [
                {
                    sessionUpdate: "user_message_chunk",
                    messageId: "user-1",
                    content: { type: "text", text: "old question" },
                },
                {
                    sessionUpdate: "agent_message_chunk",
                    messageId: "assistant-1",
                    content: { type: "text", text: "old answer" },
                },
            ],
        });
        const chat = await beginChat();

        await chat.switchSession("older-session");

        expect(mocks.PanelLoadSession).toHaveBeenCalledWith("older-session");
        expect(chat.getMessages().map((message) => message.role)).toEqual(["user", "assistant"]);
        expect(chat.getConfig().sessionId).toBe("older-session");
        expect(chat.getConfig().model?.currentValue).toBe("fake/advanced");
        expect(chat.getConfig().thinking?.currentValue).toBe("high");
        expect(chat.getStatus()).toBe("ready");
        expect(chat.getSwitchingSessionId()).toBeNull();
    });

    it("reloads the current session transcript through load", async () => {
        mocks.PanelLoadSession.mockResolvedValue({
            sessionid: "panel-session",
            configoptions: CONFIG_OPTIONS,
            updates: [
                {
                    sessionUpdate: "user_message_chunk",
                    messageId: "user-1",
                    content: { type: "text", text: "restored question" },
                },
            ],
        });
        const chat = await beginChat();

        await chat.switchSession("panel-session");

        expect(mocks.PanelLoadSession).toHaveBeenCalledWith("panel-session");
        expect(chat.getMessages()).toHaveLength(1);
        expect(chat.getConfig().sessionId).toBe("panel-session");
    });

    it("keeps the panel state when a session cannot be loaded", async () => {
        mocks.PanelLoadSession.mockRejectedValue(new Error("ACP session not found: gone"));
        const chat = await beginChat();
        const previousMessages = chat.getMessages();
        const previousConfig = chat.getConfig();

        await expect(chat.switchSession("gone")).rejects.toThrow("ACP session not found");

        expect(chat.getMessages()).toBe(previousMessages);
        expect(chat.getConfig()).toBe(previousConfig);
        expect(chat.getStatus()).toBe("ready");
        expect(chat.getSessionError()?.message).toContain("ACP session not found");
        expect(chat.getSwitchingSessionId()).toBeNull();
    });

    it("refuses to switch sessions while a response is active", async () => {
        const chat = await beginChat();
        await chat.sendMessage({ parts: [{ type: "text", text: "first" }] });
        await chat.sendMessage({ parts: [{ type: "text", text: "second" }] });

        await expect(chat.switchSession("older-session")).rejects.toThrow("Stop the current response");
        expect(mocks.PanelLoadSession).not.toHaveBeenCalled();
        expect(chat.getQueuedPrompts().map((prompt) => prompt.text)).toEqual(["second"]);
    });
});
