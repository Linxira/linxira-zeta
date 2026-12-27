// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

import { AgentService, type AgentCatalogEntry } from "@/app/store/services";
import { waveEventSubscribeSingle } from "@/app/store/wps";
import type { ChatStatus } from "ai";
import { useEffect, useSyncExternalStore } from "react";
import { syncLocaleFromAgentLanguage, t } from "../../i18n";
import {
    type UseChatSendMessageType,
    type UseChatSetMessagesType,
    type WaveUIMessage,
    type WaveUIMessagePart,
} from "./aitypes";
import {
    ACP_CONFIG_THINKING,
    EMPTY_ACP_PANEL_CONFIG,
    mergeAcpPanelConfig,
    parseAcpAvailableCommands,
    type AcpAvailableCommand,
    type AcpPanelConfig,
} from "./acp-panel-config";
import { replayAcpSessionUpdates } from "./acp-panel-replay";
import { parseAcpSessionList, type AcpSessionInfo } from "./acp-panel-sessions";

// Keep in sync with agentservice.PanelEventScope. Non-default panels use
// `agent:panel:<panelId>` (agentservice.panelForID).
const PanelEventScope = "agent:panel";
export const DEFAULT_ACP_PANEL_ID = "default";
export const DEFAULT_ACP_AGENT_ID = "zetacode";

// The legacy singleton panel is addressed by an empty panel id or "default".
export function normalizeAcpPanelId(panelId?: string): string {
    const trimmed = panelId?.trim();
    if (!trimmed || trimmed === DEFAULT_ACP_PANEL_ID) {
        return DEFAULT_ACP_PANEL_ID;
    }
    return trimmed;
}

export type AcpQueuedPrompt = {
    id: string;
    text: string;
    parts: WaveUIMessagePart[];
};

type AcpSessionUpdate = {
    sessionUpdate?: string;
    content?: unknown;
    toolCallId?: string;
    title?: string;
    name?: string;
    kind?: string;
    status?: string;
    availableCommands?: unknown;
};

type AcpToolState = {
    toolCallId: string;
    title: string;
    name: string;
    kind: string;
    status: string;
    approval?: "needs-approval" | "user-approved" | "user-denied";
};

type PendingPermission = {
    requestId: string;
    options: PermissionOption[];
};

type AcpTurn = {
    assistantId: string;
    text: string;
    reasoning: string;
    tools: Map<string, AcpToolState>;
    promptSent: boolean;
    lastStatus: string;
};

function readTextContent(value: unknown): string {
    if (value == null || typeof value !== "object") {
        return "";
    }
    const record = value as { type?: unknown; text?: unknown };
    if (record.type !== "text" || typeof record.text !== "string") {
        return "";
    }
    return record.text;
}

function isWaveMessagePart(value: unknown): value is WaveUIMessagePart {
    if (value == null || typeof value !== "object") {
        return false;
    }
    const record = value as { type?: unknown };
    return typeof record.type === "string";
}

function toError(value: unknown): Error {
    if (value instanceof Error) {
        return value;
    }
    return new Error(String(value));
}

function toolStatus(value: string | undefined): "pending" | "error" | "completed" {
    if (value === "completed") {
        return "completed";
    }
    if (value === "failed" || value === "error") {
        return "error";
    }
    return "pending";
}

function pickPermissionOption(options: PermissionOption[], prefix: "allow" | "reject"): string {
    const exact = prefix === "allow" ? "allow_once" : "reject_once";
    const fallback = prefix === "allow" ? "allow_always" : "reject_always";
    const matching = options.find((option) => option.kind === exact);
    if (matching) {
        return matching.optionId;
    }
    const fallbackMatch = options.find((option) => option.kind === fallback);
    if (fallbackMatch) {
        return fallbackMatch.optionId;
    }
    const anyMatch = options.find((option) => option.kind?.startsWith(prefix));
    if (anyMatch) {
        return anyMatch.optionId;
    }
    return prefix === "reject" ? "" : (options[0]?.optionId ?? "");
}

// Keep queue labels readable when the prompt is only attached files.
function promptLabel(parts: WaveUIMessagePart[]): string {
    const text = parts
        .filter((part) => part.type === "text")
        .map((part) => part.text ?? "")
        .join("\n\n")
        .trim();
    if (text) {
        return text;
    }
    return parts
        .filter((part): part is WaveUIMessagePart & { type: "data-userfile" } => part.type === "data-userfile")
        .map((part) => part.data?.filename ?? "file")
        .join(", ");
}

