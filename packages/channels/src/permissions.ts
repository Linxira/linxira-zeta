/**
 * IM permission levels (Minecraft-style 1–4) for `!` commands.
 *
 * The host computes the level from owner-authored configuration and the
 * adapter-reported sender id. Adapters may describe a sender, but they never
 * choose the effective permission; `system` (4) is host-only and is never
 * accepted from external IM input.
 */

export const CHANNEL_PERMISSION = {
	member: 1,
	admin: 2,
	owner: 3,
	system: 4,
} as const;

export type ChannelPermissionLevel = 0 | 1 | 2 | 3 | 4;

export interface ChannelPermissionConfig {
	/** 服主级 (level 3): owners/controllers, including `!正文!` direct relay. */
	owners?: string[];
	/** 管理员级 (level 2): operational commands such as roleplay/workspace/model. */
	admins?: string[];
}

export function channelPermissionLevel(
	config: ChannelPermissionConfig | undefined,
	senderId: string | undefined,
): ChannelPermissionLevel {
	if (!senderId) return 0;
	if (config?.owners?.includes(senderId)) return CHANNEL_PERMISSION.owner;
	if (config?.admins?.includes(senderId)) return CHANNEL_PERMISSION.admin;
	return CHANNEL_PERMISSION.member;
}

export function channelPermissionName(level: ChannelPermissionLevel): string {
	switch (level) {
		case CHANNEL_PERMISSION.system:
			return "system";
		case CHANNEL_PERMISSION.owner:
			return "owner";
		case CHANNEL_PERMISSION.admin:
			return "admin";
		case CHANNEL_PERMISSION.member:
			return "member";
		default:
			return "untrusted";
	}
}

export function channelPermissionDeniedText(required: ChannelPermissionLevel): string {
	return `⛔ 权限不足：该指令需要 ${required} 级（${channelPermissionName(required)}）权限。/ Permission denied: requires level ${required} (${channelPermissionName(required)}).`;
}

/** `!正文!` owner relay: outer exclamation marks stripped, inner body non-empty. */
export function parseOwnerRelayBody(body: string): string | undefined {
	const trimmed = body.trim();
	if (trimmed.length < 3 || !trimmed.startsWith("!") || !trimmed.endsWith("!")) return undefined;
	// A normal command such as `!help` has no closing `!`; a trailing `!` after
	// a command (e.g. `!help!`) is intentionally the owner relay grammar.
	const inner = trimmed.slice(1, -1).trim();
	return inner.length > 0 ? inner : undefined;
}

/**
 * Required level for a normalized `!`/`@`/`*` command. Unknown `!` commands
 * default to admin so a public member cannot drive the main agent with an
 * arbitrary command; the host can narrow this table later without changing
 * adapter behavior.
 */
export function requiredPermissionForCommand(body: string): ChannelPermissionLevel {
	const trimmed = body.trim();
	if (!trimmed) return CHANNEL_PERMISSION.member;
	const lower = trimmed.toLowerCase();
	if (lower.startsWith("*")) return CHANNEL_PERMISSION.admin;
	if (!lower.startsWith("!") && !lower.startsWith("@")) return CHANNEL_PERMISSION.member;

	const withoutSigil = lower.slice(1);
	const [head = "", ...rest] = withoutSigil.split(/\s+/);
	const sub = rest[0]?.toLowerCase() ?? "";

	if (
		head === "help" ||
		head === "commands" ||
		head === "hello" ||
		head === "helo" ||
		head === "status" ||
		head === "lang" ||
		head === "ping" ||
		head === "version"
	) {
		return CHANNEL_PERMISSION.member;
	}
	if (head === "stop" || head === "abort" || head === "new") {
		return CHANNEL_PERMISSION.admin;
	}
	if (head === "roleplay" || head === "rp") {
		return sub === "status" ? CHANNEL_PERMISSION.member : CHANNEL_PERMISSION.admin;
	}
	if (head === "agent") {
		return sub === "use" ? CHANNEL_PERMISSION.owner : CHANNEL_PERMISSION.admin;
	}
	if (head === "workspace") {
		if (["list", "bindings", "use", "relay", "back", "main", "help", "?"].includes(sub)) {
			return CHANNEL_PERMISSION.admin;
		}
		if (["open", "create", "close", "rename", "bind", "unbind"].includes(sub)) {
			return CHANNEL_PERMISSION.owner;
		}
		return CHANNEL_PERMISSION.admin;
	}
	if (
		head === "model" ||
		head === "session" ||
		head === "work" ||
		head === "draft" ||
		head === "plan" ||
		head === "plan-ultra"
	) {
		return CHANNEL_PERMISSION.admin;
	}
	// Unknown `!` command: admin by default; owner relay is handled separately
	// before this function.
	return CHANNEL_PERMISSION.admin;
}
