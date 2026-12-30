// Copyright 2026, Linxira OS
// SPDX-License-Identifier: Apache-2.0

import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { TermWrap } from "../termwrap";
import { TspHost } from "./host";
import { TspSurfaceMountView } from "./mount";

const ESC = "\x1b";

function guest(verb: string, body: unknown): string {
	return `${ESC}_tsp;${verb};${JSON.stringify(body)}${ESC}\\`;
}

function makeHost(app?: string): TspHost {
	const host = new TspHost({ send: () => {}, cols: 100 });
	host.accept(guest("q", { q: "hello", v: [1], ...(app ? { app } : {}) }));
	return host;
}

function fakeTermWrap(host: TspHost, anchors: Readonly<Record<string, number>> = {}): TermWrap {
	return {
		blockId: "block-1",
		terminal: { options: { theme: {}, fontFamily: "mono" } },
		connectElem: {} as HTMLDivElement,
		tspHost: host,
		getTspSurfaceAnchorTop: (id: string) => anchors[id],
		focusInput: () => {},
		afterPaste: (send: () => void) => send(),
	} as unknown as TermWrap;
}

function renderView(host: TspHost, anchors?: Readonly<Record<string, number>>): string {
	return renderToStaticMarkup(
		<TspSurfaceMountView
			termWrap={fakeTermWrap(host, anchors)}
			host={host}
			snapshot={host.getSnapshot()}
			focused={true}
		/>,
	);
}

function openWithMain(host: TspHost, id: string, open: Record<string, unknown>, text: string): void {
	host.accept(guest("o", { id, ...open }));
	host.accept(
		guest("f", {
			sf: id,
			s: 1,
			ops: [["add", "main", id, null, { id: "main", k: "col", c: [{ id: `${id}-text`, k: "text", p: { text } }] }]],
		}),
	);
}

describe("TspSurfaceMountView layout and metadata", () => {
	it("anchors a live flow surface at its cursor row while leaving the terminal visible", () => {
		const host = makeHost("hermes");
		openWithMain(host, "flow", { mode: "flow", title: "Files", role: "cli.files" }, "hello flow");
		const markup = renderView(host, { flow: 48 });

		expect(markup).toContain('data-tsp-surface-mode="flow"');
		expect(markup).toContain('data-tsp-kept="false"');
		expect(markup).toContain('data-surface="cli.files"');
		expect(markup).toContain('data-app="hermes"');
		expect(markup).toContain("tsp-surface-shell-anchored");
		expect(markup).toContain("tsp-pane-surface-anchored");
		expect(markup).toMatch(/--tsp-anchor-top:\s*48px/);
		expect(markup).toMatch(/pointer-events:\s*none/);
		expect(markup).toContain("hello flow");
		host.dispose();
	});

	it("renders kept main scrollback read-only at its anchor without covering the pane", () => {
		const host = makeHost("hermes");
		openWithMain(host, "session", { mode: "inline", title: "Zeta", role: "zeta.session" }, "kept transcript");
		host.accept(guest("x", { id: "session", keep: true }));
		const snapshot = host.getSnapshot();
		expect(snapshot.active).toBe(false);
		expect(snapshot.surfaces[0]?.kept).toBe(true);

		const markup = renderView(host, { session: 16 });
		expect(markup).toContain("tsp-surface-shell-readonly");
		expect(markup).toContain("tsp-surface-shell-anchored");
		expect(markup).toContain("tsp-pane-surface-anchored");
		expect(markup).toContain("tsp-pane-surface-kept");
		expect(markup).toContain('data-tsp-surface-mode="inline"');
		expect(markup).toContain('data-tsp-kept="true"');
		expect(markup).toContain('data-surface="zeta.session"');
		expect(markup).toContain('data-app="hermes"');
		expect(markup).toContain("tsp-readonly");
		expect(markup).toMatch(/--tsp-anchor-top:\s*16px/);
		expect(markup).toMatch(/pointer-events:\s*none/);
		expect(markup).toContain("kept transcript");
		host.dispose();
	});

	it("keeps a live inline conversation as the full-pane owner", () => {
		const host = makeHost("hermes");
		openWithMain(host, "session", { mode: "inline", title: "Zeta", role: "zeta.session" }, "live chat");
		const markup = renderView(host, { session: 16 });

		expect(markup).toContain("tsp-surface-shell-covered");
		expect(markup).not.toContain("tsp-surface-shell-anchored");
		expect(markup).not.toContain("tsp-pane-surface-anchored");
		expect(markup).toContain('data-tsp-surface-mode="inline"');
		expect(markup).toContain('data-tsp-kept="false"');
		expect(markup).toContain('data-surface="zeta.session"');
		expect(markup).toContain('data-app="hermes"');
		expect(markup).toContain("tsp-conversation");
		expect(markup).toContain("live chat");
		host.dispose();
	});

	it("keeps a live screen surface as the full-pane owner", () => {
		const host = makeHost();
		openWithMain(host, "page", { mode: "screen", title: "Details" }, "screen body");
		const markup = renderView(host);

		expect(markup).toContain("tsp-surface-shell-covered");
		expect(markup).not.toContain("tsp-surface-shell-anchored");
		expect(markup).toContain('data-tsp-surface-mode="screen"');
		expect(markup).toContain('data-tsp-kept="false"');
		expect(markup).not.toContain("data-app=");
		expect(markup).toContain("screen body");
		host.dispose();
	});
});
