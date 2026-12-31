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

const KICKER: Localized = ["企业方案 · 1.6.0 预览", "Enterprise · 1.6.0 preview"];
const TITLE: Localized = ["Zeta 商业解决方案", "Zeta for business"];
const SUBTITLE: Localized = [
	"一个私有的企业 AI 控制面：统一模型入口、按人分 key、团队配额、Work 报告和领导聚合。",
	"A private AI control plane for teams: one model endpoint, per-person keys, team quotas, Work reports, and leader aggregates.",
];
const NOTE: Localized = [
	"本地/局域网 serve 已在 1.5 线可用；企业内网 Hub、PostgreSQL 和集中 key 分发属于 1.6.0 规划，当前页面不声称已上线。",
	"The local/LAN serve is available on the 1.5 line. The enterprise-internal hub, PostgreSQL, and centralized key distribution are planned for 1.6.0; this page does not claim they are live.",
];

interface Pillar {
	readonly title: Localized;
	readonly body: Localized;
	readonly tag: Localized;
}

const PILLARS: readonly Pillar[] = [
	{
		tag: ["统一入口", "One endpoint"],
		title: ["虚拟本地 provider", "Virtual local provider"],
		body: [
			"企业 Hub 把一个或多个 provider 包装成一个 base URL。客户端只配置 Hub 地址和自己的 key，不再各自保存服务商密钥。",
			"The hub packages one or more providers behind one base URL. Clients configure the hub and their own key, not a pile of provider secrets.",
		],
	},
	{
		tag: ["按人归属", "Per person"],
		title: ["每人一把 scoped key", "A scoped key per person"],
		body: [
			"key 绑定 principal、team/orgUnit、模型/媒体权限和配额；请求按 key 归属，团队和顶层可逐级聚合用量。",
			"Each key maps to a principal, team/orgUnit, model/media entitlement, and quota. Requests attribute to the key and roll up by team and org.",
		],
	},
	{
		tag: ["团队自治", "Team autonomy"],
		title: ["在父级上限内自行配置", "Configure within the parent cap"],
		body: [
			"顶层/一级管理员分配团队 scope；团队管理员在模型、媒体和配额上限内签发成员 key，不能越权或把 key 挂到别的团队。",
			"Top-level admins assign a team scope. Team admins issue member keys inside the model, media, and quota cap; they cannot widen it or attach a key to another team.",
		],
	},
	{
		tag: ["Work 报告", "Work reports"],
		title: ["模板快照 + 可选 agent 叙事", "Template snapshots + optional agent narrative"],
		body: [
			"日报、周报、月报、季报、年报和年终总结由现有记录和模板生成，不调用模型、不消耗 token；default workspace 的 Work agent 可另写叙事版。",
			"Daily, weekly, monthly, quarterly, annual, and year-end snapshots come from existing records and templates with no model call and no token cost. A Work agent in the default workspace can write an optional narrative.",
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
			"独立可选的 Go 数据面 + PostgreSQL，面向多团队、多级汇报、复杂网关和并发流量；企业内部中转站，不是公网 relay。",
			"An optional Go data plane + PostgreSQL for multi-team, multi-level reporting, complex gateways, and concurrency. It is an enterprise-internal hub, not a public relay.",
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

const CONTACT_URL = "https://github.com/Linxira-OS/linxira-zeta/discussions";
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
