import { z } from "zod";

import { TaintSourcesSchema, type SkillInContext, type TaintSource } from "@sigla/agent-tooling";
import {
  isApprovalOutcome,
  type ApprovalDecider,
  type ApprovalRepositoryPort,
  type ApprovalStatus,
  type ApprovalTransition,
} from "@sigla/approval-protocol";
import { fromJson, isoTime, toJson } from "@sigla/do-sqlite";

import type {
  ExecutionApproval,
  ExecutionApprovalKind,
} from "../../../domain/entities/executionApproval";
import type { RepositoryContext } from "./context";

type ApprovalRow = {
  approval_id: string;
  kind: ExecutionApprovalKind;
  bot_id: string | null;
  routine_id: string | null;
  source_deployment_id: string | null;
  action: string;
  intent_hash: string;
  intent_json: string;
  preview_json: string | null;
  source_run_id: string | null;
  source_tool_call_id: string;
  reason_codes_json: string;
  taint_sources_json: string;
  skills_in_context_json: string;
  deadline: number;
  status: ApprovalStatus;
  result_json: string | null;
  decided_by: ApprovalDecider | null;
  version: number;
  created_at: string;
  updated_at: string;
  resolved_at: string | null;
};

const COLUMNS = `approval_id, kind, bot_id, routine_id, source_deployment_id, action, intent_hash, intent_json, preview_json,
  source_run_id, source_tool_call_id, reason_codes_json, taint_sources_json, skills_in_context_json, deadline, status, result_json,
  decided_by, version, created_at, updated_at, resolved_at`;

const SkillsSchema = z.array(
  z.object({
    skillId: z.string(),
    version: z.number(),
    trust: z.enum(["trusted", "untrusted"]),
    origin: z.string(),
  }),
);

export interface CreateExecutionApprovalInput {
  /** 缺省 `venue_write`。 */
  readonly kind?: ExecutionApprovalKind;
  readonly botId: string | null;
  readonly routineId: string | null;
  readonly sourceDeploymentId: string | null;
  readonly action: string;
  readonly intentHash: string;
  readonly intent: unknown;
  readonly preview: unknown;
  readonly sourceRunId: string | null;
  readonly sourceToolCallId: string;
  readonly reasonCodes: readonly string[];
  readonly taintSources: readonly TaintSource[];
  readonly skillsInContext: readonly SkillInContext[];
  readonly deadline: number;
  readonly createdAt: Date;
}

/**
 * `te_approvals`（SIG-88 / SIG-90）：`venue_write` 与 `live_deployment` 审批的存储。迁移合法性由 `@sigla/approval-protocol` 判，这里只落库：`transition` 以读到的旧状态
 * 做乐观并发（被别的调用先改了就回 null），每次迁移 `version` 加一、进结算态同一条 UPDATE 记 `resolved_at`。回执锚点不在这里（投影方的事）。
 */
export class ExecutionApprovalRepository implements ApprovalRepositoryPort<ExecutionApproval> {
  private readonly ctx: RepositoryContext;

  constructor(ctx: RepositoryContext) {
    this.ctx = ctx;
  }

  create(input: CreateExecutionApprovalInput): ExecutionApproval {
    const at = isoTime(input.createdAt);
    const id = this.ctx.newId();
    this.ctx.storage.sql.exec(
      `INSERT INTO te_approvals (approval_id, bot_id, routine_id, source_deployment_id, kind, action, intent_hash, intent_json,
         preview_json, source_run_id, source_tool_call_id, reason_codes_json, taint_sources_json, skills_in_context_json, deadline,
         status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)`,
      id,
      input.botId,
      input.routineId,
      input.sourceDeploymentId,
      input.kind ?? "venue_write",
      input.action,
      input.intentHash,
      toJson(input.intent),
      input.preview === null || input.preview === undefined ? null : toJson(input.preview),
      input.sourceRunId,
      input.sourceToolCallId,
      toJson(input.reasonCodes),
      toJson(TaintSourcesSchema.parse(input.taintSources)),
      toJson(input.skillsInContext),
      input.deadline,
      at,
      at,
    );
    return this.get(id)!;
  }

  get(id: string): ExecutionApproval | null {
    const [row] = this.ctx.storage.sql
      .exec<ApprovalRow>(`SELECT ${COLUMNS} FROM te_approvals WHERE approval_id = ?`, id)
      .toArray();
    return row ? toApproval(row) : null;
  }

  /** 这些 id 里本所有者有的（投影对账，ADR-0320 §5）；不认识的 id 不回。 */
  listByIds(ids: readonly string[]): ExecutionApproval[] {
    if (ids.length === 0) return [];
    return this.ctx.storage.sql
      .exec<ApprovalRow>(
        `SELECT ${COLUMNS} FROM te_approvals WHERE approval_id IN (SELECT value FROM json_each(?)) ORDER BY rowid`,
        JSON.stringify(ids),
      )
      .toArray()
      .map(toApproval);
  }

