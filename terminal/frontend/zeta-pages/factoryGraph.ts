/**
 * Pure projection for the personal Factory communication/evolution graph.
 *
 * Every node and edge comes from the existing `team.graph.get` snapshot:
 * `parentNodeId`/`spawn` relationships define the structural tree, and room
 * events with explicit first-level recipients define message edges. Nested
 * descendants are rolled up into one read-only aggregate per first-level
 * worker, so the graph never exposes a main↔grandchild address or edge.
 *
 * There is no second store, scheduler, backend field, or inferred member. The
 * renderer only draws what this module returns.
 */
import type { TeamAgentNode, TeamGraphReadModel, TeamNodeStatus, TeamRoomNode } from "@linxiraos/pages-contract";
import type { FactoryAgentTier } from "./factoryModel";
import { factoryAgentTier } from "./factoryModel";
import { isAgentNode } from "./teamGraph";
import { teamHomeClusters } from "./teamHome";

/** Bounded graph size; larger Team graphs are truncated honestly, never mined. */
export const FACTORY_GRAPH_MAX_NODES = 120;
/** Bounded edge count kept by the projection. */
export const FACTORY_GRAPH_MAX_EDGES = 240;
/** Bounded message-event count used for one-shot flashes. */
export const FACTORY_GRAPH_MAX_EVENTS = 160;
/** Recent room events read per room; the Host already caps this tail. */
export const FACTORY_GRAPH_MAX_ROOM_EVENTS = 16;
/** Distinct explicit recipients considered for one room event. */
export const FACTORY_GRAPH_MAX_TARGETS = 16;

export type FactoryGraphNodeKind = "main" | "worker" | "nested";
export type FactoryGraphBoundary = "main" | "first-level" | "nested";
export type FactoryGraphEdgeKind = "parent" | "spawn" | "delegation" | "message" | "aggregate";

/** One rendered agent node, or one aggregate of nested descendants. */
export interface FactoryGraphNode {
    readonly id: string;
    readonly kind: FactoryGraphNodeKind;
    readonly boundary: FactoryGraphBoundary;
    readonly label: string;
    readonly shortLabel: string;
    readonly clusterId: string;
    readonly depth: number;
    readonly tier?: FactoryAgentTier;
    readonly status?: TeamNodeStatus;
    readonly parentId?: string;
    readonly agentId?: string;
    readonly model?: string;
    readonly nestedCount?: number;
    /** Nested rollups are display-only and never an address or an action. */
    readonly readOnly: boolean;
}

/** One structural or communication edge. */
export interface FactoryGraphEdge {
    readonly id: string;
    readonly kind: FactoryGraphEdgeKind;
    readonly from: string;
    readonly to: string;
    /** Latest room sequence for a message edge; absent on structural edges. */
    readonly seq?: number;
    /** Latest event time for messages, creation time for structural edges. */
    readonly time?: string;
    /** Existing assignment/activity text for structural edges; never a body. */
    readonly summary?: string;
    /** Number of messages for a message edge, or nested agents for a rollup. */
    readonly count?: number;
    /** Display name of the room that produced a message edge. */
    readonly roomName?: string;
    readonly readOnly: boolean;
}

/** One accepted room event, used only to attach a one-shot particle/flash. */
export interface FactoryGraphEvent {
    readonly key: string;
    readonly edgeId: string;
    readonly seq: number;
    readonly sentAt: string;
    readonly from: string;
    readonly to: string;
}

export interface FactoryGraphCluster {
    readonly clusterId: string;
    readonly kind: "team" | "unassigned";
    readonly label?: string;
}

export interface FactoryGraphModel {
    readonly generatedAt: string;
    readonly clusters: readonly FactoryGraphCluster[];
    readonly nodes: readonly FactoryGraphNode[];
    readonly edges: readonly FactoryGraphEdge[];
    readonly events: readonly FactoryGraphEvent[];
    readonly truncated: boolean;
}

export interface FactoryGraphEdgeDetail {
    readonly kind: FactoryGraphEdgeKind;
    readonly from: string;
    readonly to: string;
    readonly seq?: number;
    readonly time?: string;
    readonly summary?: string;
    readonly count?: number;
    readonly roomName?: string;
}

export interface FactoryGraphLayoutNode extends FactoryGraphNode {
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
    readonly clusterIndex: number;
}

