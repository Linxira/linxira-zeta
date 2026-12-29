/**
 * Concrete personal-agent ingress persistence (ADR-0232/0233).
 *
 * Adapters/normalizers write decoded inbound messages and source cursors here.
 * Zeta deliberately owns no decoder or key-recovery logic: the side main agent
 * decrypts/reads its source and calls this store with normalized events.
 */
import { createHash } from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import { Database, type SQLQueryBindings } from "bun:sqlite";
import { getAgentDir, isRecord } from "@linxiraos/pi-utils";

export const PERSONAL_AGENT_DB_FILE = "personal-agent.db";

export function personalAgentDbPath(agentDir: string = getAgentDir()): string {
	return path.join(agentDir, PERSONAL_AGENT_DB_FILE);
}

/** Workspace identity key from ADR-0232: sha1(realpath(workspaceRoot))[:12]. */
export function personalWorkspaceKey(workspaceRoot: string): string {
	let resolved = path.resolve(workspaceRoot);
	try {
		resolved = fs.realpathSync.native(resolved);
	} catch {
		// Keep the resolved path when it does not exist yet (tests/first run).
	}
	return createHash("sha1").update(resolved).digest("hex").slice(0, 12);
}

export interface InboundMessageInput {
	workspaceRoot: string;
	agentId: string;
	sourceId: string;
	externalId: string;
	conversationId: string;
	conversationType?: "direct" | "group" | "channel" | "unknown";
	senderId: string;
	senderName?: string;
	/** Normalized payload kind, e.g. `text`, `image`, `file`, `event`. */
	kind: string;
	text?: string;
	attachments?: readonly Record<string, unknown>[];
	/** Source occurrence time (epoch ms). */
	occurredAt: number;
	raw?: Record<string, unknown>;
	provenance?: Record<string, unknown>;
}

export interface InboundMessageRow {
	id: number;
	workspaceKey: string;
	agentId: string;
	sourceId: string;
	externalId: string;
	conversationId: string;
	conversationType: string;
	senderId: string;
	senderName?: string;
	kind: string;
	text?: string;
	attachments?: Record<string, unknown>[];
	occurredAt: number;
	receivedAt: number;
	raw?: Record<string, unknown>;
	provenance?: Record<string, unknown>;
}

export interface IngressAppendResult {
	inserted: boolean;
	rowId?: number;
}

export interface IngressScope {
	workspaceRoot: string;
	agentId: string;
	sourceId: string;
}

export interface IngressListFilter extends Omit<IngressScope, "sourceId"> {
	sourceId?: string;
	conversationId?: string;
	afterId?: number;
	limit?: number;
}

interface IngressRow {
	id: number;
	workspace_key: string;
	agent_id: string;
	source_id: string;
	external_id: string;
	conversation_id: string;
	conversation_type: string;
	sender_id: string;
	sender_name: string | null;
	kind: string;
	text: string | null;
	attachments_json: string | null;
	occurred_at: number;
	received_at: number;
	raw_json: string | null;
	provenance_json: string | null;
}

function requireText(value: unknown, field: string): string {
	if (typeof value !== "string" || value.trim().length === 0) {
		throw new Error(`Personal-agent ingress ${field} is required.`);
	}
	return value.trim();
}

function requireTime(value: unknown, field: string): number {
	if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
		throw new Error(`Personal-agent ingress ${field} must be a finite epoch-ms number.`);
	}
	return Math.trunc(value);
}

function parseJsonObject(text: string | null): Record<string, unknown> | undefined {
	if (!text) return undefined;
	try {
		const parsed: unknown = JSON.parse(text);
		return isRecord(parsed) ? parsed : undefined;
	} catch {
		return undefined;
	}
}

function parseJsonArray(text: string | null): Record<string, unknown>[] | undefined {
	if (!text) return undefined;
	try {
		const parsed: unknown = JSON.parse(text);
		if (!Array.isArray(parsed)) return undefined;
		return parsed.filter((item): item is Record<string, unknown> => isRecord(item));
	} catch {
		return undefined;
	}
}

