import { fromJson, isoTime, toJson } from "@sigla/do-sqlite";

import type { AuditEvent, AuditStage } from "../../../domain/entities/auditEvent";
import type { RepositoryContext } from "./context";

type AuditEventRow = {
  seq: number;
  bot_id: string | null;
  approval_id: string | null;
  stage: AuditStage;
  detail_json: string;
  at: string;
};

/** `audit_events`（schema v13，SIGLA-1832，ADR-0218 §8）：只追加，不改不删（随 bot / 所有者硬删一并清）。 */
export class AuditEventRepository {
  private readonly ctx: RepositoryContext;

  constructor(ctx: RepositoryContext) {
    this.ctx = ctx;
  }

  /** `botId` = null：所有者级事件（kill switch / 策略变化）。 */
  append(input: {
    readonly botId: string | null;
    readonly approvalId: string | null;
    readonly stage: AuditStage;
    readonly detail: Readonly<Record<string, unknown>>;
  }): void {
    this.ctx.storage.sql.exec(
      `INSERT INTO bot_audit_events (bot_id, approval_id, stage, detail_json, at) VALUES (?, ?, ?, ?, ?)`,
      input.botId,
      input.approvalId,
      input.stage,
      toJson(input.detail),
      isoTime(this.ctx.now()),
    );
  }

  /** 所有者级事件、发生时刻由调用方给（能力 context 经宿主端口记的审计，与调用方同事务；SIG-234 自组合根的宿主端口下沉）。 */
  appendOwnerEventAt(stage: AuditStage, detail: unknown, at: string): void {
    this.ctx.storage.sql.exec(
      `INSERT INTO bot_audit_events (bot_id, approval_id, stage, detail_json, at) VALUES (NULL, NULL, ?, ?, ?)`,
      stage,
      JSON.stringify(detail),
      at,
    );
  }

  /** 一张审批的全部审计（按发生先后）。 */
  listByApproval(approvalId: string): AuditEvent[] {
    return this.ctx.storage.sql
      .exec<AuditEventRow>(
        `SELECT seq, bot_id, approval_id, stage, detail_json, at FROM bot_audit_events WHERE approval_id = ? ORDER BY seq`,
        approvalId,
      )
      .toArray()
      .map(toEvent);
  }

  /** 所有者级事件（kill switch / 策略变化），新的在前。 */
  listOwnerEvents(limit: number): AuditEvent[] {
    return this.ctx.storage.sql
      .exec<AuditEventRow>(
        `SELECT seq, bot_id, approval_id, stage, detail_json, at FROM bot_audit_events WHERE bot_id IS NULL
         ORDER BY seq DESC LIMIT ?`,
        limit,
      )
      .toArray()
      .map(toEvent);
  }

  /** 所有者级、stage 在给定清单内的最近事件，新的在前。 */
  listOwnerEventsByStage(stages: readonly AuditStage[], limit: number): AuditEvent[] {
    if (stages.length === 0) return [];
    return this.ctx.storage.sql
      .exec<AuditEventRow>(
        `SELECT seq, bot_id, approval_id, stage, detail_json, at FROM bot_audit_events
         WHERE bot_id IS NULL AND stage IN (SELECT value FROM json_each(?))
         ORDER BY seq DESC LIMIT ?`,
        JSON.stringify(stages),
        limit,
      )
      .toArray()
      .map(toEvent);
  }

  /**
   * 某台电脑的最近活动（SIGLA-2260，规格 §10.1）：所有者级、`detail.nodeId` 命中、stage 在给定清单内，新的在前。
   * 桌面节点的 6 个 stage 都在 `bot_id IS NULL` 下，删 bot 保留、所有者硬删随表清掉。
   */
  listOwnerEventsForNode(
    nodeId: string,
    stages: readonly AuditStage[],
    limit: number,
  ): AuditEvent[] {
    if (stages.length === 0) return [];
    const marks = stages.map(() => "?").join(", ");
    return this.ctx.storage.sql
      .exec<AuditEventRow>(
        `SELECT seq, bot_id, approval_id, stage, detail_json, at FROM bot_audit_events
         WHERE bot_id IS NULL AND stage IN (${marks}) AND json_extract(detail_json, '$.nodeId') = ?
         ORDER BY seq DESC LIMIT ?`,
        ...stages,
        nodeId,
        limit,
      )
      .toArray()
      .map(toEvent);
  }
}

function toEvent(row: AuditEventRow): AuditEvent {
  return {
    seq: row.seq,
    botId: row.bot_id,
    approvalId: row.approval_id,
    stage: row.stage,
    detail: fromJson(row.detail_json) as Readonly<Record<string, unknown>>,
    at: row.at,
  };
}
