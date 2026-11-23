import { fromJson, isoTime, toJson } from "@sigla/do-sqlite";

import type {
  Connection,
  ConnectionGrant,
  ConnectionStatus,
  GrantLevel,
  WriteMode,
} from "../../../../domain/connections/connection";
import type { RepositoryContext } from "../context";

type ConnectionRow = {
  connection_id: string;
  connector_id: string;
  alias: string;
  external_account: string | null;
  status: ConnectionStatus;
  scopes_json: string;
  created_at: string;
};

type GrantRow = {
  connection_id: string;
  bot_id: string;
  level: Exclude<GrantLevel, "off">;
  write_mode: WriteMode;
};

const CONNECTION_COLUMNS =
  "connection_id, connector_id, alias, external_account, status, scopes_json, created_at";

/** OAuth 回调落一个新连接（SIGLA-2391）。 */
export interface NewAuthorizedConnection {
  /** 先经 {@link ConnectionRepository.newId} 取好（密封凭据的 AAD 要绑它）。 */
  readonly connectionId: string;
  readonly connectorId: string;
  readonly alias: string;
  readonly externalAccount: string;
  /** 外部账号主体（Google `sub`）：同一 connector 内唯一。 */
  readonly externalSubject: string;
  readonly scopes: readonly string[];
}

/**
 * `connections` + `connection_grants`（SIGLA-2390，ADR-0289 §3 / ADR-0290 §3）。授予没有行 = `off`：设成 off 即删行。新 bot 的初始授予
 * 由调用方按模板算好（`initialGrantsForNewBot`）后经 `setGrants` 落。
 */
export class ConnectionRepository {
  private readonly ctx: RepositoryContext;

  constructor(ctx: RepositoryContext) {
    this.ctx = ctx;
  }

  /** 列表顺序：HL 恒第一（ADR-0295 §3），其余按建立先后。 */
  list(): Connection[] {
    return this.ctx.storage.sql
      .exec<ConnectionRow>(
        `SELECT ${CONNECTION_COLUMNS} FROM conn_connections
         ORDER BY connection_id = 'hl' DESC, created_at, connection_id`,
      )
      .toArray()
      .map(toConnection);
  }

  get(connectionId: string): Connection | null {
    const [row] = this.ctx.storage.sql
      .exec<ConnectionRow>(
        `SELECT ${CONNECTION_COLUMNS} FROM conn_connections WHERE connection_id = ?`,
        connectionId,
      )
      .toArray();
    return row === undefined ? null : toConnection(row);
  }

  /** 连接的外部账号主体（Google `sub` / Telegram 私聊 chat_id，SIGLA-2400）；HL 或连接不在 → null。 */
  externalSubjectOf(connectionId: string): string | null {
    const [row] = this.ctx.storage.sql
      .exec<{ external_subject: string | null }>(
        "SELECT external_subject FROM conn_connections WHERE connection_id = ?",
        connectionId,
      )
      .toArray();
    return row?.external_subject ?? null;
  }

  /** 同一 connector 下这个外部账号已有的连接（含已断开的：再授权写回同一个 id，ADR-0289 §9）。 */
  findBySubject(connectorId: string, externalSubject: string): Connection | null {
    const [row] = this.ctx.storage.sql
      .exec<ConnectionRow>(
        `SELECT ${CONNECTION_COLUMNS} FROM conn_connections WHERE connector_id = ? AND external_subject = ?`,
        connectorId,
        externalSubject,
      )
      .toArray();
    return row === undefined ? null : toConnection(row);
  }

  /** 该 connector 已用的别名（含已断开的：别名保留给历史卡片，ADR-0289 §7）。 */
  aliasesOf(connectorId: string): Set<string> {
    return new Set(
      this.ctx.storage.sql
        .exec<{ alias: string }>(
          "SELECT alias FROM conn_connections WHERE connector_id = ?",
          connectorId,
        )
        .toArray()
        .map((row) => row.alias),
    );
  }

  /** 新连接的 id（不落库）。 */
  newId(): string {
    return this.ctx.newId();
  }

  /** 新连接（状态 `active`）。调用方在同一同步段里落密封凭据与授予。 */
  create(input: NewAuthorizedConnection): Connection {
    const { connectionId } = input;
    this.ctx.storage.sql.exec(
      `INSERT INTO conn_connections
         (connection_id, connector_id, alias, external_account, external_subject, scopes_json, status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, 'active', ?)`,
      connectionId,
      input.connectorId,
      input.alias,
      input.externalAccount,
      input.externalSubject,
      toJson(input.scopes),
      isoTime(this.ctx.now()),
    );
    const created = this.get(connectionId);
    if (created === null) throw new Error("connection insert lost");
    return created;
  }

