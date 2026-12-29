// Copyright 2026, Linxira OS.
// SPDX-License-Identifier: Apache-2.0

import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { hasReadableTspSurface, TspHost, TSP_DEFAULT_FEATURES } from "./host";
import { TSP_KINDS } from "./protocol";
import type { TspDocument, TspNode } from "./render-types";
import { TspSurface, splitDiffRows } from "./renderer";
import {
	TSP_SETTINGS_DEFAULTS,
	TSP_SETTINGS_KEYS,
	mergeTspSettings,
	readTspSettings,
	sameTspSettings,
	type TspSettings,
} from "./settings";

const ESC = "\x1b";

function guest(verb: string, body: unknown): string {
	return `${ESC}_tsp;${verb};${JSON.stringify(body)}${ESC}\\`;
}

function decode(bytes: Uint8Array): string {
	return new TextDecoder().decode(bytes);
}

function node(id: string, kind: string, props: Record<string, unknown> = {}, children: TspNode[] = []): TspNode {
	return { id, kind, props, children };
}

function makeDoc(roots: TspNode[]): TspDocument {
	const nodes = new Map<string, TspNode>();
	const visit = (item: TspNode) => {
		nodes.set(item.id, item);
		item.children.forEach(visit);
	};
	roots.forEach(visit);
	return { rootIds: roots.map(root => root.id), nodes };
}

describe("tsp settings contract", () => {
	it("defaults match defaultconfig/settings.json", () => {
		expect(readTspSettings(undefined)).toEqual({
			native: true,
			foldWork: true,
			foldFinished: false,
			foldThinking: false,
			wrap: "word",
			chatStyle: "reader",
			diffStyle: "inline",
			thoughtLines: true,
			contextBar: true,
		});
		expect(TSP_SETTINGS_KEYS).toEqual({
			native: "tsp:native",
			foldWork: "tsp:foldwork",
			foldFinished: "tsp:foldfinished",
			foldThinking: "tsp:foldthinking",
			wrap: "tsp:wrap",
			chatStyle: "tsp:chatstyle",
			diffStyle: "tsp:diffstyle",
			thoughtLines: "tsp:thoughtlines",
			contextBar: "tsp:contextbar",
		});
	});

	it("reads valid keys and ignores wrong types or unknown enum values", () => {
		const settings = readTspSettings({
			"tsp:native": false,
			"tsp:foldwork": false,
			"tsp:foldfinished": true,
			"tsp:foldthinking": "yes",
			"tsp:wrap": "char",
			"tsp:chatstyle": "console",
			"tsp:diffstyle": "split",
			"tsp:thoughtlines": false,
			"tsp:contextbar": 0,
			"unrelated": true,
		});
		expect(settings).toEqual({
			native: false,
			foldWork: false,
			foldFinished: true,
			foldThinking: false,
			wrap: "char",
			chatStyle: "console",
			diffStyle: "split",
			thoughtLines: false,
			contextBar: true,
		});
		expect(readTspSettings({ "tsp:wrap": "bogus", "tsp:chatstyle": "wide", "tsp:diffstyle": "side" })).toMatchObject({
			wrap: "word",
			chatStyle: "reader",
			diffStyle: "inline",
		});
	});

	it("merges partial settings and compares all fields", () => {
		const base = mergeTspSettings({ foldWork: false });
		expect(base).toEqual({ ...TSP_SETTINGS_DEFAULTS, foldWork: false });
		expect(sameTspSettings(base, { ...base })).toBe(true);
		expect(sameTspSettings(base, { ...base, contextBar: false })).toBe(false);
	});
});

