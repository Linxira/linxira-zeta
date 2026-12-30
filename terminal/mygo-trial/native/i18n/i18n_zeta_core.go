// Copyright 2026, Linxira OS contributors.
// SPDX-License-Identifier: Apache-2.0

package i18n

// Keys for the native settings sheet's Zeta Code server, 2FA and IM/channel
// sections. English is the source of truth; both catalogs carry the same set.
const (
	SettingsNavZetaServer   Key = "settings.nav.zetaServer"
	SettingsNavZeta2FA      Key = "settings.nav.zeta2fa"
	SettingsNavZetaChannels Key = "settings.nav.zetaChannels"
	SettingsNavZetaCore     Key = "settings.nav.zetaCore"

	SettingsZetaServerDesc Key = "settings.zeta.serverDesc"
	SettingsZeta2FADesc    Key = "settings.zeta.2faDesc"
	SettingsZetaIMDesc     Key = "settings.zeta.imDesc"

	SettingsZetaOfflineTitle        Key = "settings.zeta.offlineTitle"
	SettingsZetaOfflineBody         Key = "settings.zeta.offlineBody"
	SettingsZetaUnsupported         Key = "settings.zeta.unsupported"
	SettingsZetaLoadFailed          Key = "settings.zeta.loadFailed"
	SettingsZetaMalformedResponse   Key = "settings.zeta.malformedResponse"
	SettingsZetaUnknownError        Key = "settings.zeta.unknownError"
	SettingsZetaOpenSettingsPage    Key = "settings.zeta.openSettingsPage"
	SettingsZetaOpenIMPage          Key = "settings.zeta.openImPage"
	SettingsZetaOpenRemotePage      Key = "settings.zeta.openRemotePage"
	SettingsZetaPagesUnavailable    Key = "settings.zeta.pagesUnavailable"
	SettingsZetaPageOpenFailed      Key = "settings.zeta.pageOpenFailed"
	SettingsZetaServerSectionTitle  Key = "settings.zeta.server.sectionTitle"
	SettingsZetaOnline              Key = "settings.zeta.online"
	SettingsZetaServerVersion       Key = "settings.zeta.server.version"
	SettingsZetaServerPID           Key = "settings.zeta.server.pid"
	SettingsZetaServerHostname      Key = "settings.zeta.server.hostname"
	SettingsZetaServerStarted       Key = "settings.zeta.server.started"
	SettingsZetaServerWebURL        Key = "settings.zeta.server.webUrl"
	SettingsZetaServerGatewayURL    Key = "settings.zeta.server.gatewayUrl"
	SettingsZetaServerPages         Key = "settings.zeta.server.pages"
	SettingsZetaServerPagesReady    Key = "settings.zeta.server.pagesAvailable"
	SettingsZetaServerPagesMissing  Key = "settings.zeta.server.pagesUnavailable"
	SettingsZetaCoreSettings        Key = "settings.zeta.server.coreSettings"
	SettingsZetaBackendEnabled      Key = "settings.zeta.server.backendEnabled"
	SettingsZetaBackendEnabledDesc  Key = "settings.zeta.server.backendEnabledDesc"
	SettingsZetaBackendWorkspace    Key = "settings.zeta.server.backendWorkspace"
	SettingsZetaBackendWorkspaceDsc Key = "settings.zeta.server.backendWorkspaceDesc"
	SettingsZetaApply               Key = "settings.zeta.apply"
	SettingsZetaApplyLabel          Key = "settings.zeta.applyLabel"
	SettingsZetaSettingSaved        Key = "settings.zeta.settingSaved"
	SettingsZetaSaveFailed          Key = "settings.zeta.saveFailed"
	SettingsZetaRemoteSummary       Key = "settings.zeta.server.remoteSummary"
	SettingsZetaRemoteHost          Key = "settings.zeta.server.remoteHost"
	SettingsZetaRemotePublicURL     Key = "settings.zeta.server.remotePublicUrl"
	SettingsZetaRemoteAllowPlain    Key = "settings.zeta.server.remoteAllowPlainHttp"
	SettingsZetaRemoteTLS           Key = "settings.zeta.server.remoteTls"
	SettingsZetaNotSet              Key = "settings.zeta.notSet"
	SettingsZetaLoopbackOnly        Key = "settings.zeta.loopbackOnly"
	SettingsZetaYes                 Key = "settings.zeta.yes"
	SettingsZetaNo                  Key = "settings.zeta.no"
	SettingsZetaTLSEnabled          Key = "settings.zeta.tlsEnabled"
	SettingsZetaTLSDisabled         Key = "settings.zeta.tlsDisabled"
	SettingsZetaRemoteManageHint    Key = "settings.zeta.server.remoteManageHint"

	SettingsZeta2FAStatusTitle       Key = "settings.zeta.2fa.statusTitle"
	SettingsZeta2FAEnrolled          Key = "settings.zeta.2fa.enrolled"
	SettingsZeta2FAEnrolledYes       Key = "settings.zeta.2fa.enrolledYes"
	SettingsZeta2FAEnrolledNo        Key = "settings.zeta.2fa.enrolledNo"
	SettingsZeta2FARequired          Key = "settings.zeta.2fa.required"
	SettingsZeta2FARequiredOn        Key = "settings.zeta.2fa.requiredOn"
	SettingsZeta2FARequiredOff       Key = "settings.zeta.2fa.requiredOff"
	SettingsZeta2FAPending           Key = "settings.zeta.2fa.pending"
	SettingsZeta2FAPendingYes        Key = "settings.zeta.2fa.pendingYes"
	SettingsZeta2FAPendingNo         Key = "settings.zeta.2fa.pendingNo"
	SettingsZeta2FARecovery          Key = "settings.zeta.2fa.recovery"
	SettingsZeta2FAEnrolledAt        Key = "settings.zeta.2fa.enrolledAt"
	SettingsZeta2FAVerifiedUntil     Key = "settings.zeta.2fa.verifiedUntil"
	SettingsZeta2FAPolicyToggle      Key = "settings.zeta.2fa.policyToggle"
	SettingsZeta2FAPolicyToggleDesc  Key = "settings.zeta.2fa.policyToggleDesc"
	SettingsZeta2FAPolicyNeedsEnroll Key = "settings.zeta.2fa.policyNeedsEnroll"
	SettingsZeta2FAPolicyNotice      Key = "settings.zeta.2fa.policyNotice"
	SettingsZeta2FAPolicyFailed      Key = "settings.zeta.2fa.policyFailed"
	SettingsZeta2FAEnroll            Key = "settings.zeta.2fa.enroll"
	SettingsZeta2FAReenroll          Key = "settings.zeta.2fa.reenroll"
	SettingsZeta2FAEnrollDesc        Key = "settings.zeta.2fa.enrollDesc"
	SettingsZeta2FAEnrollHint        Key = "settings.zeta.2fa.enrollHint"
	SettingsZeta2FASecret            Key = "settings.zeta.2fa.secret"
	SettingsZeta2FAOtpauth           Key = "settings.zeta.2fa.otpauth"
	SettingsZeta2FARecoveryCodes     Key = "settings.zeta.2fa.recoveryCodes"
	SettingsZeta2FAExpires           Key = "settings.zeta.2fa.expires"
	SettingsZeta2FAConfirmCode       Key = "settings.zeta.2fa.confirmCode"
	SettingsZeta2FAConfirmCodePh     Key = "settings.zeta.2fa.confirmCodePlaceholder"
	SettingsZeta2FAConfirm           Key = "settings.zeta.2fa.confirm"
	SettingsZeta2FAConfirmEmpty      Key = "settings.zeta.2fa.confirmEmpty"
	SettingsZeta2FACancelEnroll      Key = "settings.zeta.2fa.cancelEnroll"
	SettingsZeta2FAEnrolledNotice    Key = "settings.zeta.2fa.enrolledNotice"
	SettingsZeta2FAEnrollFailed      Key = "settings.zeta.2fa.enrollFailed"
	SettingsZeta2FAConfirmFailed     Key = "settings.zeta.2fa.confirmFailed"
	SettingsZeta2FADisable           Key = "settings.zeta.2fa.disable"
	SettingsZeta2FADisableConfirm    Key = "settings.zeta.2fa.disableConfirm"
	SettingsZeta2FADisableWarning    Key = "settings.zeta.2fa.disableWarning"
	SettingsZeta2FADisableButton     Key = "settings.zeta.2fa.disableButton"
	SettingsZeta2FADisabledNotice    Key = "settings.zeta.2fa.disabledNotice"
	SettingsZeta2FADisableFailed     Key = "settings.zeta.2fa.disableFailed"
	SettingsZetaCancel               Key = "settings.zeta.cancel"

	SettingsZetaChannelsTitle        Key = "settings.zeta.channels.title"
	SettingsZetaChannelsEmpty        Key = "settings.zeta.channels.empty"
	SettingsZetaChannelEnabled       Key = "settings.zeta.channels.enabled"
	SettingsZetaChannelDisabled      Key = "settings.zeta.channels.disabled"
	SettingsZetaChannelRunning       Key = "settings.zeta.channels.running"
	SettingsZetaChannelStopped       Key = "settings.zeta.channels.stopped"
	SettingsZetaChannelNotRunning    Key = "settings.zeta.channels.notRunning"
	SettingsZetaChannelStateFormat   Key = "settings.zeta.channels.stateFormat"
	SettingsZetaChannelErrorFormat   Key = "settings.zeta.channels.errorFormat"
	SettingsZetaChannelConfigured    Key = "settings.zeta.channels.configured"
	SettingsZetaChannelMissingCreds  Key = "settings.zeta.channels.missingCredentials"
	SettingsZetaChannelProfileFormat Key = "settings.zeta.channels.profileFormat"
	SettingsZetaChannelTargetFormat  Key = "settings.zeta.channels.targetFormat"
	SettingsZetaChannelBoundPeersFmt Key = "settings.zeta.channels.boundPeersFormat"
	SettingsZetaChannelQRPending     Key = "settings.zeta.channels.qrPending"
	SettingsZetaChannelEnable        Key = "settings.zeta.channels.enable"
	SettingsZetaChannelDisable       Key = "settings.zeta.channels.disable"
	SettingsZetaChannelEnableLabel   Key = "settings.zeta.channels.enableLabel"
	SettingsZetaChannelDisableLabel  Key = "settings.zeta.channels.disableLabel"
	SettingsZetaChannelEnableNotice  Key = "settings.zeta.channels.enableNotice"
	SettingsZetaChannelDisableNotice Key = "settings.zeta.channels.disableNotice"
	SettingsZetaChannelActionFailed  Key = "settings.zeta.channels.actionFailed"
	SettingsZetaChannelInvalidID     Key = "settings.zeta.channels.invalidId"
	SettingsZetaWorking              Key = "settings.zeta.working"
	SettingsZetaTargetUnavailable    Key = "settings.zeta.targetUnavailable"
	SettingsZetaIMManageHint         Key = "settings.zeta.im.manageHint"
	SettingsZetaIMProfilesTitle      Key = "settings.zeta.im.profilesTitle"
	SettingsZetaIMProfilesEmpty      Key = "settings.zeta.im.profilesEmpty"
	SettingsZetaIMBindingsTitle      Key = "settings.zeta.im.bindingsTitle"
	SettingsZetaIMBindingsEmpty      Key = "settings.zeta.im.bindingsEmpty"
	SettingsZetaIMConversationsTitle Key = "settings.zeta.im.conversationsTitle"
	SettingsZetaIMConversationsEmpty Key = "settings.zeta.im.conversationsEmpty"
	SettingsZetaIMAttached           Key = "settings.zeta.im.attached"
	SettingsZetaIMNotAttached        Key = "settings.zeta.im.notAttached"
	SettingsZetaIMAvailable          Key = "settings.zeta.im.available"
	SettingsZetaIMUnavailable        Key = "settings.zeta.im.unavailable"
	SettingsZetaIMEntrancesFormat    Key = "settings.zeta.im.entrancesFormat"
	SettingsZetaIMConversationFormat Key = "settings.zeta.im.conversationFormat"
	SettingsZetaIMRoleFormat         Key = "settings.zeta.im.roleFormat"
	SettingsZetaIMRoomFormat         Key = "settings.zeta.im.roomFormat"
	SettingsZetaIMProfileFormat      Key = "settings.zeta.im.profileFormat"
	SettingsZetaIMModelFormat        Key = "settings.zeta.im.modelFormat"
	SettingsZetaIMNeedsReviewFormat  Key = "settings.zeta.im.needsReviewFormat"
	SettingsZetaUntitledConversation Key = "settings.zeta.im.untitledConversation"
	SettingsZetaIMRoomMainOnly       Key = "settings.zeta.im.roomMainOnly"
	SettingsZetaIMRoomTeam           Key = "settings.zeta.im.roomTeam"
	SettingsZetaIMRoomMains          Key = "settings.zeta.im.roomMains"
	SettingsZetaIMTargetFormat       Key = "settings.zeta.im.targetFormat"
)

