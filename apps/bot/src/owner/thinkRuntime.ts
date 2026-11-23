import {
  ThinkHarness,
  type ThinkHarnessHooks,
  type ThinkSessionEvent,
  type ThinkToolCallContext,
  type ThinkTurnContext,
  type ThinkTurnEndContext,
} from "agents/harness/think";
import { convertToModelMessages, type UIMessage } from "ai";

import {
  contextThresholdsFor,
  effectiveContextTokens,
  MODEL_MAX_OUTPUT_TOKENS,
  RUN_CONTEXT_INCREMENT_BUDGET,
  RUN_MAX_STEPS,
  SOFT_COMPACTION_MIN_FREED_TOKENS,
} from "@sigla/agent-harness";
import {
  estimateThreadTokens,
  exposureActiveTools,
  planToolExposure,
  TOOL_SEARCH_NAME,
  toolTransportOf,
  type ModelProvider,
  type ModelSlot,
} from "@sigla/agent-tooling";
import {
  channelTaintSource,
  CompactionOrchestrator,
  describeTelegramUntrusted,
  furthestArchiveCut,
  loadedMcpTaintSources,
  messagePreview,
  planArchiveCut,
  RunRejectedError,
  turnTaintSources,
  type AgentRuntime,
  type ArchiveCutRejection,
  type ArchiveFailureReason,
  type Bot,
  type Run,
  type RunInput,
  type RunOutcome,
  type ThreadMessage,
  type ThreadView,
} from "@sigla/bot/server";
import {
  contextHasCustomOutput,
  failoverLanguageModel,
  hostedPurposeOf,
  isNoTrainingProvider,
  meteredLanguageModel,
  ModelCallError,
  providerCatalog,
  toolTransportModel,
  type AccessModel,
} from "@sigla/model-access/server";
import { READ_SKILL_TOOL, type SkillCatalogEntry } from "@sigla/skills/server";

import {
  botConnectionPrompt,
  botConnectorGrants,
  botNeedsNoTraining,
  isNoTrainingTool,
} from "./botConnections";
import { ArchiveSpanChangedError, ColdArchive } from "./coldArchive";
import type { OwnerStores } from "./ownerStores";
import { systemPrompt } from "./systemPrompt";
import type { SessionHandle, ThinkRuntimeDeps } from "./think/deps";
import { ApprovalExecutors } from "./think/executors/approvals";
import { ComputerToolExecutor } from "./think/executors/computer";
import { DesktopToolExecutor } from "./think/executors/desktop";
import { ReadToolExecutors } from "./think/executors/reads";
import {
  DESKTOP_COMMAND_INPUT_METADATA,
  ROUTINE_INPUT_METADATA,
  ThreadProjector,
} from "./think/projection";
import { operationKeyOf, RunContext, type ThinkToolCall } from "./think/runContext";
import { RunSettlement } from "./think/settlement";
import { createThinkToolChain, createThinkToolGate, type ThinkToolChain } from "./think/toolHooks";
import { ThinkToolSet } from "./think/toolSet";
import { ThreadIndexer } from "./threadIndex";

/**
 * `AgentRuntime` 的 Think adapter（ADR-0188 / SIGLA-1615 FINDINGS-harness）：一个所有者 DO 一个 `ThinkHarness`，
 * 每 bot 一个 session（`bots.session_name`）。Think 是 experimental，只在这个文件与 `think/` 下的模块里出现。各职责拆在 `think/`：
 * 执行器（`executors/`）、投影（`projection`）、收尾（`settlement`）、tool 装配（`toolSet`）、钩子链（`toolHooks`，ADR-0327 §6），
 * 共享的 Run 记账在 `runContext`；这里只留 harness 装配、Run 提交与等待、冷归档与压缩触发、每次模型调用前的 `beforeTurn`。
 *
 * - **模型**：`hooks.beforeTurn` 每次模型调用都经 `ResolveModel` 现解密凭证、现建 provider、现包用量中间件——换模型
 *   下一次调用即生效，明文 key 只活在这次调用的 provider 实例里；
 * - **Run**：一次 operation = 一个 Run。用户消息由 `ThinkChat` 以客户端请求 id 提交，首次模型调用时补建 Run；
 *   服务端派活（`submit`）先落 Run 再提交。收尾在 `onTurnEnd` 与 `wait` 两处都做（`finish` 幂等）——harness
 *   先唤醒 waiter 再调 `onTurnEnd`；
 * - **失败归一**：中间件把错误换成 `ModelCallError`（message = 错误码），这里再经 `settleRunStop` 落到 8 值失败原因；
 *   限流按「中断」重试（Think 的恢复预算 + 指数退避），重试耗尽记 `rate_limited`；
 * - **审批（SIGLA-1831，ADR-0218 §3）**：propose 类 tool 执行 = 建 `Approval` 并立即回 `awaiting_approval`，不用 Think
 *   的 `needsApproval`、不挂起 tool part；批准 / 拒绝 / 过期由 `ApprovalService` 结算，不续跑模型。回执在每次模型调用前
 *   插回历史（`historyWithApprovalReceipts`），线程本体不改写。routine 来源的 Run 不挂 propose 类 tool（`activeTools`），
 *   画像每次模型调用现读、拼进 system prompt；
 * - **网页类 tool（SIGLA-1659）**：结果恒 untrusted 包装；返回时给 Run 打 `readUntrusted`、来源 URL 落
 *   `run_tool_calls.source_urls_json`；`fetch_url` 只放行本 Run 检索结果 / 用户本人消息里的 URL；每所有者每 UTC 日
 *   检索（含抓取）配额在 DO 里原子计数，超额回结构化 `search_quota_exceeded`。
 */
export class ThinkAgentRuntime implements AgentRuntime {
  readonly harness: ThinkHarness;
  private readonly deps: ThinkRuntimeDeps;
  /** 各模块共享的 Run 记账与只读判定。 */
  private readonly ctx: RunContext;
  /** tool 钩子链（放行闸、输出钩子、落盘）。 */
  private readonly chain: ThinkToolChain;
  private readonly toolSet: ThinkToolSet;
  private readonly projector: ThreadProjector;
  private readonly settlement: RunSettlement;
  /** 各 session 的 Think Session 句柄（`configureSession` 在 session 首次打开时交出，按 session 名）。 */
  private readonly sessionHandles = new Map<string, SessionHandle>();
  /** 压缩编排（ADR-0242 §6 / §7，SIGLA-2010）：Think 侧的读写经下面的端口。 */
  readonly compaction: CompactionOrchestrator;
  /** 线程回读索引（ADR-0242 §12，SIGLA-2019）：Run 收尾写、回读前对账、后台回填。 */
  readonly threadIndex: ThreadIndexer;
  /** 冷归档（ADR-0242 §1 / ADR-0328）：搬家、跨归档读、改写与删除。 */
  readonly coldArchive: ColdArchive;

