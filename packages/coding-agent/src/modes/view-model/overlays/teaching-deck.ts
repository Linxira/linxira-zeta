/**
 * `/learn` deck state: the index, one card, its action menu, and the draft
 * replacement / demo reset confirmation. Pure navigation and copy selection;
 * mounting, composing, and fixture IO go through {@link TeachingDeckHost}.
 */

import { type Accessor, signal } from "@linxiraos/pi-tui";
import type { KeyEvent } from "@linxiraos/pi-tui";
import { matchesSelectCancel, selectKeyId } from "../../../config/keybindings/matchers";
import { M } from "../../../i18n";
import type { DemoFixtureState } from "../../../teaching/demo-fixtures";
import {
	availableActions,
	cardIndex,
	isCardDone,
	isCardLocked,
	recommendedCard,
	teachingCard,
} from "../../../teaching/cards";
import { doneName, seenName, TEACHING_CARD_IDS, type TeachingCardId } from "../../../teaching/card-ids";
import { hintUsage } from "../../../utils/usage-counter";
import type { InteractiveModeContext } from "../../types";

export type TeachingDeckMode = "index" | "card" | "actions" | "confirm";

export interface TeachingDeckHost {
	/** Close the deck, restoring the composer's focus. */
	close(): void;
	/** Fill the composer (never submit) and close the deck. */
	prefill(text: string): void;
	/** Insert at the composer cursor and close the deck. */
	insertText(text: string): void;
	/** Close the deck and cycle reasoning effort. */
	cycleEffort(): void;
	/** Close the deck and open the Agent Hub. */
	openAgentHub(): void;
	/** Delete and recreate the demo root, returning the new state. */
	resetFixture(): Promise<DemoFixtureState>;
}

export interface TeachingActionRow {
	readonly kind: "card" | "showExact" | "markDone" | "reset" | "back";
	readonly label: string;
	readonly disabledReason?: string;
	readonly warning?: string;
	readonly actionId?: string;
}

interface PendingFill {
	readonly text: string;
}

export class TeachingDeckModel {
	readonly mode = signal<TeachingDeckMode>("index");
	readonly selected = signal(0);
	readonly actionSelected = signal(0);
	readonly exactOpen = signal(false);
	readonly scroll = signal(0);
	readonly revision = signal(0);
	readonly notice = signal<string | undefined>(undefined);
	readonly fixture = signal<DemoFixtureState | undefined>(undefined);
	readonly confirmKind = signal<"replace" | "reset">("replace");
	readonly confirmSelected = signal(0);
	readonly recommended: Accessor<TeachingCardId>;

	#pendingFill: PendingFill | undefined;
	#pendingReset = false;

	constructor(
		readonly ctx: InteractiveModeContext,
		readonly host: TeachingDeckHost,
		initialCard?: TeachingCardId,
		fixture?: DemoFixtureState,
	) {
		this.fixture.set(fixture);
		this.recommended = () => recommendedCard(ctx);
		const start = initialCard ?? this.recommended();
		this.selected.set(cardIndex(start));
		if (initialCard) {
			this.mode.set("card");
			this.#recordSeen(initialCard);
		} else {
			this.mode.set("index");
		}
		if (hintUsage.get("learn") === 0) hintUsage.record("learn");
	}

	get card(): TeachingCardId {
		return TEACHING_CARD_IDS[this.selected()]!;
	}

	get cardSpec() {
		return teachingCard(this.card);
	}

	cardAt(index: number): TeachingCardId {
		return TEACHING_CARD_IDS[index]!;
	}

	isDone(id: TeachingCardId): boolean {
		return isCardDone(this.ctx, id);
	}

	isSeen(id: TeachingCardId): boolean {
		return hintUsage.get(seenName(id)) > 0;
	}

	isLocked(id: TeachingCardId): boolean {
		return isCardLocked(this.ctx, id);
	}

