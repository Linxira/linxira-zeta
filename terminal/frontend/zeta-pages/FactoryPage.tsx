/**
 * Personal Factory (`/factory`): a read-only operations face over the active
 * Host profile.
 *
 * One Host query (`board.get`) supplies the whole surface: the existing Team
 * graph without room bodies, the existing board without card briefs, the
 * profile identity fields, and the real "needs you" dialogs of live sessions.
 * Missing parts arrive as explicit `gaps[]`; the page shows the gap instead of
 * inventing data. There is no Factory store, scheduler, spawn/configure/stop/
 * approve action, or cross-profile read in this slice. Nested agents are
 * aggregate structure: the surface communicates only at the first-level worker
 * boundary and never displays child message bodies or transcripts.
 */
import type {
    OpsAttentionItem,
    OpsBoardIdentity,
    OpsBoardReadModel,
    OpsBoardWork,
    TeamGraphReadModel,
} from "@linxiraos/pages-contract";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { PagesWebClient } from "./client";
import { FactoryGraph } from "./FactoryGraphView";
import {
    factoryAgentGroups,
    factoryAttentionRows,
    factoryBoardStages,
    factoryFreshness,
    type FactoryAgentEntry,
    type FactoryStageDefinition,
} from "./factoryModel";
import { hostErrorMessage } from "./hostError";
import { useHostInvalidation } from "./hostEvents";
import { useI18n, type Translate } from "./i18n";
import { pagePathFor } from "./pageRoutes";
import "./styles/factory.css";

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
    readonly work: OpsBoardWork | undefined;
    readonly workLoading: boolean;
    readonly workError: string;
    readonly identity: OpsBoardIdentity | undefined;
    /** Real producer rows only; an empty array means "nothing is waiting". */
    readonly needsYou: ReadonlyArray<OpsAttentionItem>;
    /** Non-empty when the attention producer could not be read. */
    readonly needsError: string;
    readonly staleAfterMs?: number;
    readonly now: number;
    readonly homeHref: string;
    readonly teamHref: string;
    readonly boardHref: string;
    readonly onRefresh: () => void;
}

