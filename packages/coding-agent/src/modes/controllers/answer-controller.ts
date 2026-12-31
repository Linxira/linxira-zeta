/**
 * Direct-answer pin controller: consumes the core `answer://` artifact
 * metadata (agent writes and completed `/btw` answers), pins the latest in the
 * `answerPin` dock card, auto-opens its workspace file in Zeta IDE, exposes
 * the Answers history sheet, and keeps the transcript's auto-follow paused
 * while the pin is active so async reports do not bury it.
 *
 * Integration seam: the `answer` module / event controller calls
 * `ctx.presentAnswerArtifact(artifact, meta)` (or this controller's
 * {@link AnswerController.acceptArtifact}), which accepts the core
 * `AnswerArtifact` structurally unchanged. Serialization is single-flight:
 * one `zetaide` handoff at a time, the newest pending artifact opened next.
 */
import * as fsSync from "node:fs";
import { createRoot, effect, jsx, type KeyEvent, untrack } from "@linxiraos/pi-tui";
import { logger } from "@linxiraos/pi-utils";
import { M } from "../../i18n";
import type { AnswerArtifactView, AnswerPinEntry, AnswerPinMeta, AnswerPinModel } from "../../ui/dock/answer-pin";
import {
	AnswerHistoryModel,
	AnswerHistoryPanel,
	answerHistorySheet,
} from "../../ui/overlays/panels/answer-history-panel";
import type { OverlayHandle } from "../../ui/shell";
import type { InteractiveModeContext } from "../types";
import { openInHostZetaIde, runZetaIdeHandoff, zetaIdeAnswerArgs, type ZetaIdeHandoffResult } from "../utils/zeta-ide";
import { ANSWER_ARTIFACT_EVENT_CHANNEL, answerArtifactFromEvent } from "../../answer/answer-artifact";

/** Largest Markdown body preview read for the card (bytes). */
const ANSWER_BODY_PREVIEW_BYTES = 8192;

/** How a controller opens an artifact in Zeta IDE; tests may substitute it. */
export type AnswerIdeOpen = (
	artifact: AnswerArtifactView,
	options: { readonly cwd: string },
) => Promise<ZetaIdeHandoffResult>;

export interface AnswerControllerOptions {
	readonly openInIde?: AnswerIdeOpen;
}

export class AnswerController {
	readonly model: AnswerPinModel;
	#disposed = false;
	#handoffInFlight = false;
	#pendingOpen: AnswerArtifactView | undefined;
	#pendingAnnounce = false;
	#historyOverlay: OverlayHandle | undefined;
	#disposeDraftWatch: (() => void) | undefined;
	#unsubscribeEventBus: (() => void) | undefined;
	/** Artifacts already presented (an event and a direct hook for the same write present once). */
	readonly #seen = new Set<string>();
	readonly #openInIde: AnswerIdeOpen;

