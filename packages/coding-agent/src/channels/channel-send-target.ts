/**
 * Target selectors shared by the `channel_send` tool, its session hooks, and
 * the router/host sinks they call.
 *
 * `channel` names a platform (wechat/feishu/telegram/discord/qq/slack) while
 * `instance` names one bot credential. With several bots of one platform the
 * instance is what disambiguates them; when omitted, a call resolves to the
 * current turn's origin instance.
 */
export interface ChannelSendTarget {
	/** Target peer/chat identifier; defaults to the current turn's origin chat. */
	to?: string;
	/** Exact channel instance id (see channel status); disambiguates one platform's bots. */
	instance?: string;
	/** Platform selector; defaults to the current turn's origin platform. */
	channel?: string;
}

/** One outbound file payload accepted by `channel_send` sinks and the channel runtime. */
export interface ChannelSendFile {
	data: Uint8Array;
	name: string;
	mime?: string;
}

/** One agent-initiated push: text and/or a file, plus its optional target selectors. */
export interface ChannelSendRequest extends ChannelSendTarget {
	/** Message body; serves as the caption when a file is attached. */
	text?: string;
	/** Optional file attachment delivered through the channel. */
	file?: ChannelSendFile;
}
