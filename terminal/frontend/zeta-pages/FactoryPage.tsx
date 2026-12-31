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
    StatsDashboardReadModel,
    TeamGraphReadModel,
    TokenUsageReadModel,
} from "@linxiraos/pages-contract";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { PagesWebClient } from "./client";
import { FactoryGraph } from "./FactoryGraphView";
import {
    factoryAgentGroups,
    factoryAttentionRows,
    factoryBoardStages,
    factoryCompletionSummary,
    factoryFreshness,
    factoryReportLinks,
    factoryTrendCells,
    factoryUsageTrend,
    factoryWorkerSource,
    factoryWorkforce,
    type FactoryAgentEntry,
    type FactoryCompletionSummary,
    type FactoryReportEntryPoints,
    type FactoryStageDefinition,
    type FactoryUsageTrend,
    type FactoryWorkerSource,
    type FactoryWorkforce,
} from "./factoryModel";
import { hostErrorMessage } from "./hostError";
import { useHostInvalidation } from "./hostEvents";
import { useI18n, type Translate } from "./i18n";
import { pagePathFor } from "./pageRoutes";
import { formatTokenCount } from "./UsagePanel";
import "./styles/factory.css";

const POLL_MS = 5_000;
/** Stats/usage reads are slower than the board and change less often. */
const USAGE_POLL_MS = 30_000;
/** First-level worker rows shown in the overview; the full tree follows below. */
const OVERVIEW_WORKER_ROWS = 6;

function formatTime(value: string | undefined, locale: string): string {
    if (!value) return "—";
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? value : date.toLocaleString(locale);
}

function stageLabel(t: Translate, stage: FactoryStageDefinition): string {
    if (stage.labelKey !== undefined) return t(stage.labelKey);
    return stage.label ?? stage.id;
}

/** Host-reported worker type/source, shared by overview and agent rows. */
function FactorySourceBadge({ source }: { readonly source: FactoryWorkerSource }) {
    const { t } = useI18n();
    const label = source.external
        ? source.label
        : source.kind === "member"
            ? t("factory.worker.source.member")
            : source.kind === "zeta"
                ? t("factory.worker.source.zeta")
                : t("factory.worker.source.unknown");
    return (
        <span className={`factory-source source-${source.kind}`} data-factory-source={source.id}>
            {label}
        </span>
    );
}

/** Honest usage availability; never a fabricated count. */
function FactoryUsageBadge({ source }: { readonly source: FactoryWorkerSource }) {
    const { t } = useI18n();
    if (source.usageReporting === "not-reported") {
        return (
            <span className="factory-usage-note" data-factory-usage="not-reported">
                {t("factory.worker.usage.notReported")}
            </span>
        );
    }
    if (source.usageReporting === "unknown") {
        return (
            <span className="factory-usage-note" data-factory-usage="unknown">
                {t("factory.worker.usage.unknown")}
            </span>
        );
    }
    return null;
}

function FactoryAgentRow({ entry, locale }: { readonly entry: FactoryAgentEntry; readonly locale: string }) {
    const { t } = useI18n();
    const { agent, boundary, depth, parentName, tier } = entry;
    const activity = boundary === "nested" ? undefined : (agent.activity ?? agent.assignment);
    const source = factoryWorkerSource(agent, boundary);
    return (
        <li
            className={`factory-agent boundary-${boundary}`}
            data-factory-boundary={boundary}
            data-factory-worker-source={source?.id}
            style={{ paddingLeft: `calc(var(--sp-12) + ${depth * 18}px)` }}
        >
            <div className="factory-agent-main">
                <span className={`factory-dot status-${agent.status}`} aria-hidden="true" />
                <strong className="factory-agent-name">{agent.displayName}</strong>
                <span className={`factory-tier tier-${tier}`}>{t(`factory.tier.${tier}`)}</span>
                {source === undefined ? null : <FactorySourceBadge source={source} />}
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
                {source === undefined ? null : <FactoryUsageBadge source={source} />}
                <time dateTime={agent.lastActivityAt}>{formatTime(agent.lastActivityAt, locale)}</time>
                {boundary === "nested" ? <span className="factory-nested-note">{t("factory.boundary.nested")}</span> : null}
            </div>
        </li>
    );
}

