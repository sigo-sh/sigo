import { isoTime } from "@sigla/do-sqlite";

import type { RepositoryContext } from "../context";

// `connector_tool_calls`（schema v56，SIGLA-2398）：非 venue connector tool 调用的出处账（ADR-0299 §2 §3、ADR-0298 §2）。只记出处，不存内容。

export type ConnectorContentClear = "expired" | "disconnected";

/** 一条待换占位的调用。 */
export interface PendingClear {
  readonly seq: number;
  readonly toolCallId: string;
  readonly botId: string;
  readonly connectorId: string;
  readonly tool: string;
  readonly calledAt: string;
  readonly clear: ConnectorContentClear;
}

type PendingRow = {
  seq: number;
  tool_call_id: string;
  bot_id: string;
  connector_id: string;
  tool: string;
  called_at: string;
  clear: ConnectorContentClear;
};

export class ConnectorToolCallRepository {
  private readonly ctx: RepositoryContext;

  constructor(ctx: RepositoryContext) {
    this.ctx = ctx;
  }

  /** 记一次调用。 */
  record(input: {
    readonly toolCallId: string;
    readonly botId: string;
    readonly connectorId: string;
    readonly connectionId: string;
    readonly tool: string;
  }): void {
    this.ctx.storage.sql.exec(
      `INSERT INTO conn_connector_tool_calls (tool_call_id, bot_id, connector_id, connection_id, tool, called_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
      input.toolCallId,
      input.botId,
      input.connectorId,
      input.connectionId,
      input.tool,
      isoTime(this.ctx.now()),
    );
  }

  /** 这个 connector 自 `since` 起的调用次数（每日上限，所有者级：所有 bot、所有连接合计）。 */
  countSince(connectorId: string, since: Date): number {
    return this.ctx.storage.sql
      .exec<{ n: number }>(
        "SELECT COUNT(*) AS n FROM conn_connector_tool_calls WHERE connector_id = ? AND called_at >= ?",
        connectorId,
        isoTime(since),
      )
      .one().n;
  }

  /** 待换占位的调用数（断开即清的审计「清除了几个 tool part」按断开时标上的条数记）。 */
  countPendingFor(connectionId: string): number {
    return this.ctx.storage.sql
      .exec<{ n: number }>(
        `SELECT COUNT(*) AS n FROM conn_connector_tool_calls
         WHERE connection_id = ? AND clear = 'disconnected' AND cleared_at IS NULL`,
        connectionId,
      )
      .one().n;
  }

  /** 推进过期水位：`called_at` 早于 `cutoff`、还没标过的调用标成 `expired`。 */
  markExpired(cutoff: Date): number {
    return this.ctx.storage.sql
      .exec(
        `UPDATE conn_connector_tool_calls SET clear = 'expired'
         WHERE cleared_at IS NULL AND clear IS NULL AND called_at < ? RETURNING tool_call_id`,
        isoTime(cutoff),
      )
      .toArray().length;
  }

  /** 已标、还没换占位的调用，旧的在前（断开的优先）。 */
  listPending(limit: number): PendingClear[] {
    return this.ctx.storage.sql
      .exec<PendingRow>(
        `SELECT seq, tool_call_id, bot_id, connector_id, tool, called_at, clear FROM conn_connector_tool_calls
         WHERE clear IS NOT NULL AND cleared_at IS NULL
         ORDER BY clear = 'disconnected' DESC, called_at LIMIT ?`,
        limit,
      )
      .toArray()
      .map((row) => ({
        seq: row.seq,
        toolCallId: row.tool_call_id,
        botId: row.bot_id,
        connectorId: row.connector_id,
        tool: row.tool,
        calledAt: row.called_at,
        clear: row.clear,
      }));
  }

  /** 换完占位（或线程里已找不到那条 tool part）。按 `listPending` 回的行号。 */
  markCleared(seqs: readonly number[]): void {
    if (seqs.length === 0) return;
    this.ctx.storage.sql.exec(
      `UPDATE conn_connector_tool_calls SET cleared_at = ?
       WHERE seq IN (SELECT value FROM json_each(?)) AND clear IS NOT NULL`,
      isoTime(this.ctx.now()),
      JSON.stringify(seqs),
    );
  }
}
