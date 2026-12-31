/**
 * Pure projections for the personal Factory page.
 *
 * The page has no factory store of its own: agents come from the existing
 * active-Team graph and work items from the existing board gateway. These
 * helpers only shape that read-only data for display, so the prototype stays
 * a projection rather than a second source of truth.
 */
import type {
    OpsAttentionItem,
    OpsBoardCard,
    TeamAgentNode,
    TeamGraphCluster,
    TeamGraphReadModel,
} from "@linxiraos/pages-contract";
import { BOARD_COLUMNS } from "./boardGateway";
import { isAgentNode } from "./teamGraph";
import { teamHomeClusters, teamHomeWorkerFacts } from "./teamHome";

/** Coarse agent classes the personal Factory tree exposes. */
export type FactoryAgentTier = "main" | "long-lived" | "ephemeral";

/**
 * First-level communication boundary. The Factory surface talks only to the
 * main and its first-level workers; deeper agents are aggregate structure.
 */
export type FactoryAgentBoundary = "main" | "first-level" | "nested";

export interface FactoryAgentEntry {
    readonly agent: TeamAgentNode;
    readonly tier: FactoryAgentTier;
    readonly boundary: FactoryAgentBoundary;
    /** Nesting depth for tree indentation; the top-level main is 0. */
    readonly depth: number;
    /** Structural parent display name, when the producer supplied one. */
    readonly parentName?: string;
}

export interface FactoryAgentGroup {
    readonly cluster: TeamGraphCluster;
    readonly agents: readonly FactoryAgentEntry[];
}

/**
 * One stage definition for the work-item projection.
 *
 * This is the extension point for an organization `BoardSchema`: a later
 * schema can supply dynamic stage ids, labels and counts without changing the
 * Factory page or adding a second board format. Today the board gateway emits
 * the three built-in columns, whose labels still come from the data (`id`) and
 * the shared dictionary (`labelKey`).
 */
export interface FactoryStageDefinition {
    readonly id: string;
    /** Existing terminal dictionary key for the stage label. */
    readonly labelKey?: string;
    /** Literal label for an org-defined stage that has no dictionary key. */
    readonly label?: string;
}

export const FACTORY_DEFAULT_STAGES: readonly FactoryStageDefinition[] = BOARD_COLUMNS.map((column) => ({
    id: column,
    labelKey: `board.column.${column}`,
}));

export interface FactoryBoardStage extends FactoryStageDefinition {
    readonly cards: readonly OpsBoardCard[];
}

/**
 * Project cards into ordered stages. Cards outside the supplied schema get a
 * data-derived stage instead of disappearing, so a legacy or org card is never
 * silently hidden.
 */
export function factoryBoardStages(
    cards: readonly OpsBoardCard[],
    definitions: readonly FactoryStageDefinition[] = FACTORY_DEFAULT_STAGES
): FactoryBoardStage[] {
    const stages: Array<FactoryStageDefinition & { cards: OpsBoardCard[] }> = definitions.map((definition) => ({
        ...definition,
        cards: [],
    }));
    const byId = new Map<string, FactoryStageDefinition & { cards: OpsBoardCard[] }>(
        stages.map((stage) => [stage.id, stage])
    );
    for (const card of cards) {
        let stage = byId.get(card.column);
        if (stage === undefined) {
            stage = { id: card.column, label: card.column, cards: [] };
            stages.push(stage);
            byId.set(card.column, stage);
        }
        stage.cards.push(card);
    }
    return stages;
}

function compareAgents(a: TeamAgentNode, b: TeamAgentNode): number {
    const aOwner = a.kind === "agent" && a.role === "owner";
    const bOwner = b.kind === "agent" && b.role === "owner";
    return (
        Number(bOwner) - Number(aOwner) ||
        Number(b.status === "running") - Number(a.status === "running") ||
        a.displayName.localeCompare(b.displayName) ||
        a.nodeId.localeCompare(b.nodeId)
    );
}

/** Tier from the same persisted lifecycle facts Team Home uses. */
export function factoryAgentTier(agent: TeamAgentNode): FactoryAgentTier {
    if (agent.kind === "agent") return "main";
    return teamHomeWorkerFacts(agent).isPersistent ? "long-lived" : "ephemeral";
}

