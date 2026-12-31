/**
 * `/learn` teaching-deck copy.
 *
 * Kept as its own catalogue slice so the 12 cards' long bodies and demo
 * snapshots do not bloat the general `en.ts` / `zh.ts` files. Both catalogues
 * are spread into the flat `Messages` object, so every field is still reached
 * through `M` and the completeness test sees it.
 *
 * Placeholder multisets must match between languages: `{action:…}` names are
 * resolved through the live keymap at render time, `{tap:…}` through the
 * symbol preset. Demo fields marked language-neutral in `messages.test.ts` are
 * terminal snapshots of code or schema tokens and stay identical on purpose.
 */

export interface TeachingMessages {
	// Command and first-run offer
	readonly cmdLearn: string;
	readonly composerLearnHint: string;

	// Deck chrome
	readonly learnTitle: string;
	readonly learnSubtitle: string;
	readonly learnReadyFmt: string;
	readonly learnChapterGetGoing: string;
	readonly learnChapterDoWork: string;
	readonly learnChapterKeepControl: string;
	readonly learnChapterGoFurther: string;
	readonly learnStatusDone: string;
	readonly learnStatusSeen: string;
	readonly learnStatusReady: string;
	readonly learnStatusLocked: string;
	readonly learnRecommended: string;
	readonly learnIndexFooter: string;
	readonly learnCardHeaderFmt: string;
	readonly learnCardFooter: string;
	readonly learnDemoHead: string;
	readonly learnBefore: string;
	readonly learnAfter: string;
	readonly learnActionsTitle: string;
	readonly learnActionsFooter: string;
	readonly learnConfirmFooter: string;
	readonly learnActionShowExact: string;
	readonly learnActionShowExactCalls: string;
	readonly learnActionHideExact: string;
	readonly learnActionHideExactCalls: string;
	readonly learnActionMarkDone: string;
	readonly learnActionBack: string;
	readonly learnActionResetDemo: string;

	// Card actions
	readonly learnActionFocusComposer: string;
	readonly learnActionTryAt: string;
	readonly learnActionPrefillHelp: string;
	readonly learnActionCycleEffort: string;
	readonly learnActionPrefillModel: string;
	readonly learnActionTryRead: string;
	readonly learnActionTryEdit: string;
	readonly learnActionTryShell: string;
	readonly learnActionTryPython: string;
	readonly learnActionTryPlan: string;
	readonly learnActionOpenPlanReview: string;
	readonly learnActionTryTodo: string;
	readonly learnActionOpenTodo: string;
	readonly learnActionOpenBoardPage: string;
	readonly learnActionTryBoardCard: string;
	readonly learnActionTryResume: string;
	readonly learnActionTryBtw: string;
	readonly learnActionOpenHistory: string;
	readonly learnActionOpenAgentHub: string;
	readonly learnActionTrySubagent: string;
	readonly learnActionTryUsage: string;
	readonly learnActionTryShake: string;

	// Prerequisites, status chips and failure notes
	readonly learnNoModel: string;
	readonly learnNoReadTool: string;
	readonly learnNoEditTool: string;
	readonly learnNoBashTool: string;
	readonly learnPythonUnavailable: string;
	readonly learnPlanAlreadyActive: string;
	readonly learnNeedsIdleMode: string;
	readonly learnPlanNotActive: string;
	readonly learnNeedsTodosEnabled: string;
	readonly learnNeedsBoardTool: string;
	readonly learnBoardToolReason: string;
	readonly learnNeedsTaskTool: string;
	readonly learnNeedsMessage: string;
	readonly learnNeedsToolOutput: string;
	readonly learnNoSessionFile: string;
	readonly learnNoWorkspaceFiles: string;
	readonly learnDemoUnavailable: string;
	readonly learnDemoEdited: string;
	readonly learnDemoResetConfirm: string;
	readonly learnDemoResetDone: string;
	readonly learnSafeModeNote: string;
	readonly learnFixtureError: string;
	readonly learnNoReasoning: string;
	readonly learnBoardWriteWarningFmt: string;
	readonly learnAgentTokenWarning: string;

