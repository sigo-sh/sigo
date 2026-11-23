import type { UIMessage } from "ai";

import {
  planCompactionCut,
  type CompactionCut,
  type SummaryModel,
  type ThreadWindow,
} from "@sigla/agent-harness";
import {
  estimateThreadTokens,
  mergeTaintSources,
  UNATTRIBUTED_TAINT_SOURCE,
  type ModelOrigin,
  type TaintSource,
} from "@sigla/agent-tooling";

import { EMPTY_APPROVAL_LEDGER, nextApprovalLedger } from "../../domain/calculators/approvalLedger";
import {
  COMPACTION_USED_SKILLS_MAX,
  compactionTaintSources,
  groupSummarySegment,
  nextCompactionUsedSkills,
} from "../../domain/calculators/compaction/compactionPlan";
import {
  EMPTY_CONSTRAINT_LEDGER,
  type ConstraintLedger,
} from "../../domain/calculators/compaction/constraintLedger";
import { degradedSummary } from "../../domain/calculators/compaction/degradedSummary";
import { finalizeSummary } from "../../domain/calculators/compaction/summaryFinalize";
import {
  serializeSummarySegment,
  summaryRunReadsNoTraining,
  type SummaryInput,
  type SummarySegmentMessage,
} from "../../domain/calculators/compaction/summaryInput";
import {
  buildSummaryRequest,
  type SummaryRequestMessage,
} from "../../domain/calculators/compaction/summaryPrompt";
import type { Bot } from "../../domain/entities/bot";
import type { CompactionRecord, PreparedCompaction } from "../../domain/entities/compaction";
import type { CoreRepositories } from "../../infrastructure/sqlite/coreRepositories";
import type { CompactionSummaryResult } from "./CompactionSummaryService";

// 压缩编排（SIGLA-2010，ADR-0242 §6 / §7 / §10）：把切点、摘要请求、校验 / 降级、搬家、压缩记录串起来。
//
// - **摘要和搬家分开**：摘要随时可生成，搬家只在没有 Run 在跑时做；聊天 Run 首调前的硬路径例外（切点在当前 Run 之前，当次调用由调用方
//   按搬走的 id 过滤）。后台的计划与已出的摘要落持久待办（`bot_compaction_jobs`），DO 被驱逐后由续跑回调接着做。
// - **一 bot 同时只有一次压缩**：硬路径撞上后台正在生成的摘要就等它这一次请求出结果，不发第二个请求；后台剩下的重试交给硬路径（失败就地降级）。
// - **失败**：后台失败不打扰用户，退避重试每轮最多 2 次；硬路径失败照常搬家、走降级格式、记欠账；连续失败 3 次起告警。额度 ≤ 0、
//   托管熔断、key 失效（`rejected`）既不发摘要也不搬家。下一次成功时从归档读回全部未摘要原文，和新段一起摘要。
// - 压缩记录与搬家同一个事务落盘：不会出现「行搬走了、摘要没落」。
// - 不注册 Think 的 `compactAfter` / `onCompaction`，不调 `compact()`。
//
// Think 的读写（热尾路径、归档回读、搬家）经 harness 的 `ThreadWindow` 端口、摘要请求经 `SummaryModel` 端口（ADR-0327 §1），
// 在 `apps/bot` 的 Think adapter 与模型接入里实现。

/** 后台退避（毫秒）：首次失败后等 1 s 再试，再失败等 4 s，共 3 次请求。 */
export const COMPACTION_BACKGROUND_BACKOFF_MS: readonly number[] = [1_000, 4_000];
/** 单次摘要请求超时：后台不急，硬路径挡着用户的首调。 */
export const COMPACTION_BACKGROUND_TIMEOUT_MS = 60_000;
export const COMPACTION_HARD_TIMEOUT_MS = 20_000;
/** 续跑兜底回调的延迟：长过后台一轮的最坏耗时（3 次 × 60 s 超时 + 5 s 退避），内存任务还在时它到点只是再往后挪。 */
export const COMPACTION_RESUME_DELAY_MS = 5 * 60_000;
/** 连续失败到这个次数起告警（ADR-0242 §7）。 */
export const COMPACTION_FAILURE_ALERT_THRESHOLD = 3;

