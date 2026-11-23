import { fromJson, isoTime, toJson } from "@sigla/do-sqlite";

import {
  nextExternalWriteExecution,
  type ExternalWriteExecution,
  type ExternalWriteExecutionEvent,
  type ExternalWriteExecutionStatus,
} from "../../../../domain/entities/externalWriteExecution";
import type { RepositoryContext } from "../context";

type Row = {
  approval_id: string;
  bot_id: string;
  connection_id: string;
  status: ExternalWriteExecutionStatus;
  outcome_json: string | null;
  created_at: string;
  updated_at: string;
  submitted_at: string | null;
};

const COLUMNS =
  "approval_id, bot_id, connection_id, status, outcome_json, created_at, updated_at, submitted_at";

/** `external_write_executions`（schema v55，SIGLA-2394）：迁移合法性由 domain `nextExecution` 判定，这里只落库（乐观并发）。 */
export class ExternalWriteExecutionRepository {
  private readonly ctx: RepositoryContext;

  constructor(ctx: RepositoryContext) {
    this.ctx = ctx;
  }

  /** 登记这张审批的尝试（`pending`）。已有一行 ⇒ null：不重复尝试。 */
  register(input: {
    readonly approvalId: string;
    readonly botId: string;
    readonly connectionId: string;
    /** 这次是策略自动放行（`policy` 决定）的：当日上限按它数（原先 JOIN 审批表，connectors 不读别的 context 的表，SIG-143）。 */
    readonly auto: boolean;
    /** 来源 Run（污染下自动写的每 Run 上限按它数）；无 Run 来源为 null。 */
    readonly sourceRunId: string | null;
    /** 审批落库的污染来源非空（ADR-0292 §6）。 */
    readonly tainted: boolean;
  }): ExternalWriteExecution | null {
    const at = isoTime(this.ctx.now());
    const inserted = this.ctx.storage.sql
      .exec(
        `INSERT INTO conn_external_write_executions (approval_id, bot_id, connection_id, status, created_at, updated_at, auto, source_run_id, tainted)
         VALUES (?, ?, ?, 'pending', ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING RETURNING approval_id`,
        input.approvalId,
        input.botId,
        input.connectionId,
        at,
        at,
        input.auto ? 1 : 0,
        input.sourceRunId,
        input.tainted ? 1 : 0,
      )
      .toArray().length;
    return inserted > 0 ? this.get(input.approvalId) : null;
  }

  get(approvalId: string): ExternalWriteExecution | null {
    const [row] = this.ctx.storage.sql
      .exec<Row>(
        `SELECT ${COLUMNS} FROM conn_external_write_executions WHERE approval_id = ?`,
        approvalId,
      )
      .toArray();
    return row === undefined ? null : toExecution(row);
  }

  /**
   * 该（bot, 连接）自 `since` 起自动执行（`policy` 放行）过的自有写次数（ADR-0290 §5 当日上限）：按执行账本的登记算，做没做成都计。
   */
  countAutoSince(botId: string, connectionId: string, since: Date): number {
    const [row] = this.ctx.storage.sql
      .exec<{ n: number }>(
        `SELECT COUNT(*) AS n FROM conn_external_write_executions
         WHERE bot_id = ? AND connection_id = ? AND created_at >= ? AND auto = 1`,
        botId,
        connectionId,
        isoTime(since),
      )
      .toArray();
    return row?.n ?? 0;
  }

  /** 这个 Run 在污染下自动执行过的自有写次数（ADR-0292 §6 上限）：登记时记下审批的污染来源是否非空（`tainted`）。 */
  countTaintedAutoInRun(botId: string, runId: string): number {
    const [row] = this.ctx.storage.sql
      .exec<{ n: number }>(
        `SELECT COUNT(*) AS n FROM conn_external_write_executions
         WHERE bot_id = ? AND source_run_id = ? AND auto = 1 AND tainted = 1`,
        botId,
        runId,
      )
      .toArray();
    return row?.n ?? 0;
  }

  /** 推进一步；`outcome` 只在进 settled / unresolved 时给。被别处先推进 / 非法迁移 ⇒ null。 */
  advance(
    execution: ExternalWriteExecution,
    event: ExternalWriteExecutionEvent,
    outcome?: unknown,
  ): ExternalWriteExecution | null {
    const next = nextExternalWriteExecution(execution.status, event);
    if (next === null) return null;
    const at = isoTime(this.ctx.now());
    const changed = this.ctx.storage.sql
      .exec(
        `UPDATE conn_external_write_executions SET status = ?, outcome_json = ?, updated_at = ?,
           submitted_at = CASE WHEN ? = 'submitted' THEN ? ELSE submitted_at END
         WHERE approval_id = ? AND status = ? RETURNING approval_id`,
        next,
        outcome === undefined ? null : toJson(outcome),
        at,
        next,
        at,
        execution.approvalId,
        execution.status,
      )
      .toArray().length;
    return changed > 0 ? this.get(execution.approvalId) : null;
  }
}

function toExecution(row: Row): ExternalWriteExecution {
  return {
    approvalId: row.approval_id,
    botId: row.bot_id,
    connectionId: row.connection_id,
    status: row.status,
    outcome: row.outcome_json === null ? null : fromJson(row.outcome_json),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    submittedAt: row.submitted_at,
  };
}