	constructor(
		private readonly ctx: InteractiveModeContext,
		options: AnswerControllerOptions = {},
	) {
		this.model = ctx.hud.answerPin;
		this.#openInIde =
			options.openInIde ??
			((artifact, { cwd }) => {
				// A host-ide Terminal opens the artifact in its native right split;
				// the agent keeps the left pane. The suspend handoff remains the
				// fallback for hosts without the capability.
				if (
					openInHostZetaIde(ctx.shell.host, {
						mode: "answer",
						arg: artifact.path,
						format: artifact.format,
					})
				) {
					return Promise.resolve<ZetaIdeHandoffResult>({ ok: true, exitCode: 0 });
				}
				return runZetaIdeHandoff(ctx, zetaIdeAnswerArgs(artifact), { cwd });
			});
		this.model.onOpen = entry => void this.#openArtifact(entry.artifact, true);
		this.model.onDismiss = () => this.#onDismiss();
		this.model.onHistory = () => this.showHistory();
		this.model.onReviewActivity = () => this.#reviewActivity();
		this.#unsubscribeEventBus = ctx.eventBus?.on(ANSWER_ARTIFACT_EVENT_CHANNEL, data => {
			const artifact = answerArtifactFromEvent(data);
			if (artifact) this.acceptArtifact(artifact);
		});
		// A pending auto-open waits for the composer's draft to clear, so a handoff never steals typing.
		this.#disposeDraftWatch = createRoot(dispose => {
			effect(() => {
				this.ctx.composer.text();
				untrack(() => this.#flushPendingOpen());
			});
			return dispose;
		});
	}

	/**
	 * Pin `artifact` as the latest direct answer and auto-open it in Zeta IDE.
	 * Called live from the `answer://` hooks; the pin shows even when the IDE is
	 * missing or the handoff is deferred.
	 */
	acceptArtifact(artifact: AnswerArtifactView, meta: AnswerPinMeta = {}): void {
		if (this.#disposed) return;
		const key = `${artifact.url}\u0000${artifact.path}\u0000${artifact.createdAt}\u0000${meta.status ?? "complete"}`;
		if (this.#seen.has(key)) {
			this.updateArtifact(artifact, meta);
			return;
		}
		this.#seen.add(key);
		if (this.#seen.size > 64) {
			const oldest = this.#seen.values().next().value;
			if (oldest !== undefined) this.#seen.delete(oldest);
		}
		const entry: AnswerPinEntry = {
			artifact: {
				...artifact,
				...(meta.title !== undefined ? { title: meta.title } : {}),
				...(meta.question !== undefined ? { question: meta.question } : {}),
			},
			status: meta.status ?? "complete",
			...(meta.body !== undefined ? { body: meta.body } : {}),
			updatedAt: Date.now(),
		};
		this.model.show(entry);
		this.ctx.shell.setTranscriptFollowPaused(true);
		if (entry.body === undefined && entry.artifact.format === "markdown") void this.#readPreview(entry);
		if (meta.autoOpen !== false) this.#scheduleAutoOpen(entry.artifact);
	}

	/** Update the current pin (a streaming answer finishing, or its preview arriving). */
	updateArtifact(artifact: AnswerArtifactView, meta: AnswerPinMeta = {}): void {
		if (this.#disposed) return;
		const current = this.model.entry.peek();
		if (!current || current.artifact.url !== artifact.url) return;
		this.model.update({
			artifact: {
				...artifact,
				...(meta.title !== undefined ? { title: meta.title } : {}),
				...(meta.question !== undefined ? { question: meta.question } : {}),
			},
			status: meta.status ?? "complete",
			...(meta.body !== undefined
				? { body: meta.body }
				: { ...(current.body !== undefined ? { body: current.body } : {}) }),
			updatedAt: Date.now(),
		});
	}

	/** Whether new async reports fold into one activity group now. */
	shouldGroupAsyncActivity(): boolean {
		return this.model.entry() !== undefined || !this.ctx.shell.followingTranscript();
	}

	/** Record a report folded into the activity group against the pin's unread affordance. */
	noteAsyncActivity(label: string): void {
		if (this.model.entry.peek() !== undefined) this.model.noteActivity(label);
	}

	/** Open the Answers history sheet (the session's pinned answers, newest first). */
	showHistory(): void {
		if (this.#historyOverlay) return;
		const model = new AnswerHistoryModel(this.model.recent(), {
			onOpen: entry => void this.#openArtifact(entry.artifact, true),
			onClose: () => this.#closeHistory(),
		});
		const handle = this.ctx.shell.overlays.show(
			() =>
				jsx("overlay", {
					...(this.ctx.shell.native() ? answerHistorySheet(model) : { size: "full", role: "zeta.app.screen" }),
					onKey: (key: KeyEvent) => model.key(key),
					children: AnswerHistoryPanel({ model }),
				}),
			{ onClose: () => this.#historyClosed(handle) },
		);
		this.#historyOverlay = handle;
	}

	dispose(): void {
		if (this.#disposed) return;
		this.#disposed = true;
		this.#unsubscribeEventBus?.();
		this.#unsubscribeEventBus = undefined;
		this.#disposeDraftWatch?.();
		this.#disposeDraftWatch = undefined;
		this.#closeHistory();
		this.#pendingOpen = undefined;
		this.ctx.shell.setTranscriptFollowPaused(false);
	}

	#closeHistory(): void {
		this.#historyOverlay?.close();
	}

	#historyClosed(handle: OverlayHandle): void {
		if (this.#historyOverlay !== handle) return;
		this.#historyOverlay = undefined;
	}

	#onDismiss(): void {
		this.#closeHistory();
		this.ctx.shell.setTranscriptFollowPaused(false);
	}

	#reviewActivity(): void {
		this.model.clearActivity();
		this.ctx.shell.scrollTranscript("end");
	}

	#scheduleAutoOpen(artifact: AnswerArtifactView): void {
		this.#pendingOpen = artifact;
		this.#pendingAnnounce = false;
		queueMicrotask(() => this.#flushPendingOpen());
	}

	#flushPendingOpen(): void {
		if (this.#disposed || this.#handoffInFlight) return;
		const artifact = this.#pendingOpen;
		if (!artifact) return;
		if (!this.#pendingAnnounce && (this.ctx.composer.text().trim() !== "" || this.ctx.approvalOwnsComposer)) {
			return;
		}
		this.#pendingOpen = undefined;
		const announce = this.#pendingAnnounce;
		this.#pendingAnnounce = false;
		void this.#runOpen(artifact, announce);
	}

	async #openArtifact(artifact: AnswerArtifactView, announce: boolean): Promise<void> {
		if (this.#handoffInFlight) {
			this.#pendingOpen = artifact;
			this.#pendingAnnounce = announce;
			return;
		}
		await this.#runOpen(artifact, announce);
	}

	async #runOpen(artifact: AnswerArtifactView, announce: boolean): Promise<void> {
		if (this.#disposed || this.#handoffInFlight) return;
		this.#handoffInFlight = true;
		try {
			const cwd = this.ctx.sessionManager.getCwd() || process.cwd();
			const result = await this.#openInIde(artifact, { cwd });
			if (!result.ok) {
				if (result.reason === "unsupported") {
					const message = M.ideUnsupportedFmt
						.replace("%s", () => result.command ?? "")
						.replace("%s", () => (result.missing ?? []).join(", "));
					if (announce) this.ctx.showError(message);
					else
						logger.warn("Answer IDE handoff unsupported zetaide", {
							path: artifact.path,
							command: result.command,
							missing: result.missing,
						});
				} else if (result.reason === "exit") {
					const message = M.ideChildExitFmt.replace("%s", String(result.exitCode ?? 0));
					if (announce) this.ctx.showError(message);
					else
						logger.warn("Answer IDE handoff exited non-zero", { path: artifact.path, exitCode: result.exitCode });
				} else if (result.reason === "launch") {
					const message = M.ideLaunchFailedFmt.replace("%s", () => result.message ?? "");
					if (announce) this.ctx.showError(message);
					else logger.warn("Answer IDE handoff failed", { path: artifact.path, error: result.message });
				} else if (announce) {
					this.ctx.showError(M.ideNotFound);
				} else {
					logger.debug("zetaide not found; answer pinned without IDE handoff", { path: artifact.path });
				}
			}
		} finally {
			this.#handoffInFlight = false;
			this.#flushPendingOpen();
		}
	}

	/** Read a bounded Markdown preview for the card; a failure leaves the metadata-only card. */
	async #readPreview(entry: AnswerPinEntry): Promise<void> {
		const { path, url } = entry.artifact;
		if (!fsSync.existsSync(path)) return;
		try {
			const text = await Bun.file(path).slice(0, ANSWER_BODY_PREVIEW_BYTES).text();
			if (this.#disposed) return;
			const current = this.model.entry.peek();
			if (!current || current.artifact.url !== url) return;
			const body = entry.artifact.size > ANSWER_BODY_PREVIEW_BYTES ? `${text}…` : text;
			this.model.update({ ...current, body, updatedAt: Date.now() });
		} catch (error) {
			logger.debug("Answer preview unavailable", { path, error: String(error) });
		}
	}
}