export interface FactoryGraphLayoutCluster {
    readonly clusterId: string;
    readonly kind: "team" | "unassigned";
    readonly label?: string;
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
}

export interface FactoryGraphLayoutEdge extends FactoryGraphEdge {
    readonly path: string;
    readonly labelX: number;
    readonly labelY: number;
}

export interface FactoryGraphLayout {
    readonly width: number;
    readonly height: number;
    readonly nodes: readonly FactoryGraphLayoutNode[];
    readonly edges: readonly FactoryGraphLayoutEdge[];
    readonly clusters: readonly FactoryGraphLayoutCluster[];
    readonly nodeById: ReadonlyMap<string, FactoryGraphLayoutNode>;
}

const NODE_WIDTH = 150;
const NODE_HEIGHT = 48;
const ROW_GAP = 74;
const SIBLING_GAP = 16;
const CLUSTER_GAP = 44;
const CLUSTER_HEADER = 26;
const PADDING = 22;
const MIN_CLUSTER_WIDTH = 190;

function compareText(left: string, right: string): number {
    return left < right ? -1 : left > right ? 1 : 0;
}

function truncate(value: string, max: number): string {
    const trimmed = value.trim();
    return trimmed.length <= max ? trimmed : `${trimmed.slice(0, Math.max(1, max - 1))}…`;
}

function oneLine(value: string | undefined, max: number): string | undefined {
    if (value === undefined) return undefined;
    const normalized = value.replace(/\s+/gu, " ").trim();
    return normalized === "" ? undefined : truncate(normalized, max);
}

function sortAgents(left: TeamAgentNode, right: TeamAgentNode): number {
    const leftOwner = left.kind === "agent" && left.role === "owner";
    const rightOwner = right.kind === "agent" && right.role === "owner";
    return (
        Number(rightOwner) - Number(leftOwner) ||
        Number(left.kind === "subagent") - Number(right.kind === "subagent") ||
        Number(right.status === "running") - Number(left.status === "running") ||
        left.displayName.localeCompare(right.displayName) ||
        left.nodeId.localeCompare(right.nodeId)
    );
}

function sortNodes(left: FactoryGraphNode, right: FactoryGraphNode): number {
    const leftRank = left.kind === "main" ? 0 : left.kind === "worker" ? 1 : 2;
    const rightRank = right.kind === "main" ? 0 : right.kind === "worker" ? 1 : 2;
    return (
        leftRank - rightRank ||
        Number(right.status === "running") - Number(left.status === "running") ||
        left.label.localeCompare(right.label) ||
        left.id.localeCompare(right.id)
    );
}

function sortEdges(left: FactoryGraphEdge, right: FactoryGraphEdge): number {
    const rank: Record<FactoryGraphEdgeKind, number> = {
        parent: 0,
        spawn: 1,
        delegation: 2,
        aggregate: 3,
        message: 4,
    };
    return rank[left.kind] - rank[right.kind] || left.id.localeCompare(right.id);
}

function isRoomNode(node: TeamGraphReadModel["nodes"][number]): node is TeamRoomNode {
    return node.kind === "db-room";
}

/**
 * Structural parent map from the fields the Host already sends. An explicit
 * `parentNodeId` wins; a spawn edge fills a missing parent. A parent from a
 * different cluster is ignored so one personal graph never crosses Team lanes.
 */
function parentMap(graph: TeamGraphReadModel): ReadonlyMap<string, string> {
    const agents = new Map(graph.nodes.filter(isAgentNode).map((agent) => [agent.nodeId, agent] as const));
    const parents = new Map<string, string>();
    for (const agent of agents.values()) {
        if (agent.kind !== "subagent" || agent.parentNodeId === undefined) continue;
        const parent = agents.get(agent.parentNodeId);
        if (parent === undefined || parent.nodeId === agent.nodeId) continue;
        if (parent.clusterId !== agent.clusterId) continue;
        parents.set(agent.nodeId, parent.nodeId);
    }
    const spawnEdges = graph.edges
        .filter((edge) => edge.kind === "spawn")
        .sort((left, right) => left.edgeId.localeCompare(right.edgeId));
    for (const edge of spawnEdges) {
        if (parents.has(edge.to)) continue;
        const from = agents.get(edge.from);
        const to = agents.get(edge.to);
        if (from === undefined || to === undefined || from.nodeId === to.nodeId) continue;
        if (to.kind !== "subagent" || from.clusterId !== to.clusterId) continue;
        parents.set(edge.to, edge.from);
    }
    return parents;
}