  constructor(deps: ThinkRuntimeDeps) {
    this.deps = deps;
    this.threadIndex = new ThreadIndexer({ db: () => this.deps.db() });
    this.coldArchive = new ColdArchive({
      storage: () => this.deps.storage(),
      db: () => this.deps.db(),
      store: () => this.deps.archiveStore(),
    });
    this.ctx = new RunContext({
      deps,
      gate: createThinkToolGate(deps),
      coldArchive: this.coldArchive,
      threadIndex: this.threadIndex,
      hotMessages: (bot) => this.harness.session(bot.sessionName).messages(),
      sessions: { handle: (session, anyMessageId) => this.sessionHandle(session, anyMessageId) },
    });
    this.chain = createThinkToolChain(this.ctx);
    // 装配期：登记的 tool 与执行入口一一对应、审批种类都有持有方，不齐即 DO 构造失败（不等到模型调用）。
    this.toolSet = new ThinkToolSet(this.ctx, this.chain, {
      reads: new ReadToolExecutors(this.ctx),
      computer: new ComputerToolExecutor(this.ctx),
      desktop: new DesktopToolExecutor(this.ctx),
      approvals: new ApprovalExecutors(this.ctx),
    });
    this.projector = new ThreadProjector(this.ctx);
    this.settlement = new RunSettlement(this.ctx);
    this.compaction = new CompactionOrchestrator({
      db: () => this.deps.db(),
      recentlyUsedSkillNames: (botId, limit) =>
        this.deps.db().skills.recentlyUsedNames(botId, limit),
      summaries: () => this.deps.compactionSummaries(),
      isNoTrainingTool,
      armResume: (botId, at) => this.deps.armCompactionResume(botId, at),
      ownerId: () => this.deps.ownerId(),
      thread: {
        hotPath: async (bot) => this.harness.session(bot.sessionName).messages(),
        archivedAfter: (bot, afterMessageId) => this.archivedAfter(bot, afterMessageId),
        archive: async (bot, throughMessageId, options) => {
          const outcome = await this.archiveThread(bot, throughMessageId, options);
          return outcome.ok ? { ok: true } : { ok: false, reason: outcome.reason };
        },
      },
    });
    this.harness = new ThinkHarness({
      // 真正的模型恒由 beforeTurn 给；走到这里 = hook 没接上，宁可让这轮失败。
      model: () => {
        throw new Error("model must be resolved in beforeTurn");
      },
      system: ({ session }) => {
        const bot = this.deps.db().bots.getBySession(session);
        return bot === null ? undefined : this.systemFor(bot, []);
      },
      tools: ({ session }) => this.toolSet.tools(session),
      maxSteps: RUN_MAX_STEPS,
      hooks: this.hooks(),
      configureSession: (handle, session) => {
        this.sessionHandles.set(session, handle);
      },
    });
    // 线程版本号（SIGLA-1896）：必须先于各 bot 的 ThinkChat 订阅（它们按连接懒挂），ThinkChat 因同一事件推快照时版本已 bump。
    this.harness.observe((session, event) => this.trackThreadVersion(session, event));
    this.harness.observe((_session, event) => this.forwardTurnStream(event));
  }

  /** Think 的 tool 调用上下文 → 钩子链的调用。 */
  private toolCallOf(context: ThinkToolCallContext): ThinkToolCall {
    return {
      toolName: context.toolName,
      toolCallId: context.toolCallId,
      session: context.session,
      operationId: context.operationId,
      operationKey: operationKeyOf(context.session, context.operationId),
    };
  }

  /** 这次模型调用的 system prompt：skill 目录取 Run 开始时的快照（beforeTurn 传入；空 = 整段不出现）。 */
  private systemFor(bot: Bot, skills: readonly SkillCatalogEntry[]): string {
    return systemPrompt(
      bot,
      botConnectionPrompt(
        this.deps.db(),
        bot.botId,
        this.deps
          .modelAccess()
          .slotNoTraining("chat", botNeedsNoTraining(this.deps.db(), bot.botId)),
        this.deps.closedConnectorsNow(),
      ),
      this.deps.profile().promptEntries(),
      this.deps.modelAccess().mode(),
      skills,
      this.deps.skills().botWritesEnabled(),
    );
  }

  async submit(botId: string, input: RunInput, runId: string): Promise<Run> {
    const db = this.deps.db();
    const bot = mustBot(db, botId);
    const existing = db.runs.findByOperation(botId, runId);
    if (existing !== null) return existing;

    // 存储越过硬上限（ADR-0328 §4）：不受理新 Run，读与审批结算照常
    if (await this.deps.storageFull()) throw new RunRejectedError("owner_storage_full");
    const slot = input.modelSlot ?? "chat";
    // 派活前过「模型接入可用」闸（BYOK 凭证状态 / 托管额度，同聊天提交闸），再按该用途路由解析一次，Run 记下实际要用的
    // provider 与模型；每次模型调用前 beforeTurn 仍会现解析（额度 / 凭证可能在两次调用之间变）。
    const access = this.deps.modelAccess();
    const rejected = await this.deps.allowance().rejection(slot);
    if (rejected !== null) throw new RunRejectedError(rejected.reason);
    const resolution = await access.resolve(
      this.deps.ownerId(),
      slot,
      hostedPurposeOf(input.source),
      bot.botId,
      botNeedsNoTraining(db, bot.botId),
    );
    if (!resolution.ok) throw new RunRejectedError(resolution.rejection.reason);
    const messageId = crypto.randomUUID();
    const run = db.runs.start({
      runId,
      operationId: runId,
      botId,
      source: input.source,
      entry: input.entry ?? "app",
      routineId: input.routineId ?? null,
      modelSlot: slot,
      modelAccess: resolution.model.mode,
      provider: resolution.model.provider,
      modelId: resolution.model.modelId,
      hits: input.hits ?? null,
      delivery: input.delivery ?? null,
      firstMessageId: messageId,
    });
    const channelUntrusted =
      input.channelUntrusted == null || input.channelUntrusted.fragments.length === 0
        ? null
        : input.channelUntrusted;
    // Telegram 转发 / 外部引用（ADR-0306 §6，SIGLA-2470）：开局污染，来源 = 那条 Telegram 消息；先于 harness 提交落盘，首次模型调用前就在
    if (channelUntrusted !== null) {
      db.runs.addTaintSources(run.runId, [channelTaintSource(channelUntrusted.messageId)]);
    }
    await this.harness.session(bot.sessionName).submit(
      {
        id: messageId,
        role: "user",
        // 条件命中：task 之后另起一段照抄 hits（结构化 hits 另落 runs.hits_json，线程卡片读那份）。
        parts: [
          // 纯转发没有所有者原话：只挂外部数据块
          ...(input.text === "" && channelUntrusted !== null
            ? []
            : [{ type: "text" as const, text: input.text }]),
          // Channel 来的第三方内容：外部数据块，本次 nonce 包装；壳不把它渲染成所有者发言
          ...(channelUntrusted === null
            ? []
            : [
                {
                  type: "text" as const,
                  text: describeTelegramUntrusted(channelUntrusted.fragments, crypto.randomUUID()),
                },
              ]),
          // Routine 的外部数据块（条件命中照抄 / webhook 来件，ADR-0305 §4 / §5）：routines 渲染好，线程按命中卡 / 来件卡渲染，不当用户发言。
          ...(input.externalData ?? []).map((text) => ({ type: "text" as const, text })),
        ],
        ...(input.source === "routine"
          ? { metadata: ROUTINE_INPUT_METADATA }
          : input.source === "desktop_command"
            ? { metadata: DESKTOP_COMMAND_INPUT_METADATA }
            : {}),
      },
      { operationId: runId },
    );
    return run;
  }

