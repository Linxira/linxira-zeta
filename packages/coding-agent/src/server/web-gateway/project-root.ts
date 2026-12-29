import * as path from "node:path";

/**
 * Resolve the project root: an explicit `cwd` wins, then the UI's
 * `x-zeta-cwd` header, then the process directory.
 */
export async function resolveRoot(req: Request, bodyCwd?: unknown): Promise<string> {
	if (typeof bodyCwd === "string" && bodyCwd.trim() !== "") return path.resolve(bodyCwd.trim());
	const fromQuery = new URL(req.url).searchParams.get("cwd")?.trim();
	if (fromQuery) return path.resolve(fromQuery);
	const fromHeader = req.headers.get("x-zeta-cwd")?.trim();
	if (fromHeader) return path.resolve(fromHeader);
	return path.resolve(process.cwd());
}
