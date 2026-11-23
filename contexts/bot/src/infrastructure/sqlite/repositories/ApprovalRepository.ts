import {
  SkillsInContextSchema,
  TaintSourcesSchema,
  type SkillInContext,
  type TaintSource,
} from "@sigla/agent-tooling";
import {
  APPROVAL_STATUS_RANK,
  isApprovalOutcome,
  type ApprovalAuthority,
  type ApprovalDecider,
  type ApprovalRepositoryPort,
  type ApprovalStatus,
  type ApprovalTransition,
} from "@sigla/approval-protocol";
import { fromJson, isoTime, toJson } from "@sigla/do-sqlite";

import {
  APPROVAL_REASON_CODES,
  type Approval,
  type ApprovalKind,
  type ApprovalReasonCode,
} from "../../../domain/entities/approval";
import type { RepositoryContext } from "./context";

type ApprovalRow = {
  approval_id: string;
  bot_id: string | null;
  source_deployment_id: string | null;
  kind: ApprovalKind;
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
  receipt_after_message_id: string | null;
  created_at: string;
  updated_at: string;
  resolved_at: string | null;
};

const COLUMNS = `approval_id, bot_id, source_deployment_id, kind, action, intent_hash, intent_json, preview_json,
  source_run_id, source_tool_call_id, reason_codes_json, taint_sources_json, skills_in_context_json, deadline, status, result_json,
  decided_by, receipt_after_message_id, created_at, updated_at, resolved_at`;

export interface CreateApprovalInput {
  /** bot 来源；策略部署来源为 null（SIGLA-2041）。 */
  readonly botId: string | null;
  /** 策略部署来源时的部署 id；缺省 null。与 `botId` 至少有一个（表级 CHECK）。 */
  readonly sourceDeploymentId?: string | null;
  readonly kind: ApprovalKind;
  readonly action: string;
  readonly intentHash: string;
  readonly intent: unknown;
  readonly preview: unknown;
  readonly sourceRunId: string | null;
  readonly sourceToolCallId: string;
  readonly reasonCodes: readonly ApprovalReasonCode[];
  /** 缺省空（策略部署来源没有模型上下文）。 */
  readonly taintSources?: readonly TaintSource[];
  /** 在场 skill（ADR-0307 §6.3）：缺省空（策略部署来源没有模型上下文）。 */
  readonly skillsInContext?: readonly SkillInContext[];
  readonly deadline: number;
  /** 建立时刻：调用方按同一次取时派生 `deadline` 时传入，保证 deadline − createdAt 恰为审批时长；缺省现取。 */
  readonly createdAt?: Date;
}

/**
 * `approvals`（schema v11，SIGLA-1831；v13 加 `preview_json`，SIGLA-1832）。状态迁移的合法性由 `@sigla/approval-protocol` 的 `nextApproval` 判定，这里只落库：`transition` 以读到的
 * 旧状态做乐观并发（被别的调用先改了就回 null），进结算态同一条 UPDATE 记 `resolved_at`。
 */
export class ApprovalRepository implements ApprovalRepositoryPort<Approval> {
  private readonly ctx: RepositoryContext;

  constructor(ctx: RepositoryContext) {
    this.ctx = ctx;
  }

  create(input: CreateApprovalInput): Approval {
    const at = isoTime(input.createdAt ?? this.ctx.now());
    const id = this.ctx.newId();
    this.ctx.storage.sql.exec(
      `INSERT INTO bot_approvals (approval_id, bot_id, source_deployment_id, kind, action, intent_hash, intent_json,
         preview_json, source_run_id, source_tool_call_id, reason_codes_json, taint_sources_json, skills_in_context_json, deadline, status,
         created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)`,
      id,
      input.botId,
      input.sourceDeploymentId ?? null,
      input.kind,
      input.action,
      input.intentHash,
      toJson(input.intent),
      input.preview === null || input.preview === undefined ? null : toJson(input.preview),
      input.sourceRunId,
      input.sourceToolCallId,
      toJson(input.reasonCodes),
      toJson(TaintSourcesSchema.parse(input.taintSources ?? [])),
      toJson(SkillsInContextSchema.parse(input.skillsInContext ?? [])),
      input.deadline,
      at,
      at,
    );
    return this.get(id)!;
  }