	// Command notices and draft-replace confirmation
	readonly learnAttachNotice: string;
	readonly learnStreamingNotice: string;
	readonly learnDialogNotice: string;
	readonly learnNarrowNotice: string;
	readonly learnUnknownCardFmt: string;
	readonly learnHeadlessHint: string;
	readonly learnReplaceTitle: string;
	readonly learnReplaceBody: string;
	readonly learnReplaceConfirm: string;
	readonly learnKeepDraft: string;
	readonly learnKeepDemo: string;

	// Card titles
	readonly learnCardStartTitle: string;
	readonly learnCardComposerTitle: string;
	readonly learnCardModelTitle: string;
	readonly learnCardToolsTitle: string;
	readonly learnCardEditsTitle: string;
	readonly learnCardShellTitle: string;
	readonly learnCardPlanTitle: string;
	readonly learnCardTodoTitle: string;
	readonly learnCardBoardTitle: string;
	readonly learnCardSessionsTitle: string;
	readonly learnCardAgentsTitle: string;
	readonly learnCardUsageTitle: string;

	// Card bodies
	readonly learnCardStartBody: string;
	readonly learnCardComposerBody: string;
	readonly learnCardModelBody: string;
	readonly learnCardModelBodyNoReasoning: string;
	readonly learnCardToolsBody: string;
	readonly learnCardEditsBody: string;
	readonly learnCardShellBody: string;
	readonly learnCardShellBodyNoPython: string;
	readonly learnCardPlanBody: string;
	readonly learnCardTodoBody: string;
	readonly learnCardBoardBody: string;
	readonly learnCardSessionsBody: string;
	readonly learnCardAgentsBody: string;
	readonly learnCardUsageBody: string;

	// Demos
	readonly learnCardStartDemoBefore: string;
	readonly learnCardStartDemoAfter: string;
	readonly learnCardComposerDemoBefore: string;
	readonly learnCardComposerDemoAfter: string;
	readonly learnCardModelDemoBefore: string;
	readonly learnCardModelDemoAfter: string;
	readonly learnCardToolsDemoBefore: string;
	readonly learnCardToolsDemoAfter: string;
	readonly learnCardEditsDemoBefore: string;
	readonly learnCardEditsDemoAfter: string;
	readonly learnCardShellDemo: string;
	readonly learnCardPlanDemo: string;
	readonly learnCardTodoDemo: string;
	readonly learnCardBoardDemo: string;
	readonly learnCardSessionsDemo: string;
	readonly learnCardAgentsDemoBefore: string;
	readonly learnCardAgentsDemoAfter: string;
	readonly learnCardUsageDemoBefore: string;
	readonly learnCardUsageDemoAfter: string;
}

