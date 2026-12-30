/** @jsxImportSource @linxiraos/pi-tui */
/**
 * The pinned answer (`answerPin` slot): the latest direct answer — an agent
 * `answer://` write or a completed `/btw` answer — kept above the composer
 * while subagent and background-job reports stream into the transcript.
 *
 * The card shows the answer's title/question, format (HTML or Markdown),
 * streaming/complete status, open-in-IDE, answer history, fold and dismiss
 * controls, and a `N new updates` affordance counting async reports that
 * arrived while the pin was active. HTML answers include a `web` preview of
 * the workspace file (offline-safe HTML validated by the answer writer);
 * Markdown answers show the body preview when the controller read it.
 *
 * Narrow terminals (or a folded card) draw a one-line `zeta.answer.pin.compact`
 * row. Terminal look: `src/ui/styles/dock/answer-pin.ts`.
 *
 * The {@link AnswerPinEntry} artifact shape is structurally identical to the
 * core `answer://` module's `AnswerArtifact` (`url`, `path`, `format`,
 * `title?`, `question?`, `source`, `createdAt`, `size`), so the core hook can
 * pass its artifact to {@link AnswerPinModel.show} unchanged.
 */
import * as path from "node:path";
import { type Accessor, type JSXNode, signal } from "@linxiraos/pi-tui";
import { type TspMenuEntry } from "@linxiraos/pi-wire";
import { formatBytes } from "@linxiraos/pi-utils";
import { sanitizeDisplayText } from "../../extensibility/inventory/display-text";
import type { AnswerArtifact } from "../../answer/answer-artifact";
import "../styles/dock";

export type AnswerArtifactFormat = AnswerArtifact["format"];
export type AnswerArtifactSource = AnswerArtifact["source"];

/** Core `AnswerArtifact` (same contract shared with tool details and `/btw` hooks). */
export type AnswerArtifactView = AnswerArtifact;

export type AnswerPinStatus = "streaming" | "complete";

/** Optional context a caller (agent hook, `/btw` hook) adds around an artifact. */
export interface AnswerPinMeta {
	/** Default `complete`; a streaming turn may pin early and update on completion. */
	readonly status?: AnswerPinStatus;
	/** Markdown answer preview; when omitted the controller reads the artifact file. */
	readonly body?: string;
	/** Heading override (defaults to the artifact's own `title`/`question`). */
	readonly title?: string;
	/** Question override (defaults to the artifact's own `question`). */
	readonly question?: string;
	/** Open the workspace file in Zeta IDE (default true). */
	readonly autoOpen?: boolean;
}

/** One pinned answer. */
export interface AnswerPinEntry {
	readonly artifact: AnswerArtifactView;
	readonly status: AnswerPinStatus;
	/** Markdown body preview when available (the controller reads it lazily). */
	readonly body?: string;
	/** Epoch ms the pin last changed. */
	readonly updatedAt: number;
}

/** Columns below which the pin draws as a one-line row. */
export const ANSWER_PIN_COMPACT_COLUMNS = 64;
/** Pinned answers remembered for the Answers sheet (the workspace files are the storage). */
export const ANSWER_PIN_HISTORY_LIMIT = 30;

/** What the pin's model holds; the controller drives it. */
export class AnswerPinModel {
	readonly entry = signal<AnswerPinEntry | undefined>(undefined);
	readonly folded = signal(false);
	/** Unread async reports that arrived while the pin was active. */
	readonly activityCount = signal(0);
	/** One-line summary of the latest async report, the activity affordance's tooltip. */
	readonly activityLabel = signal<string | undefined>(undefined);
	/** This session's pinned answers, newest first (the Answers sheet's list). */
	readonly recent = signal<readonly AnswerPinEntry[]>([]);
	onOpen: ((entry: AnswerPinEntry) => void) | undefined;
	onDismiss: (() => void) | undefined;
	onHistory: (() => void) | undefined;
	onReviewActivity: (() => void) | undefined;

	/** Pin `entry` as the latest answer (replacing any earlier pin, expanding it, clearing unread). */
	show(entry: AnswerPinEntry): void {
		this.entry.set(entry);
		this.folded.set(false);
		this.activityCount.set(0);
		this.activityLabel.set(undefined);
		const recent = this.recent().filter(existing => existing.artifact.url !== entry.artifact.url);
		this.recent.set([entry, ...recent].slice(0, ANSWER_PIN_HISTORY_LIMIT));
	}

