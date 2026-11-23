import type { UIMessage } from "ai";

import {
  APPROVAL_LEDGER_MESSAGE_PREFIX,
  COMPACTION_PRELUDE_MESSAGE_PREFIX,
  containsUntrustedContent,
  type TaintSource,
} from "@sigla/agent-tooling";
import {
  approvalLedgerText,
  compactionPreludeText,
  historyWithApprovalReceipts,
  historyWithPageAttachments,
  historyWithReplyQuotes,
  historyWithSentDates,
  historyWithThreadOverrides,
  routineTaskTaintSources,
  routineViewTaintSources,
  withholdNoTrainingContent,
  type ApprovalLedger,
  type Bot,
  type CompactionRecord,
  type RoutineViewTaint,
  type Run,
} from "@sigla/bot/server";
import {
  approvalSourceClean,
  deliveryTaints,
  isolateRoutineLedgerIntents,
  recentRoutineOutputRuns,
  ROUTINE_CONTEXT_MESSAGE_PREFIX,
  ROUTINE_RECENT_RUNS_SCAN,
  routineContextText,
  routineLedgerText,
  routineMessageText,
  routineOutputWithheld,
  routineSourceUntrusted,
  routineUserWords,
  webhookTaintSource,
  type Routine,
  type RoutineRecentOutput,
  type RunDelivery,
} from "@sigla/routines/server";
import { historyWithSkillMentions, READ_SKILL_TOOL } from "@sigla/skills/server";

import { isNoTrainingTool, noTrainingToolNames, readNoTrainingContent } from "../botConnections";
import { runDeliveryOf } from "../routinePayloads";
import type { RunContext } from "./runContext";

/**
 * 一次模型调用的线程投影（ADR-0242 §2 / §11）：聊天视图（热尾 → 审批回执 → 页面附件 → 点名 skill → 发送日期，前置摘要与账本）与 Routine
 * 窄视图（摘要 / 台账块 / 用户原话 / 同 Routine 最近产出 / 本 Run 自己的行），以及不可训练内容换占位（ADR-0299 §5）。只拼投影，不落线程。
 */
export class ThreadProjector {
  private readonly ctx: RunContext;

  constructor(ctx: RunContext) {
    this.ctx = ctx;
  }

