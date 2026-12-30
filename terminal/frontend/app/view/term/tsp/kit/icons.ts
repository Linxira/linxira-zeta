// Copyright 2026, Linxira OS.
// SPDX-License-Identifier: Apache-2.0

/**
 * Icon name resolution shared by the renderer's icon, avatar, picker and
 * card views. The wire carries omp/Tern icon names (`folder`, `icon.folder`,
 * `tool.webSearch`, `provider:anthropic`); unknown names resolve to a quiet
 * fallback glyph rather than a blank box.
 */

/** Glyphs for Tern names, omp aliases, tool roles, lenses and settings pages. */
export const ICON_GLYPHS: Readonly<Record<string, string>> = {
	// Core chrome.
	check: "✓",
	x: "✕",
	plus: "+",
	minus: "−",
	"arrow-up": "↑",
	"arrow-down": "↓",
	"arrow-left": "←",
	"arrow-right": "→",
	"chevron-up": "⌃",
	"chevron-down": "⌄",
	"chevron-left": "‹",
	"chevron-right": "›",
	"chev-up": "⌃",
	"chev-down": "⌄",
	"chev-l": "‹",
	"chev-r": "›",
	chev: "⌄",
	more: "…",
	ellipsis: "…",
	menu: "☰",
	"search": "⌕",
	"external": "↗",
	open: "↗",
	copy: "⧉",
	close: "✕",
	calendar: "▦",
	clock: "◷",
	timer: "◷",
	history: "◷",
	play: "▶",
	pause: "❚❚",
	stop: "■",
	"circle-dot": "◉",
	dot: "●",
	info: "ℹ",
	help: "?",
	question: "?",
	warn: "⚠",
	warning: "⚠",
	error: "⊗",
	success: "✓",
	done: "✓",
	failed: "✕",
	pending: "◷",
	running: "◐",
	activity: "◐",
	aborted: "■",
	cancelled: "■",
	disabled: "−",
	refresh: "↻",
	reload: "↻",
	retry: "↻",
	redo: "↻",
	undo: "↶",
	rewind: "↶",
	loop: "↻",
	revert: "↶",
	fork: "⑂",
	branch: "⑂",
	merge: "⑂",
	commit: "●",
	pr: "⑂",
	"git": "⑂",
	"git-branch": "⑂",
	"git-commit": "●",
	"git-pull-request": "⑂",
	// Data and layout.
	cpu: "▣",
	server: "▤",
	database: "▤",
	cache: "▤",
	layers: "▤",
	context: "▤",
	box: "▣",
	inbox: "▣",
	archive: "▣",
	file: "▤",
	doc: "▤",
	files: "▤",
	folder: "▤",
	folderMove: "▤",
	folderPlus: "▤",
	folderMinus: "▤",
	read: "▤",
	write: "✎",
	edit: "✎",
	pen: "✎",
	pencil: "✎",
	changes: "✎",
	diff: "±",
	"apply_patch": "±",
	"ast-edit": "✦",
	ast_edit: "✦",
	code: "‹›",
	braces: "{}",
	terminal: ">_",
	bash: ">_",
	shell: ">_",
	action: ">_",
	"eval": "‹›",
	"json": "{}",
	"list": "☰",
	"list-checks": "☑",
	todo: "☑",
	tasks: "☰",
	task: "☰",
	"users": "☰",
	agents: "☺",
	agent: "☺",
	user: "☺",
	person: "☺",
	"users-round": "☰",
	assistant: "✦",
	thinking: "✦",
	think: "✦",
	sparkle: "✦",
	sparkles: "✦",
	wand: "✦",
	model: "✦",
	brain: "✦",
	memory: "✦",
	keyboard: "⌨",
	type: "⌨",
	interaction: "⌨",
	appearance: "✎",
	settings: "⚙",
	sliders: "⚙",
	tools: "⚙",
	providers: "▤",
	plugins: "⚙",
	advisor: "✦",
	"corner-down-right": "↳",
	"send": "➤",
	"download": "↓",
	input: "↓",
	output: "➤",
	upload: "↑",
	web: "↗",
	globe: "↗",
	url: "↗",
	link: "↗",
	image: "▣",
	media: "▶",
	attachment: "▤",
	notebook: "▤",
	book: "▤",
	docs: "▤",
	documents: "▤",
	hammer: "⚒",
	apphammer: "⚒",
	bolt: "⚡",
	fast: "⚡",
	plug: "⚡",
	"mcp": "⚡",
	skill: "✦",
	rule: "§",
	scale: "§",
	mic: "◉",
	voice: "◉",
	"log-in": "→",
	signIn: "→",
	"log-out": "←",
	signOut: "←",
	"chevrons": "»",
	compress: "»",
	shrink: "»",
	handoff: "→",
	forward: "→",
	restart: "↻",
	export: "↗",
	news: "▤",
	newspaper: "▤",
	stats: "▥",
	chart: "▥",
	computer: "▣",
	monitor: "▣",
	laptop: "▣",
	host: "▣",
	puzzle: "⚙",
	extension: "⚙",
	extensionTool: "⚡",
	"package": "▣",
	"selection": "▭",
	crosshair: "⌖",
	precise: "⌖",
	"plan": "☰",
	goal: "⚑",
	pin: "⚑",
	clock2: "◷",
	"hash": "#",
	tokens: "#",
	cost: "#",
	token_total: "#",
	"time": "◷",
	time_spent: "◷",
	path: "▤",
	worktree: "⑂",
	tree: "⑂",
	history2: "◷",
	session: "◷",
	sessions: "☰",
	message: "✉",
	irc: "✉",
	chat: "✉",
	ask: "?",
	question2: "?",
	"shield": "⛨",
	review: "⛨",
	"clipboard": "▤",
	plan_mode: "▤",
	"minimize": "−",
	compaction: "✦",
	"proc": "◐",
	"wait": "◷",
	lsp: "{}",
	summary: "◷",
	welcome: "✦",
	"custom": "▣",
	hook: "↳",
	run: "▶",
	job: "▶",
	jobs: "▶",
	"footprints": "••",
	prewalk: "••",
	"scale2": "§",
	"lightbulb": "✦",
	"slash": "/",
	"command": "⌘",
	"spinner": "◌",
	"orbit": "◌",
	"dot2": "•",
	"circle": "○",
	"square": "□",
	"diamond": "◇",
	"star": "★",
	"flag": "⚑",
	"bell": "◔",
	"lock": "⚿",
	"unlock": "⚿",
	"eye": "◉",
	"eye-off": "◌",
	"tag": "▣",
	"bookmark": "▤",
	"filter": "▽",
	"sort": "↕",
	"expand": "⤢",
	"collapse": "⤡",
	"maximize": "⤢",
	"minimize2": "⤡",
	"zoom-in": "⊕",
	"zoom-out": "⊖",
	"zoom": "⊕",
	"fullscreen": "⤢",
	"save": "▣",
	"trash": "✕",
	"delete": "✕",
	"add": "+",
	"remove": "−",
	"close2": "✕",
	"back": "←",
	"next": "→",
	"previous": "←",
	"up": "↑",
	"down": "↓",
	"home": "⌂",
	"house": "⌂",
	"gear": "⚙",
	"cog": "⚙",
	"question3": "?",
	"alert": "⚠",
	"danger": "⚠",
	"success2": "✓",
	"user2": "☺",
	"avatar": "☺",
	"vscode": "‹›",
	"node": "◉",
	"nodejs": "◉",
	"python": "◉",
	"go": "◉",
	"rust": "⚒",
	"docker": "▣",
	"k8s": "▣",
	"tf": "▤",
	"cloud": "☁",
	"sys": "▣",
	"net": "↗",
	"js": "‹›",
	"gh": "⑂",
	"jj": "●",
	"view": "▤",
	"lens": "▣",
	// App marks.
	omp: "◆",
	hermes: "H",
	claude: "✳",
	codex: "✦",
	zeta: "Z",
	"github": "⑂",
	gitlab: "⑂",
	"slack": "#",
	"discord": "◉",
	"apple": "●",
	"linux": "●",
	"windows": "▣",
};