  get(id: string): Approval | null {
    const [row] = this.ctx.storage.sql
      .exec<ApprovalRow>(`SELECT ${COLUMNS} FROM bot_approvals WHERE approval_id = ?`, id)
      .toArray();
    return row ? toApproval(row) : null;
  }

  /**
   * 策略部署来源的同一笔写（部署 + 幂等键，SIGLA-2041）已有的那张审批（至多一张，`bot_approvals_strategy_write` 守）：重发时据它读回原结果。
   */
  findStrategyWrite(deploymentId: string, writeKey: string): Approval | null {
    const [row] = this.ctx.storage.sql
      .exec<ApprovalRow>(
        `SELECT ${COLUMNS} FROM bot_approvals WHERE source_deployment_id = ? AND source_tool_call_id = ?`,
        deploymentId,
        writeKey,
      )
      .toArray();
    return row ? toApproval(row) : null;
  }

  /** 同一意图还挂着的那张（至多一张，部分唯一索引守）。 */
  findPendingByIntent(botId: string, intentHash: string): Approval | null {
    const [row] = this.ctx.storage.sql
      .exec<ApprovalRow>(
        `SELECT ${COLUMNS} FROM bot_approvals WHERE bot_id = ? AND intent_hash = ? AND status = 'pending'`,
        botId,
        intentHash,
      )
      .toArray();
    return row ? toApproval(row) : null;
  }

  /**
   * 该 bot 回执挂在这些消息上的已结算审批，按结算先后（ADR-0242 不变量 11）：给模型 / 客户端的是窗口里的消息 id，压缩时是这次搬走的行。
   * 钉 `bot_approvals_bot_receipt_anchor`：读的行数随传入的 id 数、不随审批总数增长（按 `resolved_at` 排序会让 planner 改走
   * `bot_approvals_bot_resolved`、扫全 bot 的已结算行，一年线程 2 万行实测）；命中的行有界，在内存里排。锚点只在进结算态的同一条 UPDATE 里挂上，
   * 锚点非空即已结算（`resolved_at` 非空）。
   */
  listResolved(botId: string, anchorMessageIds: readonly string[]): Approval[] {
    if (anchorMessageIds.length === 0) return [];
    return this.ctx.storage.sql
      .exec<ApprovalRow & { seq: number }>(
        `SELECT ${COLUMNS}, rowid AS seq FROM bot_approvals INDEXED BY bot_approvals_bot_receipt_anchor
         WHERE bot_id = ? AND receipt_after_message_id IN (SELECT value FROM json_each(?))`,
        botId,
        JSON.stringify(anchorMessageIds),
      )
      .toArray()
      .sort((a, b) => (a.resolved_at ?? "").localeCompare(b.resolved_at ?? "") || a.seq - b.seq)
      .map(toApproval);
  }

  /** 该 bot 还没结算的审批（待确认 / 已批准执行中），按创建先后：deadline 24 h，至多几张。 */
  listUnresolved(botId: string): Approval[] {
    return this.ctx.storage.sql
      .exec<ApprovalRow>(
        `SELECT ${COLUMNS} FROM bot_approvals WHERE bot_id = ? AND resolved_at IS NULL ORDER BY rowid`,
        botId,
      )
      .toArray()
      .map(toApproval);
  }

