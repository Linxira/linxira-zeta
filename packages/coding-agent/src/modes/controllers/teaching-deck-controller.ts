/**
 * Opens the `/learn` deck: seeds the synthetic fixture, credits features the
 * user already used, and mounts the report sheet around
 * {@link TeachingDeckModel}. All demo content is static; the only side
 * effects are `hint_usage` rows and the four fixture files.
 */

import { logger } from "@linxiraos/pi-utils";
import { autoCredit } from "../../teaching/cards";
import { demoRoot, type DemoFixtureState, prepareDemoFixture, resetDemoFiles } from "../../teaching/demo-fixtures";
import type { TeachingCardId } from "../../teaching/card-ids";
import { hintUsage } from "../../utils/usage-counter";
import type { InteractiveModeContext } from "../types";
import { TeachingDeckModel, type TeachingDeckHost } from "../view-model/overlays/teaching-deck";

export interface TeachingDeckMountHost {
	/** Mount the report sheet; the deck model owns the key handler. */
	mount(model: TeachingDeckModel): void;
	close(): void;
}

export class TeachingDeckController {
	#model: TeachingDeckModel | undefined;
	#root: string | undefined;
	#generation = 0;

	constructor(
		readonly ctx: InteractiveModeContext,
		readonly host: TeachingDeckMountHost,
	) {}

	async open(cardId?: TeachingCardId): Promise<void> {
		const generation = ++this.#generation;
		const sessionManager = this.ctx.viewSession.sessionManager;
		const root = demoRoot(sessionManager);
		this.#root = root;
		const seeded = hintUsage.get("learn.fixture") > 0;
		const fixture = await prepareDemoFixture(root, seeded);
		if (generation !== this.#generation || this.ctx.isShuttingDown) return;
		if (!seeded && fixture.status !== "error") hintUsage.record("learn.fixture");
		autoCredit(this.ctx);
		const host: TeachingDeckHost = {
			close: () => this.host.close(),
			prefill: text => {
				this.host.close();
				this.ctx.composer.setText(text);
				this.ctx.shell.focus(this.ctx.composer.field);
			},
			insertText: text => {
				this.host.close();
				this.ctx.composer.insertText(text);
				this.ctx.shell.focus(this.ctx.composer.field);
			},
			cycleEffort: () => {
				this.host.close();
				hintUsage.record("effort");
				this.ctx.cycleThinkingLevel();
			},
			openAgentHub: () => {
				this.host.close();
				hintUsage.record("agents");
				this.ctx.showAgentHub({ trayFirst: true });
			},
			resetFixture: async () => {
				const current = this.#root ?? root;
				try {
					await resetDemoFiles(current);
				} catch (err) {
					logger.warn("Learn Zeta demo reset failed", { root: current, error: String(err) });
					return { root: current, status: "error", tag: fixture.tag } satisfies DemoFixtureState;
				}
				return prepareDemoFixture(current, true);
			},
		};
		const model = new TeachingDeckModel(this.ctx, host, cardId, fixture);
		this.#model = model;
		this.host.mount(model);
	}

	get model(): TeachingDeckModel | undefined {
		return this.#model;
	}
}
