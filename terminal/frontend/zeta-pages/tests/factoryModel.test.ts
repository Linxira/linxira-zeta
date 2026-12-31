/**
 * Personal Factory projections: board stages keep the gateway's current
 * columns without hard-coding a universal schema, and the agent tree exposes
 * existing lifecycle/parentage facts while preserving the first-level boundary.
 */
import type {
    OpsAttentionItem,
    OpsBoardCard,
    StatsDashboardReadModel,
    TeamAgentNode,
    TeamGraphReadModel,
    TokenUsageReadModel,
} from "@linxiraos/pages-contract";
import { describe, expect, test } from "vitest";
import {
    FACTORY_DEFAULT_STAGES,
    FACTORY_TREND_DAYS,
    factoryAgentGroups,
    factoryAttentionRows,
    factoryBoardStages,
    factoryCompletionSummary,
    factoryDayWindow,
    factoryFreshness,
    factoryReportLinks,
    factoryTrendCells,
    factoryUsageTrend,
    factoryWeekWindow,
    factoryWorkerSource,
    factoryWorkforce,
} from "../factoryModel";

const T0 = "2026-12-31T10:00:00.000Z";

function agent(overrides: Partial<TeamAgentNode> & Pick<TeamAgentNode, "nodeId" | "displayName">): TeamAgentNode {
    return {
        clusterId: "team:a",
        kind: "subagent",
        agentId: overrides.nodeId as never,
        role: "worker",
        status: "idle",
        executionMode: "vibe",
        lifetime: "ephemeral",
        createdAt: T0,
        lastActivityAt: T0,
        ...overrides,
    } as TeamAgentNode;
}

function graph(): TeamGraphReadModel {
    return {
        generatedAt: T0,
        clusters: [{ clusterId: "team:a", kind: "team", label: "Core", teamId: "a", memberCount: 4 }],
        gaps: [],
        nodes: [
            agent({
                nodeId: "main",
                displayName: "Owner",
                kind: "agent",
                role: "owner",
                status: "running",
                executionMode: "team",
                lifetime: "persistent",
            }),
            agent({
                nodeId: "worker",
                displayName: "Builder",
                parentNodeId: "main",
                worker: { role: "ui", lifecycle: "resident", model: "model-a" },
            }),
            agent({
                nodeId: "nested",
                displayName: "Helper",
                parentNodeId: "worker",
                worker: { lifecycle: "ephemeral" },
            }),
            agent({
                nodeId: "scout",
                displayName: "Scout",
                lifetime: "persistent",
            }),
        ],
        edges: [
            { edgeId: "e1", kind: "spawn", from: "main", to: "worker" },
            { edgeId: "e2", kind: "spawn", from: "worker", to: "nested" },
        ],
    };
}

function card(overrides: Partial<OpsBoardCard> & Pick<OpsBoardCard, "id" | "title" | "column">): OpsBoardCard {
    return {
        tags: [],
        assignee: "user",
        due: null,
        completedAt: null,
        completedBy: null,
        file: `${overrides.id}.md`,
        ...overrides,
    };
}

describe("Factory board stage projection", () => {
    test("keeps the current board columns and counts cards per stage", () => {
        const stages = factoryBoardStages([
            card({ id: "a", title: "A", column: "todo" }),
            card({ id: "b", title: "B", column: "doing" }),
            card({ id: "c", title: "C", column: "done" }),
            card({ id: "d", title: "D", column: "todo" }),
        ]);
        expect(stages.map((stage) => stage.id)).toEqual(FACTORY_DEFAULT_STAGES.map((stage) => stage.id));
        expect(stages.map((stage) => stage.cards.length)).toEqual([2, 1, 1]);
    });

    test("an org schema can relabel and reorder stages without dropping cards", () => {
        const stages = factoryBoardStages(
            [
                card({ id: "a", title: "A", column: "todo" }),
                card({ id: "b", title: "B", column: "doing" }),
                card({ id: "c", title: "C", column: "done" }),
            ],
            [
                { id: "done", label: "Shipped" },
                { id: "todo", label: "Backlog" },
            ]
        );
        expect(stages.map((stage) => [stage.id, stage.label])).toEqual([
            ["done", "Shipped"],
            ["todo", "Backlog"],
            ["doing", "doing"],
        ]);
        expect(stages.flatMap((stage) => stage.cards).map((entry) => entry.id)).toEqual(["c", "a", "b"]);
    });
});

