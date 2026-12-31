/**
 * `/help` — read-only Help page.
 *
 * Curated feature overview, IM/connector `!` command reference and plugin
 * management guidance. All copy is static and bundled here: the page reads no
 * document corpus from disk, calls no host RPC, and shows no credential. Page
 * cards reuse the App route model so Help stays a clickable entry point into
 * the other scoped pages.
 */
import { useI18n } from "./i18n";
import { PAGE_DEFINITIONS, STATS_NAV_LINK, pageDefinition, type PageRoute } from "./pageRoutes";
import "./styles/help.css";

type Localized = readonly [zh: string, en: string];

interface HelpCommand {
	readonly command: string;
	readonly description: Localized;
}

interface HelpCommandGroup {
	readonly title: Localized;
	readonly note?: Localized;
	readonly commands: readonly HelpCommand[];
}

interface HelpPermissionRow {
	readonly level: Localized;
	readonly commands: readonly string[];
	readonly note: Localized;
}

const HEADER_KICKER: Localized = ["只读参考", "Read-only reference"];
const HEADER_TITLE: Localized = ["帮助", "Help"];
const HEADER_SUBTITLE: Localized = [
	"Zeta 页面功能概览、IM / 连接器 `!` 命令速查，以及插件管理指南。",
	"Curated overview of the Zeta pages, IM / connector `!` commands, and plugin management.",
];
const HEADER_NOTE: Localized = [
	"本页是随页面包发布的静态速查内容，不读取完整文档库，也不修改任何设置。",
	"This is a static quick reference shipped with the page bundle. It does not load the full documentation corpus or change any setting.",
];

const FEATURES_TITLE: Localized = ["功能概览", "Feature overview"];
const FEATURES_HINT: Localized = [
	"这些页面由 zetacode serve 在同源下托管；可从顶部导航、TUI 的 /pages <name>，或 CLI 的 zetacode pages open <name> 打开。",
	"These pages are served by zetacode serve on the same origin. Open them from the top navigation, TUI `/pages <name>`, or `zetacode pages open <name>`.",
];

const FEATURE_DESCRIPTIONS: Readonly<Record<Exclude<PageRoute, "help">, Localized>> = {
	home: [
		"Team Home：聊天式团队主页，汇总会话、团队活动与用量。",
		"Team Home: chat-style landing page for Team sessions, activity, and usage.",
	],
	factory: [
		"个人智能体工厂：只读查看当前 Host 配置下的智能体、一级边界与工作项。",
		"Personal Agent Factory: read-only agents, first-level boundary, and work items on the active Host profile.",
	],
	resume: [
		"只读会话历史：搜索、查看转录，并在确认后清理旧会话内容。",
		"Read-only session history with search, transcript viewing, and confirmed cleanup of old sessions.",
	],
	team: [
		"Team 关系图：在 Lanes 与 Hex 视图间查看实时 worker 与房间。",
		"Team graph: inspect live workers and rooms in Lanes or Hex views.",
	],
	rooms: [
		"本地房间：操作者与代理共享的持久有序对话。",
		"Local rooms: durable ordered conversations shared by the operator and agents.",
	],
	im: [
		"IM 运行时：查看渠道、绑定与聊天路由状态。",
		"IM runtime: channels, bindings, and chat routing state.",
	],
	models: [
		"只读模型控制：供应商、角色、回退链与部署边界。",
		"Read-only model control: providers, roles, fallbacks, and deployment boundaries.",
	],
	board: [
		"项目看板：位于 .zeta/board 的卡片，可拖放或用键盘移动。",
		"Project board: cards under .zeta/board, movable by drag/drop or keyboard.",
	],
	plugins: [
		"插件管理：按用户 / 项目作用域启用、安装、更新与卸载插件。",
		"Plugin management: enable, install, update, and uninstall plugins by user/project scope.",
	],
	settings: [
		"共享 Web 设置：凭据保持脱敏，复杂项诚实回退为只读。",
		"Shared web settings: credentials stay redacted and complex rows stay read-only.",
	],
	remote: [
		"只读远程 SSH 主机清单；连接与主机管理仍在 Zeta 终端中完成。",
		"Read-only Remote SSH host inventory; connecting and host management stay in Zeta Terminal.",
	],
	business: [
		"企业合作方案：虚拟 provider、按人 key、团队配额、Work 报告与领导聚合；1.6.0 预览。",
		"Enterprise cooperation: virtual provider, per-person keys, team quotas, Work reports, and leader aggregates; 1.6.0 preview.",
	],
};

