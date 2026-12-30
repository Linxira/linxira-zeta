/**
 * Thin `/im bind` / `/channels bind` shortcut over the persisted IM binding
 * API. It reuses `RuntimeSettingsClient.saveBinding` (and therefore the
 * `/api/im/conversations`, `/attach`, `/api/im/bindings` sequence) so there is
 * no second store, route or scheduler; a bare `/im` still opens the full IM
 * runtime settings page.
 */
import { targetKey, type ImBinding, type ImBindingRole, type ImRoomMode } from "../../channels/im-config";
import {
	RuntimeSettingsClient,
	type BindingDraft,
	type ImRuntimeSnapshot,
	type RuntimeConversation,
} from "../../modes/components/runtime-settings-client";

export const IM_QUICK_BIND_USAGE = [
	"Usage: /im bind --chat <chat-id> [options]",
	"",
	"Binds one IM chat to an eligible conversation (a main agent or a direct",
	"long-term child subagent). With no target selector, the current session is",
	"used; bare `/im bind` lists the eligible conversations.",
	"",
	"  /im bind                                   list eligible conversations and bot instances",
	"  /im bind --chat <chat-id>                  bind the current session (single instance/profile inferred)",
	"  /im bind --chat <id> --conversation <ref>  select by conversation id, name, or #index",
	"  /im bind --chat <id> --agent <id|name>     select a main or direct long-term child agent",
	"",
	"Options:",
	"  --instance <id>        bot instance (required when more than one instance is configured)",
	"  --profile <id>         Agent Profile (defaults to the conversation or instance profile)",
	"  --role <role>          answer (default), mention, or observe",
	"  --thread <id>          optional thread id",
	"  --user <id>            optional sender id",
	"  --room <mode>          main (default), team, or mains",
	"",
	"An existing binding for the same instance/chat/thread/sender is updated in place.",
	"Bare /im or /channels still opens the full IM runtime settings page.",
].join("\n");

export interface ImQuickBindOptions {
	readonly conversation?: string;
	readonly agent?: string;
	readonly instance?: string;
	readonly profile?: string;
	readonly chatId?: string;
	readonly threadId?: string;
	readonly userId?: string;
	readonly role?: ImBindingRole;
	readonly room?: ImRoomMode | "main";
	readonly list: boolean;
	readonly help: boolean;
}

export type ImQuickBindParseResult =
	| { readonly ok: true; readonly options: ImQuickBindOptions }
	| { readonly ok: false; readonly error: string };

const VALUE_FLAGS: Readonly<Record<string, keyof ImQuickBindOptions>> = {
	"--conversation": "conversation",
	"--conv": "conversation",
	"--agent": "agent",
	"--instance": "instance",
	"--profile": "profile",
	"--chat": "chatId",
	"--thread": "threadId",
	"--user": "userId",
	"--sender": "userId",
	"--role": "role",
	"--room": "room",
};

function parseRole(value: string): ImBindingRole | undefined {
	const role = value.trim().toLowerCase();
	return role === "answer" || role === "mention" || role === "observe" ? role : undefined;
}

function parseRoom(value: string): ImRoomMode | "main" | undefined {
	const room = value.trim().toLowerCase();
	if (room === "main" || room === "none") return "main";
	return room === "team" || room === "mains" ? room : undefined;
}