function boundaryFor(agent: TeamAgentNode, parent: TeamAgentNode | undefined): FactoryGraphBoundary {
    if (agent.kind === "agent") return "main";
    if (parent?.kind === "agent") return "first-level";
    if (parent === undefined) return agent.role === "worker" ? "first-level" : "nested";
    return "nested";
}

function firstLevelAncestor(
    agent: TeamAgentNode,
    parents: ReadonlyMap<string, string>,
    byId: ReadonlyMap<string, TeamAgentNode>,
    boundaries: ReadonlyMap<string, FactoryGraphBoundary>
): TeamAgentNode | undefined {
    let cursor = parents.get(agent.nodeId);
    const seen = new Set<string>([agent.nodeId]);
    while (cursor !== undefined) {
        if (seen.has(cursor)) return undefined;
        seen.add(cursor);
        const current = byId.get(cursor);
        if (current === undefined) return undefined;
        if (boundaries.get(current.nodeId) === "first-level") return current;
        if (boundaries.get(current.nodeId) === "main") return undefined;
        cursor = parents.get(current.nodeId);
    }
    return undefined;
}

function buildClusterProjection(
    graph: TeamGraphReadModel,
    cluster: TeamGraphReadModel["clusters"][number],
    parents: ReadonlyMap<string, string>
): { readonly nodes: FactoryGraphNode[]; readonly edges: FactoryGraphEdge[] } {
    const agents = graph.nodes
        .filter((node): node is TeamAgentNode => isAgentNode(node) && node.clusterId === cluster.clusterId)
        .sort(sortAgents);
    if (agents.length === 0) return { nodes: [], edges: [] };
    const byId = new Map(agents.map((agent) => [agent.nodeId, agent] as const));
    const boundaries = new Map(
        agents.map((agent) => [agent.nodeId, boundaryFor(agent, byId.get(parents.get(agent.nodeId) ?? ""))] as const)
    );
    const nodes: FactoryGraphNode[] = [];
    const nestedByWorker = new Map<string, number>();
    let orphanNested = 0;
    for (const agent of agents) {
        const boundary = boundaries.get(agent.nodeId) ?? "nested";
        if (boundary === "nested") continue;
        const parentId = parents.get(agent.nodeId);
        const parent = parentId === undefined ? undefined : byId.get(parentId);
        const tier = factoryAgentTier(agent);
        nodes.push({
            id: agent.nodeId,
            kind: boundary === "main" ? "main" : "worker",
            boundary,
            label: agent.displayName,
            shortLabel: truncate(agent.displayName, 18),
            clusterId: agent.clusterId,
            depth: boundary === "main" ? 0 : 1,
            tier,
            status: agent.status,
            ...(parent === undefined ? {} : { parentId: parent.nodeId }),
            agentId: agent.agentId,
            ...(agent.worker?.model === undefined ? {} : { model: agent.worker.model }),
            readOnly: false,
        });
    }
    for (const agent of agents) {
        if (boundaries.get(agent.nodeId) !== "nested") continue;
        const ancestor = firstLevelAncestor(agent, parents, byId, boundaries);
        if (ancestor === undefined) {
            orphanNested += 1;
            continue;
        }
        nestedByWorker.set(ancestor.nodeId, (nestedByWorker.get(ancestor.nodeId) ?? 0) + 1);
    }
    for (const worker of nodes) {
        const count = nestedByWorker.get(worker.id);
        if (count === undefined || count === 0) continue;
        nodes.push({
            id: `nested:${worker.id}`,
            kind: "nested",
            boundary: "nested",
            label: `${count} nested`,
            shortLabel: `${count} nested`,
            clusterId: worker.clusterId,
            depth: 2,
            parentId: worker.id,
            nestedCount: count,
            readOnly: true,
        });
    }
    if (orphanNested > 0) {
        nodes.push({
            id: `nested:orphan:${cluster.clusterId}`,
            kind: "nested",
            boundary: "nested",
            label: `${orphanNested} nested`,
            shortLabel: `${orphanNested} nested`,
            clusterId: cluster.clusterId,
            depth: 1,
            nestedCount: orphanNested,
            readOnly: true,
        });
    }
    nodes.sort(sortNodes);

    const nodeById = new Map(nodes.map((node) => [node.id, node] as const));
    const agentById = new Map(agents.map((agent) => [agent.nodeId, agent] as const));
    const spawnPairs = new Set(
        graph.edges.filter((edge) => edge.kind === "spawn").map((edge) => `${edge.from}->${edge.to}`)
    );
    const edges: FactoryGraphEdge[] = [];
    for (const node of nodes) {
        if (node.kind === "main") continue;
        if (node.kind === "nested") {
            if (node.parentId === undefined || !nodeById.has(node.parentId)) continue;
            edges.push({
                id: `aggregate:${node.parentId}->${node.id}`,
                kind: "aggregate",
                from: node.parentId,
                to: node.id,
                count: node.nestedCount ?? 0,
                readOnly: true,
            });
            continue;
        }
        const parentId = node.parentId;
        if (parentId === undefined) continue;
        const parent = nodeById.get(parentId);
        if (parent === undefined || parent.kind !== "main") continue;
        const agent = agentById.get(node.id);
        const hasSpawn = spawnPairs.has(`${parent.id}->${node.id}`);
        const summary = oneLine(agent?.assignment, 120);
        const activity = oneLine(agent?.activity, 120);
        const edgeSummary = summary ?? activity;
        const created = agent?.createdAt;
        edges.push({
            id: `structural:${parent.id}->${node.id}`,
            kind: hasSpawn ? (summary === undefined ? "spawn" : "delegation") : "parent",
            from: parent.id,
            to: node.id,
            ...(created === undefined || created === "" ? {} : { time: created }),
            ...(edgeSummary === undefined ? {} : { summary: edgeSummary }),
            readOnly: false,
        });
    }
    return { nodes, edges };
}