export class AcpPanelChat {
    private static instances = new Map<string, AcpPanelChat>();

    readonly panelId: string;
    private messages: WaveUIMessage[] = [];
    private status: ChatStatus = "ready";
    private error: Error | null = null;
    private config: AcpPanelConfig = EMPTY_ACP_PANEL_CONFIG;
    private configReady = false;
    private queuedPrompts: AcpQueuedPrompt[] = [];
    private sessions: AcpSessionInfo[] = [];
    private sessionsLoading = false;
    private sessionError: Error | null = null;
    private switchingSessionId: string | null = null;
    private agents: AgentCatalogEntry[] = [];
    private agentsLoading = false;
    private agentsError: Error | null = null;
    private selectedAgentId = DEFAULT_ACP_AGENT_ID;
    private agentSelectionDirty = false;
    private listeners = new Set<() => void>();
    private unsubs: (() => void)[] = [];
    private subscribed = false;
    private startPromise: Promise<void> | null = null;
    private turn: AcpTurn | null = null;
    private pendingPermissions = new Map<string, PendingPermission>();

    private constructor(panelId: string) {
        this.panelId = panelId;
    }

    static getInstance(panelId?: string): AcpPanelChat {
        const id = normalizeAcpPanelId(panelId);
        let instance = AcpPanelChat.instances.get(id);
        if (!instance) {
            instance = new AcpPanelChat(id);
            AcpPanelChat.instances.set(id, instance);
        }
        return instance;
    }

    static resetInstance(panelId?: string): void {
        if (panelId === undefined) {
            for (const instance of AcpPanelChat.instances.values()) {
                instance.dispose();
            }
            AcpPanelChat.instances.clear();
            return;
        }
        const id = normalizeAcpPanelId(panelId);
        const instance = AcpPanelChat.instances.get(id);
        if (instance) {
            instance.dispose();
            AcpPanelChat.instances.delete(id);
        }
    }

    private get isLegacyPanel(): boolean {
        return this.panelId === DEFAULT_ACP_PANEL_ID;
    }

    private eventScope(): string {
        return this.isLegacyPanel ? PanelEventScope : `${PanelEventScope}:${this.panelId}`;
    }

    subscribe = (listener: () => void): (() => void) => {
        this.listeners.add(listener);
        return () => {
            this.listeners.delete(listener);
        };
    };

    getPanelId = (): string => this.panelId;

    getMessages = (): WaveUIMessage[] => this.messages;

    getStatus = (): ChatStatus => this.status;

    getError = (): Error | null => this.error;

    getConfig = (): AcpPanelConfig => this.config;

    getConfigReady = (): boolean => this.configReady;

    getAvailableCommands = (): AcpAvailableCommand[] => this.config.availableCommands;

    getQueuedPrompts = (): AcpQueuedPrompt[] => this.queuedPrompts;

    getSessions = (): AcpSessionInfo[] => this.sessions;

    getSessionsLoading = (): boolean => this.sessionsLoading;

    getSessionError = (): Error | null => this.sessionError;

    getSwitchingSessionId = (): string | null => this.switchingSessionId;

    getAgents = (): AgentCatalogEntry[] => this.agents;

    getAgentsLoading = (): boolean => this.agentsLoading;

    getAgentsError = (): Error | null => this.agentsError;

    getSelectedAgentId = (): string => this.selectedAgentId;

    init(): Promise<void> {
        this.subscribeEvents();
        return this.loadAgents()
            .then(() => this.ensureStarted())
            .then(async () => {
                await Promise.all([this.loadConfig(), this.loadPendingPermissions()]);
            })
            .catch((err) => {
                this.setError(toError(err));
                throw err;
            });
    }

    loadAgents = async (): Promise<AgentCatalogEntry[]> => {
        this.agentsLoading = true;
        this.agentsError = null;
        this.emit();
        try {
            const list = await AgentService.PanelAgents();
            this.agents = Array.isArray(list) ? list : [];
            const hasSelected = this.agents.some((agent) => agent.id === this.selectedAgentId);
            if (!hasSelected && this.agents.length > 0) {
                const fallback = this.agents.find((agent) => agent.id === DEFAULT_ACP_AGENT_ID) ?? this.agents[0];
                if (fallback?.id && fallback.id !== this.selectedAgentId) {
                    this.selectedAgentId = fallback.id;
                    this.agentSelectionDirty = true;
                }
            }
            return this.agents;
        } catch (err) {
            this.agentsError = toError(err);
            return this.agents;
        } finally {
            this.agentsLoading = false;
            this.emit();
        }
    };