/** omp camel-case tool symbols (`tool.webSearch`) resolved through roles. */
const TOOL_ROLES: Readonly<Record<string, string>> = {
	bash: "terminal",
	shell: "terminal",
	eval: "code",
	python: "python",
	edit: "pen",
	write: "write",
	changes: "changes",
	apply_patch: "diff",
	"ast-edit": "wand",
	ast_edit: "wand",
	read: "doc",
	grep: "search",
	search: "search",
	find: "sparkles",
	glob: "search",
	ls: "folder",
	web: "globe",
	web_search: "globe",
	fetch: "globe",
	browser: "globe",
	todo: "list",
	task: "users",
	agent_control: "send",
	ask: "message",
	plan_mode: "clipboard",
	review: "shield",
	compaction: "minimize",
	memory: "brain",
	proc: "activity",
	wait: "timer",
	lsp: "braces",
	irc: "message",
	notebook: "doc",
	image: "image",
	user: "user",
	assistant: "sparkles",
	thinking: "sparkles",
	think: "sparkles",
	welcome: "omp",
	skill: "bolt",
	summary: "history",
	context: "layers",
	jobs: "run",
	error: "x",
	custom: "box",
	hook: "link",
};

/** Role suffixes (`omp.tool.<role>`, else second segment) and their icon names. */
export const ROLE_ICONS: Readonly<Record<string, string>> = {
	...TOOL_ROLES,
	"ast-edit": "wand",
	"ast_edit": "wand",
	"web-search": "globe",
	"web_search": "globe",
	"plan-mode": "clipboard",
	plan_mode: "clipboard",
	"agent-control": "send",
	agent_control: "send",
	"apply-patch": "diff",
	apply_patch: "diff",
	changes: "changes",
	files: "files",
	folder: "folder",
	search: "search",
	diff: "diff",
	terminal: "terminal",
};

