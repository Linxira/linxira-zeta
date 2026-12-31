/**
 * `/business` — static commercial-solution page.
 *
 * Marketing/qualification page for the enterprise cooperation hub. It is
 * intentionally static: no Host RPC, no credentials, no pricing claims. The
 * enterprise hub is a 1.6.0 preview; the local/team serve is available on the
 * 1.5 line.
 */
import { useI18n } from "./i18n";
import type { PageRoute } from "./pageRoutes";
import "./styles/business.css";

type Localized = readonly [zh: string, en: string];

const KICKER: Localized = ["Agent Factory · 领导总览", "Agent Factory · leadership overview"];
const TITLE: Localized = ["让领导看见进展，而不只是模型调用", "Show progress, not just model calls"];
const SUBTITLE: Localized = [
	"今天/本周完成了多少、每个成员和 Agent 正在推进什么、Token 与产出趋势如何，以及零 token 的日报/周报快照——先让领导一眼看懂，再谈网关和 key。",
	"How much shipped today and this week, what each member and agent is moving, token/output trends, and zero-token daily/weekly snapshots. Start with the picture leaders need; keys and gateways come second.",
];
const NOTE: Localized = [
	"1.5.x 先交付本地/小团队的 Factory 战报和快照；独立 Go 企业 Hub（PostgreSQL、集中 key、配额）属于 1.6.0，采用 AGPL-3.0-only，并提供单独商业授权选项。",
	"1.5.x ships the local/small-team Factory view and snapshots first. The separate Go enterprise Hub (PostgreSQL, centralized keys, quotas) is 1.6.0, AGPL-3.0-only with an optional separate commercial license.",
];

interface Pillar {
	readonly title: Localized;
	readonly body: Localized;
	readonly tag: Localized;
}

const PILLARS: readonly Pillar[] = [
	{
		tag: ["战报总览", "Leadership view"],
		title: ["今天/本周，一眼看懂", "Today and this week at a glance"],
		body: [
			"Factory 首屏汇总完成的 Done 卡片、当前进行项、成员/Agent 状态与产出，不只展示抽象图表；适合直接截图做周会汇报。",
			"The Factory first screen summarizes completed Done cards, current work, and member/agent output, not just abstract charts; it is ready to screenshot for a weekly review.",
		],
	},
	{
		tag: ["异构团队", "Heterogeneous Team"],
		title: ["Codex、Claude Code 也能是同一个 Team", "Codex and Claude Code under one Team"],
		body: [
			"一级 resident worker 可以直接拉起为 Codex、Claude Code、Antigravity、OMP、Pi 或 DeepSeek Harness，共用任务契约、看板、vibe 工具与 artifact；客户不必扔掉现有 agent。",
			"First-level resident workers can be Codex, Claude Code, Antigravity, OMP, Pi, or DeepSeek Harness under one task contract, board, vibe toolset, and artifact flow. Customers keep the agents they already use.",
		],
	},
	{
		tag: ["零 token 报告", "Zero-token reports"],
		title: ["日报、周报、季报、年报", "Daily, weekly, quarterly, annual"],
		body: [
			"日报、周报、月报、季报、年报和年终总结由现有记录和固定模板生成，不调用模型、不消耗 token；Work agent 可以另写可选叙事版。外部 worker 不回报 token 时明确标注“未上报 / 不适用”。",
			"Daily, weekly, monthly, quarterly, annual, and year-end snapshots come from existing records and fixed templates with no model call and no token cost. A Work agent can write an optional narrative. External workers that do not report tokens are labeled “not reported / not applicable”.",
		],
	},
	{
		tag: ["趋势", "Trends"],
		title: ["Token、产出与吞吐", "Tokens, output, and throughput"],
		body: [
			"把 Token 周报和每人任务日报放在同一视图：完成数、交付节奏、成本趋势和异常波动一起看。",
			"Put the token weekly and per-person task daily in one view: completed work, delivery cadence, cost trend, and anomalies together.",
		],
	},
	{
		tag: ["技术底座", "Foundation"],
		title: ["按人 key、团队配额、虚拟 provider", "Per-person keys, team quotas, virtual provider"],
		body: [
			"企业 Hub 把一个或多个 provider 包装成一个 base URL；每个 key 绑定 principal、team/orgUnit、模型/媒体权限和配额，客户端不再保存服务商密钥。",
			"The hub packages one or more providers behind one base URL. Each key maps to a principal, team/orgUnit, model/media entitlement, and quota; clients do not store provider secrets.",
		],
	},
	{
		tag: ["权限分离", "Separated roles"],
		title: ["IT 管 key，领导看聚合", "IT owns keys; leaders read aggregates"],
		body: [
			"key 的创建、分配、轮换和撤销属于 IT/运维面；领导只接收 Hub 聚合后的 Work 报告，不接触 key 库存或原始 prompt/transcript。",
			"Key creation, assignment, rotation, and revocation belong to IT/operations. Leaders receive aggregated Work reports, never key inventory or raw prompts/transcripts.",
		],
	},
	{
		tag: ["隐私边界", "Privacy boundary"],
		title: ["personal 永不上报", "Personal never reports upward"],
		body: [
			"只有 Work 模式进入合作模式上报。personal 报告保持私有；即使 personal 通过网关获取 key，也只产生认证/用量元数据，不产生个人内容共享。",
			"Only Work mode enters cooperation reporting. Personal reports stay private; even when personal obtains a key through the gateway, only auth/usage metadata exists, not shared personal content.",
		],
	},
];

