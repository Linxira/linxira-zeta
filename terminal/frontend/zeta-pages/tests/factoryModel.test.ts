/**
 * Personal Factory projections: board stages keep the gateway's current
 * columns without hard-coding a universal schema, and the agent tree exposes
 * existing lifecycle/parentage facts while preserving the first-level boundary.
 */
import type { OpsAttentionItem, OpsBoardCard, TeamAgentNode, TeamGraphReadModel } from "@linxiraos/pages-contract";
import { describe, expect, test } from "vitest";
import {
    FACTORY_DEFAULT_STAGES,
    factoryAgentGroups,
    factoryAttentionRows,
    factoryBoardStages,
    factoryFreshness,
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
