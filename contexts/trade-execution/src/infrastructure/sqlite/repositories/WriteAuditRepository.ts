import { fromJson, isoTime, toJson } from "@sigla/do-sqlite";

import type { RepositoryContext } from "./context";

/** 一条写审计（ADR-0218 §8）。 */
export interface WriteAuditEvent {
  readonly seq: number;
  readonly botId: string | null;
  readonly approvalId: string | null;
  readonly stage: string;
  readonly detail: Readonly<Record<string, unknown>>;
  readonly at: string;
}

type AuditRow = {
  seq: number;
  bot_id: string | null;
  approval_id: string | null;
  stage: string;
  detail_json: string;
  at: string;
};

/** `te_audit_events`（SIG-88）：写管线每段一条 + 所有者级的 kill switch / 策略变化。只追加。 */
export class WriteAuditRepository {
  private readonly ctx: RepositoryContext;

  constructor(ctx: RepositoryContext) {
    this.ctx = ctx;
  }

  /** `botId` = null：所有者级事件，或策略部署来源的写。 */
  append(input: {
    readonly botId: string | null;
    readonly approvalId: string | null;
    readonly stage: string;
    readonly detail: Readonly<Record<string, unknown>>;
  }): void {
    this.ctx.storage.sql.exec(
      `INSERT INTO te_audit_events (bot_id, approval_id, stage, detail_json, at) VALUES (?, ?, ?, ?, ?)`,
      input.botId,
      input.approvalId,
      input.stage,
      toJson(input.detail),
      isoTime(this.ctx.now()),
    );
  }

  /** 一张审批的全部审计（按发生先后）。 */
  listByApproval(approvalId: string): WriteAuditEvent[] {
    return this.ctx.storage.sql
      .exec<AuditRow>(
        `SELECT seq, bot_id, approval_id, stage, detail_json, at FROM te_audit_events WHERE approval_id = ? ORDER BY seq`,
        approvalId,
      )
      .toArray()
      .map(toEvent);
  }

  /** 所有者级事件（kill switch / 策略变化），新的在前。 */
  listOwnerEvents(limit: number): WriteAuditEvent[] {
    return this.ctx.storage.sql
      .exec<AuditRow>(
        `SELECT seq, bot_id, approval_id, stage, detail_json, at FROM te_audit_events
         WHERE bot_id IS NULL AND approval_id IS NULL ORDER BY seq DESC LIMIT ?`,
        limit,
      )
      .toArray()
      .map(toEvent);
  }
}

function toEvent(row: AuditRow): WriteAuditEvent {
  return {
    seq: row.seq,
    botId: row.bot_id,
    approvalId: row.approval_id,
    stage: row.stage,
    detail: fromJson(row.detail_json) as Readonly<Record<string, unknown>>,
    at: row.at,
  };
}
