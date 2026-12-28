// Copyright 2026, Linxira OS contributors.
// SPDX-License-Identifier: Apache-2.0

package i18n

// Knowledge Base block keys. The view is a read-only client for the external
// Linxira Knowledge Base (LKB) HTTP API; English is the source of truth and
// zh-CN carries the same keys.
const (
	BlockKnowledgeBase Key = "block.knowledgebase"

	KnowledgeBaseTitle                Key = "knowledgebase.title"
	KnowledgeBaseSubtitle             Key = "knowledgebase.subtitle"
	KnowledgeBaseReadOnly             Key = "knowledgebase.readOnly"
	KnowledgeBaseReadOnlyHint         Key = "knowledgebase.readOnlyHint"
	KnowledgeBaseSpace                Key = "knowledgebase.space"
	KnowledgeBaseLanguage             Key = "knowledgebase.language"
	KnowledgeBaseLangZh               Key = "knowledgebase.langZh"
	KnowledgeBaseLangEn               Key = "knowledgebase.langEn"
	KnowledgeBaseQueryLabel           Key = "knowledgebase.queryLabel"
	KnowledgeBaseQueryPlaceholder     Key = "knowledgebase.queryPlaceholder"
	KnowledgeBaseSearch               Key = "knowledgebase.search"
	KnowledgeBaseAnswer               Key = "knowledgebase.answer"
	KnowledgeBasePages                Key = "knowledgebase.pages"
	KnowledgeBasePagesLoading         Key = "knowledgebase.pagesLoading"
	KnowledgeBasePagesEmpty           Key = "knowledgebase.pagesEmpty"
	KnowledgeBaseLoadMore             Key = "knowledgebase.loadMore"
	KnowledgeBaseRefresh              Key = "knowledgebase.refresh"
	KnowledgeBaseRetry                Key = "knowledgebase.retry"
	KnowledgeBaseBack                 Key = "knowledgebase.back"
	KnowledgeBaseSearching            Key = "knowledgebase.searching"
	KnowledgeBaseConnecting           Key = "knowledgebase.connecting"
	KnowledgeBaseReadingPage          Key = "knowledgebase.readingPage"
	KnowledgeBaseEmptyTitle           Key = "knowledgebase.emptyTitle"
	KnowledgeBaseEmptyHint            Key = "knowledgebase.emptyHint"
	KnowledgeBaseNoResults            Key = "knowledgebase.noResults"
	KnowledgeBaseNoAnswer             Key = "knowledgebase.noAnswer"
	KnowledgeBaseResultsCountFormat   Key = "knowledgebase.resultsCountFormat"
	KnowledgeBaseAnswerSection        Key = "knowledgebase.answerSection"
	KnowledgeBaseCitations            Key = "knowledgebase.citations"
	KnowledgeBaseNoCitations          Key = "knowledgebase.noCitations"
	KnowledgeBaseDegraded             Key = "knowledgebase.degraded"
	KnowledgeBaseConfidenceFormat     Key = "knowledgebase.confidenceFormat"
	KnowledgeBaseKnowledgeAsOfFormat  Key = "knowledgebase.knowledgeAsOfFormat"
	KnowledgeBaseNotAvailable         Key = "knowledgebase.notAvailable"
	KnowledgeBaseUnknown              Key = "knowledgebase.unknown"
	KnowledgeBaseModeFormat           Key = "knowledgebase.modeFormat"
	KnowledgeBaseAnswerModeFormat     Key = "knowledgebase.answerModeFormat"
	KnowledgeBaseRetrievalModeFormat  Key = "knowledgebase.retrievalModeFormat"
	KnowledgeBaseRewrittenQueryFmt    Key = "knowledgebase.rewrittenQueryFormat"
	KnowledgeBasePageMetaFormat       Key = "knowledgebase.pageMetaFormat"
	KnowledgeBasePageAuthorFormat     Key = "knowledgebase.pageAuthorFormat"
	KnowledgeBasePageUpdatedFormat    Key = "knowledgebase.pageUpdatedFormat"
	KnowledgeBasePageEmpty            Key = "knowledgebase.pageEmpty"
	KnowledgeBaseRequestIDFormat      Key = "knowledgebase.requestIDFormat"
	KnowledgeBaseErrorTitle           Key = "knowledgebase.errorTitle"
	KnowledgeBaseSetupTitle           Key = "knowledgebase.setupTitle"
	KnowledgeBaseSetupHintFormat      Key = "knowledgebase.setupHintFormat"
	KnowledgeBaseConfigURL            Key = "knowledgebase.configURL"
	KnowledgeBaseInvalidArgument      Key = "knowledgebase.invalidArgument"
	KnowledgeBaseAuthTitle            Key = "knowledgebase.authTitle"
	KnowledgeBaseAuthHint             Key = "knowledgebase.authHint"
	KnowledgeBaseForbiddenTitle       Key = "knowledgebase.forbiddenTitle"
	KnowledgeBaseForbiddenHint        Key = "knowledgebase.forbiddenHint"
	KnowledgeBaseConflictTitle        Key = "knowledgebase.conflictTitle"
	KnowledgeBaseConflictHint         Key = "knowledgebase.conflictHint"
	KnowledgeBaseRateLimitTitle       Key = "knowledgebase.rateLimitTitle"
	KnowledgeBaseRateLimitFormat      Key = "knowledgebase.rateLimitFormat"
	KnowledgeBaseRetryAfterFormat     Key = "knowledgebase.retryAfterFormat"
	KnowledgeBaseTimeoutTitle         Key = "knowledgebase.timeoutTitle"
	KnowledgeBaseTimeoutHint          Key = "knowledgebase.timeoutHint"
	KnowledgeBaseNetworkTitle         Key = "knowledgebase.networkTitle"
	KnowledgeBaseNetworkFormat        Key = "knowledgebase.networkFormat"
	KnowledgeBaseServerTitle          Key = "knowledgebase.serverTitle"
	KnowledgeBaseServerFormat         Key = "knowledgebase.serverFormat"
	KnowledgeBaseHTTPFormat           Key = "knowledgebase.httpFormat"
	KnowledgeBaseNotFoundTitle        Key = "knowledgebase.notFoundTitle"
	KnowledgeBaseNotFoundHint         Key = "knowledgebase.notFoundHint"
	KnowledgeBaseInvalidResponseTitle Key = "knowledgebase.invalidResponseTitle"
	KnowledgeBaseInvalidResponseHint  Key = "knowledgebase.invalidResponseHint"
	KnowledgeBaseTooLargeTitle        Key = "knowledgebase.tooLargeTitle"
	KnowledgeBaseTooLargeHint         Key = "knowledgebase.tooLargeHint"
	KnowledgeBaseCapabilityTitle      Key = "knowledgebase.capabilityTitle"
	KnowledgeBaseCapabilityFormat     Key = "knowledgebase.capabilityFormat"
	KnowledgeBaseNoSpacesTitle        Key = "knowledgebase.noSpacesTitle"
	KnowledgeBaseNoSpacesHint         Key = "knowledgebase.noSpacesHint"
	KnowledgeBaseQueryEmpty           Key = "knowledgebase.queryEmpty"
	KnowledgeBaseQueryTooLarge        Key = "knowledgebase.queryTooLarge"
	KnowledgeBaseNotWiki              Key = "knowledgebase.notWiki"
)