    selectAgent = async (agentId: string): Promise<void> => {
        const target = agentId.trim();
        if (!target || target === this.selectedAgentId) {
            return;
        }
        if (
            this.turn ||
            this.switchingSessionId != null ||
            this.status === "streaming" ||
            this.status === "submitted" ||
            this.queuedPrompts.length > 0
        ) {
            throw new Error(t("ai.agentSwitchBlocked"));
        }
        const previous = this.selectedAgentId;
        this.selectedAgentId = target;
        this.agentSelectionDirty = true;
        // Force a fresh start with the newly selected agent on this panel.
        this.startPromise = null;
        this.subscribeEvents();
        this.emit();
        try {
            await this.ensureStarted();
            this.resetSessionState();
            this.emit();
            await Promise.all([this.loadConfig(), this.loadPendingPermissions()]);
        } catch (err) {
            this.selectedAgentId = previous;
            this.startPromise = null;
            this.setError(toError(err));
            throw err;
        }
    };

    close = async (): Promise<void> => {
        this.unsubscribeEvents();
        this.startPromise = null;
        this.resetSessionState();
        this.emit();
        await AgentService.PanelCloseFor(this.panelId);
    };

    private resetSessionState(): void {
        this.messages = [];
        this.status = "ready";
        this.error = null;
        this.config = EMPTY_ACP_PANEL_CONFIG;
        this.configReady = false;
        this.queuedPrompts = [];
        this.sessions = [];
        this.sessionsLoading = false;
        this.sessionError = null;
        this.switchingSessionId = null;
        this.turn = null;
        this.pendingPermissions.clear();
    }

    private startPanel(): Promise<void> {
        if (
            this.isLegacyPanel &&
            !this.agentSelectionDirty &&
            this.selectedAgentId === DEFAULT_ACP_AGENT_ID
        ) {
            return AgentService.PanelStart("");
        }
        return AgentService.PanelStartFor(this.panelId, this.selectedAgentId, "");
    }

    private promptPanel(text: string): Promise<void> {
        if (this.isLegacyPanel) {
            return AgentService.PanelPrompt(text);
        }
        return AgentService.PanelPromptFor(this.panelId, text);
    }

    private cancelPanel(): Promise<void> {
        if (this.isLegacyPanel) {
            return AgentService.PanelCancel();
        }
        return AgentService.PanelCancelFor(this.panelId);
    }

    private loadPanelConfig(): Promise<ConfigData> {
        if (this.isLegacyPanel) {
            return AgentService.PanelConfig();
        }
        return AgentService.PanelConfigFor(this.panelId);
    }

    private loadPanelPendingPermissions(): Promise<PermissionRequestData[]> {
        if (this.isLegacyPanel) {
            return AgentService.PanelPendingPermissions();
        }
        return AgentService.PanelPendingPermissionsFor(this.panelId);
    }

    private listPanelSessions(): Promise<ListSessionsResponse> {
        if (this.isLegacyPanel) {
            return AgentService.PanelListSessions();
        }
        return AgentService.PanelListSessionsFor(this.panelId);
    }

    private loadPanelSession(sessionId: string): Promise<LoadSessionResult> {
        if (this.isLegacyPanel) {
            return AgentService.PanelLoadSession(sessionId);
        }
        return AgentService.PanelLoadSessionFor(this.panelId, sessionId);
    }

    private setPanelModel(modelId: string): Promise<void> {
        if (this.isLegacyPanel) {
            return AgentService.PanelSetModel(modelId);
        }
        return AgentService.PanelSetModelFor(this.panelId, modelId);
    }

    private setPanelConfigOption(configId: string, value: string): Promise<void> {
        if (this.isLegacyPanel) {
            return AgentService.PanelSetConfigOption(configId, value);
        }
        return AgentService.PanelSetConfigOptionFor(this.panelId, configId, value);
    }