  /** 该 bot 由这些 tool 调用发起的审批（摘要输入按 `sourceToolCallId` 对上 tool part，不读 tool part 里的意图，不变量 10）。 */
  listBySourceToolCalls(botId: string, toolCallIds: readonly string[]): Approval[] {
    if (toolCallIds.length === 0) return [];
    return this.ctx.storage.sql
      .exec<ApprovalRow>(
        `SELECT ${COLUMNS} FROM bot_approvals
         WHERE bot_id = ? AND source_tool_call_id IN (SELECT value FROM json_each(?)) ORDER BY rowid`,
        botId,
        JSON.stringify(toolCallIds),
      )
      .toArray()
      .map(toApproval);
  }

  /**
   * 该 bot 由这个 Run 发起、某动作（可限某状态）的审批，按创建先后（bot 自写 skill「同 Run 同名被拒过不再出卡」SIGLA-2490、「每 Run 至多一次
   * 提议」）。
   */
  listBySourceRun(
    botId: string,
    runId: string,
    action: string,
    status?: Approval["status"],
  ): Approval[] {
    return this.ctx.storage.sql
      .exec<ApprovalRow>(
        `SELECT ${COLUMNS} FROM bot_approvals
         WHERE bot_id = ?1 AND source_run_id = ?2 AND action = ?3 AND (?4 IS NULL OR status = ?4) ORDER BY rowid`,
        botId,
        runId,
        action,
        status ?? null,
      )
      .toArray()
      .map(toApproval);
  }

  /** 这次 Run 提出的全部审批（webhook Run 收尾判结局，SIGLA-2446）。 */
  listAllBySourceRun(runId: string): Approval[] {
    return this.ctx.storage.sql
      .exec<ApprovalRow>(
        `SELECT ${COLUMNS} FROM bot_approvals WHERE source_run_id = ? ORDER BY rowid`,
        runId,
      )
      .toArray()
      .map(toApproval);
  }

  /**
   * 卡在 approved（已批准、执行没走到结算）的：驱逐打断的候选，所有者 DO 起来后回读收口。只看 bot 自己结算的（交易执行环境的投影由执行
   * 环境收口，SIG-88）。
   */
  listApproved(): Approval[] {
    return this.ctx.storage.sql
      .exec<ApprovalRow>(
        `SELECT ${COLUMNS} FROM bot_approvals WHERE status = 'approved' AND authority = 'bot' ORDER BY rowid`,
      )
      .toArray()
      .map(toApproval);
  }

  /**
   * connector 内容留存（ADR-0299 §8「确认卡正文换占位」，SIGLA-2398）：改写一张审批的意图与预览快照（不动意图哈希、状态与结果）。
   * 只给对外写审批用：卡来自的 tool 调用到期 / 连接断开时，意图里的入参与卡上的对方内容换占位。
   */
  rewriteContent(
    id: string,
    intent: unknown,
    preview: unknown,
    taintSources: readonly TaintSource[],
  ): void {
    this.ctx.storage.sql.exec(
      `UPDATE bot_approvals SET intent_json = ?, preview_json = ?, taint_sources_json = ? WHERE approval_id = ?`,
      toJson(intent),
      preview === null || preview === undefined ? null : toJson(preview),
      toJson(TaintSourcesSchema.parse(taintSources)),
      id,
    );
  }

  /** 谁结算这张（ADR-0320 §5）：bot 自己，或交易执行环境（bot 只存投影）。不存在为 null。 */
  authorityOf(id: string): ApprovalAuthority | null {
    const [row] = this.ctx.storage.sql
      .exec<{
        authority: ApprovalAuthority;
      }>(`SELECT authority FROM bot_approvals WHERE approval_id = ?`, id)
      .toArray();
    return row?.authority ?? null;
  }