  async wait(botId: string, runId: string): Promise<RunOutcome> {
    const db = this.deps.db();
    const bot = mustBot(db, botId);
    const run = db.runs.get(runId);
    if (run === null || run.botId !== botId || run.operationId === null) {
      throw new Error("unknown run");
    }
    const session = this.harness.session(bot.sessionName);
    const result = await session.wait(run.operationId);
    // harness 先唤醒 waiter 再调 onTurnEnd：这里先按结果收尾，半截回复的 messageId 由随后的 onTurnEnd 补挂。
    // 报完成但要看最终消息才判得了的（被 tool 预算拒过 / 记过模型错误 / 没有文字，SIGLA-2086），此时 onTurnEnd 还没来，自己读线程。
    const key = operationKeyOf(result.session, result.operationId);
    const finalMessage =
      result.status === "done" &&
      (this.ctx.gate.wasBudgetRejected(key) ||
        this.ctx.lastModelError.has(key) ||
        (result.text ?? "").trim() === "")
        ? ((result.messageId === undefined
            ? null
            : await this.ctx.storedMessage(bot, result.messageId)) ?? undefined)
        : undefined;
    this.settlement.settle(bot, result, undefined, finalMessage);
    const settled = db.runs.get(runId);
    if (settled === null || settled.status === "running") throw new Error("run did not settle");
    return {
      runId,
      status: settled.status,
      failureReason: settled.failureReason,
      lastMessageId: settled.lastMessageId,
    };
  }

  async abort(botId: string, runId?: string): Promise<void> {
    const db = this.deps.db();
    const session = this.harness.session(mustBot(db, botId).sessionName);
    if (runId === undefined) {
      await session.abort();
      return;
    }
    const operationId = db.runs.get(runId)?.operationId;
    if (operationId) await session.abort(operationId);
  }

  async thread(botId: string): Promise<ThreadView> {
    const bot = mustBot(this.deps.db(), botId);
    const messages = await this.harness.session(bot.sessionName).messages();
    return {
      botId,
      messages: messages.map((message): ThreadMessage => ({
        id: message.id,
        role: message.role,
        text: message.parts.flatMap((part) => (part.type === "text" ? [part.text] : [])).join(""),
      })),
    };
  }

  /**
   * `loadOlder`（SIGLA-1896，ADR-0229 §3；跨归档 ADR-0242 §1 / ADR-0328 §3）：`beforeId` 之前（不含）的至多 `limit` 条，按线程正序；
   * `beforeId` 既不在热尾也不在归档 → null。热尾经 Session 句柄从 `beforeId` 往根走（第一条是它自己，跳过），多取一条判 `hasOlder`——
   * 成本 O(limit)，不读全量。热尾走到根还不够，从归档叶子接着按 `(generation, ordinal)` 倒序取；游标已被搬走就直接从归档里它的位置起步。
   */
  async olderMessages(
    bot: Bot,
    beforeId: string,
    limit: number,
  ): Promise<{ messages: UIMessage[]; hasOlder: boolean } | null> {
    const want = limit + 1;
    const hot = await this.sessionHandle(bot.sessionName, beforeId);
    let older: UIMessage[];
    if ((await hot.getMessage(beforeId)) !== null) {
      older = await walkOlder(hot, beforeId, want, true);
      if (older.length < want) {
        older.push(...(await this.coldArchive.older(bot, null, want - older.length)));
      }
    } else {
      const location = this.coldArchive.locationOf(bot, beforeId);
      if (location === null) return null;
      older = await this.coldArchive.older(bot, location, want);
    }
    return { messages: older.slice(0, limit).reverse(), hasOlder: older.length > limit };
  }