func init() {
	messages := map[Key][2]string{
		SettingsNavZetaServer:   {"Server", "服务器"},
		SettingsNavZeta2FA:      {"2FA", "两步验证"},
		SettingsNavZetaChannels: {"IM / Channels", "IM / 渠道"},
		SettingsNavZetaCore:     {"ZETA CODE CORE", "ZETA CODE 核心"},

		SettingsZetaServerDesc: {"Zeta Code server identity, safe server settings and remote access summary. Terminal never starts a server.", "Zeta Code 服务器身份、安全的服务器设置与远程访问摘要。终端不会启动服务器。"},
		SettingsZeta2FADesc:    {"Remote write protection for the Zeta Code server. Enrollment and policy changes require an explicit action.", "Zeta Code 服务器的远程写入保护。注册与策略更改都需要显式操作。"},
		SettingsZetaIMDesc:     {"Bot instances, Agent Profiles, bindings and conversations from the running Zeta Code server. Credentials are never shown.", "来自运行中 Zeta Code 服务器的机器人实例、Agent 配置、绑定与会话。凭据永远不会显示。"},

		SettingsZetaOfflineTitle:       {"Zeta Code server is offline", "Zeta Code 服务器离线"},
		SettingsZetaOfflineBody:        {"Start `zetacode serve` to manage Zeta Code server settings. Zeta Terminal never starts a server, ports, IM or 2FA by itself.", "请启动 `zetacode serve` 以管理 Zeta Code 服务器设置。Zeta 终端不会自行启动服务器、端口、IM 或两步验证。"},
		SettingsZetaUnsupported:        {"This Zeta Code server does not support %s.", "此 Zeta Code 服务器不支持 %s。"},
		SettingsZetaLoadFailed:         {"Could not load from the Zeta Code server: %s", "无法从 Zeta Code 服务器读取：%s"},
		SettingsZetaMalformedResponse:  {"The Zeta Code server returned an unexpected response.", "Zeta Code 服务器返回了无法识别的响应。"},
		SettingsZetaUnknownError:       {"unknown error", "未知错误"},
		SettingsZetaOpenSettingsPage:   {"Open Settings page", "打开设置页面"},
		SettingsZetaOpenIMPage:         {"Open IM page", "打开 IM 页面"},
		SettingsZetaOpenRemotePage:     {"Open Remote page", "打开远程页面"},
		SettingsZetaPagesUnavailable:   {"The running server does not advertise the scoped pages bundle.", "运行中的服务器未提供受限页面资源。"},
		SettingsZetaPageOpenFailed:     {"Could not open the page: %s", "无法打开页面：%s"},
		SettingsZetaServerSectionTitle: {"Server", "服务器"},
		SettingsZetaOnline:             {"Online", "在线"},
		SettingsZetaServerVersion:      {"Version", "版本"},
		SettingsZetaServerPID:          {"Process ID", "进程 ID"},
		SettingsZetaServerHostname:     {"Host name", "主机名"},
		SettingsZetaServerStarted:      {"Started at", "启动时间"},
		SettingsZetaServerWebURL:       {"Web URL", "Web 地址"},
		SettingsZetaServerGatewayURL:   {"Gateway URL", "网关地址"},
		SettingsZetaServerPages:        {"Scoped pages", "受限页面"},
		SettingsZetaServerPagesReady:   {"Available", "可用"},
		SettingsZetaServerPagesMissing: {"Not built", "未构建"},
		SettingsZetaCoreSettings:       {"Core server settings", "核心服务器设置"},
		SettingsZetaBackendEnabled:     {"Enable backend mode", "启用后端模式"},
		SettingsZetaBackendEnabledDesc: {"Use one shared background backend for this machine on future launches. Stored in the Zeta Code settings through the running server.", "以后启动时为本机使用一个共享的后台后端。通过运行中的服务器保存到 Zeta Code 设置。"},
		SettingsZetaBackendWorkspace:   {"Backend default workspace", "后端默认工作区"},
		SettingsZetaBackendWorkspaceDsc: {"Directory the default backend anchors to. Leave empty to use the stable default workspace.",
			"默认后端所锚定的目录。留空则使用稳定的默认工作区。"},
		SettingsZetaApply:            {"Apply", "应用"},
		SettingsZetaApplyLabel:       {"Apply %s", "应用 %s"},
		SettingsZetaSettingSaved:     {"%s saved.", "%s 已保存。"},
		SettingsZetaSaveFailed:       {"Could not save %s: %s", "无法保存 %s：%s"},
		SettingsZetaRemoteSummary:    {"Remote access", "远程访问"},
		SettingsZetaRemoteHost:       {"Bind host", "绑定主机"},
		SettingsZetaRemotePublicURL:  {"Public URL", "公开地址"},
		SettingsZetaRemoteAllowPlain: {"Plain HTTP beyond loopback", "回环之外的明文 HTTP"},
		SettingsZetaRemoteTLS:        {"TLS listener", "TLS 监听"},
		SettingsZetaNotSet:           {"Not set", "未设置"},
		SettingsZetaLoopbackOnly:     {"Loopback only", "仅回环"},
		SettingsZetaYes:              {"Yes", "是"},
		SettingsZetaNo:               {"No", "否"},
		SettingsZetaTLSEnabled:       {"Enabled", "已启用"},
		SettingsZetaTLSDisabled:      {"Disabled", "已禁用"},
		SettingsZetaRemoteManageHint: {"Pairing, remote tokens and TLS files stay on the Remote page.", "配对、远程令牌与 TLS 文件请在远程页面管理。"},

		SettingsZeta2FAStatusTitle:       {"Two-factor authentication", "两步验证"},
		SettingsZeta2FAEnrolled:          {"Authenticator", "验证器"},
		SettingsZeta2FAEnrolledYes:       {"Enrolled", "已注册"},
		SettingsZeta2FAEnrolledNo:        {"Not enrolled", "未注册"},
		SettingsZeta2FARequired:          {"Remote write policy", "远程写入策略"},
		SettingsZeta2FARequiredOn:        {"Required", "必须验证"},
		SettingsZeta2FARequiredOff:       {"Optional", "可选"},
		SettingsZeta2FAPending:           {"Pending enrollment", "待确认注册"},
		SettingsZeta2FAPendingYes:        {"Awaiting confirmation", "等待确认"},
		SettingsZeta2FAPendingNo:         {"None", "无"},
		SettingsZeta2FARecovery:          {"Recovery codes remaining", "剩余恢复码"},
		SettingsZeta2FAEnrolledAt:        {"Enrolled at", "注册时间"},
		SettingsZeta2FAVerifiedUntil:     {"This session verified until", "本次会话验证有效期至"},
		SettingsZeta2FAPolicyToggle:      {"Require 2FA for remote writes", "远程写入必须通过两步验证"},
		SettingsZeta2FAPolicyToggleDesc:  {"When on, remote write requests need a recent authenticator or recovery code. Turning this on requires an enrolled authenticator.", "开启后，远程写入请求需要最近验证过的验证器或恢复码。开启此项前必须先注册验证器。"},
		SettingsZeta2FAPolicyNeedsEnroll: {"Enroll an authenticator before requiring 2FA.", "请先注册验证器，再要求两步验证。"},
		SettingsZeta2FAPolicyNotice:      {"Two-factor policy updated.", "两步验证策略已更新。"},
		SettingsZeta2FAPolicyFailed:      {"Could not change the 2FA policy: %s", "无法更改两步验证策略：%s"},
		SettingsZeta2FAEnroll:            {"Start enrollment", "开始注册"},
		SettingsZeta2FAReenroll:          {"Start new enrollment", "开始新的注册"},
		SettingsZeta2FAEnrollDesc:        {"Generate a new authenticator secret and one-time recovery codes. The active authenticator stays in effect until you confirm the new code.", "生成新的验证器密钥与一次性恢复码。在确认新验证码之前，当前验证器保持有效。"},
		SettingsZeta2FAEnrollHint:        {"Shown once. Save the secret and recovery codes now; they are cleared when you leave this section or reload.", "仅显示一次。请立即保存密钥与恢复码；离开此分区或重新加载后会被清除。"},
		SettingsZeta2FASecret:            {"Manual secret", "手动密钥"},
		SettingsZeta2FAOtpauth:           {"otpauth URL", "otpauth 地址"},
		SettingsZeta2FARecoveryCodes:     {"Recovery codes", "恢复码"},
		SettingsZeta2FAExpires:           {"Expires", "过期时间"},
		SettingsZeta2FAConfirmCode:       {"Authenticator code", "验证器验证码"},
		SettingsZeta2FAConfirmCodePh:     {"6-digit code", "6 位验证码"},
		SettingsZeta2FAConfirm:           {"Confirm enrollment", "确认注册"},
		SettingsZeta2FAConfirmEmpty:      {"Enter the 6-digit code from the authenticator.", "请输入验证器上的 6 位验证码。"},
		SettingsZeta2FACancelEnroll:      {"Clear enrollment", "清除注册信息"},
		SettingsZeta2FAEnrolledNotice:    {"Two-factor authentication is now enrolled.", "两步验证已完成注册。"},
		SettingsZeta2FAEnrollFailed:      {"Could not start enrollment: %s", "无法开始注册：%s"},
		SettingsZeta2FAConfirmFailed:     {"Could not confirm enrollment: %s", "无法确认注册：%s"},
		SettingsZeta2FADisable:           {"Disable 2FA", "停用两步验证"},
		SettingsZeta2FADisableConfirm:    {"Disable 2FA?", "停用两步验证？"},
		SettingsZeta2FADisableWarning:    {"This erases the authenticator secret, recovery codes and required policy. Remote devices will no longer be challenged until you enroll again.", "这会清除验证器密钥、恢复码与必填策略。在重新注册之前，远程设备将不再被要求验证。"},
		SettingsZeta2FADisableButton:     {"Confirm disable", "确认停用"},
		SettingsZeta2FADisabledNotice:    {"Two-factor authentication is disabled.", "两步验证已停用。"},
		SettingsZeta2FADisableFailed:     {"Could not disable 2FA: %s", "无法停用两步验证：%s"},
		SettingsZetaCancel:               {"Cancel", "取消"},

		SettingsZetaChannelsTitle:        {"Bot instances", "机器人实例"},
		SettingsZetaChannelsEmpty:        {"No bot instances are configured on this server.", "此服务器尚未配置机器人实例。"},
		SettingsZetaChannelEnabled:       {"Enabled", "已启用"},
		SettingsZetaChannelDisabled:      {"Disabled", "已禁用"},
		SettingsZetaChannelRunning:       {"Running", "运行中"},
		SettingsZetaChannelStopped:       {"Stopped", "已停止"},
		SettingsZetaChannelNotRunning:    {"Enabled, but the runtime is not running", "已启用，但运行时未启动"},
		SettingsZetaChannelStateFormat:   {"Runtime state: %s", "运行状态：%s"},
		SettingsZetaChannelErrorFormat:   {"Error: %s", "错误：%s"},
		SettingsZetaChannelConfigured:    {"Configured", "已配置"},
		SettingsZetaChannelMissingCreds:  {"Credentials missing", "缺少凭据"},
		SettingsZetaChannelProfileFormat: {"Agent Profile: %s", "Agent 配置：%s"},
		SettingsZetaChannelTargetFormat:  {"Target: %s", "目标：%s"},
		SettingsZetaChannelBoundPeersFmt: {"Bindings: %d", "绑定数：%d"},
		SettingsZetaChannelQRPending:     {"WeChat QR login pending on the server.", "服务器上有待处理的微信扫码登录。"},
		SettingsZetaChannelEnable:        {"Enable", "启用"},
		SettingsZetaChannelDisable:       {"Disable", "禁用"},
		SettingsZetaChannelEnableLabel:   {"Enable %s", "启用 %s"},
		SettingsZetaChannelDisableLabel:  {"Disable %s", "禁用 %s"},
		SettingsZetaChannelEnableNotice:  {"%s enabled.", "%s 已启用。"},
		SettingsZetaChannelDisableNotice: {"%s disabled. Credentials are kept.", "%s 已禁用，凭据仍保留。"},
		SettingsZetaChannelActionFailed:  {"Could not update %s: %s", "无法更新 %s：%s"},
		SettingsZetaChannelInvalidID:     {"instance ID is not valid", "实例 ID 无效"},
		SettingsZetaWorking:              {"Working…", "处理中…"},
		SettingsZetaTargetUnavailable:    {"Target unavailable: %s", "目标不可用：%s"},
		SettingsZetaIMManageHint:         {"Credentials, QR login, Agent Profile controls and binding edits open in the scoped IM page. Enable or disable here takes effect immediately.", "凭据、扫码登录、Agent 配置与绑定编辑请在受限 IM 页面操作。此处的启用或禁用会立即生效。"},
		SettingsZetaIMProfilesTitle:      {"Agent Profiles", "Agent 配置"},
		SettingsZetaIMProfilesEmpty:      {"No Agent Profiles are configured on this server.", "此服务器尚未配置 Agent 配置。"},
		SettingsZetaIMBindingsTitle:      {"Chat bindings", "聊天绑定"},
		SettingsZetaIMBindingsEmpty:      {"No chat bindings are configured on this server.", "此服务器尚未配置聊天绑定。"},
		SettingsZetaIMConversationsTitle: {"Conversations", "会话"},
		SettingsZetaIMConversationsEmpty: {"No conversations are available for binding.", "没有可用于绑定的会话。"},
		SettingsZetaIMAttached:           {"Attached", "已附加"},
		SettingsZetaIMNotAttached:        {"Not attached", "未附加"},
		SettingsZetaIMAvailable:          {"Available", "可用"},
		SettingsZetaIMUnavailable:        {"Unavailable", "不可用"},
		SettingsZetaIMEntrancesFormat:    {"Entrances: %d", "入口数：%d"},
		SettingsZetaIMConversationFormat: {"Conversation: %s", "会话：%s"},
		SettingsZetaIMRoleFormat:         {"Role: %s", "角色：%s"},
		SettingsZetaIMRoomFormat:         {"Room: %s", "房间：%s"},
		SettingsZetaIMProfileFormat:      {"Agent Profile: %s", "Agent 配置：%s"},
		SettingsZetaIMModelFormat:        {"Model: %s/%s", "模型：%s/%s"},
		SettingsZetaIMNeedsReviewFormat:  {"Needs review: %s", "需要检查：%s"},
		SettingsZetaUntitledConversation: {"Untitled conversation", "未命名会话"},
		SettingsZetaIMRoomMainOnly:       {"Main only", "仅主会话"},
		SettingsZetaIMRoomTeam:           {"Team group", "Team 群组"},
		SettingsZetaIMRoomMains:          {"Main peers", "主会话同伴"},
		SettingsZetaIMTargetFormat:       {"Target: %s", "目标：%s"},
	}
	for key, pair := range messages {
		catalog[LocaleEnglish][key] = pair[0]
		catalog[LocaleChinese][key] = pair[1]
	}
}
