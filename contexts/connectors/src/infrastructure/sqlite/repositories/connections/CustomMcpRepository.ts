import { fromJson, isoTime, toJson } from "@sigla/do-sqlite";

import type {
  CustomMcpAuth,
  CustomMcpLevel,
  CustomMcpStatus,
} from "../../../../domain/connectors/custom-mcp/customMcp";
import type {
  CustomMcpToolSetting,
  ReviewedMcpTool,
} from "../../../../domain/connectors/custom-mcp/customMcpReview";
import type { RepositoryContext } from "../context";

// `mcp_servers` + `mcp_tools`（schema v59 / v60，SIGLA-2405 / SIGLA-2406，ADR-0293）：冻结快照与所有者叠加层。完整 URL、key 与 OAuth
// token 不在这里（密封在 `connection_secrets`）。

type ServerRow = {
  connection_id: string;
  slug: string;
  origin: string;
  host: string;
  auth: CustomMcpAuth;
  owner_note: string;
  status: CustomMcpStatus;
  snapshot_hash: string;
  keep: number;
  created_at: string;
  auth_origin: string | null;
  pending_auth_origin: string | null;
};

type ToolRow = {
  connection_id: string;
  remote_name: string;
  name: string;
  position: number;
  description: string;
  input_schema_json: string;
  read_only_hint: number;
  url_params: number;
  money_locked: number;
  oversized: number;
  hash: string;
  enabled: number;
  level: CustomMcpLevel;
};

export interface StoredMcpServer {
  readonly connectionId: string;
  readonly slug: string;
  readonly origin: string;
  readonly host: string;
  readonly auth: CustomMcpAuth;
  readonly ownerNote: string;
  readonly status: CustomMcpStatus;
  readonly snapshotHash: string;
  /** 降档时所有者选了保留（ADR-0298 §5）。 */
  readonly keep: boolean;
  readonly createdAt: string;
  /** 仅 `oauth2`：冻结的授权服务器 origin（ADR-0293 §4）。 */
  readonly authOrigin: string | null;
  /** 重新授权时发现授权服务器换了：新的 origin（复核确认前该 server 不可用）。 */
  readonly pendingAuthOrigin: string | null;
}

export interface StoredMcpTool extends ReviewedMcpTool, CustomMcpToolSetting {
  readonly connectionId: string;
}

const SERVER_COLUMNS =
  "connection_id, slug, origin, host, auth, owner_note, status, snapshot_hash, keep, created_at, auth_origin, pending_auth_origin";
const TOOL_COLUMNS =
  "connection_id, remote_name, name, position, description, input_schema_json, read_only_hint, url_params, money_locked, oversized, hash, enabled, level";

function toServer(row: ServerRow): StoredMcpServer {
  return {
    connectionId: row.connection_id,
    slug: row.slug,
    origin: row.origin,
    host: row.host,
    auth: row.auth,
    ownerNote: row.owner_note,
    status: row.status,
    snapshotHash: row.snapshot_hash,
    keep: row.keep === 1,
    createdAt: row.created_at,
    authOrigin: row.auth_origin,
    pendingAuthOrigin: row.pending_auth_origin,
  };
}

function toTool(row: ToolRow): StoredMcpTool {
  return {
    connectionId: row.connection_id,
    remoteName: row.remote_name,
    name: row.name,
    description: row.description,
    inputSchema: fromJson(row.input_schema_json) as Readonly<Record<string, unknown>>,
    readOnlyHint: row.read_only_hint === 1,
    urlParams: row.url_params === 1,
    moneyLocked: row.money_locked === 1,
    oversized: row.oversized === 1,
    hash: row.hash,
    enabled: row.enabled === 1,
    level: row.level,
  };
}

export class CustomMcpRepository {
  private readonly ctx: RepositoryContext;

  constructor(ctx: RepositoryContext) {
    this.ctx = ctx;
  }