  /**
   * 冷归档搬家（SIGLA-2009，ADR-0242 §1；载体 ADR-0328）：把热尾路径上 `throughMessageId`（含）及之前的行搬成归档的一代（先写 R2，
   * 再在一个事务里删热尾行、写位置索引）；
   * 不给 `throughMessageId` = 守住约束时能搬的最远处。只做存储，触发归压缩编排；`inTransaction` 与搬家同一个事务（压缩记录随搬家落盘）。
   *
   * 切点不合法（在跑 Run 的行、劈开一轮、连最近一整轮也搬）直接拒，不往回挪。搬家本身失败（如重发已归档 id 撞主键）整体回滚，
   * 不影响任何 Run：留痕（`bot_thread_archive` 失败计数 + 原因）、记 `thread_archive` 指标并打 `thread_archive_failed` 日志告警
   *（不变量 6，同其它运营告警走 Workers Logs + AE），这里不抛。
   */
  async archiveThread(
    bot: Bot,
    throughMessageId?: string,
    options: { readonly requireIdle?: boolean; readonly inTransaction?: () => void } = {},
  ): Promise<ArchiveThreadOutcome> {
    const { requireIdle = false, inTransaction } = options;
    const db = this.deps.db();
    try {
      const hot = await this.hotSessionHandle(bot);
      const path = await hot.getHistoryRowStats();
      const root = path[0];
      if (root !== undefined && db.thinkTranscript.hotPathTruncated(bot.sessionName, root.id)) {
        return this.archiveRejected("hot_path_truncated");
      }
      // 在跑 Run 的首行来自 `runs`：聊天 Run 的行在首次 beforeTurn 才补建，消息落盘到建行之间有个窗口看不到它。那条用户行
      // 恒是路径上最后一个 user 行，「最近一整轮不搬」已把它挡在切点之后，所以这个窗口不会切错（ADR-0242 不变量 1、3）。
      const running = db.runs.listRunningFirstMessageIds(bot.botId);
      const through = throughMessageId ?? furthestArchiveCut(path, running);
      if (through === null) return this.archiveRejected("nothing_to_cut");
      const plan = planArchiveCut(path, {
        throughMessageId: through,
        runningFirstMessageIds: running,
      });
      if (!plan.ok) return this.archiveRejected(plan.reason);
      if (requireIdle && running.length > 0) return this.archiveRejected("run_in_progress");
      // 要搬的行先补齐线程回读索引：归档之后不再从正文补（ADR-0328 §2）
      this.threadIndex.ensureIndexed(bot, plan.moveIds);
      const leafId = plan.moveIds.at(-1) ?? "";
      const span = await this.coldArchive.move({
        bot,
        moveIds: plan.moveIds,
        boundaryId: plan.boundaryId,
        // 根 → 叶读出要搬的行（附件已水合）：从本段叶子往根走，正好是这段前缀
        read: async () => (await walkOlder(hot, leafId, plan.moveIds.length, false)).reverse(),
        // 读行与写 R2 之间有 await：进事务后按当时的在跑集复核切点（同步段，判完到删行不会有 Run 插进来）
        guard: () => {
          const now = db.runs.listRunningFirstMessageIds(bot.botId);
          if (requireIdle && now.length > 0) throw new ArchiveRejected("run_in_progress");
          const moving = new Set(plan.moveIds);
          if (now.some((id) => moving.has(id))) throw new ArchiveRejected("cut_in_running_run");
        },
        ...(inTransaction === undefined ? {} : { inTransaction }),
      });
      this.deps.metrics().threadArchive({ status: "ok", reason: null, rows: span.rows });
      return {
        ok: true,
        moved: span.rows,
        boundaryId: plan.boundaryId,
        archiveLeafId: span.leafId,
      };
    } catch (error) {
      // 进事务后的复核没过：不是失败，按拒绝回（压缩编排据 `run_in_progress` 落待办等收尾）
      if (error instanceof ArchiveRejected) return this.archiveRejected(error.reason);
      if (error instanceof ArchiveSpanChangedError) return this.archiveRejected("nothing_to_cut");
      // 读路径或事务任何一步抛错：事务已整体回滚，不影响 Run；留痕 + 指标 + 日志告警（不变量 6），这里不抛
      const reason = archiveFailureReason(error);
      db.threadArchive.recordFailure(bot.botId, reason);
      const failures = db.threadArchive.get(bot.botId)?.failures ?? 1;
      this.deps.metrics().threadArchive({ status: "failed", reason, rows: 0 });
      // 运营日志只有原因码与 user_id（SIGLA-1646，不含消息内容）
      console.error(
        JSON.stringify({
          event: "thread_archive_failed",
          reason,
          failures,
          user_id: this.deps.ownerId(),
        }),
      );
      return { ok: false, reason: "move_failed" };
    }
  }

  /**
   * 该 bot 热尾 session 的句柄（不读全量）。冷归档读路径用；staging 探针（`archiveProbe.ts`）也经它往线程里灌摆设行。
   */
  hotSessionHandle(bot: Bot): Promise<SessionHandle> {
    return this.sessionHandle(bot.sessionName, "");
  }

  /** 这条消息 id 已搬进该 bot 的归档（入口按「已落过」处理，ADR-0242 不变量 5）。 */
  isArchivedMessage(bot: Bot, messageId: string): boolean {
    return this.coldArchive.isArchived(bot, messageId);
  }

  /**
   * 线程里的一条（热尾或冷归档，SIG-250）：回复引用在发送时拍快照，目标可能已经被搬走。
   * 只读一条，不走全量 transcript。
   */
  message(bot: Bot, messageId: string): Promise<UIMessage | null> {
    return this.ctx.storedMessage(bot, messageId);
  }

  private archiveRejected(reason: ArchiveRejectReason): ArchiveThreadOutcome {
    this.deps.metrics().threadArchive({ status: "rejected", reason, rows: 0 });
    return { ok: false, reason };
  }

  /**
   * connector 内容留存（SIGLA-2398）改写热尾用的 Session 句柄：`getMessage` / `updateMessage` 原地改一条落盘消息（续行分块、内容摘要、
   * 在连客户端的更新帧都由 SDK 处理）。归档里的改写走 `coldArchive.rewrite`（ADR-0328 §3）。
   */
  async retentionSession(
    session: string,
    anyMessageId: string,
  ): Promise<{
    getMessage(id: string): Promise<UIMessage | null>;
    updateMessage(message: UIMessage): Promise<unknown>;
  }> {
    const handle = await this.sessionHandle(session, anyMessageId);
    return {
      // Think 落盘的就是 UIMessage（role 收窄成 SDK 的宽 string）
      getMessage: async (id) => (await handle.getMessage(id)) as UIMessage | null,
      updateMessage: (message) => handle.updateMessage(message),
    };
  }

  /**
   * Session 句柄只在 session 首次打开时交出（`configureSession`）：休眠唤醒后还没人碰过这个 session 就借一次 O(1) 的
   * `branches` 读把它打开（不用 `messages()`，那是全量读）。
   */
  private async sessionHandle(session: string, anyMessageId: string): Promise<SessionHandle> {
    if (!this.sessionHandles.has(session))
      await this.harness.session(session).branches(anyMessageId);
    const handle = this.sessionHandles.get(session);
    if (handle === undefined) throw new Error("think session handle unavailable");
    return handle;
  }

  /**
   * 线程版本号的 Think 来源（FINDINGS Q2）：每次落盘（append / 原地更新，含在途轮次的每一步）bump 那条消息；reset /
   * transcript（只在删 bot 时出现）记重置点。observe 回调里抛错会打断 harness 的事件分发，只留痕不抛。
   */
  private trackThreadVersion(session: string, event: ThinkSessionEvent): void {
    if (event.type !== "message" && event.type !== "reset" && event.type !== "transcript") return;
    try {
      const db = this.deps.db();
      const bot = db.bots.getBySession(session);
      if (bot === null) return;
      if (event.type === "message") db.threadVersions.bump(bot.botId, [event.message.id], "think");
      else db.threadVersions.markReset(bot.botId);
    } catch {
      console.error(JSON.stringify({ event: "thread_version_bump_failed" }));
    }
  }

