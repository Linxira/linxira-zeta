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
    StatsDashboardReadModel,
    TeamAgentNode,
    TeamGraphCluster,
    TeamGraphReadModel,
    TeamNodeStatus,
    TokenUsageReadModel,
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

export const FACTORY_DEFAULT_STAGES: readonly FactoryStageDefinition[] = BOARD_COLUMNS.map(column => ({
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
    definitions: readonly FactoryStageDefinition[] = FACTORY_DEFAULT_STAGES,
): FactoryBoardStage[] {
    const stages: Array<FactoryStageDefinition & { cards: OpsBoardCard[] }> = definitions.map(definition => ({
        ...definition,
        cards: [],
    }));
    const byId = new Map<string, FactoryStageDefinition & { cards: OpsBoardCard[] }>(
        stages.map(stage => [stage.id, stage]),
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
            (node): node is TeamAgentNode => isAgentNode(node) && node.clusterId === cluster.clusterId,
        );
        if (nodes.length === 0) continue;
        const byId = new Map(nodes.map(agent => [agent.nodeId, agent]));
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
    staleAfterMs = 30_000,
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
    graph: TeamGraphReadModel | undefined,
): FactoryAttentionRow[] {
    const agentsBySession = new Map<string, string>();
    for (const node of graph?.nodes ?? []) {
        if (!isAgentNode(node) || node.sessionId === undefined) continue;
        if (!agentsBySession.has(node.sessionId)) agentsBySession.set(node.sessionId, node.displayName);
    }
    return items.map(item => {
        const agentName = agentsBySession.get(item.sessionId);
        return { item, ...(agentName === undefined ? {} : { agentName }) };
    });
}

/** Days shown by the overview trend strip, including today. */
export const FACTORY_TREND_DAYS = 14;

/** Half-open local calendar window used by the leadership counters. */
export interface FactoryWindow {
    readonly start: number;
    readonly end: number;
}

function localMidnight(now: number): Date {
    const date = new Date(now);
    return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

function addLocalDays(date: Date, days: number): Date {
    return new Date(date.getFullYear(), date.getMonth(), date.getDate() + days);
}

/** Local `YYYY-MM-DD`, matching the stats database's day keys. */
function localDateKey(date: Date): string {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, "0");
    const day = String(date.getDate()).padStart(2, "0");
    return `${year}-${month}-${day}`;
}

function localDateKeys(now: number, days: number): string[] {
    const today = localMidnight(now);
    const keys: string[] = [];
    for (let offset = days - 1; offset >= 0; offset -= 1) keys.push(localDateKey(addLocalDays(today, -offset)));
    return keys;
}

/** Today's local calendar window: `[00:00, next 00:00)`. */
export function factoryDayWindow(now: number): FactoryWindow {
    const start = localMidnight(now);
    return { start: start.getTime(), end: addLocalDays(start, 1).getTime() };
}

/** This week's local window, Monday `00:00` to next Monday `00:00`. */
export function factoryWeekWindow(now: number): FactoryWindow {
    const today = localMidnight(now);
    const mondayOffset = (today.getDay() + 6) % 7;
    const start = addLocalDays(today, -mondayOffset);
    return { start: start.getTime(), end: addLocalDays(start, 7).getTime() };
}

/**
 * Parse the board's completion timestamp. An absent or unparseable value is
 * unknown, never "now": a legacy card must not be counted as completed today.
 */
export function factoryCompletionTime(value: string | null | undefined): number | undefined {
    if (value === null || value === undefined || value.trim() === "") return undefined;
    const at = Date.parse(value);
    return Number.isFinite(at) ? at : undefined;
}

export type FactoryOutputKind = "named" | "member" | "agent";

/** One completed-output row: a named member/worker, else the assignee class. */
export interface FactoryOutputRow {
    readonly id: string;
    readonly kind: FactoryOutputKind;
    /** Display name exactly as the board recorded it; only for `named`. */
    readonly name?: string;
    /** Source facts when the name resolves to a graph agent by exact display name. */
    readonly worker?: FactoryWorkerSource;
    readonly today: number;
    readonly week: number;
}

export interface FactoryCompletionDay {
    readonly date: string;
    readonly completed: number;
}

/** Done-card output over the profile's own board. No time or status is inferred. */
export interface FactoryCompletionSummary {
    readonly today: number;
    readonly week: number;
    readonly doneTotal: number;
    /** Done cards without a parseable `completedAt`; reported, never guessed. */
    readonly unrecorded: number;
    /** This week's completions, named when the board recorded a name. */
    readonly output: readonly FactoryOutputRow[];
    /** True when at least one counted card carries a `completedBy` name. */
    readonly namedAttribution: boolean;
    /** Last 14 local days including today, oldest first. */
    readonly days: readonly FactoryCompletionDay[];
}

/**
 * Count cards by the board's explicit `completedAt` fact. A card in `done`
 * without that fact is counted only in `unrecorded`; deriving a date from the
 * card's age, column, or file mtime would fabricate a completion.
 */
export function factoryCompletionSummary(
    cards: readonly OpsBoardCard[],
    now: number,
    graph?: TeamGraphReadModel,
): FactoryCompletionSummary {
    const day = factoryDayWindow(now);
    const week = factoryWeekWindow(now);
    const dateKeys = localDateKeys(now, FACTORY_TREND_DAYS);
    const dateSet = new Set(dateKeys);
    const dayCounts = new Map(dateKeys.map(key => [key, 0]));
    let today = 0;
    let weekCount = 0;
    let doneTotal = 0;
    let unrecorded = 0;
    const rows = new Map<
        string,
        { readonly id: string; readonly kind: FactoryOutputKind; readonly name?: string; today: number; week: number }
    >();

    for (const card of cards) {
        if (card.column !== "done") continue;
        doneTotal += 1;
        const at = factoryCompletionTime(card.completedAt);
        if (at === undefined) {
            unrecorded += 1;
            continue;
        }
        const dateKey = localDateKey(new Date(at));
        if (dateSet.has(dateKey)) dayCounts.set(dateKey, (dayCounts.get(dateKey) ?? 0) + 1);
        const isToday = at >= day.start && at < day.end;
        if (isToday) today += 1;
        if (at < week.start || at >= week.end) continue;
        weekCount += 1;
        const name = card.completedBy?.trim() ?? "";
        const kind: FactoryOutputKind = name === "" ? (card.assignee === "user" ? "member" : "agent") : "named";
        const key = kind === "named" ? `named:${name}` : kind;
        const row = rows.get(key);
        if (row === undefined) {
            rows.set(key, {
                id: key,
                kind,
                ...(kind === "named" ? { name } : {}),
                today: isToday ? 1 : 0,
                week: 1,
            });
        } else {
            row.week += 1;
            if (isToday) row.today += 1;
        }
    }

    const rank = (kind: FactoryOutputKind): number => (kind === "named" ? 0 : kind === "member" ? 1 : 2);
    const output = [...rows.values()]
        .map((row): FactoryOutputRow => {
            const worker = row.name === undefined ? undefined : sourceForDisplayName(row.name, graph);
            return {
                id: row.id,
                kind: row.kind,
                ...(row.name === undefined ? {} : { name: row.name }),
                ...(worker === undefined ? {} : { worker }),
                today: row.today,
                week: row.week,
            };
        })
        .sort(
            (left, right) =>
                right.week - left.week ||
                right.today - left.today ||
                rank(left.kind) - rank(right.kind) ||
                (left.name ?? left.id).localeCompare(right.name ?? right.id),
        );

    return {
        today,
        week: weekCount,
        doneTotal,
        unrecorded,
        output,
        namedAttribution: output.some(row => row.kind === "named"),
        days: dateKeys.map(date => ({ date, completed: dayCounts.get(date) ?? 0 })),
    };
}

export type FactoryWorkerSourceKind = "member" | "zeta" | "external" | "unknown";
export type FactoryUsageReporting = "aggregate-only" | "not-reported" | "unknown";

/** Where an agent comes from, from the graph's own worker facts only. */
export interface FactoryWorkerSource {
    readonly kind: FactoryWorkerSourceKind;
    /** Aggregation key: `member`, `zeta`, `external:<catalog id>`, or `unknown`. */
    readonly id: string;
    /** Host-resolved catalog name for external workers; brand names stay literal. */
    readonly label: string;
    readonly external: boolean;
    /** `unknown` when a legacy host omits the source fact. */
    readonly usageReporting: FactoryUsageReporting;
}

/**
 * Source facts for one agent row. A main is the profile member; a first-level
 * worker is either a native Zeta worker or a catalog-resolved external ACP
 * worker. A nested subagent has no worker identity and stays aggregate.
 */
export function factoryWorkerSource(
    agent: TeamAgentNode,
    boundary?: FactoryAgentBoundary,
): FactoryWorkerSource | undefined {
    if (agent.kind === "agent") {
        return { kind: "member", id: "member", label: "Zeta", external: false, usageReporting: "aggregate-only" };
    }
    if (boundary === "nested") return undefined;
    if (agent.worker === undefined) {
        // A first-level row is a worker by the graph's boundary even when the
        // Host omitted its worker identity; a nested row is not a worker.
        return boundary === "first-level"
            ? { kind: "unknown", id: "unknown", label: "Unknown", external: false, usageReporting: "unknown" }
            : undefined;
    }
    const externalId = agent.worker.externalAgent?.trim() ?? "";
    if (externalId !== "") {
        return {
            kind: "external",
            id: `external:${externalId}`,
            label: agent.worker.externalAgentName?.trim() || externalId,
            external: true,
            usageReporting: agent.worker.usageReporting ?? "unknown",
        };
    }
    return {
        kind: "zeta",
        id: "zeta",
        label: "Zeta",
        external: false,
        usageReporting: agent.worker.usageReporting ?? "unknown",
    };
}

function sourceForDisplayName(name: string, graph: TeamGraphReadModel | undefined): FactoryWorkerSource | undefined {
    for (const node of graph?.nodes ?? []) {
        if (!isAgentNode(node) || node.displayName !== name) continue;
        const source = factoryWorkerSource(node);
        if (source !== undefined) return source;
    }
    return undefined;
}

export interface FactoryWorkerRow {
    readonly agent: TeamAgentNode;
    readonly source: FactoryWorkerSource;
}

export interface FactorySourceCount {
    readonly source: FactoryWorkerSource;
    readonly count: number;
    readonly running: number;
}

/** First-level worker progress and source mix; nested agents stay out. */
export interface FactoryWorkforce {
    readonly members: number;
    readonly workers: number;
    readonly status: Readonly<Record<TeamNodeStatus, number>>;
    readonly bySource: readonly FactorySourceCount[];
    /** Running first, then idle/parked/aborted/offline, then by name. */
    readonly rows: readonly FactoryWorkerRow[];
    readonly externalWorkers: number;
    readonly usageNotReported: number;
    readonly usageUnknown: number;
}

const FACTORY_STATUS_ORDER: Readonly<Record<TeamNodeStatus, number>> = {
    running: 0,
    idle: 1,
    parked: 2,
    aborted: 3,
    offline: 4,
};

export function factoryWorkforce(groups: readonly FactoryAgentGroup[]): FactoryWorkforce {
    const status: Record<TeamNodeStatus, number> = { running: 0, idle: 0, parked: 0, aborted: 0, offline: 0 };
    let members = 0;
    const rows: FactoryWorkerRow[] = [];
    for (const group of groups) {
        for (const entry of group.agents) {
            if (entry.boundary === "main") {
                members += 1;
                continue;
            }
            if (entry.boundary !== "first-level") continue;
            const source = factoryWorkerSource(entry.agent, entry.boundary);
            if (source === undefined) continue;
            rows.push({ agent: entry.agent, source });
            status[entry.agent.status] += 1;
        }
    }
    rows.sort(
        (left, right) =>
            FACTORY_STATUS_ORDER[left.agent.status] - FACTORY_STATUS_ORDER[right.agent.status] ||
            left.agent.displayName.localeCompare(right.agent.displayName) ||
            left.agent.nodeId.localeCompare(right.agent.nodeId),
    );
    const bySourceMap = new Map<string, { source: FactoryWorkerSource; count: number; running: number }>();
    for (const row of rows) {
        const existing = bySourceMap.get(row.source.id);
        if (existing === undefined) {
            bySourceMap.set(row.source.id, {
                source: row.source,
                count: 1,
                running: row.agent.status === "running" ? 1 : 0,
            });
        } else {
            existing.count += 1;
            if (row.agent.status === "running") existing.running += 1;
        }
    }
    const bySource = [...bySourceMap.values()].sort(
        (left, right) => right.count - left.count || left.source.id.localeCompare(right.source.id),
    );
    return {
        members,
        workers: rows.length,
        status,
        bySource,
        rows,
        externalWorkers: rows.filter(row => row.source.external).length,
        usageNotReported: rows.filter(row => row.source.usageReporting === "not-reported").length,
        usageUnknown: rows.filter(row => row.source.usageReporting === "unknown").length,
    };
}

export interface FactoryUsagePoint {
    readonly date: string;
    readonly tokens: number;
}

/** Profile-level recorded token totals; never split per worker here. */
export interface FactoryUsageTrend {
    readonly todayTokens: number;
    readonly weekTokens: number;
    readonly points: readonly FactoryUsagePoint[];
    readonly peakTokens: number;
    readonly empty: boolean;
    readonly unavailableReason?: string;
}

function tokenValue(value: unknown): number {
    return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : 0;
}

/**
 * Shape the existing `usage.get` series into the overview's token side.
 *
 * The daily series is the source for every point; today's hourly series is
 * used only to avoid undercounting today when the daily rollup lags, matching
 * the Team Home usage panel's rule. No per-worker split exists in this model.
 */
export function factoryUsageTrend(usage: TokenUsageReadModel, now: number): FactoryUsageTrend {
    const dateKeys = localDateKeys(now, FACTORY_TREND_DAYS);
    const dayTotals = new Map<string, number>();
    for (const point of usage.days) {
        dayTotals.set(point.date, (dayTotals.get(point.date) ?? 0) + tokenValue(point.totalTokens));
    }
    const todayKey = localDateKey(new Date(now));
    const todayFromDays = dayTotals.get(todayKey) ?? 0;
    const todayFromHours = usage.hours.reduce((sum, row) => sum + tokenValue(row.tokens), 0);
    const todayTokens = Math.max(todayFromDays, todayFromHours);
    const weekStartKey = localDateKey(new Date(factoryWeekWindow(now).start));
    let weekFromDays = 0;
    for (const [date, tokens] of dayTotals) {
        if (date >= weekStartKey && date <= todayKey) weekFromDays += tokens;
    }
    const weekTokens = weekFromDays + Math.max(0, todayFromHours - todayFromDays);
    const points = dateKeys.map(date => ({
        date,
        tokens: date === todayKey ? todayTokens : (dayTotals.get(date) ?? 0),
    }));
    const peakTokens = points.reduce((peak, point) => Math.max(peak, point.tokens), 0);
    return {
        todayTokens,
        weekTokens,
        points,
        peakTokens,
        empty: points.every(point => point.tokens === 0),
        ...(usage.unavailableReason === undefined ? {} : { unavailableReason: usage.unavailableReason }),
    };
}

/** One day column combining recorded tokens and recorded completions. */
export interface FactoryTrendCell {
    readonly date: string;
    readonly completed: number;
    /** Absent while the usage read model is unavailable; never rendered as 0. */
    readonly tokens?: number;
    readonly tokenPct: number;
    readonly donePct: number;
}

/**
 * Zip completion days with the token series. Both sides are scaled against
 * their own peak so the strip compares shape, not units; no ratio is invented.
 */
export function factoryTrendCells(
    completion: FactoryCompletionSummary,
    usage: FactoryUsageTrend | undefined,
): FactoryTrendCell[] {
    const tokensByDate = new Map((usage?.points ?? []).map(point => [point.date, point.tokens]));
    const maxTokens = usage?.peakTokens ?? 0;
    const maxDone = completion.days.reduce((peak, day) => Math.max(peak, day.completed), 0);
    return completion.days.map(day => {
        const tokens = usage === undefined ? undefined : (tokensByDate.get(day.date) ?? 0);
        return {
            date: day.date,
            completed: day.completed,
            ...(tokens === undefined ? {} : { tokens }),
            tokenPct:
                tokens !== undefined && tokens > 0 && maxTokens > 0
                    ? Math.max(4, Math.round((tokens / maxTokens) * 100))
                    : 0,
            donePct: day.completed > 0 && maxDone > 0 ? Math.max(6, Math.round((day.completed / maxDone) * 100)) : 0,
        };
    });
}

export type FactoryReportPeriod = "daily" | "weekly" | "monthly";

/** The report periods the existing `/api/stats/report` route accepts. */
export const FACTORY_REPORT_PERIODS: readonly FactoryReportPeriod[] = ["daily", "weekly", "monthly"];

export interface FactoryReportLink {
    readonly period: FactoryReportPeriod;
    /** Loopback URL on the existing Stats dashboard origin; no proxy is added. */
    readonly url: string;
}

export interface FactoryReportEntryPoints {
    readonly state: "pending" | "ready" | "unavailable";
    readonly links: readonly FactoryReportLink[];
    /** Host-provided reason; the view falls back to its own localized sentence. */
    readonly reason?: string;
}

/**
 * Entry points to the existing zero-token report snapshots. The Host's
 * `stats.dashboard` probe owns availability; a dashboard URL that is not an
 * HTTP origin yields no links instead of a guessed port.
 */
export function factoryReportLinks(
    dashboard: StatsDashboardReadModel | undefined,
    error = "",
): FactoryReportEntryPoints {
    if (error !== "") return { state: "unavailable", links: [], reason: error };
    if (dashboard === undefined) return { state: "pending", links: [] };
    if (!dashboard.available || dashboard.url === undefined) {
        return {
            state: "unavailable",
            links: [],
            ...(dashboard.reason === undefined ? {} : { reason: dashboard.reason }),
        };
    }
    let origin: string;
    try {
        const parsed = new URL(dashboard.url);
        if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
            return { state: "unavailable", links: [] };
        }
        origin = parsed.origin;
    } catch {
        return { state: "unavailable", links: [] };
    }
    return {
        state: "ready",
        links: FACTORY_REPORT_PERIODS.map(period => ({
            period,
            url: `${origin}/api/stats/report?period=${period}`,
        })),
    };
}