function buildMessageEdges(
    graph: TeamGraphReadModel,
    nodes: readonly FactoryGraphNode[]
): { readonly edges: FactoryGraphEdge[]; readonly events: FactoryGraphEvent[]; readonly truncated: boolean } {
    const addressable = new Map<string, FactoryGraphNode>();
    for (const node of nodes) {
        if (node.agentId === undefined) continue;
        if (node.boundary !== "main" && node.boundary !== "first-level") continue;
        if (!addressable.has(node.agentId)) addressable.set(node.agentId, node);
    }
    if (addressable.size === 0) return { edges: [], events: [], truncated: false };
    const rooms = graph.nodes
        .filter((node): node is TeamRoomNode => isRoomNode(node))
        .sort((left, right) => left.nodeId.localeCompare(right.nodeId));
    const edgesById = new Map<string, FactoryGraphEdge>();
    const events: FactoryGraphEvent[] = [];
    const seenEventKeys = new Set<string>();
    let scanned = 0;
    let truncated = false;
    for (const room of rooms) {
        const roomEvents = Array.isArray(room.events) ? room.events : [];
        const tail = roomEvents.slice(Math.max(0, roomEvents.length - FACTORY_GRAPH_MAX_ROOM_EVENTS));
        for (const event of tail) {
            if (scanned >= FACTORY_GRAPH_MAX_EVENTS * 3) {
                truncated = true;
                break;
            }
            scanned += 1;
            const sender = addressable.get(event.senderId);
            if (sender === undefined) continue;
            const rawTargets = Array.isArray(event.targets) ? event.targets : [];
            if (rawTargets.length === 0) continue; // room default: no invented recipient
            const targets = [...new Set(rawTargets)]
                .filter((target): target is string => typeof target === "string" && target !== "")
                .slice(0, FACTORY_GRAPH_MAX_TARGETS)
                .sort(compareText);
            for (const targetId of targets) {
                const target = addressable.get(targetId);
                if (target === undefined || target.id === sender.id) continue;
                if (target.clusterId !== sender.clusterId) continue;
                const seq = Number.isFinite(event.seq) ? Math.trunc(event.seq) : 0;
                const sentAt = typeof event.sentAt === "string" ? event.sentAt : "";
                const edgeId = `message:${room.nodeId}:${sender.id}->${target.id}`;
                const existing = edgesById.get(edgeId);
                if (existing === undefined) {
                    edgesById.set(edgeId, {
                        id: edgeId,
                        kind: "message",
                        from: sender.id,
                        to: target.id,
                        seq,
                        ...(sentAt === "" ? {} : { time: sentAt }),
                        count: 1,
                        roomName: room.displayName,
                        readOnly: false,
                    });
                } else {
                    const latest =
                        seq > (existing.seq ?? -1) ||
                        (seq === (existing.seq ?? -1) && compareText(sentAt, existing.time ?? "") > 0);
                    edgesById.set(edgeId, {
                        ...existing,
                        count: (existing.count ?? 0) + 1,
                        ...(latest
                            ? {
                                  seq,
                                  ...(sentAt === "" ? {} : { time: sentAt }),
                              }
                            : {}),
                    });
                }
                const eventKey = `${room.nodeId}@${seq}@${sentAt}:${sender.id}->${target.id}`;
                if (!seenEventKeys.has(eventKey)) {
                    seenEventKeys.add(eventKey);
                    events.push({
                        key: eventKey,
                        edgeId,
                        seq,
                        sentAt,
                        from: sender.id,
                        to: target.id,
                    });
                }
            }
        }
        if (scanned >= FACTORY_GRAPH_MAX_EVENTS * 3) break;
    }
    events.sort(
        (left, right) =>
            compareText(left.sentAt, right.sentAt) || left.seq - right.seq || compareText(left.key, right.key)
    );
    if (events.length > FACTORY_GRAPH_MAX_EVENTS) {
        events.splice(0, events.length - FACTORY_GRAPH_MAX_EVENTS);
        truncated = true;
    }
    return { edges: [...edgesById.values()], events, truncated };
}

