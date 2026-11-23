import type { ToolNetwork } from "@sigla/agent-tooling";
import { fromJson, isoTime, toJson } from "@sigla/do-sqlite";

import {
  nextExecution,
  type VenueExecution,
  type VenueExecutionEvent,
  type VenueExecutionStatus,
} from "../../../domain/entities/venueExecution";
import type { RepositoryContext } from "./context";

type VenueExecutionRow = {
  client_order_id: string;
  approval_id: string;
  leg: number;
  bot_id: string | null;
  deployment_id: string | null;
  venue: string;
  network: ToolNetwork;
  account: string;
  status: VenueExecutionStatus;
  request_json: string;
  outcome_json: string | null;
  created_at: string;
  updated_at: string;
  submitted_at: string | null;
};

const COLUMNS = `client_order_id, approval_id, leg, bot_id, deployment_id, venue, network, account, status, request_json,
  outcome_json, created_at, updated_at, submitted_at`;

export interface RegisterExecutionInput {
  readonly clientOrderId: string;
  readonly approvalId: string;
  /** 该审批里的第几笔（0 起）；缺省 0 = 单笔写。 */
  readonly leg?: number;
  /** bot 来源；策略部署来源为 null（SIGLA-2041）。 */
  readonly botId: string | null;
  /** 策略部署来源时的部署 id；缺省 null。与 `botId` 至少有一个（表级 CHECK）。 */
  readonly deploymentId?: string | null;
  readonly venue: string;
  readonly network: ToolNetwork;
  readonly account: string;
  readonly request: unknown;
  /** 来源 Run 所属 Routine（账本自带来源列，SIG-91）；非 Routine 来源缺省 null。 */
  readonly routineId?: string | null;
  /** 策略放行（闸内自动执行、没经人审）的那笔；缺省 false。 */
  readonly auto?: boolean;
}

/** `venue_executions`（schema v13，SIGLA-1832；v38 起一张审批可多行，SIGLA-2209）：迁移合法性由 domain `nextExecution` 判定，这里只落库（乐观并发）。 */
export class VenueExecutionRepository {
  private readonly ctx: RepositoryContext;

  constructor(ctx: RepositoryContext) {
    this.ctx = ctx;
  }

  /** 登记一次尝试（`pending`）。同一单号 / 同一审批同一笔已有一行 ⇒ null：不重复尝试。 */
  register(input: RegisterExecutionInput): VenueExecution | null {
    const at = isoTime(this.ctx.now());
    const inserted = this.ctx.storage.sql
      .exec(
        `INSERT INTO te_venue_executions (client_order_id, approval_id, leg, bot_id, deployment_id, venue, network, account,
           status, request_json, routine_id, auto, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?, ?)
         ON CONFLICT DO NOTHING RETURNING client_order_id`,
        input.clientOrderId,
        input.approvalId,
        input.leg ?? 0,
        input.botId,
        input.deploymentId ?? null,
        input.venue,
        input.network,
        input.account,
        toJson(input.request),
        input.routineId ?? null,
        input.auto === true ? 1 : 0,
        at,
        at,
      )
      .toArray().length;
    return inserted > 0 ? this.get(input.clientOrderId) : null;
  }

  get(clientOrderId: string): VenueExecution | null {
    const [row] = this.ctx.storage.sql
      .exec<VenueExecutionRow>(
        `SELECT ${COLUMNS} FROM te_venue_executions WHERE client_order_id = ?`,
        clientOrderId,
      )
      .toArray();
    return row ? toExecution(row) : null;
  }

  /** 该审批登记过的全部尝试，按笔序（单笔写至多一行）。 */
  listByApproval(approvalId: string): VenueExecution[] {
    return this.ctx.storage.sql
      .exec<VenueExecutionRow>(
        `SELECT ${COLUMNS} FROM te_venue_executions WHERE approval_id = ? ORDER BY leg`,
        approvalId,
      )
      .toArray()
      .map(toExecution);
  }

  /** 推进一步；`outcome` 只在进 settled / unresolved 时给。被别处先推进 / 非法迁移 ⇒ null。 */
  advance(
    execution: VenueExecution,
    event: VenueExecutionEvent,
    outcome?: unknown,
  ): VenueExecution | null {
    const next = nextExecution(execution.status, event);
    if (next === null) return null;
    const at = isoTime(this.ctx.now());
    const changed = this.ctx.storage.sql
      .exec(
        `UPDATE te_venue_executions SET status = ?, outcome_json = ?, updated_at = ?,
           submitted_at = CASE WHEN ? = 'submitted' THEN ? ELSE submitted_at END
         WHERE client_order_id = ? AND status = ? RETURNING client_order_id`,
        next,
        outcome === undefined ? null : toJson(outcome),
        at,
        next,
        at,
        execution.clientOrderId,
        execution.status,
      )
      .toArray().length;
    return changed > 0 ? this.get(execution.clientOrderId) : null;
  }

  /** 该网络 `since`（ISO）之后提交过的尝试（交易用量：action 预算与当日累计 notional，SIGLA-1833）。 */
  submittedSince(network: ToolNetwork, since: string): VenueExecution[] {
    return this.ctx.storage.sql
      .exec<VenueExecutionRow>(
        `SELECT ${COLUMNS} FROM te_venue_executions WHERE network = ? AND submitted_at >= ? ORDER BY submitted_at`,
        network,
        since,
      )
      .toArray()
      .map(toExecution);
  }

  /**
   * 某 Routine 自 `since` 起由策略放行（闸内自动执行、没经人审）且已提交的尝试（SIGLA-1835 Routine 自动下单预算）：账本行自带来源
   * （`routine_id` / `auto`，SIG-91），不联审批表。
   */
  autoSubmittedForRoutine(routineId: string, since: string): VenueExecution[] {
    return this.ctx.storage.sql
      .exec<VenueExecutionRow>(
        `SELECT ${COLUMNS} FROM te_venue_executions
         WHERE routine_id = ? AND auto = 1 AND submitted_at >= ?
         ORDER BY submitted_at`,
        routineId,
        since,
      )
      .toArray()
      .map(toExecution);
  }
}

function toExecution(row: VenueExecutionRow): VenueExecution {
  return {
    clientOrderId: row.client_order_id,
    approvalId: row.approval_id,
    leg: row.leg,
    botId: row.bot_id,
    deploymentId: row.deployment_id,
    venue: row.venue,
    network: row.network,
    account: row.account,
    status: row.status,
    request: fromJson(row.request_json),
    outcome: row.outcome_json === null ? null : fromJson(row.outcome_json),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    submittedAt: row.submitted_at,
  };
}