const STATS_DESCRIPTION: Localized = [
	"同源统计面板：Token 用量与成本，由 zetacode serve 代理到 /stats/。",
	"Same-origin Stats dashboard: token usage and cost, proxied at `/stats/` by zetacode serve.",
];

const IM_TITLE: Localized = ["IM 与连接器 ! 命令", "IM & connector ! commands"];
const IM_INTRO: Localized = [
	"每条以 ! 开头的消息都是独立 IM 命令。IM 渠道只由 zetacode serve 托管；独立 zeta 会话不监听 IM。",
	"Every message beginning with `!` is a standalone IM command. Only zetacode serve hosts IM channels; standalone zeta sessions never listen for IM.",
];

const CONNECTOR_TITLE: Localized = ["连接器与语法", "Connectors & syntax"];
const CONNECTOR_NOTES: readonly Localized[] = [
	[
		"渠道在 设置 → Web / Bot 或 web.yml 中配置，并随 zetacode serve 启动（--channels 或已启用的实例）。",
		"Configure channels in Settings → Web / Bot or web.yml and run them with zetacode serve (--channels or an enabled instance).",
	],
	[
		"推荐 ASCII !；旧 @workspace 等别名仍兼容。飞书保留 @ 用于提及，请使用 !workspace。中文全角 ！＠＊： 与全角空格会自动规范化。",
		"Use ASCII `!`; legacy `@workspace` aliases remain accepted. Feishu reserves `@` for mentions, so use `!workspace` there. Full-width `！＠＊：` and full-width spaces from Chinese IMEs are normalized.",
	],
	[
		"路由优先级：!agent use 运行时覆盖 → 已确认的工作区绑定或活动 bot 会话 → 持久绑定 → 渠道默认工作区 → relay 协调者。",
		"Routing precedence: `!agent use` runtime override → confirmed workspace binding or active bot session → persisted binding → channel default workspace → relay coordinator.",
	],
	[
		"!session use、!model、!status 按实例 + 聊天 + 线程 + 发送者隔离；同一聊天的兄弟线程互不影响。房间绑定的聊天只保留 !model、!status、!lang、!help。",
		"`!session use`, `!model`, and `!status` resolve per instance + chat + thread + sender, so sibling threads stay isolated. Room-bound chats keep only `!model`, `!status`, `!lang`, and `!help`.",
	],
	[
		"未知 ! 命令至少需要管理员级，并转交主代理；无权限命令只返回拒绝提示，不会启动轮次。自然语言也可通过 im_control 工具完成同类控制。",
		"Unknown `!` commands require at least admin and go to the main agent; unauthorized commands receive a permission-denied reply and never start a turn. Natural-language control also works through the `im_control` tool.",
	],
];

const PERMISSION_TITLE: Localized = ["权限级别", "Permission levels"];
const PERMISSION_ROWS: readonly HelpPermissionRow[] = [
	{
		level: ["大众级 · member（1）", "Member (1)"],
		commands: ["!help", "!hello", "!status", "!lang", "!roleplay status"],
		note: [
			"只读查询、语言设置与连接验证。",
			"Read-only queries, reply language, and connection verification.",
		],
	},
	{
		level: ["管理员级 · admin（2）", "Admin (2)"],
		commands: [
			"!model",
			"!session",
			"!work",
			"!plan",
			"!plan-ultra",
			"!draft",
			"!roleplay",
			"!roleplay off",
			"!agent list",
		],
		note: [
			"操作类命令，以及工作区 / 代理的只读或切换命令。",
			"Operational commands plus workspace/agent read and switch commands.",
		],
	},
	{
		level: ["服主级 · owner（3）", "Owner (3)"],
		commands: [
			"!<message>!",
			"!agent use",
			"!workspace open",
			"!workspace create",
			"!workspace close",
			"!workspace rename",
			"!workspace bind",
			"!workspace unbind",
		],
		note: [
			"直接中继主代理与工作区生命周期变更。",
			"Direct relay to the main agent and workspace lifecycle changes.",
		],
	},
	{
		level: ["系统级 · system（4）", "System (4)"],
		commands: [],
		note: ["仅 Host 内部使用，永不接受外部 IM 输入。", "Host-only; never accepted from external IM input."],
	},
];

