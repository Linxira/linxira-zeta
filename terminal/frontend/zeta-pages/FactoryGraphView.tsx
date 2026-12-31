/**
 * Personal Factory communication/evolution graph.
 *
 * The graph is a read-only projection of the active Team graph: structural
 * spawn/parent edges and first-level message/delegation edges. Nested agents
 * are aggregated and never become an address, an action, or a transcript path.
 * New real room events animate exactly once; a resting graph has no animation.
 */
import type { TeamGraphReadModel } from "@linxiraos/pages-contract";
import { useEffect, useId, useMemo, useRef, useState, type CSSProperties } from "react";
import {
    FACTORY_GRAPH_MAX_EVENTS,
    factoryGraphEdgeDetail,
    factoryGraphEdgeIsInspectable,
    factoryGraphEventKeys,
    factoryGraphLayout,
    factoryGraphNewEvents,
    projectFactoryGraph,
    type FactoryGraphEdgeDetail,
    type FactoryGraphLayoutEdge,
    type FactoryGraphLayoutNode,
    type FactoryGraphModel,
} from "./factoryGraph";
import type { FactoryFreshness } from "./factoryModel";
import { useI18n, type Locale, type Translate } from "./i18n";
import "./styles/factoryGraph.css";

const LIVE_EVENT_MS = 1_400;

function formatGraphTime(value: string | undefined, locale: Locale): string {
    if (value === undefined || value === "") return "—";
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? value : date.toLocaleString(locale);
}

function edgeSummary(t: Translate, detail: FactoryGraphEdgeDetail): string {
    if (detail.kind === "message") {
        const count = detail.count ?? 0;
        const label = count === 1 ? t("factory.graph.messageCountOne") : t("factory.graph.messageCount", { count });
        return detail.roomName === undefined ? label : `${label} · ${detail.roomName}`;
    }
    if (detail.kind === "aggregate") return t("factory.graph.nestedCount", { count: detail.count ?? 0 });
    return detail.summary ?? t("factory.graph.noSummary");
}

function nodeKindLabel(t: Translate, kind: FactoryGraphLayoutNode["kind"]): string {
    if (kind === "main") return t("factory.tier.main");
    if (kind === "worker") return t("factory.graph.nodeKind.worker");
    return t("factory.graph.nodeKind.nested");
}

function nodeMeta(t: Translate, node: FactoryGraphLayoutNode): string {
    if (node.kind === "nested") return t("factory.boundary.nested");
    const tier = node.tier === undefined ? t("factory.unknown") : t(`factory.tier.${node.tier}`);
    const model = node.model === undefined ? "" : ` · ${node.model.slice(0, 14)}`;
    return node.kind === "main" ? tier : `${tier}${model}`;
}

function nodeAria(t: Translate, node: FactoryGraphLayoutNode): string {
    const kind = nodeKindLabel(t, node.kind);
    if (node.kind === "nested") {
        return t("factory.graph.nodeAria", {
            name: t("factory.graph.nestedCount", { count: node.nestedCount ?? 0 }),
            kind,
            status: t("factory.boundary.nested"),
        });
    }
    return t("factory.graph.nodeAria", {
        name: node.label,
        kind,
        status: node.status === undefined ? t("factory.unknown") : t(`team.status.${node.status}`),
    });
}

export interface FactoryGraphViewProps {
    readonly model: FactoryGraphModel | undefined;
    readonly profile?: string;
    readonly freshness: FactoryFreshness;
    readonly loading: boolean;
    readonly error: string;
    readonly onRefresh: () => void;
    readonly activeEdgeId?: string;
    readonly liveEventKeys?: ReadonlySet<string>;
    readonly reducedMotion?: boolean;
    readonly onHoverEdge?: (edgeId: string | undefined) => void;
}

