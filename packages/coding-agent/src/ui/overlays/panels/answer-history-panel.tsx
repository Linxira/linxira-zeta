/** @jsxImportSource @linxiraos/pi-tui */
/**
 * Answers history: the session's pinned direct answers (newest first) in the
 * same sheet shape `/btw` history uses. Choosing an entry opens its workspace
 * file in Zeta IDE; Esc closes. The list is only a view of the answers this
 * session pinned — the workspace files remain the storage.
 *
 * Terminal look: `src/ui/styles/panels/answer-history.ts`.
 */
import { type JSXNode, type Signal, signal } from "@linxiraos/pi-tui";
import type { KeyEvent } from "@linxiraos/pi-tui";
import { listKeyId } from "../../../config/keybindings/matchers";
import { formatBytes } from "@linxiraos/pi-utils";
import { type AnswerPinEntry, answerPinTitle } from "../../dock/answer-pin";
import { rowsRole, type SheetAttributes } from "../sheet";
import "../../styles/panels/answer-history";

export interface AnswerHistoryOptions {
	readonly onOpen: (entry: AnswerPinEntry) => void;
	readonly onClose: () => void;
}

/** State of the Answers sheet; the controller drives the overlay with {@link key}. */
export class AnswerHistoryModel {
	readonly selected: Signal<number>;
	readonly entries: readonly AnswerPinEntry[];

	constructor(
		entries: readonly AnswerPinEntry[],
		readonly options: AnswerHistoryOptions,
	) {
		this.entries = entries;
		this.selected = signal(0);
	}

	/** A pointer chose `key` (the item's URL key), or activated it. */
	pick(key: string, activate: boolean): void {
		const index = this.entries.findIndex(entry => entry.artifact.url === key);
		if (index === -1) return;
		this.selected.set(index);
		if (activate) this.openAt(index);
	}

	/** Keyboard handling for the sheet overlay. */
	key(event: KeyEvent): boolean {
		const id = listKeyId(event);
		if (id === "escape") {
			this.options.onClose();
			return true;
		}
		if (this.entries.length === 0) return false;
		if (id === "up") {
			this.selected.set((this.selected.peek() - 1 + this.entries.length) % this.entries.length);
			return true;
		}
		if (id === "down") {
			this.selected.set((this.selected.peek() + 1) % this.entries.length);
			return true;
		}
		if (id === "enter") {
			this.openAt(this.selected.peek());
			return true;
		}
		return false;
	}

	openAt(index: number): void {
		const entry = this.entries[index];
		if (!entry) return;
		this.options.onClose();
		this.options.onOpen(entry);
	}
}

/** Tern's sheet: centered; modal; sized for the list it holds. */
export function answerHistorySheet(model: AnswerHistoryModel): SheetAttributes {
	return {
		role: "zeta.overlay.answerHistory",
		anchor: "center",
		size: () => (model.entries.length > 2 ? "lg" : "md"),
		head: "Answers",
		modal: true,
	};
}

/** See the module docs. */
export function AnswerHistoryPanel(props: { readonly model: AnswerHistoryModel }): JSXNode {
	const { model } = props;
	return () => {
		const selected = model.selected();
		const entries = model.entries;
		return (
			<col gap="sm" role={rowsRole("zeta.answer.history")} term={{ history: model }}>
				{entries.length === 0 ? (
					<text key="empty" role="zeta.answer.history.empty" spans={[{ s: "dim", t: "No answers pinned yet." }]} />
				) : (
					<list
						key="list"
						role="zeta.answer.history.list"
						selected={entries[selected]?.artifact.url ?? null}
						onSelect={item => model.pick(item, false)}
						onActivate={item => model.pick(item, true)}
					>
						{entries.map(entry => (
							<item
								key={entry.artifact.url}
								label={answerPinTitle(entry)}
								detail={[
									{
										t: `${entry.artifact.format === "html" ? "HTML" : "MD"} · ${entry.artifact.source} · ${formatBytes(entry.artifact.size)}`,
										s: "dim",
									},
								]}
								value={entry.artifact.url}
							/>
						))}
					</list>
				)}
				<text
					key="hint"
					role="zeta.answer.history.hint"
					spans={[{ s: "dim", t: "↑/↓ choose · Enter open in Zeta IDE · Esc close" }]}
				/>
			</col>
		);
	};
}