export interface CompactionOrchestratorDeps {
  readonly db: () => CoreRepositories;
  /** 该 bot 近来用过的 skill 显示名（skills 的库，组合根注入；压缩前置块的「Used skills」行，ADR-0307 §4.3）。 */
  readonly recentlyUsedSkillNames: (botId: string, limit: number) => readonly string[];
  readonly summaries: () => SummaryModel<readonly SummaryRequestMessage[], CompactionSummaryResult>;
  readonly thread: ThreadWindow<Bot, UIMessage>;
  /** 后台待办的续跑兜底（DO 被驱逐时内存里的任务没了）：到点回调 {@link CompactionOrchestrator.resume}。 */
  readonly armResume: (botId: string, at: Date) => Promise<void>;
  readonly ownerId: () => string;
  /**
   * 这个 tool 属于 `dataUse: "no_training"` 的 connector（ADR-0299 §4 / §5，SIGLA-2397）：调过它的 Run 在摘要输入里同污染 Run 一样隔离——
   * 摘要模型（托管恒 DeepSeek 直连）不是不训练的模型，只有结构化字段的读又不打污染。缺省没有这类 tool。
   */
  readonly isNoTrainingTool?: (toolName: string) => boolean;
  readonly now?: () => Date;
  readonly sleep?: (ms: number) => Promise<void>;
  readonly backoffMs?: readonly number[];
}

export type CompactionOutcome =
  | { readonly status: "compacted"; readonly record: CompactionRecord }
  /** 摘要已出、有 Run 在跑：落了待办，等没有 Run 时（或下一次首调前）搬。 */
  | { readonly status: "deferred" }
  | { readonly status: "skipped"; readonly reason: "nothing_to_cut" | "too_little_freed" | "busy" }
  /** 额度 ≤ 0 / 托管熔断 / key 失效：没发摘要，也没搬。 */
  | { readonly status: "rejected"; readonly reason: string }
  /** 后台摘要用尽重试，或搬家失败（已留痕告警）。 */
  | { readonly status: "failed" };

/** 一次摘要请求的结果（已校验）。 */
type SummaryAttempt =
  | { readonly kind: "accepted"; readonly prepared: PreparedCompaction }
  | {
      readonly kind: "failed";
      readonly basis: SummaryBasis;
      /** 发了请求、拿到回报（输出被作废）时的花费账行。 */
      readonly callId: string | null;
    }
  | { readonly kind: "rejected"; readonly reason: string }
  /** 计划的切点已不在热尾路径上。 */
  | { readonly kind: "stale" };

/** 降级要用的原料：账本、上一版摘要、全部未摘要的用户原话、污染、对话槽来源。 */
interface SummaryBasis {
  readonly ledger: ConstraintLedger;
  readonly previousBody: string | null;
  readonly input: SummaryInput;
  /** 摘要继承的污染来源（ADR-0292 §1）：上一版摘要 / 归档的来源 ∪ 本段污染 Run 的来源。 */
  readonly taintSources: readonly TaintSource[];
  readonly modelOrigin: ModelOrigin;
}

/** 一 bot 在跑的压缩（内存，驱逐即丢，靠持久待办续）。 */
interface InFlight {
  done: Promise<CompactionOutcome>;
  /** 正在等的那次摘要请求。 */
  attempt: Promise<SummaryAttempt> | null;
  last: SummaryAttempt | null;
  /** 硬路径接手：后台跑完当前这次请求就停，不再重试、不搬。 */
  handedOver: boolean;
}

export class CompactionOrchestrator {
  private readonly deps: CompactionOrchestratorDeps;
  private readonly inFlight = new Map<string, InFlight>();

  constructor(deps: CompactionOrchestratorDeps) {
    this.deps = deps;
  }