	/** The prerequisite chip for a card, undefined when ready. */
	prereq(id: TeachingCardId): string | undefined {
		return teachingCard(id).hardPrereq(this.ctx);
	}

	openCard(id: TeachingCardId): void {
		this.selected.set(cardIndex(id));
		this.mode.set("card");
		this.scroll.set(0);
		this.exactOpen.set(false);
		this.notice.set(undefined);
		this.#recordSeen(id);
	}

	/** The action rows for the current card, including the shared footer actions. */
	actionRows(): readonly TeachingActionRow[] {
		const card = this.cardSpec;
		const locked = card.hardPrereq(this.ctx);
		const rows: TeachingActionRow[] = availableActions(this.ctx, card).map(entry => ({
			kind: "card" as const,
			label: M[entry.action.label],
			disabledReason:
				entry.disabledReason ??
				(locked && entry.action.allowWhenLocked !== true && entry.action.kind === "prefill" ? locked : undefined),
			warning: entry.warning,
			actionId: entry.action.id,
		}));
		if (card.exactCalls) {
			const hide = this.exactOpen();
			const plural = card.exactCallPlural === true;
			rows.push({
				kind: "showExact",
				label: hide
					? plural
						? M.learnActionHideExactCalls
						: M.learnActionHideExact
					: plural
						? M.learnActionShowExactCalls
						: M.learnActionShowExact,
			});
		}
		if (!this.isDone(this.card)) rows.push({ kind: "markDone", label: M.learnActionMarkDone });
		if (this.fixture()?.status === "edited") rows.push({ kind: "reset", label: M.learnActionResetDemo });
		rows.push({ kind: "back", label: M.learnActionBack });
		return rows;
	}

	exactCalls(): readonly string[] {
		const fixture = this.fixture();
		return this.cardSpec.exactCalls?.(this.ctx, fixture?.tag ?? "") ?? [];
	}

	/** Handles one key; true when the deck consumed it. */
	key(event: KeyEvent): boolean {
		const id = selectKeyId(event, this.ctx.keybindings);
		const cancel = matchesSelectCancel(event, this.ctx.keybindings);
		const mode = this.mode();

		if (mode === "confirm") {
			if (cancel) {
				this.mode.set("actions");
				this.#pendingFill = undefined;
				this.#pendingReset = false;
				return true;
			}
			if (id === "up" || id === "down") {
				this.confirmSelected.set(this.confirmSelected() === 0 ? 1 : 0);
				return true;
			}
			if (id === "enter") {
				if (this.confirmSelected() === 1) {
					this.mode.set("actions");
					this.#pendingFill = undefined;
					this.#pendingReset = false;
					return true;
				}
				const fill = this.#pendingFill;
				const reset = this.#pendingReset;
				this.#pendingFill = undefined;
				this.#pendingReset = false;
				if (reset) void this.#resetFixture();
				else if (fill) this.host.prefill(fill.text);
				else this.mode.set("actions");
				return true;
			}
			return false;
		}

		if (mode === "index") {
			if (cancel) {
				this.host.close();
				return true;
			}
			if (id === "up") return this.#move(-1);
			if (id === "down") return this.#move(1);
			if (id === "pageUp") return this.#move(-5);
			if (id === "pageDown") return this.#move(5);
			if (id === "enter") {
				this.openCard(this.card);
				return true;
			}
			return false;
		}

		if (mode === "actions") {
			if (cancel) {
				this.mode.set("card");
				return true;
			}
			const rows = this.actionRows();
			if (id === "up") {
				this.actionSelected.set((this.actionSelected() - 1 + rows.length) % rows.length);
				return true;
			}
			if (id === "down") {
				this.actionSelected.set((this.actionSelected() + 1) % rows.length);
				return true;
			}
			if (id === "pageUp") {
				this.actionSelected.set(0);
				return true;
			}
			if (id === "pageDown") {
				this.actionSelected.set(rows.length - 1);
				return true;
			}
			if (id === "enter") {
				void this.#activate(rows[this.actionSelected()]);
				return true;
			}
			return false;
		}

		// Card page.
		if (cancel) {
			this.mode.set("index");
			return true;
		}
		if (id === "enter") {
			this.notice.set(undefined);
			this.actionSelected.set(0);
			this.mode.set("actions");
			return true;
		}
		if (id === "pageUp") return this.#cardMove(-1);
		if (id === "pageDown") return this.#cardMove(1);
		if (id === "up") {
			this.scroll.set(Math.max(0, this.scroll() - 1));
			return true;
		}
		if (id === "down") {
			this.scroll.set(Math.min(this.#maxScroll(), this.scroll() + 1));
			return true;
		}
		if (id === "home") {
			this.scroll.set(0);
			return true;
		}
		if (id === "end") {
			this.scroll.set(this.#maxScroll());
			return true;
		}
		if (this.ctx.keybindings.matchesId(event.id, "app.tools.expand")) {
			if (this.cardSpec.exactCalls) this.exactOpen.set(!this.exactOpen());
			return true;
		}
		return false;
	}

	#maxScroll(): number {
		const rows = Math.max(4, this.ctx.shell.size().rows - 18);
		const lines = M[this.cardSpec.body(this.ctx)].split("\n").length;
		return Math.max(0, lines - rows);
	}

	#move(delta: number): boolean {
		const next = (this.selected() + delta + TEACHING_CARD_IDS.length) % TEACHING_CARD_IDS.length;
		this.selected.set(next);
		return true;
	}

	#cardMove(delta: number): boolean {
		const next = this.selected() + delta;
		if (next < 0 || next >= TEACHING_CARD_IDS.length) return true;
		this.openCard(TEACHING_CARD_IDS[next]!);
		return true;
	}

