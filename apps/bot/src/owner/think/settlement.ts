import type { ThinkOperationResult, ThinkTurnEndContext } from "agents/harness/think";
import type { UIMessage } from "ai";

import { MODEL_ERROR_CODES, type ModelErrorCode } from "@sigla/agent-tooling";
import {
  completedRunStop,
  latestTextSegment,
  messagePreview,
  replyAnnouncesWithoutAction,
  runLabelsOf,
  settleRunStop,
  toolInputsOf,
  type Bot,
  type Run,
  type RunReply,
  type RunStop,
} from "@sigla/bot/server";

import { operationKeyOf, type RunContext } from "./runContext";

/** harness 把 `ModelCallError.message`（= 错误码）原样记成 unanswered 的 reason。 */
const MODEL_ERROR_REASONS: ReadonlySet<string> = new Set<string>(MODEL_ERROR_CODES);

/**
 * Run 收尾（Think adapter 的 `onTurnEnd` / `wait` 两处都调，`settle` 幂等）：落终态与失败原因、通知执行端与远端 MCP 会话、写线程副本与回读
 * 索引、刷新列表摘要、记运营指标。
 */
export class RunSettlement {
  private readonly ctx: RunContext;

  constructor(ctx: RunContext) {
    this.ctx = ctx;
  }

  /** operation 结果 → Run 收尾（幂等：只改仍在 running 的 Run）。 */
  settle(
    bot: Bot,
    result: ThinkOperationResult,
    keptMessageId?: string,
    message?: UIMessage,
  ): void {
    const db = this.ctx.deps.db();
    const run = db.runs.findByOperation(bot.botId, result.operationId);
    const key = operationKeyOf(result.session, result.operationId);
    const lastModelError = this.ctx.lastModelError.get(key) ?? null;
    this.ctx.lastModelError.delete(key);
    const allowanceExhausted = this.ctx.allowanceExhaustedOperations.has(key);
    this.ctx.allowanceExhaustedOperations.delete(key);
    const { budgetRejected } = this.ctx.endOperation(key);
    if (run === null) return;
    if (run.status !== "running") {
      // 已由 wait 收尾、当时还不知道保留下来的半截回复：补挂上，运行详情才挂得到那条气泡。
      if (run.lastMessageId === null && keptMessageId !== undefined) {
        db.runs.attachLastMessage(run.runId, keptMessageId);
        this.runSummaryChanged(bot, { ...run, lastMessageId: keptMessageId });
      }
      return;
    }
    const { status, failureReason } = settleRunStop(
      settledStopOf(
        runStopOf(result, {
          lastModelError,
          budgetRejected,
          reply: message === undefined ? null : replyOf(message),
        }),
        { allowanceExhausted },
      ),
    );
    const lastMessageId = result.messageId ?? keptMessageId ?? null;
    db.runs.finish(
      run.runId,
      status === "succeeded"
        ? { status, lastMessageId }
        : { status, failureReason: failureReason ?? "internal", lastMessageId },
    );
    if (this.ctx.computerRuns.delete(run.runId)) {
      void this.ctx.deps
        .computer()
        .runEnded(run.runId)
        .catch(() => {
          console.error(
            JSON.stringify({
              event: "computer_run_ended_failed",
              user_id: this.ctx.deps.ownerId(),
            }),
          );
        });
    }
    this.ctx.desktopContexts.delete(run.runId);
    // 远端 MCP 会话只活一个 Run（ADR-0288 §10）
    void this.ctx.deps.connectorRunEnded(run.runId).catch(() => undefined);
    if (this.ctx.desktopRuns.delete(run.runId)) {
      void this.ctx.deps
        .desktop()
        .runEnded(run.runId)
        .catch(() => {
          console.error(
            JSON.stringify({ event: "desktop_run_ended_failed", user_id: this.ctx.deps.ownerId() }),
          );
        });
    }
    const settled = db.runs.get(run.runId);
    if (settled === null) return;
    // 线程副本索引（ADR-0307 §3.1）：本 Run 读过的 skill 正文落在它的尾消息里（read_skill 的 tool part），供硬删时换成占位。
    const mentioned = this.ctx.runMentionedSkills.get(run.runId);
    const read = this.ctx.runReadSkills.get(run.runId);
    this.ctx.runMentionedSkills.delete(run.runId);
    this.ctx.runReadSkills.delete(run.runId);
    this.ctx.runNoTrainingModel.delete(run.runId);
    const readCopies = settled.loadedSkills.filter(
      (item) => mentioned === undefined || !mentioned.has(item.skillId) || read?.has(item.skillId),
    );
    if (settled.lastMessageId !== null && readCopies.length > 0) {
      db.skills.addThreadRefs(
        readCopies.map((item) => ({
          skillId: item.skillId,
          botId: bot.botId,
          messageId: settled.lastMessageId!,
          kind: "read" as const,
        })),
      );
    }
    this.recordRunFinished(settled);
    this.runSummaryChanged(bot, settled);
    this.ctx.deps.runSettled?.(settled);
  }

