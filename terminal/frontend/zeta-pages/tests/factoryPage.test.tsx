/**
 * Personal Factory rendering: one Host profile, the existing Team graph shape,
 * the body-free work projection, and the honest "needs you" queue. No action
 * controls and no invented needs-you items are allowed on this surface.
 */
import type {
    OpsAttentionItem,
    OpsBoardWork,
    StatsDashboardReadModel,
    TeamAgentNode,
    TeamGraphReadModel,
    TokenUsageReadModel,
} from "@linxiraos/pages-contract";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, test } from "vitest";
import { setLocale } from "../../i18n";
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
                sessionId: "session-main" as never,
                workspaceName: "zeta",
            }),
            agent({
                nodeId: "worker",
                displayName: "Builder",
                parentNodeId: "main",
                status: "running",
                sessionId: "session-worker" as never,
                activity: "building the Factory page",
                worker: { role: "ui", lifecycle: "resident", model: "model-a", usageReporting: "aggregate-only" },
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

/** Timeline shared by the board completion and the rendered clock. */
const NOW = Date.parse("2026-12-31T10:00:05.000Z");
const COMPLETED_NOW = new Date(NOW).toISOString();

function card(overrides: Partial<OpsBoardWork["cards"][number]> & Pick<OpsBoardWork["cards"][number], "id" | "title">) {
    return {
        column: "todo",
        tags: [],
        assignee: "user" as const,
        due: null,
        completedAt: null,
        completedBy: null,
        file: `${overrides.id}.md`,
        ...overrides,
    };
}

function work(): OpsBoardWork {
    return {
        cards: [
            card({ id: "a", title: "Plan rollout", column: "todo", tags: ["ops"] }),
            card({ id: "b", title: "Ship prototype", column: "doing", assignee: "agent", due: "2026-12-31" }),
            card({
                id: "c",
                title: "Write notes",
                column: "done",
                assignee: "agent",
                completedAt: COMPLETED_NOW,
                completedBy: "Builder",
            }),
        ],
        warnings: [],
    };
}

function localDay(offset: number): string {
    const date = new Date(NOW);
    const shifted = new Date(date.getFullYear(), date.getMonth(), date.getDate() + offset);
    const month = String(shifted.getMonth() + 1).padStart(2, "0");
    const day = String(shifted.getDate()).padStart(2, "0");
    return `${shifted.getFullYear()}-${month}-${day}`;
}

function usage(): TokenUsageReadModel {
    return {
        generatedAt: COMPLETED_NOW,
        days: [
            { date: localDay(0), totalTokens: 120 },
            { date: localDay(-1), totalTokens: 80 },
        ],
        models: [],
        byModel: [],
        hours: [],
    };
}

function dashboard(): StatsDashboardReadModel {
    return { available: true, url: "http://127.0.0.1:3456/#/overview?range=all" };
}

function needs(overrides: Partial<OpsAttentionItem> = {}): OpsAttentionItem {
    return {
        id: "dialog:session-worker:req-1",
        source: "session-dialog",
        method: "ask",
        sessionId: "session-worker" as never,
        since: "2026-12-31T09:59:00.000Z",
        ...overrides,
    };
}

function render(overrides: Partial<Parameters<typeof FactoryPageView>[0]> = {}): string {
    return renderToStaticMarkup(
        <FactoryPageView
            graph={graph()}
            graphLoading={false}
            graphError=""
            work={work()}
            workLoading={false}
            workError=""
            usage={usage()}
            usageLoading={false}
            usageError=""
            dashboard={dashboard()}
            dashboardError=""
            identity={{ profile: "work", hostname: "build-box", version: "1.2.3" }}
            needsYou={[]}
            needsError=""
            now={NOW}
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

    test("renders an honest empty needs-you queue with no invented rows", () => {
        setLocale("en");
        const markup = render();
        expect(markup).toContain("Needs you");
        expect(markup).toContain('data-factory-needs="empty"');
        expect(markup).toContain("Nothing is waiting on you.");
        expect(markup).not.toContain('data-factory-need="');
        expect(markup).not.toContain("Not wired yet");
    });

    test("renders only real producer rows in needs-you", () => {
        setLocale("en");
        const markup = render({
            needsYou: [
                needs(),
                needs({ id: "dialog:elsewhere:req-2", sessionId: "elsewhere" as never, method: "confirm" }),
            ],
        });
        expect(markup).toContain('data-factory-needs="live"');
        expect(markup).toContain('data-factory-need="ask"');
        expect(markup).toContain('data-factory-need="confirm"');
        expect(markup).toContain("Question");
        expect(markup).toContain("Confirmation");
        // The graph resolves the first row to the real agent; an unresolved
        // session keeps its own opaque id instead of a guessed name.
        expect(markup).toContain("Builder");
        expect(markup).toContain("elsewhere");
        expect(markup).toContain("Real producer only");
    });

    test("shows a producer gap instead of an empty needs-you claim", () => {
        setLocale("en");
        const markup = render({
            needsError: "The live-session dialog producer did not answer; needs-you is unknown.",
            needsYou: [],
        });
        expect(markup).toContain('data-factory-needs="unavailable"');
        expect(markup).toContain("needs-you is unknown");
        expect(markup).toContain(">Retry</button>");
        expect(markup).not.toContain("Nothing is waiting on you.");
    });

    test("renders loading, empty, error, and stale states", () => {
        setLocale("en");
        expect(render({ graph: undefined, work: undefined, graphLoading: true, workLoading: true })).toContain(
            "Loading Factory…"
        );
        expect(render({ graph: { ...graph(), nodes: [], clusters: [] }, work: undefined })).toContain(
            "No agents are currently registered for this Host profile."
        );
        const errors = render({ graphError: "graph unavailable", workError: "board unavailable" });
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

    test("marks the graph stale from the host's own stale window", () => {
        setLocale("en");
        const fresh = render({ staleAfterMs: 60_000, now: Date.parse("2026-12-31T10:00:30.000Z") });
        expect(fresh).not.toContain(">Stale<");
        const stale = render({ staleAfterMs: 1_000, now: Date.parse("2026-12-31T10:00:30.000Z") });
        expect(stale).toContain(">Stale<");
    });

    test("renders leadership cards with the worker source, token trend, and report links", () => {
        setLocale("en");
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
        const markup = render({ graph: { ...source, nodes } });
        expect(markup).toContain('data-factory-overview="leadership"');
        expect(markup).toContain('data-factory-kpi="completed"');
        expect(markup).toContain('data-factory-completed="today">1</strong>');
        expect(markup).toContain('data-factory-completed="week">1</strong>');
        expect(markup).toContain('data-factory-output-kind="named"');
        expect(markup).toContain('data-factory-output-source="external:codex"');
        expect(markup).toContain('data-factory-source="external:codex"');
        expect(markup).toContain("Usage not reported / not applicable");
        expect(markup).toContain('data-factory-trend="tokens-and-done"');
        expect(markup).toContain("No model call · no token cost");
        expect(markup).toContain('data-factory-report="daily"');
        expect(markup).toContain('href="http://127.0.0.1:3456/api/stats/report?period=daily"');
        expect(markup).toContain('data-factory-report="weekly"');
        expect(markup).toContain('data-factory-report="monthly"');
        expect(markup).not.toContain(">Spawn<");
        expect(markup).not.toContain(">Stop<");
    });

    test("shows source gaps instead of zero counts or guessed report links", () => {
        setLocale("en");
        const markup = render({
            work: undefined,
            workError: "board unavailable",
            graph: undefined,
            graphError: "graph unavailable",
            usage: undefined,
            usageError: "usage unavailable",
            dashboard: { available: false, reason: "no stats dashboard" },
        });
        expect(markup).toContain('data-factory-completed="today">—</strong>');
        expect(markup).toContain("completed counts are unavailable");
        expect(markup).toContain("worker progress is unavailable");
        expect(markup).toContain("usage unavailable");
        expect(markup).toContain("no stats dashboard");
        expect(markup).not.toContain("data-factory-report=");
    });
});
