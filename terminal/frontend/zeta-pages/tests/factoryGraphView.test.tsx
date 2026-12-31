/**
 * Factory graph rendering: no body copy, hover gating, one-shot event states,
 * profile/stale/empty/error states, and no nested action surface.
 */
import type { TeamAgentNode, TeamGraphReadModel } from "@linxiraos/pages-contract";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, test } from "vitest";
import { setLocale } from "../../i18n";
import { FactoryGraphView } from "../FactoryGraphView";
import { projectFactoryGraph, type FactoryGraphModel } from "../factoryGraph";

const T0 = "2026-12-31T10:00:00.000Z";
const SECRET = "NEVER-SHOW-MESSAGE-BODY";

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
        clusters: [{ clusterId: "team:a", kind: "team", teamId: "a", label: "Core", memberCount: 5 }],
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
                assignment: "Build the graph",
                worker: { role: "ui", lifecycle: "resident", model: "model-a" },
            }),
            agent({ nodeId: "worker-b", displayName: "Reviewer", parentNodeId: "main" }),
            agent({ nodeId: "nested", displayName: "Helper", parentNodeId: "worker-a" }),
            {
                clusterId: "team:a",
                kind: "db-room",
                nodeId: "room",
                displayName: "#Core",
                roomKind: "team",
                memberCount: 3,
                lastSeq: 2,
                createdAt: T0,
                lastActivityAt: T0,
                events: [
                    {
                        seq: 1,
                        sentAt: "2026-12-31T10:00:01.000Z",
                        senderId: "main",
                        senderName: "Owner",
                        body: `${SECRET}-1`,
                        targets: ["worker-a"],
                    },
                    {
                        seq: 2,
                        sentAt: "2026-12-31T10:00:02.000Z",
                        senderId: "worker-a",
                        senderName: "Builder",
                        body: `${SECRET}-2`,
                        targets: ["worker-b"],
                    },
                ],
            },
        ],
        edges: [
            { edgeId: "spawn:a", kind: "spawn", from: "main", to: "worker-a" },
            { edgeId: "spawn:b", kind: "spawn", from: "main", to: "worker-b" },
            { edgeId: "spawn:n", kind: "spawn", from: "worker-a", to: "nested" },
        ],
    };
}

const FRESH = { known: true, stale: false, ageMs: 0 } as const;
const STALE = { known: true, stale: true, ageMs: 60_000 } as const;

function model(): FactoryGraphModel {
    return projectFactoryGraph(graph());
}

function render(overrides: Partial<Parameters<typeof FactoryGraphView>[0]> = {}): string {
    return renderToStaticMarkup(
        <FactoryGraphView
            model={model()}
            profile="work"
            freshness={FRESH}
            loading={false}
            error=""
            onRefresh={() => undefined}
            {...overrides}
        />
    );
}

afterEach(() => setLocale("en"));

describe("Factory graph rendering", () => {
    test("draws structural and message edges without body copy or a resting tooltip", () => {
        setLocale("en");
        const markup = render();
        expect(markup).toContain("Communication graph");
        expect(markup).toContain("First-level boundary");
        expect(markup).toContain('data-factory-graph-node="main"');
        expect(markup).toContain('data-factory-graph-node="worker-a"');
        expect(markup).toContain('data-factory-graph-node="nested:worker-a"');
        expect(markup).toContain('data-edge-kind="spawn"');
        expect(markup).toContain('data-edge-kind="message"');
        expect(markup).toContain("4 nodes");
        expect(markup).not.toContain(SECRET);
        expect(markup).not.toContain("data-factory-graph-tip");
        expect(markup).not.toContain("is-live");
        expect(markup).not.toContain("factory-graph-particle");
        expect(markup).not.toContain("<button");
        expect(markup).not.toMatch(/revive|steer|delete|spawn agent|stop agent/iu);
    });

    test("shows hover facts only for an inspectable active edge", () => {
        setLocale("en");
        const full = model();
        const message = full.edges.find((edge) => edge.kind === "message")!;
        const hovered = render({ activeEdgeId: message.id, onHoverEdge: () => undefined });
        expect(hovered).toContain('data-factory-graph-tip="message"');
        expect(hovered).toContain("<dt>From</dt>");
        expect(hovered).toContain("<dd>Owner</dd>");
        expect(hovered).toContain("<dt>To</dt>");
        expect(hovered).toContain("<dd>Builder</dd>");
        expect(hovered).toContain("<dt>Seq</dt>");
        expect(hovered).toContain("<dd>1</dd>");
        expect(hovered).toContain("<dt>Time</dt>");
        expect(hovered).toContain("<dt>Summary</dt>");
        expect(hovered).toContain("1 message · #Core");
        expect(hovered).not.toContain(SECRET);

        const aggregate = full.edges.find((edge) => edge.kind === "aggregate")!;
        const gated = render({ activeEdgeId: aggregate.id, onHoverEdge: () => undefined });
        expect(gated).not.toContain("data-factory-graph-tip");
        expect(render({ activeEdgeId: "missing" })).not.toContain("data-factory-graph-tip");
    });

    test("renders profile, loading, empty, error, and stale states", () => {
        setLocale("en");
        const loading = render({ model: undefined, loading: true });
        expect(loading).toContain('data-factory-graph-state="loading"');
        expect(loading).toContain('data-factory-graph-profile="work"');
        expect(loading).toContain("Loading the communication graph…");
        const empty = render({
            model: { ...model(), nodes: [], edges: [], clusters: [], events: [] },
        });
        expect(empty).toContain('data-factory-graph-state="empty"');
        expect(empty).toContain("No agent relationships to plot");
        const error = render({ model: undefined, error: "graph unavailable" });
        expect(error).toContain('data-factory-graph-state="error"');
        expect(error).toContain("graph unavailable");
        expect(error).toContain(">Retry</button>");
        const stale = render({ freshness: STALE });
        expect(stale).toContain('data-factory-graph-state="stale"');
        expect(stale).toContain(">Stale<");
        expect(stale).toContain("has not refreshed since");
    });

    test("renders one-shot particles for live events and a static flash for reduced motion", () => {
        setLocale("en");
        const full = model();
        const first = full.events[0]!;
        const live = render({ liveEventKeys: new Set([first.key]) });
        expect(live).toContain('data-factory-graph-live="particle"');
        expect(live).toContain("is-live");
        expect(live).not.toContain(SECRET);
        const still = render({ liveEventKeys: new Set([first.key]), reducedMotion: true });
        expect(still).toContain('data-factory-graph-reduced-motion="true"');
        expect(still).not.toContain('data-factory-graph-live="particle"');
        expect(still).toContain("is-live");
    });

    test("keeps nested rollups read-only and non-interactive", () => {
        setLocale("en");
        const markup = render();
        expect(markup).toContain('data-factory-graph-node="nested:worker-a"');
        expect(markup).toContain('data-factory-graph-readonly="true"');
        expect(markup).toContain('data-factory-boundary="nested"');
        expect(markup).not.toContain('role="button"');
    });
});