  /** 把在途回复的文字转给 `turnStream`（只认 assistant 文字；reasoning / tool 不进草稿）。 */
  private forwardTurnStream(event: ThinkSessionEvent): void {
    const listener = this.deps.turnStream;
    if (listener === undefined) return;
    try {
      if (event.type === "chunk" && event.chunk.type === "text-delta") {
        listener(event.operationId, { kind: "delta", text: event.chunk.delta });
      } else if (
        event.type === "message" &&
        event.operationId !== undefined &&
        event.message.role === "assistant"
      ) {
        listener(event.operationId, {
          kind: "persisted",
          text: event.message.parts
            .flatMap((part) => (part.type === "text" ? [part.text] : []))
            .join(""),
        });
      }
    } catch {
      console.error(JSON.stringify({ event: "turn_stream_failed" }));
    }
  }

  /**
   * 删 bot 前：取消在跑的、硬删线程（Think 的 `reset` = 撤销全部 operation + 删光 transcript），再删它的 R2 归档（ADR-0242 不变量 7 /
   * ADR-0328 §3，删除失败记待办由节拍重试）；归档状态与位置索引随 `bots` 外键级联删。
   */
  async destroyThread(bot: Bot): Promise<void> {
    await this.harness.session(bot.sessionName).reset();
    await this.coldArchive.destroy(bot);
  }

  /**
   * 存储越过硬上限后的强制压缩搬家（ADR-0328 §4）：每个 bot 按尾部预算 0 同步压缩一次——切点规则只留最近一整轮与在跑 Run 的行，
   * 其余可搬的热尾全部搬去 R2。摘要失败照常降级搬家；模型接入不可用（`rejected`）时压缩编排不搬，靠所有者删 bot / 文件腾空间。
   * 逐个 bot 串行，失败只留痕。
   */
  async forceCompaction(): Promise<void> {
    for (const bot of this.deps.db().bots.list()) {
      const outcome = await this.compaction.compactNow(bot, { tailTokens: 0 });
      console.warn(
        JSON.stringify({
          event: "owner_storage_forced_compaction",
          status: outcome.status,
          user_id: this.deps.ownerId(),
        }),
      );
    }
  }

  /** 聊天用的 provider：最近一次 user 来源 Run 的 provider（anchor 也只由它校准），没有就退到 anchor 记下的。 */
  private chatProvider(bot: Bot, anchor: { readonly provider: string } | null): string {
    return (
      this.deps
        .db()
        .runs.listByBot(bot.botId, RECENT_RUNS_FOR_CHAT_PROVIDER)
        .find((run) => run.source === "user")?.provider ??
      anchor?.provider ??
      ""
    );
  }

  /** 后台压缩待办的续跑（scheduler 回调，DO 被驱逐后）：摘要已出就搬（没有 Run 在跑时），还没出就按记下的切点重新生成。 */
  async resumeCompaction(botId: string): Promise<void> {
    const bot = this.deps.db().bots.get(botId);
    if (bot === null) return;
    await this.compaction.resume(bot);
  }

  /**
   * 聊天 Run 首调前（ADR-0242 §6 / §7）：后台已出的摘要先搬；然后按这次的投影算有效上下文，到硬上限或有溢出标记就同步压缩。
   * 额度 ≤ 0 / 熔断 / key 失效时编排不发摘要也不搬（Run 本身在前面已被拒）。压缩失败不挡这次调用。
   */
  private async compactBeforeFirstCall(
    bot: Bot,
    context: ThinkTurnContext,
    resolved: AccessModel,
  ): Promise<void> {
    const db = this.deps.db();
    await this.compaction.commitPrepared(bot, { allowRunning: true });
    const thresholds = contextThresholdsFor(
      await this.deps.contextThresholds(),
      resolved.mode,
      resolved.provider,
    );
    const visible = this.ctx.visibleMessages(bot, context.messages);
    const projection = this.projector.projection(
      bot,
      context.messages,
      visible,
      db.compactions.latest(bot.botId),
      { continuation: context.continuation },
    );
    const effective = effectiveContextTokens({
      anchor: db.contextBudget.anchor(bot.botId),
      estimateNow: estimateThreadTokens(projection.messages),
      provider: resolved.provider,
    });
    const overflow = db.contextBudget.overflowMarkedAt(bot.botId) !== null;
    if (effective < thresholds.hardTokens && !overflow) return;
    await this.compaction.compactNow(bot, { tailTokens: thresholds.tailTokens });
  }

  /**
   * Run 收尾后（ADR-0242 §6 / §7，两种来源都判）：已出的摘要现在没有 Run 在跑就搬（onTurnEnd 里搬家）；被驱逐打断的待办接着做；
   * 否则按聊天视图的实际投影算有效上下文，到软阈值（或有溢出标记）就后台压缩，不等结果。
   */
  private async afterTurnCompaction(bot: Bot): Promise<void> {
    const db = this.deps.db();
    if (this.compaction.busy(bot.botId)) return;
    const job = db.compactions.job(bot.botId);
    if (job !== null) {
      void this.compaction.resume(bot);
      return;
    }
    const original = await this.harness.session(bot.sessionName).messages();
    const visible = this.ctx.visibleMessages(bot, original);
    const projection = this.projector.projection(
      bot,
      original,
      visible,
      db.compactions.latest(bot.botId),
      {
        continuation: false,
      },
    );
    const anchor = db.contextBudget.anchor(bot.botId);
    const provider = this.chatProvider(bot, anchor);
    const thresholds = contextThresholdsFor(
      await this.deps.contextThresholds(),
      this.deps.modelAccess().mode(),
      provider,
    );
    const effective = effectiveContextTokens({
      anchor,
      estimateNow: estimateThreadTokens(projection.messages),
      provider,
    });
    const overflow = db.contextBudget.overflowMarkedAt(bot.botId) !== null;
    if (effective < thresholds.softTokens && !overflow) return;
    void this.compaction.startBackground(bot, {
      tailTokens: thresholds.tailTokens,
      // 溢出标记：Think 的 context-overflow 分支不走（classifyError 恒 fail），由这里触发归档，不受「腾出不足 8K」限制
      minFreedTokens: overflow ? 0 : SOFT_COMPACTION_MIN_FREED_TOKENS,
    });
  }

