/**
 * Personal Factory (`/factory`): a read-only operations face over the active
 * Host profile.
 *
 * Data comes only from existing sources: `team.graph.get` for the agent tree
 * and the board gateway for work items. There is no Factory store, scheduler,
 * spawn/configure/stop/approve action, or cross-profile read in this slice.
 * Nested agents are aggregate structure: the surface communicates only at the
 * first-level worker boundary and never displays child message bodies.
 */
import type { TeamGraphReadModel } from "@linxiraos/pages-contract";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { loadBoardCards, type BoardSnapshot } from "./boardGateway";
import type { PagesWebClient } from "./client";
import {
    factoryAgentGroups,
    factoryBoardStages,
    factoryFreshness,
    factoryIdentityFromPayload,
    type FactoryAgentEntry,
    type FactoryHostIdentity,
    type FactoryStageDefinition,
} from "./factoryModel";
import { defaultGatewayFetch, gatewayJson, type GatewayFetch } from "./gatewayRequest";
import { hostErrorMessage } from "./hostError";
import { useHostInvalidation } from "./hostEvents";
import { useI18n, type Translate } from "./i18n";
import { pagePathFor } from "./pageRoutes";
import "./styles/factory.css";
import { TeamHomeGraphSource } from "./teamHomeGraph";

const POLL_MS = 5_000;

function formatTime(value: string | undefined, locale: string): string {
    if (!value) return "—";
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? value : date.toLocaleString(locale);
}

function stageLabel(t: Translate, stage: FactoryStageDefinition): string {
    if (stage.labelKey !== undefined) return t(stage.labelKey);
    return stage.label ?? stage.id;
}

function FactoryAgentRow({ entry, locale }: { readonly entry: FactoryAgentEntry; readonly locale: string }) {
    const { t } = useI18n();
    const { agent, boundary, depth, parentName, tier } = entry;
    const activity = boundary === "nested" ? undefined : (agent.activity ?? agent.assignment);
    return (
        <li
            className={`factory-agent boundary-${boundary}`}
            data-factory-boundary={boundary}
            style={{ paddingLeft: `calc(var(--sp-12) + ${depth * 18}px)` }}
        >
            <div className="factory-agent-main">
                <span className={`factory-dot status-${agent.status}`} aria-hidden="true" />
                <strong className="factory-agent-name">{agent.displayName}</strong>
                <span className={`factory-tier tier-${tier}`}>{t(`factory.tier.${tier}`)}</span>
                <span className="factory-status">{t(`team.status.${agent.status}`)}</span>
            </div>
            <div className="factory-agent-meta">
                <span className="factory-parent">
                    {parentName === undefined ? t("factory.root") : t("factory.parent", { name: parentName })}
                </span>
                {agent.workspaceName !== undefined ? <span>{agent.workspaceName}</span> : null}
                {activity !== undefined && activity !== "" ? (
                    <span className="factory-activity" data-factory-activity="first-level">
                        {t("factory.activity", { activity })}
                    </span>
                ) : null}
                {agent.worker?.model !== undefined ? <code>{agent.worker.model}</code> : null}
                <time dateTime={agent.lastActivityAt}>{formatTime(agent.lastActivityAt, locale)}</time>
                {boundary === "nested" ? (
                    <span className="factory-nested-note">{t("factory.boundary.nested")}</span>
                ) : null}
            </div>
        </li>
    );
}

export interface FactoryPageViewProps {
    readonly graph: TeamGraphReadModel | undefined;
    readonly graphLoading: boolean;
    readonly graphError: string;
    readonly board: BoardSnapshot | undefined;
    readonly boardLoading: boolean;
    readonly boardError: string;
    readonly identity: FactoryHostIdentity | undefined;
    readonly now: number;
    readonly homeHref: string;
    readonly teamHref: string;
    readonly boardHref: string;
    readonly onRefresh: () => void;
}