  /** 该 bot 有压缩在跑（后台生成摘要 / 硬路径 / 搬已出的摘要）。 */
  busy(botId: string): boolean {
    return this.inFlight.has(botId);
  }

  /**
   * `onTurnEnd` 到软阈值（或有待消费的溢出标记）：按尾部预算定切点，后台生成摘要，没有 Run 在跑时搬家。预计腾出不足
   * `minFreedTokens` 跳过（溢出标记时调用方传 0）。不等结果。
   */
  startBackground(
    bot: Bot,
    plan: { readonly tailTokens: number; readonly minFreedTokens: number },
  ): Promise<CompactionOutcome> {
    if (this.inFlight.has(bot.botId)) return Promise.resolve({ status: "skipped", reason: "busy" });
    return this.exclusive(bot.botId, false, async (state) => {
      const cut = await this.planCut(bot, plan.tailTokens);
      if (cut === null) return { status: "skipped", reason: "nothing_to_cut" };
      if (cut.movedTokens < plan.minFreedTokens) {
        return { status: "skipped", reason: "too_little_freed" };
      }
      return this.background(bot, cut.throughMessageId, state);
    });
  }

  /**
   * 续跑持久待办（驱逐后的回调 / 下一次 Run 收尾）：摘要已出就搬（没有 Run 在跑时），还没出就按记下的切点重新生成。内存里的任务还在跑
   * 时不重复做，只把兜底回调往后挪（它要是之后被驱逐，回调照样能续）。
   */
  async resume(bot: Bot): Promise<CompactionOutcome | null> {
    const job = this.deps.db().compactions.job(bot.botId);
    if (job === null) return null;
    if (this.inFlight.has(bot.botId)) {
      await this.armResume(bot.botId);
      return null;
    }
    return this.exclusive(bot.botId, false, (state) =>
      job.prepared === null
        ? this.background(bot, job.cutMessageId, state)
        : (this.commitPreparedNow(bot, { allowRunning: false }) ??
          Promise.resolve({ status: "skipped", reason: "nothing_to_cut" })),
    );
  }

  /**
   * 待办里有已出的摘要就搬（`allowRunning` = 聊天 Run 首调前，切点在当前 Run 之前）。有压缩在跑时不动（那边会搬，或硬路径接手）。
   */
  commitPrepared(
    bot: Bot,
    options: { readonly allowRunning: boolean },
  ): Promise<CompactionOutcome | null> {
    if (this.inFlight.has(bot.botId)) return Promise.resolve(null);
    if (this.deps.db().compactions.job(bot.botId)?.prepared == null) return Promise.resolve(null);
    return this.exclusive(
      bot.botId,
      true,
      async () =>
        (await this.commitPreparedNow(bot, options)) ?? {
          status: "skipped",
          reason: "nothing_to_cut",
        },
    );
  }

  /**
   * 聊天 Run 首调前到硬上限（或有溢出标记）：同步压缩。后台正在生成摘要就等这一次请求，不发第二个；它失败了就地降级。没在生成就自己
   * 定切点发一次，失败照常搬家、走降级格式。`rejected` 时不搬。
   */
  compactNow(bot: Bot, plan: { readonly tailTokens: number }): Promise<CompactionOutcome> {
    const background = this.inFlight.get(bot.botId);
    // 先占住锁再等后台：等的这段里别的入口看到的是硬路径在跑，不会另起一次
    if (background !== undefined) background.handedOver = true;
    return this.exclusive(bot.botId, true, async () => {
      let handed: SummaryAttempt | null = null;
      if (background !== undefined) {
        await background.done;
        handed = background.last;
      }
      const prepared = await this.commitPreparedNow(bot, { allowRunning: true });
      if (prepared?.status === "compacted") return prepared;
      const job = this.deps.db().compactions.job(bot.botId);
      if (handed?.kind === "rejected") return { status: "rejected", reason: handed.reason };
      if (handed?.kind === "failed" && job !== null) {
        return this.degrade(bot, job.cutMessageId, handed);
      }
      const cut = await this.planCut(bot, plan.tailTokens);
      if (cut === null) return this.nothingToCut(bot);
      const attempt = await this.summarizeThrough(
        bot,
        cut.throughMessageId,
        COMPACTION_HARD_TIMEOUT_MS,
      );
      switch (attempt.kind) {
        case "accepted":
          return this.commit(bot, cut.throughMessageId, attempt.prepared, false, {
            allowRunning: true,
          });
        case "rejected":
          return { status: "rejected", reason: attempt.reason };
        case "stale":
          return { status: "skipped", reason: "nothing_to_cut" };
        case "failed":
          return this.degrade(bot, cut.throughMessageId, attempt);
      }
    });
  }