/**
 * Project the existing Team graph into the personal Factory graph. Nothing is
 * inferred: a node without a structural parent stays a root, a message needs an
 * explicit recipient, and nested descendants only contribute an aggregate.
 */
export function projectFactoryGraph(graph: TeamGraphReadModel): FactoryGraphModel {
    const parents = parentMap(graph);
    const clusterOrder = teamHomeClusters(graph);
    const projections = clusterOrder.map((cluster) => ({
        cluster,
        ...buildClusterProjection(graph, cluster, parents),
    }));
    const flatNodes = projections.flatMap((projection) => projection.nodes);
    const keptIds = new Set<string>();
    let truncated = graph.truncated === true;
    for (const node of flatNodes) {
        if (keptIds.size >= FACTORY_GRAPH_MAX_NODES) {
            truncated = true;
            break;
        }
        keptIds.add(node.id);
    }
    // Never keep an aggregate whose first-level parent was truncated away.
    for (const node of flatNodes) {
        if (node.kind !== "nested" || node.parentId === undefined) continue;
        if (keptIds.has(node.id) && !keptIds.has(node.parentId)) keptIds.delete(node.id);
    }
    const nodes = flatNodes.filter((node) => keptIds.has(node.id)).sort(sortNodes);
    const structuralEdges = projections
        .flatMap((projection) => projection.edges)
        .filter((edge) => keptIds.has(edge.from) && keptIds.has(edge.to));
    const messages = buildMessageEdges(graph, nodes);
    const allEdges = [...structuralEdges, ...messages.edges].sort(sortEdges);
    const keptEdges = allEdges.slice(0, FACTORY_GRAPH_MAX_EDGES);
    if (keptEdges.length < allEdges.length) truncated = true;
    const keptEdgeIds = new Set(keptEdges.map((edge) => edge.id));
    const events = messages.events.filter((event) => keptEdgeIds.has(event.edgeId));
    if (messages.truncated) truncated = true;
    const nodeCounts = new Map<string, number>();
    for (const node of nodes) nodeCounts.set(node.clusterId, (nodeCounts.get(node.clusterId) ?? 0) + 1);
    const clusters: FactoryGraphCluster[] = [];
    for (const cluster of clusterOrder) {
        const count = nodeCounts.get(cluster.clusterId) ?? 0;
        if (count === 0) continue;
        clusters.push({
            clusterId: cluster.clusterId,
            kind: cluster.kind,
            ...(cluster.label === undefined ? {} : { label: cluster.label }),
        });
    }
    return {
        generatedAt: graph.generatedAt,
        clusters,
        nodes,
        edges: keptEdges,
        events,
        truncated,
    };
}