interface FactoryOverviewProps {
    readonly profile: string | undefined;
    readonly work: OpsBoardWork | undefined;
    readonly workLoading: boolean;
    readonly workError: string;
    readonly graph: TeamGraphReadModel | undefined;
    readonly graphError: string;
    readonly completion: FactoryCompletionSummary;
    readonly workforce: FactoryWorkforce;
    readonly trend: FactoryUsageTrend | undefined;
    readonly usageError: string;
    readonly usageLoading: boolean;
    readonly reports: FactoryReportEntryPoints;
    readonly locale: string;
}

/** Screenshot-ready leadership cards above the graph and agent tree. */
function FactoryOverview({
    profile,
    work,
    workLoading,
    workError,
    graph,
    graphError,
    completion,
    workforce,
    trend,
    usageError,
    usageLoading,
    reports,
    locale,
}: FactoryOverviewProps) {
    const { t } = useI18n();
    const cells = useMemo(() => factoryTrendCells(completion, trend), [completion, trend]);
    const workerRows = workforce.rows.slice(0, OVERVIEW_WORKER_ROWS);
    const workPending = work === undefined && workLoading;
    const workUnavailable = work === undefined && workError !== "" && !workLoading;
    const graphPending = graph === undefined && graphError === "";
    const graphUnavailable = graph === undefined && graphError !== "";
    const completedValue = work === undefined ? "—" : String(completion.today);
    const completedWeek = work === undefined ? "—" : String(completion.week);
    return (
        <section className="factory-overview" aria-labelledby="factory-overview-title" data-factory-overview="leadership">
            <header className="factory-overview-head">
                <div>
                    <h2 id="factory-overview-title">{t("factory.overview.title")}</h2>
                    <p className="factory-overview-subtitle">{t("factory.overview.subtitle")}</p>
                </div>
                <span className="factory-overview-badge">
                    {profile === "work" ? t("factory.overview.workOnly") : t("factory.overview.privateScope")}
                </span>
            </header>
            <div className="factory-overview-grid">
                <article className="factory-kpi" data-factory-kpi="completed">
                    <h3>{t("factory.overview.completed.title")}</h3>
                    <div className="factory-kpi-figures">
                        <div className="factory-kpi-figure">
                            <strong data-factory-completed="today">{completedValue}</strong>
                            <span>{t("factory.overview.completed.today")}</span>
                        </div>
                        <div className="factory-kpi-figure">
                            <strong data-factory-completed="week">{completedWeek}</strong>
                            <span>{t("factory.overview.completed.week")}</span>
                        </div>
                    </div>
                    {workPending ? (
                        <p className="factory-kpi-note">{t("factory.overview.completed.loading")}</p>
                    ) : workUnavailable ? (
                        <p className="factory-kpi-note factory-kpi-gap">{t("factory.overview.completed.unavailable")}</p>
                    ) : completion.unrecorded > 0 ? (
                        <p className="factory-kpi-note factory-kpi-gap">
                            {t("factory.overview.completed.unrecorded", { count: completion.unrecorded })}
                        </p>
                    ) : (
                        <p className="factory-kpi-note">
                            {t("factory.overview.completed.recorded", { count: completion.doneTotal })}
                        </p>
                    )}
                </article>

                <article className="factory-kpi" data-factory-kpi="output">
                    <h3>{t("factory.overview.output.title")}</h3>
                    {workPending ? (
                        <p className="factory-kpi-note">{t("factory.overview.completed.loading")}</p>
                    ) : workUnavailable ? (
                        <p className="factory-kpi-note">{t("factory.overview.completed.unavailable")}</p>
                    ) : completion.week === 0 ? (
                        <p className="factory-kpi-note">{t("factory.overview.output.empty")}</p>
                    ) : (
                        <ul className="factory-output-list">
                            {completion.output.map(row => (
                                <li
                                    key={row.id}
                                    data-factory-output-kind={row.kind}
                                    data-factory-output-source={row.worker?.id ?? ""}
                                >
                                    <span className="factory-output-name">
                                        {row.name ?? t(`factory.overview.output.${row.kind}`)}
                                    </span>
                                    {row.worker === undefined ? null : <FactorySourceBadge source={row.worker} />}
                                    <span className="factory-output-count">
                                        {t("factory.overview.output.weekCount", { count: row.week })}
                                    </span>
                                    {row.today > 0 ? (
                                        <span className="factory-output-today">
                                            {t("factory.overview.output.todayCount", { count: row.today })}
                                        </span>
                                    ) : null}
                                </li>
                            ))}
                        </ul>
                    )}
                    {completion.week > 0 && !completion.namedAttribution ? (
                        <p className="factory-kpi-note factory-kpi-gap">{t("factory.overview.output.unattributed")}</p>
                    ) : null}
                    <p className="factory-kpi-note">{t("factory.overview.output.source")}</p>
                </article>

                <article className="factory-kpi" data-factory-kpi="workers">
                    <h3>{t("factory.overview.workers.title")}</h3>
                    <div className="factory-kpi-figures">
                        <div className="factory-kpi-figure">
                            <strong data-factory-workers="running">
                                {graph === undefined ? "—" : workforce.status.running}
                            </strong>
                            <span>{t("factory.overview.workers.running")}</span>
                        </div>
                        <div className="factory-kpi-figure">
                            <strong data-factory-workers="total">{graph === undefined ? "—" : workforce.workers}</strong>
                            <span>{t("factory.overview.workers.total")}</span>
                        </div>
                    </div>
                    {graphPending ? (
                        <p className="factory-kpi-note">{t("factory.overview.workers.loading")}</p>
                    ) : graphUnavailable ? (
                        <p className="factory-kpi-note factory-kpi-gap">{t("factory.overview.workers.unavailable")}</p>
                    ) : workforce.bySource.length === 0 ? (
                        <p className="factory-kpi-note">{t("factory.overview.workers.empty")}</p>
                    ) : (
                        <ul className="factory-source-list" aria-label={t("factory.overview.workers.sources")}>
                            {workforce.bySource.map(item => (
                                <li key={item.source.id} data-factory-source-count={item.source.id}>
                                    <FactorySourceBadge source={item.source} />
                                    <strong>{item.count}</strong>
                                    <span>{t("factory.overview.workers.runningCount", { count: item.running })}</span>
                                </li>
                            ))}
                        </ul>
                    )}
                    {workerRows.length > 0 ? (
                        <ul className="factory-worker-list">
                            {workerRows.map(row => (
                                <li
                                    key={row.agent.nodeId}
                                    data-factory-worker={row.agent.nodeId}
                                    data-factory-worker-source={row.source.id}
                                >
                                    <span className="factory-worker-name">{row.agent.displayName}</span>
                                    <FactorySourceBadge source={row.source} />
                                    <span className={`factory-dot status-${row.agent.status}`} aria-hidden="true" />
                                    <span className="factory-status">{t(`team.status.${row.agent.status}`)}</span>
                                    <span className="factory-worker-activity">
                                        {row.agent.activity ?? row.agent.assignment ?? t("factory.overview.workers.noActivity")}
                                    </span>
                                    <FactoryUsageBadge source={row.source} />
                                </li>
                            ))}
                        </ul>
                    ) : null}
                    {workforce.rows.length > OVERVIEW_WORKER_ROWS ? (
                        <p className="factory-kpi-note">
                            {t("factory.overview.workers.more", {
                                count: workforce.rows.length - OVERVIEW_WORKER_ROWS,
                            })}
                        </p>
                    ) : null}
                    {workforce.externalWorkers > 0 ? (
                        <p className="factory-kpi-note">{t("factory.overview.workers.externalUsage")}</p>
                    ) : null}
                    {workforce.usageUnknown > 0 ? (
                        <p className="factory-kpi-note factory-kpi-gap">
                            {t("factory.overview.workers.usageUnknown", { count: workforce.usageUnknown })}
                        </p>
                    ) : null}
                </article>

                <article className="factory-kpi factory-kpi-trend" data-factory-kpi="trend">
                    <h3>{t("factory.overview.trend.title")}</h3>
                    {trend !== undefined ? (
                        <div className="factory-kpi-figures">
                            <div className="factory-kpi-figure">
                                <strong>{formatTokenCount(trend.todayTokens, locale)}</strong>
                                <span>{t("factory.overview.trend.todayTokens")}</span>
                            </div>
                            <div className="factory-kpi-figure">
                                <strong>{formatTokenCount(trend.weekTokens, locale)}</strong>
                                <span>{t("factory.overview.trend.weekTokens")}</span>
                            </div>
                            <div className="factory-kpi-figure">
                                <strong>{work === undefined ? "—" : completion.today}</strong>
                                <span>{t("factory.overview.trend.todayDone")}</span>
                            </div>
                            <div className="factory-kpi-figure">
                                <strong>{work === undefined ? "—" : completion.week}</strong>
                                <span>{t("factory.overview.trend.weekDone")}</span>
                            </div>
                        </div>
                    ) : null}
                    {trend === undefined ? (
                        <p className="factory-kpi-note">
                            {usageLoading
                                ? t("factory.overview.trend.loading")
                                : usageError !== ""
                                    ? usageError
                                    : t("factory.overview.trend.unavailable")}
                        </p>
                    ) : (
                        <>
                            {trend.unavailableReason !== undefined ? (
                                <p className="factory-kpi-note factory-kpi-gap">{trend.unavailableReason}</p>
                            ) : trend.empty ? (
                                <p className="factory-kpi-note">{t("factory.overview.trend.empty")}</p>
                            ) : null}
                            {usageError !== "" ? <p className="factory-kpi-note factory-kpi-gap">{usageError}</p> : null}
                            <div
                                className="factory-trend"
                                role="img"
                                aria-label={t("factory.overview.trend.chart")}
                                data-factory-trend="tokens-and-done"
                            >
                                {cells.map(cell => (
                                    <div
                                        key={cell.date}
                                        className="factory-trend-day"
                                        title={t("factory.overview.trend.point", {
                                            date: cell.date,
                                            tokens:
                                                cell.tokens === undefined
                                                    ? t("factory.overview.trend.notReported")
                                                    : formatTokenCount(cell.tokens, locale),
                                            done: cell.completed,
                                        })}
                                    >
                                        <div className="factory-trend-track">
                                            {cell.tokenPct > 0 ? (
                                                <span className="factory-trend-token" style={{ height: `${cell.tokenPct}%` }} />
                                            ) : null}
                                        </div>
                                        <div className="factory-trend-track factory-trend-track-done">
                                            {cell.donePct > 0 ? (
                                                <span className="factory-trend-done" style={{ height: `${cell.donePct}%` }} />
                                            ) : null}
                                        </div>
                                        <span className="factory-trend-label">{cell.date.slice(5)}</span>
                                    </div>
                                ))}
                            </div>
                            <p className="factory-trend-legend">
                                <span>
                                    <i className="factory-trend-swatch is-token" aria-hidden="true" />
                                    {t("factory.overview.trend.tokens")}
                                </span>
                                <span>
                                    <i className="factory-trend-swatch is-done" aria-hidden="true" />
                                    {t("factory.overview.trend.done")}
                                </span>
                            </p>
                        </>
                    )}
                    <p className="factory-kpi-note">{t("factory.overview.trend.source")}</p>
                </article>

                <article className="factory-kpi factory-kpi-reports" data-factory-kpi="reports">
                    <h3>{t("factory.overview.reports.title")}</h3>
                    <span className="factory-zero-token">{t("factory.overview.reports.zeroToken")}</span>
                    <p className="factory-kpi-note">{t("factory.overview.reports.subtitle")}</p>
                    {reports.state === "pending" ? (
                        <p className="factory-kpi-note">{t("factory.overview.reports.loading")}</p>
                    ) : null}
                    {reports.state === "ready" ? (
                        <div className="factory-report-links">
                            {reports.links.map(link => (
                                <a
                                    key={link.period}
                                    className="btn small outline"
                                    href={link.url}
                                    target="_blank"
                                    rel="noreferrer"
                                    data-factory-report={link.period}
                                >
                                    {t(`factory.overview.reports.${link.period}`)}
                                </a>
                            ))}
                        </div>
                    ) : null}
                    {reports.state === "unavailable" ? (
                        <p className="factory-kpi-note factory-kpi-gap">
                            {reports.reason ?? t("factory.overview.reports.unavailable")}
                        </p>
                    ) : null}
                    <p className="factory-kpi-note">{t("factory.overview.reports.private")}</p>
                </article>
            </div>
        </section>
    );
}