export const teachingEn = {
	cmdLearn: "Take a short interactive tour of Zeta",
	composerLearnHint: "commands · /learn takes the tour",

	learnTitle: "Learn Zeta",
	learnSubtitle: "Twelve short cards. Nothing here runs until you send it.",
	learnReadyFmt: "%s of %s ready",
	learnChapterGetGoing: "A · Get going",
	learnChapterDoWork: "B · Do the work",
	learnChapterKeepControl: "C · Keep control",
	learnChapterGoFurther: "D · Go further",
	learnStatusDone: "done",
	learnStatusSeen: "seen",
	learnStatusReady: "ready",
	learnStatusLocked: "locked",
	learnRecommended: "recommended",
	learnIndexFooter: "↑↓ choose · Enter open · Esc close",
	learnCardHeaderFmt: "Learn Zeta · %s/%s · %s",
	learnCardFooter: "Enter actions · PgUp/PgDn cards · Esc back",
	learnDemoHead: "Demo · synthetic files",
	learnBefore: "Before",
	learnAfter: "After",
	learnActionsTitle: "Card actions",
	learnActionsFooter: "↑↓ choose · Enter select · Esc back",
	learnConfirmFooter: "↑↓ choose · Enter confirm · Esc cancel",
	learnActionShowExact: "Show exact call",
	learnActionShowExactCalls: "Show exact calls",
	learnActionHideExact: "Hide exact call",
	learnActionHideExactCalls: "Hide exact calls",
	learnActionMarkDone: "Mark done",
	learnActionBack: "Back to cards",
	learnActionResetDemo: "Reset demo",

	learnActionFocusComposer: "Focus the composer",
	learnActionTryAt: "Try @",
	learnActionPrefillHelp: "Prefill /help",
	learnActionCycleEffort: "Cycle effort",
	learnActionPrefillModel: "Prefill /model",
	learnActionTryRead: "Try a read",
	learnActionTryEdit: "Try an edit",
	learnActionTryShell: "Try a shell command",
	learnActionTryPython: "Try Python",
	learnActionTryPlan: "Try a plan",
	learnActionOpenPlanReview: "Open /plan-review",
	learnActionTryTodo: "Try a todo",
	learnActionOpenTodo: "Open /todo",
	learnActionOpenBoardPage: "Open /pages board",
	learnActionTryBoardCard: "Try a board card",
	learnActionTryResume: "Try /resume",
	learnActionTryBtw: "Try /btw",
	learnActionOpenHistory: "Open /history",
	learnActionOpenAgentHub: "Open the Agent Hub",
	learnActionTrySubagent: "Try a subagent",
	learnActionTryUsage: "Try /usage",
	learnActionTryShake: "Try /shake",

	learnNoModel: "Needs a model",
	learnNoReadTool: "Needs the read tool",
	learnNoEditTool: "Needs the edit tool",
	learnNoBashTool: "Needs the bash tool",
	learnPythonUnavailable: "Python is unavailable",
	learnPlanAlreadyActive: "Plan is already active",
	learnNeedsIdleMode: "Needs an idle mode",
	learnPlanNotActive: "Plan is not active",
	learnNeedsTodosEnabled: "Needs todos enabled",
	learnNeedsBoardTool: "Needs the board tool",
	learnBoardToolReason: "Team mode or board.enabled=true enables it.",
	learnNeedsTaskTool: "Needs the task tool",
	learnNeedsMessage: "Needs at least one message",
	learnNeedsToolOutput: "Needs tool output",
	learnNoSessionFile: "This session saves after its first message",
	learnNoWorkspaceFiles: "No workspace files yet",
	learnDemoUnavailable: "Demo files unavailable",
	learnDemoEdited: "Demo files were edited",
	learnDemoResetConfirm: "Reset them to the shipped examples?",
	learnDemoResetDone: "Demo files reset.",
	learnSafeModeNote: "Safe mode: tool actions are off; cards are static.",
	learnFixtureError:
		"Demo files could not be created in local://learn/demo; the cards still show their built-in examples.",
	learnNoReasoning: "This model has no reasoning levels",
	learnBoardWriteWarningFmt: "This writes to %s/.zeta/board/.",
	learnAgentTokenWarning: "This starts a subagent and uses tokens.",

	learnAttachNotice:
		"Teaching cards run in a local TUI session. This session is attached to a backend, so /help is the map here; run zeta or a local zetacode for the tour.",
	learnStreamingNotice: "Finish or interrupt the current turn before opening Learn Zeta.",
	learnDialogNotice: "Close the open dialog, approval, or question before opening Learn Zeta.",
	learnNarrowNotice:
		"The terminal is too small for the card deck. Widen it to at least 54 columns and 12 rows, or use /help.",
	learnUnknownCardFmt: 'Unknown card "%s". Available: %s.',
	learnHeadlessHint: "Open a TUI to take the interactive tour.",
	learnReplaceTitle: "Replace your draft?",
	learnReplaceBody: "The tour will fill the composer with a demo prompt. Your current draft will be lost.",
	learnReplaceConfirm: "Replace",
	learnKeepDraft: "Keep draft",
	learnKeepDemo: "Keep demo",

	learnCardStartTitle: "Start here",
	learnCardComposerTitle: "The composer is the command line",
	learnCardModelTitle: "Pick the right brain",
	learnCardToolsTitle: "Read the tool cards",
	learnCardEditsTitle: "Change one line",
	learnCardShellTitle: "Shell & Python",
	learnCardPlanTitle: "Plan before you build",
	learnCardTodoTitle: "Todos the agent keeps",
	learnCardBoardTitle: "Your board",
	learnCardSessionsTitle: "Sessions are a tree",
	learnCardAgentsTitle: "Send work to subagents",
	learnCardUsageTitle: "Context, cost, compaction",

	learnCardStartBody:
		"Zeta works in the folder shown at the bottom of the screen. It can read files, run commands, and edit the project, but only after you send a message.\n\nWrite what you want and press {action:tui.input.submit}. {action:tui.input.newLine} adds a line instead of sending.",
	learnCardComposerBody:
		"`@` picks a workspace file. `#` opens quick actions for the current line. `/` opens every command.\n\n`/help` shows the starter card; `/hotkeys` shows every shortcut. `Tab` completes, and {action:app.history.search} searches your prompt history.",
	learnCardModelBody:
		"{action:app.model.cycleForward} cycles models; {action:app.model.selectTemporary} picks one for this session; `/model` manages roles.\n\n{action:app.thinking.cycle} cycles reasoning effort. {action:app.thinking.toggle} shows or hides thinking.",
	learnCardModelBodyNoReasoning:
		"{action:app.model.cycleForward} cycles models; {action:app.model.selectTemporary} picks one for this session; `/model` manages roles.\n\nThis model has no reasoning levels; the model shortcuts still work.",
	learnCardToolsBody:
		"Every tool call is a card: what ran, where, and what came back. {action:app.tools.expand} opens or closes the details; {action:app.tools.toggleVisibility} cycles detailed → concise → hidden.\n\nApproval mode is a setting. YOLO is the default; `/settings` → Tools can ask before writes or every call.",
	learnCardEditsBody:
		"Edits show a before/after diff. Wrong change? {action:app.interrupt} stops the turn; `/rewind` picks an earlier message and continues in a new session, leaving this one untouched.\n\nWhen the diff is right, `/review` checks it and `/commit` writes the commit.",
	learnCardShellBody:
		"Start a prompt with `!` to run a shell command. `!!` runs it without adding the output to context.\n\n`$` runs Python the same way; `$$` keeps the output out of context. Use the double forms for noisy commands you only need to glance at.",
	learnCardShellBodyNoPython:
		"Start a prompt with `!` to run a shell command. `!!` runs it without adding the output to context.\n\nPython is unavailable in this session; the shell half still works.",
	learnCardPlanBody:
		"`/plan <task>` keeps Zeta read-only while it writes a plan. Approve it to start Goal, or refine it.\n\n`/plan-ultra` scouts more before planning. `/goal <objective>` sets a standing goal without a plan.",
	learnCardTodoBody:
		"For work with several steps, Zeta can keep a todo list. The HUD keeps one task active; `/todo` opens phases and the full list.\n\nTodos belong to the agent and this session. They are not board cards.",
	learnCardBoardBody:
		"The board is yours: one Markdown card per file under `.zeta/board/`. Zeta reads it with the `board` tool; you can edit the files or open `/pages board`.\n\nAgent todos and board cards are separate. Move a card when the work is done.",
	learnCardSessionsBody:
		"Every conversation is saved. `/resume` opens a past one; `/tree` shows its branches; `/fork` starts a copy that leaves this session unchanged.\n\n`/btw` asks a side question without derailing the main thread. `/history` collects Sessions, Tree, Context, Trajectory, and Rewind in one page.",
	learnCardAgentsBody:
		"A subagent is a separate agent with its own context. Zeta can send a scoped task to one with `task`; its result comes back here and stays readable at `agent://<name>`.\n\n{action:app.agents.hub} opens the Agent Hub. When one is running, {tap:left} on an empty composer jumps to it.",
	learnCardUsageBody:
		"`/usage` shows quota and this session's spend; `zetacode stats` opens the local dashboard. The status line can show context and cost; `/settings` decides.\n\nWhen context fills, Zeta compacts automatically. `/compact` compacts now; `/shake` drops heavy tool output without summarizing the conversation.\n\nThat's the core loop. `/help` lists the rest: skills, MCP, plugins, Team, voice, IM.",

	learnCardStartDemoBefore: "[empty composer]",
	learnCardStartDemoAfter: "You: Explain what this project does\nZeta: Working…",
	learnCardComposerDemoBefore: "@de\n▸ demo/greeting.py\n▸ demo/README.md",
	learnCardComposerDemoAfter: "@demo/greeting.py",
	learnCardModelDemoBefore: "odd/deepseek-v4.1-flash · high",
	learnCardModelDemoAfter: "odd/deepseek-v4.1-flash · medium",
	learnCardToolsDemoBefore: "✓ read  local://learn/demo/greeting.py  9 lines",
	learnCardToolsDemoAfter:
		'✓ read  local://learn/demo/greeting.py\ndef greet(name: str) -> str:\n    return f"Hello, {name}!"\n\n\ndef main() -> None:\n    print(greet("Ada"))\n\n\nif __name__ == "__main__":\n    main()',
	learnCardEditsDemoBefore: '2      return f"Hello, {name}!"',
	learnCardEditsDemoAfter: '2      return f"Hi, {name}!"\n\n✓ edit  local://learn/demo/greeting.py  +1 −1',
	learnCardShellDemo:
		"!printf 'hello from the shell\\n'\nhello from the shell\n\n!!printf 'hello from the shell\\n'\n(no output added to context)\n\n$print(\"hello from Python\")\nhello from Python\n\n$$print(\"hello from Python\")\n(no output added to context)",
	learnCardPlanDemo:
		"/plan Add a --json flag to local://learn/demo/greeting.py and update its test.\n\nPlan Review\n  Plan preamble\n  1  Read greeting.py and test_greeting.py\n  2  Add --json to main()\n  3  Update test_greeting.py\n  4  Run the demo\n  Approve and execute · Approve and compact context · Refine plan · Cancel",
	learnCardTodoDemo:
		'todo({\n  op: "init",\n  list: [\n    { phase: "Build", items: ["Add --json flag", "Write a test for --json"] },\n    { phase: "Verify", items: ["Run the demo"] }\n  ]\n})\n\nBuild 0/2 · Verify 0/1\n○ Add --json flag\n○ Write a test for --json\n○ Run the demo\n\ntodo({ op: "start", task: "Add --json flag" })\n→ ◐ Add --json flag',
	learnCardBoardDemo:
		"TODO              DOING             DONE\nPolish README     Add --json flag   Ship v1\n\nTODO              DOING             DONE\nPolish README                       Ship v1\nWrite changelog                     Add --json flag",
	learnCardSessionsDemo:
		"/resume\n2h ago  demo-json-flag  demo  main\n1d ago  parser-fix      zeta  main\n\n/tree\n● You: Add a --json flag\n├─ ○ Plan approved\n│  └─ ○ edit greeting.py\n└─ ○ Retry",
	learnCardAgentsDemoBefore: "◐ DemoScout  running",
	learnCardAgentsDemoAfter:
		'✓ DemoScout  ·  Public functions: greet, main\n             ·  Line 2: return f"Hello, {name}!"\n             ·  Full output: agent://DemoScout',
	learnCardUsageDemoBefore: "Context 38% · $0.42 this session",
	learnCardUsageDemoAfter: "Compacting… 42k → 9k tokens",
} satisfies TeachingMessages;

