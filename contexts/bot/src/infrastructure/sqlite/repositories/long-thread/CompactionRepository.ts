import {
  TaintSourcesSchema,
  type ModelAccessMode,
  type ModelOrigin,
  type ModelProvider,
} from "@sigla/agent-tooling";
import { fromFlag, fromJson, isoTime, toFlag, toJson } from "@sigla/do-sqlite";

import { ApprovalLedgerSchema } from "../../../../domain/calculators/approvalLedger";
import type { UsageCompactionSample } from "../../../../domain/calculators/usage/usageRollup";
import {
  CompactionUsedSkillsSchema,
  ConstraintLedgerSchema,
  PreparedCompactionSchema,
  type CompactionJob,
  type CompactionModelCall,
  type CompactionRecord,
  type PreparedCompaction,
} from "../../../../domain/entities/compaction";
import type { RepositoryContext } from "../context";

type CallRow = {
  model_access: ModelAccessMode;
  provider: ModelProvider;
  model_id: string;
  input_tokens: number;
  output_tokens: number;
  cached_tokens: number;
  cost_estimate_usd: string | null;
};

type RecordRow = {
  compaction_id: string;
  bot_id: string;
  created_at: string;
  cut_message_id: string;
  summary: string;
  ledger_json: string;
  degraded: number;
  taint_sources_json: string;
  model_origin: ModelOrigin;
  approval_ledger_json: string;
  used_skills_json: string;
  call_id: string | null;
} & { [K in keyof CallRow]: CallRow[K] | null };

/** 压缩编排落一条压缩记录的入参：`callId` = 产出这份摘要的那次请求（`insertCall` 的返回）；降级且没拿到回报为 null。 */
export type NewCompactionRecord = Omit<
  CompactionRecord,
  "compactionId" | "createdAt" | "modelCall" | "usedSkills"
> & {
  readonly callId: string | null;
  /** 缺省 = 没用过 skill。 */
  readonly usedSkills?: readonly string[];
};

function toCall(row: RecordRow): CompactionModelCall | null {
  if (row.model_access === null || row.provider === null || row.model_id === null) return null;
  return {
    modelAccess: row.model_access,
    provider: row.provider,
    modelId: row.model_id,
    inputTokens: row.input_tokens ?? 0,
    outputTokens: row.output_tokens ?? 0,
    cachedTokens: row.cached_tokens ?? 0,
    costEstimateUsd: row.cost_estimate_usd,
  };
}

function toRecord(row: RecordRow): CompactionRecord {
  return {
    compactionId: row.compaction_id,
    botId: row.bot_id,
    createdAt: row.created_at,
    cutMessageId: row.cut_message_id,
    summary: row.summary,
    ledger: ConstraintLedgerSchema.parse(fromJson(row.ledger_json)),
    degraded: fromFlag(row.degraded),
    taintSources: TaintSourcesSchema.parse(fromJson(row.taint_sources_json)),
    modelOrigin: row.model_origin,
    approvalLedger: ApprovalLedgerSchema.parse(fromJson(row.approval_ledger_json)),
    modelCall: toCall(row),
    usedSkills: CompactionUsedSkillsSchema.parse(fromJson(row.used_skills_json)),
  };
}

/**
 * 压缩的记账与记录（SIGLA-2008，ADR-0242 §8），两张表都只增不改：
 * - `bot_compaction_calls`：每次拿到回报的摘要请求一行（花费账，`GET /usage` 汇总它）；
 * - `bot_compactions`：每次压缩一行，最新一行是线程的当前摘要与账本，`call_id` 指向产出它的请求。
 * 删 bot 经外键级联。
 */
export class CompactionRepository {
  private readonly ctx: RepositoryContext;

  constructor(ctx: RepositoryContext) {
    this.ctx = ctx;
  }