const COMMAND_GROUPS: readonly HelpCommandGroup[] = [
	{
		title: ["系统命令", "System commands"],
		commands: [
			{
				command: "!hello / !helo",
				description: ["验证机器人连接，回复当前平台名称。", "Verify the bot connection; replies with the platform name."],
			},
			{
				command: "!help",
				description: ["让机器人返回完整分类命令参考。", "Ask the bot for its full categorized command reference."],
			},
			{
				command: "!status",
				description: [
					"一览渠道、当前路由、工作区、语言与模型。",
					"At-a-glance channels, routing, workspaces, language, and model.",
				],
			},
			{
				command: "!lang <zh|en>",
				description: ["设置此聊天的回复语言。", "Set this chat's reply language."],
			},
			{
				command: "!roleplay status",
				description: ["查看 roleplay 子会话是否启用。", "Show whether the roleplay child relay is active."],
			},
			{
				command: "!roleplay / !roleplay off",
				description: [
					"管理员：开启或关闭 roleplay 子会话；主代理保持控制面。",
					"Admin: open or close the roleplay child relay; the main agent keeps control.",
				],
			},
		],
	},
	{
		title: ["会话与模型", "Sessions & models"],
		commands: [
			{
				command: "!session list",
				description: [
					"列出近 3 天 bot 会话，附稳定选择器 NN-00001。",
					"List bot sessions from the last 3 days with stable `NN-00001` selectors.",
				],
			},
			{
				command: "!session new <name> [project:<alias>]",
				description: [
					"新建会话；project 默认为 main，别名须已登记。",
					"Create a session; project defaults to main and the alias must be registered.",
				],
			},
			{
				command: "!session use <selector>",
				description: [
					"把此聊天 / 线程 / 发送者切到该会话；其项目优先生效。",
					"Point this chat/thread/sender at that session; its project wins.",
				],
			},
			{
				command: "!session project <alias|main>",
				description: [
					"把活动会话重绑到某个仓库或回到 main。",
					"Rebind the active session to a repo alias or back to main.",
				],
			},
			{
				command: "!session rename <selector> <name>",
				description: ["重命名会话。", "Rename a session."],
			},
			{
				command: "!session delete <selector>",
				description: ["删除会话；relay 会话受保护，不能删除。", "Delete a session; the relay session is protected."],
			},
			{
				command: "!model",
				description: [
					"按编号 {p-m} 列出可用模型。",
					"List available models by stable `{p-m}` number.",
				],
			},
			{
				command: "!model {p-m}",
				description: [
					"切换此聊天目标模型，例如 !model {1-1}。",
					"Switch this chat's target model, e.g. `!model {1-1}`.",
				],
			},
		],
	},
	{
		title: ["工作区", "Workspaces"],
		note: [
			"!workspace use / bind / relay / unbind 只生成预览，不改写状态；需在同一实例 + 聊天 + 线程 + 发送者范围内发送 !workspace confirm（10 分钟内有效），或 cancel 丢弃。",
			"`!workspace use`, `bind`, `relay`, and `unbind` only preview and write nothing. Apply with `!workspace confirm` within 10 minutes from the same instance + chat + thread + sender, or discard with `cancel`.",
		],
		commands: [
			{
				command: "!workspace / !workspace help",
				description: ["查看工作区用法。", "Show workspace command usage."],
			},
			{
				command: "!workspace list",
				description: [
					"列出工作区、此聊天的绑定及各自会话。",
					"List workspaces, this chat's binding, and each workspace's sessions.",
				],
			},
			{
				command: "!workspace open <path> [alias]",
				description: [
					"登记已有目录；别名默认取文件夹名。",
					"Register an existing directory; the alias defaults to the folder name.",
				],
			},
			{
				command: "!workspace create <path> [alias]",
				description: ["mkdir -p 并登记目录。", "Create the directory with `mkdir -p` and register it."],
			},
			{
				command: "!workspace close <alias>",
				description: ["注销工作区并停止其会话。", "Unregister a workspace and stop its session."],
			},
			{
				command: "!workspace rename <old> <new>",
				description: ["重命名工作区别名。", "Rename a workspace alias."],
			},
			{
				command: "!workspace use <alias>",
				description: ["预览直达模式切换。", "Preview switching this chat into direct mode for that workspace."],
			},
			{
				command: "!workspace relay",
				description: ["预览切回 relay 协调者。", "Preview switching back to the relay coordinator."],
			},
			{
				command: "!workspace bind <alias>",
				description: ["预览持久化 聊天 → 工作区 绑定。", "Preview a persisted chat → workspace binding."],
			},
			{
				command: "!workspace unbind",
				description: ["预览移除此聊天的绑定。", "Preview removing this chat's binding."],
			},
			{
				command: "!workspace confirm / !workspace cancel",
				description: ["应用或丢弃待确认预览（10 分钟窗口）。", "Apply or discard the pending preview (10-minute window)."],
			},
			{
				command: "!workspace bindings",
				description: ["列出此平台的全部持久绑定。", "List persisted bindings for this platform."],
			},
			{
				command: "*<alias>",
				description: ["!workspace use <alias> 的简写。", "Shorthand for `!workspace use <alias>`."],
			},
			{
				command: "*relay / *back / *main",
				description: ["!workspace relay 的简写。", "Shorthand for `!workspace relay`."],
			},
		],
	},
	{
		title: ["代理、任务与直达", "Agents, tasks & direct relay"],
		commands: [
			{
				command: "!agent list",
				description: [
					"列出此工作区及已登记工作区可见的代理、角色与状态。",
					"List agents visible here and in registered workspaces with role and status.",
				],
			},
			{
				command: "!agent use <id>",
				description: [
					"服主级：把此聊天路由到指定代理；不带 id 则清除覆盖。",
					"Owner: route this chat to that agent; omit the id to clear the override.",
				],
			},
			{
				command: "!work workspace:<alias> <task>",
				description: ["直接在指定工作区执行任务。", "Run a task directly in that workspace."],
			},
			{
				command: "!work <task>",
				description: ["在当前绑定工作区或 relay 执行任务。", "Run a task in the current bound workspace or relay."],
			},
			{
				command: "!plan <task>",
				description: [
					"生成计划；回复 1 执行、2 压缩后执行、3 新会话执行、4 取消。",
					"Produce a plan; reply 1 execute, 2 compact and execute, 3 execute in a fresh conversation, 4 cancel.",
				],
			},
			{
				command: "!plan-ultra <task>",
				description: ["发起 Ultra Plan 计划请求。", "Start an Ultra Plan request."],
			},
			{
				command: "!draft <task>",
				description: ["在新的草稿会话中执行一次性任务。", "Run a one-off task in a fresh draft session."],
			},
			{
				command: "!<message>!",
				description: [
					"服主级直达：外层 ! 之间的内容直接送给主代理，绕过工作区 / bot / roleplay 路由（例如 !正文!）。",
					"Owner direct relay: inner text between outer `!` marks goes to the main agent, bypassing workspace/bot/roleplay routing (for example `!正文!`).",
				],
			},
		],
	},
];

