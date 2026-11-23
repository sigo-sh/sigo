import { isoTime } from "@sigla/do-sqlite";

import type { ConnectClient } from "../../../../domain/connections/connectionDraft";
import type { DriveFileSource } from "../../../../domain/connectors/google-drive/googleDriveTools";
import type { RepositoryContext } from "../context";

/** 连接文件清单里的一项（SIGLA-2401）。 */
export interface DriveFile {
  readonly connectionId: string;
  readonly fileId: string;
  /** 对方内容 (c)：只给所有者与模型看，按纯文本显示。 */
  readonly name: string;
  readonly mimeType: string;
  readonly source: DriveFileSource;
  /** 别人也看得到（选中 / 建卡时向 Drive 核过）。 */
  readonly shared: boolean;
  readonly addedAt: string;
}

type FileRow = {
  connection_id: string;
  file_id: string;
  name: string;
  mime_type: string;
  source: DriveFileSource;
  shared: number;
  added_at: string;
};

export interface DrivePickerSession {
  readonly connectionId: string;
  readonly client: ConnectClient;
  readonly status: "issued" | "opened" | "done";
  readonly expiresAt: string;
}

type SessionRow = {
  connection_id: string;
  client: ConnectClient;
  status: DrivePickerSession["status"];
  expires_at: string;
};

const FILE_COLUMNS = "connection_id, file_id, name, mime_type, source, shared, added_at";

function toFile(row: FileRow): DriveFile {
  return {
    connectionId: row.connection_id,
    fileId: row.file_id,
    name: row.name,
    mimeType: row.mime_type,
    source: row.source,
    shared: row.shared === 1,
    addedAt: row.added_at,
  };
}

/** `drive_files` + `drive_picker_sessions`（schema v58，SIGLA-2401）。 */
export class DriveFileRepository {
  private readonly ctx: RepositoryContext;

  constructor(ctx: RepositoryContext) {
    this.ctx = ctx;
  }

  /** 连接的文件清单，按加入先后。 */
  list(connectionId: string): DriveFile[] {
    return this.ctx.storage.sql
      .exec<FileRow>(
        `SELECT ${FILE_COLUMNS} FROM conn_drive_files WHERE connection_id = ? ORDER BY added_at, file_id`,
        connectionId,
      )
      .toArray()
      .map(toFile);
  }

  get(connectionId: string, fileId: string): DriveFile | null {
    const [row] = this.ctx.storage.sql
      .exec<FileRow>(
        `SELECT ${FILE_COLUMNS} FROM conn_drive_files WHERE connection_id = ? AND file_id = ?`,
        connectionId,
        fileId,
      )
      .toArray();
    return row === undefined ? null : toFile(row);
  }

  count(connectionId: string): number {
    const [row] = this.ctx.storage.sql
      .exec<{ n: number }>(
        "SELECT COUNT(*) AS n FROM conn_drive_files WHERE connection_id = ?",
        connectionId,
      )
      .toArray();
    return row?.n ?? 0;
  }

  /** 加入或刷新（同一文件再选一次：名字 / 共享状态以新的为准，来路与加入时间不变）。 */
  upsert(file: Omit<DriveFile, "addedAt">): void {
    this.ctx.storage.sql.exec(
      `INSERT INTO conn_drive_files (${FILE_COLUMNS}) VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (connection_id, file_id) DO UPDATE SET
         name = excluded.name, mime_type = excluded.mime_type, shared = excluded.shared`,
      file.connectionId,
      file.fileId,
      file.name,
      file.mimeType,
      file.source,
      file.shared ? 1 : 0,
      isoTime(this.ctx.now()),
    );
  }

  remove(connectionId: string, fileId: string): boolean {
    return this.ctx.storage.transactionSync(() => {
      if (this.get(connectionId, fileId) === null) return false;
      this.ctx.storage.sql.exec(
        "DELETE FROM conn_drive_files WHERE connection_id = ? AND file_id = ?",
        connectionId,
        fileId,
      );
      return true;
    });
  }

  // ── Picker 会话 ──────────────────────────────────────────────────────────

  issueSession(input: {
    readonly ticketHash: string;
    readonly connectionId: string;
    readonly client: ConnectClient;
    readonly expiresAt: Date;
  }): void {
    const now = this.ctx.now();
    // 过期的顺手清掉
    this.ctx.storage.sql.exec(
      "DELETE FROM conn_drive_picker_sessions WHERE expires_at <= ?",
      isoTime(now),
    );
    this.ctx.storage.sql.exec(
      `INSERT INTO conn_drive_picker_sessions (ticket_hash, connection_id, client, status, expires_at, created_at)
       VALUES (?, ?, ?, 'issued', ?, ?)`,
      input.ticketHash,
      input.connectionId,
      input.client,
      isoTime(input.expiresAt),
      isoTime(now),
    );
  }

  /**
   * 按状态推进一次会话（一个事务：读出 status = from 且未过期的那一行再改）：推进成功回会话，票据不对 / 过期 / 已用过回 null。
   */
  advanceSession(
    ticketHash: string,
    from: "issued" | "opened",
    to: "opened" | "done",
  ): DrivePickerSession | null {
    return this.ctx.storage.transactionSync(() => {
      const [row] = this.ctx.storage.sql
        .exec<SessionRow>(
          `SELECT connection_id, client, status, expires_at FROM conn_drive_picker_sessions
           WHERE ticket_hash = ? AND status = ? AND expires_at > ?`,
          ticketHash,
          from,
          isoTime(this.ctx.now()),
        )
        .toArray();
      if (row === undefined) return null;
      this.ctx.storage.sql.exec(
        "UPDATE conn_drive_picker_sessions SET status = ? WHERE ticket_hash = ?",
        to,
        ticketHash,
      );
      return {
        connectionId: row.connection_id,
        client: row.client,
        status: to,
        expiresAt: row.expires_at,
      };
    });
  }
}
