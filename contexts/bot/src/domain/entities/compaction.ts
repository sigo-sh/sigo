import { z } from "zod";

import {
  ModelOriginSchema,
  TaintSourcesSchema,
  type ModelAccessMode,
  type ModelOrigin,
  type ModelProvider,
  type TaintSource,
} from "@sigla/agent-tooling";

import type { ApprovalLedger } from "../calculators/approvalLedger";
import type { ConstraintLedger } from "../calculators/compaction/constraintLedger";

/**
 * 一次摘要请求的花费账（ADR-0242 §8）：压缩不算 Run，模型、token 与花费记在压缩记录上。`provider` / `modelId` 是实际接下调用的
 * 候选（托管故障切换、BYOK 摘要模型退回对话槽后记退回的那个）；托管的只对账，不上 wire（ADR-0239 §3）。
 */
export interface CompactionModelCall {
  readonly modelAccess: ModelAccessMode;
  readonly provider: ModelProvider;
  readonly modelId: string;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly cachedTokens: number;
  /** 十进制字符串，标「约」；null = 估不出价。 */
  readonly costEstimateUsd: string | null;
}

/** 压缩记录（`bot_compactions`，schema v29）：一次压缩一行。花费按请求另记（一次压缩可能有作废 / 重试的多次请求）。 */
export interface CompactionRecord {
  readonly compactionId: string;
  readonly botId: string;
  readonly createdAt: string;
  /** 切点：这次搬进归档的最后一条消息（含）。 */
  readonly cutMessageId: string;
  /** 前置给主模型的摘要正文；降级时是降级格式。 */
  readonly summary: string;
  readonly ledger: ConstraintLedger;
  /** 摘要作废 / 失败、走了降级格式（欠账，下次补）。 */
  readonly degraded: boolean;
  /**
   * 这份摘要的污染来源（schema v49，ADR-0292 §1）：输入里污染 Run 的来源 ∪ 上一版摘要的来源（传递，SIGLA-2010）。非空即污染；摘要前置进
   * 模型输入，当前摘要的来源并入本次调用的上下文来源。
   */
  readonly taintSources: readonly TaintSource[];
  /**
   * 压缩那一刻所有者对话槽的来源（schema v32，ADR-0242 §14）：`custom` = 自定义端点做的摘要，前置进上下文时本 Run 记端点来源。槽已切离
   * 端点时的压缩不喂旧的端点摘要、隔离端点内容，记 `preset`——端点来源就此解除。
   */
  readonly modelOrigin: ModelOrigin;
  /**
   * 审批台账块（schema v33，ADR-0242 不变量 9–11）：压缩那一刻锚点已搬走的回执 + 调用已搬走的待审批项，紧跟摘要前置。快照，只在压缩时变。
   */
  readonly approvalLedger: ApprovalLedger;
  /** 产出这份摘要的那次请求（花费账 `bot_compaction_calls`）；降级且没拿到回报 → null。 */
  readonly modelCall: CompactionModelCall | null;
  /**
   * 本线程用过的 skill name（schema v66，ADR-0307 §4.3）：压缩那一刻最近用过的至多 5 个，最近的在前；快照，只在压缩时变。前置块列出它们，
   * 正文不自动重挂（要用再 `read_skill`）。
   */
  readonly usedSkills: readonly string[];
}

/**
 * 后台压缩的持久待办（`bot_compaction_jobs`，schema v31，ADR-0242 §7）：摘要随时可生成，搬家只在没有 Run 在跑时做；DO 被驱逐后靠它续上。
 */
export interface CompactionJob {
  readonly botId: string;
  readonly createdAt: string;
  /** 计划搬到哪一行（含）。 */
  readonly cutMessageId: string;
  /** 已校验通过、还没搬的摘要；null = 摘要还没出来。 */
  readonly prepared: PreparedCompaction | null;
}

/** 一份校验通过的摘要，等着随搬家落成压缩记录。 */
export interface PreparedCompaction {
  readonly summary: string;
  readonly ledger: ConstraintLedger;
  readonly callId: string | null;
  readonly taintSources: readonly TaintSource[];
  readonly modelOrigin: ModelOrigin;
}

/** `bot_compactions.used_skills_json` 的载荷。 */
export const CompactionUsedSkillsSchema = z.array(z.string().min(1).max(64)).max(5);

/** `bot_compactions.ledger_json` 的载荷：读出时校验，坏行按读失败抛（不静默当空账本，否则约束会悄悄丢）。 */
export const ConstraintLedgerSchema = z.strictObject({
  entries: z.array(
    z.strictObject({
      id: z.int().min(1),
      date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      quote: z.string().min(1),
      revises: z.int().min(1).nullable(),
    }),
  ),
  nextId: z.int().min(1),
});

export const PreparedCompactionSchema = z.strictObject({
  summary: z.string(),
  ledger: ConstraintLedgerSchema,
  callId: z.string().nullable(),
  taintSources: TaintSourcesSchema,
  modelOrigin: ModelOriginSchema,
});