    private respondPanelPermission(requestId: string, optionId: string): Promise<void> {
        if (this.isLegacyPanel) {
            return AgentService.PanelRespondPermission(requestId, optionId);
        }
        return AgentService.PanelRespondPermissionFor(this.panelId, requestId, optionId);
    }

    sendMessage = async (message?: Parameters<UseChatSendMessageType>[0]): Promise<void> => {
        const candidate = message as { parts?: unknown; text?: unknown } | undefined;
        const rawParts = candidate?.parts;
        const parts: WaveUIMessagePart[] = Array.isArray(rawParts)
            ? rawParts.filter(isWaveMessagePart)
            : typeof candidate?.text === "string" && candidate.text.trim()
              ? [{ type: "text", text: candidate.text.trim() }]
              : [];
        if (parts.length === 0) {
            return;
        }
        const prompt = this.buildPrompt(parts);
        if (!prompt) {
            return;
        }

        // ACP's session/prompt cancels a still-streaming turn when a second
        // prompt arrives before the first settles. Keep the message here and
        // dispatch it after the active turn ends instead.
        if (
            this.turn ||
            this.switchingSessionId != null ||
            this.status === "streaming" ||
            this.status === "submitted"
        ) {
            this.queuedPrompts = [
                ...this.queuedPrompts,
                { id: crypto.randomUUID(), text: promptLabel(parts), parts },
            ];
            this.emit();
            return;
        }

        await this.startPrompt(parts, prompt);
    };

    setModel = async (modelId: string): Promise<void> => {
        try {
            await this.ensureStarted();
            await this.setPanelModel(modelId);
        } catch (err) {
            this.setError(toError(err));
            throw err;
        }
    };

    setThinking = async (value: string): Promise<void> => {
        try {
            await this.ensureStarted();
            await this.setPanelConfigOption(ACP_CONFIG_THINKING, value);
        } catch (err) {
            this.setError(toError(err));
            throw err;
        }
    };

    removeQueuedPrompt = (id: string): void => {
        const next = this.queuedPrompts.filter((item) => item.id !== id);
        if (next.length === this.queuedPrompts.length) {
            return;
        }
        this.queuedPrompts = next;
        this.emit();
    };

    listSessions = async (): Promise<AcpSessionInfo[]> => {
        this.sessionsLoading = true;
        this.sessionError = null;
        this.emit();
        try {
            this.sessions = parseAcpSessionList(await this.listPanelSessions());
            return this.sessions;
        } catch (err) {
            this.sessionError = toError(err);
            throw err;
        } finally {
            this.sessionsLoading = false;
            this.emit();
        }
    };

    switchSession = async (sessionId: string): Promise<void> => {
        const target = sessionId.trim();
        if (!target) {
            throw new Error("Session id is empty");
        }
        if (this.turn || this.queuedPrompts.length > 0) {
            throw new Error("Stop the current response before switching sessions");
        }
        if (this.switchingSessionId != null) {
            throw new Error("Panel is already switching sessions");
        }

        this.switchingSessionId = target;
        this.sessionError = null;
        this.emit();
        try {
            const result = await this.loadPanelSession(target);
            const updates = Array.isArray(result?.updates) ? result.updates : [];
            this.messages = replayAcpSessionUpdates(updates);
            this.turn = null;
            this.pendingPermissions.clear();
            this.error = null;
            this.config = mergeAcpPanelConfig(this.config, {
                sessionid: typeof result?.sessionid === "string" ? result.sessionid : target,
                configoptions: result?.configoptions,
                availablecommands: (result as { availablecommands?: unknown } | null)?.availablecommands,
            });
            this.applyAgentLanguage(this.config);
            this.configReady = true;
            this.setStatus("ready");
            this.emit();
            this.dispatchNextQueued();
        } catch (err) {
            this.sessionError = toError(err);
            throw err;
        } finally {
            this.switchingSessionId = null;
            this.emit();
        }
    };