describe("Factory agent tree", () => {
    test("shows mains, long-lived workers and ephemeral nested agents once", () => {
        const groups = factoryAgentGroups(graph());
        expect(groups).toHaveLength(1);
        const entries = groups[0]!.agents;
        expect(entries.map((entry) => entry.agent.nodeId)).toEqual(["main", "worker", "nested", "scout"]);
        expect(entries.map((entry) => entry.tier)).toEqual(["main", "long-lived", "ephemeral", "long-lived"]);
        expect(entries.map((entry) => entry.boundary)).toEqual(["main", "first-level", "nested", "first-level"]);
        expect(entries.map((entry) => entry.depth)).toEqual([0, 1, 2, 0]);
        expect(entries[1]!.parentName).toBe("Owner");
        expect(entries[2]!.parentName).toBe("Builder");
    });

    test("falls back to a spawn edge when parentNodeId is missing", () => {
        const source = graph();
        const nodes = source.nodes.map((node) =>
            node.nodeId === "worker" ? { ...node, parentNodeId: undefined } : node
        );
        const entries = factoryAgentGroups({ ...source, nodes })[0]!.agents;
        const worker = entries.find((entry) => entry.agent.nodeId === "worker");
        expect(worker?.parentName).toBe("Owner");
        expect(worker?.depth).toBe(1);
    });

    test("groups agents by the existing cluster order", () => {
        const groups = factoryAgentGroups({
            ...graph(),
            clusters: [
                { clusterId: "unassigned", kind: "unassigned", memberCount: 1 },
                { clusterId: "team:a", kind: "team", label: "Core", teamId: "a", memberCount: 3 },
            ],
            nodes: [
                ...graph().nodes,
                agent({ nodeId: "loose", displayName: "Loose", clusterId: "unassigned", kind: "agent" }),
            ],
        });
        expect(groups.map((group) => group.cluster.clusterId)).toEqual(["team:a", "unassigned"]);
    });
});

describe("Factory freshness and needs-you rows", () => {
    test("marks only a known, old host snapshot as stale", () => {
        expect(factoryFreshness(T0, Date.parse("2026-12-31T10:00:10.000Z"))).toMatchObject({
            known: true,
            stale: false,
            ageMs: 10_000,
        });
        expect(factoryFreshness(T0, Date.parse("2026-12-31T10:01:00.000Z"))).toMatchObject({
            known: true,
            stale: true,
            ageMs: 60_000,
        });
        expect(factoryFreshness("not-a-date", Date.now())).toEqual({ known: false, stale: false });
        expect(factoryFreshness(undefined, Date.now())).toEqual({ known: false, stale: false });
    });

    test("pairs needs-you rows with real graph agents and never invents a name", () => {
        const items: OpsAttentionItem[] = [
            {
                id: "dialog:session-worker:req-1",
                source: "session-dialog",
                method: "ask",
                sessionId: "session-worker" as never,
                since: T0,
            },
            {
                id: "dialog:unknown:req-2",
                source: "session-dialog",
                method: "confirm",
                sessionId: "unknown" as never,
                since: T0,
            },
        ];
        const source = graph();
        const nodes = source.nodes.map((node) =>
            node.nodeId === "worker" ? { ...node, sessionId: "session-worker" as never } : node
        );
        const rows = factoryAttentionRows(items, { ...source, nodes });
        expect(rows.map((row) => row.agentName)).toEqual(["Builder", undefined]);
        expect(factoryAttentionRows(items, undefined).map((row) => row.agentName)).toEqual([undefined, undefined]);
    });
});

