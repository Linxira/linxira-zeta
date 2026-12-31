// SPDX-License-Identifier: Apache-2.0

package i18n

// Keys added for the 1.6.0 shell chrome: right widget rail, workspace menu,
// Git dock and first-run welcome guide. English is the source of truth; both
// catalogs carry the same set.
const (
	// Right widget rail.
	RailLabel     Key = "rail.label"
	RailTerminal  Key = "rail.terminal"
	RailFiles     Key = "rail.files"
	RailWeb       Key = "rail.web"
	RailSystem    Key = "rail.system"
	RailResources Key = "rail.resources"
	RailGit       Key = "rail.git"
	RailSettings  Key = "rail.settings"
	RailAgent     Key = "rail.agent"

	// Native ACP agent panel.
	AgentPanelTitle                   Key = "agentPanel.title"
	AgentPanelOpen                    Key = "agentPanel.open"
	AgentPanelClose                   Key = "agentPanel.close"
	AgentPanelNew                     Key = "agentPanel.new"
	AgentPanelTabFormat               Key = "agentPanel.tabFormat"
	AgentPanelChangeAgent             Key = "agentPanel.changeAgent"
	AgentPanelNoAgents                Key = "agentPanel.noAgents"
	AgentPanelCatalogLoading          Key = "agentPanel.catalogLoading"
	AgentPanelCatalogError            Key = "agentPanel.catalogError"
	AgentPanelUnavailable             Key = "agentPanel.unavailable"
	AgentPanelWorkingDirectory        Key = "agentPanel.workingDirectory"
	AgentPanelCwdPlaceholder          Key = "agentPanel.cwdPlaceholder"
	AgentPanelStart                   Key = "agentPanel.start"
	AgentPanelStop                    Key = "agentPanel.stop"
	AgentPanelStatusNotStarted        Key = "agentPanel.statusNotStarted"
	AgentPanelStatusStarting          Key = "agentPanel.statusStarting"
	AgentPanelStatusIdle              Key = "agentPanel.statusIdle"
	AgentPanelStatusRunning           Key = "agentPanel.statusRunning"
	AgentPanelStatusWaitingPermission Key = "agentPanel.statusWaitingPermission"
	AgentPanelStatusError             Key = "agentPanel.statusError"
	AgentPanelStatusStopped           Key = "agentPanel.statusStopped"
	AgentPanelCommands                Key = "agentPanel.commands"
	AgentPanelNoCommands              Key = "agentPanel.noCommands"
	AgentPanelPromptLabel             Key = "agentPanel.promptLabel"
	AgentPanelPromptPlaceholder       Key = "agentPanel.promptPlaceholder"
	AgentPanelSend                    Key = "agentPanel.send"
	AgentPanelAllowOnce               Key = "agentPanel.allowOnce"
	AgentPanelAllowAlways             Key = "agentPanel.allowAlways"
	AgentPanelDeny                    Key = "agentPanel.deny"
	AgentPanelPermissionTitle         Key = "agentPanel.permissionTitle"
	AgentPanelPermissionFallback      Key = "agentPanel.permissionFallback"
	AgentPanelThought                 Key = "agentPanel.thought"
	AgentPanelToolFallback            Key = "agentPanel.toolFallback"
	AgentPanelEmptyTitle              Key = "agentPanel.emptyTitle"
	AgentPanelEmptyBody               Key = "agentPanel.emptyBody"
	AgentPanelEmptyPrompt             Key = "agentPanel.emptyPrompt"
	AgentPanelApprovalNeeds           Key = "agentPanel.approvalNeeds"
	AgentPanelApprovalApproved        Key = "agentPanel.approvalApproved"
	AgentPanelApprovalDenied          Key = "agentPanel.approvalDenied"

	// Profile launch and tabs. `personal` and `work` are the two everyday
	// named profiles; an unbound tab uses the default profile.
	ProfileDefault       Key = "profile.default"
	ProfilePersonal      Key = "profile.personal"
	ProfileWork          Key = "profile.work"
	AgentPanelProfile    Key = "agentPanel.profile"
	AgentPanelProfileCmd Key = "agentPanel.profileCommand"

	// Host-action pages.
	HostPluginsTitle Key = "host.pluginsTitle"

	// Terminal-owned left rail.
	LeftRailLabel                      Key = "leftRail.label"
	LeftRailTitle                      Key = "leftRail.title"
	LeftRailShow                       Key = "leftRail.show"
	LeftRailHide                       Key = "leftRail.hide"
	LeftRailRefresh                    Key = "leftRail.refresh"
	LeftRailWorkspaceSection           Key = "leftRail.workspaceSection"
	LeftRailTerminalSection            Key = "leftRail.terminalSection"
	LeftRailConversationsSection       Key = "leftRail.conversationsSection"
	LeftRailNewTab                     Key = "leftRail.newTab"
	LeftRailNoWorkspaces               Key = "leftRail.noWorkspaces"
	LeftRailNoTabs                     Key = "leftRail.noTabs"
	LeftRailConversationsLoading       Key = "leftRail.conversationsLoading"
	LeftRailConversationsUnavailable   Key = "leftRail.conversationsUnavailable"
	LeftRailConversationsStartServe    Key = "leftRail.conversationsStartServe"
	LeftRailConversationsOpenInBrowser Key = "leftRail.conversationsOpenInBrowser"
	LayoutStudioName                   Key = "layout.studioName"
	LayoutStudioStage                  Key = "layout.studioStage"

	// Workspace menu.
	WorkspaceMenuLabelFormat Key = "workspace.menuLabelFormat"
	WorkspaceSwitch          Key = "workspace.switch"
	WorkspaceOpen            Key = "workspace.open"
	WorkspaceSave            Key = "workspace.save"
	WorkspaceFallbackName    Key = "workspace.fallbackName"

	// Git right dock.
	GitDockTitle          Key = "git.dockTitle"
	GitChangesTab         Key = "git.changesTab"
	GitBranchesTab        Key = "git.branchesTab"
	GitDockResizeLabel    Key = "git.dockResizeLabel"
	GitHistoryResizeLabel Key = "git.historyResizeLabel"

	// Top chrome.
	ChromeCommandPalette Key = "chrome.commandPalette"
	ChromeSearchTerminal Key = "chrome.searchTerminal"
	ChromeNotifications  Key = "chrome.notifications"
	ChromeAddBlock       Key = "chrome.addBlock"
	ChromeSearchHint     Key = "chrome.searchHint"
	ChromeSearchEmpty    Key = "chrome.searchEmpty"
	ChromeSearchCount    Key = "chrome.searchCount"
	ChromeSearchNext     Key = "chrome.searchNext"
	ChromeSearchPrevious Key = "chrome.searchPrevious"
	ChromeNoFocusedTerm  Key = "chrome.noFocusedTerminal"
	ChromeAppSettings    Key = "chrome.appSettings"

	// First-run welcome guide.
	WelcomeTitle          Key = "welcome.title"
	WelcomeSubtitle       Key = "welcome.subtitle"
	WelcomeTabsTitle      Key = "welcome.tabsTitle"
	WelcomeTabsBody       Key = "welcome.tabsBody"
	WelcomePanesTitle     Key = "welcome.panesTitle"
	WelcomePanesBody      Key = "welcome.panesBody"
	WelcomeRailTitle      Key = "welcome.railTitle"
	WelcomeRailBody       Key = "welcome.railBody"
	WelcomeWorkspaceTitle Key = "welcome.workspaceTitle"
	WelcomeWorkspaceBody  Key = "welcome.workspaceBody"
	WelcomeHelpTitle      Key = "welcome.helpTitle"
	WelcomeHelpBody       Key = "welcome.helpBody"
	WelcomeDontShowAgain  Key = "welcome.dontShowAgain"
	WelcomeLanguage       Key = "welcome.language"
	WelcomeStar           Key = "welcome.star"

	// Shared dialog actions.
	CommonSaving Key = "common.saving"
	CommonCancel Key = "common.cancel"
	CommonSave   Key = "common.save"

	// Terminal session selector (terminal-owned durable jobs, not agent chat).
	SessionSelectorTitle          Key = "sessionSelector.title"
	SessionSelectorSubtitle       Key = "sessionSelector.subtitle"
	SessionSelectorClose          Key = "sessionSelector.close"
	SessionSelectorReload         Key = "sessionSelector.reload"
	SessionSelectorLoading        Key = "sessionSelector.loading"
	SessionSelectorEmptyTitle     Key = "sessionSelector.emptyTitle"
	SessionSelectorEmptyBody      Key = "sessionSelector.emptyBody"
	SessionSelectorErrorTitle     Key = "sessionSelector.errorTitle"
	SessionSelectorUnavailable    Key = "sessionSelector.unavailable"
	SessionSelectorUnknownCommand Key = "sessionSelector.unknownCommand"
	SessionSelectorCount          Key = "sessionSelector.count"
	SessionSelectorNewTerminal    Key = "sessionSelector.newTerminal"
	SessionSelectorWorking        Key = "sessionSelector.working"
	SessionStateRunning           Key = "sessionSelector.stateRunning"
	SessionStateAttached          Key = "sessionSelector.stateAttached"
	SessionStateStopped           Key = "sessionSelector.stateStopped"
	SessionKindShell              Key = "sessionSelector.kindShell"
	SessionKindTask               Key = "sessionSelector.kindTask"
	SessionFocus                  Key = "sessionSelector.focus"
	SessionRestart                Key = "sessionSelector.restart"
	SessionReattach               Key = "sessionSelector.reattach"
	SessionTerminate              Key = "sessionSelector.terminate"
	SessionTerminateTitle         Key = "sessionSelector.terminateTitle"
	SessionTerminateBody          Key = "sessionSelector.terminateBody"
	SessionTerminateBodyFallback  Key = "sessionSelector.terminateBodyFallback"
	SessionTerminateConfirm       Key = "sessionSelector.terminateConfirm"
	SessionAttachedBlock          Key = "sessionSelector.attachedBlock"

	// Built-in Kanban document view.
	BlockKanban               Key = "block.kanban"
	KanbanSubtitle            Key = "kanban.subtitle"
	KanbanAddColumn           Key = "kanban.addColumn"
	KanbanAddCardFormat       Key = "kanban.addCardFormat"
	KanbanColumnActionsFormat Key = "kanban.columnActionsFormat"
	KanbanCardActionsFormat   Key = "kanban.cardActionsFormat"
	KanbanColumnLabelFormat   Key = "kanban.columnLabelFormat"
	KanbanCardLabelFormat     Key = "kanban.cardLabelFormat"
	KanbanBoardSummaryFormat  Key = "kanban.boardSummaryFormat"
	KanbanCardCountFormat     Key = "kanban.cardCountFormat"
	KanbanNewColumnTitle      Key = "kanban.newColumnTitle"
	KanbanRenameColumnTitle   Key = "kanban.renameColumnTitle"
	KanbanAddCardTitle        Key = "kanban.addCardTitle"
	KanbanEditCardTitle       Key = "kanban.editCardTitle"
	KanbanColumnName          Key = "kanban.columnName"
	KanbanCardText            Key = "kanban.cardText"
	KanbanEditCard            Key = "kanban.editCard"
	KanbanDeleteCard          Key = "kanban.deleteCard"
	KanbanRenameColumn        Key = "kanban.renameColumn"
	KanbanDeleteColumn        Key = "kanban.deleteColumn"
	KanbanMoveLeft            Key = "kanban.moveLeft"
	KanbanMoveRight           Key = "kanban.moveRight"
	KanbanEmptyTitle          Key = "kanban.emptyTitle"
	KanbanEmptyBody           Key = "kanban.emptyBody"
	KanbanErrorTitle          Key = "kanban.errorTitle"
	KanbanErrorBody           Key = "kanban.errorBody"
	KanbanReset               Key = "kanban.reset"
	KanbanUntitledColumn      Key = "kanban.untitledColumn"
	KanbanUntitledCard        Key = "kanban.untitledCard"
	KanbanDefaultToDo         Key = "kanban.defaultToDo"
	KanbanDefaultInProgress   Key = "kanban.defaultInProgress"
	KanbanDefaultDone         Key = "kanban.defaultDone"
	KanbanLimitReached        Key = "kanban.limitReached"
	KanbanSaveFailed          Key = "kanban.saveFailed"

	// Built-in Canvas document view.
	BlockCanvas             Key = "block.canvas"
	CanvasSubtitle          Key = "canvas.subtitle"
	CanvasHint              Key = "canvas.hint"
	CanvasAddNote           Key = "canvas.addNote"
	CanvasAddShape          Key = "canvas.addShape"
	CanvasFit               Key = "canvas.fit"
	CanvasReset             Key = "canvas.reset"
	CanvasResetTitle        Key = "canvas.resetTitle"
	CanvasResetBody         Key = "canvas.resetBody"
	CanvasResetConfirm      Key = "canvas.resetConfirm"
	CanvasItemActionsFormat Key = "canvas.itemActionsFormat"
	CanvasItemLabelFormat   Key = "canvas.itemLabelFormat"
	CanvasKindNote          Key = "canvas.kindNote"
	CanvasKindShape         Key = "canvas.kindShape"
	CanvasEditText          Key = "canvas.editText"
	CanvasDeleteItem        Key = "canvas.deleteItem"
	CanvasTextLabel         Key = "canvas.textLabel"
	CanvasEmptyTitle        Key = "canvas.emptyTitle"
	CanvasEmptyBody         Key = "canvas.emptyBody"
	CanvasErrorTitle        Key = "canvas.errorTitle"
	CanvasErrorBody         Key = "canvas.errorBody"
	CanvasErrorReset        Key = "canvas.errorReset"
	CanvasSaveFailed        Key = "canvas.saveFailed"
	CanvasLimitReached      Key = "canvas.limitReached"
	CanvasUntitled          Key = "canvas.untitled"
	CanvasItemCountFormat   Key = "canvas.itemCountFormat"

	// Notification settings, update notice and terminal bell.
	SettingsNavNotifications          Key = "settings.nav.notifications"
	SettingsNotificationsSectionDesc  Key = "settings.notifications.sectionDesc"
	SettingsNotificationsIntroTitle   Key = "settings.notifications.introTitle"
	SettingsNotificationsIntroBody    Key = "settings.notifications.introBody"
	SettingsNotificationSound         Key = "settings.notificationSound"
	SettingsNotificationSoundDesc     Key = "settings.notificationSoundDesc"
	SettingsNotificationSoundZeta     Key = "settings.notificationSoundZeta"
	SettingsNotificationSoundNone     Key = "settings.notificationSoundNone"
	SettingsNotificationSoundTest     Key = "settings.notificationSoundTest"
	SettingsNotificationSoundTestHint Key = "settings.notificationSoundTestHint"
	SettingsUpdateNotifications       Key = "settings.updateNotifications"
	SettingsUpdateNotificationsDesc   Key = "settings.updateNotificationsDesc"
	UpdateBannerFormat                Key = "update.bannerFormat"
	UpdateBannerAction                Key = "update.bannerAction"
	UpdateNotificationTitle           Key = "update.notificationTitle"
	UpdateNotificationBody            Key = "update.notificationBody"
	TerminalBellIndicator             Key = "terminal.bellIndicator"

	// Version manager and native agents settings.
	SettingsNavManage                    Key = "settings.nav.manage"
	SettingsNavVersionManager            Key = "settings.nav.versionManager"
	SettingsNavZetaAgents                Key = "settings.nav.zetaAgents"
	SettingsVersionManagerQuick          Key = "settings.versionManager.quick"
	SettingsVersionManagerDesc           Key = "settings.versionManager.desc"
	SettingsVersionsRefresh              Key = "settings.versions.refresh"
	SettingsVersionsLoading              Key = "settings.versions.loading"
	SettingsVersionsUnavailable          Key = "settings.versions.unavailable"
	SettingsVersionsNoInstalled          Key = "settings.versions.noInstalled"
	SettingsVersionsCurrentNone          Key = "settings.versions.currentNone"
	SettingsVersionsCurrentFormat        Key = "settings.versions.currentFormat"
	SettingsVersionsVersionUnknown       Key = "settings.versions.versionUnknown"
	SettingsVersionsSourceManaged        Key = "settings.versions.sourceManaged"
	SettingsVersionsSourceEnv            Key = "settings.versions.sourceEnv"
	SettingsVersionsSourceBundled        Key = "settings.versions.sourceBundled"
	SettingsVersionsSourcePath           Key = "settings.versions.sourcePath"
	SettingsVersionsSourceApp            Key = "settings.versions.sourceApp"
	SettingsVersionsSourceMissing        Key = "settings.versions.sourceMissing"
	SettingsVersionsActiveFormat         Key = "settings.versions.activeFormat"
	SettingsVersionsNoActive             Key = "settings.versions.noActive"
	SettingsVersionsNotChecked           Key = "settings.versions.notChecked"
	SettingsVersionsChecking             Key = "settings.versions.checking"
	SettingsVersionsCheckFailed          Key = "settings.versions.checkFailed"
	SettingsVersionsUpdateAvailable      Key = "settings.versions.updateAvailable"
	SettingsVersionsUpToDate             Key = "settings.versions.upToDate"
	SettingsVersionsLatestFormat         Key = "settings.versions.latestFormat"
	SettingsVersionsCheckUpdates         Key = "settings.versions.checkUpdates"
	SettingsVersionsCheckUpdatesLabel    Key = "settings.versions.checkUpdatesLabel"
	SettingsVersionsVersionLabel         Key = "settings.versions.versionLabel"
	SettingsVersionsVersionPlaceholder   Key = "settings.versions.versionPlaceholder"
	SettingsVersionsVersionRequired      Key = "settings.versions.versionRequired"
	SettingsVersionsInstallLatest        Key = "settings.versions.installLatest"
	SettingsVersionsInstallLatestLabel   Key = "settings.versions.installLatestLabel"
	SettingsVersionsInstall              Key = "settings.versions.install"
	SettingsVersionsInstallLabel         Key = "settings.versions.installLabel"
	SettingsVersionsInstalling           Key = "settings.versions.installing"
	SettingsVersionsActivating           Key = "settings.versions.activating"
	SettingsVersionsUpdating             Key = "settings.versions.updating"
	SettingsVersionsActivate             Key = "settings.versions.activate"
	SettingsVersionsActivateLabel        Key = "settings.versions.activateLabel"
	SettingsVersionsActiveBadge          Key = "settings.versions.activeBadge"
	SettingsVersionsConfirmInstall       Key = "settings.versions.confirmInstall"
	SettingsVersionsConfirmInstallButton Key = "settings.versions.confirmInstallButton"
	SettingsVersionsCancelConfirm        Key = "settings.versions.cancelConfirm"
	SettingsVersionsInstalled            Key = "settings.versions.installed"
	SettingsVersionsInstallFailed        Key = "settings.versions.installFailed"
	SettingsVersionsActivated            Key = "settings.versions.activated"
	SettingsVersionsActivateFailed       Key = "settings.versions.activateFailed"
	SettingsVersionsConfirmTerminal      Key = "settings.versions.confirmTerminalUpdate"
	SettingsVersionsConfirmTerminalBtn   Key = "settings.versions.confirmTerminalUpdateButton"
	SettingsVersionsOpenRelease          Key = "settings.versions.openRelease"
	SettingsVersionsOpenReleaseLabel     Key = "settings.versions.openReleaseLabel"
	SettingsVersionsTerminalNote         Key = "settings.versions.terminalNote"
	SettingsVersionsReleaseOpened        Key = "settings.versions.releaseOpened"
	SettingsVersionsTerminalNoRelease    Key = "settings.versions.terminalNoRelease"
	SettingsVersionsUpdateFailed         Key = "settings.versions.updateFailed"
	SettingsVersionsToolZetcode          Key = "settings.versions.toolZetcode"
	SettingsVersionsToolZetaide          Key = "settings.versions.toolZetaide"
	SettingsVersionsToolTerminal         Key = "settings.versions.toolTerminal"
	SettingsAgentsDescription            Key = "settings.agents.description"
	SettingsAgentsLoading                Key = "settings.agents.loading"
	SettingsAgentsUnavailable            Key = "settings.agents.unavailable"
	SettingsAgentsEmpty                  Key = "settings.agents.empty"
	SettingsAgentsAvailable              Key = "settings.agents.available"
	SettingsAgentsUnavailablePlatform    Key = "settings.agents.unavailablePlatform"
	SettingsAgentsInstalled              Key = "settings.agents.installed"
	SettingsAgentsNotInstalled           Key = "settings.agents.notInstalled"
	SettingsAgentsBuiltIn                Key = "settings.agents.builtIn"
	SettingsAgentsNoPackage              Key = "settings.agents.noPackage"
	SettingsAgentsPlatformsFormat        Key = "settings.agents.platformsFormat"
	SettingsAgentsAllPlatforms           Key = "settings.agents.allPlatforms"
	SettingsAgentsWorking                Key = "settings.agents.working"
	SettingsAgentsInstall                Key = "settings.agents.install"
	SettingsAgentsInstallLabel           Key = "settings.agents.installLabel"
	SettingsAgentsUninstall              Key = "settings.agents.uninstall"
	SettingsAgentsUninstallLabel         Key = "settings.agents.uninstallLabel"
	SettingsAgentsConfirmInstall         Key = "settings.agents.confirmInstall"
	SettingsAgentsConfirmUninstall       Key = "settings.agents.confirmUninstall"
	SettingsAgentsConfirmInstallButton   Key = "settings.agents.confirmInstallButton"
	SettingsAgentsConfirmUninstallButton Key = "settings.agents.confirmUninstallButton"
	SettingsAgentsCancelConfirm          Key = "settings.agents.cancelConfirm"
	SettingsAgentsInstalledNotice        Key = "settings.agents.installedNotice"
	SettingsAgentsUninstalledNotice      Key = "settings.agents.uninstalledNotice"
	SettingsAgentsInstallFailed          Key = "settings.agents.installFailed"
	SettingsAgentsUninstallFailed        Key = "settings.agents.uninstallFailed"

	// Direct SSH connection profiles (connections.json).
	SSHConnTitle                Key = "ssh.connections.title"
	SSHConnHint                 Key = "ssh.connections.hint"
	SSHConnLoading              Key = "ssh.connections.loading"
	SSHConnEmpty                Key = "ssh.connections.empty"
	SSHConnUnavailable          Key = "ssh.connections.unavailable"
	SSHConnListUnavailable      Key = "ssh.connections.listUnavailable"
	SSHConnRetry                Key = "ssh.connections.retry"
	SSHConnBackendUnavailable   Key = "ssh.connections.backendUnavailable"
	SSHConnOpenSSHConfig        Key = "ssh.connections.openSSHConfig"
	SSHConnAliasOnly            Key = "ssh.connections.aliasOnly"
	SSHConnHidden               Key = "ssh.connections.hidden"
	SSHConnStatusConnected      Key = "ssh.connections.statusConnected"
	SSHConnStatusConnecting     Key = "ssh.connections.statusConnecting"
	SSHConnStatusDisconnected   Key = "ssh.connections.statusDisconnected"
	SSHConnStatusError          Key = "ssh.connections.statusError"
	SSHConnStatusErrorFormat    Key = "ssh.connections.statusErrorFormat"
	SSHConnAddProfile           Key = "ssh.connections.addProfile"
	SSHConnEdit                 Key = "ssh.connections.edit"
	SSHConnRemove               Key = "ssh.connections.remove"
	SSHConnEditProfileFormat    Key = "ssh.connections.editProfileFormat"
	SSHConnRemoveProfileFormat  Key = "ssh.connections.removeProfileFormat"
	SSHConnFormAddTitle         Key = "ssh.connections.formAddTitle"
	SSHConnFormEditTitleFormat  Key = "ssh.connections.formEditTitleFormat"
	SSHConnFormHint             Key = "ssh.connections.formHint"
	SSHConnNameLabel            Key = "ssh.connections.nameLabel"
	SSHConnNamePlaceholder      Key = "ssh.connections.namePlaceholder"
	SSHConnHostLabel            Key = "ssh.connections.hostLabel"
	SSHConnHostPlaceholder      Key = "ssh.connections.hostPlaceholder"
	SSHConnUserLabel            Key = "ssh.connections.userLabel"
	SSHConnPortLabel            Key = "ssh.connections.portLabel"
	SSHConnIdentityLabel        Key = "ssh.connections.identityLabel"
	SSHConnIdentityPlaceholder  Key = "ssh.connections.identityPlaceholder"
	SSHConnOrderLabel           Key = "ssh.connections.orderLabel"
	SSHConnOrderPlaceholder     Key = "ssh.connections.orderPlaceholder"
	SSHConnStoredHint           Key = "ssh.connections.storedHint"
	SSHConnInvalidName          Key = "ssh.connections.invalidName"
	SSHConnInvalidHost          Key = "ssh.connections.invalidHost"
	SSHConnInvalidUser          Key = "ssh.connections.invalidUser"
	SSHConnInvalidPort          Key = "ssh.connections.invalidPort"
	SSHConnInvalidPath          Key = "ssh.connections.invalidPath"
	SSHConnInvalidOrder         Key = "ssh.connections.invalidOrder"
	SSHConnDuplicateName        Key = "ssh.connections.duplicateName"
	SSHConnMutationFailed       Key = "ssh.connections.mutationFailed"
	SSHConnRemoveTitle          Key = "ssh.connections.removeTitle"
	SSHConnRemoveConfirmFormat  Key = "ssh.connections.removeConfirmFormat"
	SSHConnRemoveAction         Key = "ssh.connections.removeAction"
	SSHConnManage               Key = "ssh.connections.manage"
	SSHConnConnectFailed        Key = "ssh.connections.connectFailed"
	SSHConnConnectingFormat     Key = "ssh.connections.connectingFormat"
	SSHConnBlockTitleFormat     Key = "ssh.connections.blockTitleFormat"
	SSHConnOpenTerminal         Key = "ssh.connections.openTerminal"
	SSHConnOpenTerminalFormat   Key = "ssh.connections.openTerminalFormat"
	SSHConnWorkspaceUnavailable Key = "ssh.connections.workspaceUnavailable"
)