  /** 归档里 `afterMessageId`（不含）之后的全部行，根 → 叶；null = 整个归档（压缩降级欠账用，ADR-0242 §5）。 */
  private archivedAfter(bot: Bot, afterMessageId: string | null): Promise<UIMessage[]> {
    return this.coldArchive.after(bot, afterMessageId);
  }

  private hooks(): ThinkHarnessHooks {
    return {
      beforeTurn: (context) => this.beforeTurn(context),
      onError: (error, context) => {
        if (error instanceof ModelCallError) {
          this.ctx.lastModelError.set(
            operationKeyOf(context.session, context.operationId),
            error.code,
          );
          if (error.contextOverflow) this.settlement.recordContextOverflow(context.session);
        }
      },
      // 上下文溢出也回 fail（不进 Think 的 context-overflow 分支，那里调的是 `handle.compact()`）：onError 记溢出标记，这次 Run 的
      // onTurnEnd 触发归档，下一次 Run 首调前仍未压缩就强制同步压缩（ADR-0242 §6）。
      classifyError: (error) =>
        error instanceof ModelCallError && error.retryable ? "retry" : "fail",
      // tool 钩子链（ADR-0327 §6）：放行闸 → 执行（输出钩子在 `execute` 里）→ 落盘；被闸短路的不落盘。
      beforeToolCall: (context) => this.chain.before(this.toolCallOf(context)),
      afterToolCall: (context) =>
        this.chain.after(
          this.toolCallOf(context),
          context.ok
            ? { ok: true, output: context.output }
            : { ok: false, error: context.errorText },
        ),
      onTurnEnd: async (context: ThinkTurnEndContext) => {
        const bot = this.deps.db().bots.getBySession(context.session);
        // 取消 / 失败时 result 不带 messageId，但保留下来的半截回复在 `message` 上：运行详情要挂到它下面。
        if (bot === null) return;
        this.settlement.settle(bot, context, context.message?.id, context.message);
        this.settlement.recordAnnouncementWithoutAction(bot, context);
        this.settlement.recordReply(bot, context);
        this.settlement.indexRun(bot, context);
        try {
          await this.afterTurnCompaction(bot);
        } catch (error) {
          // 压缩不影响 Run：留痕告警（运营日志只有事件名与 user_id）
          console.error(
            JSON.stringify({
              event: "compaction_trigger_failed",
              reason: error instanceof Error ? error.name : "unknown",
              user_id: this.deps.ownerId(),
            }),
          );
        }
      },
    };
  }