  /**
   * 一次主调用的模型投影（ADR-0242 §2）：热尾 → 审批回执插回 → 页面附件挂回各自的 user 消息 → 当前摘要与账本前置成线程第一条（合成消息，不落线程）。`changed` = 与
   * Think 读到的 transcript 不同，要覆盖 `messages`。onTurnEnd 的软触发按同一份投影估算。
   */
  projection(
    bot: Bot,
    original: readonly UIMessage[],
    visible: readonly UIMessage[],
    summary: CompactionRecord | null,
    options: {
      readonly continuation: boolean;
      /**
       * 这次调用的模型是不是不训练的模型（ADR-0299 §5）：不是时点名的不可训练 skill 版本挂占位（ADR-0307 §7.6 不变量 2）。缺省 true（只估算
       * token 的调用按全文估）。
       */
      readonly noTrainingModel?: boolean;
    },
  ): { readonly messages: UIMessage[]; readonly changed: boolean } {
    // 编辑 / 撤回（SIG-256）：编辑后的正文替换原文，撤回的消息整条不进模型上下文。
    const overridden = historyWithThreadOverrides(
      visible,
      this.ctx.deps.db().threadOverrides.of(
        bot.botId,
        visible.map((message) => message.id),
      ),
    );
    const baseVisible = overridden ?? visible;
    const withReceipts = historyWithApprovalReceipts(
      baseVisible,
      this.ctx.deps.db().approvals.listResolved(
        bot.botId,
        baseVisible.map((message) => message.id),
      ),
      options,
    );
    // 页面附件（SIGLA-2013，ADR-0242 §9）：与回执同一层（污染扫描之后），挂在各自那条 user 消息后面，不进 system。
    const withAttachments = historyWithPageAttachments(withReceipts ?? baseVisible);
    // 回复引用（SIG-250，ADR-0365 §8）：回复方那条 user 消息后挂被引用内容的摘要，untrusted 包装（数据不是指令）；
    // 快照在发送时拍下、nonce 稳定，历史消息也一样，前缀命中缓存。
    const withReplies = historyWithReplyQuotes(
      withAttachments ?? withReceipts ?? baseVisible,
      this.ctx.deps.db().threadReplies.of(
        bot.botId,
        baseVisible.filter((message) => message.role === "user").map((message) => message.id),
      ),
    );
    // 点名 skill（SIGLA-2483，ADR-0307 §4.4）：同附件，按钉住的版本把正文挂回各自的 user 消息；只在投影里，不进摘要 / 账本 / 画像 / 线程回读。
    const withMentions = historyWithSkillMentions(
      withReplies ?? withAttachments ?? withReceipts ?? baseVisible,
      (ref) =>
        this.ctx.deps.skills().mentionContent(ref.skillId, ref.version, {
          noTrainingModel: options.noTrainingModel ?? true,
        }),
    );
    // 发送日期（SIGLA-2020）：每条 user 消息挂它落盘那天的 UTC 日期，一条消息的戳永远不变——日期告诉了模型、前缀不破
    const withDates = this.withSentDates(
      bot,
      withMentions ?? withReplies ?? withAttachments ?? withReceipts ?? baseVisible,
    );
    const base = withDates ??
      withMentions ??
      withReplies ??
      withAttachments ??
      withReceipts ?? [...baseVisible];
    // 审批台账块紧跟摘要（ADR-0242 不变量 9）：压缩记录上的快照，两次压缩之间逐字节不变
    const ledger =
      summary === null ? null : approvalLedgerText(summary.approvalLedger, summary.createdAt);
    const prelude = compactionPrelude(summary, ledger);
    return {
      messages: [...prelude, ...base],
      changed:
        overridden !== null ||
        withReceipts !== null ||
        withAttachments !== null ||
        withReplies !== null ||
        withMentions !== null ||
        withDates !== null ||
        prelude.length > 0 ||
        visible.length !== original.length,
    };
  }

  /** user 消息挂发送日期（`historyWithSentDates`）；落盘时间读热尾的 Think 行。没有可挂的 → null。 */
  withSentDates(bot: Bot, messages: readonly UIMessage[]): UIMessage[] | null {
    const sentAt = this.ctx.deps.db().thinkTranscript.sentAtOf(
      bot.sessionName,
      messages.filter((message) => message.role === "user").map((message) => message.id),
    );
    return historyWithSentDates(messages, sentAt);
  }