  /**
   * 落一张交易执行环境审批的投影（SIG-88，ADR-0320 §5 D2）：id 沿用执行环境的；意图哈希不参与去重（去重归执行环境），按 id 派生占住唯一索引。
   * 同 id 已有 → 不动（写 tool 的输出与 `approval.changed` 先后到都只落一次）。回落库后的那张与这次是否新落。
   */
  saveExecutionProjection(input: {
    readonly id: string;
    readonly botId: string;
    /** bot 侧的种类（缺省 `venue_write`）：开实盘（执行环境的 `live_deployment`，SIG-90）在 bot 里按 `persistent_change` 投影。 */
    readonly kind?: ApprovalKind;
    readonly action: string;
    readonly intent: unknown;
    readonly preview: unknown;
    readonly sourceRunId: string | null;
    readonly sourceToolCallId: string;
    readonly reasonCodes: readonly string[];
    readonly taintSources: readonly TaintSource[];
    readonly skillsInContext: readonly SkillInContext[];
    readonly deadline: number;
    readonly status: ApprovalStatus;
    readonly result: unknown;
    readonly decidedBy: ApprovalDecider | null;
    readonly version: number;
    /** 执行环境的建立时刻（ISO）：deadline − createdAt 恰为审批时长。 */
    readonly createdAt: string;
  }): { readonly approval: Approval; readonly created: boolean } {
    const at = input.createdAt;
    const resolved = isApprovalOutcome(input.status);
    const inserted = this.ctx.storage.sql.exec(
      `INSERT INTO bot_approvals (approval_id, bot_id, kind, action, intent_hash, intent_json, preview_json, source_run_id,
         source_tool_call_id, reason_codes_json, taint_sources_json, skills_in_context_json, deadline, status, result_json, decided_by,
         authority, version, created_at, updated_at, resolved_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'execution', ?, ?, ?, ?)
       ON CONFLICT (approval_id) DO NOTHING RETURNING approval_id`,
      input.id,
      input.botId,
      input.kind ?? "venue_write",
      input.action,
      `execution:${input.id}`,
      toJson(input.intent),
      input.preview === null || input.preview === undefined ? null : toJson(input.preview),
      input.sourceRunId,
      input.sourceToolCallId,
      toJson(input.reasonCodes),
      toJson(TaintSourcesSchema.parse(input.taintSources)),
      toJson(SkillsInContextSchema.parse(input.skillsInContext)),
      input.deadline,
      input.status,
      input.result === null || input.result === undefined ? null : toJson(input.result),
      input.decidedBy,
      input.version,
      at,
      at,
      resolved ? at : null,
    );
    return { approval: this.get(input.id)!, created: inserted.toArray().length > 0 };
  }

  /**
   * 推进一张执行环境审批的投影（`approval.changed` / 对账拉取）：只前进——版本更新、状态序不倒退才改（重复投递 / 乱序到达的旧版不动）。
   * 进结算态时挂回执锚点。回改后的那张；没改为 null。
   */
  advanceExecutionProjection(
    id: string,
    change: {
      readonly status: ApprovalStatus;
      readonly version: number;
      readonly decidedBy: ApprovalDecider | null;
      readonly result: unknown;
      readonly receiptAnchor: string | null;
    },
  ): Approval | null {
    const [row] = this.ctx.storage.sql
      .exec<{
        status: ApprovalStatus;
        version: number;
      }>(
        `SELECT status, version FROM bot_approvals WHERE approval_id = ? AND authority = 'execution'`,
        id,
      )
      .toArray();
    if (row === undefined || change.version <= row.version) return null;
    if (APPROVAL_STATUS_RANK[change.status] < APPROVAL_STATUS_RANK[row.status]) return null;
    const at = isoTime(this.ctx.now());
    const resolved = isApprovalOutcome(change.status);
    this.ctx.storage.sql.exec(
      `UPDATE bot_approvals SET status = ?, version = ?, decided_by = COALESCE(?, decided_by), updated_at = ?,
         result_json = CASE WHEN ? THEN ? ELSE result_json END,
         receipt_after_message_id = CASE WHEN ? THEN ? ELSE receipt_after_message_id END,
         resolved_at = CASE WHEN ? THEN COALESCE(resolved_at, ?) ELSE NULL END
       WHERE approval_id = ? AND version = ?`,
      change.status,
      change.version,
      change.decidedBy,
      at,
      change.result === undefined || change.result === null ? 0 : 1,
      change.result === undefined || change.result === null ? null : toJson(change.result),
      resolved && row.status !== change.status ? 1 : 0,
      change.receiptAnchor,
      resolved ? 1 : 0,
      at,
      id,
      row.version,
    );
    return this.get(id);
  }