describe("TspHost tsp settings", () => {
	function createHost(settings?: Partial<TspSettings>) {
		const sent: string[] = [];
		const host = new TspHost({
			send: data => sent.push(data),
			cols: () => 100,
			dark: true,
			reduceMotion: false,
			activationTimeoutMs: 1000,
			features: ["adopt", "scroll"],
			settings,
		});
		return { host, sent };
	}

	it("tsp:native=false bypasses parsing and advertises no features", () => {
		const { host, sent } = createHost({ native: false });
		const hello = guest("q", { q: "hello", v: [1], app: "zetacode" });
		expect(decode(host.accept(hello))).toBe(hello);
		expect(sent).toEqual([]);
		expect(host.getSnapshot()).toMatchObject({
			active: false,
			helloSeen: false,
			features: [],
			settings: { native: false },
		});
		host.dispose();
	});

	it("toggling tsp:native on/off updates the snapshot and clears live surfaces", () => {
		const { host, sent } = createHost();
		host.accept(guest("q", { q: "hello", v: [1], app: "zetacode" }));
		expect(sent).toHaveLength(1);
		host.accept(guest("o", { id: "main", mode: "inline" }));
		host.accept(guest("f", { sf: "main", s: 1, ops: [["add", "main", "main", null, { id: "main", k: "col" }]] }));
		expect(host.getSnapshot().active).toBe(true);

		const sentBeforeDisable = sent.length;
		host.setNative(false);
		expect(host.getSnapshot()).toMatchObject({
			active: false,
			activeSurfaceId: null,
			surfaces: [],
			features: [],
			settings: { native: false },
		});
		const raw = guest("q", { q: "hello", v: [1], app: "zetacode" });
		expect(decode(host.accept(raw))).toBe(raw);
		expect(sent).toHaveLength(sentBeforeDisable);

		host.setNative(true);
		expect(host.getSnapshot().features).toEqual(["adopt", "scroll"]);
		host.accept(guest("q", { q: "hello", v: [1], app: "zetacode" }));
		expect(sent).toHaveLength(sentBeforeDisable + 1);
		host.dispose();
	});

	it("applies non-native settings live and exposes default features", () => {
		const { host } = createHost();
		const next = readTspSettings({
			"tsp:foldwork": false,
			"tsp:wrap": "none",
			"tsp:chatstyle": "spine",
		});
		host.setSettings(next);
		expect(host.getSnapshot().settings).toEqual(next);
		expect(TSP_DEFAULT_FEATURES).toContain("adopt");
		expect(TSP_DEFAULT_FEATURES).toContain("annotate");
		expect(TSP_KINDS).toContain("slider");
		host.dispose();
	});

	it("reports kept surfaces as readable after a keep-close", () => {
		const { host } = createHost();
		host.accept(guest("q", { q: "hello", v: [1], app: "zetacode" }));
		host.accept(guest("o", { id: "term-1", mode: "inline", title: "Zeta" }));
		host.accept(
			guest("f", {
				sf: "term-1",
				s: 1,
				ops: [
					["add", "main", "term-1", null, { id: "main", k: "col" }],
					["add", "dock", "term-1", null, { id: "dock", k: "col" }],
					["add", "layer", "term-1", null, { id: "layer", k: "col" }],
				],
			}),
		);
		expect(hasReadableTspSurface(host.getSnapshot())).toBe(true);
		host.accept(guest("x", { id: "term-1", keep: true }));
		const snapshot = host.getSnapshot();
		expect(snapshot.active).toBe(false);
		expect(snapshot.surfaces[0]?.kept).toBe(true);
		expect(hasReadableTspSurface(snapshot)).toBe(true);
		host.dispose();
	});
});