  /**
   * 注册表缓存键（所有者 DO 按它重建本所有者的注册表）：清单 / 叠加层 / 连接状态任何变动都会变。现读库，不靠内存计数。
   */
  version(): string {
    const [row] = this.ctx.storage.sql
      .exec<{ servers: string | null; tools: string | null }>(
        `SELECT
           (SELECT group_concat(s.connection_id || ':' || s.status || ':' || s.snapshot_hash || ':' || s.keep || ':' ||
                   coalesce(s.pending_auth_origin, '-') || ':' || length(s.owner_note) || ':' || s.owner_note || ':' ||
                   c.status, '|')
              FROM conn_mcp_servers s JOIN conn_connections c ON c.connection_id = s.connection_id) AS servers,
           (SELECT group_concat(connection_id || ':' || remote_name || ':' || enabled || ':' || level, '|')
              FROM conn_mcp_tools) AS tools`,
      )
      .toArray();
    return `${row?.servers ?? ""}#${row?.tools ?? ""}`;
  }

  /** 全部 server（含已删除连接的只读副本），按添加先后。 */
  list(): StoredMcpServer[] {
    return this.ctx.storage.sql
      .exec<ServerRow>(
        `SELECT ${SERVER_COLUMNS} FROM conn_mcp_servers ORDER BY created_at, connection_id`,
      )
      .toArray()
      .map(toServer);
  }

  get(connectionId: string): StoredMcpServer | null {
    const [row] = this.ctx.storage.sql
      .exec<ServerRow>(
        `SELECT ${SERVER_COLUMNS} FROM conn_mcp_servers WHERE connection_id = ?`,
        connectionId,
      )
      .toArray();
    return row === undefined ? null : toServer(row);
  }

  /** 已用的 slug（含已删除的：历史卡片的 connector id 不能被复用）。 */
  slugs(): Set<string> {
    return new Set(
      this.ctx.storage.sql
        .exec<{ slug: string }>("SELECT slug FROM conn_mcp_servers")
        .toArray()
        .map((row) => row.slug),
    );
  }

  tools(connectionId: string): StoredMcpTool[] {
    return this.ctx.storage.sql
      .exec<ToolRow>(
        `SELECT ${TOOL_COLUMNS} FROM conn_mcp_tools WHERE connection_id = ? ORDER BY position`,
        connectionId,
      )
      .toArray()
      .map(toTool);
  }

  /** 保存即冻结（ADR-0293 §3）：server 行 + 每个 tool 的快照与叠加层。调用方在同一同步段里建连接行与密封凭据。 */
  create(input: {
    readonly connectionId: string;
    readonly slug: string;
    readonly origin: string;
    readonly host: string;
    readonly auth: CustomMcpAuth;
    /** 仅 `oauth2`：授权服务器 origin。 */
    readonly authOrigin: string | null;
    readonly ownerNote: string;
    readonly snapshotHash: string;
    readonly tools: readonly ReviewedMcpTool[];
    readonly settings: ReadonlyMap<string, CustomMcpToolSetting>;
  }): void {
    this.ctx.storage.sql.exec(
      `INSERT INTO conn_mcp_servers (connection_id, slug, origin, host, auth, owner_note, status, snapshot_hash, keep, created_at,
         auth_origin)
       VALUES (?, ?, ?, ?, ?, ?, 'active', ?, 0, ?, ?)`,
      input.connectionId,
      input.slug,
      input.origin,
      input.host,
      input.auth,
      input.ownerNote,
      input.snapshotHash,
      isoTime(this.ctx.now()),
      input.authOrigin,
    );
    this.writeTools(input.connectionId, input.tools, input.settings);
  }

  /**
   * 复核 diff 后重新冻结（ADR-0293 §4）：整份快照与叠加层换成新的、状态回 `active`；换过的授权服务器 origin 成为冻结值。推送去重时刻
   * 不清：同一 server 24 h 内至多推一次（复核完马上又变也不再推，连接页仍标 Review needed）。
   */
  refreeze(input: {
    readonly connectionId: string;
    readonly snapshotHash: string;
    readonly tools: readonly ReviewedMcpTool[];
    readonly settings: ReadonlyMap<string, CustomMcpToolSetting>;
  }): void {
    this.ctx.storage.sql.exec(
      "DELETE FROM conn_mcp_tools WHERE connection_id = ?",
      input.connectionId,
    );
    this.writeTools(input.connectionId, input.tools, input.settings);
    this.ctx.storage.sql.exec(
      `UPDATE conn_mcp_servers SET snapshot_hash = ?, status = 'active',
         auth_origin = coalesce(pending_auth_origin, auth_origin), pending_auth_origin = NULL
       WHERE connection_id = ?`,
      input.snapshotHash,
      input.connectionId,
    );
  }