const PLUGINS_TITLE: Localized = ["插件管理", "Plugin management"];
const PLUGINS_INTRO: Localized = [
	"插件页是浏览器中的完整管理器；会话级开关仍在 Zeta 终端的插件设置中。",
	"The Plugins page is the full browser manager; session-only toggles stay in Zeta Terminal's Plugin settings.",
];
const OPEN_PLUGINS: Localized = ["打开插件页", "Open Plugins"];
const OPEN_SETTINGS: Localized = ["打开设置", "Open Settings"];

const PLUGIN_SCOPES_TITLE: Localized = ["作用域", "Scopes"];
const PLUGIN_SCOPES: readonly Localized[] = [
	[
		"用户作用域：所有会话可用，保存在用户插件存储中；适合 npm、git、本地链接与全局市场安装。",
		"User scope: available to all sessions, stored in the user plugin store; suits npm, git, local link, and global marketplace installs.",
	],
	[
		"项目作用域：仅当前工作区可用，位于 .zeta/plugins；只支持 name@marketplace 市场安装，并会遮蔽同名的已启用用户副本。",
		"Project scope: this workspace only, under .zeta/plugins; accepts only `name@marketplace` marketplace installs and shadows an enabled user copy of the same plugin.",
	],
	[
		"会话作用域：仅当前活动会话可见；plugin_manager 默认使用会话作用域，/marketplace install 也默认会话作用域，终端插件页提供 All sessions / This session 两个开关。",
		"Session scope: only the live session sees it. plugin_manager defaults to session scope, `/marketplace install` defaults to session scope, and Terminal plugin details separate All sessions from This session.",
	],
];