/** Parse `/im bind` arguments and fail closed on unknown flags/values. */
export function parseImQuickBindArgs(args: readonly string[]): ImQuickBindParseResult {
	const tokens = args.map(token => token.trim()).filter(Boolean);
	if (tokens.length === 0) {
		return {
			ok: true,
			options: { list: true, help: false },
		};
	}
	const first = tokens[0]!.toLowerCase();
	if ((first === "list" || first === "ls") && tokens.length === 1) {
		return { ok: true, options: { list: true, help: false } };
	}
	if ((first === "help" || first === "-h" || first === "--help") && tokens.length === 1) {
		return { ok: true, options: { list: false, help: true } };
	}
	const values: Partial<Record<keyof ImQuickBindOptions, string>> = {};
	let positional: string | undefined;
	for (let index = 0; index < tokens.length; index += 1) {
		const token = tokens[index]!;
		if (!token.startsWith("-")) {
			if (positional !== undefined) return { ok: false, error: `Unexpected argument: ${token}` };
			positional = token;
			continue;
		}
		const equals = token.indexOf("=");
		const flag = equals === -1 ? token : token.slice(0, equals);
		const key = VALUE_FLAGS[flag];
		if (!key) return { ok: false, error: `Unknown option: ${flag}` };
		const inline = equals === -1 ? undefined : token.slice(equals + 1).trim();
		let value = inline;
		if (value === undefined) {
			const next = tokens[index + 1];
			if (next === undefined || next.startsWith("-")) return { ok: false, error: `Missing value for ${flag}` };
			value = next.trim();
			index += 1;
		}
		if (!value) return { ok: false, error: `Missing value for ${flag}` };
		values[key] = value;
	}
	if (positional !== undefined) {
		if (values.conversation !== undefined || values.agent !== undefined) {
			return { ok: false, error: "Use either a positional conversation or --conversation/--agent, not both" };
		}
		values.conversation = positional;
	}
	if (values.conversation !== undefined && values.agent !== undefined) {
		return { ok: false, error: "Use either --conversation or --agent, not both" };
	}
	let role: ImBindingRole | undefined;
	if (values.role !== undefined) {
		role = parseRole(values.role);
		if (!role) return { ok: false, error: 'Invalid --role; expected "answer", "mention" or "observe"' };
	}
	let room: ImRoomMode | "main" | undefined;
	if (values.room !== undefined) {
		room = parseRoom(values.room);
		if (!room) return { ok: false, error: 'Invalid --room; expected "main", "team" or "mains"' };
	}
	return {
		ok: true,
		options: {
			...(values.conversation !== undefined ? { conversation: values.conversation } : {}),
			...(values.agent !== undefined ? { agent: values.agent } : {}),
			...(values.instance !== undefined ? { instance: values.instance } : {}),
			...(values.profile !== undefined ? { profile: values.profile } : {}),
			...(values.chatId !== undefined ? { chatId: values.chatId } : {}),
			...(values.threadId !== undefined ? { threadId: values.threadId } : {}),
			...(values.userId !== undefined ? { userId: values.userId } : {}),
			...(role ? { role } : {}),
			...(room ? { room } : {}),
			list: false,
			help: false,
		},
	};
}

/** Main agents, direct long-term child subagents, and legacy native/bot conversations are valid targets. */
export function isEligibleQuickBindConversation(
	conversation: Pick<RuntimeConversation, "agentKind" | "longTerm" | "parentId">,
): boolean {
	if (conversation.agentKind === "sub") {
		return (
			conversation.longTerm === true &&
			typeof conversation.parentId === "string" &&
			conversation.parentId.trim() !== ""
		);
	}
	return true;
}

function conversationKind(conversation: Pick<RuntimeConversation, "agentKind" | "longTerm" | "parentId">): string {
	if (conversation.agentKind === "main") return "main";
	if (conversation.agentKind === "sub")
		return `direct long-term child${conversation.parentId ? ` of ${conversation.parentId}` : ""}`;
	return "conversation";
}

function conversationReason(reason: string | undefined): string {
	switch (reason) {
		case "session-running":
			return "the conversation is live in Pages/TUI; close it there before attaching IM";
		case "session-owned-elsewhere":
			return "another zeta process owns the conversation transcript";
		case "workspace-not-registered":
			return "its workspace is not registered";
		case "ambiguous-session-id":
			return "the conversation id is ambiguous";
		case "missing-target":
			return "the conversation has no workspace target";
		default:
			return reason && reason.trim() !== "" ? reason : "unavailable";
	}
}

function labelOf(value: string | undefined): string {
	return value?.replace(/[\r\n]+/g, " ").trim() || "(unnamed)";
}

function conversationLabel(conversation: RuntimeConversation): string {
	return `${labelOf(conversation.name)} [${conversation.id}]`;
}