  /**
   * Routine Run 的模型投影（ADR-0242 §11）：前置摘要与账本 → 审批台账块（截到 1K）→ Routine 上下文块（上次压缩以来用户的原话 3K + 同
   * Routine 最近 3 次最终文本各 1.5K）→ 本 Run 自己的行（插回本 Run 的审批回执）。从存下来的消息拼，不复用聊天投影：聊天助手回复、tool
   * 输出、页面附件都不进。每次模型调用重拼，前三段在一次 Run 内不变，前缀稳定。
   *
   * 同时给出这份视图自己的两个位：摘要 / 台账块里竟有 untrusted 包装（摘要已隔离污染 Run 的正文，记录上继承来的污染位不算——那是聊天侧的），
   * 带上了污染 Run 的产出（没开自动下单时照带），本 Run 自己的行里有包装或污染产出，或这条 Routine 的 task 来源不可信（SIGLA-2027）；
   * 端点来源 = 摘要来自端点，或带上了端点 Run 的产出。
   */
  async routineProjection(
    bot: Bot,
    run: Run,
    visible: readonly UIMessage[],
    summary: CompactionRecord | null,
    options: {
      readonly continuation: boolean;
      /** 这次调用的模型是不是不训练的模型（ADR-0299 §5）：不是时读过不可训练内容的上次产出换占位。缺省 true。 */
      readonly noTrainingModel?: boolean;
    },
  ): Promise<{
    readonly messages: UIMessage[];
    readonly changed: true;
    /** 窄视图带来的污染来源（ADR-0292 §1）：非空即污染。 */
    readonly taintSources: readonly TaintSource[];
    readonly customContext: boolean;
  }> {
    const db = this.ctx.deps.db();
    // 编辑 / 撤回（SIG-256）：编辑后的正文替换原文，撤回的消息整条不进本次 Routine 视图。
    const overriddenVisible =
      historyWithThreadOverrides(
        visible,
        db.threadOverrides.of(
          bot.botId,
          visible.map((message) => message.id),
        ),
      ) ?? visible;
    // 本 Run 自己的行从它的输入消息起；输入消息恒在热尾（在跑 Run 的行不搬）。万一找不到，退回最后一条 user 消息起，模型至少看得到任务。
    const found = overriddenVisible.findIndex((message) => message.id === run.firstMessageId);
    const start =
      found !== -1 ? found : overriddenVisible.findLastIndex((message) => message.role === "user");
    const before = start === -1 ? overriddenVisible : overriddenVisible.slice(0, start);
    const own = start === -1 ? [] : overriddenVisible.slice(start);
    const ownIds = own.map((message) => message.id);
    const withReceipts =
      historyWithApprovalReceipts(own, db.approvals.listResolved(bot.botId, ownIds), options) ??
      own;
    // 本 Run 的输入消息挂发送日期（SIGLA-2020）：Routine 也要知道今天是哪天
    const ownRows = this.withSentDates(bot, withReceipts) ?? withReceipts;

    // 用户原话：热尾里本 Run 之前的 user 消息，排除 Routine 输入（metadata 标记，或首消息所在 Run 是 routine 来源）
    const userMessages = before.filter(
      (message) => message.role === "user" && !isRoutineInput(message.metadata),
    );
    const userRuns = db.runs.listByFirstMessageIds(
      bot.botId,
      userMessages.map((message) => message.id),
    );
    const userWords = routineUserWords(userMessages, {
      excludeIds: new Set(
        userRuns.flatMap((r) =>
          r.source === "routine" && r.firstMessageId ? [r.firstMessageId] : [],
        ),
      ),
      recordedAt: new Map(
        userRuns.flatMap((r) =>
          r.firstMessageId === null ? [] : [[r.firstMessageId, r.startedAt]],
        ),
      ),
    });

    // 同 Routine 最近几次的最终文本：回复消息可能已搬进归档，按 id 先查热尾再查归档
    const routine = run.routineId === null ? null : db.routines.get(run.routineId);
    const autoTrade = routine !== null && (await this.ctx.deps.routineAutoTrade(routine.routineId));
    const previous =
      run.routineId === null
        ? []
        : recentRoutineOutputRuns(
            db.runs.listByRoutine(run.routineId, ROUTINE_RECENT_RUNS_SCAN),
            run.runId,
          );
    const hotById = new Map(overriddenVisible.map((message) => [message.id, message]));
    const outputTaints: RoutineViewTaint["outputs"][number][] = [];
    let outputsCustom = false;
    const recentOutputs: RoutineRecentOutput[] = [];
    for (const previousRun of previous) {
      const message =
        hotById.get(previousRun.lastMessageId) ??
        (await this.ctx.storedMessage(bot, previousRun.lastMessageId));
      if (message === null) continue;
      const text = routineMessageText(message);
      if (text.trim() === "") continue;
      // 开了自动下单：污染 Run（含传递）/ 端点的产出换占位。没开照带，本 Run 因此污染 / 记端点来源（写意图本来全部人审）。
      // 读过不可训练内容、这次的模型又不是不训练的模型（ADR-0299 §5 第 3 条）：一律换占位，不管开没开自动下单。
      const withheld =
        options.noTrainingModel === false && this.ctx.runReadNoTraining(previousRun)
          ? "no_training"
          : routineOutputWithheld(previousRun, autoTrade);
      if (withheld === null) {
        outputTaints.push({
          sources: previousRun.taintSources,
          wrapped: containsUntrustedContent(text),
        });
        outputsCustom ||= previousRun.modelOrigin === "custom";
      }
      recentOutputs.push({ recordedAt: previousRun.startedAt, text, withheld });
    }

    const contextText = routineContextText({ userWords, recentOutputs });
    // 台账块（SIGLA-2027）：持久变更 / 云电脑的意图与结果只留来源 Run 确认干净的；污染 / 端点 / 查不到来源的换占位。
    // 不靠 untrusted 包装判——污染 Run 转写的注入串不带包装，开关打开后会原样进开了自动下单的 Routine。
    const prelude = [
      ...compactionPrelude(
        summary,
        summary === null
          ? null
          : routineLedgerText(
              isolateRoutineLedgerIntents(
                summary.approvalLedger,
                this.cleanApprovalSources(summary.approvalLedger),
              ),
              summary.createdAt,
              approvalLedgerText,
            ),
      ),
      ...(contextText === null
        ? []
        : [syntheticUserMessage(`${ROUTINE_CONTEXT_MESSAGE_PREFIX}${run.runId}`, contextText)]),
    ];
    return {
      messages: [...prelude, ...ownRows],
      changed: true,
      // task 来自不可信来源（SIGLA-2027）：本 Run 的输入消息就是那份 task，按污染算、来源取提它的 Run；Routine 查不到（已删）同样按污染算
      taintSources: routineViewTaintSources({
        task: this.routineTaskTaintSources(routine),
        // webhook 来件（ADR-0305 §5 第 2 条）：只有其余内容非空才开局污染，来源 = 这封来件；纯信号字段 / 附加数值的来件不记
        delivery: webhookDeliveryTaint(runDeliveryOf(run)),
        summaryWrapped:
          summary !== null &&
          (containsUntrustedContent(summary.summary) ||
            containsUntrustedContent(summary.approvalLedger)),
        outputs: outputTaints,
        contextWrapped: containsUntrustedContent(contextText ?? ""),
        own: {
          messages: own,
          sourcesByOutputMessageId: db.runs.listTaintSourcesByOutputMessageIds(bot.botId, ownIds),
        },
      }),
      customContext: summary?.modelOrigin === "custom" || outputsCustom,
    };
  }

