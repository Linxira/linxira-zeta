/** @jsxImportSource @linxiraos/pi-tui */
/**
 * A paused fullscreen follow holds the transcript window where it is (a pinned
 * answer reading): rows arriving below do not move it, an explicit scroll to
 * the end still shows the tail without resuming auto-follow, and resuming
 * follows again only when the hold owns the anchor (a manual scroll stays put).
 */
import { afterEach, describe, expect, it } from "bun:test";
import { For, type Signal, signal } from "@linxiraos/pi-tui";
import { createTestTerminal, type TestTerminal } from "@linxiraos/pi-tui/testing/terminal";

interface Item {
	readonly lines: readonly string[];
}

const block = (prefix: string, count: number): Item => ({
	lines: Array.from({ length: count }, (_, i) => `${prefix}${i}`),
});

let term: TestTerminal | undefined;

afterEach(() => {
	term?.dispose();
	term = undefined;
});

function mount(initial: readonly Item[]): { term: TestTerminal; items: Signal<readonly Item[]> } {
	const items = signal<readonly Item[]>(initial);
	term = createTestTerminal(
		() => ({
			main: <For each={items}>{item => <rows lines={item.lines} />}</For>,
			dock: <rows lines={["> prompt"]} />,
		}),
		{ columns: 20, rows: 6, separator: () => 0, screen: () => "fullscreen", scrollbar: () => false },
	);
	return { term, items };
}

const append = (items: Signal<readonly Item[]>, item: Item): void => items.set([...items.peek(), item]);

describe("fullscreen follow pause", () => {
	it("holds the view while rows arrive and resumes at the tail when released", () => {
		const { term, items } = mount([block("a", 4)]);
		expect(term.backend.following).toBe(true);
		term.backend.setFollowPaused(true);
		term.render();
		expect(term.backend.following).toBe(false);

		append(items, block("b", 3));
		term.render();
		expect(term.backend.following).toBe(false);
		expect(term.screen()[0]).toBe("a0");
		expect(term.screen().join("\n")).toContain("below");

		term.backend.setFollowPaused(false);
		term.render();
		expect(term.backend.following).toBe(true);
		expect(term.screen()).toContain("b2");
	});

	it("still jumps to the end on request while paused, then holds there", () => {
		const { term, items } = mount([block("a", 4)]);
		append(items, block("b", 3));
		term.render();
		term.backend.setFollowPaused(true);
		term.render();
		expect(term.screen()[0]).toBe("a2");

		expect(term.backend.scroll("end")).toBe(true);
		term.render();
		expect(term.backend.following).toBe(false);
		expect(term.screen()).toContain("b2");

		append(items, block("c", 2));
		term.render();
		expect(term.backend.following).toBe(false);
		expect(term.screen()).not.toContain("c1");
	});

	it("leaves a position the reader scrolled to by hand when the hold releases", () => {
		const { term, items } = mount([block("a", 10)]);
		term.backend.scroll("start");
		term.render();
		expect(term.backend.following).toBe(false);
		term.backend.setFollowPaused(true);
		term.backend.setFollowPaused(false);
		term.render();
		expect(term.backend.following).toBe(false);
		expect(term.screen()[0]).toBe("a0");

		append(items, block("b", 2));
		term.render();
		expect(term.screen()[0]).toBe("a0");
	});
});