const PLUGIN_BROWSER_TITLE: Localized = ["插件页能做什么", "What the Plugins page does"];
const PLUGIN_BROWSER_NOTES: readonly Localized[] = [
	[
		"按用户 / 项目作用域列出 npm、git、link、marketplace 插件，显示版本、来源、启用状态与贡献项；被项目副本遮蔽的用户副本会明确标注。",
		"Lists npm, git, link, and marketplace plugins by user/project scope with version, source, effective state, and contributions; a user copy shadowed by a project install is marked.",
	],
	[
		"可启用 / 停用持久状态、安装、更新、卸载（卸载需确认）。本地链接安装没有更新动作。",
		"Toggle persisted enablement, install, update, and uninstall (with confirmation). Local link installs have no update action.",
	],
	[
		"安装输入支持 npm 包、git 地址、本地目录链接与 name@marketplace；项目作用域只接受市场插件。插件文本按纯文本渲染，不执行 HTML。",
		"Install accepts npm packages, git specs, local directory links, and `name@marketplace`; project scope accepts marketplace plugins only. Plugin-supplied text is rendered as text, never HTML.",
	],
];

const PLUGIN_CLI_TITLE: Localized = ["CLI 速查", "CLI quick reference"];
const PLUGIN_CLI_COMMANDS: readonly HelpCommand[] = [
	{
		command: "zetacode plugin list [--json]",
		description: ["列出已安装插件及其可用名称。", "List installed plugins and the exact names to use."],
	},
	{
		command: "zetacode plugin install <source>",
		description: [
			"安装 npm 包、git 地址、./本地目录或 name@marketplace；支持 --dry-run、--force；市场安装支持 --scope user|project。",
			"Install an npm package, git spec, local `./path`, or `name@marketplace`; supports `--dry-run` and `--force`, and `--scope user|project` for marketplace installs.",
		],
	},
	{
		command: "zetacode plugin link <path>",
		description: [
			"把本地目录软链接进插件根；源码修改无需重装即可生效。",
			"Symlink a local directory into the plugin root; source edits show up without reinstalling.",
		],
	},
	{
		command: "zetacode plugin enable / disable <plugin>",
		description: [
			"持久启用或停用插件；同时存在于用户和项目作用域时用 --scope 指定。",
			"Persistently enable or disable a plugin; pass `--scope` when it exists in both user and project scope.",
		],
	},
	{
		command: "zetacode plugin upgrade [name@marketplace]",
		description: ["升级已安装插件；本地 link 安装没有更新动作。", "Upgrade installed plugins; local link installs have no update."],
	},
	{
		command: "zetacode plugin uninstall <plugin>",
		description: ["卸载插件；支持 --scope 与 --dry-run。", "Uninstall a plugin; supports `--scope` and `--dry-run`."],
	},
	{
		command: "zetacode plugin doctor [--fix]",
		description: ["检查插件清单与入口文件健康状态。", "Check plugin manifests and declared entry files."],
	},
	{
		command: "zetacode plugin marketplace add|remove|update|list",
		description: ["管理插件市场目录；discover [marketplace] 浏览可用插件。", "Manage marketplaces; `discover [marketplace]` browses available plugins."],
	},
];

const PLUGIN_TUI_TITLE: Localized = ["TUI 与会话命令", "TUI & session commands"];
const PLUGIN_TUI_NOTES: readonly Localized[] = [
	[
		"/plugins list / enable / disable：列出、启用或停用 npm、link 与市场插件；--scope user|project 选择市场副本。",
		"`/plugins list`, `enable`, and `disable` list or toggle npm, link, and marketplace plugins; `--scope user|project` selects a marketplace copy.",
	],
	[
		"/marketplace install [--scope session|user|project] name@marketplace：安装市场插件，默认会话作用域。",
		"`/marketplace install [--scope session|user|project] name@marketplace` installs a marketplace plugin; session scope is the default.",
	],
	[
		"市场变更后运行 /reload-plugins 刷新技能、任务代理、斜杠命令与 MCP；新安装的非 MCP 工具、钩子或扩展模块需要重启会话。",
		"After marketplace mutations run `/reload-plugins` to refresh skills, task agents, slash commands, and MCP; newly installed non-MCP tools, hooks, or extension modules need a session restart.",
	],
];