describe("TspSurface tsp settings and read-only mode", () => {
	const defaults = TSP_SETTINGS_DEFAULTS;

	it("exposes every setting as data attributes and classes", () => {
		const markup = renderToStaticMarkup(
			<TspSurface
				doc={makeDoc([node("main", "col", {}, [node("t1", "text", { text: "hi" })])])}
				settings={{
					...defaults,
					wrap: "char",
					chatStyle: "spine",
					diffStyle: "split",
					foldWork: false,
					foldFinished: true,
					foldThinking: true,
					thoughtLines: false,
					contextBar: false,
				}}
			/>,
		);
		expect(markup).toContain('data-tsp-wrap="char"');
		expect(markup).toContain('data-tsp-chatstyle="spine"');
		expect(markup).toContain('data-tsp-diffstyle="split"');
		expect(markup).toContain('data-tsp-foldwork="false"');
		expect(markup).toContain('data-tsp-foldfinished="true"');
		expect(markup).toContain('data-tsp-foldthinking="true"');
		expect(markup).toContain('data-tsp-thoughtlines="false"');
		expect(markup).toContain('data-tsp-contextbar="false"');
		expect(markup).toContain("tsp-chatstyle-spine");
		expect(markup).toContain("tsp-wrap-char");
		expect(markup).toContain("tsp-foldwork-off");
		expect(markup).toContain("tsp-foldfinished-on");
		expect(markup).toContain("tsp-thoughtlines-off");
		expect(markup).toContain("tsp-contextbar-off");
	});

	it("applies wrap defaults to text and code unless a node overrides them", () => {
		const doc = makeDoc([
			node("main", "col", {}, [
				node("text-1", "text", { text: "abcdef" }),
				node("text-2", "text", { text: "explicit", wrap: "word" }),
				node("code-1", "code", { text: "long line" }),
				node("code-2", "code", { text: "explicit", wrap: true }),
			]),
		]);
		const none = renderToStaticMarkup(<TspSurface doc={doc} settings={{ ...defaults, wrap: "none" }} />);
		expect(none).toContain("tsp-text tsp-wrap-none");
		expect(none).toContain("tsp-text tsp-wrap-word");
		expect(none).toContain('data-wrap="false"');
		expect(none).toContain('data-wrap="true"');
		const char = renderToStaticMarkup(<TspSurface doc={doc} settings={{ ...defaults, wrap: "char" }} />);
		expect(char).toContain("tsp-code tsp-code-char");
		expect(char).toContain('data-wrap="true"');
	});

	it("renders split diffs when diffstyle is split or mode says split", () => {
		const doc = makeDoc([
			node("main", "col", {}, [
				node("diff-1", "diff", { text: "--- a\n+++ b\n@@ -1 +1 @@\n-old\n+new\n same" }),
			]),
		]);
		const bySetting = renderToStaticMarkup(<TspSurface doc={doc} settings={{ ...defaults, diffStyle: "split" }} />);
		expect(bySetting).toContain("tsp-diff tsp-diff-split");
		expect(bySetting).toContain("tsp-diff-split-row");
		expect(bySetting).toContain("tsp-diff-split-cell");
		const byMode = renderToStaticMarkup(
			<TspSurface
				doc={makeDoc([node("main", "col", {}, [node("diff-2", "diff", { text: "-a\n+b", mode: "split" })])])}
				settings={defaults}
			/>,
		);
		expect(byMode).toContain("tsp-diff-split");
		const inline = renderToStaticMarkup(
			<TspSurface
				doc={makeDoc([node("main", "col", {}, [node("diff-3", "diff", { text: "-a\n+b", mode: "unified" })])])}
				settings={{ ...defaults, diffStyle: "split" }}
			/>,
		);
		expect(inline).toContain('class="tsp-diff"');
		expect(inline).not.toContain("tsp-diff-split");
		expect(splitDiffRows([
			{ kind: "del", text: "-a" },
			{ kind: "add", text: "+b" },
			{ kind: "context", text: " c" },
		])).toEqual([
			{ kind: "split", left: { kind: "del", text: "-a" }, right: { kind: "add", text: "+b" } },
			{ kind: "split", left: { kind: "context", text: " c" }, right: { kind: "context", text: " c" } },
		]);
	});

	it("groups tools unless foldwork is off and force-folds finished groups", () => {
		const conversation = (settings: TspSettings) =>
			renderToStaticMarkup(
				<TspSurface
					conversation
					doc={makeDoc([
						node("main", "col", {}, [
							node("t1", "tool", { status: "done", title: "Read", name: "read" }),
							node("t2", "tool", { status: "done", title: "Grep", name: "grep" }),
						]),
					])}
					settings={settings}
				/>,
			);
		const grouped = conversation(defaults);
		expect(grouped).toContain("tsp-tool-work");
		expect(grouped).not.toContain('data-folded="true"');
		const ungrouped = conversation({ ...defaults, foldWork: false });
		expect(ungrouped).not.toContain("tsp-tool-work");
		const folded = conversation({ ...defaults, foldFinished: true });
		expect(folded).toContain('data-folded="true"');
		expect(folded).toContain('aria-expanded="false"');
	});

	it("kept read-only surfaces stay readable without inert or close controls", () => {
		const markup = renderToStaticMarkup(
			<TspSurface
				doc={makeDoc([node("main", "col", {}, [node("t1", "text", { text: "kept" })])])}
				readOnly
				closable
				onClose={() => {}}
				onEvent={() => {}}
				onKeySequence={() => {}}
			/>,
		);
		expect(markup).toContain('data-tsp-readonly="true"');
		expect(markup).not.toContain("inert");
		expect(markup).not.toContain("tsp-surface-close");
		expect(markup).not.toContain("data-tsp-input");
		expect(markup).not.toContain("tabindex");
	});
});
