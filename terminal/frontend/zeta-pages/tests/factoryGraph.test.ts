/**
 * Personal Factory graph projection: structural spawn/parent edges and
 * first-level message/delegation edges come only from the existing Team graph.
 * Nested descendants are aggregated, never exposed as an address or edge.
 */
import type { TeamAgentNode, TeamGraphReadModel } from "@linxiraos/pages-contract";
import { describe, expect, test } from "vitest";
import {
    factoryGraphEdgeDetail,
    factoryGraphEdgeIsInspectable,
    factoryGraphEventKeys,
    factoryGraphLayout,
    factoryGraphNewEvents,
    projectFactoryGraph,
} from "../factoryGraph";

const T0 = "2026-12-31T10:00:00.000Z";
const SECRET = "DO-NOT-RENDER-BODY";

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
        clusters: [{ clusterId: "team:a", kind: "team", teamId: "a", label: "Core", memberCount: 7 }],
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
                nodeId: "worker-a",
                displayName: "Builder",
                parentNodeId: "main",
                status: "running",
                assignment: "Build the communication graph",
                activity: "drawing edges",
                worker: { role: "ui", lifecycle: "resident", model: "model-a" },
            }),
            agent({
                nodeId: "worker-b",
                displayName: "Reviewer",
                parentNodeId: "main",
                worker: { role: "review", lifecycle: "ephemeral" },
            }),
            agent({ nodeId: "nested-1", displayName: "Helper", parentNodeId: "worker-a" }),
            agent({ nodeId: "nested-2", displayName: "Helper Two", parentNodeId: "nested-1" }),
            {
                clusterId: "team:a",
                kind: "db-room",
                nodeId: "room",
                displayName: "#Core",
                roomKind: "team",
                memberCount: 3,
                lastSeq: 7,
                createdAt: T0,
                lastActivityAt: T0,
                events: [
                    {
                        seq: 1,
                        sentAt: "2026-12-31T10:00:01.000Z",
                        senderId: "main",
                        senderName: "Owner",
                        body: `${SECRET}1`,
                        targets: ["worker-a"],
                    },
                    {
                        seq: 2,
                        sentAt: "2026-12-31T10:00:02.000Z",
                        senderId: "main",
                        senderName: "Owner",
                        body: `${SECRET}2`,
                        targets: ["worker-a"],
                    },
                    {
                        seq: 3,
                        sentAt: "2026-12-31T10:00:03.000Z",
                        senderId: "worker-a",
                        senderName: "Builder",
                        body: `${SECRET}3`,
                        targets: ["worker-b"],
                    },
                    {
                        seq: 4,
                        sentAt: "2026-12-31T10:00:04.000Z",
                        senderId: "main",
                        senderName: "Owner",
                        body: `${SECRET}4`,
                        targets: ["nested-1"],
                    },
                    {
                        seq: 5,
                        sentAt: "2026-12-31T10:00:05.000Z",
                        senderId: "worker-b",
                        senderName: "Reviewer",
                        body: `${SECRET}5`,
                    },
                    {
                        seq: 6,
                        sentAt: "2026-12-31T10:00:06.000Z",
                        senderId: "worker-a",
                        senderName: "Builder",
                        body: `${SECRET}6`,
                        targets: ["ghost"],
                    },
                ],
            },
        ],
        edges: [
            { edgeId: "spawn:a", kind: "spawn", from: "main", to: "worker-a" },
            { edgeId: "spawn:b", kind: "spawn", from: "main", to: "worker-b" },
            { edgeId: "spawn:n1", kind: "spawn", from: "worker-a", to: "nested-1" },
            { edgeId: "spawn:n2", kind: "spawn", from: "nested-1", to: "nested-2" },
            // A malformed shortcut must never become a main→grandchild edge.
            { edgeId: "spawn:bad", kind: "spawn", from: "main", to: "nested-1" },
            { edgeId: "room:owner", kind: "room", from: "main", to: "room" },
        ],
    };
}