    private async startPrompt(parts: WaveUIMessagePart[], prompt: string): Promise<void> {
        const userMessage: WaveUIMessage = {
            id: crypto.randomUUID(),
            role: "user",
            parts,
        };
        const assistantId = crypto.randomUUID();
        const assistantMessage: WaveUIMessage = {
            id: assistantId,
            role: "assistant",
            parts: [],
        };
        this.messages = [...this.messages, userMessage, assistantMessage];
        this.error = null;
        this.setStatus("submitted");
        this.turn = {
            assistantId,
            text: "",
            reasoning: "",
            tools: new Map(),
            promptSent: false,
            lastStatus: "",
        };
        this.emit();

        try {
            await this.ensureStarted();
            await this.promptPanel(prompt);
        } catch (err) {
            const error = toError(err);
            this.setError(error);
            this.setStatus("error");
            if (!this.turn?.text && !this.turn?.reasoning && this.turn?.tools.size === 0) {
                this.messages = this.messages.filter((item) => item.id !== assistantId);
            }
            this.turn = null;
            this.emit();
            this.dispatchNextQueued();
            return;
        }

        const turn = this.turn;
        if (!turn) {
            return;
        }
        turn.promptSent = true;
        if (turn.lastStatus === "idle" || turn.lastStatus === "stopped") {
            this.finishTurn();
            return;
        }
        if (turn.lastStatus === "error") {
            this.failTurn(new Error("AI panel session failed"));
            return;
        }
        this.setStatus("streaming");
    }

    private dispatchNextQueued(): void {
        if (this.turn || this.queuedPrompts.length === 0) {
            return;
        }
        const [next, ...rest] = this.queuedPrompts;
        this.queuedPrompts = rest;
        void this.startPrompt(next.parts, this.buildPrompt(next.parts));
    }

    setMessages: UseChatSetMessagesType = (messages) => {
        const next = typeof messages === "function" ? messages(this.messages) : messages;
        this.messages = Array.isArray(next) ? next : [];
        if (this.messages.length === 0) {
            this.turn = null;
        }
        this.emit();
    };

    stop = (): void => {
        const hadQueuedPrompts = this.queuedPrompts.length > 0;
        this.queuedPrompts = [];
        if (!this.turn) {
            if (hadQueuedPrompts) {
                this.emit();
            }
            return;
        }
        this.turn = null;
        this.pendingPermissions.clear();
        this.setStatus("ready");
        void this.cancelPanel().catch(() => {
            // The turn may already have completed; the status event is authoritative.
        });
        this.emit();
    };

    respondToToolApproval(toolCallId: string, approval: string): boolean {
        const pending = this.pendingPermissions.get(toolCallId);
        if (!pending) {
            return false;
        }
        const approve = approval === "user-approved";
        const optionId = approve
            ? pickPermissionOption(pending.options, "allow")
            : pickPermissionOption(pending.options, "reject");
        const tool = this.turn?.tools.get(toolCallId);
        if (tool) {
            tool.approval = approve ? "user-approved" : "user-denied";
            this.rebuildAssistant();
        }
        void this.respondPanelPermission(pending.requestId, optionId).catch((err) => {
            this.setError(toError(err));
        });
        return true;
    }

    private ensureStarted(): Promise<void> {
        if (!this.startPromise) {
            this.startPromise = this.startPanel().catch((err) => {
                this.startPromise = null;
                throw err;
            });
        }
        return this.startPromise;
    }

    private subscribeEvents(): void {
        if (this.subscribed) {
            return;
        }
        this.subscribed = true;
        const scope = this.eventScope();
        this.unsubs.push(
            waveEventSubscribeSingle({
                eventType: "agent:update",
                scope,
                handler: (event) => this.handleUpdate(event.data),
            }),
            waveEventSubscribeSingle({
                eventType: "agent:status",
                scope,
                handler: (event) => this.handleStatus(event.data),
            }),
            waveEventSubscribeSingle({
                eventType: "agent:permission",
                scope,
                handler: (event) => this.handlePermission(event.data),
            }),
            waveEventSubscribeSingle({
                eventType: "agent:permissiondone",
                scope,
                handler: (event) => this.handlePermissionDone(event.data),
            }),
            waveEventSubscribeSingle({
                eventType: "agent:config",
                scope,
                handler: (event) => this.handleConfig(event.data),
            })
        );
    }

    private unsubscribeEvents(): void {
        for (const unsub of this.unsubs) {
            unsub();
        }
        this.unsubs = [];
        this.subscribed = false;
    }