export interface FactoryPageViewProps {
    readonly graph: TeamGraphReadModel | undefined;
    readonly graphLoading: boolean;
    readonly graphError: string;
    readonly work: OpsBoardWork | undefined;
    readonly workLoading: boolean;
    readonly workError: string;
    /** Profile-level token usage from the existing `usage.get` read model. */
    readonly usage: TokenUsageReadModel | undefined;
    readonly usageLoading: boolean;
    readonly usageError: string;
    /** Existing Stats dashboard probe; the report links are built from its origin. */
    readonly dashboard: StatsDashboardReadModel | undefined;
    readonly dashboardError: string;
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
    usage,
    usageLoading,
    usageError,
    dashboard,
    dashboardError,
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
    const workforce = useMemo(() => factoryWorkforce(groups), [groups]);
    const completion = useMemo(() => factoryCompletionSummary(cards ?? [], now, graph), [cards, now, graph]);
    const usageTrend = useMemo(() => (usage === undefined ? undefined : factoryUsageTrend(usage, now)), [usage, now]);
    const reports = useMemo(() => factoryReportLinks(dashboard, dashboardError), [dashboard, dashboardError]);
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

            <FactoryOverview
                profile={profile}
                work={work}
                workLoading={workLoading}
                workError={workError}
                graph={graph}
                graphError={graphError}
                completion={completion}
                workforce={workforce}
                trend={usageTrend}
                usageError={usageError}
                usageLoading={usageLoading}
                reports={reports}
                locale={locale}
            />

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
                {groups.map(group => (
                    <div className="factory-cluster" key={group.cluster.clusterId}>
                        <h3 className="factory-cluster-title">
                            {group.cluster.kind === "team"
                                ? (group.cluster.label ?? t("team.nodeKind.team"))
                                : t("team.container.unassigned")}
                            <span className="factory-count">{group.agents.length}</span>
                        </h3>
                        <ul className="factory-tree">
                            {group.agents.map(entry => (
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
                        {stages.map(stage => (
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
                                        stage.cards.map(card => (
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
                                                        {card.tags.map(tag => (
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
                        {attention.map(row => (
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
    return surface?.gaps.find(gap => gap.id === id)?.detail ?? "";
}

/** Loader for the personal Factory: one body-free Host read model. */
export function FactoryPage({ client }: { readonly client: PagesWebClient }) {
    const { t } = useI18n();
    const [surface, setSurface] = useState<OpsBoardReadModel | undefined>(undefined);
    const [graph, setGraph] = useState<TeamGraphReadModel | undefined>(undefined);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState("");
    const [usage, setUsage] = useState<TokenUsageReadModel | undefined>(undefined);
    const [usageLoading, setUsageLoading] = useState(true);
    const [usageError, setUsageError] = useState("");
    const [dashboard, setDashboard] = useState<StatsDashboardReadModel | undefined>(undefined);
    const [dashboardError, setDashboardError] = useState("");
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
                    setGraph(previous =>
                        previous === undefined ? previous : { ...previous, generatedAt: result.generatedAt },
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

    // Token usage and the existing Stats dashboard probe are slower reads than
    // the board. They run on the same refresh nonce but poll less often, and a
    // failed dashboard probe never blocks the usage series.
    useEffect(() => {
        let active = true;
        let inFlight = false;
        const load = async (showLoading: boolean) => {
            if (inFlight || document.visibilityState === "hidden") return;
            inFlight = true;
            if (showLoading) setUsageLoading(true);
            void client.query("stats.dashboard", {}).then(
                next => {
                    if (!active) return;
                    setDashboard(next);
                    setDashboardError("");
                },
                cause => {
                    if (!active) return;
                    setDashboardError(hostErrorMessage(cause, t("factory.overview.reports.unavailable")));
                },
            );
            try {
                const next = await client.query("usage.get", {});
                if (!active) return;
                setUsage(next);
                setUsageError("");
            } catch (cause) {
                if (!active) return;
                setUsageError(hostErrorMessage(cause, t("factory.overview.trend.error")));
            } finally {
                inFlight = false;
                if (active) setUsageLoading(false);
            }
        };
        void load(true);
        const timer = setInterval(() => void load(false), USAGE_POLL_MS);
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

    const refresh = useCallback(() => setNonce(value => value + 1), []);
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
            usage={usage}
            usageLoading={usageLoading}
            usageError={usageError}
            dashboard={dashboard}
            dashboardError={dashboardError}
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