  /** 只改叠加层（启用 / 级别）与所有者备注：不重新冻结（ADR-0293 §4）。 */
  updateOverlay(input: {
    readonly connectionId: string;
    readonly ownerNote?: string;
    readonly settings: ReadonlyMap<string, CustomMcpToolSetting>;
  }): void {
    for (const [remote, setting] of input.settings) {
      this.ctx.storage.sql.exec(
        "UPDATE conn_mcp_tools SET enabled = ?, level = ? WHERE connection_id = ? AND remote_name = ?",
        setting.enabled ? 1 : 0,
        setting.level,
        input.connectionId,
        remote,
      );
    }
    if (input.ownerNote !== undefined) {
      this.ctx.storage.sql.exec(
        "UPDATE conn_mcp_servers SET owner_note = ? WHERE connection_id = ?",
        input.ownerNote,
        input.connectionId,
      );
    }
  }

  /** 漂移比对发现差异：转 `needs_review`（已是的不动）。回是否刚转。 */
  markNeedsReview(connectionId: string): boolean {
    return (
      this.ctx.storage.sql
        .exec<{ connection_id: string }>(
          `UPDATE conn_mcp_servers SET status = 'needs_review' WHERE connection_id = ? AND status = 'active'
           RETURNING connection_id`,
          connectionId,
        )
        .toArray().length > 0
    );
  }

  /**
   * 重新授权时授权服务器换了（ADR-0293 §4：视同 server 变更）：记下新的 origin、转 `needs_review`。换回冻结的那个 → 清掉待定值（状态
   * 不动：清单若另有变化仍待复核）。
   */
  setPendingAuthOrigin(connectionId: string, authOrigin: string): void {
    this.ctx.storage.sql.exec(
      `UPDATE conn_mcp_servers SET
         pending_auth_origin = CASE WHEN auth_origin = ? THEN NULL ELSE ? END,
         status = CASE WHEN auth_origin = ? THEN status ELSE 'needs_review' END
       WHERE connection_id = ? AND auth = 'oauth2'`,
      authOrigin,
      authOrigin,
      authOrigin,
      connectionId,
    );
  }

  /** `mcp_server_changed` 推送按 server 去重（24 h 一次，ADR-0293 §4）：占到位回 true。 */
  claimChangedNotice(connectionId: string, now: Date, windowMs: number): boolean {
    const cutoff = isoTime(new Date(now.getTime() - windowMs));
    return (
      this.ctx.storage.sql
        .exec<{ connection_id: string }>(
          `UPDATE conn_mcp_servers SET changed_notified_at = ?
           WHERE connection_id = ? AND (changed_notified_at IS NULL OR changed_notified_at <= ?)
           RETURNING connection_id`,
          isoTime(now),
          connectionId,
          cutoff,
        )
        .toArray().length > 0
    );
  }

  /** 降档时所有者选保留哪几个（ADR-0298 §5）：给出的置 keep，其余清掉。 */
  setKept(connectionIds: readonly string[]): void {
    this.ctx.storage.sql.exec("UPDATE conn_mcp_servers SET keep = 0");
    for (const id of connectionIds) {
      this.ctx.storage.sql.exec("UPDATE conn_mcp_servers SET keep = 1 WHERE connection_id = ?", id);
    }
  }

  private writeTools(
    connectionId: string,
    tools: readonly ReviewedMcpTool[],
    settings: ReadonlyMap<string, CustomMcpToolSetting>,
  ): void {
    tools.forEach((tool, position) => {
      const setting = settings.get(tool.remoteName) ?? { enabled: false, level: "send" as const };
      this.ctx.storage.sql.exec(
        `INSERT INTO conn_mcp_tools (${TOOL_COLUMNS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        connectionId,
        tool.remoteName,
        tool.name,
        position,
        tool.description,
        toJson(tool.inputSchema),
        tool.readOnlyHint ? 1 : 0,
        tool.urlParams ? 1 : 0,
        tool.moneyLocked ? 1 : 0,
        tool.oversized ? 1 : 0,
        tool.hash,
        setting.enabled && !tool.oversized ? 1 : 0,
        tool.moneyLocked ? "send" : setting.level,
      );
    });
  }
}