/** List the eligible conversations and bind inputs; never writes anything. */
export function formatImQuickBindListing(
	snapshot: ImRuntimeSnapshot,
	options: { readonly currentConversationId?: string; readonly currentAgentId?: string } = {},
): string {
	const eligible = snapshot.conversations.filter(isEligibleQuickBindConversation);
	const currentIds = [options.currentConversationId, options.currentAgentId].filter(
		(id): id is string => typeof id === "string" && id.trim() !== "",
	);
	const lines: string[] = ["Quick IM bind — eligible conversations (main or direct long-term child agent):"];
	if (eligible.length === 0) {
		lines.push("  (none) Start a session or a long-term subagent, send one message, then run /im bind again.");
	} else {
		for (let index = 0; index < eligible.length; index += 1) {
			const conversation = eligible[index]!;
			const state = conversation.available
				? "available"
				: `unavailable (${conversationReason(conversation.reason)})`;
			const current = currentIds.includes(conversation.id) ? " · current session" : "";
			lines.push(
				`  ${index + 1}. ${conversationLabel(conversation)} · ${conversationKind(conversation)} · ${labelOf(conversation.targetDisplay)} · ${conversation.attached ? "attached" : "not attached"} · ${state}${current}`,
			);
		}
	}
	lines.push("", "Bot instances:");
	if (snapshot.instances.length === 0) {
		lines.push("  (none — configure one in the IM runtime settings with /channels)");
	} else {
		for (const instance of snapshot.instances) {
			lines.push(
				`  - ${instance.id} (${instance.platform}, ${labelOf(instance.label)}) → profile ${instance.agentProfile}${instance.enabled ? "" : " · disabled"}`,
			);
		}
	}
	lines.push("", "Agent Profiles:");
	if (snapshot.profiles.length === 0) {
		lines.push("  (none)");
	} else {
		for (const profile of snapshot.profiles) {
			lines.push(`  - ${profile.id} (${labelOf(profile.label)}) · ${targetKey(profile.location)}`);
		}
	}
	if (currentIds.length > 0) {
		const matches = currentIds
			.map(id => {
				const index = eligible.findIndex(conversation => conversation.id === id);
				return `${id}${index >= 0 ? ` (#${index + 1})` : " (not in the eligible conversation list; pass --conversation)"}`;
			})
			.join(" / ");
		lines.push("", `Current session: ${matches}`);
	}
	lines.push(
		"",
		"Minimal bind: /im bind --chat <chat-id> [--conversation <id|name|#n>] [--agent <id|name>] [--instance <id>] [--profile <id>] [--role answer|mention|observe]",
		"Run /im bind help for all options.",
	);
	return lines.join("\n");
}

export interface ImQuickBindSuccess {
	readonly existing: boolean;
	readonly instanceId: string;
	readonly chatId: string;
	readonly threadId: string;
	readonly userId: string;
	readonly conversationName: string;
	readonly profileLabel: string;
	readonly role: ImBindingRole;
	readonly room?: ImRoomMode;
}

/** Successful quick-bind message; never includes credentials or internal binding ids. */
export function formatImQuickBindSuccess(result: ImQuickBindSuccess): string {
	const target = `${result.instanceId}:${result.chatId}${result.threadId ? `/${result.threadId}` : ""}${result.userId ? ` @${result.userId}` : ""}`;
	const room = result.room ? ` · room ${result.room}` : "";
	return `${result.existing ? "Updated" : "Bound"} IM chat ${target} → ${result.conversationName} (${result.profileLabel} · ${result.role}${room}).`;
}

export interface ImQuickBindResolved extends ImQuickBindSuccess {
	readonly ok: true;
	readonly draft: BindingDraft;
}

export interface ImQuickBindFailure {
	readonly ok: false;
	readonly error: string;
	readonly showListing?: boolean;
}

export type ImQuickBindResolution = ImQuickBindResolved | ImQuickBindFailure;

function findByNameOrId<T>(
	rows: readonly T[],
	selector: string,
	idOf: (row: T) => string,
	labelOf: (row: T) => string,
): { ok: true; row: T } | { ok: false; error: string } {
	const needle = selector.trim();
	const lower = needle.toLowerCase();
	const byId = rows.filter(row => idOf(row) === needle);
	if (byId.length === 1) return { ok: true, row: byId[0]! };
	const byLabel = rows.filter(row => labelOf(row).toLowerCase() === lower);
	if (byLabel.length === 1) return { ok: true, row: byLabel[0]! };
	const byPartial = rows.filter(
		row => idOf(row).toLowerCase().includes(lower) || labelOf(row).toLowerCase().includes(lower),
	);
	if (byPartial.length === 1) return { ok: true, row: byPartial[0]! };
	if ([...byId, ...byLabel, ...byPartial].length > 1) {
		const names = [...new Set([...byId, ...byLabel, ...byPartial].map(row => `${idOf(row)} (${labelOf(row)})`))];
		return { ok: false, error: `Ambiguous selector "${selector}"; matches: ${names.join(", ")}` };
	}
	return { ok: false, error: `No match for "${selector}"` };
}

function selectConversation(
	snapshot: ImRuntimeSnapshot,
	selector: string,
): { ok: true; conversation: RuntimeConversation } | { ok: false; error: string } {
	const eligible = snapshot.conversations.filter(isEligibleQuickBindConversation);
	const needle = selector.trim();
	const indexMatch = /^#?(\d+)$/.exec(needle);
	if (indexMatch) {
		const index = Number.parseInt(indexMatch[1]!, 10) - 1;
		if (index >= 0 && index < eligible.length) return { ok: true, conversation: eligible[index]! };
	}
	const exact = eligible.find(conversation => conversation.id === needle);
	if (exact) return { ok: true, conversation: exact };
	const found = findByNameOrId(
		eligible,
		needle,
		conversation => conversation.id,
		conversation => conversation.name,
	);
	if (found.ok) return { ok: true, conversation: found.row };
	const known = snapshot.conversations.find(conversation => conversation.id === needle);
	if (known && !isEligibleQuickBindConversation(known)) {
		return {
			ok: false,
			error: `Conversation "${conversationLabel(known)}" is not an eligible IM binding target; bind a main or direct long-term child subagent.`,
		};
	}
	return { ok: false, error: found.error };
}

function selectAgent(
	snapshot: ImRuntimeSnapshot,
	selector: string,
): { ok: true; conversation: RuntimeConversation } | { ok: false; error: string } {
	const agents = snapshot.conversations.filter(
		conversation => conversation.agentKind !== undefined && isEligibleQuickBindConversation(conversation),
	);
	const found = findByNameOrId(
		agents,
		selector,
		conversation => conversation.id,
		conversation => conversation.name,
	);
	if (found.ok) return { ok: true, conversation: found.row };
	const blocked = snapshot.conversations.find(conversation => conversation.id === selector.trim());
	if (blocked && !isEligibleQuickBindConversation(blocked)) {
		return {
			ok: false,
			error: `Agent "${conversationLabel(blocked)}" is an ordinary subagent; IM binds a main or direct long-term child subagent.`,
		};
	}
	return {
		ok: false,
		error: `${found.error}. Eligible agents: ${agents.map(conversation => conversation.id).join(", ") || "(none)"}`,
	};
}

function hasControlChars(value: string): boolean {
	return /[\u0000-\u001f\u007f]/.test(value);
}

/** Resolve quick-bind arguments against the live snapshot; pure and write-free. */
export function resolveImQuickBind(
	snapshot: ImRuntimeSnapshot,
	options: ImQuickBindOptions,
	currentConversationId?: string,
	currentAgentId?: string,
): ImQuickBindResolution {
	let conversation: RuntimeConversation | undefined;
	if (options.conversation !== undefined) {
		const selected = selectConversation(snapshot, options.conversation);
		if (!selected.ok) return { ok: false, error: selected.error };
		conversation = selected.conversation;
	} else if (options.agent !== undefined) {
		const selected = selectAgent(snapshot, options.agent);
		if (!selected.ok) return { ok: false, error: selected.error };
		conversation = selected.conversation;
	} else {
		const currentIds = [currentConversationId, currentAgentId].filter(
			(id): id is string => typeof id === "string" && id.trim() !== "",
		);
		const matches = currentIds
			.map(id => snapshot.conversations.find(row => row.id === id && isEligibleQuickBindConversation(row)))
			.filter((row): row is RuntimeConversation => row !== undefined);
		conversation = matches.find(row => row.available) ?? matches[0];
		if (!conversation) {
			if (currentIds.length > 0) {
				return {
					ok: false,
					error: `Current session (${currentIds.join(", ")}) is not an eligible IM conversation. Pass --conversation <id|name|#n> or --agent <id|name>.`,
					showListing: true,
				};
			}
			return {
				ok: false,
				error: "No target conversation selected. Pass --conversation <id|name|#n> or --agent <id|name>.",
				showListing: true,
			};
		}
	}
	if (!conversation.available) {
		return {
			ok: false,
			error: `Conversation "${conversationLabel(conversation)}" is unavailable: ${conversationReason(conversation.reason)}.`,
		};
	}

	let instance: ImRuntimeSnapshot["instances"][number] | undefined;
	if (options.instance !== undefined) {
		const selected = findByNameOrId(
			snapshot.instances,
			options.instance,
			instance => instance.id,
			instance => instance.label,
		);
		if (!selected.ok) {
			return {
				ok: false,
				error: `Unknown bot instance: ${selected.error}. Available: ${snapshot.instances.map(row => row.id).join(", ") || "(none)"}`,
			};
		}
		instance = selected.row;
	} else if (snapshot.instances.length === 1) {
		instance = snapshot.instances[0];
	} else if (snapshot.instances.length === 0) {
		return { ok: false, error: "No bot instances configured. Add one in the IM runtime settings (/channels)." };
	} else {
		const preferred = options.profile ?? conversation.agentProfileId;
		const matches = preferred
			? snapshot.instances.filter(candidate => candidate.agentProfile === preferred)
			: snapshot.instances;
		if (preferred && matches.length === 1) {
			instance = matches[0];
		} else {
			return {
				ok: false,
				error: `Multiple bot instances are configured; pass --instance <id>. Available: ${snapshot.instances.map(row => row.id).join(", ")}`,
			};
		}
	}

	const profileSelector = options.profile ?? conversation.agentProfileId ?? instance.agentProfile;
	if (!profileSelector) {
		return {
			ok: false,
			error: `No Agent Profile selected. Available: ${snapshot.profiles.map(row => row.id).join(", ") || "(none)"}`,
		};
	}
	const selectedProfile = findByNameOrId(
		snapshot.profiles,
		profileSelector,
		profile => profile.id,
		profile => profile.label,
	);
	if (!selectedProfile.ok) {
		return {
			ok: false,
			error: `Unknown Agent Profile: ${selectedProfile.error}. Available: ${snapshot.profiles.map(row => row.id).join(", ") || "(none)"}`,
		};
	}
	const profile = selectedProfile.row;
	if (conversation.agentProfileId && conversation.agentProfileId !== profile.id) {
		return {
			ok: false,
			error: `Conversation "${conversation.name}" locks its Agent Profile to ${conversation.agentProfileId}.`,
		};
	}
	if (instance.agentProfile !== profile.id) {
		return {
			ok: false,
			error: `Instance "${instance.id}" routes only to Agent Profile ${instance.agentProfile}; select a matching instance or profile.`,
		};
	}
	if (!conversation.targetKey || conversation.targetKey !== targetKey(profile.location)) {
		return {
			ok: false,
			error: `Conversation target (${conversation.targetKey ?? conversation.targetDisplay}) differs from Agent Profile target (${targetKey(profile.location)}).`,
		};
	}

	const chatId = options.chatId?.trim() ?? "";
	if (!chatId) {
		return { ok: false, error: "Missing --chat <chat-id>. Run /im bind to list conversations and usage." };
	}
	if (hasControlChars(chatId)) return { ok: false, error: "Chat id must not contain control characters." };
	const threadId = options.threadId?.trim() ?? "";
	const userId = options.userId?.trim() ?? "";
	if (threadId && hasControlChars(threadId))
		return { ok: false, error: "Thread id must not contain control characters." };
	if (userId && hasControlChars(userId)) return { ok: false, error: "Sender id must not contain control characters." };

	const entranceKey = (binding: Pick<ImBinding, "instanceId" | "chatId" | "threadId" | "userId">): string =>
		`${binding.instanceId}\u0000${binding.chatId}\u0000${binding.threadId ?? ""}\u0000${binding.userId ?? ""}`;
	const key = `${instance.id}\u0000${chatId}\u0000${threadId}\u0000${userId}`;
	const matches = snapshot.bindings.filter(binding => entranceKey(binding) === key);
	let existing: ImBinding | undefined;
	if (options.role !== undefined) {
		existing = matches.find(binding => binding.role === options.role);
		if (!existing && matches.length === 1) existing = matches[0];
	} else {
		existing = matches.find(binding => binding.role === "answer");
		if (!existing && matches.length === 1) existing = matches[0];
	}
	if (!existing && matches.length > 1) {
		return {
			ok: false,
			error: `Multiple bindings exist for ${instance.id}:${chatId}; pass --role answer|mention|observe to choose one.`,
		};
	}
	const role: ImBindingRole = options.role ?? existing?.role ?? "answer";
	const room: ImRoomMode | undefined = options.room === "main" ? undefined : (options.room ?? existing?.room);
	const draft: BindingDraft = {
		...(existing ? { id: existing.id } : {}),
		instanceId: instance.id,
		chatId,
		threadId,
		userId,
		agentProfileId: profile.id,
		conversationId: conversation.id,
		role,
		...(room ? { room } : {}),
		...(existing?.lang ? { lang: existing.lang } : {}),
	};
	return {
		ok: true,
		existing: existing !== undefined,
		draft,
		instanceId: instance.id,
		chatId,
		threadId,
		userId,
		conversationName: labelOf(conversation.name),
		profileLabel: labelOf(profile.label),
		role,
		...(room ? { room } : {}),
	};
}

export interface ImQuickBindContext {
	showStatus(message: string): void;
	showError(message: string): void;
	presentCommandOutput(factory: () => string): void;
}

export interface ImQuickBindDeps {
	/** Test seam: a stub RuntimeSettingsClient or a preconfigured client. */
	client?: RuntimeSettingsClient;
	/** Session id of the invoking TUI conversation; used when no target selector is given. */
	currentConversationId?: string;
	/** Registry agent id of the invoking session (e.g. `Main`); fallback for the current target. */
	currentAgentId?: string;
}

function messageOf(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

/**
 * Run `/im bind` against the local serve through the existing runtime settings
 * client. Bare `bind` lists; a bind writes through `saveBinding` only after
 * resolving and validating the target. The client is created without
 * `allowHostStart`, preserving ADR-0139 discovery/start semantics.
 */
export async function runImQuickBindAction(
	ctx: ImQuickBindContext,
	args: readonly string[],
	deps: ImQuickBindDeps = {},
): Promise<void> {
	const parsed = parseImQuickBindArgs(args);
	if (!parsed.ok) {
		ctx.showError(`${parsed.error}\n\n${IM_QUICK_BIND_USAGE}`);
		return;
	}
	if (parsed.options.help) {
		ctx.presentCommandOutput(() => IM_QUICK_BIND_USAGE);
		return;
	}
	const client = deps.client ?? new RuntimeSettingsClient();
	try {
		const snapshot = await client.im();
		const listingOptions: { currentConversationId?: string; currentAgentId?: string } = {};
		if (deps.currentConversationId) listingOptions.currentConversationId = deps.currentConversationId;
		if (deps.currentAgentId) listingOptions.currentAgentId = deps.currentAgentId;
		if (parsed.options.list) {
			ctx.presentCommandOutput(() => formatImQuickBindListing(snapshot, listingOptions));
			return;
		}
		const resolved = resolveImQuickBind(snapshot, parsed.options, deps.currentConversationId, deps.currentAgentId);
		if (!resolved.ok) {
			if (resolved.showListing) {
				ctx.presentCommandOutput(() => formatImQuickBindListing(snapshot, listingOptions));
			}
			ctx.showError(resolved.error);
			return;
		}
		try {
			await client.saveBinding(resolved.draft);
		} catch (error) {
			ctx.showError(`Could not bind IM chat: ${messageOf(error)}`);
			return;
		}
		ctx.showStatus(formatImQuickBindSuccess(resolved));
	} catch (error) {
		ctx.showError(`Quick IM bind failed: ${messageOf(error)}`);
	} finally {
		if (!deps.client) client.dispose();
	}
}