export const teachingZh = {
	cmdLearn: "快速了解 Zeta 的交互式导览",
	composerLearnHint: "命令 · /learn 查看导览",

	learnTitle: "认识 Zeta",
	learnSubtitle: "十二张短卡片。在你发送之前，这里不会运行任何东西。",
	learnReadyFmt: "%s / %s 已就绪",
	learnChapterGetGoing: "A · 开始上手",
	learnChapterDoWork: "B · 动手做事",
	learnChapterKeepControl: "C · 保持掌控",
	learnChapterGoFurther: "D · 更进一步",
	learnStatusDone: "完成",
	learnStatusSeen: "已看过",
	learnStatusReady: "可用",
	learnStatusLocked: "已锁定",
	learnRecommended: "推荐",
	learnIndexFooter: "↑↓ 选择 · Enter 打开 · Esc 关闭",
	learnCardHeaderFmt: "认识 Zeta · %s/%s · %s",
	learnCardFooter: "Enter 动作 · PgUp/PgDn 卡片 · Esc 返回",
	learnDemoHead: "演示 · 合成文件",
	learnBefore: "之前",
	learnAfter: "之后",
	learnActionsTitle: "卡片动作",
	learnActionsFooter: "↑↓ 选择 · Enter 确认 · Esc 返回",
	learnConfirmFooter: "↑↓ 选择 · Enter 确认 · Esc 取消",
	learnActionShowExact: "查看精确调用",
	learnActionShowExactCalls: "查看全部精确调用",
	learnActionHideExact: "收起精确调用",
	learnActionHideExactCalls: "收起全部精确调用",
	learnActionMarkDone: "标记完成",
	learnActionBack: "返回卡片列表",
	learnActionResetDemo: "重置演示",

	learnActionFocusComposer: "聚焦输入框",
	learnActionTryAt: "试试 @",
	learnActionPrefillHelp: "填入 /help",
	learnActionCycleEffort: "切换思考强度",
	learnActionPrefillModel: "填入 /model",
	learnActionTryRead: "试试 read",
	learnActionTryEdit: "试试 edit",
	learnActionTryShell: "试试 shell 命令",
	learnActionTryPython: "试试 Python",
	learnActionTryPlan: "试试 /plan",
	learnActionOpenPlanReview: "打开 /plan-review",
	learnActionTryTodo: "试试 todo",
	learnActionOpenTodo: "打开 /todo",
	learnActionOpenBoardPage: "打开 /pages board",
	learnActionTryBoardCard: "试试看板卡片",
	learnActionTryResume: "试试 /resume",
	learnActionTryBtw: "试试 /btw",
	learnActionOpenHistory: "打开 /history",
	learnActionOpenAgentHub: "打开 Agent Hub",
	learnActionTrySubagent: "试试子代理",
	learnActionTryUsage: "试试 /usage",
	learnActionTryShake: "试试 /shake",

	learnNoModel: "需要先选择模型",
	learnNoReadTool: "需要 read 工具",
	learnNoEditTool: "需要 edit 工具",
	learnNoBashTool: "需要 bash 工具",
	learnPythonUnavailable: "此会话不可用 Python",
	learnPlanAlreadyActive: "Plan 已处于活动状态",
	learnNeedsIdleMode: "需要空闲模式",
	learnPlanNotActive: "Plan 未激活",
	learnNeedsTodosEnabled: "需要启用 todo",
	learnNeedsBoardTool: "需要 board 工具",
	learnBoardToolReason: "Team 模式或 board.enabled=true 可启用。",
	learnNeedsTaskTool: "需要 task 工具",
	learnNeedsMessage: "至少需要一条消息",
	learnNeedsToolOutput: "需要工具输出",
	learnNoSessionFile: "此会话在第一条消息后才会保存",
	learnNoWorkspaceFiles: "工作区还没有文件",
	learnDemoUnavailable: "演示文件不可用",
	learnDemoEdited: "演示文件已被编辑",
	learnDemoResetConfirm: "要重置为随包示例吗？",
	learnDemoResetDone: "演示文件已重置。",
	learnSafeModeNote: "安全模式：工具动作已关闭；卡片仍是静态的。",
	learnFixtureError: "无法在 local://learn/demo 创建演示文件；卡片仍会显示内置示例。",
	learnNoReasoning: "此模型没有推理档位",
	learnBoardWriteWarningFmt: "这会写入 %s/.zeta/board/。",
	learnAgentTokenWarning: "这会启动子代理并消耗 token。",

	learnAttachNotice:
		"教学卡片只能在本地 TUI 会话中运行。当前会话已连接到后端，这里请用 /help 作为地图；运行 zeta 或本地 zetacode 可查看导览。",
	learnStreamingNotice: "请先完成或中断当前回合，再打开 Learn Zeta。",
	learnDialogNotice: "请先关闭打开的对话框、审批或问题，再打开 Learn Zeta。",
	learnNarrowNotice: "终端太小，无法显示卡片导览。请加宽到至少 54 列、12 行，或使用 /help。",
	learnUnknownCardFmt: "未知卡片：%s。可用：%s。",
	learnHeadlessHint: "在 TUI 中打开即可进行交互式导览。",
	learnReplaceTitle: "替换你的草稿？",
	learnReplaceBody: "导览会把演示提示词填入输入框，当前草稿将丢失。",
	learnReplaceConfirm: "替换",
	learnKeepDraft: "保留草稿",
	learnKeepDemo: "保留演示",

	learnCardStartTitle: "从这里开始",
	learnCardComposerTitle: "输入框就是命令行",
	learnCardModelTitle: "选对大脑",
	learnCardToolsTitle: "看懂工具卡片",
	learnCardEditsTitle: "修改一行",
	learnCardShellTitle: "Shell 与 Python",
	learnCardPlanTitle: "先计划再动手",
	learnCardTodoTitle: "Agent 记着的待办",
	learnCardBoardTitle: "你的看板",
	learnCardSessionsTitle: "会话是一棵树",
	learnCardAgentsTitle: "把工作派给子代理",
	learnCardUsageTitle: "上下文、成本与压缩",

	learnCardStartBody:
		"Zeta 在屏幕底部显示的文件夹里工作。它可以读取文件、运行命令并编辑项目，但只会在你发送消息之后。\n\n写下你想做的事并按 {action:tui.input.submit}。{action:tui.input.newLine} 会换行而不是发送。",
	learnCardComposerBody:
		"`@` 选择工作区文件。`#` 为当前行打开快捷动作。`/` 打开所有命令。\n\n`/help` 显示入门卡片；`/hotkeys` 显示所有快捷键。`Tab` 补全，{action:app.history.search} 搜索你的提示词历史。",
	learnCardModelBody:
		"{action:app.model.cycleForward} 切换模型；{action:app.model.selectTemporary} 为本次会话临时选择；`/model` 管理角色。\n\n{action:app.thinking.cycle} 切换推理强度。{action:app.thinking.toggle} 显示或隐藏思考过程。",
	learnCardModelBodyNoReasoning:
		"{action:app.model.cycleForward} 切换模型；{action:app.model.selectTemporary} 为本次会话临时选择；`/model` 管理角色。\n\n此模型没有推理档位；模型快捷键仍然可用。",
	learnCardToolsBody:
		"每次工具调用都是一张卡片：运行了什么、在哪里、返回了什么。{action:app.tools.expand} 展开或收起详情；{action:app.tools.toggleVisibility} 在详细 → 精简 → 隐藏之间循环。\n\n审批模式是一项设置。YOLO 是默认值；`/settings` → Tools 可以要求在写入前或每次调用前询问。",
	learnCardEditsBody:
		"编辑会显示前后差异。改错了？{action:app.interrupt} 停止当前回合；`/rewind` 选择较早的消息并在新会话中继续，当前会话保持不变。\n\n差异正确后，`/review` 检查它，`/commit` 写入提交。",
	learnCardShellBody:
		"以 `!` 开头运行 shell 命令。`!!` 运行它但不把输出加入上下文。\n\n`$` 以同样方式运行 Python；`$$` 不把输出加入上下文。对只需看一眼的嘈杂命令使用双写形式。",
	learnCardShellBodyNoPython:
		"以 `!` 开头运行 shell 命令。`!!` 运行它但不把输出加入上下文。\n\n此会话不可用 Python；shell 部分仍然可用。",
	learnCardPlanBody:
		"`/plan <task>` 让 Zeta 在写计划时保持只读。批准后进入 Goal，或继续完善。\n\n`/plan-ultra` 在计划前做更多侦察。`/goal <objective>` 不写计划直接设置长期目标。",
	learnCardTodoBody:
		"对于多步骤工作，Zeta 可以维护待办列表。HUD 始终保留一个活动任务；`/todo` 打开阶段和完整列表。\n\n待办属于 Agent 和本次会话，不是看板卡片。",
	learnCardBoardBody:
		"看板属于你：`.zeta/board/` 下每个文件一张 Markdown 卡片。Zeta 用 `board` 工具读取它；你可以直接编辑文件或打开 `/pages board`。\n\nAgent 待办和看板卡片是分开的。工作完成后记得移动卡片。",
	learnCardSessionsBody:
		"每段对话都会保存。`/resume` 打开过去的会话；`/tree` 显示它的分支；`/fork` 启动一个副本，不影响当前会话。\n\n`/btw` 提一个旁支问题，不打断主线。`/history` 把 Sessions、Tree、Context、Trajectory 和 Rewind 收在一页。",
	learnCardAgentsBody:
		"子代理是一个拥有自己上下文的独立 Agent。Zeta 可以用 `task` 把限定任务派给它；结果回到这里，并可在 `agent://<name>` 长期查看。\n\n{action:app.agents.hub} 打开 Agent Hub。有子代理运行时，在空输入框上 {tap:left} 可跳到它。",
	learnCardUsageBody:
		"`/usage` 显示配额和本次会话花费；`zetacode stats` 打开本地仪表盘。状态行可以显示上下文和成本；由 `/settings` 决定。\n\n上下文满了，Zeta 会自动压缩。`/compact` 立即压缩；`/shake` 丢弃沉重的工具输出但不总结对话。\n\n这就是核心循环。`/help` 列出其余内容：skills、MCP、plugins、Team、voice、IM。",

	learnCardStartDemoBefore: "[空输入框]",
	learnCardStartDemoAfter: "你：解释这个项目是做什么的\nZeta：处理中…",
	learnCardComposerDemoBefore: "@de\n▸ demo/greeting.py\n▸ demo/README.md",
	learnCardComposerDemoAfter: "@demo/greeting.py",
	learnCardModelDemoBefore: "odd/deepseek-v4.1-flash · high",
	learnCardModelDemoAfter: "odd/deepseek-v4.1-flash · medium",
	learnCardToolsDemoBefore: "✓ read  local://learn/demo/greeting.py  9 lines",
	learnCardToolsDemoAfter:
		'✓ read  local://learn/demo/greeting.py\ndef greet(name: str) -> str:\n    return f"Hello, {name}!"\n\n\ndef main() -> None:\n    print(greet("Ada"))\n\n\nif __name__ == "__main__":\n    main()',
	learnCardEditsDemoBefore: '2      return f"Hello, {name}!"',
	learnCardEditsDemoAfter: '2      return f"Hi, {name}!"\n\n✓ edit  local://learn/demo/greeting.py  +1 −1',
	learnCardShellDemo:
		"!printf 'hello from the shell\\n'\nhello from the shell\n\n!!printf 'hello from the shell\\n'\n(no output added to context)\n\n$print(\"hello from Python\")\nhello from Python\n\n$$print(\"hello from Python\")\n(no output added to context)",
	learnCardPlanDemo:
		"/plan Add a --json flag to local://learn/demo/greeting.py and update its test.\n\nPlan Review\n  Plan preamble\n  1  Read greeting.py and test_greeting.py\n  2  Add --json to main()\n  3  Update test_greeting.py\n  4  Run the demo\n  Approve and execute · Approve and compact context · Refine plan · Cancel",
	learnCardTodoDemo:
		'todo({\n  op: "init",\n  list: [\n    { phase: "Build", items: ["Add --json flag", "Write a test for --json"] },\n    { phase: "Verify", items: ["Run the demo"] }\n  ]\n})\n\nBuild 0/2 · Verify 0/1\n○ Add --json flag\n○ Write a test for --json\n○ Run the demo\n\ntodo({ op: "start", task: "Add --json flag" })\n→ ◐ Add --json flag',
	learnCardBoardDemo:
		"TODO              DOING             DONE\nPolish README     Add --json flag   Ship v1\n\nTODO              DOING             DONE\nPolish README                       Ship v1\nWrite changelog                     Add --json flag",
	learnCardSessionsDemo:
		"/resume\n2h ago  demo-json-flag  demo  main\n1d ago  parser-fix      zeta  main\n\n/tree\n● You: Add a --json flag\n├─ ○ Plan approved\n│  └─ ○ edit greeting.py\n└─ ○ Retry",
	learnCardAgentsDemoBefore: "◐ DemoScout  running",
	learnCardAgentsDemoAfter:
		'✓ DemoScout  ·  Public functions: greet, main\n             ·  Line 2: return f"Hello, {name}!"\n             ·  Full output: agent://DemoScout',
	learnCardUsageDemoBefore: "Context 38% · $0.42 this session",
	learnCardUsageDemoAfter: "Compacting… 42k → 9k tokens",
} satisfies TeachingMessages;