describe("Factory completion counters", () => {
    const NOON = new Date(2026, 11, 31, 12, 0, 0).getTime();
    const today = (hour: number): string => new Date(2026, 11, 31, hour, 0, 0).toISOString();
    const yesterday = (): string => new Date(2026, 11, 30, 9, 0, 0).toISOString();
    const previousWeek = (): string => new Date(2026, 11, 22, 9, 0, 0).toISOString();

    function completedCards(): OpsBoardCard[] {
        return [
            card({
                id: "today-agent",
                title: "Agent work",
                column: "done",
                assignee: "agent",
                completedAt: today(9),
                completedBy: "Builder",
            }),
            card({ id: "today-user", title: "Member work", column: "done", completedAt: today(8) }),
            card({
                id: "yesterday",
                title: "Yesterday",
                column: "done",
                assignee: "agent",
                completedAt: yesterday(),
                completedBy: "Builder",
            }),
            card({
                id: "last-week",
                title: "Last week",
                column: "done",
                assignee: "agent",
                completedAt: previousWeek(),
            }),
            card({ id: "legacy", title: "Legacy", column: "done" }),
            card({ id: "bad", title: "Bad timestamp", column: "done", completedAt: "not-a-date" }),
            card({ id: "open", title: "Open", column: "doing", completedAt: today(9) }),
        ];
    }

    test("counts only recorded completion times inside the local day and Monday week", () => {
        const summary = factoryCompletionSummary(completedCards(), NOON);
        expect(summary.today).toBe(2);
        expect(summary.week).toBe(3);
        expect(summary.doneTotal).toBe(6);
        expect(summary.unrecorded).toBe(2);
        const builder = summary.output.find((row) => row.name === "Builder");
        expect(builder).toMatchObject({ kind: "named", today: 1, week: 2 });
        expect(summary.output.find((row) => row.kind === "member")).toMatchObject({ today: 1, week: 1 });
        expect(summary.output.some((row) => row.kind === "agent")).toBe(false);
        expect(summary.namedAttribution).toBe(true);
        expect(summary.days).toHaveLength(FACTORY_TREND_DAYS);
        expect(summary.days.at(-1)).toEqual({ date: "2026-12-31", completed: 2 });
        expect(summary.days.find((day) => day.date === "2026-12-22")?.completed).toBe(1);
    });

    test("groups unattributed week completions by assignee class without inventing names", () => {
        const summary = factoryCompletionSummary(
            [
                card({ id: "a", title: "A", column: "done", assignee: "agent", completedAt: today(9) }),
                card({ id: "b", title: "B", column: "done", assignee: "user", completedAt: today(8) }),
            ],
            NOON
        );
        expect(summary.namedAttribution).toBe(false);
        expect(summary.output.map((row) => [row.kind, row.week])).toEqual([
            ["member", 1],
            ["agent", 1],
        ]);
    });

    test("resolves a named output row to the graph worker source by exact name", () => {
        const source = graph();
        const nodes = source.nodes.map((node) =>
            node.nodeId === "worker"
                ? {
                      ...node,
                      displayName: "Builder",
                      worker: {
                          ...node.worker,
                          externalAgent: "codex",
                          externalAgentName: "Codex",
                          usageReporting: "not-reported" as const,
                      },
                  }
                : node
        );
        const summary = factoryCompletionSummary(
            [
                card({
                    id: "a",
                    title: "A",
                    column: "done",
                    assignee: "agent",
                    completedAt: today(9),
                    completedBy: "Builder",
                }),
            ],
            NOON,
            { ...source, nodes }
        );
        expect(summary.output[0]?.worker).toMatchObject({
            kind: "external",
            id: "external:codex",
            label: "Codex",
            external: true,
            usageReporting: "not-reported",
        });
    });

    test("windows are half-open local day and Monday-start week", () => {
        expect(factoryDayWindow(NOON)).toEqual({
            start: new Date(2026, 11, 31).getTime(),
            end: new Date(2027, 0, 1).getTime(),
        });
        expect(factoryWeekWindow(NOON)).toEqual({
            start: new Date(2026, 11, 28).getTime(),
            end: new Date(2027, 0, 4).getTime(),
        });
    });
});

describe("Factory workforce sources", () => {
    test("separates member, native, and external ACP workers with host usage facts", () => {
        const source = graph();
        const nodes = source.nodes.map((node) =>
            node.nodeId === "worker"
                ? {
                      ...node,
                      worker: {
                          ...node.worker,
                          externalAgent: "codex",
                          externalAgentName: "Codex",
                          usageReporting: "not-reported" as const,
                      },
                  }
                : node
        );
        const groups = factoryAgentGroups({ ...source, nodes });
        const workforce = factoryWorkforce(groups);
        expect(workforce.members).toBe(1);
        expect(workforce.workers).toBe(2);
        expect(workforce.status.idle).toBe(2);
        expect(workforce.bySource.map((row) => [row.source.id, row.count])).toEqual([
            ["external:codex", 1],
            ["unknown", 1],
        ]);
        expect(workforce.rows.map((row) => row.agent.displayName)).toEqual(["Builder", "Scout"]);
        expect(workforce.externalWorkers).toBe(1);
        expect(workforce.usageNotReported).toBe(1);
        expect(workforce.usageUnknown).toBe(1);
    });

    test("leaves nested subagents out and reports a legacy host's unknown usage source", () => {
        const groups = factoryAgentGroups(graph());
        const workforce = factoryWorkforce(groups);
        expect(workforce.rows.some((row) => row.agent.displayName === "Helper")).toBe(false);
        expect(workforce.usageUnknown).toBe(workforce.workers);
        const main = groups[0]!.agents[0]!;
        expect(factoryWorkerSource(main.agent)).toEqual({
            kind: "member",
            id: "member",
            label: "Zeta",
            external: false,
            usageReporting: "aggregate-only",
        });
        const nested = groups[0]!.agents.find((entry) => entry.agent.displayName === "Helper");
        expect(nested === undefined ? undefined : factoryWorkerSource(nested.agent, nested.boundary)).toBeUndefined();
    });
});