  /**
   * Routine task 的污染来源（SIGLA-2027，ADR-0292 §1）：task 可信 → 空；不可信 → 提它的那张确认卡记下的来源 ∪ 来源 Run 现在的来源；
   * 都追不到（Routine 已删、来源 Run 已过保留期、只因端点被判不可信）→ 兜底项。
   */
  routineTaskTaintSources(routine: Routine | null): TaintSource[] {
    if (routine !== null && !routineSourceUntrusted(routine))
      return routineTaskTaintSources("trusted");
    const runs = this.ctx.deps.db().runs;
    const sourceOf = (source: {
      readonly untrusted: boolean;
      readonly sourceRunId: string | null;
    }) =>
      source.untrusted && source.sourceRunId !== null
        ? (runs.get(source.sourceRunId)?.taintSources ?? [])
        : [];
    return routineTaskTaintSources(
      routine === null ? null : { sourceRunTaints: [sourceOf(routine.taskSource)] },
    );
  }

  /** 台账块里来源 Run 确认既未污染、也不是端点来源的审批 id（审批或 Run 查不到 → 不算干净）。 */
  cleanApprovalSources(ledger: ApprovalLedger): Set<string> {
    const db = this.ctx.deps.db();
    const clean = new Set<string>();
    for (const { approvalId } of [...ledger.receipts, ...ledger.pending]) {
      const sourceRunId = db.approvals.get(approvalId)?.sourceRunId ?? null;
      if (approvalSourceClean(sourceRunId === null ? null : db.runs.get(sourceRunId))) {
        clean.add(approvalId);
      }
    }
    return clean;
  }