/** Command lens families (`lens.<family>.*`). */
export const LENS_ICONS: Readonly<Record<string, string>> = {
	git: "branch",
	gh: "merge",
	jj: "commit",
	files: "folder",
	file: "file",
	view: "view",
	search: "search",
	rust: "apphammer",
	build: "apphammer",
	js: "js",
	py: "python",
	go: "go",
	sys: "cpu",
	net: "globe",
	docker: "docker",
	k8s: "k8s",
	tf: "tf",
	cloud: "server",
	docs: "doc",
};

/** Provider logos drawn as glyphs (Tern ships SVG logos; glyphs keep the table small). */
export const PROVIDER_GLYPHS: Readonly<Record<string, string>> = {
	anthropic: "✳",
	openai: "◎",
	google: "✦",
	gemini: "✦",
	vertex: "△",
	"google-ai-ultra": "✦",
	meta: "∞",
	mistral: "▲",
	deepseek: "◆",
	xai: "✕",
	groq: "⚡",
	openrouter: "⇄",
	ollama: "◉",
	llama: "▲",
	"llama-cpp": "▲",
	llamacpp: "▲",
	cohere: "◍",
	azure: "◇",
	bedrock: "▣",
	"amazon-bedrock": "▣",
	"bedrock-mantle": "▣",
	amazon: "▣",
	cloudflare: "☁",
	"cloudflare-workers-ai": "☁",
	together: "⧉",
	fireworks: "✺",
	perplexity: "⌕",
	cerebras: "◈",
	moonshot: "☾",
	kimi: "☾",
	qwen: "◇",
	alibaba: "◇",
	zhipu: "◈",
	minimax: "▷",
	nvidia: "▣",
	opencode: "⌘",
	"opencode-go": "⌘",
	"opencode-zen": "⌘",
	copilot: "◎",
	github: "⑂",
	cursor: "▷",
	windsurf: "◈",
	codex: "✦",
	apple: "●",
	"apple-intelligence": "●",
	omp: "◆",
	zeta: "Z",
};

/** Provider aliases omp uses when a brand has no separate logo. */
const PROVIDER_ALIASES: Readonly<Record<string, string>> = {
	"apple-intelligence": "apple",
	"amazon-bedrock": "bedrock",
	"cloudflare-workers-ai": "cloudflare",
	"google-ai-ultra": "google",
	"opencode-go": "opencode",
	"opencode-zen": "opencode",
};

/** Normalize a provider id to its kebab slug (`llama.cpp` -> `llama-cpp`). */
export function providerSlug(id: string): string {
	return id
		.trim()
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, "-")
		.replace(/^-+|-+$/g, "");
}

/** Two-letter initials for an unknown provider id. */
function providerInitials(id: string): string {
	const letters = id.replace(/[^A-Za-z0-9]/g, "");
	if (letters.length === 0) return "?";
	return letters.slice(0, 2).toUpperCase();
}