/** Presentational graph; tests pass `activeEdgeId`/`liveEventKeys` directly. */
export function FactoryGraphView({
    model,
    profile,
    freshness,
    loading,
    error,
    onRefresh,
    activeEdgeId,
    liveEventKeys,
    reducedMotion = false,
    onHoverEdge,
}: FactoryGraphViewProps) {
    const { t, locale } = useI18n();
    const layout = useMemo(() => (model === undefined ? undefined : factoryGraphLayout(model)), [model]);
    const activeEdge =
        activeEdgeId === undefined || layout === undefined
            ? undefined
            : layout.edges.find((edge) => edge.id === activeEdgeId);
    const detail =
        activeEdge === undefined || layout === undefined || !factoryGraphEdgeIsInspectable(activeEdge)
            ? undefined
            : factoryGraphEdgeDetail(activeEdge, layout.nodeById);
    const liveEvents = useMemo(() => {
        if (model === undefined || liveEventKeys === undefined || liveEventKeys.size === 0) return [];
        return model.events.filter((event) => liveEventKeys.has(event.key));
    }, [model, liveEventKeys]);
    const liveNodeIds = new Set(liveEvents.flatMap((event) => [event.from, event.to]));
    const liveEdgeIds = new Set(liveEvents.map((event) => event.edgeId));
    const tipAnchor =
        detail === undefined || activeEdge === undefined || layout === undefined
            ? undefined
            : {
                  left: Math.min(94, Math.max(6, (activeEdge.labelX / layout.width) * 100)),
                  top: Math.min(94, Math.max(6, (activeEdge.labelY / layout.height) * 100)),
              };
    const tipTransform =
        tipAnchor === undefined
            ? "translate(-50%, calc(-100% - 10px))"
            : `${tipAnchor.left < 34 ? "translate(0" : tipAnchor.left > 66 ? "translate(-100%" : "translate(-50%"}, ${
                  tipAnchor.top < 50 || layout === undefined || layout.height < 300 ? "12px)" : "calc(-100% - 10px)"
              }`;
    const markerPrefix = useId().replace(/[^A-Za-z0-9_-]/gu, "");
    const state =
        error !== ""
            ? "error"
            : model === undefined
              ? loading
                  ? "loading"
                  : "empty"
              : model.nodes.length === 0
                ? "empty"
                : freshness.stale
                  ? "stale"
                  : "ready";
    const updated = model === undefined ? "—" : formatGraphTime(model.generatedAt, locale);
    const edgeCounts = new Map<string, number>();
    for (const edge of model?.edges ?? []) edgeCounts.set(edge.kind, (edgeCounts.get(edge.kind) ?? 0) + 1);
    const legendKinds = (["parent", "spawn", "delegation", "aggregate", "message"] as const).filter(
        (kind) => (edgeCounts.get(kind) ?? 0) > 0
    );

    return (
        <section
            className={`factory-panel factory-graph${freshness.stale ? " is-stale" : ""}`}
            data-factory-graph="read-only"
            data-factory-graph-state={state}
            data-factory-graph-profile={profile ?? "unknown"}
            aria-labelledby="factory-graph-title"
        >
            <header className="factory-graph-head">
                <div className="factory-graph-title-block">
                    <h2 id="factory-graph-title">{t("factory.graph.title")}</h2>
                    <p className="factory-graph-subtitle">{t("factory.graph.subtitle")}</p>
                </div>
                <div className="factory-graph-meta">
                    <span className="factory-graph-profile" data-factory-graph-profile-chip={profile ?? "unknown"}>
                        <span className="factory-graph-profile-label">{t("factory.profile")}</span>
                        <strong>{profile ?? t("factory.unknown")}</strong>
                    </span>
                    {model === undefined ? null : (
                        <span className="factory-count">
                            {t("factory.graph.count", { nodes: model.nodes.length, edges: model.edges.length })}
                        </span>
                    )}
                    {freshness.stale ? (
                        <span className="factory-graph-stale" role="status">
                            {t("factory.stale")}
                        </span>
                    ) : null}
                    <span className="factory-boundary-label">{t("factory.boundary.label")}</span>
                </div>
            </header>
            <p className="factory-graph-boundary">{t("factory.graph.boundary")}</p>
            {error !== "" ? (
                <div className="factory-banner error" role="alert">
                    <span>{error}</span>
                    <button type="button" className="btn small outline" onClick={onRefresh}>
                        {t("factory.retry")}
                    </button>
                </div>
            ) : null}
            {loading && model === undefined ? <p className="factory-note">{t("factory.graph.loading")}</p> : null}
            {model === undefined && !loading && error === "" ? (
                <p className="factory-note">{t("factory.graph.empty")}</p>
            ) : null}
            {model !== undefined && model.nodes.length === 0 ? (
                <p className="factory-note">{t("factory.graph.empty")}</p>
            ) : null}
            {freshness.stale && model !== undefined ? (
                <p className="factory-graph-stale-note" role="status">
                    {t("factory.staleDetail", { time: updated })}
                </p>
            ) : null}
            {layout !== undefined && layout.nodes.length > 0 ? (
                <>
                    <div
                        className="factory-graph-canvas"
                        data-factory-graph-reduced-motion={reducedMotion ? "true" : undefined}
                        style={layout.height < 300 && layout.edges.length > 0 ? { paddingBottom: "160px" } : undefined}
                    >
                        <div className="factory-graph-stage" style={{ width: `${layout.width}px`, minWidth: "520px" }}>
                            <svg
                                className="factory-graph-svg"
                                viewBox={`0 0 ${layout.width} ${layout.height}`}
                                role="group"
                                aria-label={t("factory.graph.canvas")}
                            >
                                <defs>
                                    <marker
                                        id={`${markerPrefix}-structural`}
                                        viewBox="0 0 8 8"
                                        refX="7"
                                        refY="4"
                                        markerWidth="6"
                                        markerHeight="6"
                                        orient="auto-start-reverse"
                                    >
                                        <path className="factory-graph-arrow structural" d="M0 0 L8 4 L0 8 Z" />
                                    </marker>
                                    <marker
                                        id={`${markerPrefix}-message`}
                                        viewBox="0 0 8 8"
                                        refX="7"
                                        refY="4"
                                        markerWidth="6"
                                        markerHeight="6"
                                        orient="auto-start-reverse"
                                    >
                                        <path className="factory-graph-arrow message" d="M0 0 L8 4 L0 8 Z" />
                                    </marker>
                                </defs>
                                <g className="factory-graph-clusters">
                                    {layout.clusters.map((cluster) => (
                                        <g
                                            key={cluster.clusterId}
                                            className={`factory-graph-cluster kind-${cluster.kind}`}
                                            data-factory-graph-cluster={cluster.clusterId}
                                        >
                                            <rect
                                                x={cluster.x}
                                                y={cluster.y}
                                                width={cluster.width}
                                                height={cluster.height}
                                                rx={12}
                                            />
                                            <text x={cluster.x + 12} y={cluster.y + 18}>
                                                {cluster.kind === "team"
                                                    ? (cluster.label ?? t("team.nodeKind.team"))
                                                    : t("team.container.unassigned")}
                                            </text>
                                        </g>
                                    ))}
                                </g>
                                <g className="factory-graph-edges">
                                    {layout.edges.map((edge) => (
                                        <FactoryGraphEdgeLine
                                            key={edge.id}
                                            edge={edge}
                                            fromLabel={layout.nodeById.get(edge.from)?.label ?? edge.from}
                                            toLabel={layout.nodeById.get(edge.to)?.label ?? edge.to}
                                            markerPrefix={markerPrefix}
                                            live={liveEdgeIds.has(edge.id)}
                                            inspectable={
                                                onHoverEdge !== undefined && factoryGraphEdgeIsInspectable(edge)
                                            }
                                            t={t}
                                            onHoverEdge={onHoverEdge}
                                        />
                                    ))}
                                </g>
                                {reducedMotion || liveEvents.length === 0 ? null : (
                                    <g className="factory-graph-particles" aria-hidden="true">
                                        {liveEvents.map((event) => {
                                            const edge = layout.edges.find((entry) => entry.id === event.edgeId);
                                            if (edge === undefined) return null;
                                            return (
                                                <circle
                                                    key={event.key}
                                                    className="factory-graph-particle"
                                                    r={3.4}
                                                    data-factory-graph-live="particle"
                                                    style={{ offsetPath: `path("${edge.path}")` } as CSSProperties}
                                                />
                                            );
                                        })}
                                    </g>
                                )}
                                <g className="factory-graph-nodes">
                                    {layout.nodes.map((node) => (
                                        <FactoryGraphNodeView
                                            key={node.id}
                                            node={node}
                                            live={liveNodeIds.has(node.id)}
                                            t={t}
                                        />
                                    ))}
                                </g>
                            </svg>
                            {detail !== undefined && tipAnchor !== undefined ? (
                                <div
                                    className="factory-graph-tip"
                                    role="tooltip"
                                    data-factory-graph-tip={detail.kind}
                                    style={{
                                        left: `${tipAnchor.left}%`,
                                        top: `${tipAnchor.top}%`,
                                        transform: tipTransform,
                                    }}
                                >
                                    <strong className="factory-graph-tip-kind">
                                        {t(`factory.graph.edge.${detail.kind}`)}
                                    </strong>
                                    <dl className="factory-graph-tip-rows">
                                        <div>
                                            <dt>{t("factory.graph.tooltip.from")}</dt>
                                            <dd>{detail.from}</dd>
                                        </div>
                                        <div>
                                            <dt>{t("factory.graph.tooltip.to")}</dt>
                                            <dd>{detail.to}</dd>
                                        </div>
                                        <div>
                                            <dt>{t("factory.graph.tooltip.seq")}</dt>
                                            <dd>{detail.seq ?? "—"}</dd>
                                        </div>
                                        <div>
                                            <dt>{t("factory.graph.tooltip.time")}</dt>
                                            <dd>{formatGraphTime(detail.time, locale)}</dd>
                                        </div>
                                        <div>
                                            <dt>{t("factory.graph.tooltip.summary")}</dt>
                                            <dd>{edgeSummary(t, detail)}</dd>
                                        </div>
                                    </dl>
                                </div>
                            ) : null}
                        </div>
                    </div>
                    <div className="factory-graph-legend" role="group" aria-label={t("factory.graph.legend")}>
                        {legendKinds.map((kind) => (
                            <span key={kind} className={`factory-graph-legend-item kind-${kind}`}>
                                <i aria-hidden="true" />
                                <span className="factory-graph-legend-label">{t(`factory.graph.edge.${kind}`)} </span>
                                <b>{edgeCounts.get(kind) ?? 0}</b>
                            </span>
                        ))}
                    </div>
                    {liveEvents.length > 0 ? (
                        <p className="sr-only" role="status">
                            {t("factory.graph.live", { count: liveEvents.length })}
                        </p>
                    ) : null}
                </>
            ) : null}
            {model?.truncated === true ? (
                <p className="factory-graph-truncated">{t("factory.graph.truncated", { nodes: model.nodes.length })}</p>
            ) : null}
            <p className="factory-graph-readonly">{t("factory.graph.readonly")}</p>
        </section>
    );
}