  /** 再授权成功：回到 `active`，外部账号显示名与实际 scope 以这次为准；`needs_reauth` 推送的去重点清空。 */
  reauthorized(connectionId: string, externalAccount: string, scopes: readonly string[]): void {
    this.ctx.storage.sql.exec(
      `UPDATE conn_connections SET status = 'active', external_account = ?, scopes_json = ?, reauth_notified_at = NULL
       WHERE connection_id = ?`,
      externalAccount,
      toJson(scopes),
      connectionId,
    );
  }

  /** 该 connector 未断开的连接数（每个 connector 的连接数上限，ADR-0294 §8）。 */
  countLive(connectorId: string): number {
    const [row] = this.ctx.storage.sql
      .exec<{ n: number }>(
        "SELECT COUNT(*) AS n FROM conn_connections WHERE connector_id = ? AND status != 'disconnected'",
        connectorId,
      )
      .toArray();
    return row?.n ?? 0;
  }

  /**
   * 改别名（ADR-0295 §4）：形状由调用方校验；同一 connector 内已被占用（含已断开的，别名留给历史卡片）→ false，什么都不改。
   */
  rename(connectionId: string, alias: string): boolean {
    return this.ctx.storage.transactionSync(() => {
      const current = this.get(connectionId);
      if (current === null) return false;
      if (current.alias === alias) return true;
      if (this.aliasesOf(current.connectorId).has(alias)) return false;
      this.ctx.storage.sql.exec(
        "UPDATE conn_connections SET alias = ? WHERE connection_id = ?",
        alias,
        connectionId,
      );
      return true;
    });
  }

  /**
   * 删 bot 的联动（原先靠 `bot_bots` 外键级联，现在是应用层约束，ADR-0327 §4）：清该 bot 的授予、对外写执行账本与 connector 调用账。
   * 删 bot 行之前同步调，一个事务。
   */
  removeBot(botId: string): void {
    this.ctx.storage.transactionSync(() => {
      this.ctx.storage.sql.exec("DELETE FROM conn_connection_grants WHERE bot_id = ?", botId);
      this.ctx.storage.sql.exec(
        "DELETE FROM conn_external_write_executions WHERE bot_id = ?",
        botId,
      );
      this.ctx.storage.sql.exec("DELETE FROM conn_connector_tool_calls WHERE bot_id = ?", botId);
    });
  }

  /**
   * 断开（ADR-0289 §7）：删密封凭据（DEK 随之消失）、撤掉所有 bot 的授予、转 `disconnected`（行留着：别名与 connector 给历史卡片）。
   * 返回原先被授予的 bot（调用方逐个把已加载的 tool 移出）。一个事务。
   */
  disconnect(connectionId: string): string[] {
    return this.ctx.storage.transactionSync(() => {
      const botIds = this.ctx.storage.sql
        .exec<{ bot_id: string }>(
          "SELECT bot_id FROM conn_connection_grants WHERE connection_id = ?",
          connectionId,
        )
        .toArray()
        .map((row) => row.bot_id);
      this.ctx.storage.sql.exec(
        "DELETE FROM conn_connection_grants WHERE connection_id = ?",
        connectionId,
      );
      this.ctx.storage.sql.exec(
        "DELETE FROM conn_connection_secrets WHERE connection_id = ?",
        connectionId,
      );
      // Google Drive 的文件清单与 Picker 会话（SIGLA-2401）：断开即清，再连从空清单开始
      this.ctx.storage.sql.exec(
        "DELETE FROM conn_drive_files WHERE connection_id = ?",
        connectionId,
      );
      this.ctx.storage.sql.exec(
        "DELETE FROM conn_drive_picker_sessions WHERE connection_id = ?",
        connectionId,
      );
      this.ctx.storage.sql.exec(
        "UPDATE conn_connections SET status = 'disconnected', reauth_notified_at = NULL WHERE connection_id = ?",
        connectionId,
      );
      // 断开即清（ADR-0299 §3，SIGLA-2398）：同一事务里把这个连接名下的调用标成待换占位，换占位紧随其后（中途驱逐由日常节拍接着做）
      this.ctx.storage.sql.exec(
        `UPDATE conn_connector_tool_calls SET clear = 'disconnected'
         WHERE connection_id = ? AND cleared_at IS NULL`,
        connectionId,
      );
      return botIds;
    });
  }