    private handleUpdate(data?: UpdateData): void {
        const update = data?.update as AcpSessionUpdate | undefined;
        if (!update) {
            return;
        }
        if (update.sessionUpdate === "available_commands_update") {
            if (Array.isArray(update.availableCommands)) {
                this.applyAvailableCommands(update.availableCommands);
            }
            return;
        }
        const turn = this.turn;
        if (!turn) {
            return;
        }
        switch (update.sessionUpdate) {
            case "agent_message_chunk": {
                const text = readTextContent(update.content);
                if (!text) {
                    return;
                }
                turn.text += text;
                this.rebuildAssistant();
                return;
            }
            case "agent_thought_chunk": {
                const text = readTextContent(update.content);
                if (!text) {
                    return;
                }
                turn.reasoning += text;
                this.rebuildAssistant();
                return;
            }
            case "tool_call":
            case "tool_call_update": {
                const toolCallId = update.toolCallId;
                if (!toolCallId) {
                    return;
                }
                const existing = turn.tools.get(toolCallId);
                const tool: AcpToolState = existing ?? {
                    toolCallId,
                    title: "",
                    name: "",
                    kind: "",
                    status: "pending",
                };
                if (update.title != null) tool.title = update.title;
                if (update.name != null) tool.name = update.name;
                if (update.kind != null) tool.kind = update.kind;
                if (update.status != null) tool.status = update.status;
                turn.tools.set(toolCallId, tool);
                this.rebuildAssistant();
                return;
            }
            default:
                return;
        }
    }

    private handleStatus(data?: StatusData): void {
        if (!data) {
            return;
        }
        const turn = this.turn;
        if (!turn) {
            if (data.status === "error" && data.error) {
                this.setError(new Error(data.error));
            }
            return;
        }
        turn.lastStatus = data.status;
        if (data.status === "waiting_permission") {
            if (turn.promptSent) {
                this.setStatus("streaming");
            }
            return;
        }
        if (data.status === "running") {
            if (turn.promptSent) {
                this.setStatus("streaming");
            }
            return;
        }
        if (data.status === "error") {
            if (turn.promptSent) {
                this.failTurn(new Error(data.error || "AI panel session failed"));
            }
            return;
        }
        if (data.status === "idle" || data.status === "stopped") {
            if (turn.promptSent) {
                this.finishTurn();
            }
        }
    }

    private handlePermission(data?: PermissionRequestData): void {
        if (!data) {
            return;
        }
        let turn = this.turn;
        if (!turn) {
            // A permission can outlive the panel component (or arrive after a
            // web reload). Restore a minimal assistant turn so the dialog is
            // actionable instead of leaving the agent blocked.
            const assistantId = crypto.randomUUID();
            const restored: AcpTurn = {
                assistantId,
                text: "",
                reasoning: "",
                tools: new Map(),
                promptSent: true,
                lastStatus: "waiting_permission",
            };
            this.messages = [...this.messages, { id: assistantId, role: "assistant", parts: [] }];
            this.turn = restored;
            turn = restored;
            this.setStatus("streaming");
        }
        const toolCallId = data.toolcall?.toolCallId || data.requestid;
        const existing = turn.tools.get(toolCallId);
        const tool: AcpToolState = existing ?? {
            toolCallId,
            title: data.toolcall?.title ?? "",
            name: data.toolcall?.name ?? "",
            kind: data.toolcall?.kind ?? "",
            status: "pending",
        };
        if (data.toolcall?.title) tool.title = data.toolcall.title;
        if (data.toolcall?.name) tool.name = data.toolcall.name;
        if (data.toolcall?.kind) tool.kind = data.toolcall.kind;
        tool.approval = "needs-approval";
        turn.tools.set(toolCallId, tool);
        this.pendingPermissions.set(toolCallId, {
            requestId: data.requestid,
            options: data.options ?? [],
        });
        this.setStatus("streaming");
        this.rebuildAssistant();
    }

    private handlePermissionDone(data?: PermissionResolutionData): void {
        const turn = this.turn;
        if (!data) {
            return;
        }
        for (const [toolCallId, pending] of this.pendingPermissions) {
            if (pending.requestId === data.requestid) {
                this.pendingPermissions.delete(toolCallId);
                const tool = turn?.tools.get(toolCallId);
                if (tool) {
                    tool.approval = data.cancelled ? "user-denied" : "user-approved";
                    this.rebuildAssistant();
                }
                break;
            }
        }
    }