function FactoryGraphEdgeLine({
    edge,
    fromLabel,
    toLabel,
    markerPrefix,
    live,
    inspectable,
    t,
    onHoverEdge,
}: {
    readonly edge: FactoryGraphLayoutEdge;
    readonly fromLabel: string;
    readonly toLabel: string;
    readonly markerPrefix: string;
    readonly live: boolean;
    readonly inspectable: boolean;
    readonly t: Translate;
    readonly onHoverEdge: ((edgeId: string | undefined) => void) | undefined;
}) {
    const kind = t(`factory.graph.edge.${edge.kind}`);
    const ariaLabel = t("factory.graph.edgeAria", {
        kind,
        from: fromLabel,
        to: toLabel,
    });
    return (
        <g
            className={`factory-graph-edge edge-${edge.kind}${live ? " is-live" : ""}`}
            data-factory-graph-edge={edge.id}
            data-edge-kind={edge.kind}
            data-edge-from={edge.from}
            data-edge-to={edge.to}
            tabIndex={inspectable ? 0 : undefined}
            role={inspectable ? "img" : undefined}
            aria-label={inspectable ? ariaLabel : undefined}
            onMouseEnter={inspectable ? () => onHoverEdge?.(edge.id) : undefined}
            onMouseLeave={inspectable ? () => onHoverEdge?.(undefined) : undefined}
            onFocus={inspectable ? () => onHoverEdge?.(edge.id) : undefined}
            onBlur={inspectable ? () => onHoverEdge?.(undefined) : undefined}
        >
            <path
                className="factory-graph-edge-line"
                d={edge.path}
                markerEnd={`url(#${markerPrefix}-${edge.kind === "message" ? "message" : "structural"})`}
            />
            {inspectable ? <path className="factory-graph-edge-hit" d={edge.path} /> : null}
        </g>
    );
}

