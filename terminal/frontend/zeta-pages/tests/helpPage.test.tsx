/**
 * Help page: curated static reference, bilingual copy, clickable page cards,
 * and a strict boundary (no documentation corpus paths, external links or
 * credentials).
 */
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, test } from "vitest";
import { setLocale } from "../../i18n";
import { HelpPage } from "../HelpPage";

afterEach(() => setLocale("en"));

function render(locale: "en" | "zh-CN"): string {
	setLocale(locale);
	return renderToStaticMarkup(<HelpPage />);
}

describe("HelpPage", () => {
	test("renders the feature overview with clickable page entries", () => {
		const markup = render("en");
		expect(markup).toContain("Feature overview");
		expect(markup).toContain("Team Home");
		expect(markup).toContain('data-help-route="plugins"');
		expect(markup).toContain('data-help-route="settings"');
		expect(markup).toContain('href="/stats/"');
		expect(markup).toContain("Open Plugins");
	});

	test("renders the IM connector command reference and plugin management guidance", () => {
		const markup = render("en");
		expect(markup).toContain("IM &amp; connector ! commands");
		expect(markup).toContain("Permission levels");
		expect(markup).toContain("!workspace confirm");
		expect(markup).toContain("!session list");
		expect(markup).toContain("!model {p-m}");
		expect(markup).toContain("!plan");
		expect(markup).toContain("Plugin management");
		expect(markup).toContain("zetacode plugin install");
		expect(markup).toContain("Agent Plugins");
	});

	test("renders Simplified Chinese copy", () => {
		const markup = render("zh-CN");
		expect(markup).toContain("功能概览");
		expect(markup).toContain("IM 与连接器 ! 命令");
		expect(markup).toContain("插件管理");
		expect(markup).toContain("打开插件页");
	});

	test("stays static: no documentation paths, external links or credentials", () => {
		for (const locale of ["en", "zh-CN"] as const) {
			const markup = render(locale);
			expect(markup).not.toContain("../document");
			expect(markup).not.toMatch(/\/document\//u);
			expect(markup).not.toMatch(/href="https?:/u);
			expect(markup).not.toContain("apiKey");
			expect(markup).not.toContain("appSecret");
			expect([...markup.matchAll(/href="([^"]*)"/gu)].map(match => match[1])).toEqual(["/stats/"]);
		}
	});
});
