/**
 * Personal Factory rendering: one Host profile, the existing Team graph shape,
 * the existing board snapshot, and the read-only boundary. No action controls
 * and no invented "Needs you" items are allowed on this prototype.
 */
import type { TeamAgentNode, TeamGraphReadModel } from "@linxiraos/pages-contract";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, test } from "vitest";
import { setLocale } from "../../i18n";
import type { BoardCard, BoardSnapshot } from "../boardGateway";
import { FactoryPageView } from "../FactoryPage";

afterEach(() => setLocale("en"));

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
        clusters: [{ clusterId: "team:a", kind: "team", label: "Core Team", teamId: "a", memberCount: 3 }],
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
                workspaceName: "zeta",
            }),
            agent({
                nodeId: "worker",
                displayName: "Builder",
                parentNodeId: "main",
                status: "running",
                activity: "building the Factory page",
                worker: { role: "ui", lifecycle: "resident", model: "model-a" },
            }),
            agent({
                nodeId: "nested",
                displayName: "Helper",
                parentNodeId: "worker",
                worker: { lifecycle: "ephemeral" },
            }),
        ],
        edges: [
            { edgeId: "e1", kind: "spawn", from: "main", to: "worker" },
            { edgeId: "e2", kind: "spawn", from: "worker", to: "nested" },
        ],
    };
}

function card(overrides: Partial<BoardCard> & Pick<BoardCard, "id" | "title" | "column">): BoardCard {
    return {
        tags: [],
        assignee: "user",
        due: null,
        body: "",
        file: `${overrides.id}.md`,
        ...overrides,
    };
}

function board(): BoardSnapshot {
    return {
        cwd: "/repo/zeta",
        cards: [
            card({ id: "a", title: "Plan rollout", column: "todo", tags: ["ops"] }),
            card({ id: "b", title: "Ship prototype", column: "doing", assignee: "agent", due: "2026-12-31" }),
            card({ id: "c", title: "Write notes", column: "done" }),
        ],
        warnings: [],
    };
}

function render(overrides: Partial<Parameters<typeof FactoryPageView>[0]> = {}): string {
    return renderToStaticMarkup(
        <FactoryPageView
            graph={graph()}
            graphLoading={false}
            graphError=""
            board={board()}
            boardLoading={false}
            boardError=""
            identity={{ profile: "work", hostname: "build-box", version: "1.2.3" }}
            now={Date.parse("2026-12-31T10:00:05.000Z")}
            homeHref="/home"
            teamHref="/team"
            boardHref="/board"
            onRefresh={() => {}}
            {...overrides}
        />
    );
}

describe("Factory page rendering", () => {
    test("shows the active Host profile, identity, and read-only links", () => {
        setLocale("en");
        const markup = render();
        expect(markup).toContain("Factory · My agents");
        expect(markup).toContain('data-factory-graph="read-only"');
        expect(markup).toContain("Communication graph");
        expect(markup).toContain('data-factory-profile="work"');
        expect(markup).toContain("build-box");
        expect(markup).toContain("Reads are scoped to the active Host profile");
        expect(markup).toContain('href="/home"');
        expect(markup).toContain('href="/team"');
        expect(markup).toContain('href="/board"');
        expect(markup).toContain(">Refresh</button>");
    });

    test("renders the existing agent graph with tiers, activity, and parentage", () => {
        setLocale("en");
        const markup = render();
        expect(markup).toContain("My agents");
        expect(markup).toContain("Core Team");
        expect(markup).toContain("Owner");
        expect(markup).toContain("Builder");
        expect(markup).toContain("Helper");
        expect(markup).toContain(">Main<");
        expect(markup).toContain(">Long-lived<");
        expect(markup).toContain(">Ephemeral<");
        expect(markup).toContain("Under Owner");
        expect(markup).toContain("Under Builder");
        expect(markup).toContain("building the Factory page");
        expect(markup).toContain("model-a");
        expect(markup).toContain(">Running<");
        expect(markup).toContain(">Idle<");
    });

    test("labels the first-level boundary and keeps nested agents read-only", () => {
        setLocale("en");
        const markup = render();
        expect(markup).toContain("First-level boundary");
        expect(markup).toContain("Factory communicates only with first-level workers");
        expect(markup).toContain("Nested · read-only");
        expect(markup).toContain('data-factory-boundary="first-level"');
        expect(markup).toContain('data-factory-boundary="nested"');
    });

    test("renders existing board columns as read-only links to the board", () => {
        setLocale("en");
        const markup = render();
        expect(markup).toContain(">To do<");
        expect(markup).toContain(">Doing<");
        expect(markup).toContain(">Done<");
        expect(markup).toContain("Plan rollout");
        expect(markup).toContain("Ship prototype");
        expect(markup).toContain("Write notes");
        expect(markup).toContain("2026-12-31");
        expect(markup).toContain('class="factory-card"');
        expect(markup).toMatch(/<a[^>]*class="factory-card"[^>]*href="\/board"/u);
        expect(markup).not.toContain(">Edit<");
        expect(markup).not.toContain(">Delete<");
        expect(markup).not.toContain(">Spawn<");
        expect(markup).not.toContain(">Stop<");
        expect(markup).not.toContain(">Approve<");
    });

    test("shows an honest not-wired note instead of fake needs-you items", () => {
        setLocale("en");
        const markup = render();
        expect(markup).toContain("Needs you");
        expect(markup).toContain("Not wired yet");
        expect(markup).toContain('data-factory-needs="not-wired"');
    });

    test("renders loading, empty, error, and stale states", () => {
        setLocale("en");
        expect(render({ graph: undefined, board: undefined, graphLoading: true, boardLoading: true })).toContain(
            "Loading Factory…"
        );
        expect(render({ graph: { ...graph(), nodes: [], clusters: [] }, board: undefined })).toContain(
            "No agents are currently registered for this Host profile."
        );
        const errors = render({ graphError: "graph unavailable", boardError: "board unavailable" });
        expect(errors).toContain("graph unavailable");
        expect(errors).toContain("board unavailable");
        expect(errors).toContain(">Retry</button>");
        const stale = render({ now: Date.parse("2026-12-31T10:05:00.000Z") });
        expect(stale).toContain(">Stale<");
        expect(stale).toContain("has not refreshed since");
    });

    test("renders a single profile and never invents a profile selector", () => {
        setLocale("en");
        const markup = render({ identity: { profile: "personal", hostname: "home-box" } });
        expect(markup).toContain('data-factory-profile="personal"');
        expect(markup.match(/data-factory-profile=/gu)).toHaveLength(1);
        expect(markup).not.toContain("<select");
    });
});
