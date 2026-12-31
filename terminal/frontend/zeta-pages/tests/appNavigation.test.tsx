/**
 * App chrome navigation: the Settings page entry and the same-origin Stats
 * anchor must render in both locales with accessible labels.
 */
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, test } from "vitest";
import type { PagesClient } from "@linxiraos/pages-contract";
import { setLocale } from "../../i18n";
import { App } from "../App";

afterEach(() => setLocale("en"));

function withFakeWindow<T>(action: () => T, pathname = "/"): T {
	const previous = Object.getOwnPropertyDescriptor(globalThis, "window");
	Object.defineProperty(globalThis, "window", {
		value: { location: { pathname, search: "" } },
		configurable: true,
		writable: true,
	});
	try {
		return action();
	} finally {
		if (previous !== undefined) Object.defineProperty(globalThis, "window", previous);
		else Reflect.deleteProperty(globalThis, "window");
	}
}

describe("App navigation", () => {
	test("renders the Settings page entry and same-origin Stats link", () => {
		withFakeWindow(() => {
			setLocale("en");
			const markup = renderToStaticMarkup(<App client={{} as PagesClient} pairCode={null} />);
			expect(markup).toContain('data-page-owner="settings"');
			expect(markup).toContain(">Settings</button>");
			expect(markup).toContain('data-page-owner="help"');
			expect(markup).toContain(">Help</button>");
			expect(markup).toContain('href="/stats/"');
			expect(markup).toContain('aria-label="Stats"');
			expect(markup).toContain(">Stats</a>");
		});
	});

	test("renders the Agent Factory entry directly after Team Home", () => {
		withFakeWindow(() => {
			setLocale("en");
			const markup = renderToStaticMarkup(<App client={{} as PagesClient} pairCode={null} />);
			const home = markup.indexOf(">Team Home</button>");
			const factory = markup.indexOf(">Agent Factory</button>");
			const resume = markup.indexOf(">Resume</button>");
			expect(home).toBeGreaterThanOrEqual(0);
			expect(factory).toBeGreaterThan(home);
			expect(resume).toBeGreaterThan(factory);
			expect(markup).toContain('data-page-owner="factory"');
		});
	});

	test("renders localized Chinese Settings and Stats labels", () => {
		withFakeWindow(() => {
			setLocale("zh-CN");
			const markup = renderToStaticMarkup(<App client={{} as PagesClient} pairCode={null} />);
			expect(markup).toContain('data-page-owner="settings"');
			expect(markup).toContain(">设置</button>");
			expect(markup).toContain('data-page-owner="help"');
			expect(markup).toContain(">帮助</button>");
			expect(markup).toContain('href="/stats/"');
			expect(markup).toContain('aria-label="统计"');
			expect(markup).toContain(">统计</a>");
		});
	});

	test("renders the read-only Help page before a host is paired", () => {
		withFakeWindow(() => {
			setLocale("en");
			const markup = renderToStaticMarkup(<App client={{} as PagesClient} pairCode={null} />);
			expect(markup).toContain("Feature overview");
			expect(markup).toContain("IM &amp; connector ! commands");
			expect(markup).toContain("Plugin management");
			expect(markup).not.toContain("Connecting to the Host");
		}, "/help");
	});
});