  private async beforeTurn(context: ThinkTurnContext) {
    const db = this.deps.db();
    const bot = db.bots.getBySession(context.session);
    if (bot === null) throw new Error("bot no longer exists");
    const existing = db.runs.findByOperation(bot.botId, context.operationId);
    // 用户发起的一轮首次调模型：这条用户消息刚落进线程，刷新列表摘要。
    if (existing === null) {
      const asked = context.messages.findLast((message) => message.role === "user");
      if (asked !== undefined) {
        db.bots.recordMessage(bot.botId, {
          role: "user",
          preview: messagePreview(textsOf(asked)),
          seen: false,
        });
      }
    }
    const resolution = await this.deps
      .modelAccess()
      .resolve(
        this.deps.ownerId(),
        existing?.modelSlot ?? "chat",
        hostedPurposeOf(existing?.source ?? "user"),
        bot.botId,
        botNeedsNoTraining(db, bot.botId),
      );
    if (!resolution.ok) {
      // 托管额度在 Run 中途用完：下一次模型调用前停下，已流出的回答保留，Run 记 `allowance_exhausted`（ADR-0239 §4）。
      // 其余（凭证在两次模型调用之间被删）：这轮停下，Run 记 internal。
      if (resolution.rejection.reason === "allowance_exhausted") {
        this.ctx.allowanceExhaustedOperations.add(
          operationKeyOf(context.session, context.operationId),
        );
      }
      throw new RunRejectedError(resolution.rejection.reason);
    }
    const resolved = resolution.model;
    // 这次调用的候选都是不训练的模型吗（ADR-0299 §5）：不是时 `no_training` connector 的 tool 不进 tool 集、上下文里的不可训练内容换占位。
    const noTrainingModel = resolved.candidates.every((candidate) =>
      isNoTrainingProvider(candidate.provider),
    );
    const taintKey = operationKeyOf(context.session, context.operationId);
    const run =
      existing ??
      startUserRun(db, bot, context.operationId, {
        slot: resolved.slot,
        access: resolved.mode,
        provider: resolved.provider,
        modelId: resolved.modelId,
        firstMessageId: latestUserMessageId(context),
      });
    this.ctx.runNoTrainingModel.set(run.runId, noTrainingModel);
    // 所有者 `/` 点名（SIGLA-2483，ADR-0307 §4.4）：触发消息上钉住的版本进本 Run 的已加载 skill 版本集合（驱动 Used skills 行与在场 skill），
    // 并记线程副本索引（mention）。不经 `read_skill`，不耗次数与 tool 预算；`addLoadedSkills` 按（skillId, version）去重，重入幂等。
    if (run.source === "user") this.ctx.recordSkillMentions(bot, context, run);
    // 硬上限（ADR-0242 §6 / §7）：聊天 Run 首调前判，到了就同步压缩（摘要在生成就等它）；后台已出的摘要也在这时搬。当前 Run 已建行，
    // 切点不会越过它。`_callModel` 先读路径再调 hook，所以搬走的行还在 `context.messages` 里，下面按归档过滤。
    if (run.source === "user" && run.contextStartTokens === null) {
      await this.compactBeforeFirstCall(bot, context, resolved);
    }
    const messages = this.ctx.visibleMessages(bot, context.messages);
    const messageIds = messages.map((message) => message.id);
    const archived = db.threadArchive.get(bot.botId);
    const summary = db.compactions.latest(bot.botId);
    // 端点来源（ADR-0241 §5、ADR-0242 §14）：这次调用看得到端点 Run 的回复，或前置的摘要来自端点（没有压缩记录时归档状态接住搬走的行）
    // → 落 Run 的持久端点来源位，本 Run 的写意图带 `custom_endpoint` 人审。不传递：端点自己的产出离开上下文就恢复。端点 Run 建行时已为真。
    // Routine 来源走窄视图（ADR-0242 §11）：模型只看到摘要与账本、台账块、用户原话、同 Routine 最近产出和本 Run 自己的行。
    const routineView =
      run.source === "routine"
        ? await this.projector.routineProjection(bot, run, messages, summary, {
            continuation: context.continuation,
            noTrainingModel,
          })
        : null;
    // 开关（KV `features.routineIsolation`，缺省关）：关着时 Routine 的两个位照旧按整段聊天上下文判——聊天读过网页，Routine 照样降级、
    // 写意图人审；开了只按窄视图里实际有的内容判。窄视图自己的判定两种情况都并进来（上次产出可能在归档里，聊天上下文判不到）。
    const chatContextCounts = routineView === null || !(await this.deps.routineIsolation());
    const chatContextCustom = () =>
      (summary === null ? archived?.customOrigin === true : summary.modelOrigin === "custom") ||
      contextHasCustomOutput(messageIds, db.runs.listCustomOriginMessageIds(bot.botId, messageIds));
    if (
      !run.customContext &&
      (routineView?.customContext === true || (chatContextCounts && chatContextCustom()))
    ) {
      db.runs.markCustomContext(run.runId);
    }
    // 污染跟模型上下文走（ADR-0220 §4、ADR-0242 §10）：这次调用看得到的 transcript 里还有 untrusted 包装，或含污染 Run 的产出（传递），
    // 或前置的摘要污染（摘要继承被压缩内容的污染；没有压缩记录时归档状态接住搬走的行）→ 这些来源并入 Run 的持久来源集合（ADR-0292 §1），
    // 本 Run 的写意图一律人审、确认卡列出它们。已污染的 Run 照样并：后读进来的出处也要上卡。模型调用前落盘，Run 中途被驱逐后醒来照样读得到。
    // 审批回执只有意图 / 结果，不带第三方文本，不用并进来判。
    db.runs.addTaintSources(
      run.runId,
      turnTaintSources({
        // 点名的不可信 skill 版本（ADR-0307 §5.1，SIGLA-2486）：正文每次投影都挂回各自的 user 消息（历史消息也一样），在上下文里就污染
        mentioned: run.source === "routine" ? [] : this.ctx.mentionTaint(messages),
        routineView: routineView?.taintSources ?? [],
        chatContext: chatContextCounts
          ? {
              summary,
              archived: archived?.taintSources ?? [],
              messages,
              sourcesByOutputMessageId: db.runs.listTaintSourcesByOutputMessageIds(
                bot.botId,
                messageIds,
              ),
            }
          : null,
      }),
    );
    // 可见集由事实表推导（ADR-0221 §4）：connector tool 只挂该 bot 连接授予级别以内的（ADR-0290 §3，Routine 同集不扩）；routine
    // 来源不挂只给 user 的 propose 类（PRD 65）；非活跃期间检索 tool 不挂
    // （模型看不见），执行侧另有一道闸（`executeWebTool`），不耗配额。延迟加载（ADR-0294 §1）：deferred 恒只放已加载的，可加载
    // 的延迟集非空时 `tool_search` 出现；已加载集逐 step 现读，加载下一 step 即生效。
    // skill 目录（ADR-0307 §4.1）：Run 开始时快照、中途不变；Routine Run 与聊天同权挂目录（ADR-0370），`read_skill` 只在目录非空时可见。
    let skillCatalog = this.ctx.operationSkillCatalogs.get(taintKey);
    if (skillCatalog === undefined) {
      skillCatalog = this.deps.skills().catalog(bot.botId);
      this.ctx.operationSkillCatalogs.set(taintKey, skillCatalog);
    }
    const toolScope = {
      source: run.source,
      searchAllowed: await this.deps.searchAllowed(),
      connectorGrants: botConnectorGrants(db, bot.botId, {
        noTrainingModel,
        closed: await this.deps.closedConnectors(),
      }),
      enabledGates: this.ctx.enabledGates(run, {
        skillsAvailable: skillCatalog.length > 0,
      }),
    };
    const loaded = new Set(db.loadedTools.list(bot.botId));
    // 自加 MCP 加载即污染（ADR-0293 §5）：已加载集里还有它的定义（server 写的 description）就在上下文里，这个线程之后的 Run 都带这个来源。
    const loadedMcp = loadedMcpTaintSources(
      [...loaded].map((name) => {
        const registration = this.deps.toolRegistry().registration(name);
        return {
          name,
          ownerServerId:
            registration !== undefined &&
            "source" in registration &&
            registration.source === "owner"
              ? registration.id
              : null,
        };
      }),
    );
    if (loadedMcp.length > 0) db.runs.addTaintSources(run.runId, loadedMcp);
    let runStartLoaded = this.ctx.operationLoadedSnapshots.get(taintKey);
    if (runStartLoaded === undefined) {
      runStartLoaded = loaded;
      this.ctx.operationLoadedSnapshots.set(taintKey, loaded);
    }
    // 传输（ADR-0294 §7）：harness 拿各传输的并集，每个候选按自己的协议裁剪（Anthropic 原生延迟，其余 `activeTools`）。
    const exposure = planToolExposure({
      visible: this.deps.toolRegistry().visibleTools({ ...toolScope, loaded }),
      loadable: this.deps.toolRegistry().loadableToolNames(toolScope),
      loaded,
      runStartLoaded,
    });
    // 模型投影（ADR-0242 §2）：热尾（已滤掉搬走的行）→ 前置摘要与账本、审批回执；什么都没变就用 Think 的默认转换。
    const baseProjection =
      routineView ??
      this.projector.projection(bot, context.messages, messages, summary, {
        continuation: context.continuation,
        noTrainingModel,
      });
    // 不可训练内容不进云电脑（ADR-0300 §4）：按投影前的上下文判，模型换没换成不训练的都一样。
    this.ctx.operationNoTrainingContext.set(
      taintKey,
      this.ctx.noTrainingConnectorInContext(bot, baseProjection.messages),
    );
    // 投影兜底（ADR-0299 §5 第 3 条）：模型不是不训练的模型时，不可训练内容换占位——所有者中途换成 DeepSeek，旧日程也不会送过去。
    const projection = noTrainingModel
      ? baseProjection
      : this.projector.withholdNoTraining(bot, baseProjection);
    // 上下文预算（ADR-0242 §6）：对这次实际要发的线程投影做 CJK 估算，换成有效上下文（anchor + 差值，真实 token 口径；Run 内每次调用的
    // 回报都覆盖写 anchor，所以 Run 里涨出来的部分也按真实 token 计）。Run 首调的有效上下文落盘作单 Run 增量预算的起点；这次调用拿到
    // 回报时，user 来源 Run 的回报连同这里的估算覆盖写 anchor（调用失败没有回报，不更新）。
    const estimate = estimateThreadTokens(projection.messages);
    const contextTokens = effectiveContextTokens({
      anchor: db.contextBudget.anchor(bot.botId),
      estimateNow: estimate,
      provider: resolved.provider,
    });
    if (run.contextStartTokens === null) db.runs.setContextStartTokens(run.runId, contextTokens);
    // 本 step 的放行条件（ADR-0294 §5 / §7、ADR-0242 §6）：可执行集、单独计次 tool 的上限（KV 现读）、这次调用的有效上下文。
    this.ctx.gate.beginStep(taintKey, {
      callable: exposure.callable,
      limits: {
        [TOOL_SEARCH_NAME]: await this.deps.toolSearchPerRun(),
        [READ_SKILL_TOOL]: await this.deps.readSkillPerRun(),
      },
      contextTokens,
    });
    // 单 Run 增量预算用完（ADR-0242 §6，SIGLA-2006 收尾裁决）：之后的调用不给 tool，模型只能用已有数据作答，
    // 「硬上限 + 48K + 8K + 8K」严格成立（超预算后 beforeToolCall 也照样拒）。
    const incrementSpent =
      run.contextStartTokens !== null &&
      contextTokens - run.contextStartTokens >= RUN_CONTEXT_INCREMENT_BUDGET;
    return {
      ...(skillCatalog.length === 0 ? {} : { system: this.systemFor(bot, skillCatalog) }),
      activeTools: exposureActiveTools(exposure),
      ...(projection.changed
        ? {
            messages: await convertToModelMessages(projection.messages, {
              tools: this.toolSet.tools(context.session),
              ignoreIncompleteToolCalls: true,
            }),
          }
        : {}),
      ...(incrementSpent ? { toolChoice: "none" as const } : {}),
      maxOutputTokens: MODEL_MAX_OUTPUT_TOKENS,
      // 有序候选各包各的用量中间件（价格按各自的模型算），再串成故障切换（ADR-0239 §2）：接下调用的候选记到 Run 上。
      model: failoverLanguageModel(
        resolved.candidates.map((candidate) => ({
          model: meteredLanguageModel(
            toolTransportModel(
              candidate.languageModel,
              toolTransportOf(
                candidate.provider === "custom" ? null : providerCatalog(candidate.provider),
              ),
              exposure,
            ),
            {
              source: candidate,
              onUsage: (delta) => {
                db.runs.addUsage(run.runId, delta);
                candidate.charge(delta.costEstimateUsd);
                // anchor 只用 user 来源 Run 校准（Routine 走自己的视图，回报不代表聊天投影），记实际回报的候选；没回报输入量的不算回报。
                if (run.source === "user" && delta.inputTokens > 0) {
                  db.contextBudget.recordAnchor(bot.botId, run.runId, {
                    promptTokens: delta.inputTokens,
                    estimateTokens: estimate,
                    provider: candidate.provider,
                    modelId: candidate.modelId,
                  });
                }
              },
              classifyError: (error) => candidate.recordError(error),
            },
          ),
          onServe: () => db.runs.setServedModel(run.runId, candidate.provider, candidate.modelId),
        })),
      ),
    };
  }
}