  /** 记一次摘要请求的花费账，回 `call_id`。 */
  insertCall(botId: string, call: CompactionModelCall): string {
    const callId = this.ctx.newId();
    this.ctx.storage.sql.exec(
      `INSERT INTO bot_compaction_calls (call_id, bot_id, created_at, model_access, provider, model_id, input_tokens,
         output_tokens, cached_tokens, cost_estimate_usd)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      callId,
      botId,
      isoTime(this.ctx.now()),
      call.modelAccess,
      call.provider,
      call.modelId,
      call.inputTokens,
      call.outputTokens,
      call.cachedTokens,
      call.costEstimateUsd,
    );
    return callId;
  }

  insert(record: NewCompactionRecord): CompactionRecord {
    const compactionId = this.ctx.newId();
    this.ctx.storage.sql.exec(
      `INSERT INTO bot_compactions (compaction_id, bot_id, created_at, cut_message_id, summary, ledger_json, degraded,
         taint_sources_json, model_origin, approval_ledger_json, used_skills_json, call_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      compactionId,
      record.botId,
      isoTime(this.ctx.now()),
      record.cutMessageId,
      record.summary,
      toJson(record.ledger),
      toFlag(record.degraded),
      toJson(TaintSourcesSchema.parse(record.taintSources)),
      record.modelOrigin,
      toJson(record.approvalLedger),
      toJson(CompactionUsedSkillsSchema.parse(record.usedSkills ?? [])),
      record.callId,
    );
    const inserted = this.byId(compactionId);
    if (inserted === null) throw new Error("compaction record vanished after insert");
    return inserted;
  }

  /** 该 bot 最新的压缩记录（当前摘要与账本）；没压缩过 → null。 */
  latest(botId: string): CompactionRecord | null {
    return this.selectOne("c.bot_id = ? ORDER BY c.created_at DESC, c.compaction_id DESC", botId);
  }

  /** 该 bot 最新一次没降级的压缩记录：下一次摘要的「上一版摘要」，欠账从它的切点之后算起；没有 → null。 */
  latestAccepted(botId: string): CompactionRecord | null {
    return this.selectOne(
      "c.bot_id = ? AND c.degraded = 0 ORDER BY c.created_at DESC, c.compaction_id DESC",
      botId,
    );
  }

  /** 该 bot 的后台压缩待办（至多一条）。`prepared_json` 坏行按读失败抛。 */
  job(botId: string): CompactionJob | null {
    const [row] = this.ctx.storage.sql
      .exec<{
        bot_id: string;
        created_at: string;
        cut_message_id: string;
        prepared_json: string | null;
      }>(
        "SELECT bot_id, created_at, cut_message_id, prepared_json FROM bot_compaction_jobs WHERE bot_id = ?",
        botId,
      )
      .toArray();
    if (row === undefined) return null;
    return {
      botId: row.bot_id,
      createdAt: row.created_at,
      cutMessageId: row.cut_message_id,
      prepared:
        row.prepared_json === null
          ? null
          : PreparedCompactionSchema.parse(fromJson(row.prepared_json)),
    };
  }

  /** 覆盖写待办：新计划（`prepared` 为空）或摘要已出、等搬家。 */
  saveJob(botId: string, cutMessageId: string, prepared: PreparedCompaction | null): void {
    this.ctx.storage.sql.exec(
      `INSERT INTO bot_compaction_jobs (bot_id, created_at, cut_message_id, prepared_json) VALUES (?, ?, ?, ?)
       ON CONFLICT (bot_id) DO UPDATE SET cut_message_id = excluded.cut_message_id,
         prepared_json = excluded.prepared_json`,
      botId,
      isoTime(this.ctx.now()),
      cutMessageId,
      prepared === null ? null : toJson(prepared),
    );
  }

  deleteJob(botId: string): void {
    this.ctx.storage.sql.exec("DELETE FROM bot_compaction_jobs WHERE bot_id = ?", botId);
  }

  /** 用量页原料：`[fromIso, toIso)` 内的摘要请求（按请求时刻）。 */
  listUsageBetween(fromIso: string, toIso: string): UsageCompactionSample[] {
    return this.ctx.storage.sql
      .exec<CallRow & { bot_id: string; created_at: string }>(
        `SELECT bot_id, created_at, model_access, provider, model_id, input_tokens, output_tokens, cached_tokens,
           cost_estimate_usd
         FROM bot_compaction_calls WHERE created_at >= ? AND created_at < ? ORDER BY created_at, call_id`,
        fromIso,
        toIso,
      )
      .toArray()
      .map((row) => ({
        botId: row.bot_id,
        createdAt: row.created_at,
        modelAccess: row.model_access,
        provider: row.provider,
        inputTokens: row.input_tokens,
        outputTokens: row.output_tokens,
        cachedTokens: row.cached_tokens,
        costEstimateUsd: row.cost_estimate_usd,
      }));
  }

  private byId(compactionId: string): CompactionRecord | null {
    return this.selectOne("c.compaction_id = ?", compactionId);
  }

  private selectOne(where: string, value: string): CompactionRecord | null {
    const [row] = this.ctx.storage.sql
      .exec<RecordRow>(
        `SELECT c.compaction_id, c.bot_id, c.created_at, c.cut_message_id, c.summary, c.ledger_json, c.degraded,
           c.taint_sources_json, c.model_origin, c.approval_ledger_json, c.used_skills_json, c.call_id, k.model_access, k.provider, k.model_id, k.input_tokens, k.output_tokens, k.cached_tokens,
           k.cost_estimate_usd
         FROM bot_compactions c LEFT JOIN bot_compaction_calls k ON k.call_id = c.call_id
         WHERE ${where} LIMIT 1`,
        value,
      )
      .toArray();
    return row === undefined ? null : toRecord(row);
  }
}