func init() {
	register := func(locale string, entries map[Key]string) {
		if catalog[locale] == nil {
			catalog[locale] = map[Key]string{}
		}
		for key, text := range entries {
			catalog[locale][key] = text
		}
	}
	register(LocaleEnglish, map[Key]string{
		BlockKnowledgeBase: "Knowledge Base",

		KnowledgeBaseTitle:                "Knowledge Base",
		KnowledgeBaseSubtitle:             "Read-only client for Linxira Knowledge Base (LKB)",
		KnowledgeBaseReadOnly:             "Read-only",
		KnowledgeBaseReadOnlyHint:         "Search, answer and page reads only · no writes",
		KnowledgeBaseSpace:                "Space",
		KnowledgeBaseLanguage:             "Language",
		KnowledgeBaseLangZh:               "中文",
		KnowledgeBaseLangEn:               "English",
		KnowledgeBaseQueryLabel:           "Question",
		KnowledgeBaseQueryPlaceholder:     "Ask the knowledge base…",
		KnowledgeBaseSearch:               "Search",
		KnowledgeBaseAnswer:               "Answer",
		KnowledgeBasePages:                "Pages",
		KnowledgeBasePagesLoading:         "Loading pages…",
		KnowledgeBasePagesEmpty:           "No pages in this space and language.",
		KnowledgeBaseLoadMore:             "Load more",
		KnowledgeBaseRefresh:              "Refresh",
		KnowledgeBaseRetry:                "Retry",
		KnowledgeBaseBack:                 "Back to results",
		KnowledgeBaseSearching:            "Querying LKB…",
		KnowledgeBaseConnecting:           "Connecting to LKB…",
		KnowledgeBaseReadingPage:          "Reading page…",
		KnowledgeBaseEmptyTitle:           "Search the knowledge base",
		KnowledgeBaseEmptyHint:            "Run a search or an answer, or open a page from the list.",
		KnowledgeBaseNoResults:            "No results.",
		KnowledgeBaseNoAnswer:             "LKB returned no answer text.",
		KnowledgeBaseResultsCountFormat:   "Results: %d",
		KnowledgeBaseAnswerSection:        "Answer",
		KnowledgeBaseCitations:            "Citations",
		KnowledgeBaseNoCitations:          "No citations returned.",
		KnowledgeBaseDegraded:             "Degraded",
		KnowledgeBaseConfidenceFormat:     "Confidence: %s · %.2f",
		KnowledgeBaseKnowledgeAsOfFormat:  "Knowledge as of: %s",
		KnowledgeBaseNotAvailable:         "not available",
		KnowledgeBaseUnknown:              "unknown",
		KnowledgeBaseModeFormat:           "Mode: %s",
		KnowledgeBaseAnswerModeFormat:     "Answer mode: %s",
		KnowledgeBaseRetrievalModeFormat:  "Retrieval: %s → %s",
		KnowledgeBaseRewrittenQueryFmt:    "Rewritten query: %s",
		KnowledgeBasePageMetaFormat:       "%s/%s/%s · v%d",
		KnowledgeBasePageAuthorFormat:     "Author: %s",
		KnowledgeBasePageUpdatedFormat:    "Updated: %s",
		KnowledgeBasePageEmpty:            "This page has no Markdown content.",
		KnowledgeBaseRequestIDFormat:      "Request ID: %s",
		KnowledgeBaseErrorTitle:           "Knowledge Base error",
		KnowledgeBaseSetupTitle:           "Knowledge Base setup",
		KnowledgeBaseSetupHintFormat:      "Endpoint: %s. Start `lkb serve` (default http://127.0.0.1:7331) or set LKB_URL. Set LKB_TOKEN (or LKB_API_TOKEN) for authenticated deployments; tokens are sent only as a Bearer header and are never stored.",
		KnowledgeBaseConfigURL:            "LKB_URL is not a valid http(s) URL.",
		KnowledgeBaseInvalidArgument:      "The request contains an invalid space, language or page identifier.",
		KnowledgeBaseAuthTitle:            "Authentication required",
		KnowledgeBaseAuthHint:             "Check that LKB_TOKEN or LKB_API_TOKEN is a valid read-scope Bearer token. Zeta does not retry with wider scope or anonymous access.",
		KnowledgeBaseForbiddenTitle:       "Access denied",
		KnowledgeBaseForbiddenHint:        "The LKB principal cannot read this space or page. Check the token read scope and space role; Zeta does not retry with wider permissions.",
		KnowledgeBaseConflictTitle:        "Request conflict",
		KnowledgeBaseConflictHint:         "LKB reported a conflict and stopped the request. Nothing was written; check the server state and retry.",
		KnowledgeBaseRateLimitTitle:       "Rate limited",
		KnowledgeBaseRateLimitFormat:      "LKB rate limited the request%s. Wait before trying again.",
		KnowledgeBaseRetryAfterFormat:     " (retry after %s)",
		KnowledgeBaseTimeoutTitle:         "LKB request timed out",
		KnowledgeBaseTimeoutHint:          "The request was stopped after the client timeout. Check that the LKB server is responsive, then retry.",
		KnowledgeBaseNetworkTitle:         "LKB is unreachable",
		KnowledgeBaseNetworkFormat:        "Cannot reach LKB at %s: %s",
		KnowledgeBaseServerTitle:          "LKB server error",
		KnowledgeBaseServerFormat:         "LKB returned HTTP %d: %s",
		KnowledgeBaseHTTPFormat:           "LKB returned HTTP %d: %s",
		KnowledgeBaseNotFoundTitle:        "Page not found",
		KnowledgeBaseNotFoundHint:         "The page was not found or is not visible to this LKB principal.",
		KnowledgeBaseInvalidResponseTitle: "Unexpected LKB response",
		KnowledgeBaseInvalidResponseHint:  "The server response did not match the LKB /api/v1 contract. Check that LKB_URL points to a Linxira Knowledge Base server.",
		KnowledgeBaseTooLargeTitle:        "LKB response too large",
		KnowledgeBaseTooLargeHint:         "The response exceeded the 4 MiB client limit and was discarded to keep the view bounded.",
		KnowledgeBaseCapabilityTitle:      "LKB read endpoints unavailable",
		KnowledgeBaseCapabilityFormat:     "LKB at %s does not advertise these required read endpoints: %s",
		KnowledgeBaseNoSpacesTitle:        "No readable LKB spaces",
		KnowledgeBaseNoSpacesHint:         "LKB returned no spaces for this principal. Check the token read scope and space membership.",
		KnowledgeBaseQueryEmpty:           "Enter a question to search.",
		KnowledgeBaseQueryTooLarge:        "The query is too long (8192 character limit).",
		KnowledgeBaseNotWiki:              "This result is not a wiki page and cannot be opened in the reader.",
	})
	register(LocaleChinese, map[Key]string{
		BlockKnowledgeBase: "知识库",

		KnowledgeBaseTitle:                "知识库",
		KnowledgeBaseSubtitle:             "Linxira 知识库（LKB）只读客户端",
		KnowledgeBaseReadOnly:             "只读",
		KnowledgeBaseReadOnlyHint:         "仅搜索、回答与页面读取 · 不写入",
		KnowledgeBaseSpace:                "空间",
		KnowledgeBaseLanguage:             "语言",
		KnowledgeBaseLangZh:               "中文",
		KnowledgeBaseLangEn:               "English",
		KnowledgeBaseQueryLabel:           "问题",
		KnowledgeBaseQueryPlaceholder:     "向知识库提问…",
		KnowledgeBaseSearch:               "搜索",
		KnowledgeBaseAnswer:               "回答",
		KnowledgeBasePages:                "页面",
		KnowledgeBasePagesLoading:         "正在加载页面…",
		KnowledgeBasePagesEmpty:           "此空间和语言下没有页面。",
		KnowledgeBaseLoadMore:             "加载更多",
		KnowledgeBaseRefresh:              "刷新",
		KnowledgeBaseRetry:                "重试",
		KnowledgeBaseBack:                 "返回结果",
		KnowledgeBaseSearching:            "正在查询 LKB…",
		KnowledgeBaseConnecting:           "正在连接 LKB…",
		KnowledgeBaseReadingPage:          "正在读取页面…",
		KnowledgeBaseEmptyTitle:           "搜索知识库",
		KnowledgeBaseEmptyHint:            "运行搜索或回答，或从列表打开页面。",
		KnowledgeBaseNoResults:            "没有结果。",
		KnowledgeBaseNoAnswer:             "LKB 未返回回答内容。",
		KnowledgeBaseResultsCountFormat:   "结果：%d",
		KnowledgeBaseAnswerSection:        "回答",
		KnowledgeBaseCitations:            "引用",
		KnowledgeBaseNoCitations:          "未返回引用。",
		KnowledgeBaseDegraded:             "降级",
		KnowledgeBaseConfidenceFormat:     "置信度：%s · %.2f",
		KnowledgeBaseKnowledgeAsOfFormat:  "知识截至：%s",
		KnowledgeBaseNotAvailable:         "不可用",
		KnowledgeBaseUnknown:              "未知",
		KnowledgeBaseModeFormat:           "模式：%s",
		KnowledgeBaseAnswerModeFormat:     "回答模式：%s",
		KnowledgeBaseRetrievalModeFormat:  "检索：%s → %s",
		KnowledgeBaseRewrittenQueryFmt:    "重写问题：%s",
		KnowledgeBasePageMetaFormat:       "%s/%s/%s · 版本 %d",
		KnowledgeBasePageAuthorFormat:     "作者：%s",
		KnowledgeBasePageUpdatedFormat:    "更新于：%s",
		KnowledgeBasePageEmpty:            "此页面没有 Markdown 内容。",
		KnowledgeBaseRequestIDFormat:      "请求 ID：%s",
		KnowledgeBaseErrorTitle:           "知识库错误",
		KnowledgeBaseSetupTitle:           "知识库配置",
		KnowledgeBaseSetupHintFormat:      "端点：%s。请启动 `lkb serve`（默认 http://127.0.0.1:7331）或设置 LKB_URL。需要认证的部署请设置 LKB_TOKEN（或 LKB_API_TOKEN）；令牌仅作为 Bearer 请求头发送，不会被保存。",
		KnowledgeBaseConfigURL:            "LKB_URL 不是有效的 http(s) URL。",
		KnowledgeBaseInvalidArgument:      "请求包含无效的空间、语言或页面标识。",
		KnowledgeBaseAuthTitle:            "需要认证",
		KnowledgeBaseAuthHint:             "请确认 LKB_TOKEN 或 LKB_API_TOKEN 是有效的只读 Bearer 令牌。Zeta 不会以更宽权限或匿名方式重试。",
		KnowledgeBaseForbiddenTitle:       "访问被拒绝",
		KnowledgeBaseForbiddenHint:        "该 LKB 主体无法读取此空间或页面。请检查令牌的只读权限范围和空间角色；Zeta 不会以更宽权限重试。",
		KnowledgeBaseConflictTitle:        "请求冲突",
		KnowledgeBaseConflictHint:         "LKB 报告冲突并停止了请求。未写入任何内容；请检查服务端状态后重试。",
		KnowledgeBaseRateLimitTitle:       "触发限流",
		KnowledgeBaseRateLimitFormat:      "LKB 对此请求限流%s。请稍后再试。",
		KnowledgeBaseRetryAfterFormat:     "（%s 后重试）",
		KnowledgeBaseTimeoutTitle:         "LKB 请求超时",
		KnowledgeBaseTimeoutHint:          "请求在客户端超时后停止。请确认 LKB 服务正常后重试。",
		KnowledgeBaseNetworkTitle:         "无法连接 LKB",
		KnowledgeBaseNetworkFormat:        "无法连接位于 %s 的 LKB：%s",
		KnowledgeBaseServerTitle:          "LKB 服务端错误",
		KnowledgeBaseServerFormat:         "LKB 返回 HTTP %d：%s",
		KnowledgeBaseHTTPFormat:           "LKB 返回 HTTP %d：%s",
		KnowledgeBaseNotFoundTitle:        "页面不存在",
		KnowledgeBaseNotFoundHint:         "未找到该页面，或此 LKB 主体无权查看。",
		KnowledgeBaseInvalidResponseTitle: "意外的 LKB 响应",
		KnowledgeBaseInvalidResponseHint:  "服务端响应不符合 LKB /api/v1 契约。请确认 LKB_URL 指向 Linxira 知识库服务。",
		KnowledgeBaseTooLargeTitle:        "LKB 响应过大",
		KnowledgeBaseTooLargeHint:         "响应超过 4 MiB 客户端上限，已丢弃以保持视图有界。",
		KnowledgeBaseCapabilityTitle:      "LKB 读取端点不可用",
		KnowledgeBaseCapabilityFormat:     "位于 %s 的 LKB 未声明所需的读取端点：%s",
		KnowledgeBaseNoSpacesTitle:        "没有可读的 LKB 空间",
		KnowledgeBaseNoSpacesHint:         "LKB 未返回此主体可访问的空间。请检查令牌的只读权限范围和空间成员关系。",
		KnowledgeBaseQueryEmpty:           "请输入要搜索的问题。",
		KnowledgeBaseQueryTooLarge:        "问题过长（上限 8192 个字符）。",
		KnowledgeBaseNotWiki:              "此结果不是维基页面，无法在阅读器中打开。",
	})
}