  /** 一 bot 同一时刻只有一次压缩：登记在跑，结束（含抛错）即撤；先登记后开跑，没有空隙。 */
  private exclusive(
    botId: string,
    handedOver: boolean,
    body: (state: InFlight) => Promise<CompactionOutcome>,
  ): Promise<CompactionOutcome> {
    const state: InFlight = {
      done: Promise.resolve({ status: "failed" }),
      attempt: null,
      last: null,
      handedOver,
    };
    this.inFlight.set(botId, state);
    const settled = Promise.resolve()
      .then(() => body(state))
      .catch((error: unknown): CompactionOutcome => {
        this.log("error", "compaction_failed", {
          reason: error instanceof Error ? error.name : "unknown",
        });
        return { status: "failed" };
      })
      .finally(() => {
        if (this.inFlight.get(botId) === state) this.inFlight.delete(botId);
      });
    state.done = settled;
    return settled;
  }

  private commitPreparedNow(
    bot: Bot,
    options: { readonly allowRunning: boolean },
  ): Promise<CompactionOutcome> | null {
    const job = this.deps.db().compactions.job(bot.botId);
    if (job?.prepared == null) return null;
    return this.commit(bot, job.cutMessageId, job.prepared, false, options);
  }

  /**
   * 硬路径没有可切的（最近一整轮之前没有整轮边界）：溢出标记也消费掉，否则之后每次首调都强制再跑一遍。后台路径只读一次
   * 热尾、不发请求，不清。
   */
  private nothingToCut(bot: Bot): CompactionOutcome {
    const db = this.deps.db();
    if (db.contextBudget.overflowMarkedAt(bot.botId) !== null) {
      db.contextBudget.clearOverflow(bot.botId);
      this.log("warn", "compaction_nothing_to_cut", {});
    }
    return { status: "skipped", reason: "nothing_to_cut" };
  }

  private armResume(botId: string): Promise<void> {
    const now = (this.deps.now ?? (() => new Date()))();
    return this.deps.armResume(botId, new Date(now.getTime() + COMPACTION_RESUME_DELAY_MS));
  }