/** Presentational Factory surface; the loader below supplies existing Host data. */
export function FactoryPageView({
    graph,
    graphLoading,
    graphError,
    board,
    boardLoading,
    boardError,
    identity,
    now,
    homeHref,
    teamHref,
    boardHref,
    onRefresh,
}: FactoryPageViewProps) {
    const { t, locale } = useI18n();
    const groups = useMemo(() => (graph === undefined ? [] : factoryAgentGroups(graph)), [graph]);
    const agentCount = groups.reduce((count, group) => count + group.agents.length, 0);
    const cards = board?.cards;
    const stages = useMemo(() => factoryBoardStages(cards ?? []), [cards]);
    const freshness = factoryFreshness(graph?.generatedAt, now);
    const profile = identity?.profile;
    const hostname = identity?.hostname;
    const updated = graph === undefined ? "—" : formatTime(graph.generatedAt, locale);
    const busy = graphLoading || boardLoading;

    return (
        <div className="factory-page">
            <header className="factory-head">
                <div className="factory-title-block">
                    <span className="factory-kicker">{t("factory.kicker")}</span>
                    <h1>{t("factory.title")}</h1>
                    <p className="factory-subtitle">{t("factory.subtitle")}</p>
                </div>
                <div className="factory-head-side">
                    <div className="factory-chips">
                        <span
                            className="factory-chip factory-profile"
                            data-factory-profile={profile ?? "unknown"}
                            title={profile === undefined ? t("factory.profile.unknown") : undefined}
                        >
                            <span className="factory-chip-label">{t("factory.profile")}</span>
                            <strong className="factory-chip-value">{profile ?? t("factory.unknown")}</strong>
                        </span>
                        <span className="factory-chip" data-factory-host={hostname ?? ""}>
                            <span className="factory-chip-label">{t("factory.host")}</span>
                            <strong className="factory-chip-value">{hostname ?? t("factory.unknown")}</strong>
                        </span>
                        <span className={`factory-chip${freshness.stale ? " is-stale" : ""}`}>
                            <span className="factory-chip-label">{t("factory.updated")}</span>
                            <strong className="factory-chip-value">{updated}</strong>
                        </span>
                        {freshness.stale ? (
                            <span className="factory-chip factory-stale-badge" role="status">
                                {t("factory.stale")}
                            </span>
                        ) : null}
                    </div>
                    <nav className="factory-links" aria-label={t("factory.links")}>
                        <a href={homeHref}>{t("factory.link.home")}</a>
                        <a href={teamHref}>{t("factory.link.team")}</a>
                        <a href={boardHref}>{t("factory.link.board")}</a>
                        <button type="button" className="btn small outline" onClick={onRefresh} disabled={busy}>
                            {t("factory.refresh")}
                        </button>
                    </nav>
                    <p className="factory-scope muted small">{t("factory.scope")}</p>
                </div>
            </header>

            <section className="factory-panel factory-agents" aria-labelledby="factory-agents-title">
                <header className="factory-panel-head">
                    <div>
                        <h2 id="factory-agents-title">{t("factory.agents.title")}</h2>
                        <p className="factory-panel-subtitle">{t("factory.agents.subtitle")}</p>
                    </div>
                    <div className="factory-panel-meta">
                        <span className="factory-boundary-label" title={t("factory.boundary.note")}>
                            {t("factory.boundary.label")}
                        </span>
                        <span className="factory-count">{t("factory.agents.count", { count: agentCount })}</span>
                    </div>
                </header>
                <p className="factory-boundary-note">{t("factory.boundary.note")}</p>
                {graphLoading && graph === undefined ? <p className="factory-note">{t("factory.loading")}</p> : null}
                {graphError !== "" ? (
                    <div className="factory-banner error" role="alert">
                        <span>{graphError}</span>
                        <button type="button" className="btn small outline" onClick={onRefresh}>
                            {t("factory.retry")}
                        </button>
                    </div>
                ) : null}
                {freshness.stale ? (
                    <div className="factory-banner warning" role="status">
                        <span>{t("factory.staleDetail", { time: updated })}</span>
                    </div>
                ) : null}
                {graph !== undefined && groups.length === 0 ? (
                    <p className="factory-note">{t("factory.agents.empty")}</p>
                ) : null}
                {groups.map((group) => (
                    <div className="factory-cluster" key={group.cluster.clusterId}>
                        <h3 className="factory-cluster-title">
                            {group.cluster.kind === "team"
                                ? (group.cluster.label ?? t("team.nodeKind.team"))
                                : t("team.container.unassigned")}
                            <span className="factory-count">{group.agents.length}</span>
                        </h3>
                        <ul className="factory-tree">
                            {group.agents.map((entry) => (
                                <FactoryAgentRow key={entry.agent.nodeId} entry={entry} locale={locale} />
                            ))}
                        </ul>
                    </div>
                ))}
            </section>

            <section className="factory-panel factory-work" aria-labelledby="factory-work-title">
                <header className="factory-panel-head">
                    <div>
                        <h2 id="factory-work-title">{t("factory.work.title")}</h2>
                        <p className="factory-panel-subtitle">{t("factory.work.subtitle")}</p>
                    </div>
                    <a className="btn small outline" href={boardHref}>
                        {t("factory.work.open")}
                    </a>
                </header>
                {boardLoading && board === undefined ? <p className="factory-note">{t("factory.loading")}</p> : null}
                {boardError !== "" ? (
                    <div className="factory-banner error" role="alert">
                        <span>{boardError}</span>
                        <button type="button" className="btn small outline" onClick={onRefresh}>
                            {t("factory.retry")}
                        </button>
                    </div>
                ) : null}
                {board !== undefined && board.warnings.length > 0 ? (
                    <p className="factory-warning">{t("factory.work.warnings", { count: board.warnings.length })}</p>
                ) : null}
                <div className="factory-stages" data-stage-count={stages.length}>
                    {stages.map((stage) => (
                        <section
                            key={stage.id}
                            className="factory-stage"
                            data-factory-stage={stage.id}
                            aria-label={stageLabel(t, stage)}
                        >
                            <header className="factory-stage-head">
                                <h3>{stageLabel(t, stage)}</h3>
                                <span className="factory-count">{stage.cards.length}</span>
                            </header>
                            <div className="factory-stage-body">
                                {stage.cards.length === 0 ? (
                                    <p className="factory-note">{t("factory.work.empty")}</p>
                                ) : (
                                    stage.cards.map((card) => (
                                        <a
                                            key={card.id}
                                            className="factory-card"
                                            href={boardHref}
                                            title={t("factory.work.openCard", { title: card.title })}
                                        >
                                            <strong className="factory-card-title">{card.title}</strong>
                                            <span className="factory-card-meta">
                                                <span className={`factory-assignee assignee-${card.assignee}`}>
                                                    {t(`board.assignee.${card.assignee}`)}
                                                </span>
                                                {card.due === null ? null : (
                                                    <span>{t("board.card.due", { date: card.due })}</span>
                                                )}
                                            </span>
                                            {card.tags.length === 0 ? null : (
                                                <span className="factory-card-tags">
                                                    {card.tags.map((tag) => (
                                                        <span key={tag} className="factory-tag">
                                                            {tag}
                                                        </span>
                                                    ))}
                                                </span>
                                            )}
                                        </a>
                                    ))
                                )}
                            </div>
                        </section>
                    ))}
                </div>
                <p className="factory-readonly muted small">{t("factory.work.readonly")}</p>
            </section>

            <section
                className="factory-panel factory-needs"
                data-factory-needs="not-wired"
                aria-labelledby="factory-needs-title"
            >
                <header className="factory-panel-head">
                    <h2 id="factory-needs-title">{t("factory.needs.title")}</h2>
                </header>
                <p className="factory-note">{t("factory.needs.notWired")}</p>
            </section>

            <footer className="factory-foot">
                <p>{t("factory.readonly")}</p>
                <nav className="factory-links" aria-label={t("factory.links")}>
                    <a href={homeHref}>{t("factory.link.home")}</a>
                    <a href={teamHref}>{t("factory.link.team")}</a>
                    <a href={boardHref}>{t("factory.link.board")}</a>
                </nav>
            </footer>
        </div>
    );
}