/** Resolve the `provider:<id>` suffix to a glyph. */
export function providerGlyph(id: string): { readonly glyph: string; readonly fallback: boolean } {
	const slug = providerSlug(id);
	if (!slug) return { glyph: "?", fallback: true };
	const aliased = PROVIDER_ALIASES[slug] ?? slug;
	const glyph = PROVIDER_GLYPHS[slug] ?? PROVIDER_GLYPHS[aliased];
	if (glyph) return { glyph, fallback: false };
	return { glyph: providerInitials(id), fallback: true };
}

/** Camel-case omp symbol to a snake-case role (`webSearch` -> `web_search`). */
function camelToSnake(name: string): string {
	return name.replace(/[A-Z]/g, match => `_${match.toLowerCase()}`);
}

export interface ResolvedIcon {
	/** The glyph drawn. */
	readonly glyph: string;
	/** The provider id when the icon is a `provider:<id>` mark. */
	readonly provider?: string;
	/** True when no catalog name matched and a fallback glyph was drawn. */
	readonly fallback: boolean;
}

const FALLBACK_GLYPH = "◇";

/**
 * Resolve any wire icon name: a direct Tern/omp alias, `provider:<id>`,
 * `tool.<camel>`, a dotted symbol's last segment (`icon.folder`, `status.error`),
 * else a quiet fallback glyph.
 */
export function resolveIcon(name: string): ResolvedIcon {
	const raw = typeof name === "string" ? name.trim() : "";
	if (raw.startsWith("provider:")) {
		const id = raw.slice("provider:".length);
		const resolved = providerGlyph(id);
		return { glyph: resolved.glyph, provider: providerSlug(id) || id, fallback: resolved.fallback };
	}
	if (!raw) return { glyph: "", fallback: true };
	const lower = raw.toLowerCase();
	const direct = ICON_GLYPHS[raw] ?? ICON_GLYPHS[lower];
	if (direct) return { glyph: direct, fallback: false };
	const short = raw.split(".").pop() ?? raw;
	const shortLower = short.toLowerCase();
	const shortGlyph = ICON_GLYPHS[short] ?? ICON_GLYPHS[shortLower];
	if (shortGlyph) return { glyph: shortGlyph, fallback: false };
	if (raw.startsWith("tool.")) {
		const tool = camelToSnake(raw.slice("tool.".length));
		const role = TOOL_ROLES[tool] ?? TOOL_ROLES[shortLower] ?? "plug";
		return { glyph: ICON_GLYPHS[role] ?? ICON_GLYPHS.extensionTool ?? "⚡", fallback: false };
	}
	if (raw.startsWith("omp.tool.")) {
		const tool = raw.slice("omp.tool.".length).replace(/\./g, "_");
		const role = ROLE_ICONS[tool] ?? ROLE_ICONS[tool.toLowerCase()] ?? "terminal";
		return { glyph: ICON_GLYPHS[role] ?? ">_", fallback: false };
	}
	if (raw.startsWith("lens.")) {
		const family = raw.split(".")[1] ?? "";
		const role = LENS_ICONS[family] ?? "terminal";
		return { glyph: ICON_GLYPHS[role] ?? ">_", fallback: false };
	}
	const alias = ROLE_ICONS[short] ?? ROLE_ICONS[shortLower];
	if (alias) return { glyph: ICON_GLYPHS[alias] ?? FALLBACK_GLYPH, fallback: false };
	return { glyph: FALLBACK_GLYPH, fallback: true };
}

/** The icon name a node role implies (`omp.tool.bash`, `lens.git.log`), if any. */
export function roleIconName(role: string): string | undefined {
	if (!role) return undefined;
	const parts = role.split(".");
	if (role.startsWith("lens.")) {
		const family = parts[1] ?? "";
		return LENS_ICONS[family] ?? "terminal";
	}
	if (role.startsWith("omp.tool.")) {
		const tool = parts.slice(2).join("_");
		return ROLE_ICONS[tool] ?? ROLE_ICONS[tool.toLowerCase()] ?? "terminal";
	}
	const second = parts[1] ?? "";
	if (!second) return undefined;
	if (ROLE_ICONS[second]) return ROLE_ICONS[second];
	if (second in ICON_GLYPHS) return second;
	if (role.startsWith("zeta.app.")) return "terminal";
	return undefined;
}

/** Whether an icon name resolves without the fallback glyph. */
export function isKnownIcon(name: string): boolean {
	return !resolveIcon(name).fallback;
}