function FactoryGraphNodeView({
    node,
    live,
    t,
}: {
    readonly node: FactoryGraphLayoutNode;
    readonly live: boolean;
    readonly t: Translate;
}) {
    const label =
        node.kind === "nested" ? t("factory.graph.nestedCount", { count: node.nestedCount ?? 0 }) : node.shortLabel;
    return (
        <g
            className={`factory-graph-node node-${node.kind} boundary-${node.boundary}${live ? " is-live" : ""}`}
            transform={`translate(${node.x} ${node.y})`}
            data-factory-graph-node={node.id}
            data-factory-boundary={node.boundary}
            data-factory-graph-kind={node.kind}
            data-factory-graph-readonly={node.readOnly ? "true" : undefined}
            data-status={node.status}
            role="img"
            aria-label={nodeAria(t, node)}
        >
            <rect
                x={-node.width / 2}
                y={0}
                width={node.width}
                height={node.height}
                rx={9}
                className="factory-graph-node-shape"
            />
            {node.status === undefined ? null : (
                <circle
                    className={`factory-graph-node-status status-${node.status}`}
                    cx={node.width / 2 - 12}
                    cy={11}
                    r={3.4}
                />
            )}
            <text className="factory-graph-node-name" textAnchor="middle" y={20}>
                {label}
            </text>
            <text className="factory-graph-node-meta" textAnchor="middle" y={35}>
                {nodeMeta(t, node)}
            </text>
        </g>
    );
}