/** A structural or first-level message edge is hover-inspectable; a rollup is not. */
export function factoryGraphEdgeIsInspectable(edge: Pick<FactoryGraphEdge, "kind" | "readOnly">): boolean {
    return edge.kind !== "aggregate" && edge.readOnly !== true;
}

/**
 * Hover facts: kind/from/to/seq/time/summary. The event body is intentionally
 * absent — the model never stores it and the tooltip never reads it.
 */
export function factoryGraphEdgeDetail(
    edge: FactoryGraphEdge,
    nodes: ReadonlyMap<string, Pick<FactoryGraphNode, "id" | "label">>
): FactoryGraphEdgeDetail | undefined {
    const from = nodes.get(edge.from);
    const to = nodes.get(edge.to);
    if (from === undefined || to === undefined) return undefined;
    return {
        kind: edge.kind,
        from: from.label,
        to: to.label,
        ...(edge.seq === undefined ? {} : { seq: edge.seq }),
        ...(edge.time === undefined ? {} : { time: edge.time }),
        ...(edge.summary === undefined ? {} : { summary: edge.summary }),
        ...(edge.count === undefined ? {} : { count: edge.count }),
        ...(edge.roomName === undefined ? {} : { roomName: edge.roomName }),
    };
}

/** Stable keys of every real event currently present in the model. */
export function factoryGraphEventKeys(events: readonly FactoryGraphEvent[]): Set<string> {
    return new Set(events.map((event) => event.key));
}

/** Events not seen before; the caller records the returned keys as seen. */
export function factoryGraphNewEvents(
    events: readonly FactoryGraphEvent[],
    seen: ReadonlySet<string>
): FactoryGraphEvent[] {
    return events.filter((event) => !seen.has(event.key));
}

/** Curved SVG path between two layout nodes; `bend` separates overlapping kinds. */
export function factoryGraphEdgePath(
    from: Pick<FactoryGraphLayoutNode, "x" | "y" | "width" | "height">,
    to: Pick<FactoryGraphLayoutNode, "x" | "y" | "width" | "height">,
    bend = 0
): string {
    const round = (value: number): string => (Number.isFinite(value) ? value.toFixed(1) : "0");
    const safeBend = Number.isFinite(bend) ? bend : 0;
    if (Math.abs(from.y - to.y) < 1) {
        const rightward = to.x >= from.x;
        const x1 = from.x + (rightward ? from.width / 2 : -from.width / 2);
        const x2 = to.x + (rightward ? -to.width / 2 : to.width / 2);
        const y = from.y + from.height / 2;
        const lift = 26 + safeBend;
        return `M ${round(x1)} ${round(y)} C ${round(x1)} ${round(y - lift)}, ${round(x2)} ${round(y - lift)}, ${round(x2)} ${round(y)}`;
    }
    const x1 = from.x;
    const y1 = from.y + from.height;
    const x2 = to.x;
    const y2 = to.y;
    const midY = (y1 + y2) / 2;
    return `M ${round(x1)} ${round(y1)} C ${round(x1 + safeBend)} ${round(midY)}, ${round(x2 + safeBend)} ${round(midY)}, ${round(x2)} ${round(y2)}`;
}