function parentIds(graph: TeamGraphReadModel): ReadonlyMap<string, string> {
    const parents = new Map<string, string>();
    for (const node of graph.nodes) {
        if (node.parentNodeId !== undefined) parents.set(node.nodeId, node.parentNodeId);
    }
    for (const edge of graph.edges) {
        if (edge.kind === "spawn" && !parents.has(edge.to)) parents.set(edge.to, edge.from);
    }
    return parents;
}

/**
 * Agent tree grouped by the existing Team cluster order. Mains are roots;
 * workers nest under their structural parent (or spawn edge) when the graph
 * supplies one, and otherwise stay visible as roots. Cycles fall back to a
 * sorted root pass so no agent is dropped.
 */
export function factoryAgentGroups(graph: TeamGraphReadModel): FactoryAgentGroup[] {
    const parents = parentIds(graph);
    const groups: FactoryAgentGroup[] = [];
    for (const cluster of teamHomeClusters(graph)) {
        const nodes = graph.nodes.filter(
            (node): node is TeamAgentNode => isAgentNode(node) && node.clusterId === cluster.clusterId
        );
        if (nodes.length === 0) continue;
        const byId = new Map(nodes.map((agent) => [agent.nodeId, agent]));
        const children = new Map<string, TeamAgentNode[]>();
        const roots: TeamAgentNode[] = [];
        for (const agent of nodes) {
            const parent = byId.get(parents.get(agent.nodeId) ?? "");
            if (parent === undefined) roots.push(agent);
            else {
                const siblings = children.get(parent.nodeId) ?? [];
                siblings.push(agent);
                children.set(parent.nodeId, siblings);
            }
        }
        for (const siblings of children.values()) siblings.sort(compareAgents);
        roots.sort(compareAgents);
        const agents: FactoryAgentEntry[] = [];
        const seen = new Set<string>();
        const visit = (agent: TeamAgentNode, depth: number) => {
            if (seen.has(agent.nodeId)) return;
            seen.add(agent.nodeId);
            const parent = byId.get(parents.get(agent.nodeId) ?? "");
            agents.push({
                agent,
                tier: factoryAgentTier(agent),
                boundary:
                    agent.kind === "agent"
                        ? "main"
                        : parent !== undefined
                          ? parent.kind === "agent"
                              ? "first-level"
                              : "nested"
                          : agent.role === "worker"
                            ? "first-level"
                            : "nested",
                depth,
                ...(parent ? { parentName: parent.displayName } : {}),
            });
            for (const child of children.get(agent.nodeId) ?? []) visit(child, depth + 1);
        };
        for (const root of roots) visit(root, 0);
        for (const agent of [...nodes].sort(compareAgents)) visit(agent, 0);
        groups.push({ cluster, agents });
    }
    return groups;
}

export interface FactoryFreshness {
    readonly known: boolean;
    readonly stale: boolean;
    readonly ageMs?: number;
}

/** Host graph freshness; an unparseable timestamp is unknown, never "stale". */
export function factoryFreshness(
    generatedAt: string | undefined,
    now: number,
    staleAfterMs = 30_000
): FactoryFreshness {
    const at = generatedAt === undefined ? Number.NaN : Date.parse(generatedAt);
    if (!Number.isFinite(at)) return { known: false, stale: false };
    const ageMs = Math.max(0, now - at);
    return { known: true, ageMs, stale: ageMs > staleAfterMs };
}

/** One real needs-you row plus the agent the graph says owns that session. */
export interface FactoryAttentionRow {
    readonly item: OpsAttentionItem;
    /** Resolved display name from the graph; absent when the graph has no match. */
    readonly agentName?: string;
}

/**
 * Pair the host's dialog rows with the graph by session id. No session is
 * invented: a row the graph cannot place keeps only its own opaque id.
 */
export function factoryAttentionRows(
    items: readonly OpsAttentionItem[],
    graph: TeamGraphReadModel | undefined
): FactoryAttentionRow[] {
    const agentsBySession = new Map<string, string>();
    for (const node of graph?.nodes ?? []) {
        if (!isAgentNode(node) || node.sessionId === undefined) continue;
        if (!agentsBySession.has(node.sessionId)) agentsBySession.set(node.sessionId, node.displayName);
    }
    return items.map((item) => {
        const agentName = agentsBySession.get(item.sessionId);
        return { item, ...(agentName === undefined ? {} : { agentName }) };
    });
}