describe("Factory graph projection", () => {
    test("keeps only mains and first-level workers and aggregates nested descendants", () => {
        const model = projectFactoryGraph(graph());
        expect(model.nodes.map((node) => node.id).sort()).toEqual(["main", "nested:worker-a", "worker-a", "worker-b"]);
        const aggregate = model.nodes.find((node) => node.kind === "nested");
        expect(aggregate).toMatchObject({
            boundary: "nested",
            parentId: "worker-a",
            nestedCount: 2,
            readOnly: true,
        });
        expect(aggregate?.agentId).toBeUndefined();
        expect(model.nodes.some((node) => node.id === "nested-1")).toBe(false);
        expect(model.nodes.some((node) => node.id === "nested-2")).toBe(false);
    });

    test("separates structural spawn/delegation edges from message edges", () => {
        const model = projectFactoryGraph(graph());
        const structural = model.edges.filter((edge) => edge.kind !== "message" && edge.kind !== "aggregate");
        expect(structural.map((edge) => [edge.kind, edge.from, edge.to])).toEqual([
            ["spawn", "main", "worker-b"],
            ["delegation", "main", "worker-a"],
        ]);
        const delegation = structural.find((edge) => edge.kind === "delegation")!;
        expect(delegation.summary).toBe("Build the communication graph");
        expect(delegation.time).toBe(T0);
        const messages = model.edges.filter((edge) => edge.kind === "message");
        expect(messages.map((edge) => [edge.from, edge.to, edge.count, edge.seq])).toEqual([
            ["main", "worker-a", 2, 2],
            ["worker-a", "worker-b", 1, 3],
        ]);
    });

    test("never draws a main→grandchild edge or a ghost edge", () => {
        const model = projectFactoryGraph(graph());
        const byId = new Map(model.nodes.map((node) => [node.id, node]));
        for (const edge of model.edges) {
            expect(byId.has(edge.from)).toBe(true);
            expect(byId.has(edge.to)).toBe(true);
            const from = byId.get(edge.from)!;
            const to = byId.get(edge.to)!;
            expect(from.boundary === "main" && to.boundary === "nested").toBe(false);
        }
        expect(model.edges.some((edge) => edge.to === "nested-1")).toBe(false);
        expect(model.edges.some((edge) => edge.to === "ghost")).toBe(false);
        expect(model.edges.some((edge) => edge.to === "room")).toBe(false);
    });

    test("drops room-default and unknown-recipient events instead of inventing targets", () => {
        const model = projectFactoryGraph(graph());
        expect(model.edges.filter((edge) => edge.kind === "message")).toHaveLength(2);
        expect(model.events.map((event) => event.seq)).toEqual([1, 2, 3]);
        expect(model.events.some((event) => event.seq === 5 || event.seq === 6)).toBe(false);
    });

    test("aggregate edges are read-only and not hover-inspectable", () => {
        const model = projectFactoryGraph(graph());
        const aggregate = model.edges.find((edge) => edge.kind === "aggregate");
        expect(aggregate).toBeDefined();
        expect(aggregate?.readOnly).toBe(true);
        expect(factoryGraphEdgeIsInspectable(aggregate!)).toBe(false);
        const message = model.edges.find((edge) => edge.kind === "message");
        expect(factoryGraphEdgeIsInspectable(message!)).toBe(true);
    });

    test("tooltip detail has kind/from/to/seq/time/summary and never the body", () => {
        const model = projectFactoryGraph(graph());
        const byId = new Map(model.nodes.map((node) => [node.id, node]));
        const message = model.edges.find((edge) => edge.kind === "message")!;
        const detail = factoryGraphEdgeDetail(message, byId);
        expect(detail).toMatchObject({
            kind: "message",
            from: "Owner",
            to: "Builder",
            seq: 2,
            time: "2026-12-31T10:00:02.000Z",
            count: 2,
            roomName: "#Core",
        });
        expect(JSON.stringify(detail)).not.toContain(SECRET);
        const delegation = model.edges.find((edge) => edge.kind === "delegation")!;
        expect(factoryGraphEdgeDetail(delegation, byId)?.summary).toBe("Build the communication graph");
    });

    test("new-event detection is de-duplicated by room/seq/recipient", () => {
        const model = projectFactoryGraph(graph());
        const seen = factoryGraphEventKeys(model.events);
        expect(factoryGraphNewEvents(model.events, new Set())).toHaveLength(3);
        expect(factoryGraphNewEvents(model.events, seen)).toEqual([]);
        const first = model.events[0]!;
        expect(factoryGraphNewEvents(model.events, new Set([...seen].filter((key) => key !== first.key)))).toEqual([
            first,
        ]);
        expect(JSON.stringify(model.events)).not.toContain(SECRET);
    });

    test("an empty or edge-less graph yields no invented edges", () => {
        const empty = projectFactoryGraph({
            generatedAt: T0,
            clusters: [{ clusterId: "team:a", kind: "team", label: "Core", memberCount: 0 }],
            gaps: [],
            nodes: [],
            edges: [],
        });
        expect(empty.nodes).toEqual([]);
        expect(empty.edges).toEqual([]);
        const lone = projectFactoryGraph({
            generatedAt: T0,
            clusters: [{ clusterId: "team:a", kind: "team", label: "Core", memberCount: 1 }],
            gaps: [],
            nodes: [
                agent({
                    nodeId: "lonely",
                    displayName: "Lonely",
                    parentNodeId: "missing",
                    role: "worker",
                }),
            ],
            edges: [
                { edgeId: "spawn:missing", kind: "spawn", from: "main", to: "ghost" },
                { edgeId: "room:missing", kind: "room", from: "lonely", to: "room" },
            ],
        });
        expect(lone.nodes).toHaveLength(1);
        expect(lone.edges).toEqual([]);
    });

    test("is deterministic across shuffled input and layouts every kept node", () => {
        const source = graph();
        const shuffled: TeamGraphReadModel = {
            ...source,
            nodes: [...source.nodes].reverse(),
            edges: [...source.edges].reverse(),
            clusters: [...source.clusters].reverse(),
        };
        const expected = projectFactoryGraph(source);
        const actual = projectFactoryGraph(shuffled);
        expect(actual.nodes.map((node) => node.id)).toEqual(expected.nodes.map((node) => node.id));
        expect(actual.edges.map((edge) => edge.id)).toEqual(expected.edges.map((edge) => edge.id));
        expect(actual.events.map((event) => event.key)).toEqual(expected.events.map((event) => event.key));
        const layout = factoryGraphLayout(actual);
        expect(layout.nodes).toHaveLength(actual.nodes.length);
        expect(layout.edges).toHaveLength(actual.edges.length);
        for (const node of layout.nodes) {
            expect(Number.isFinite(node.x)).toBe(true);
            expect(Number.isFinite(node.y)).toBe(true);
        }
        expect(new Set(layout.nodes.map((node) => node.id)).size).toBe(layout.nodes.length);
        expect(layout.edges.every((edge) => edge.path.startsWith("M "))).toBe(true);
        const structural = layout.edges.find(
            (edge) => edge.from === "main" && edge.to === "worker-a" && edge.kind !== "message"
        );
        const message = layout.edges.find(
            (edge) => edge.from === "main" && edge.to === "worker-a" && edge.kind === "message"
        );
        expect(structural?.path).toBeDefined();
        expect(message?.path).toBeDefined();
        expect(message?.path).not.toBe(structural?.path);
    });
});