    private async loadPendingPermissions(): Promise<void> {
        try {
            const pending = await this.loadPanelPendingPermissions();
            for (const request of pending) {
                this.handlePermission(request);
            }
        } catch {
            // The panel still works; a live permission event will arrive with
            // the next turn.
        }
    }

    private async loadConfig(): Promise<void> {
        if (this.configReady) {
            // The setup event already delivered this snapshot; a later RPC
            // response could overwrite a newer push.
            return;
        }
        try {
            this.handleConfig(await this.loadPanelConfig());
        } catch {
            // The agent:config event carries the same snapshot once the session
            // reports its setup.
        }
    }

    private handleConfig(data?: ConfigData): void {
        if (!data) {
            return;
        }
        const next = mergeAcpPanelConfig(this.config, data);
        if (next === this.config && this.configReady) {
            return;
        }
        this.config = next;
        this.applyAgentLanguage(next);
        this.configReady = true;
        this.emit();
    }

    private applyAvailableCommands(raw: unknown[]): void {
        const availableCommands = parseAcpAvailableCommands(raw);
        this.config = { ...this.config, availableCommands };
        this.emit();
    }

    /**
     * Follow the agent's language so a `/language` switch or an ACP
     * `config_option_update` re-renders TSP chrome without a terminal restart.
     * Unsupported values are ignored; the agent rejects them before they reach
     * this snapshot.
     */
    private applyAgentLanguage(config: AcpPanelConfig): void {
        const language = config.language?.currentValue;
        if (language) syncLocaleFromAgentLanguage(language);
    }

    private buildPrompt(parts: WaveUIMessagePart[]): string {
        const text = parts
            .filter((part) => part.type === "text")
            .map((part) => part.text ?? "")
            .join("\n\n")
            .trim();
        const files = parts.filter(
            (part): part is WaveUIMessagePart & { type: "data-userfile" } => part.type === "data-userfile"
        );
        if (files.length === 0) {
            return text;
        }
        const lines = files.map((part) => {
            const file = part.data;
            const details = [file?.mimetype, file?.size != null ? `${file.size} bytes` : null]
                .filter(Boolean)
                .join(", ");
            return `- ${file?.filename ?? "file"}${details ? ` (${details})` : ""}`;
        });
        const note = `Attached files (reference only; contents are not uploaded):\n${lines.join("\n")}`;
        return text ? `${text}\n\n${note}` : note;
    }

    private rebuildAssistant(): void {
        const turn = this.turn;
        if (!turn) {
            return;
        }
        const parts: WaveUIMessagePart[] = [];
        if (turn.reasoning) {
            const reasoningPart: WaveUIMessagePart = { type: "reasoning", text: turn.reasoning };
            parts.push(reasoningPart);
        }
        if (turn.text) {
            const textPart: WaveUIMessagePart = { type: "text", text: turn.text };
            parts.push(textPart);
        }
        for (const tool of turn.tools.values()) {
            const description = [tool.title, tool.kind && tool.kind !== tool.title ? tool.kind : null]
                .filter(Boolean)
                .join(" · ");
            parts.push({
                type: "data-tooluse",
                data: {
                    toolcallid: tool.toolCallId,
                    toolname: tool.name || tool.kind || "tool",
                    tooldesc: description,
                    status: toolStatus(tool.status),
                    approval: tool.approval,
                },
            } as WaveUIMessagePart);
        }
        this.messages = this.messages.map((message) =>
            message.id === turn.assistantId ? { ...message, parts } : message
        );
        this.emit();
    }

    private finishTurn(): void {
        const turn = this.turn;
        this.turn = null;
        this.pendingPermissions.clear();
        if (turn && !turn.text && !turn.reasoning && turn.tools.size === 0) {
            this.messages = this.messages.filter((message) => message.id !== turn.assistantId);
        }
        this.setStatus("ready");
        this.emit();
        this.dispatchNextQueued();
    }

    private failTurn(error: Error): void {
        this.turn = null;
        this.pendingPermissions.clear();
        this.setError(error);
        this.setStatus("error");
        this.emit();
        this.dispatchNextQueued();
    }

    private setStatus(status: ChatStatus): void {
        this.status = status;
    }

    private setError(error: Error): void {
        this.error = error;
        this.emit();
    }

    private emit(): void {
        for (const listener of this.listeners) {
            listener();
        }
    }