const PLUGIN_SHAPES_TITLE: Localized = ["三种插件形态与内置目录", "Three plugin shapes & built-in catalogs"];
const PLUGIN_SHAPES: readonly Localized[] = [
	[
		"Zeta 插件：package.json 带 zeta（或兼容 pi）清单块；有锁文件和启用 / 停用状态，由 CLI、插件页与 plugin_manager 管理。",
		"Zeta plugin: `package.json` with a `zeta` (or compatible `pi`) manifest block; has lockfile and enable/disable state, managed by the CLI, Plugins page, and `plugin_manager`.",
	],
	[
		"Agent Plugins 包：根目录 plugin.json 声明 Agent Plugins 1.0.0 schema；只做发现，提供 skills/ 与 mcp.json。",
		"Agent Plugins package: root `plugin.json` with the Agent Plugins 1.0.0 schema; discovery only, contributing `skills/` and `mcp.json`.",
	],
	[
		"扩展包：在 extensions 设置（或 -e / --extension）中列出的目录；仅发现，没有启用 / 停用锁文件状态。",
		"Extension package: a directory listed in the `extensions` setting (or `-e`/`--extension`); discovery only, with no enable/disable lockfile state.",
	],
	[
		"内置 builtin 目录随包提供 example-panel（已安装但默认停用）；zeta-official 目录按需获取，不会自动安装任何插件。只安装可信来源的插件。",
		"The built-in `builtin` catalog ships `example-panel` installed but disabled; the `zeta-official` catalog is fetched on demand and installs nothing automatically. Install only plugins you trust.",
	],
];

const COL_LEVEL: Localized = ["级别", "Level"];
const COL_COMMANDS: Localized = ["命令", "Commands"];
const COL_NOTES: Localized = ["说明", "Notes"];
const COL_COMMAND: Localized = ["命令", "Command"];
const COL_DESCRIPTION: Localized = ["说明", "Description"];

const FEATURE_ROUTES = PAGE_DEFINITIONS.map(definition => definition.route).filter(
	(route): route is Exclude<PageRoute, "help"> => route !== "help",
);