export interface FactoryGraphProps {
    readonly graph: TeamGraphReadModel | undefined;
    readonly profile?: string;
    readonly freshness: FactoryFreshness;
    readonly loading: boolean;
    readonly error: string;
    readonly onRefresh: () => void;
}

/** Stateful wrapper: projects the graph and owns hover plus one-shot event state. */
export function FactoryGraph({ graph, profile, freshness, loading, error, onRefresh }: FactoryGraphProps) {
    const model = useMemo(() => (graph === undefined ? undefined : projectFactoryGraph(graph)), [graph]);
    const [activeEdgeId, setActiveEdgeId] = useState<string | undefined>(undefined);
    const [liveEventKeys, setLiveEventKeys] = useState<ReadonlySet<string>>(() => new Set());
    const seenRef = useRef<Set<string> | undefined>(undefined);
    const timerRef = useRef<number | undefined>(undefined);
    const reducedMotion = usePrefersReducedMotion();

    useEffect(() => {
        if (model === undefined) return;
        if (seenRef.current === undefined) {
            seenRef.current = factoryGraphEventKeys(model.events);
            return;
        }
        while (seenRef.current.size > FACTORY_GRAPH_MAX_EVENTS * 4) {
            const oldest = seenRef.current.values().next().value;
            if (oldest === undefined) break;
            seenRef.current.delete(oldest);
        }
        const fresh = factoryGraphNewEvents(model.events, seenRef.current);
        if (fresh.length === 0) return;
        for (const event of fresh) seenRef.current.add(event.key);
        setLiveEventKeys(new Set(fresh.map((event) => event.key)));
        if (timerRef.current !== undefined) window.clearTimeout(timerRef.current);
        timerRef.current = window.setTimeout(() => {
            setLiveEventKeys(new Set());
            timerRef.current = undefined;
        }, LIVE_EVENT_MS);
    }, [model]);

    useEffect(
        () => () => {
            if (timerRef.current !== undefined) window.clearTimeout(timerRef.current);
        },
        []
    );

    return (
        <FactoryGraphView
            model={model}
            profile={profile}
            freshness={freshness}
            loading={loading}
            error={error}
            onRefresh={onRefresh}
            activeEdgeId={activeEdgeId}
            liveEventKeys={liveEventKeys}
            reducedMotion={reducedMotion}
            onHoverEdge={setActiveEdgeId}
        />
    );
}

function usePrefersReducedMotion(): boolean {
    const [reduced, setReduced] = useState(
        () =>
            typeof window !== "undefined" &&
            typeof window.matchMedia === "function" &&
            window.matchMedia("(prefers-reduced-motion: reduce)").matches
    );
    useEffect(() => {
        if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
        const media = window.matchMedia("(prefers-reduced-motion: reduce)");
        setReduced(media.matches);
        const onChange = () => setReduced(media.matches);
        media.addEventListener?.("change", onChange);
        return () => media.removeEventListener?.("change", onChange);
    }, []);
    return reduced;
}