  /**
   * `needs_reauth` 推送的按连接去重（ADR-0289 §7：24 h 内同一连接只推一次）：上次推送早于 `now - windowMs`（或从没推过）且连接仍是
   * `needs_reauth` 才占位并回 true。
   */
  claimReauthNotice(connectionId: string, now: Date, windowMs: number): boolean {
    return (
      this.ctx.storage.sql
        .exec<{ connection_id: string }>(
          `UPDATE conn_connections SET reauth_notified_at = ?
           WHERE connection_id = ? AND status = 'needs_reauth'
             AND (reauth_notified_at IS NULL OR reauth_notified_at <= ?)
           RETURNING connection_id`,
          isoTime(now),
          connectionId,
          isoTime(new Date(now.getTime() - windowMs)),
        )
        .toArray().length > 0
    );
  }

  /** 刷新判失效（`invalid_grant` / 刷新后仍 401）：转 `needs_reauth`（ADR-0289 §6 §7）。已断开的不动。 */
  markNeedsReauth(connectionId: string): void {
    this.ctx.storage.sql.exec(
      "UPDATE conn_connections SET status = 'needs_reauth' WHERE connection_id = ? AND status = 'active'",
      connectionId,
    );
  }

  /** 全部非 off 授予。 */
  grants(): ConnectionGrant[] {
    return this.ctx.storage.sql
      .exec<GrantRow>("SELECT connection_id, bot_id, level, write_mode FROM conn_connection_grants")
      .toArray()
      .map(toGrant);
  }

  /** 某个 bot 的非 off 授予。 */
  grantsForBot(botId: string): ConnectionGrant[] {
    return this.ctx.storage.sql
      .exec<GrantRow>(
        "SELECT connection_id, bot_id, level, write_mode FROM conn_connection_grants WHERE bot_id = ?",
        botId,
      )
      .toArray()
      .map(toGrant);
  }

  /** 某个（连接, bot）的授予；没有行 = off。 */
  grantOf(connectionId: string, botId: string): ConnectionGrant {
    const [row] = this.ctx.storage.sql
      .exec<GrantRow>(
        "SELECT connection_id, bot_id, level, write_mode FROM conn_connection_grants WHERE connection_id = ? AND bot_id = ?",
        connectionId,
        botId,
      )
      .toArray();
    return row === undefined
      ? { connectionId, botId, level: "off", writeMode: "ask" }
      : toGrant(row);
  }

  /** 设授予：`off` 删行，其余 upsert（`writeMode` 不给 = 不变，新行为 `ask`）。同一事务里落多条。 */
  setGrants(grants: readonly ConnectionGrant[]): void {
    if (grants.length === 0) return;
    const at = isoTime(this.ctx.now());
    this.ctx.storage.transactionSync(() => {
      for (const grant of grants) {
        if (grant.level === "off") {
          this.ctx.storage.sql.exec(
            "DELETE FROM conn_connection_grants WHERE connection_id = ? AND bot_id = ?",
            grant.connectionId,
            grant.botId,
          );
        } else {
          this.ctx.storage.sql.exec(
            `INSERT INTO conn_connection_grants (connection_id, bot_id, level, write_mode, updated_at)
             VALUES (?, ?, ?, COALESCE(?, 'ask'), ?)
             ON CONFLICT (connection_id, bot_id) DO UPDATE SET level = excluded.level,
               write_mode = COALESCE(?, conn_connection_grants.write_mode), updated_at = excluded.updated_at`,
            grant.connectionId,
            grant.botId,
            grant.level,
            grant.writeMode ?? null,
            at,
            grant.writeMode ?? null,
          );
        }
      }
    });
  }
}

function toConnection(row: ConnectionRow): Connection {
  return {
    connectionId: row.connection_id,
    connectorId: row.connector_id,
    alias: row.alias,
    externalAccount: row.external_account,
    status: row.status,
    scopes: scopesOf(row.scopes_json),
    createdAt: row.created_at,
  };
}

function toGrant(row: GrantRow): ConnectionGrant {
  return {
    connectionId: row.connection_id,
    botId: row.bot_id,
    level: row.level,
    writeMode: row.write_mode,
  };
}

function scopesOf(json: string): string[] {
  const value = fromJson(json);
  return Array.isArray(value)
    ? value.filter((scope): scope is string => typeof scope === "string")
    : [];
}