	/** Update the current pin when it is still the same artifact (a body read, streaming text). */
	update(entry: AnswerPinEntry): void {
		const current = this.entry.peek();
		if (!current || current.artifact.url !== entry.artifact.url) return;
		this.entry.set(entry);
		this.recent.set(this.recent().map(existing => (existing.artifact.url === entry.artifact.url ? entry : existing)));
	}

	/** Record an async report arriving while the pin is active (the shared unread affordance). */
	noteActivity(label: string): void {
		this.activityCount.update(count => count + 1);
		this.activityLabel.set(label);
	}

	clearActivity(): void {
		this.activityCount.set(0);
		this.activityLabel.set(undefined);
	}

	dismiss(): void {
		this.entry.set(undefined);
		this.folded.set(false);
		this.activityCount.set(0);
		this.activityLabel.set(undefined);
		this.onDismiss?.();
	}

	toggleFold(): void {
		this.folded.update(folded => !folded);
	}
}

/** The pin's heading: the artifact title, its question, or the file name. */
export function answerPinTitle(entry: AnswerPinEntry): string {
	const { artifact } = entry;
	return artifact.title?.trim() || artifact.question?.trim() || path.basename(artifact.path) || artifact.url;
}

/** The unread activity affordance's word. */
export function answerPinUpdates(count: number): string {
	return count === 1 ? "1 new update" : `${count} new updates`;
}

/** A workspace path as a `file://` URL for the native `web` preview. */
export function answerFileUrl(filePath: string): string {
	const normalized = filePath.replace(/\\/g, "/");
	const absolute = normalized.startsWith("/") ? normalized : `/${normalized}`;
	return `file://${encodeURI(absolute).replaceAll("#", "%23").replaceAll("?", "%3F")}`;
}

const FORMAT_LABEL: Readonly<Record<AnswerArtifactFormat, string>> = { html: "HTML", markdown: "Markdown" };
const STATUS_LABEL: Readonly<Record<AnswerPinStatus, string>> = { streaming: "Answering…", complete: "Complete" };

export interface AnswerPinProps {
	readonly model: AnswerPinModel;
	/** Terminal columns (reactive): narrower than {@link ANSWER_PIN_COMPACT_COLUMNS} draws the compact row. */
	readonly columns?: Accessor<number>;
}