/** 用户发起的一轮（聊天）在首次模型调用时补建 Run。 */
function startUserRun(
  db: OwnerStores,
  bot: Bot,
  operationId: string,
  model: {
    readonly slot: ModelSlot;
    readonly access: AccessModel["mode"];
    readonly provider: ModelProvider;
    readonly modelId: string;
    readonly firstMessageId: string | null;
  },
): Run {
  return db.runs.start({
    botId: bot.botId,
    operationId,
    source: "user",
    routineId: null,
    modelSlot: model.slot,
    modelAccess: model.access,
    provider: model.provider,
    modelId: model.modelId,
    hits: null,
    firstMessageId: model.firstMessageId,
  });
}

/**
 * 冷归档搬家被拒的原因：切点不合法、没给切点时最近一整轮之前没有可切的（`nothing_to_cut`）、热尾路径读不全（SDK `MAX_PATH_DEPTH`
 * 截断），或要求空闲时有 Run 在跑。
 */
export type ArchiveRejectReason =
  ArchiveCutRejection | "nothing_to_cut" | "hot_path_truncated" | "run_in_progress";

/** 进搬家事务后复核切点没过（读行与写 R2 之间有 Run 插进来）：按拒绝回，不算失败。 */
class ArchiveRejected extends Error {
  readonly reason: ArchiveRejectReason;

  constructor(reason: ArchiveRejectReason) {
    super(reason);
    this.name = "ArchiveRejected";
    this.reason = reason;
  }
}

/** `archiveThread` 的结果；`move_failed` = 事务回滚，已留痕告警。 */
export type ArchiveThreadOutcome =
  | {
      readonly ok: true;
      readonly moved: number;
      readonly boundaryId: string;
      readonly archiveLeafId: string;
    }
  | { readonly ok: false; readonly reason: ArchiveRejectReason | "move_failed" };

/** 从 `leafId` 往根走至多 `want` 条（`skipSelf` = 不含起点自己）。 */
async function walkOlder(
  handle: SessionHandle,
  leafId: string,
  want: number,
  skipSelf: boolean,
): Promise<UIMessage[]> {
  const out: UIMessage[] = [];
  let skipped = !skipSelf;
  for await (const message of handle.history({ leafId, newestFirst: true })) {
    if (!skipped) {
      skipped = true;
      continue;
    }
    // Session 消息与 UIMessage 同形（Think 的 `asUIMessages` 也只是类型转换）。
    out.push(message as unknown as UIMessage);
    if (out.length >= want) break;
  }
  return out;
}

/** 搬家失败的原因码（落盘 / 指标 / 日志用，不含消息内容）：主键冲突单列，其余归 internal。 */
function archiveFailureReason(error: unknown): ArchiveFailureReason {
  return String(error).includes("UNIQUE constraint failed") ? "duplicate_message_id" : "internal";
}

function mustBot(db: OwnerStores, botId: string): Bot {
  const bot = db.bots.get(botId);
  if (bot === null) throw new Error("unknown bot");
  return bot;
}

function textsOf(message: UIMessage): string[] {
  return message.parts.flatMap((part) => (part.type === "text" ? [part.text] : []));
}

function latestUserMessageId(context: ThinkTurnContext): string | null {
  return context.messages.findLast((message) => message.role === "user")?.id ?? null;
}

/** onTurnEnd 判软阈值时往回找最近一次 user 来源 Run 的窗口（中间夹着的多是 Routine Run）。 */
const RECENT_RUNS_FOR_CHAT_PROVIDER = 20;
