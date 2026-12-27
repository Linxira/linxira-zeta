/** @jsxImportSource @linxiraos/pi-tui */
/**
 * The expandable waiting sequence (ADR-0218): a two-line-minimum activity row
 * for a yielded run that is waiting on background jobs.
 *
 * Wire contract (TUI and TSP share this tree):
 * - root `zeta.waiting` carries `jobId` / `description` / `artifact` /
 *   `expanded` / `project` for the primary job and the current project/session
 *   title;
 * - each job row `zeta.waiting.item` carries the same facts for that job;
 * - `expanded` shows every running job; collapsed shows the primary job plus a
 *   shared `zeta.ui.button` expander when more jobs exist.
 *
 * The Stopped-waiting notice (`event-controller`) and the dock tray/subagent
 * cards keep their existing ownership; this component only replaces the
 * working label while a run is paused on background jobs, so wait state is not
 * duplicated.
 */
import { For, type Accessor, type JSXNode, type Reactive } from "@linxiraos/pi-tui";
import "../styles/dock";
import { WAITING_TOGGLE_ACTION } from "../components/actions";

/** One background job the run is waiting on. */
export interface WaitingJob {
	readonly jobId: string;
	readonly description: string;
	readonly artifact?: string;
}

/** What the waiting sequence draws. */
export interface WaitingSpec {
	readonly jobs: readonly WaitingJob[];
	readonly project?: string;
	readonly expanded?: boolean;
}

export interface WaitingSequenceProps {
	readonly spec: WaitingSpec | Accessor<WaitingSpec | undefined>;
	readonly onToggle?: () => void;
	/** Key that ends the wait (Esc), shown beside the stop control. */
	readonly interruptKey?: string;
	readonly onInterrupt?: () => void;
	readonly nodeKey?: string;
}

/** Normalize a snapshot / wake-source item into a waiting row description. */
export function waitingDescription(item: {
	readonly intent?: string;
	readonly caption?: string;
	readonly label?: string;
	readonly id: string;
}): string {
	const description = item.intent?.trim() || item.caption?.trim() || item.label?.trim();
	return description && description.length > 0 ? description : `job ${item.id}`;
}

/** The artifact handle shown after `▸` (task → `agent://`, process/eval → `proc://`). */
export function waitingArtifact(item: {
	readonly id: string;
	readonly type?: string;
	readonly agentId?: string;
}): string {
	return item.type === "task" && item.agentId ? `agent://${item.agentId}` : `proc://${item.id}`;
}

function resolveSpec(spec: WaitingSequenceProps["spec"]): WaitingSpec | undefined {
	return typeof spec === "function" ? spec() : spec;
}

/** See the module docs. */
export function WaitingSequence(props: WaitingSequenceProps): JSXNode {
	const current = () => resolveSpec(props.spec) ?? { jobs: [] };
	const primary = () => current().jobs[0];
	const jobs = () => {
		const spec = current();
		return spec.expanded ? spec.jobs : spec.jobs.slice(0, 1);
	};
	const canExpand = () => current().jobs.length > 1;
	const expanded = () => current().expanded === true;
	const project = () => current().project;
	const jobId = () => primary()?.jobId ?? "";
	const description = () => primary()?.description ?? "background work";
	const artifact = () => primary()?.artifact;
	const expandedProp: Reactive<boolean | undefined> = () => expanded();
	const projectProp: Reactive<string | undefined> = () => project();
	const artifactProp: Reactive<string | undefined> = () => artifact();
	return (
		<col
			key={props.nodeKey}
			role="zeta.waiting"
			jobId={jobId}
			description={description}
			artifact={artifactProp}
			expanded={expandedProp}
			project={projectProp}
			actions={{ click: WAITING_TOGGLE_ACTION }}
			onAction={act => {
				if (act === WAITING_TOGGLE_ACTION) props.onToggle?.();
			}}
		>
			<row key="header" role="zeta.waiting.header" gap="xs" align="center">
				<text key="glyph" text="⎋" tone="accent" />
				<text
					key="label"
					text={() => `Waiting for background job ${jobId() || "…"}`}
					tone="muted"
					grow={1}
					truncate="end"
				/>
				{() =>
					project() !== undefined && (
						<text key="project" role="zeta.waiting.project" text={project()} tone="muted" />
					)
				}
			</row>
			<For each={() => jobs()}>
				{item => (
					<row
						key={item.jobId}
						role="zeta.waiting.item"
						jobId={item.jobId}
						description={item.description}
						artifact={item.artifact}
						expanded={expandedProp}
						project={projectProp}
						gap="xs"
						align="center"
						actions={{ click: WAITING_TOGGLE_ACTION }}
						onAction={act => {
							if (act === WAITING_TOGGLE_ACTION) props.onToggle?.();
						}}
					>
						<text key="branch" text="└─" tone="muted" />
						<spinner key="spin" style="starburst" tone="accent" />
						<text key="desc" text={() => `Running ${item.description}`} grow={1} truncate="end" />
						{() =>
							item.artifact !== undefined && (
								<text key="artifact" text={() => `▸ ${item.artifact}`} tone="muted" />
							)
						}
					</row>
				)}
			</For>
			{() =>
				canExpand() ? (
					<row key="expander" role="zeta.waiting.expander" justify="end" align="center">
						<button
							key="toggle"
							role="zeta.ui.button"
							variant="quiet"
							text={expanded() ? "Show less" : `Show all (${current().jobs.length})`}
							actions={{ click: WAITING_TOGGLE_ACTION }}
							onAction={act => {
								if (act === WAITING_TOGGLE_ACTION) props.onToggle?.();
							}}
						/>
					</row>
				) : undefined
			}
			{() =>
				props.interruptKey !== undefined ? (
					<row
						key="stop"
						role="zeta.waiting.stop"
						actions={{ click: "interrupt" }}
						onAction={act => {
							if (act === "interrupt") props.onInterrupt?.();
						}}
					>
						<text key="hint" spans={[{ t: "⎋ to stop waiting", s: "dim" }]} />
					</row>
				) : undefined
			}
		</col>
	);
}