  /**
   * Run 收尾 / 补挂尾消息：线程上的 Run 摘要（尾消息）与 Routine 输入（首消息）的投影变了——bump 两条的版本、推增量
   *（摘要在读出时从 `runs` 表投影，不写进 Think 行，FINDINGS Q3）。
   */
  runSummaryChanged(bot: Bot, run: Run): void {
    const ids = [run.firstMessageId, run.lastMessageId].filter((id): id is string => id !== null);
    if (ids.length === 0) return;
    this.ctx.deps.db().threadVersions.bump(bot.botId, ids, "projection");
    this.ctx.deps.threadChanged(bot.botId);
  }

  /**
   * 成功收尾的 Run 以「宣布下一步」结尾、最后一步却没调 tool（SIGLA-1902）：只留观测——运营日志 + 指标，不改 Run 状态、不提醒模型。
   * 取证命中率 < 1%（票面判据），提醒循环不做；按来源 / 服务商看线上比例，涨上来再议。运营日志只有事件名与 user_id 级元数据。
   */
  recordAnnouncementWithoutAction(bot: Bot, context: ThinkTurnEndContext): void {
    if (context.message === undefined) return;
    const run = this.ctx.deps.db().runs.findByOperation(bot.botId, context.operationId);
    if (run === null || run.status !== "succeeded") return;
    if (!replyAnnouncesWithoutAction(context.message.parts)) return;
    this.ctx.deps.metrics().announcementWithoutAction({
      source: run.source,
      provider: run.provider,
      modelSlot: run.modelSlot,
    });
    console.warn(
      JSON.stringify({
        event: "run_announced_without_action",
        run_id: run.runId,
        source: run.source,
        provider: run.provider,
        model_slot: run.modelSlot,
        user_id: this.ctx.deps.ownerId(),
      }),
    );
  }

  /**
   * 一轮写出了 assistant 消息 → 刷新列表摘要（SIGLA-1674）。只认调过模型（有 Run）、没失败的轮次：收卡的答复不调模型，
   * 失败不改预览（原因展示归客户端的 paused 文案）；取消保留下来的半截回复照常算。
   */
  recordReply(bot: Bot, context: ThinkTurnEndContext): void {
    if (context.message === undefined) return;
    const db = this.ctx.deps.db();
    const run = db.runs.findByOperation(bot.botId, context.operationId);
    if (run === null || run.status === "failed") return;
    db.bots.recordMessage(bot.botId, {
      role: "assistant",
      preview: messagePreview(latestTextSegment(context.message.parts)),
      seen: this.ctx.deps.threadWatched(bot.botId),
    });
  }

  /**
   * Run 收尾写回读索引（ADR-0242 §12）：本 Run 的输入消息与最终回复进索引（Routine 输入只记映射），tool 入参里的 coin / oid 记成 Run 标签
   *（不取 tool 输出）。在归档搬家之前做，搬走后由对账兜底。失败不影响 Run，只留痕；漏写的由回读前对账补上。
   */
  indexRun(bot: Bot, context: ThinkTurnEndContext): void {
    try {
      const db = this.ctx.deps.db();
      const run = db.runs.findByOperation(bot.botId, context.operationId);
      if (run === null) return;
      const ids = [run.firstMessageId, context.message?.id ?? run.lastMessageId].filter(
        (id): id is string => id != null,
      );
      this.ctx.threadIndex.index(bot, ids);
      // 存量回填（迁移前的线程）不放迁移：本实例首个收尾的 Run 排后台任务（之后由回调自己续排），做完记标记后不再排。
      if (!this.ctx.backfillArmed && !db.threadIndex.backfillCompleted()) {
        this.ctx.backfillArmed = true;
        this.ctx.deps.armThreadIndexBackfill();
      }
      if (context.message !== undefined) {
        db.runLabels.add(bot.botId, run.runId, runLabelsOf(toolInputsOf(context.message)));
      }
    } catch (error) {
      console.error(
        JSON.stringify({
          event: "thread_index_failed",
          reason: error instanceof Error ? error.name : "unknown",
          user_id: this.ctx.deps.ownerId(),
        }),
      );
    }
  }