export function HelpPage({ onNavigate }: { readonly onNavigate?: (route: PageRoute) => void }) {
	const { locale } = useI18n();
	const zh = locale.startsWith("zh");
	const pick = (value: Localized): string => (zh ? value[0] : value[1]);

	return (
		<section className="help-page" aria-labelledby="help-title">
			<header className="help-head">
				<span className="help-kicker">{pick(HEADER_KICKER)}</span>
				<h1 id="help-title">{pick(HEADER_TITLE)}</h1>
				<p className="help-subtitle">{pick(HEADER_SUBTITLE)}</p>
				<p className="help-note">{pick(HEADER_NOTE)}</p>
			</header>

			<section className="help-section" aria-labelledby="help-features-title">
				<header className="help-section-head">
					<h2 id="help-features-title">{pick(FEATURES_TITLE)}</h2>
					<p className="help-section-hint">{pick(FEATURES_HINT)}</p>
				</header>
				<div className="help-grid">
					{FEATURE_ROUTES.map(route => {
						const definition = pageDefinition(route);
						return (
							<button
								key={route}
								type="button"
								className="help-card"
								data-help-route={route}
								onClick={() => onNavigate?.(route)}
							>
								<span className="help-card-head">
									<strong>{zh ? definition.label.zh : definition.label.en}</strong>
									<code className="help-card-path">{definition.path}</code>
								</span>
								<span className="help-card-desc">{pick(FEATURE_DESCRIPTIONS[route])}</span>
							</button>
						);
					})}
					<a className="help-card help-card-link" href={STATS_NAV_LINK.href}>
						<span className="help-card-head">
							<strong>{zh ? STATS_NAV_LINK.label.zh : STATS_NAV_LINK.label.en}</strong>
							<code className="help-card-path">{STATS_NAV_LINK.href}</code>
						</span>
						<span className="help-card-desc">{pick(STATS_DESCRIPTION)}</span>
					</a>
				</div>
			</section>

			<section className="help-section" aria-labelledby="help-im-title">
				<header className="help-section-head">
					<h2 id="help-im-title">{pick(IM_TITLE)}</h2>
					<p className="help-section-hint">{pick(IM_INTRO)}</p>
				</header>
				<div className="help-panel">
					<h3>{pick(CONNECTOR_TITLE)}</h3>
					<ul className="help-list">
						{CONNECTOR_NOTES.map((note, index) => (
							<li key={index}>{pick(note)}</li>
						))}
					</ul>
				</div>
				<div className="help-table-wrap">
					<table className="help-table">
						<caption>{pick(PERMISSION_TITLE)}</caption>
						<thead>
							<tr>
								<th scope="col">{pick(COL_LEVEL)}</th>
								<th scope="col">{pick(COL_COMMANDS)}</th>
								<th scope="col">{pick(COL_NOTES)}</th>
							</tr>
						</thead>
						<tbody>
							{PERMISSION_ROWS.map((row, index) => (
								<tr key={index}>
									<td>{pick(row.level)}</td>
									<td>
										{row.commands.length === 0 ? (
											<span className="muted">—</span>
										) : (
											<span className="help-command-list">
												{row.commands.map(command => (
													<code className="help-command" key={command}>
														{command}
													</code>
												))}
											</span>
										)}
									</td>
									<td>{pick(row.note)}</td>
								</tr>
							))}
						</tbody>
					</table>
				</div>
				{COMMAND_GROUPS.map((group, index) => (
					<div className="help-panel" key={index}>
						<h3>{pick(group.title)}</h3>
						{group.note ? <p className="help-panel-note">{pick(group.note)}</p> : null}
						<div className="help-table-wrap">
							<table className="help-table">
								<thead>
									<tr>
										<th scope="col">{pick(COL_COMMAND)}</th>
										<th scope="col">{pick(COL_DESCRIPTION)}</th>
									</tr>
								</thead>
								<tbody>
									{group.commands.map((row, rowIndex) => (
										<tr key={`${index}:${rowIndex}`}>
											<td>
												<code className="help-command">{row.command}</code>
											</td>
											<td>{pick(row.description)}</td>
										</tr>
									))}
								</tbody>
							</table>
						</div>
					</div>
				))}
			</section>

			<section className="help-section" aria-labelledby="help-plugins-title">
				<header className="help-section-head">
					<div>
						<h2 id="help-plugins-title">{pick(PLUGINS_TITLE)}</h2>
						<p className="help-section-hint">{pick(PLUGINS_INTRO)}</p>
					</div>
					<div className="help-actions">
						<button
							type="button"
							className="btn outline small"
							data-help-route="plugins"
							onClick={() => onNavigate?.("plugins")}
						>
							{pick(OPEN_PLUGINS)}
						</button>
						<button
							type="button"
							className="btn outline small"
							data-help-route="settings"
							onClick={() => onNavigate?.("settings")}
						>
							{pick(OPEN_SETTINGS)}
						</button>
					</div>
				</header>
				<div className="help-panel">
					<h3>{pick(PLUGIN_SCOPES_TITLE)}</h3>
					<ul className="help-list">
						{PLUGIN_SCOPES.map((note, index) => (
							<li key={index}>{pick(note)}</li>
						))}
					</ul>
				</div>
				<div className="help-panel">
					<h3>{pick(PLUGIN_BROWSER_TITLE)}</h3>
					<ul className="help-list">
						{PLUGIN_BROWSER_NOTES.map((note, index) => (
							<li key={index}>{pick(note)}</li>
						))}
					</ul>
				</div>
				<div className="help-panel">
					<h3>{pick(PLUGIN_CLI_TITLE)}</h3>
					<div className="help-table-wrap">
						<table className="help-table">
							<thead>
								<tr>
									<th scope="col">{pick(COL_COMMAND)}</th>
									<th scope="col">{pick(COL_DESCRIPTION)}</th>
								</tr>
							</thead>
							<tbody>
								{PLUGIN_CLI_COMMANDS.map((row, index) => (
									<tr key={index}>
										<td>
											<code className="help-command">{row.command}</code>
										</td>
										<td>{pick(row.description)}</td>
									</tr>
								))}
							</tbody>
						</table>
					</div>
				</div>
				<div className="help-panel">
					<h3>{pick(PLUGIN_TUI_TITLE)}</h3>
					<ul className="help-list">
						{PLUGIN_TUI_NOTES.map((note, index) => (
							<li key={index}>{pick(note)}</li>
						))}
					</ul>
				</div>
				<div className="help-panel">
					<h3>{pick(PLUGIN_SHAPES_TITLE)}</h3>
					<ul className="help-list">
						{PLUGIN_SHAPES.map((note, index) => (
							<li key={index}>{pick(note)}</li>
						))}
					</ul>
				</div>
			</section>
		</section>
	);
}
