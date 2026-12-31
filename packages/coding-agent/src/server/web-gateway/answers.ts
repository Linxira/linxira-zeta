/**
 * Web Gateway — workspace answer artifacts (`answer://`, `.zeta/answer/`).
 *
 * Routes (registered in `../web-gateway.ts`):
 *
 *   GET /api/answer?cwd=…                list saved answers, newest first
 *   GET /api/answer/<basename>?cwd=…     metadata + UTF-8 content
 *   GET /api/answer/<basename>?cwd=…&raw=1
 *                                        raw file for a sandboxed preview
 *
 * The path is the workspace directory (`cwd` query, `x-zeta-cwd` header, else
 * the process cwd), exactly like `/api/board`. Only a lowercase kebab-case
 * basename ending in `.html` or `.md` is accepted; the located file must still
 * sit inside `<workspace>/.zeta/answer/` after `realpath`, so neither `..` nor
 * a symlink can escape. Writes stay on the agent's `answer://` handler and are
 * never exposed here.
 *
 * HTML previews are served with a strict sandbox CSP and `nosniff`, so a Pages
 * preview can embed the raw route in an iframe without granting the artifact
 * same-origin access or script execution.
 */
import type { Stats } from "node:fs";
import * as fs from "node:fs/promises";
import {
	ANSWER_HTML_MAX_BYTES,
	ANSWER_MARKDOWN_MAX_BYTES,
	type AnswerArtifactFormat,
	listAnswerFiles,
	locateAnswerArtifactFile,
	parseAnswerBasename,
} from "../../answer/answer-artifact";
import { resolveRoot } from "./project-root";

/** The public record a list or read route returns; absolute paths stay private. */
export interface AnswerRouteRecord {
	readonly basename: string;
	readonly url: string;
	readonly format: AnswerArtifactFormat;
	readonly size: number;
	readonly mtimeMs: number;
	readonly title?: string;
}

function json(data: unknown, status = 200, headers?: Readonly<Record<string, string>>): Response {
	return Response.json(data, {
		status,
		headers: { "cache-control": "no-store", "x-content-type-options": "nosniff", ...headers },
	});
}

/** First heading or HTML `<title>` as a bounded display title, when one is present. */
export function answerTitleOf(content: string, format: AnswerArtifactFormat): string | undefined {
	const raw =
		format === "html"
			? /<title[^>]*>([\s\S]*?)<\/title>/i.exec(content)?.[1]
			: /^[ \t]*#[ \t]+(.+)$/m.exec(content)?.[1];
	const title = raw
		?.replace(/<[^>]*>/g, "")
		.replace(/\s+/g, " ")
		.trim();
	return title ? title.slice(0, 200) : undefined;
}

function recordOf(
	entry: { basename: string; url: string; format: AnswerArtifactFormat; size: number; mtimeMs: number },
	title: string | undefined,
): AnswerRouteRecord {
	return {
		basename: entry.basename,
		url: entry.url,
		format: entry.format,
		size: entry.size,
		mtimeMs: entry.mtimeMs,
		...(title === undefined ? {} : { title }),
	};
}

/** GET /api/answer?cwd=… → `{ cwd, answers }`, newest first. */
export async function handleAnswersGet(req: Request): Promise<Response> {
	const root = await resolveRoot(req);
	try {
		const entries = await listAnswerFiles(root);
		const answers = await Promise.all(
			entries.map(async entry => {
				const title =
					entry.format === "markdown"
						? answerTitleOf(await fs.readFile(entry.path, "utf8"), entry.format)
						: undefined;
				return recordOf(entry, title);
			}),
		);
		return json({ cwd: root, answers });
	} catch {
		return json({ error: "answer listing failed" }, 500);
	}
}

/** GET /api/answer/<basename>?cwd=…[&raw=1] → one answer's record and content. */
export async function handleAnswerGet(req: Request, rawBasename: string): Promise<Response> {
	let basename: string;
	try {
		basename = decodeURIComponent(rawBasename);
	} catch {
		return json({ error: "invalid answer name" }, 400);
	}
	const parsed = parseAnswerBasename(basename);
	if (!parsed) return json({ error: "invalid answer name" }, 400);
	const root = await resolveRoot(req);
	const url = new URL(req.url);
	let file: string | null;
	try {
		file = await locateAnswerArtifactFile(root, basename);
	} catch {
		return json({ error: "invalid answer name" }, 400);
	}
	if (file === null) return json({ error: "answer not found" }, 404);
	const limit = parsed.format === "html" ? ANSWER_HTML_MAX_BYTES : ANSWER_MARKDOWN_MAX_BYTES;
	let stat: Stats;
	try {
		stat = await fs.stat(file);
	} catch {
		return json({ error: "answer not found" }, 404);
	}
	if (!stat.isFile()) return json({ error: "answer not found" }, 404);
	if (stat.size > limit) return json({ error: "answer too large" }, 413);
	let content: string;
	try {
		content = await fs.readFile(file, "utf8");
	} catch {
		return json({ error: "answer not found" }, 404);
	}
	if (url.searchParams.get("raw") === "1") {
		return new Response(content, {
			status: 200,
			headers: {
				"content-type": parsed.format === "html" ? "text/html; charset=utf-8" : "text/markdown; charset=utf-8",
				"content-length": String(Buffer.byteLength(content, "utf8")),
				"cache-control": "no-store",
				"x-content-type-options": "nosniff",
				"content-security-policy": "default-src 'none'; img-src data:; style-src 'unsafe-inline'; sandbox",
			},
		});
	}
	const record = recordOf(
		{
			basename,
			url: `answer://${basename}`,
			format: parsed.format,
			size: Buffer.byteLength(content, "utf8"),
			mtimeMs: stat.mtimeMs,
		},
		answerTitleOf(content, parsed.format),
	);
	return json({ cwd: root, answer: record, content });
}