interface Phase {
	readonly label: Localized;
	readonly title: Localized;
	readonly body: Localized;
}

const PHASES: readonly Phase[] = [
	{
		label: ["阶段 1", "Phase 1"],
		title: ["小团队直连", "Small-team direct"],
		body: [
			"本地 TypeScript serve + SQLite。老板/负责人机器直接聚合 Work 报告，复用现有 auth broker/gateway 做快速鉴权；不需要 Hub、PostgreSQL 或 relay。",
			"Local TypeScript serve + SQLite. The owner's machine aggregates Work reports directly and reuses the existing auth broker/gateway for quick auth. No hub, PostgreSQL, or relay.",
		],
	},
	{
		label: ["阶段 2", "Phase 2"],
		title: ["企业内网 Hub", "Enterprise-internal hub"],
		body: [
			"独立可选的 Go 数据面 + PostgreSQL，面向多团队、多级汇报、复杂网关和并发流量；企业内部中转站，不是公网 relay。代码按 AGPL-3.0-only 发布，另提供商业授权选项。",
			"An optional Go data plane + PostgreSQL for multi-team, multi-level reporting, complex gateways, and concurrency. It is an enterprise-internal hub, not a public relay. The hub is AGPL-3.0-only with an optional commercial license.",
		],
	},
];

const SECURITY: readonly Localized[] = [
	[
		"服务商凭据只留在 auth broker/Hub；客户端只拿 Hub 签发的 scoped key。",
		"Provider credentials stay in the auth broker/hub; clients only receive hub-issued scoped keys.",
	],
	[
		"key 只存哈希/引用，创建时显示一次；轮换、撤销、归属变更全部审计。",
		"Keys are stored as hashes/references and revealed once; rotation, revocation, and ownership changes are audited.",
	],
	[
		"每个 key 只有一个 team 和一个 owner；历史用量按请求时归属，不因换团队被改写。",
		"Every key has one team and one owner; historical usage keeps its request-time attribution and is not rewritten by a team move.",
	],
	[
		"领导默认只看聚合、趋势和有界摘要；原始 prompt、transcript、个人凭据不可见。",
		"Leaders see aggregates, trends, and bounded summaries by default; raw prompts, transcripts, and personal credentials are not visible.",
	],
];

const CONTACT_URL = "https://github.com/Linxira/linxira-zeta/discussions";
const DOCS_ROUTE: PageRoute = "help";

export function BusinessPage({ onNavigate }: { readonly onNavigate?: (route: PageRoute) => void }) {
	const { locale } = useI18n();
	const l = (value: Localized) => (locale.startsWith("zh") ? value[0] : value[1]);
	return (
		<div className="business-page">
			<header className="business-hero">
				<p className="business-kicker">{l(KICKER)}</p>
				<h1>{l(TITLE)}</h1>
				<p className="business-subtitle">{l(SUBTITLE)}</p>
				<p className="business-note">{l(NOTE)}</p>
				<div className="business-actions">
					<a className="btn primary" href={CONTACT_URL} target="_blank" rel="noreferrer">
						{locale.startsWith("zh") ? "预约方案评估" : "Request an evaluation"}
					</a>
					{onNavigate ? (
						<button type="button" className="btn outline" onClick={() => onNavigate(DOCS_ROUTE)}>
							{locale.startsWith("zh") ? "查看帮助" : "View help"}
						</button>
					) : null}
				</div>
			</header>

			<section className="business-section">
				<div className="business-section-head">
					<p className="business-kicker">{locale.startsWith("zh") ? "能力" : "Capabilities"}</p>
					<h2>{locale.startsWith("zh") ? "一条闭环，不是六个工具" : "One loop, not six tools"}</h2>
				</div>
				<div className="business-grid">
					{PILLARS.map(pillar => (
						<article className="business-card" key={l(pillar.title)}>
							<p className="business-tag">{l(pillar.tag)}</p>
							<h3>{l(pillar.title)}</h3>
							<p>{l(pillar.body)}</p>
						</article>
					))}
				</div>
			</section>

			<section className="business-section">
				<div className="business-section-head">
					<p className="business-kicker">{locale.startsWith("zh") ? "部署" : "Deployment"}</p>
					<h2>{locale.startsWith("zh") ? "先直连，后中枢" : "Direct first, hub when needed"}</h2>
				</div>
				<div className="business-phases">
					{PHASES.map(phase => (
						<article className="business-phase" key={l(phase.title)}>
							<p className="business-tag">{l(phase.label)}</p>
							<h3>{l(phase.title)}</h3>
							<p>{l(phase.body)}</p>
						</article>
					))}
				</div>
			</section>

			<section className="business-section business-security">
				<div className="business-section-head">
					<p className="business-kicker">{locale.startsWith("zh") ? "安全边界" : "Security boundary"}</p>
					<h2>{locale.startsWith("zh") ? "能共享的是报告，不是所有人的工作现场" : "Share reports, not everyone's workspace"}</h2>
				</div>
				<ul className="business-list">
					{SECURITY.map(item => (
						<li key={l(item)}>{l(item)}</li>
					))}
				</ul>
			</section>

			<footer className="business-footer">
				<p>
					{locale.startsWith("zh")
						? "准备评估你的团队、网关和部署边界？"
						: "Ready to map your team, gateways, and deployment boundary?"}
				</p>
				<a href={CONTACT_URL} target="_blank" rel="noreferrer">
					{locale.startsWith("zh") ? "联系 Zeta 团队" : "Talk to the Zeta team"}
				</a>
			</footer>
		</div>
	);
}