	async #activate(row: TeachingActionRow | undefined): Promise<void> {
		if (!row) return;
		if (row.disabledReason) {
			this.notice.set(row.disabledReason);
			return;
		}
		this.notice.set(undefined);
		if (row.kind === "showExact") {
			this.exactOpen.set(!this.exactOpen());
			return;
		}
		if (row.kind === "markDone") {
			this.#recordDone(this.card);
			this.revision.set(this.revision() + 1);
			this.actionSelected.set(Math.min(this.actionSelected(), this.actionRows().length - 1));
			return;
		}
		if (row.kind === "reset") {
			this.#pendingReset = true;
			this.confirmKind.set("reset");
			this.confirmSelected.set(0);
			this.mode.set("confirm");
			return;
		}
		if (row.kind === "back") {
			this.mode.set("index");
			return;
		}
		const action = this.cardSpec.actions.find(candidate => candidate.id === row.actionId);
		if (!action) return;
		switch (action.kind) {
			case "focusComposer":
				this.host.close();
				return;
			case "insertText":
				this.host.insertText("@");
				return;
			case "cycleEffort":
				this.host.cycleEffort();
				return;
			case "openAgentHub":
				this.host.openAgentHub();
				return;
			case "prefill": {
				const prompt = action.prompt ?? "";
				if (this.ctx.composer.text().trim() !== "") {
					this.#pendingFill = { text: prompt };
					this.confirmKind.set("replace");
					this.confirmSelected.set(0);
					this.mode.set("confirm");
					return;
				}
				this.host.prefill(prompt);
				return;
			}
		}
	}

	async #resetFixture(): Promise<void> {
		const next = await this.host.resetFixture();
		this.fixture.set(next);
		this.revision.set(this.revision() + 1);
		this.mode.set("card");
	}

	#recordSeen(id: TeachingCardId): void {
		const name = seenName(id);
		if (hintUsage.get(name) === 0) hintUsage.record(name);
		this.revision.set(this.revision() + 1);
	}

	#recordDone(id: TeachingCardId): void {
		const name = doneName(id);
		if (hintUsage.get(name) === 0) hintUsage.record(name);
	}
}