  /** 还没终结的执行环境审批投影（对账用：线程打开 / 重连 / DO 唤醒时拉一次，ADR-0320 §5）。 */
  listOpenExecutionProjections(botId?: string): Approval[] {
    return this.ctx.storage.sql
      .exec<ApprovalRow>(
        `SELECT ${COLUMNS} FROM bot_approvals
         WHERE authority = 'execution' AND resolved_at IS NULL AND (?1 IS NULL OR bot_id = ?1) ORDER BY rowid`,
        botId ?? null,
      )
      .toArray()
      .map(toApproval);
  }

  transition(id: string, expected: ApprovalStatus, next: ApprovalTransition): Approval | null {
    const at = isoTime(this.ctx.now());
    const resolved = isApprovalOutcome(next.status);
    const changed = this.ctx.storage.sql
      .exec(
        `UPDATE bot_approvals SET status = ?, updated_at = ?,
           result_json = CASE WHEN ? THEN ? ELSE result_json END,
           decided_by = COALESCE(?, decided_by),
           intent_json = CASE WHEN ? THEN ? ELSE intent_json END,
           receipt_after_message_id = CASE WHEN ? THEN ? ELSE receipt_after_message_id END,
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
        next.receiptAnchor ?? null,
        resolved ? 1 : 0,
        at,
        id,
        expected,
      )
      .toArray().length;
    return changed > 0 ? this.get(id) : null;
  }

  /**
   * 已执行的审批补记事后变化（SIGLA-2022 画像撤销）：换执行结果、回执挂到 `anchor` 之后、结算时刻记为现在（回执随之挪到撤销那一刻）。
   * 只改 `executed` 的；别的状态 → null。
   */
  amendExecuted(id: string, result: unknown, anchor: string | null): Approval | null {
    const at = isoTime(this.ctx.now());
    const changed = this.ctx.storage.sql
      .exec(
        `UPDATE bot_approvals SET result_json = ?, receipt_after_message_id = ?, resolved_at = ?, updated_at = ?
         WHERE approval_id = ? AND status = 'executed' RETURNING approval_id`,
        toJson(result),
        anchor,
        at,
        at,
        id,
      )
      .toArray().length;
    return changed > 0 ? this.get(id) : null;
  }
}

const REASON_CODES: ReadonlySet<string> = new Set(APPROVAL_REASON_CODES);

function toApproval(row: ApprovalRow): Approval {
  const codes = fromJson(row.reason_codes_json);
  return {
    id: row.approval_id,
    botId: row.bot_id,
    sourceDeploymentId: row.source_deployment_id,
    kind: row.kind,
    action: row.action,
    intentHash: row.intent_hash,
    intent: fromJson(row.intent_json),
    preview: row.preview_json === null ? null : fromJson(row.preview_json),
    sourceRunId: row.source_run_id,
    sourceToolCallId: row.source_tool_call_id,
    // 闭合集：读出时滤掉不认识的（只做加法，回滚到旧版也不崩）
    reasonCodes: Array.isArray(codes)
      ? codes.filter((code): code is ApprovalReasonCode => REASON_CODES.has(String(code)))
      : [],
    taintSources: TaintSourcesSchema.parse(fromJson(row.taint_sources_json)),
    skillsInContext: SkillsInContextSchema.parse(fromJson(row.skills_in_context_json)),
    deadline: row.deadline,
    status: row.status,
    result: row.result_json === null ? null : fromJson(row.result_json),
    decidedBy: row.decided_by,
    receiptAfterMessageId: row.receipt_after_message_id,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    resolvedAt: row.resolved_at,
  };
}