    private dispose(): void {
        this.unsubscribeEvents();
        this.resetSessionState();
        this.agents = [];
        this.agentsLoading = false;
        this.agentsError = null;
        this.startPromise = null;
        this.listeners.clear();
    }
}

export interface UseAcpChatOptions {
    panelId?: string;
    onError?: (error: Error) => void;
}

export interface UseAcpChatResult {
    panelId: string;
    messages: WaveUIMessage[];
    sendMessage: UseChatSendMessageType;
    status: ChatStatus;
    setMessages: UseChatSetMessagesType;
    error: Error | null;
    stop: () => void;
    close: () => Promise<void>;
    config: AcpPanelConfig;
    configReady: boolean;
    availableCommands: AcpAvailableCommand[];
    queuedPrompts: AcpQueuedPrompt[];
    setModel: (modelId: string) => Promise<void>;
    setThinking: (value: string) => Promise<void>;
    removeQueuedPrompt: (id: string) => void;
    sessions: AcpSessionInfo[];
    sessionsLoading: boolean;
    sessionError: Error | null;
    switchingSessionId: string | null;
    listSessions: () => Promise<AcpSessionInfo[]>;
    switchSession: (sessionId: string) => Promise<void>;
    agents: AgentCatalogEntry[];
    agentsLoading: boolean;
    agentsError: Error | null;
    selectedAgentId: string;
    selectAgent: (agentId: string) => Promise<void>;
}

export function useAcpChat(options?: UseAcpChatOptions): UseAcpChatResult {
    const chat = AcpPanelChat.getInstance(options?.panelId);
    const panelId = chat.getPanelId();
    const messages = useSyncExternalStore(chat.subscribe, chat.getMessages, chat.getMessages);
    const status = useSyncExternalStore(chat.subscribe, chat.getStatus, chat.getStatus);
    const error = useSyncExternalStore(chat.subscribe, chat.getError, chat.getError);
    const config = useSyncExternalStore(chat.subscribe, chat.getConfig, chat.getConfig);
    const configReady = useSyncExternalStore(chat.subscribe, chat.getConfigReady, chat.getConfigReady);
    const availableCommands = useSyncExternalStore(
        chat.subscribe,
        chat.getAvailableCommands,
        chat.getAvailableCommands
    );
    const queuedPrompts = useSyncExternalStore(chat.subscribe, chat.getQueuedPrompts, chat.getQueuedPrompts);
    const sessions = useSyncExternalStore(chat.subscribe, chat.getSessions, chat.getSessions);
    const sessionsLoading = useSyncExternalStore(chat.subscribe, chat.getSessionsLoading, chat.getSessionsLoading);
    const sessionError = useSyncExternalStore(chat.subscribe, chat.getSessionError, chat.getSessionError);
    const switchingSessionId = useSyncExternalStore(
        chat.subscribe,
        chat.getSwitchingSessionId,
        chat.getSwitchingSessionId
    );
    const agents = useSyncExternalStore(chat.subscribe, chat.getAgents, chat.getAgents);
    const agentsLoading = useSyncExternalStore(chat.subscribe, chat.getAgentsLoading, chat.getAgentsLoading);
    const agentsError = useSyncExternalStore(chat.subscribe, chat.getAgentsError, chat.getAgentsError);
    const selectedAgentId = useSyncExternalStore(chat.subscribe, chat.getSelectedAgentId, chat.getSelectedAgentId);

    useEffect(() => {
        void chat.init().catch(() => {
            // init records the error; the panel renders it through the model.
        });
    }, [chat]);

    const onError = options?.onError;
    useEffect(() => {
        if (error && onError) {
            onError(error);
        }
    }, [error, onError]);

    return {
        panelId,
        messages,
        sendMessage: chat.sendMessage,
        status,
        setMessages: chat.setMessages,
        error,
        stop: chat.stop,
        close: chat.close,
        config,
        configReady,
        availableCommands,
        queuedPrompts,
        setModel: chat.setModel,
        setThinking: chat.setThinking,
        removeQueuedPrompt: chat.removeQueuedPrompt,
        sessions,
        sessionsLoading,
        sessionError,
        switchingSessionId,
        listSessions: chat.listSessions,
        switchSession: chat.switchSession,
        agents,
        agentsLoading,
        agentsError,
        selectedAgentId,
        selectAgent: chat.selectAgent,
    };
}