  /**
   * 模型调用撞了上下文窗口（`context_overflow`，ADR-0242 §6）：不切换候选、当次不重试（`classifyError` 回 fail），Run 记 `model_error`；
   * 这里记标记：这次 Run 的 onTurnEnd 触发后台压缩，下一次 Run 首调前仍未压缩就强制同步压缩，压缩完成即清（SIGLA-2010）。运营日志只有事件名与 user_id。
   */
  recordContextOverflow(session: string): void {
    const db = this.ctx.deps.db();
    const bot = db.bots.getBySession(session);
    if (bot === null) return;
    db.contextBudget.markOverflow(bot.botId);
    console.warn(JSON.stringify({ event: "context_overflow", user_id: this.ctx.deps.ownerId() }));
  }

  /**
   * Run 收尾的运营留痕（SIGLA-1665）：每个 Run 一条 `run_finished` 指标；失败的另记一条 `run_failed` 结构化日志。只有
   * 归一后的失败原因与元数据——provider 错误体、key、消息内容永不进日志 / 指标（SIGLA-1646）。
   */
  recordRunFinished(run: Run): void {
    if (run.status === "running") return;
    const durationMs =
      run.finishedAt === null
        ? 0
        : Math.max(0, Date.parse(run.finishedAt) - Date.parse(run.startedAt));
    this.ctx.deps.metrics().runFinished({
      source: run.source,
      status: run.status,
      failureReason: run.failureReason,
      provider: run.provider,
      modelSlot: run.modelSlot,
      inputTokens: run.inputTokens,
      outputTokens: run.outputTokens,
      cachedTokens: run.cachedTokens,
      maxCallInputTokens: run.maxCallInputTokens,
      toolCalls: run.toolCallCount,
      searches: run.searchCount,
      durationMs,
    });
    if (run.status !== "failed") return;
    console.warn(
      JSON.stringify({
        event: "run_failed",
        run_id: run.runId,
        source: run.source,
        failure_reason: run.failureReason,
        provider: run.provider,
        model_slot: run.modelSlot,
        user_id: this.ctx.deps.ownerId(),
      }),
    );
  }
}

/** Think 的结束原因 → harness 无关的 `RunStop`；报完成的再看回复判真作答（SIGLA-2086，判定在 `completedRunStop`）。 */
export function runStopOf(
  result: ThinkOperationResult,
  operation: {
    readonly lastModelError: ModelErrorCode | null;
    readonly budgetRejected: boolean;
    readonly reply: RunReply | null;
  },
): RunStop {
  const { lastModelError } = operation;
  if (result.status === "done") return completedRunStop(operation);
  const reason = "reason" in result ? result.reason : undefined;
  if (reason === "aborted" || reason === "withdrawn") return { kind: "aborted" };
  if (reason === "interrupted") return { kind: "interrupted", lastModelError };
  if (reason !== undefined && MODEL_ERROR_REASONS.has(reason)) {
    return { kind: "model_error", code: reason as ModelErrorCode };
  }
  return { kind: "internal" };
}

/** harness 层的停因 + 托管额度标记 → 落库的停因：beforeTurn 因托管额度停下 ⇒ `allowance_exhausted`（用户取消优先）。 */
function settledStopOf(stop: RunStop, flags: { readonly allowanceExhausted: boolean }): RunStop {
  if (flags.allowanceExhausted && stop.kind !== "aborted") return { kind: "allowance_exhausted" };
  return stop;
}

/** 助手消息 → `RunReply`：最后一个 tool part 之后还有非空文字 = 作答了（没有 tool part 时只看有没有文字）。 */
function replyOf(message: UIMessage): RunReply {
  const lastTool = message.parts.findLastIndex(
    (part) => part.type.startsWith("tool-") || part.type === "dynamic-tool",
  );
  return {
    answered: message.parts
      .slice(lastTool + 1)
      .some((part) => part.type === "text" && part.text.trim() !== ""),
    calledTools: lastTool !== -1,
  };
}