func init() {
	messages := map[Key][2]string{
		// Rail.
		RailLabel:     {"Widget rail", "组件栏"},
		RailTerminal:  {"Terminal", "终端"},
		RailFiles:     {"Files", "文件"},
		RailWeb:       {"Web", "网页"},
		RailSystem:    {"System", "系统"},
		RailResources: {"Resources", "资源"},
		RailGit:       {"Git", "Git"},
		RailSettings:  {"Settings", "设置"},
		RailAgent:     {"Agent", "智能体"},

		// Native ACP agent panel.
		AgentPanelTitle:                   {"Agent", "智能体"},
		AgentPanelOpen:                    {"Open agent panel", "打开智能体面板"},
		AgentPanelClose:                   {"Close agent panel", "关闭智能体面板"},
		AgentPanelNew:                     {"New agent panel", "新建智能体面板"},
		AgentPanelTabFormat:               {"Agent %d", "智能体 %d"},
		AgentPanelChangeAgent:             {"Change agent", "更换智能体"},
		AgentPanelNoAgents:                {"No agents available", "没有可用的智能体"},
		AgentPanelCatalogLoading:          {"Loading agents…", "正在加载智能体…"},
		AgentPanelCatalogError:            {"Could not load agents", "无法加载智能体"},
		AgentPanelUnavailable:             {"The terminal backend is not connected.", "终端后端未连接。"},
		AgentPanelWorkingDirectory:        {"Working directory", "工作目录"},
		AgentPanelCwdPlaceholder:          {"Leave empty to use the home directory", "留空则使用主目录"},
		AgentPanelStart:                   {"Start", "启动"},
		AgentPanelStop:                    {"Stop", "停止"},
		AgentPanelStatusNotStarted:        {"Not started", "未启动"},
		AgentPanelStatusStarting:          {"Starting…", "正在启动…"},
		AgentPanelStatusIdle:              {"Idle", "空闲"},
		AgentPanelStatusRunning:           {"Running", "运行中"},
		AgentPanelStatusWaitingPermission: {"Waiting for approval", "等待批准"},
		AgentPanelStatusError:             {"Error", "错误"},
		AgentPanelStatusStopped:           {"Stopped", "已停止"},
		AgentPanelCommands:                {"Commands", "命令"},
		AgentPanelNoCommands:              {"No commands advertised", "暂无可用命令"},
		AgentPanelPromptLabel:             {"Prompt", "提示词"},
		AgentPanelPromptPlaceholder:       {"Ask the agent…", "向智能体提问…"},
		AgentPanelSend:                    {"Send", "发送"},
		AgentPanelAllowOnce:               {"Allow once", "允许一次"},
		AgentPanelAllowAlways:             {"Always", "始终允许"},
		AgentPanelDeny:                    {"Deny", "拒绝"},
		AgentPanelPermissionTitle:         {"Permission required", "需要批准"},
		AgentPanelPermissionFallback:      {"Tool call", "工具调用"},
		AgentPanelThought:                 {"Thought", "思考"},
		AgentPanelToolFallback:            {"Tool call", "工具调用"},
		AgentPanelEmptyTitle:              {"No agent panel", "还没有智能体面板"},
		AgentPanelEmptyBody:               {"Open a new panel to select an agent and start chatting.", "新建面板以选择智能体并开始对话。"},
		AgentPanelEmptyPrompt:             {"Send a prompt to start chatting.", "发送提示词开始对话。"},
		AgentPanelApprovalNeeds:           {"needs approval", "需要批准"},
		AgentPanelApprovalApproved:        {"approved", "已允许"},
		AgentPanelApprovalDenied:          {"denied", "已拒绝"},

		// Profile launch and tabs.
		ProfileDefault:       {"Default", "默认"},
		ProfilePersonal:      {"Personal", "个人"},
		ProfileWork:          {"Work", "工作"},
		AgentPanelProfile:    {"Profile", "配置"},
		AgentPanelProfileCmd: {"Command", "命令"},

		// Host-action pages.
		HostPluginsTitle: {"Plugin management", "插件管理"},

		// Left rail.
		LeftRailLabel:                      {"Left rail", "左侧栏"},
		LeftRailTitle:                      {"Navigator", "导航"},
		LeftRailShow:                       {"Show left rail", "显示左侧栏"},
		LeftRailHide:                       {"Hide left rail", "隐藏左侧栏"},
		LeftRailRefresh:                    {"Refresh conversations", "刷新会话列表"},
		LeftRailWorkspaceSection:           {"Workspace", "工作区"},
		LeftRailTerminalSection:            {"Terminal tabs", "终端标签页"},
		LeftRailConversationsSection:       {"Conversations", "会话"},
		LeftRailNewTab:                     {"New terminal tab", "新建终端标签页"},
		LeftRailNoWorkspaces:               {"No saved workspaces", "没有已保存的工作区"},
		LeftRailNoTabs:                     {"No terminal tabs", "没有终端标签页"},
		LeftRailConversationsLoading:       {"Loading conversations…", "正在加载会话…"},
		LeftRailConversationsUnavailable:   {"Conversations are unavailable. Check that zetacode serve is running.", "会话暂不可用。请确认 zetacode serve 正在运行。"},
		LeftRailConversationsStartServe:    {"Start zetacode serve to list conversations.", "请启动 zetacode serve 以列出会话。"},
		LeftRailConversationsOpenInBrowser: {"Open in browser", "在浏览器中打开"},
		LayoutStudioName:                   {"Studio", "工作室"},
		LayoutStudioStage:                  {"Terminal stage", "终端舞台"},

		// Workspace menu.
		WorkspaceMenuLabelFormat: {"Workspace: %s", "工作区：%s"},
		WorkspaceSwitch:          {"Switch workspace", "切换工作区"},
		WorkspaceOpen:            {"Open workspace", "打开工作区"},
		WorkspaceSave:            {"Save workspace", "保存工作区"},
		WorkspaceFallbackName:    {"Workspace", "工作区"},

		// Git dock.
		GitDockTitle:          {"Git", "Git"},
		GitChangesTab:         {"Changes", "更改"},
		GitBranchesTab:        {"Branches", "分支"},
		GitDockResizeLabel:    {"Resize Git dock", "调整 Git 面板宽度"},
		GitHistoryResizeLabel: {"Resize commit list", "调整提交列表宽度"},

		// Top chrome.
		ChromeCommandPalette: {"Command palette", "命令面板"},
		ChromeSearchTerminal: {"Search terminal", "搜索终端"},
		ChromeNotifications:  {"Notification settings", "通知设置"},
		ChromeAddBlock:       {"Add a tab or pane", "添加标签页或窗格"},
		ChromeSearchHint:     {"Search this terminal's output", "搜索当前终端输出"},
		ChromeSearchEmpty:    {"No matches", "没有匹配项"},
		ChromeSearchCount:    {"%d of %d", "第 %d 个，共 %d 个"},
		ChromeSearchNext:     {"Next match", "下一个匹配"},
		ChromeSearchPrevious: {"Previous match", "上一个匹配"},
		ChromeNoFocusedTerm:  {"Focus a terminal to search its output.", "请先聚焦一个终端再搜索输出。"},
		ChromeAppSettings:    {"App settings", "应用设置"},

		// Welcome guide.
		WelcomeTitle:     {"Welcome to Zeta Terminal", "欢迎使用 Zeta 终端"},
		WelcomeSubtitle:  {"A quick tour of the native workspace.", "原生工作区快速导览。"},
		WelcomeTabsTitle: {"Tabs and tear-out", "标签页与拆分"},
		WelcomeTabsBody: {
			"Use the top tab strip to switch tabs or press + for a new tab. Drag a tab to reorder it, or pull it past the window edge to tear it out into its own window.",
			"使用顶部标签栏切换标签页，或点击 + 新建标签页。拖动标签页可重新排序，拖出窗口即可拆分为独立窗口。",
		},
		WelcomePanesTitle: {"Tiles and pane tabs", "平铺与窗格标签页"},
		WelcomePanesBody: {
			"Split the focused tile from its right-click menu or with Ctrl+D / Ctrl+Shift+D. Add pane tabs with + in the pane tab strip, and drag a pane tab out to open it in a new window.",
			"通过右键菜单或 Ctrl+D / Ctrl+Shift+D 拆分当前平铺。使用窗格标签栏的 + 添加窗格标签，拖出窗格标签可新建窗口。",
		},
		WelcomeRailTitle: {"Right widget rail", "右侧组件栏"},
		WelcomeRailBody: {
			"The right rail opens Terminal, Files, Web, System Info, Resource Manager, Git and Settings. Files opens a directory preview that follows the focused workspace directory.",
			"右侧组件栏可打开终端、文件、网页、系统信息、资源管理器、Git 与设置。文件预览会跟随当前工作区目录。",
		},
		WelcomeWorkspaceTitle: {"Workspace menu", "工作区菜单"},
		WelcomeWorkspaceBody: {
			"Click the workspace name at the top-left to open/switch workspaces or create a new one. Right-click it for open/switch, save, new, rename and delete actions.",
			"点击左上角的工作区名称可打开/切换或新建工作区。右键点击该名称可打开/切换、保存、新建、重命名或删除工作区。",
		},
		WelcomeHelpTitle: {"Help and shortcuts", "帮助与快捷键"},
		WelcomeHelpBody: {
			"Press F1 at any time for the full guide. Drag the empty top chrome to move the window; the buttons on the right minimize, maximize or close it.",
			"随时按 F1 查看完整指南。拖动顶部空白区域可移动窗口；右上角按钮可最小化、最大化或关闭窗口。",
		},
		WelcomeDontShowAgain: {"Don't show again", "不再显示"},
		WelcomeLanguage:      {"Language", "语言"},
		WelcomeStar:          {"Star on GitHub", "在 GitHub 上加星"},

		// Shared dialog actions.
		CommonSaving: {"Saving…", "正在保存…"},
		CommonCancel: {"Cancel", "取消"},
		CommonSave:   {"Save", "保存"},

		// Kanban.
		BlockKanban:               {"Kanban", "看板"},
		KanbanSubtitle:            {"Columns and cards saved in this block", "列与卡片保存在此区块中"},
		KanbanAddColumn:           {"Add column", "添加列"},
		KanbanAddCardFormat:       {"Add card to %s", "向 %s 添加卡片"},
		KanbanColumnActionsFormat: {"Column actions for %s", "%s 的列操作"},
		KanbanCardActionsFormat:   {"Card actions for %s", "%s 的卡片操作"},
		KanbanColumnLabelFormat:   {"Column: %s", "列：%s"},
		KanbanCardLabelFormat:     {"Card: %s", "卡片：%s"},
		KanbanBoardSummaryFormat:  {"Columns: %d · Cards: %d", "列：%d · 卡片：%d"},
		KanbanCardCountFormat:     {"Cards: %d", "卡片：%d"},
		KanbanNewColumnTitle:      {"New column", "新建列"},
		KanbanRenameColumnTitle:   {"Rename column", "重命名列"},
		KanbanAddCardTitle:        {"Add card", "添加卡片"},
		KanbanEditCardTitle:       {"Edit card", "编辑卡片"},
		KanbanColumnName:          {"Column name", "列名称"},
		KanbanCardText:            {"Card text", "卡片文本"},
		KanbanEditCard:            {"Edit card text", "编辑卡片文本"},
		KanbanDeleteCard:          {"Delete card", "删除卡片"},
		KanbanRenameColumn:        {"Rename column", "重命名列"},
		KanbanDeleteColumn:        {"Delete column and its cards", "删除列及其卡片"},
		KanbanMoveLeft:            {"Move left", "向左移动"},
		KanbanMoveRight:           {"Move right", "向右移动"},
		KanbanEmptyTitle:          {"No columns yet", "还没有列"},
		KanbanEmptyBody:           {"Add a column to start planning in this block.", "添加一列，在此区块中开始规划。"},
		KanbanErrorTitle:          {"Kanban data could not be read", "无法读取看板数据"},
		KanbanErrorBody:           {"The saved board is invalid, too large, or from an unknown version. The original data is kept until you add a column or reset the board.", "保存的看板无效、过大或版本未知。在你添加列或重置看板之前，原始数据会保留。"},
		KanbanReset:               {"Reset board", "重置看板"},
		KanbanUntitledColumn:      {"Untitled column", "未命名列"},
		KanbanUntitledCard:        {"Untitled card", "未命名卡片"},
		KanbanDefaultToDo:         {"To do", "待办"},
		KanbanDefaultInProgress:   {"In progress", "进行中"},
		KanbanDefaultDone:         {"Done", "已完成"},
		KanbanLimitReached:        {"This board has reached its column, card, or size limit.", "此看板已达到列数、卡片数或大小上限。"},
		KanbanSaveFailed:          {"Could not save Kanban changes; the last saved board is shown.", "无法保存看板更改；已显示上次保存的看板。"},

		// Terminal session selector.
		SessionSelectorTitle:          {"Terminal sessions", "终端会话"},
		SessionSelectorSubtitle:       {"Durable shell jobs this terminal manages", "此终端管理的持久化 Shell 任务"},
		SessionSelectorClose:          {"Close terminal sessions", "关闭终端会话"},
		SessionSelectorReload:         {"Reload terminal sessions", "重新加载终端会话"},
		SessionSelectorLoading:        {"Loading terminal sessions…", "正在加载终端会话…"},
		SessionSelectorEmptyTitle:     {"No terminal sessions", "没有终端会话"},
		SessionSelectorEmptyBody:      {"Durable shell jobs started on a remote connection show here.", "在远程连接上启动的持久化 Shell 任务会显示在这里。"},
		SessionSelectorErrorTitle:     {"Could not load terminal sessions", "无法加载终端会话"},
		SessionSelectorUnavailable:    {"The terminal backend is not connected.", "终端后端未连接。"},
		SessionSelectorUnknownCommand: {"Unknown command", "未知命令"},
		SessionSelectorCount:          {"%d sessions", "%d 个会话"},
		SessionSelectorNewTerminal:    {"New terminal", "新建终端"},
		SessionSelectorWorking:        {"Working…", "处理中…"},
		SessionStateRunning:           {"Running", "运行中"},
		SessionStateAttached:          {"Attached", "已附加"},
		SessionStateStopped:           {"Stopped", "已停止"},
		SessionKindShell:              {"Shell", "Shell"},
		SessionKindTask:               {"Task", "任务"},
		SessionFocus:                  {"Focus block", "聚焦区块"},
		SessionRestart:                {"Restart session", "重启会话"},
		SessionReattach:               {"Re-attach session", "重新附加会话"},
		SessionTerminate:              {"Terminate session", "终止会话"},
		SessionTerminateTitle:         {"Terminate session?", "终止会话？"},
		SessionTerminateBody:          {"This ends “%s” and removes it from the list.", "这会结束“%s”并将其从列表中移除。"},
		SessionTerminateBodyFallback:  {"This ends the session and removes it from the list.", "这会结束该会话并将其从列表中移除。"},
		SessionTerminateConfirm:       {"Terminate", "终止"},
		SessionAttachedBlock:          {"Block %s", "区块 %s"},

		// Canvas.
		BlockCanvas:             {"Canvas", "画布"},
		CanvasSubtitle:          {"Freeform notes and shapes saved in this block", "自由便签与图形保存在此区块中"},
		CanvasHint:              {"Drag an item to move it. Focus an item and use the arrow keys to nudge it; Delete removes it.", "拖动项目可移动。聚焦项目后用方向键微调，按 Delete 删除。"},
		CanvasAddNote:           {"Add note", "添加便签"},
		CanvasAddShape:          {"Add shape", "添加形状"},
		CanvasFit:               {"Fit to canvas", "适应画布"},
		CanvasReset:             {"Reset canvas", "重置画布"},
		CanvasResetTitle:        {"Reset canvas?", "重置画布？"},
		CanvasResetBody:         {"This removes every note and shape from this canvas.", "这会从此画布中移除所有便签和图形。"},
		CanvasResetConfirm:      {"Reset", "重置"},
		CanvasItemActionsFormat: {"Item actions for %s", "%s 的项目操作"},
		CanvasItemLabelFormat:   {"%s: %s at %d, %d", "%s：%s，位置 %d，%d"},
		CanvasKindNote:          {"Note", "便签"},
		CanvasKindShape:         {"Shape", "图形"},
		CanvasEditText:          {"Edit text", "编辑文本"},
		CanvasDeleteItem:        {"Delete item", "删除项目"},
		CanvasTextLabel:         {"Text", "文本"},
		CanvasEmptyTitle:        {"Canvas is empty", "画布为空"},
		CanvasEmptyBody:         {"Add a note or shape to start drawing in this block.", "添加便签或图形，在此区块中开始绘制。"},
		CanvasErrorTitle:        {"Canvas data could not be read", "无法读取画布数据"},
		CanvasErrorBody:         {"The saved scene is invalid, too large, or from an unknown version. The original data is kept until you add an item or reset the canvas.", "保存的场景无效、过大或版本未知。在你添加项目或重置画布之前，原始数据会保留。"},
		CanvasErrorReset:        {"Discard and reset", "丢弃并重置"},
		CanvasSaveFailed:        {"Could not save canvas changes; the last saved scene is shown.", "无法保存画布更改；已显示上次保存的场景。"},
		CanvasLimitReached:      {"This canvas has reached its item or size limit.", "此画布已达到项目数或大小上限。"},
		CanvasUntitled:          {"Untitled", "未命名"},
		CanvasItemCountFormat:   {"Items: %d", "项目：%d"},

		// Notification settings, update notice and terminal bell.
		SettingsNavNotifications:          {"Notifications", "通知"},
		SettingsNotificationsSectionDesc:  {"Control desktop notifications, terminal bell feedback, update alerts, and Zeta's synthesized notification sounds.", "控制桌面通知、终端响铃反馈、更新提醒以及 Zeta 合成的通知提示音。"},
		SettingsNotificationsIntroTitle:   {"How notification sounds work", "通知声音如何工作"},
		SettingsNotificationsIntroBody:    {"Zeta Code reports completion, input-required, and error events via OSC 9/99. Zeta Terminal maps them to its own synthesized completion, waiting, and error tones, and sends the system notification silently while Zeta's tone plays so the OS does not play a second sound. Choose None for the system's native sound; the terminal bell uses the same sound pack. On Linux, system Do Not Disturb settings still apply, and turning Desktop notifications off exports PI_NOTIFICATIONS=off to new terminals.", "Zeta Code 通过 OSC 9/99 上报完成、等待输入和错误事件。Zeta Terminal 会将这些事件映射为自己合成的完成、等待和错误提示音，并在播放自身提示音时静默发送系统通知，避免系统再播放一次声音。选择“无”可改用系统原生提示音；终端响铃也使用同一提示音包。在 Linux 上，系统的“勿扰”设置仍然生效；关闭桌面通知会向新终端导出 PI_NOTIFICATIONS=off。"},
		SettingsNotificationSound:         {"Notification sound pack", "通知提示音包"},
		SettingsNotificationSoundDesc:     {"Tones synthesized in Go for OSC 9/99 notifications and the terminal bell. No external or system audio files are used.", "用于 OSC 9/99 通知和终端响铃的 Go 合成提示音，不使用任何外部或系统音频文件。"},
		SettingsNotificationSoundZeta:     {"Zeta tones", "Zeta 提示音"},
		SettingsNotificationSoundNone:     {"None", "无"},
		SettingsNotificationSoundTest:     {"Play test sound", "播放测试音"},
		SettingsNotificationSoundTestHint: {"Plays the completion tone from the selected pack.", "播放所选提示音包中的完成提示音。"},
		SettingsUpdateNotifications:       {"Update notifications", "更新通知"},
		SettingsUpdateNotificationsDesc:   {"Check for a newer Zeta Terminal release in the background and notify you once per available version. Nothing is installed or opened without your confirmation.", "在后台检查是否有新的 Zeta Terminal 版本，每个可用版本只提醒一次。未经你确认，不会安装任何内容或打开浏览器。"},
		UpdateBannerFormat:                {"Zeta Terminal %s is available.", "Zeta Terminal %s 已发布。"},
		UpdateBannerAction:                {"Review update", "查看更新"},
		UpdateNotificationTitle:           {"Zeta Terminal update available", "Zeta Terminal 有可用更新"},
		UpdateNotificationBody:            {"Version %s is available. Open the Version Manager to review the release.", "版本 %s 已发布。打开版本管理查看发布信息。"},
		TerminalBellIndicator:             {"Terminal bell", "终端响铃"},

		// Version manager and native agents settings.
		SettingsNavManage:                    {"MANAGE", "管理"},
		SettingsNavVersionManager:            {"Version Manager", "版本管理"},
		SettingsNavZetaAgents:                {"Agents", "智能体"},
		SettingsVersionManagerQuick:          {"Manage versions", "管理版本"},
		SettingsVersionManagerDesc:           {"Check for updates and switch versions of Zeta Code, Zeta IDE, and Zeta Terminal. Installs and switches only run when you confirm them.", "检查 Zeta Code、Zeta IDE 与 Zeta Terminal 的更新并切换版本。安装与切换只会在你确认后执行。"},
		SettingsVersionsRefresh:              {"Refresh", "刷新"},
		SettingsVersionsLoading:              {"Loading versions…", "正在加载版本信息…"},
		SettingsVersionsUnavailable:          {"Could not load version information: %s", "无法读取版本信息：%s"},
		SettingsVersionsNoInstalled:          {"No managed versions installed yet.", "尚未安装受管理的版本。"},
		SettingsVersionsCurrentNone:          {"Current: not detected", "当前：未检测到可执行文件"},
		SettingsVersionsCurrentFormat:        {"Current: %s (%s)", "当前版本：%s（%s）"},
		SettingsVersionsVersionUnknown:       {"version unknown", "版本未知"},
		SettingsVersionsSourceManaged:        {"managed", "受管理"},
		SettingsVersionsSourceEnv:            {"environment override", "环境变量覆盖"},
		SettingsVersionsSourceBundled:        {"bundled", "随应用附带"},
		SettingsVersionsSourcePath:           {"PATH", "PATH"},
		SettingsVersionsSourceApp:            {"this app", "当前应用"},
		SettingsVersionsSourceMissing:        {"missing", "未找到"},
		SettingsVersionsActiveFormat:         {"Active managed version: %s", "已启用受管理版本：%s"},
		SettingsVersionsNoActive:             {"No managed version active", "未启用受管理版本"},
		SettingsVersionsNotChecked:           {"Updates not checked yet", "尚未检查更新"},
		SettingsVersionsChecking:             {"Checking for updates…", "正在检查更新…"},
		SettingsVersionsCheckFailed:          {"Could not check for updates: %s", "检查更新失败：%s"},
		SettingsVersionsUpdateAvailable:      {"Update available: %s", "有可用更新：%s"},
		SettingsVersionsUpToDate:             {"Up to date · latest %s", "已是最新：%s"},
		SettingsVersionsLatestFormat:         {"Latest version: %s", "最新版本：%s"},
		SettingsVersionsCheckUpdates:         {"Check updates", "检查更新"},
		SettingsVersionsCheckUpdatesLabel:    {"Check updates for %s", "检查 %s 的更新"},
		SettingsVersionsVersionLabel:         {"%s version", "%s 版本"},
		SettingsVersionsVersionPlaceholder:   {"e.g. 1.5.44", "例如 1.5.44"},
		SettingsVersionsVersionRequired:      {"Enter a version or use Install latest.", "请输入版本号或使用“安装最新版”。"},
		SettingsVersionsInstallLatest:        {"Install latest", "安装最新版"},
		SettingsVersionsInstallLatestLabel:   {"Install the latest %s", "安装最新版 %s"},
		SettingsVersionsInstall:              {"Install", "安装"},
		SettingsVersionsInstallLabel:         {"Install a specific %s version", "安装 %s 的指定版本"},
		SettingsVersionsInstalling:           {"Installing…", "正在安装…"},
		SettingsVersionsActivating:           {"Switching…", "正在切换…"},
		SettingsVersionsUpdating:             {"Preparing update…", "正在准备更新…"},
		SettingsVersionsActivate:             {"Activate", "启用"},
		SettingsVersionsActivateLabel:        {"Activate %s %s", "启用 %s %s"},
		SettingsVersionsActiveBadge:          {"Active", "当前启用"},
		SettingsVersionsConfirmInstall:       {"Install %s %s from npm into Terminal's managed directory?", "确认从 npm 安装 %s %s 到终端的受管理目录？"},
		SettingsVersionsConfirmInstallButton: {"Confirm install", "确认安装"},
		SettingsVersionsCancelConfirm:        {"Cancel", "取消"},
		SettingsVersionsInstalled:            {"Installed %s %s.", "已安装 %s %s。"},
		SettingsVersionsInstallFailed:        {"Could not install: %s", "安装失败：%s"},
		SettingsVersionsActivated:            {"Activated %s %s.", "已启用 %s %s。"},
		SettingsVersionsActivateFailed:       {"Could not switch version: %s", "切换版本失败：%s"},
		SettingsVersionsConfirmTerminal:      {"Open the Zeta Terminal release page in your browser? The running Terminal is not replaced automatically.", "在浏览器中打开 Zeta Terminal 发布页面？不会自动替换正在运行的 Terminal。"},
		SettingsVersionsConfirmTerminalBtn:   {"Confirm and open", "确认并打开"},
		SettingsVersionsOpenRelease:          {"Open release page", "打开发布页面"},
		SettingsVersionsOpenReleaseLabel:     {"Open the Zeta Terminal release page", "打开 Zeta Terminal 发布页面"},
		SettingsVersionsTerminalNote:         {"Updates open the official release page; the running Terminal executable is never overwritten.", "更新会打开官方发布页面；正在运行的 Terminal 可执行文件不会被覆盖。"},
		SettingsVersionsReleaseOpened:        {"Opened the release page in your browser; download and install it manually.", "已在浏览器中打开发布页面；请手动下载并安装。"},
		SettingsVersionsTerminalNoRelease:    {"No release page URL is available.", "没有可用的发布页面地址。"},
		SettingsVersionsUpdateFailed:         {"Could not prepare the update: %s", "更新操作失败：%s"},
		SettingsVersionsToolZetcode:          {"Zeta Code", "Zeta Code"},
		SettingsVersionsToolZetaide:          {"Zeta IDE", "Zeta IDE"},
		SettingsVersionsToolTerminal:         {"Zeta Terminal", "Zeta 终端"},
		SettingsAgentsDescription:            {"Agents and managed CLIs from agents.json: review availability, then explicitly install or uninstall npm packages or official installers.", "管理 agents.json 中的智能体与受管理 CLI：查看可用性，并显式安装或卸载 npm 包或官方安装器。"},
		SettingsAgentsLoading:                {"Loading agents…", "正在加载智能体…"},
		SettingsAgentsUnavailable:            {"Could not load the agent catalog: %s", "无法读取智能体目录：%s"},
		SettingsAgentsEmpty:                  {"No agents are available.", "没有可用的智能体。"},
		SettingsAgentsAvailable:              {"Available", "可用"},
		SettingsAgentsUnavailablePlatform:    {"Unavailable on this platform", "当前平台不可用"},
		SettingsAgentsInstalled:              {"Installed", "已安装"},
		SettingsAgentsNotInstalled:           {"Not installed", "未安装"},
		SettingsAgentsBuiltIn:                {"Built-in", "内置"},
		SettingsAgentsNoPackage:              {"No managed installer for this platform; follow the official installation instructions.", "当前平台没有受管理的安装方式；请按官方说明安装。"},
		SettingsAgentsPlatformsFormat:        {"Platforms: %s", "平台：%s"},
		SettingsAgentsAllPlatforms:           {"All platforms", "所有平台"},
		SettingsAgentsWorking:                {"Working…", "处理中…"},
		SettingsAgentsInstall:                {"Install", "安装"},
		SettingsAgentsInstallLabel:           {"Install %s", "安装 %s"},
		SettingsAgentsUninstall:              {"Uninstall", "卸载"},
		SettingsAgentsUninstallLabel:         {"Uninstall %s", "卸载 %s"},
		SettingsAgentsConfirmInstall:         {"Install %s (%s) into Terminal's managed agents directory?", "确认将 %s（%s）安装到终端的受管理智能体目录？"},
		SettingsAgentsConfirmUninstall:       {"Uninstall %s from Terminal's managed agents directory?", "确认从终端的受管理智能体目录卸载 %s？"},
		SettingsAgentsConfirmInstallButton:   {"Confirm install", "确认安装"},
		SettingsAgentsConfirmUninstallButton: {"Confirm uninstall", "确认卸载"},
		SettingsAgentsCancelConfirm:          {"Cancel", "取消"},
		SettingsAgentsInstalledNotice:        {"Installed %s.", "已安装 %s。"},
		SettingsAgentsUninstalledNotice:      {"Uninstalled %s.", "已卸载 %s。"},
		SettingsAgentsInstallFailed:          {"Could not install the agent component: %s", "安装智能体组件失败：%s"},
		SettingsAgentsUninstallFailed:        {"Could not uninstall the agent component: %s", "卸载智能体组件失败：%s"},

		// Direct SSH connection profiles (connections.json).
		SSHConnTitle:                {"SSH Connections", "SSH 连接"},
		SSHConnHint:                 {"Direct OpenSSH terminal connections stored in connections.json. Zetacode Remote SSH (managed tunnel, remote sessions) is a separate dialog.", "存储在 connections.json 中的直连 OpenSSH 终端连接。Zetacode 远程 SSH（受控隧道、远程会话）位于单独的对话框。"},
		SSHConnLoading:              {"Loading SSH connections…", "正在加载 SSH 连接…"},
		SSHConnEmpty:                {"No SSH connections yet. Add a profile below; profiles are saved in connections.json.", "还没有 SSH 连接。在下方添加配置，配置保存在 connections.json。"},
		SSHConnUnavailable:          {"Could not load SSH connections: %s", "无法加载 SSH 连接：%s"},
		SSHConnListUnavailable:      {"OpenSSH config hosts unavailable: %s", "无法读取 OpenSSH 配置主机：%s"},
		SSHConnRetry:                {"Retry", "重试"},
		SSHConnBackendUnavailable:   {"the wavesrv backend is not connected", "wavesrv 后端尚未连接"},
		SSHConnOpenSSHConfig:        {"OpenSSH config host", "OpenSSH 配置主机"},
		SSHConnAliasOnly:            {"Connections profile (host follows OpenSSH config)", "Connections 配置（主机解析交给 OpenSSH 配置）"},
		SSHConnHidden:               {"Hidden from picker", "在连接选择器中隐藏"},
		SSHConnStatusConnected:      {"Connected", "已连接"},
		SSHConnStatusConnecting:     {"Connecting…", "正在连接…"},
		SSHConnStatusDisconnected:   {"Disconnected", "已断开"},
		SSHConnStatusError:          {"Error", "错误"},
		SSHConnStatusErrorFormat:    {"Error: %s", "错误：%s"},
		SSHConnAddProfile:           {"Add profile", "添加配置"},
		SSHConnEdit:                 {"Edit", "编辑"},
		SSHConnRemove:               {"Remove", "删除"},
		SSHConnEditProfileFormat:    {"Edit SSH connection %s", "编辑 SSH 连接 %s"},
		SSHConnRemoveProfileFormat:  {"Remove SSH connection %s", "删除 SSH 连接 %s"},
		SSHConnFormAddTitle:         {"Add SSH connection", "添加 SSH 连接"},
		SSHConnFormEditTitleFormat:  {"Edit SSH connection %s", "编辑 SSH 连接 %s"},
		SSHConnFormHint:             {"Saved to connections.json through setconnectionsconfig. Fields are merged into the existing profile; passwords and key contents are never stored, read or logged.", "通过 setconnectionsconfig 写入 connections.json。字段会合并到现有配置；密码与密钥内容永远不会被保存、读取或记录。"},
		SSHConnNameLabel:            {"Connection name / alias", "连接名称 / 别名"},
		SSHConnNamePlaceholder:      {"e.g. prod (letters, numbers, dot, dash)", "例如 prod（字母、数字、点、短横线）"},
		SSHConnHostLabel:            {"Host / hostname", "主机 / 主机名"},
		SSHConnHostPlaceholder:      {"e.g. prod.example or 192.0.2.10", "例如 prod.example 或 192.0.2.10"},
		SSHConnUserLabel:            {"SSH user", "SSH 用户"},
		SSHConnPortLabel:            {"SSH port", "SSH 端口"},
		SSHConnIdentityLabel:        {"Identity file path", "身份密钥文件路径"},
		SSHConnIdentityPlaceholder:  {"Path only, e.g. ~/.ssh/id_ed25519", "仅填写路径，例如 ~/.ssh/id_ed25519"},
		SSHConnOrderLabel:           {"Display order", "显示顺序"},
		SSHConnOrderPlaceholder:     {"Optional number", "可选数字"},
		SSHConnStoredHint:           {"Profiles live in connections.json; key files stay on disk and MyGo stores no passwords.", "配置保存在 connections.json；密钥文件留在磁盘上，MyGo 不保存任何密码。"},
		SSHConnInvalidName:          {"Connection names must start with a letter or number and use only letters, numbers, dot and dash (max 100 characters); 'local' is reserved.", "连接名称必须以字母或数字开头，且只能包含字母、数字、点和短横线（最多 100 个字符）；local 为保留名称。"},
		SSHConnInvalidHost:          {"Enter a host name or IP address without spaces, not starting with '-'.", "请输入不含空格、且不以 '-' 开头的主机名或 IP 地址。"},
		SSHConnInvalidUser:          {"Enter an SSH user name without spaces, not starting with '-'.", "请输入不含空格、且不以 '-' 开头的 SSH 用户名。"},
		SSHConnInvalidPort:          {"SSH port must be a whole number between 1 and 65535.", "SSH 端口必须是 1 到 65535 之间的整数。"},
		SSHConnInvalidPath:          {"Identity file path cannot contain control characters (max 4096 characters).", "身份密钥路径不能包含控制字符（最多 4096 个字符）。"},
		SSHConnInvalidOrder:         {"Display order must be a finite number.", "显示顺序必须是有限数字。"},
		SSHConnDuplicateName:        {"An SSH connection named %s already exists; edit it instead.", "名为 %s 的 SSH 连接已存在，请直接编辑它。"},
		SSHConnMutationFailed:       {"Could not update SSH connections: %s", "无法更新 SSH 连接：%s"},
		SSHConnRemoveTitle:          {"Remove SSH connection", "删除 SSH 连接"},
		SSHConnRemoveConfirmFormat:  {"Remove SSH connection %s? Its connections.json entry is deleted; ssh config, key files and running sessions are untouched.", "删除 SSH 连接 %s？仅删除 connections.json 中的条目，不会改动 ssh 配置、密钥文件或正在运行的会话。"},
		SSHConnRemoveAction:         {"Remove connection", "删除连接"},
		SSHConnManage:               {"Manage SSH connections…", "管理 SSH 连接…"},
		SSHConnConnectFailed:        {"Could not connect: %s", "无法连接：%s"},
		SSHConnConnectingFormat:     {"Connecting to %s…", "正在连接 %s…"},
		SSHConnBlockTitleFormat:     {"SSH: %s", "SSH：%s"},
		SSHConnOpenTerminal:         {"Open terminal", "打开终端"},
		SSHConnOpenTerminalFormat:   {"Open a terminal on %s", "在 %s 上打开终端"},
		SSHConnWorkspaceUnavailable: {"the workspace tab is not ready", "工作区标签页尚未就绪"},
	}
	for key, pair := range messages {
		catalog[LocaleEnglish][key] = pair[0]
		catalog[LocaleChinese][key] = pair[1]
	}
}