function buildClusterTrees(
    nodes: readonly FactoryGraphNode[],
    clusterIndex: number
): { readonly placed: readonly FactoryGraphLayoutNode[]; readonly width: number; readonly maxDepth: number } {
    const byId = new Map(nodes.map((node) => [node.id, node] as const));
    const children = new Map<string, FactoryGraphNode[]>();
    const roots: FactoryGraphNode[] = [];
    for (const node of nodes) {
        if (node.parentId !== undefined && byId.has(node.parentId) && node.parentId !== node.id) {
            const siblings = children.get(node.parentId) ?? [];
            siblings.push(node);
            children.set(node.parentId, siblings);
        } else {
            roots.push(node);
        }
    }
    for (const siblings of children.values()) siblings.sort(sortNodes);
    roots.sort(sortNodes);
    const maxDepth = nodes.reduce((max, node) => Math.max(max, node.depth), 0);
    const placed: FactoryGraphLayoutNode[] = [];
    const widthOf = (node: FactoryGraphNode, seen: ReadonlySet<string>): number => {
        if (seen.has(node.id)) return NODE_WIDTH;
        const nextSeen = new Set(seen);
        nextSeen.add(node.id);
        const descendants = children.get(node.id) ?? [];
        if (descendants.length === 0) return NODE_WIDTH;
        const childWidths = descendants.map((child) => widthOf(child, nextSeen));
        return Math.max(
            NODE_WIDTH,
            childWidths.reduce((sum, width) => sum + width, 0) + SIBLING_GAP * (childWidths.length - 1)
        );
    };
    const assign = (node: FactoryGraphNode, left: number, seen: ReadonlySet<string>): FactoryGraphLayoutNode => {
        const width = widthOf(node, seen);
        const placedNode: FactoryGraphLayoutNode = {
            ...node,
            x: left + width / 2,
            y: node.depth * (NODE_HEIGHT + ROW_GAP),
            width: NODE_WIDTH,
            height: NODE_HEIGHT,
            clusterIndex,
        };
        placed.push(placedNode);
        const descendants = children.get(node.id) ?? [];
        if (descendants.length === 0) return placedNode;
        const nextSeen = new Set(seen);
        nextSeen.add(node.id);
        let cursor = left;
        for (const child of descendants) {
            const childWidth = widthOf(child, nextSeen);
            assign(child, cursor, nextSeen);
            cursor += childWidth + SIBLING_GAP;
        }
        return placedNode;
    };
    let cursor = 0;
    for (const root of roots) {
        const width = widthOf(root, new Set());
        assign(root, cursor, new Set());
        cursor += width + SIBLING_GAP;
    }
    return {
        placed,
        width: Math.max(MIN_CLUSTER_WIDTH, cursor - SIBLING_GAP),
        maxDepth,
    };
}

/** Deterministic tidy-tree layout; the renderer draws exactly these nodes/edges. */
export function factoryGraphLayout(model: FactoryGraphModel): FactoryGraphLayout {
    const nodes: FactoryGraphLayoutNode[] = [];
    const clusters: FactoryGraphLayoutCluster[] = [];
    let clusterX = PADDING;
    let maxHeight = PADDING * 2 + CLUSTER_HEADER + NODE_HEIGHT;
    for (const [clusterIndex, cluster] of model.clusters.entries()) {
        const clusterNodes = model.nodes.filter((node) => node.clusterId === cluster.clusterId);
        if (clusterNodes.length === 0) continue;
        const trees = buildClusterTrees(clusterNodes, clusterIndex);
        const clusterTop = PADDING + CLUSTER_HEADER;
        for (const node of trees.placed) {
            nodes.push({ ...node, x: node.x + clusterX, y: node.y + clusterTop });
        }
        const height = CLUSTER_HEADER + (trees.maxDepth + 1) * NODE_HEIGHT + trees.maxDepth * ROW_GAP;
        clusters.push({
            clusterId: cluster.clusterId,
            kind: cluster.kind,
            ...(cluster.label === undefined ? {} : { label: cluster.label }),
            x: clusterX,
            y: PADDING,
            width: trees.width,
            height,
        });
        clusterX += trees.width + CLUSTER_GAP;
        maxHeight = Math.max(maxHeight, PADDING + height + PADDING);
    }
    const nodeById = new Map(nodes.map((node) => [node.id, node] as const));
    const edges: FactoryGraphLayoutEdge[] = [];
    const pairIndexes = new Map<string, number>();
    for (const edge of model.edges) {
        const from = nodeById.get(edge.from);
        const to = nodeById.get(edge.to);
        if (from === undefined || to === undefined) continue;
        const pairKey = `${edge.kind}:${edge.from}->${edge.to}`;
        const pairIndex = pairIndexes.get(pairKey) ?? 0;
        pairIndexes.set(pairKey, pairIndex + 1);
        const baseBend = edge.kind === "message" ? 26 : edge.kind === "aggregate" ? -18 : 0;
        const bend = baseBend + pairIndex * 14;
        const path = factoryGraphEdgePath(from, to, bend);
        edges.push({
            ...edge,
            path,
            labelX: (from.x + to.x) / 2 + bend / 2,
            labelY: (from.y + to.y) / 2,
        });
    }
    const width = Math.max(320, clusterX - CLUSTER_GAP + PADDING);
    return {
        width,
        height: Math.max(160, maxHeight),
        nodes,
        edges,
        clusters,
        nodeById,
    };
}