/** Loader for the personal Factory: existing Host graph + existing board read. */
export function FactoryPage({
    client,
    fetcher = defaultGatewayFetch,
}: {
    readonly client: PagesWebClient;
    readonly fetcher?: GatewayFetch;
}) {
    const { t } = useI18n();
    const [graph, setGraph] = useState<TeamGraphReadModel | undefined>(undefined);
    const [graphLoading, setGraphLoading] = useState(true);
    const [graphError, setGraphError] = useState("");
    const [board, setBoard] = useState<BoardSnapshot | undefined>(undefined);
    const [boardLoading, setBoardLoading] = useState(true);
    const [boardError, setBoardError] = useState("");
    const [identity, setIdentity] = useState<FactoryHostIdentity | undefined>(undefined);
    const [now, setNow] = useState(() => Date.now());
    const [nonce, setNonce] = useState(0);
    const sourceRef = useRef<TeamHomeGraphSource | undefined>(undefined);
    const boardGeneration = useRef(0);

    const loadBoard = useCallback(
        async (signal?: AbortSignal) => {
            const generation = ++boardGeneration.current;
            setBoardLoading(true);
            setBoardError("");
            try {
                const next = await loadBoardCards(fetcher, "", signal);
                if (generation === boardGeneration.current && signal?.aborted !== true) {
                    setBoard(next);
                    setNow(Date.now());
                }
            } catch (cause) {
                if (generation === boardGeneration.current && signal?.aborted !== true) {
                    setBoardError(hostErrorMessage(cause, t("factory.error.board")));
                }
            } finally {
                if (generation === boardGeneration.current && signal?.aborted !== true) setBoardLoading(false);
            }
        },
        [fetcher, t]
    );

    const loadIdentity = useCallback(
        async (signal?: AbortSignal) => {
            try {
                const payload = await gatewayJson(fetcher, "/api/server/identity", signal ? { signal } : undefined);
                if (signal?.aborted !== true) setIdentity(factoryIdentityFromPayload(payload));
            } catch {
                // The profile/host chip shows "unknown"; the page's existing data
                // sources still work on a Host older than the identity field.
            }
        },
        [fetcher]
    );

    useEffect(() => {
        let active = true;
        let inFlight = false;
        const source = new TeamHomeGraphSource(client);
        sourceRef.current = source;
        const load = async (showLoading: boolean) => {
            if (inFlight || document.visibilityState === "hidden") return;
            inFlight = true;
            if (showLoading) setGraphLoading(true);
            try {
                const result = await source.load();
                if (!active) return;
                if (result.unchanged !== true) setGraph(result);
                setGraphError("");
                setNow(Date.now());
            } catch (cause) {
                if (!active) return;
                setGraphError(hostErrorMessage(cause, t("factory.error.graph")));
            } finally {
                inFlight = false;
                if (active) setGraphLoading(false);
            }
        };
        void load(true);
        const timer = setInterval(() => void load(false), POLL_MS);
        const onVisibility = () => {
            if (document.visibilityState === "visible") void load(false);
        };
        document.addEventListener("visibilitychange", onVisibility);
        return () => {
            active = false;
            if (sourceRef.current === source) sourceRef.current = undefined;
            clearInterval(timer);
            document.removeEventListener("visibilitychange", onVisibility);
        };
    }, [client, nonce, t]);

    useEffect(() => {
        const controller = new AbortController();
        void loadBoard(controller.signal);
        void loadIdentity(controller.signal);
        return () => controller.abort();
    }, [loadBoard, loadIdentity, nonce]);

    const refresh = useCallback(() => {
        sourceRef.current?.invalidate();
        setNonce((value) => value + 1);
    }, []);

    useHostInvalidation(client, refresh, { coalesceMs: 250 });

    const pathname = typeof window === "undefined" ? "/" : window.location.pathname;

    return (
        <FactoryPageView
            graph={graph}
            graphLoading={graphLoading}
            graphError={graphError}
            board={board}
            boardLoading={boardLoading}
            boardError={boardError}
            identity={identity}
            now={now}
            homeHref={pagePathFor("home", pathname)}
            teamHref={pagePathFor("team", pathname)}
            boardHref={pagePathFor("board", pathname)}
            onRefresh={refresh}
        />
    );
}