  /** 策略部署来源的同一笔（部署 + 幂等键）已有的那张（至多一张，`te_approvals_strategy_write` 守）。 */
  findStrategyWrite(deploymentId: string, writeKey: string): ExecutionApproval | null {
    const [row] = this.ctx.storage.sql
      .exec<ApprovalRow>(
        `SELECT ${COLUMNS} FROM te_approvals WHERE source_deployment_id = ? AND source_tool_call_id = ?`,
        deploymentId,
        writeKey,
      )
      .toArray();
    return row ? toApproval(row) : null;
  }

  /** 同一 bot 同一意图还挂着的那张（至多一张，部分唯一索引守）。 */
  findPendingByIntent(botId: string, intentHash: string): ExecutionApproval | null {
    const [row] = this.ctx.storage.sql
      .exec<ApprovalRow>(
        `SELECT ${COLUMNS} FROM te_approvals WHERE bot_id = ? AND intent_hash = ? AND status = 'pending'`,
        botId,
        intentHash,
      )
      .toArray();
    return row ? toApproval(row) : null;
  }

  /** 该 bot 还没结算的审批（待确认 / 已批准执行中），按创建先后。 */
  listUnresolved(botId: string): ExecutionApproval[] {
    return this.ctx.storage.sql
      .exec<ApprovalRow>(
        `SELECT ${COLUMNS} FROM te_approvals WHERE bot_id = ? AND resolved_at IS NULL ORDER BY rowid`,
        botId,
      )
      .toArray()
      .map(toApproval);
  }

  /** 卡在 approved（已批准、执行没走到结算）的：驱逐打断的候选，DO 起来后回读收口。 */
  listApproved(): ExecutionApproval[] {
    return this.ctx.storage.sql
      .exec<ApprovalRow>(
        `SELECT ${COLUMNS} FROM te_approvals WHERE status = 'approved' ORDER BY rowid`,
      )
      .toArray()
      .map(toApproval);
  }

  /** 到点要收的：没结算的最早 deadline（DO 节拍据此拨 alarm）；没有为 null。 */
  nextDeadline(): number | null {
    const [row] = this.ctx.storage.sql
      .exec<{
        at: number | null;
      }>(`SELECT MIN(deadline) AS at FROM te_approvals WHERE status IN ('pending', 'approved')`)
      .toArray();
    return row?.at ?? null;
  }

  /** deadline 已到、还没结算的（节拍逐张交生命周期收口）。 */
  listDue(nowMs: number): ExecutionApproval[] {
    return this.ctx.storage.sql
      .exec<ApprovalRow>(
        `SELECT ${COLUMNS} FROM te_approvals WHERE status IN ('pending', 'approved') AND deadline <= ? ORDER BY deadline`,
        nowMs,
      )
      .toArray()
      .map(toApproval);
  }

  transition(
    id: string,
    expected: ApprovalStatus,
    next: ApprovalTransition,
  ): ExecutionApproval | null {
    const at = isoTime(this.ctx.now());
    const resolved = isApprovalOutcome(next.status);
    const changed = this.ctx.storage.sql
      .exec(
        `UPDATE te_approvals SET status = ?, updated_at = ?, version = version + 1,
           result_json = CASE WHEN ? THEN ? ELSE result_json END,
           decided_by = COALESCE(?, decided_by),
           intent_json = CASE WHEN ? THEN ? ELSE intent_json END,
           resolved_at = CASE WHEN ? THEN ? ELSE NULL END
         WHERE approval_id = ? AND status = ? RETURNING approval_id`,
        next.status,
        at,
        next.result === undefined ? 0 : 1,
        next.result === undefined ? null : toJson(next.result),
        next.decidedBy ?? null,
        next.intent === undefined ? 0 : 1,
        next.intent === undefined ? null : toJson(next.intent),
        resolved ? 1 : 0,
        at,
        id,
        expected,
      )
      .toArray().length;
    return changed > 0 ? this.get(id) : null;
  }
}

function toApproval(row: ApprovalRow): ExecutionApproval {
  const codes = fromJson(row.reason_codes_json);
  return {
    id: row.approval_id,
    kind: row.kind,
    botId: row.bot_id,
    routineId: row.routine_id,
    sourceDeploymentId: row.source_deployment_id,
    action: row.action,
    intentHash: row.intent_hash,
    intent: fromJson(row.intent_json),
    preview: row.preview_json === null ? null : fromJson(row.preview_json),
    sourceRunId: row.source_run_id,
    sourceToolCallId: row.source_tool_call_id,
    reasonCodes: Array.isArray(codes) ? codes.map(String) : [],
    taintSources: TaintSourcesSchema.parse(fromJson(row.taint_sources_json)),
    skillsInContext: SkillsSchema.parse(
      fromJson(row.skills_in_context_json),
    ) as readonly SkillInContext[],
    deadline: row.deadline,
    status: row.status,
    result: row.result_json === null ? null : fromJson(row.result_json),
    decidedBy: row.decided_by,
    version: row.version,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    resolvedAt: row.resolved_at,
  };
}