/** See the module docs. */
export function AnswerPin(props: AnswerPinProps): JSXNode {
	const model = props.model;
	const run = (act: string, entry: AnswerPinEntry): void => {
		switch (act) {
			case "answer.open":
				model.onOpen?.(entry);
				break;
			case "answer.dismiss":
				model.dismiss();
				break;
			case "answer.fold":
				model.toggleFold();
				break;
			case "answer.history":
				model.onHistory?.();
				break;
			case "answer.activity":
				model.onReviewActivity?.();
				break;
		}
	};
	return () => {
		const entry = model.entry();
		if (!entry) return undefined;
		const folded = model.folded();
		const compact = folded || (props.columns?.() ?? 120) < ANSWER_PIN_COMPACT_COLUMNS;
		const artifact = entry.artifact;
		const title = answerPinTitle(entry);
		const updates = model.activityCount();
		const menu: TspMenuEntry[] = [
			{ id: "answer.open", label: "Open in Zeta IDE", icon: "open" },
			{ id: "answer.history", label: "Answer history", icon: "clock" },
			...(updates > 0 ? [{ id: "answer.activity" as const, label: "Review new activity" }] : []),
			"-",
			folded ? { id: "answer.fold", label: "Expand" } : { id: "answer.fold", label: "Fold to one line" },
			{ id: "answer.dismiss", label: "Dismiss", icon: "x" },
		];
		const actions = { menu, hold: menu };
		if (compact) {
			return (
				<row
					key="answer-pin"
					role="zeta.answer.pin.compact"
					align="center"
					gap="sm"
					actions={actions}
					onAction={act => run(act, entry)}
					term={{ pin: model }}
				>
					<badge
						key="format"
						role="zeta.answer.format"
						text={artifact.format === "html" ? "HTML" : "MD"}
						tone={artifact.format === "html" ? "accent" : "info"}
					/>
					<text key="title" role="zeta.answer.title" text={title} wrap="none" truncate="end" grow={1} />
					{entry.status === "streaming" ? (
						<spinner key="status" role="zeta.answer.status" style="starburst" tone="accent" />
					) : (
						<icon
							key="status"
							role="zeta.answer.status"
							name="check"
							tone="success"
							title={STATUS_LABEL[entry.status]}
							aria={STATUS_LABEL[entry.status]}
						/>
					)}
					{updates > 0 && (
						<badge
							key="activity"
							role="zeta.answer.activity"
							text={answerPinUpdates(updates)}
							tone="warning"
							title={model.activityLabel()}
							actions={{ click: "answer.activity" }}
						/>
					)}
					<icon
						key="open"
						role="zeta.answer.action.open"
						name="open"
						title="Open in Zeta IDE"
						actions={{ click: "answer.open" }}
					/>
					<icon
						key="expand"
						role="zeta.answer.action.expand"
						name="chev-r"
						title="Expand answer"
						actions={{ click: "answer.fold" }}
					/>
					<icon
						key="dismiss"
						role="zeta.answer.action.dismiss"
						name="x"
						title="Dismiss answer"
						actions={{ click: "answer.dismiss" }}
					/>
				</row>
			);
		}
		const question = artifact.question?.trim();
		const body = entry.body?.trim();
		return (
			<card
				key="answer-pin"
				role="zeta.answer.pin"
				tone={entry.status === "streaming" ? "pending" : "accent"}
				actions={actions}
				onAction={act => run(act, entry)}
				term={{ pin: model }}
			>
				<col gap="sm">
					<row key="head" role="zeta.answer.head" align="center" gap="sm">
						<badge
							key="format"
							role="zeta.answer.format"
							text={FORMAT_LABEL[artifact.format]}
							tone={artifact.format === "html" ? "accent" : "info"}
						/>
						<text key="title" role="zeta.answer.title" text={title} wrap="none" truncate="end" grow={1} />
						<row
							key="status"
							role="zeta.answer.status"
							align="center"
							gap="xs"
							tone={entry.status === "streaming" ? "pending" : "success"}
						>
							{entry.status === "streaming" ? (
								<spinner key="spinner" style="starburst" tone="accent" />
							) : (
								<icon key="done" name="check" />
							)}
							<text key="label" text={STATUS_LABEL[entry.status]} wrap="none" />
						</row>
						<row key="tools" role="zeta.answer.tools" align="center" gap="xs">
							<icon
								key="open"
								role="zeta.answer.action.open"
								name="open"
								title="Open in Zeta IDE"
								actions={{ click: "answer.open" }}
							/>
							<icon
								key="history"
								role="zeta.answer.action.history"
								name="clock"
								title="Answer history"
								actions={{ click: "answer.history" }}
							/>
							<icon
								key="fold"
								role="zeta.answer.action.fold"
								name="chev"
								title="Fold to one line"
								actions={{ click: "answer.fold" }}
							/>
							<icon
								key="dismiss"
								role="zeta.answer.action.dismiss"
								name="x"
								title="Dismiss answer"
								actions={{ click: "answer.dismiss" }}
							/>
						</row>
					</row>
					{question !== undefined && question !== "" && question !== title && (
						<md key="question" role="zeta.answer.question" text={question} />
					)}
					{body !== undefined && body !== "" && artifact.format === "markdown" && (
						<md
							key="body"
							role="zeta.answer.body"
							text={sanitizeDisplayText(body)}
							stream={entry.status === "streaming"}
						/>
					)}
					{artifact.format === "html" && (
						<web key="html" role="zeta.answer.html" url={answerFileUrl(artifact.path)} title={title} h="320px" />
					)}
					<row key="meta" role="zeta.answer.meta" align="center" gap="sm">
						<text
							key="source"
							role="zeta.answer.source"
							spans={[
								{ t: artifact.source, s: "muted" },
								{ t: ` · ${artifact.url}`, s: "dim" },
							]}
							wrap="none"
							truncate="end"
							grow={1}
						/>
						{updates > 0 && (
							<text
								key="activity"
								role="zeta.answer.activity"
								text={answerPinUpdates(updates)}
								tone="warning"
								title={model.activityLabel()}
								actions={{ click: "answer.activity" }}
								wrap="none"
							/>
						)}
						<text
							key="size"
							role="zeta.answer.size"
							spans={[{ t: formatBytes(artifact.size), s: "dim" }]}
							wrap="none"
						/>
					</row>
				</col>
			</card>
		);
	};
}
