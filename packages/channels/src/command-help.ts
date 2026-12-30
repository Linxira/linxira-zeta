/**
 * Shared IM `!help` reference. The workspace router (`!help` / `!commands`) and
 * the Discord adapter (slash `/help`, `/commands`) return this exact text so
 * the two surfaces never drift apart or disagree about which commands exist.
 *
 * Keep it under Discord's 2 000-character interaction content limit.
 */
export const IM_COMMAND_HELP_TEXT = [
	"Zeta bot commands (English grammar; Chinese full-width punctuation is auto-normalized):",
	"",
	"System commands (no AI tokens):",
	"  !hello / !helo           verify this bot is connected",
	"  !help / !commands        this reference",
	"  !ping                    liveness check",
	"  !version                 Zeta product version",
	"  !status                  channels / routing / workspace / language / model",
	"  !lang <zh|en>            set this chat's reply language",
	"  !session list            list default-space sessions (short selector + name)",
	"  !session new <name> [project:<alias>]  create a repo-bound session",
	"  !session use <selector>  switch this chat/thread to a session",
	"  !session project <alias|main>  bind the active session to a project",
	"  !session rename <selector> <name>",
	"  !session delete <selector>  delete a session (relay is protected)",
	"  !new [name] [project:<alias>]  create and switch to a fresh session (admin)",
	"  !stop / !abort           stop the current turn on this chat's target (admin)",
	"  !model | !model {p-m}    list / switch models",
	"  !roleplay [status|on|off]  toggle roleplay child (main stays controller)",
	"  !agent [help|list|use]   inspect/switch target agent (use is owner-only)",
	"  !workspace ...           list/open/create/close/rename/use/relay/bind/unbind/confirm/cancel",
	"  *<alias> / *relay        workspace shortcut / back to relay",
	"  !正文!                    owner-only direct relay to the main agent",
	"  Not IM commands: !reset, !clear (use !new), !bind (use !workspace bind or !session project), !chat.",
	"",
	"AI commands:",
	"  !work workspace:<alias> <task>  run a task in a specific workspace",
	"  !work <task>                    run in the current bound workspace (or relay)",
	"  !plan <task> / !plan-ultra <task>  start plan / Ultra Plan mode",
	"  !draft <task>                   temporary default-space task",
	"",
	"Plain messages: bound chats go direct; unbound chats go through the relay coordinator.",
].join("\n");