  /** 后台：落待办 → 摘要（退避重试每轮最多 2 次）→ 没有 Run 在跑就搬，否则等。 */
  private async background(
    bot: Bot,
    throughMessageId: string,
    state: InFlight,
  ): Promise<CompactionOutcome> {
    const db = this.deps.db();
    db.compactions.saveJob(bot.botId, throughMessageId, null);
    await this.armResume(bot.botId);
    const backoff = this.deps.backoffMs ?? COMPACTION_BACKGROUND_BACKOFF_MS;
    const sleep = this.deps.sleep ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)));
    for (let attempt = 0; attempt <= backoff.length; attempt += 1) {
      if (attempt > 0) await sleep(backoff[attempt - 1] ?? 0);
      if (state.handedOver && attempt > 0) return { status: "failed" };
      state.attempt = this.summarizeThrough(
        bot,
        throughMessageId,
        COMPACTION_BACKGROUND_TIMEOUT_MS,
      );
      const result = await state.attempt;
      state.last = result;
      if (result.kind === "accepted") {
        // 摘要已花钱生成：先落待办，驱逐 / 交给硬路径都不丢
        db.compactions.saveJob(bot.botId, throughMessageId, result.prepared);
        if (state.handedOver) return { status: "deferred" };
        return this.commit(bot, throughMessageId, result.prepared, false, { allowRunning: false });
      }
      if (result.kind === "rejected") {
        // 额度 ≤ 0 / 熔断 / key 失效：不搬，放弃这次计划（Run 本身也会被拒）
        db.compactions.deleteJob(bot.botId);
        return { status: "rejected", reason: result.reason };
      }
      if (result.kind === "stale") {
        db.compactions.deleteJob(bot.botId);
        return { status: "skipped", reason: "nothing_to_cut" };
      }
      this.log("warn", "compaction_summary_failed", { path: "background", attempt: attempt + 1 });
      if (state.handedOver) return { status: "failed" };
    }
    // 后台用尽重试：不打扰用户、不降级（到硬上限时硬路径降级），留痕告警
    db.compactions.deleteJob(bot.botId);
    this.recordFailure(bot);
    return { status: "failed" };
  }

  /** 硬路径失败：照常搬家，前置降级格式（账本 + 上一版摘要 + 未摘要的用户原话），记欠账。 */
  private degrade(
    bot: Bot,
    throughMessageId: string,
    attempt: Extract<SummaryAttempt, { kind: "failed" }>,
  ): Promise<CompactionOutcome> {
    const { basis } = attempt;
    const degraded = degradedSummary({
      ledger: basis.ledger,
      previousBody: basis.previousBody,
      userMessages: basis.input.userMessages,
    });
    this.recordFailure(bot);
    return this.commit(
      bot,
      throughMessageId,
      {
        summary: degraded.text,
        ledger: basis.ledger,
        callId: attempt.callId,
        taintSources: basis.taintSources,
        modelOrigin: basis.modelOrigin,
      },
      true,
      { allowRunning: true },
    );
  }

  /**
   * 搬家 + 同事务落压缩记录、删待办、消费溢出标记。不是硬路径（`allowRunning` 为假）时，「没有 Run 在跑」由搬家在进事务前的同步段里
   * 判（中间没有 await，判完到搬完不会有 Run 插进来）；有 Run 在跑就把已出的摘要落待办，等收尾或下一次首调前再搬。
   */
  private async commit(
    bot: Bot,
    throughMessageId: string,
    summary: PreparedCompaction,
    degraded: boolean,
    options: { readonly allowRunning: boolean },
  ): Promise<CompactionOutcome> {
    const db = this.deps.db();
    let record: CompactionRecord | null = null;
    // 这次要搬的行：热尾根 → 切点。一 bot 同时只有一次压缩，读完到搬家之间热尾只会在叶子后追加，这段前缀不变
    const hot = await this.deps.thread.hotPath(bot);
    const movedRows = hot.slice(0, hot.findIndex((message) => message.id === throughMessageId) + 1);
    const moved = await this.deps.thread.archive(bot, throughMessageId, {
      requireIdle: !options.allowRunning,
      inTransaction: () => {
        // 审批台账（ADR-0242 不变量 9–11）：与搬家同事务现读 `approvals` 表，快照进压缩记录
        const approvalLedger = nextApprovalLedger({
          previous: db.compactions.latest(bot.botId)?.approvalLedger ?? EMPTY_APPROVAL_LEDGER,
          movedAnchorApprovals: db.approvals.listResolved(
            bot.botId,
            movedRows.map((message) => message.id),
          ),
          unresolved: db.approvals.listUnresolved(bot.botId),
          movedToolCallIds: new Set(toolCallIdsOf(movedRows)),
        });
        record = db.compactions.insert({
          botId: bot.botId,
          cutMessageId: throughMessageId,
          summary: summary.summary,
          ledger: summary.ledger,
          degraded,
          taintSources: summary.taintSources,
          modelOrigin: summary.modelOrigin,
          approvalLedger,
          callId: summary.callId,
          // 本线程用过的 skill（ADR-0307 §4.3）：快照进记录，只在压缩时变
          usedSkills: nextCompactionUsedSkills(
            this.deps.recentlyUsedSkillNames(bot.botId, COMPACTION_USED_SKILLS_MAX),
            db.compactions.latest(bot.botId)?.usedSkills ?? [],
          ),
        });
        db.compactions.deleteJob(bot.botId);
        db.contextBudget.clearOverflow(bot.botId);
        if (!degraded) db.contextBudget.clearCompactionFailures(bot.botId);
      },
    });
    if (moved.ok && record !== null) return { status: "compacted", record };
    if (!moved.ok && moved.reason === "run_in_progress") {
      if (!degraded) db.compactions.saveJob(bot.botId, throughMessageId, summary);
      return { status: "deferred" };
    }
    // 搬家事务失败（已由 archive 留痕告警，不变量 6）或切点已不合法（被别的压缩搬走 / 热尾变了）：放弃这份计划
    db.compactions.deleteJob(bot.botId);
    return !moved.ok && moved.reason !== "move_failed"
      ? { status: "skipped", reason: "nothing_to_cut" }
      : { status: "failed" };
  }

  private async planCut(bot: Bot, tailTokens: number): Promise<CompactionCut | null> {
    const path = await this.deps.thread.hotPath(bot);
    return planCompactionCut(
      path.map((message) => ({
        id: message.id,
        role: message.role,
        tokens: estimateThreadTokens([message]),
      })),
      {
        runningFirstMessageIds: this.deps.db().runs.listRunningFirstMessageIds(bot.botId),
        tailTokens,
      },
    );
  }

  /**
   * 给「热尾根 → `throughMessageId`」这段（加上次降级欠下的归档原文）发一次摘要请求并校验。污染隔离按 Run 级污染位；摘要继承被压缩
   * 内容的污染与上一版摘要的污染。
   *
   * 自定义端点（ADR-0242 §14）：对话槽还在端点上，端点的摘要与正文照常用（写意图本来全部人审）；槽已切离端点，旧的端点摘要不作输入、
   * 端点来源 Run 的助手正文按污染隔离，新记录记 `preset`——端点来源就此解除。账本由代码保管、只来自用户原话，照常沿用。
   */
  private async summarizeThrough(
    bot: Bot,
    throughMessageId: string,
    timeoutMs: number,
  ): Promise<SummaryAttempt> {
    const db = this.deps.db();
    const hot = await this.deps.thread.hotPath(bot);
    const through = hot.findIndex((message) => message.id === throughMessageId);
    if (through === -1) return { kind: "stale" };
    const latest = db.compactions.latest(bot.botId);
    const accepted = latest?.degraded === true ? db.compactions.latestAccepted(bot.botId) : latest;
    // 上次降级：欠账 = 最近一次成功之后搬进归档的全部原文（ADR-0242 §5「保证最终不丢」）
    const debt =
      latest?.degraded === true
        ? await this.deps.thread.archivedAfter(bot, accepted?.cutMessageId ?? null)
        : [];
    const messages = [...debt, ...hot.slice(0, through + 1)] as unknown as SummarySegmentMessage[];
    const now = (this.deps.now ?? (() => new Date()))().toISOString();
    const modelOrigin = this.deps.summaries().slotOrigin();
    const leftEndpoint = modelOrigin !== "custom";
    const segmentRuns = db.runs.listByFirstMessageIds(
      bot.botId,
      messages.map((message) => message.id),
    );
    const runs = groupSummarySegment(messages, segmentRuns, now);
    // 隔离 = 污染 ∨（槽已切离端点 ∧ 端点来源）；摘要的污染位只继承 untrusted 污染，端点来源由 `modelOrigin` 单独记
    const endpointSourced = new Set(
      segmentRuns.filter((run) => run.customContext).map((run) => run.runId),
    );
    const isNoTrainingTool = this.deps.isNoTrainingTool ?? (() => false);
    const isolated = runs.map((run) =>
      (leftEndpoint && endpointSourced.has(run.runId)) ||
      summaryRunReadsNoTraining(run, isNoTrainingTool)
        ? { ...run, tainted: true }
        : run,
    );
    const segmentCalls = toolCallIdsOf(messages);
    const callsHere = new Set(segmentCalls);
    const input = serializeSummarySegment(
      isolated,
      db.approvals.listBySourceToolCalls(bot.botId, segmentCalls),
      // 回执锚点在本段、调用在更早的压缩里已搬走：结论进本次摘要（ADR-0242 不变量 9）
      db.approvals
        .listResolved(
          bot.botId,
          messages.map((message) => message.id),
        )
        .filter((approval) => !callsHere.has(approval.sourceToolCallId)),
    );
    const ledger = latest?.ledger ?? EMPTY_CONSTRAINT_LEDGER;
    const previousBody =
      accepted === null || (leftEndpoint && accepted.modelOrigin === "custom")
        ? null
        : accepted.summary;
    // 摘要的来源 = 上一版（没有压缩记录时归档接住）∪ 本段污染 Run 的来源；认不出 Run 的组按污染算、追不到出处（ADR-0242 §10.3）
    const segmentSources = new Map(segmentRuns.map((run) => [run.runId, run.taintSources]));
    const taintSources = mergeTaintSources(
      latest === null
        ? (db.threadArchive.get(bot.botId)?.taintSources ?? [])
        : compactionTaintSources(latest),
      ...runs
        .filter((run) => run.tainted)
        .map((run) => segmentSources.get(run.runId) ?? [UNATTRIBUTED_TAINT_SOURCE]),
    );
    const basis: SummaryBasis = { ledger, previousBody, input, taintSources, modelOrigin };
    const result = await this.deps
      .summaries()
      .summarize(bot.botId, buildSummaryRequest({ ledger, previousBody, segment: input.text }), {
        abortSignal: AbortSignal.timeout(timeoutMs),
      });
    if (!result.ok) {
      return result.reason === "rejected"
        ? { kind: "rejected", reason: result.rejection.reason }
        : { kind: "failed", basis, callId: null };
    }
    const finalized = finalizeSummary({
      raw: result.text,
      finishReason: result.finishReason,
      input,
      ledger,
      previousBody,
    });
    if (finalized.status === "invalid") {
      this.log("warn", "compaction_summary_invalid", {
        reasons: finalized.reasons.map((reason) => reason.code).join(","),
      });
      return { kind: "failed", basis, callId: result.receipt.callId };
    }
    if (finalized.ledgerFull) this.log("warn", "constraint_ledger_full", {});
    return {
      kind: "accepted",
      prepared: {
        summary: finalized.body,
        ledger: finalized.ledger,
        callId: result.receipt.callId,
        taintSources,
        // 请求前读的来源决定了隔离；请求时槽若已换成端点（或反过来），摘要可能出自端点或没按端点隔离：任一次是端点就记端点，不误解除
        modelOrigin:
          modelOrigin === "custom" || result.modelOrigin === "custom" ? "custom" : "preset",
      },
    };
  }

  private recordFailure(bot: Bot): void {
    const failures = this.deps.db().contextBudget.recordCompactionFailure(bot.botId);
    if (failures >= COMPACTION_FAILURE_ALERT_THRESHOLD) {
      this.log("error", "compaction_failing", { failures });
    }
  }

  /** 运营日志只有事件名、原因码与 user_id（SIGLA-1646，不含消息内容）。 */
  private log(
    level: "warn" | "error",
    event: string,
    fields: Readonly<Record<string, string | number>>,
  ): void {
    const line = JSON.stringify({ event, ...fields, user_id: this.deps.ownerId() });
    if (level === "error") console.error(line);
    else console.warn(line);
  }
}

/** 这些行里的 tool 调用 id（tool part 的 `toolCallId`）。 */
function toolCallIdsOf(
  messages: readonly UIMessage[] | readonly SummarySegmentMessage[],
): string[] {
  return messages.flatMap((message) =>
    (message.parts as readonly { readonly toolCallId?: unknown }[]).flatMap((part) =>
      typeof part.toolCallId === "string" ? [part.toolCallId] : [],
    ),
  );
}