/** Presentational Factory surface; the loader below supplies the Host read model. */
export function FactoryPageView({
    graph,
    graphLoading,
    graphError,
    work,
    workLoading,
    workError,
    identity,
    needsYou,
    needsError,
    staleAfterMs = 30_000,
    now,
    homeHref,
    teamHref,
    boardHref,
    onRefresh,
}: FactoryPageViewProps) {
    const { t, locale } = useI18n();
    const groups = useMemo(() => (graph === undefined ? [] : factoryAgentGroups(graph)), [graph]);
    const agentCount = groups.reduce((count, group) => count + group.agents.length, 0);
    const cards = work?.cards;
    const stages = useMemo(() => factoryBoardStages(cards ?? []), [cards]);
    const freshness = factoryFreshness(graph?.generatedAt, now, staleAfterMs);
    const attention = useMemo(() => factoryAttentionRows(needsYou, graph), [needsYou, graph]);
    const profile = identity?.profile;
    const hostname = identity?.hostname;
    const updated = graph === undefined ? "—" : formatTime(graph.generatedAt, locale);
    const busy = graphLoading || workLoading;
    const needsState = needsError !== "" ? "unavailable" : attention.length === 0 ? "empty" : "live";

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

            <FactoryGraph
                graph={graph}
                profile={profile}
                freshness={freshness}
                loading={graphLoading}
                error={graphError}
                onRefresh={onRefresh}
            />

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
                {workLoading && work === undefined ? <p className="factory-note">{t("factory.loading")}</p> : null}
                {workError !== "" ? (
                    <div className="factory-banner error" role="alert">
                        <span>{workError}</span>
                        <button type="button" className="btn small outline" onClick={onRefresh}>
                            {t("factory.retry")}
                        </button>
                    </div>
                ) : null}
                {work !== undefined && work.warnings.length > 0 ? (
                    <p className="factory-warning">{t("factory.work.warnings", { count: work.warnings.length })}</p>
                ) : null}
                {work === undefined ? null : (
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
                )}
                <p className="factory-readonly muted small">{t("factory.work.readonly")}</p>
            </section>

            <section
                className="factory-panel factory-needs"
                data-factory-needs={needsState}
                aria-labelledby="factory-needs-title"
            >
                <header className="factory-panel-head">
                    <div>
                        <h2 id="factory-needs-title">{t("factory.needs.title")}</h2>
                        <p className="factory-panel-subtitle">{t("factory.needs.subtitle")}</p>
                    </div>
                    {needsError === "" ? <span className="factory-count">{attention.length}</span> : null}
                </header>
                {needsError !== "" ? (
                    <div className="factory-banner error" role="alert">
                        <span>{needsError}</span>
                        <button type="button" className="btn small outline" onClick={onRefresh}>
                            {t("factory.retry")}
                        </button>
                    </div>
                ) : attention.length === 0 ? (
                    <p className="factory-note">{t("factory.needs.empty")}</p>
                ) : (
                    <ul className="factory-needs-list">
                        {attention.map((row) => (
                            <li
                                key={row.item.id}
                                className="factory-need"
                                data-factory-need={row.item.method}
                                data-factory-need-session={row.item.sessionId}
                            >
                                <span className={`factory-need-kind kind-${row.item.method}`}>
                                    {t(`factory.needs.method.${row.item.method}`)}
                                </span>
                                <span className="factory-need-agent">{row.agentName ?? row.item.sessionId}</span>
                                <time dateTime={row.item.since}>{formatTime(row.item.since, locale)}</time>
                            </li>
                        ))}
                    </ul>
                )}
                <p className="factory-readonly muted small">{t("factory.needs.source")}</p>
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

/** One missing producer's sentence, or "" when the part is present. */
function gapMessage(surface: OpsBoardReadModel | undefined, id: "graph" | "board" | "identity" | "attention"): string {
    return surface?.gaps.find((gap) => gap.id === id)?.detail ?? "";
}

/** Loader for the personal Factory: one body-free Host read model. */
export function FactoryPage({ client }: { readonly client: PagesWebClient }) {
    const { t } = useI18n();
    const [surface, setSurface] = useState<OpsBoardReadModel | undefined>(undefined);
    const [graph, setGraph] = useState<TeamGraphReadModel | undefined>(undefined);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState("");
    const [now, setNow] = useState(() => Date.now());
    const [nonce, setNonce] = useState(0);
    const versionRef = useRef<string | undefined>(undefined);

    useEffect(() => {
        let active = true;
        let inFlight = false;
        const load = async (showLoading: boolean) => {
            if (inFlight || document.visibilityState === "hidden") return;
            inFlight = true;
            if (showLoading) setLoading(true);
            try {
                const sinceVersion = versionRef.current;
                const result = await client.query("board.get", sinceVersion === undefined ? {} : { sinceVersion });
                if (!active) return;
                versionRef.current = result.version;
                // An unchanged graph is omitted; keep the rendered graph but move
                // its verified-at stamp forward, because the Host just compared it.
                // A graph gap clears it so stale topology is never shown as current.
                if (result.graph !== undefined) setGraph(result.graph);
                else if (result.graphUnchanged === true) {
                    setGraph((previous) =>
                        previous === undefined ? previous : { ...previous, generatedAt: result.generatedAt }
                    );
                }
                if (gapMessage(result, "graph") !== "") setGraph(undefined);
                setSurface(result);
                setError("");
                setNow(Date.now());
            } catch (cause) {
                if (!active) return;
                setError(hostErrorMessage(cause, t("factory.error.surface")));
                setNow(Date.now());
            } finally {
                inFlight = false;
                if (active) setLoading(false);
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
            clearInterval(timer);
            document.removeEventListener("visibilitychange", onVisibility);
        };
    }, [client, nonce, t]);

    const refresh = useCallback(() => setNonce((value) => value + 1), []);
    useHostInvalidation(client, refresh, { coalesceMs: 250 });

    const pathname = typeof window === "undefined" ? "/" : window.location.pathname;
    const graphGap = gapMessage(surface, "graph");
    const boardGap = gapMessage(surface, "board");

    return (
        <FactoryPageView
            graph={graph}
            graphLoading={loading && graph === undefined}
            graphError={graphGap !== "" ? graphGap : error}
            work={surface?.work}
            workLoading={loading && surface?.work === undefined}
            workError={boardGap !== "" ? boardGap : error}
            identity={surface?.identity}
            needsYou={surface?.needsYou ?? []}
            needsError={gapMessage(surface, "attention")}
            staleAfterMs={surface?.staleAfterMs}
            now={now}
            homeHref={pagePathFor("home", pathname)}
            teamHref={pagePathFor("team", pathname)}
            boardHref={pagePathFor("board", pathname)}
            onRefresh={refresh}
        />
    );
}