describe("Factory token trend", () => {
    const NOON = new Date(2026, 11, 31, 12, 0, 0).getTime();

    function usage(overrides: Partial<TokenUsageReadModel> = {}): TokenUsageReadModel {
        return {
            generatedAt: new Date(NOON).toISOString(),
            days: [
                { date: "2026-12-31", totalTokens: 120 },
                { date: "2026-12-30", totalTokens: 80 },
                { date: "2026-12-29", totalTokens: 40 },
                { date: "2026-12-27", totalTokens: 10 },
            ],
            models: [],
            byModel: [],
            hours: [{ hour: 9, model: "model-a", tokens: 140 }],
            ...overrides,
        };
    }

    test("keeps the stats series rule: daily days, today lifted by the hourly series", () => {
        const trend = factoryUsageTrend(usage(), NOON);
        expect(trend.todayTokens).toBe(140);
        expect(trend.weekTokens).toBe(260);
        expect(trend.points).toHaveLength(FACTORY_TREND_DAYS);
        expect(trend.points.at(-1)).toEqual({ date: "2026-12-31", tokens: 140 });
        expect(trend.peakTokens).toBe(140);
        expect(trend.empty).toBe(false);
    });

    test("is honest about an empty or unreadable stats source", () => {
        const empty = factoryUsageTrend(usage({ days: [], hours: [] }), NOON);
        expect(empty.empty).toBe(true);
        expect(empty.todayTokens).toBe(0);
        const unreadable = factoryUsageTrend(
            usage({ days: [], hours: [], unavailableReason: "no recorded usage" }),
            NOON
        );
        expect(unreadable.unavailableReason).toBe("no recorded usage");
    });

    test("zips tokens and completions without inventing a missing token value", () => {
        const completion = factoryCompletionSummary(
            [card({ id: "a", title: "A", column: "done", completedAt: new Date(2026, 11, 31, 9).toISOString() })],
            NOON
        );
        const cells = factoryTrendCells(completion, factoryUsageTrend(usage(), NOON));
        expect(cells.at(-1)).toMatchObject({
            date: "2026-12-31",
            tokens: 140,
            completed: 1,
            tokenPct: 100,
            donePct: 100,
        });
        const noUsage = factoryTrendCells(completion, undefined);
        expect(noUsage.at(-1)?.tokens).toBeUndefined();
        expect(noUsage.at(-1)?.completed).toBe(1);
    });
});

describe("Factory Stats report entry points", () => {
    test("builds daily, weekly, and monthly links on the published dashboard origin", () => {
        const dashboard: StatsDashboardReadModel = {
            available: true,
            url: "http://127.0.0.1:3456/#/overview?range=all",
        };
        const reports = factoryReportLinks(dashboard);
        expect(reports.state).toBe("ready");
        expect(reports.links).toEqual([
            { period: "daily", url: "http://127.0.0.1:3456/api/stats/report?period=daily" },
            { period: "weekly", url: "http://127.0.0.1:3456/api/stats/report?period=weekly" },
            { period: "monthly", url: "http://127.0.0.1:3456/api/stats/report?period=monthly" },
        ]);
    });

    test("shows the host's reason instead of guessing a dashboard port", () => {
        expect(factoryReportLinks(undefined)).toEqual({ state: "pending", links: [] });
        expect(factoryReportLinks({ available: false, reason: "no dashboard" })).toEqual({
            state: "unavailable",
            links: [],
            reason: "no dashboard",
        });
        expect(factoryReportLinks({ available: true, url: "/relative" })).toEqual({
            state: "unavailable",
            links: [],
        });
        expect(factoryReportLinks({ available: true, url: "http://127.0.0.1:3456/" }, "probe failed")).toEqual({
            state: "unavailable",
            links: [],
            reason: "probe failed",
        });
    });
});