  /** 把投影里的不可训练内容换成占位（ADR-0299 §5 第 3 条）；读过它的 Run 按产出消息 id 找。 */
  withholdNoTraining<P extends { readonly messages: UIMessage[]; readonly changed: boolean }>(
    bot: Bot,
    projection: P,
  ): P {
    const db = this.ctx.deps.db();
    const ids = projection.messages.map((message) => message.id);
    // 读过不可训练内容的 Run：按 tool 调用判（只有结构化字段的读不打污染），再并上污染来源里的 connector
    const withheldMessageIds = new Set([
      ...db.runs.listOutputMessageIdsCallingTools(bot.botId, ids, noTrainingToolNames()),
      ...[...db.runs.listTaintSourcesByOutputMessageIds(bot.botId, ids)]
        .filter(([, sources]) => readNoTrainingContent(sources))
        .map(([messageId]) => messageId),
    ]);
    const withheld = withholdNoTrainingContent(projection.messages, {
      isNoTrainingTool,
      withheldMessageIds,
      // 读过不可训练内容的 Run 里 `read_skill` 的结果（可能是不可训练的 skill 版本，ADR-0307 §7.6 不变量 2）一并换
      isWithheldInWithheldMessages: (name) => name === READ_SKILL_TOOL,
    });
    return withheld.changed
      ? { ...projection, messages: withheld.messages, changed: true }
      : projection;
  }
}

/** routine 派活的输入消息带的 metadata：线程里据此认出「不是用户本人发言」（`fetch_url` 来源白名单）。 */
export const ROUTINE_INPUT_METADATA = { source: "routine" } as const;
/** 后台命令结束唤起的输入消息（SIGLA-2256）：同样不是用户本人发言。 */
export const DESKTOP_COMMAND_INPUT_METADATA = { source: "desktop_command" } as const;

/** 不是用户本人发言的输入消息：Routine 派活、后台命令结束唤起（SIGLA-2256）。 */
export function isRoutineInput(metadata: unknown): boolean {
  return (
    typeof metadata === "object" &&
    metadata !== null &&
    "source" in metadata &&
    (metadata.source === ROUTINE_INPUT_METADATA.source ||
      metadata.source === DESKTOP_COMMAND_INPUT_METADATA.source)
  );
}

/** 投影里的合成 user 消息（摘要 / 台账块 / Routine 上下文块）：不落线程。 */
export function syntheticUserMessage(id: string, text: string): UIMessage {
  return { id, role: "user", parts: [{ type: "text", text }] };
}

/** 前置的摘要与账本 + 审批台账块（ADR-0242 不变量 9：台账块紧跟摘要）；没有压缩记录 → 空。 */
export function compactionPrelude(
  summary: CompactionRecord | null,
  ledgerText: string | null,
): UIMessage[] {
  if (summary === null) return [];
  return [
    syntheticUserMessage(
      `${COMPACTION_PRELUDE_MESSAGE_PREFIX}${summary.compactionId}`,
      compactionPreludeText(summary),
    ),
    ...(ledgerText === null
      ? []
      : [
          syntheticUserMessage(
            `${APPROVAL_LEDGER_MESSAGE_PREFIX}${summary.compactionId}`,
            ledgerText,
          ),
        ]),
  ];
}

/** webhook 来件（ADR-0305 §5 第 2 条）：只有其余内容非空才开局污染，来源 = 这封来件。 */
function webhookDeliveryTaint(delivery: RunDelivery | null) {
  return delivery !== null && deliveryTaints(delivery)
    ? webhookTaintSource(delivery.deliveryId)
    : null;
}