function rowToMessage(row: IngressRow): InboundMessageRow {
	const attachments = parseJsonArray(row.attachments_json);
	const raw = parseJsonObject(row.raw_json);
	const provenance = parseJsonObject(row.provenance_json);
	return {
		id: row.id,
		workspaceKey: row.workspace_key,
		agentId: row.agent_id,
		sourceId: row.source_id,
		externalId: row.external_id,
		conversationId: row.conversation_id,
		conversationType: row.conversation_type,
		senderId: row.sender_id,
		...(row.sender_name !== null ? { senderName: row.sender_name } : {}),
		kind: row.kind,
		...(row.text !== null ? { text: row.text } : {}),
		...(attachments ? { attachments } : {}),
		occurredAt: row.occurred_at,
		receivedAt: row.received_at,
		...(raw ? { raw } : {}),
		...(provenance ? { provenance } : {}),
	};
}

export class PersonalAgentIngressStore {
	readonly #db: Database;
	readonly #dbPath: string;

	constructor(dbPath: string) {
		this.#dbPath = dbPath;
		this.#db = new Database(dbPath);
		this.#db.exec("PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;");
		this.#db.exec(`
			CREATE TABLE IF NOT EXISTS personal_ingress (
				id INTEGER PRIMARY KEY AUTOINCREMENT,
				workspace_key TEXT NOT NULL,
				agent_id TEXT NOT NULL,
				source_id TEXT NOT NULL,
				external_id TEXT NOT NULL,
				conversation_id TEXT NOT NULL,
				conversation_type TEXT NOT NULL DEFAULT 'unknown',
				sender_id TEXT NOT NULL,
				sender_name TEXT,
				kind TEXT NOT NULL,
				text TEXT,
				attachments_json TEXT,
				occurred_at INTEGER NOT NULL,
				received_at INTEGER NOT NULL,
				raw_json TEXT,
				provenance_json TEXT,
				UNIQUE(workspace_key, agent_id, source_id, external_id)
			);
			CREATE INDEX IF NOT EXISTS personal_ingress_scope
				ON personal_ingress(workspace_key, agent_id, source_id, id);
			CREATE INDEX IF NOT EXISTS personal_ingress_conversation
				ON personal_ingress(workspace_key, agent_id, conversation_id, id);
			CREATE TABLE IF NOT EXISTS personal_ingress_cursor (
				workspace_key TEXT NOT NULL,
				agent_id TEXT NOT NULL,
				source_id TEXT NOT NULL,
				cursor TEXT NOT NULL,
				updated_at INTEGER NOT NULL,
				PRIMARY KEY(workspace_key, agent_id, source_id)
			);
		`);
		try {
			fs.chmodSync(dbPath, 0o600);
		} catch {
			// Best-effort on filesystems without POSIX permissions.
		}
	}

	get path(): string {
		return this.#dbPath;
	}

	/** Insert one normalized inbound message; duplicate source/external IDs are ignored. */
	appendInbound(input: InboundMessageInput, now: number = Date.now()): IngressAppendResult {
		const workspaceKey = personalWorkspaceKey(requireText(input.workspaceRoot, "workspaceRoot"));
		const agentId = requireText(input.agentId, "agentId");
		const sourceId = requireText(input.sourceId, "sourceId");
		const externalId = requireText(input.externalId, "externalId");
		const conversationId = requireText(input.conversationId, "conversationId");
		const senderId = requireText(input.senderId, "senderId");
		const kind = requireText(input.kind, "kind");
		const occurredAt = requireTime(input.occurredAt, "occurredAt");
		const conversationType = input.conversationType ?? "unknown";
		const result = this.#db
			.query(
				`INSERT OR IGNORE INTO personal_ingress (
					workspace_key, agent_id, source_id, external_id, conversation_id, conversation_type,
					sender_id, sender_name, kind, text, attachments_json, occurred_at, received_at,
					raw_json, provenance_json
				) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
			)
			.run(
				workspaceKey,
				agentId,
				sourceId,
				externalId,
				conversationId,
				conversationType,
				senderId,
				typeof input.senderName === "string" && input.senderName.length > 0 ? input.senderName : null,
				kind,
				typeof input.text === "string" && input.text.length > 0 ? input.text : null,
				input.attachments !== undefined ? JSON.stringify(input.attachments) : null,
				occurredAt,
				Math.trunc(now),
				input.raw !== undefined ? JSON.stringify(input.raw) : null,
				input.provenance !== undefined ? JSON.stringify(input.provenance) : null,
			);
		return result.changes > 0 ? { inserted: true, rowId: Number(result.lastInsertRowid) } : { inserted: false };
	}

	/** Insert a message and optionally advance its source cursor in one transaction. */
	ingest(input: InboundMessageInput, options: { cursor?: string; now?: number } = {}): IngressAppendResult {
		const now = options.now ?? Date.now();
		return this.#db.transaction(() => {
			const result = this.appendInbound(input, now);
			if (options.cursor !== undefined) {
				this.setCursor(
					{ workspaceRoot: input.workspaceRoot, agentId: input.agentId, sourceId: input.sourceId },
					options.cursor,
					now,
				);
			}
			return result;
		})();
	}

	listInbound(filter: IngressListFilter): InboundMessageRow[] {
		const workspaceKey = personalWorkspaceKey(requireText(filter.workspaceRoot, "workspaceRoot"));
		const agentId = requireText(filter.agentId, "agentId");
		const conditions = ["workspace_key = ?", "agent_id = ?"];
		const params: SQLQueryBindings[] = [workspaceKey, agentId];
		if (filter.sourceId !== undefined) {
			conditions.push("source_id = ?");
			params.push(requireText(filter.sourceId, "sourceId"));
		}
		if (filter.conversationId !== undefined) {
			conditions.push("conversation_id = ?");
			params.push(requireText(filter.conversationId, "conversationId"));
		}
		if (filter.afterId !== undefined) {
			conditions.push("id > ?");
			params.push(Math.trunc(filter.afterId));
		}
		const limit = Math.min(1000, Math.max(1, Math.trunc(filter.limit ?? 100)));
		params.push(limit);
		const rows = this.#db
			.query<IngressRow, SQLQueryBindings[]>(
				`SELECT * FROM personal_ingress WHERE ${conditions.join(" AND ")} ORDER BY id ASC LIMIT ?`,
			)
			.all(...params);
		return rows.map(rowToMessage);
	}

	getCursor(scope: IngressScope): string | undefined {
		const workspaceKey = personalWorkspaceKey(requireText(scope.workspaceRoot, "workspaceRoot"));
		const row = this.#db
			.query<{ cursor: string }, SQLQueryBindings[]>(
				"SELECT cursor FROM personal_ingress_cursor WHERE workspace_key = ? AND agent_id = ? AND source_id = ?",
			)
			.get(workspaceKey, requireText(scope.agentId, "agentId"), requireText(scope.sourceId, "sourceId"));
		return row?.cursor;
	}

	setCursor(scope: IngressScope, cursor: string, now: number = Date.now()): void {
		const workspaceKey = personalWorkspaceKey(requireText(scope.workspaceRoot, "workspaceRoot"));
		this.#db
			.query(
				`INSERT INTO personal_ingress_cursor (workspace_key, agent_id, source_id, cursor, updated_at)
				 VALUES (?, ?, ?, ?, ?)
				 ON CONFLICT(workspace_key, agent_id, source_id)
				 DO UPDATE SET cursor = excluded.cursor, updated_at = excluded.updated_at`,
			)
			.run(
				workspaceKey,
				requireText(scope.agentId, "agentId"),
				requireText(scope.sourceId, "sourceId"),
				cursor,
				Math.trunc(now),
			);
	}

	close(): void {
		this.#db.close();
	}
}

export interface OpenPersonalAgentIngressOptions {
	/** Explicit database path; tests use a temp path. */
	dbPath?: string;
	/** Agent directory used for the default `agent/personal-agent.db` path. */
	agentDir?: string;
}

export function openPersonalAgentIngressStore(
	options: OpenPersonalAgentIngressOptions = {},
): PersonalAgentIngressStore {
	const dbPath = options.dbPath ?? personalAgentDbPath(options.agentDir);
	fs.mkdirSync(path.dirname(dbPath), { recursive: true, mode: 0o700 });
	return new PersonalAgentIngressStore(dbPath);
}
