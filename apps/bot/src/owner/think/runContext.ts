import type { ThinkTurnContext } from "agents/harness/think";
import { getToolName, isToolUIPart, type ModelMessage, type UIMessage } from "ai";

import type { GateCall, RunToolGate } from "@sigla/agent-harness";
import type {
  CapabilityGate,
  ModelErrorCode,
  SkillInContext,
  TaintSource,
  WebToolErrorCode,
} from "@sigla/agent-tooling";
import {
  callTaintSource,
  modelContextTaintSources,
  THREAD_SEARCH_TOOL,
  writeIntentTaintSources,
  type Bot,
  type Run,
} from "@sigla/bot/server";
import { contentProvenanceOf, stringsIn, type ContentProvenance } from "@sigla/connectors/server";
import { COMPUTER_GATE, DESKTOP_GATE } from "@sigla/execution-target/server";
import {
  projectedReadSkillRefs,
  SKILL_WRITES_GATE,
  skillRefsOfMetadata,
  SKILLS_AVAILABLE_GATE,
  skillsInContextOf,
  type SkillCatalogEntry,
} from "@sigla/skills/server";

import {
  botNeedsNoTraining,
  isNoTrainingTool,
  noTrainingConnectorIn,
  noTrainingToolsByConnector,
  readNoTrainingContent,
} from "../botConnections";
import type { ColdArchive } from "../coldArchive";
import type { ThreadIndexer } from "../threadIndex";
import type { SessionHandle, ThinkRuntimeDeps, ToolErrorCode } from "./deps";

/** 按 Run 记 tool 结果文本：至多留几个 Run、每个 Run 至多几段（见 `RunContext.runToolTexts`）。 */
const RUN_TOOL_TEXT_RUNS = 16;
const RUN_TOOL_TEXT_MAX = 2_000;

/** 闸与钩子链里的一次 tool 调用：Think 在放行与收尾时给的全部。 */
export interface ThinkToolCall extends GateCall {
  readonly session: string;
  readonly operationId: string;
}

/** 放行登记上的注记：执行途中量到的 HL 权重、写下的错误码，落盘钩子读。 */
export interface ToolCallNotes {
  hlWeight: number;
  errorCode: ToolErrorCode | null;
}

export type ThinkToolGate = RunToolGate<ThinkToolCall, ToolCallNotes>;

/** 网页类 tool 执行完留给落盘钩子的元数据。 */
export interface WebCallMeta {
  readonly errorCode: WebToolErrorCode | null;
  /** 调了供应商（耗一次检索配额，`runs.search_count` +1）。 */
  readonly searched: boolean;
  /** 返回了 untrusted 网页内容（Run 打 `readUntrusted`）。 */
  readonly untrusted: boolean;
  readonly sourceUrls: readonly string[];
}

/** 一次执行端 / venue 读 / 线程回读等 tool 调用留给落盘钩子的元数据：结构化失败码 + 结果带进的污染来源。 */
export interface CallMeta {
  readonly errorCode: string | null;
  readonly taintSources: readonly TaintSource[];
}

export interface RunContextDeps {
  readonly deps: ThinkRuntimeDeps;
  readonly gate: ThinkToolGate;
  readonly coldArchive: ColdArchive;
  readonly threadIndex: ThreadIndexer;
  /** 该 bot 热尾的全量消息（Think `session.messages()`）。 */
  readonly hotMessages: (bot: Bot) => Promise<UIMessage[]>;
  readonly sessions: { handle(session: string, anyMessageId: string): Promise<SessionHandle> };
}

/** operation 键：session + operation id（Think 的一轮）。 */
export function operationKeyOf(session: string, operationId: string): string {
  return `${session}\u0000${operationId}`;
}

/**
 * Think adapter 各模块共享的 Run 上下文（ADR-0327 §6）：本实例内存里的按 Run / operation 记账，以及「这次调用属于哪个 Run、带着哪些
 * 污染与在场 skill、能不能进云电脑」这类只读判定。执行器、投影、收尾都经它读写，互不直接引用。
 */
export class RunContext {
  readonly deps: ThinkRuntimeDeps;
  readonly gate: ThinkToolGate;
  readonly coldArchive: ColdArchive;
  readonly threadIndex: ThreadIndexer;
  readonly hotMessages: (bot: Bot) => Promise<UIMessage[]>;
  private readonly sessions: RunContextDeps["sessions"];
  /** 最近一次可重试的模型错误（按 operation 键）；只为「恢复预算耗尽」时给出准确原因，丢了退回 timeout。 */
  readonly lastModelError = new Map<string, ModelErrorCode>();
  /** 在 beforeTurn 因托管额度用完停下的 operation（键同上）：收尾记 `allowance_exhausted`。 */
  readonly allowanceExhaustedOperations = new Set<string>();
  /**
   * 本 Run 已执行的 tool 结果里的文本（按 runId，SIGLA-2395）：对外写惰性内容检查的「原样出现过」依据。Think 交给 tool 的 `messages`
   * 只有这一轮之前的线程，不含同一 Run 前几步的 tool 结果，故在这里按 Run 记。只在内存：DO 驱逐后丢失 = 找不到出处 = 转人审
   *（fail-closed）。至多留最近 {@link RUN_TOOL_TEXT_RUNS} 个 Run、每个至多 {@link RUN_TOOL_TEXT_MAX} 段。
   */
  readonly runToolTexts = new Map<string, string[]>();
  /**
   * 本 Run 点名带来的 skill id / `read_skill` 读到的 skill id（SIGLA-2483）：Run 收尾写线程副本索引时，只点名没读过的不记 `read`
   *（点名正文挂在 user 消息上，那条消息的 `mention` 行已记；`read` 指尾消息里 tool part 的副本）。只活在本 DO 实例的内存里，Run 收尾即删；
   * 驱逐后没有记录就退回「已加载的都记 `read`」——多记只让硬删时多找一处，不会漏。
   */
  readonly runMentionedSkills = new Map<string, Set<string>>();
  readonly runReadSkills = new Map<string, Set<string>>();
  /**
   * 本 Run 这次模型调用的候选都是不训练的模型吗（ADR-0299 §5）：`read_skill` 读到不可训练的 skill 版本时据此换占位（ADR-0307 §7.6 不变量 2，
   * SIGLA-2490）。每次模型调用前覆盖写，Run 收尾即删；驱逐后没有记录按「不是」算（fail-closed）。
   */
  readonly runNoTrainingModel = new Map<string, boolean>();
  /**
   * 网页类 tool 执行完的落盘元数据（按 toolCallId）。与放行登记分开：驱逐后 `rerun` 重跑不经过放行闸、没有在跑登记，但污染标记 /
   * 检索计数 / 来源 URL 一样要落到 Run 上。
   */
  readonly webCalls = new Map<string, WebCallMeta>();
  /**
   * venue 读 / 策略脚本 / 执行端 / 线程回读 tool 执行完的落盘元数据（按 toolCallId）：结构化失败码 + 结果带进的污染来源（ADR-0220
   * §2、ADR-0292 §1，落盘钩子据此给 Run 打 `readUntrusted`、并入来源；策略脚本是所有者自己的数据，恒不污染）。与 `webCalls` 同理不挂在在跑登记上
   *（驱逐重跑也要落）。
   */
  readonly venueCalls = new Map<string, CallMeta>();
  /** 调过云电脑、还没收尾的 Run：收尾时通知 `BotComputer` 不再算在用（SIGLA-2199）。驱逐丢了也无妨：那边对在用 Run 有兜底过期。 */
  readonly computerRuns = new Set<string>();
  /** 调过 `desktop__*` 的 Run：收尾时通知电脑（SIGLA-2248）。 */
  readonly desktopRuns = new Set<string>();
  /** 每个 Run 的桌面展示上下文（用户原话摘要 / Routine 名）只算一次；Run 收尾随 `desktopRuns` 清掉。 */
  readonly desktopContexts = new Map<
    string,
    { readonly userIntent?: string; readonly routineName?: string }
  >();
  /**
   * 各 operation 开始时的 skill 目录快照（operation 键，ADR-0307 §4.1）：Run 中途不变；驱逐后下一次 beforeTurn 按当时的库重拍（前缀失效一次）。
   * Routine 来源恒为空（Routine 视图不放目录，§9.3）。
   */
  readonly operationSkillCatalogs = new Map<string, readonly SkillCatalogEntry[]>();
  /**
   * 各 operation 开始时的已加载集（键同上，ADR-0294 §7）：原生延迟传输把它按普通 tool 发，Run 中途新加载的留在延迟段，前缀在 Run 内不变。
   * 驱逐后下一次 beforeTurn 按当时的已加载集重拍（前缀失效一次）。
   */
  readonly operationLoadedSnapshots = new Map<string, ReadonlySet<string>>();
  /**
   * 各 operation 最近一次模型调用的上下文（投影前）里有没有不可训练内容（键同上，ADR-0300 §4）：有 → 内容来自的 connector id。
   * 云电脑写入类调用据此回 `restricted_content`；驱逐后找不到就按 fail-closed 现算（见 `restrictedConnector`）。
   */
  readonly operationNoTrainingContext = new Map<string, string | null>();
  /** 本实例已排过回读索引回填（回调自己续排，不必每个 Run 收尾都重排）。 */
  backfillArmed = false;

  constructor(deps: RunContextDeps) {
    this.deps = deps.deps;
    this.gate = deps.gate;
    this.coldArchive = deps.coldArchive;
    this.threadIndex = deps.threadIndex;
    this.hotMessages = deps.hotMessages;
    this.sessions = deps.sessions;
  }

  /** operation 收尾：清掉它的按 operation 记账，回放行闸记下的「被预算拒过」。 */
  endOperation(key: string): { readonly budgetRejected: boolean } {
    this.operationSkillCatalogs.delete(key);
    this.operationLoadedSnapshots.delete(key);
    this.operationNoTrainingContext.delete(key);
    return this.gate.endOperation(key);
  }

  /** session → bot；bot 已删即抛（tool 执行中途被删）。 */
  botOf(session: string): Bot {
    const bot = this.deps.db().bots.getBySession(session);
    if (bot === null) throw new Error("bot no longer exists");
    return bot;
  }

  /** 这次调用遇到越权（模型臆造的不可见 tool）：错误码记进放行登记。 */
  markError(toolCallId: string, code: ToolErrorCode): void {
    const inFlight = this.gate.inFlight(toolCallId);
    if (inFlight !== undefined) inFlight.notes.errorCode = code;
  }

  /** 这个 Run 读过不可训练内容吗：调过 no_training connector 的 tool，或污染来源里有它（ADR-0299 §5）。 */
  runReadNoTraining(run: Pick<Run, "runId" | "taintSources">): boolean {
    return (
      readNoTrainingContent(run.taintSources) ||
      this.deps
        .db()
        .runs.listToolCalls(run.runId)
        .some((call) => isNoTrainingTool(call.tool))
    );
  }

  /**
   * 这次模型调用的上下文（投影前）里的不可训练内容来自哪个 connector（ADR-0300 §4，判据同 ADR-0299 §5 第 3 条的投影判定）：
   * `no_training` connector 的 tool part，或读过它的 Run 写下的回复（按 Run 的 tool 调用与污染来源判）。没有 → null。
   */
  noTrainingConnectorInContext(bot: Bot, messages: readonly UIMessage[]): string | null {
    for (const message of messages) {
      for (const part of message.parts) {
        if (!isToolUIPart(part)) continue;
        const name = getToolName(part);
        if (isNoTrainingTool(name)) return this.deps.toolRegistry().registrationOf(name) ?? null;
      }
    }
    const db = this.deps.db();
    const ids = messages.map((message) => message.id);
    for (const [connector, tools] of noTrainingToolsByConnector()) {
      if (db.runs.listOutputMessageIdsCallingTools(bot.botId, ids, tools).size > 0)
        return connector;
    }
    for (const sources of db.runs.listTaintSourcesByOutputMessageIds(bot.botId, ids).values()) {
      const connector = noTrainingConnectorIn(sources);
      if (connector !== null) return connector;
    }
    return null;
  }

  /**
   * 这次云电脑写入类调用要不要拒（ADR-0300 §4）：本 Run 自己读过不可训练内容（前几步的结果不在 Think 交来的 messages 里），或这次模型
   * 调用的上下文里有。找不到这次调用的上下文判定（DO 驱逐后重跑）→ 所有者授予过 `no_training` connector 就拒（fail-closed）。
   */
  restrictedConnector(bot: Bot, run: Run, toolCallId: string): string | null {
    const own =
      noTrainingConnectorIn(run.taintSources) ??
      this.deps
        .db()
        .runs.listToolCalls(run.runId)
        .map((call) =>
          isNoTrainingTool(call.tool)
            ? this.deps.toolRegistry().registrationOf(call.tool)
            : undefined,
        )
        .find((connector) => connector !== undefined) ??
      null;
    if (own !== null) return own;
    const operationKey = this.gate.inFlight(toolCallId)?.operationKey;
    const known =
      operationKey === undefined ? undefined : this.operationNoTrainingContext.get(operationKey);
    if (known !== undefined) return known;
    return botNeedsNoTraining(this.deps.db(), bot.botId)
      ? ([...noTrainingToolsByConnector().keys()][0] ?? null)
      : null;
  }

  /** 模型投影要用的热尾：滤掉已搬进归档的行（硬上限搬家当次，`context.messages` 是搬家前读的）。没归档过不查。 */
  visibleMessages(bot: Bot, messages: readonly UIMessage[]): UIMessage[] {
    if (this.deps.db().threadArchive.get(bot.botId)?.leafId == null) return [...messages];
    const archived = this.coldArchive.archivedAmong(
      bot,
      messages.map((message) => message.id),
    );
    return archived.size === 0 ? [...messages] : messages.filter((m) => !archived.has(m.id));
  }

  /**
   * 本 Run 开着的能力门（ADR-0327 §3，组合根按权益与设置算）：云电脑看权益 `bot.computer`；桌面节点 Routine 只认它绑定的那一台
   *（绑定了 X ∧ X 开着开关，SIGLA-2259），其余来源看有没有一台电脑开着开关；skill 目录门由调用方按本 Run 的目录 / 预载给；自写门
   * 看所有者「允许 bot 写 skill」（ADR-0307 §8，来源仍由事实表收窄）。没有 Run（已结束）时桌面门按非 Routine 判。
   */
  enabledGates(
    run: Run | null,
    options: { readonly skillsAvailable: boolean },
  ): ReadonlySet<CapabilityGate> {
    const desktop =
      run?.source === "routine"
        ? this.routineDesktopBinding(run) !== null
        : this.deps.desktopAllowed();
    return new Set<CapabilityGate>([
      ...(this.deps.computerAllowed() ? [COMPUTER_GATE] : []),
      ...(desktop ? [DESKTOP_GATE] : []),
      ...(options.skillsAvailable ? [SKILLS_AVAILABLE_GATE] : []),
      ...(this.deps.skills().botWritesEnabled() ? [SKILL_WRITES_GATE] : []),
    ]);
  }

  /** 调用即污染的执行端 tool 这次调用记的来源（事实表 `taintSource: { kind }`，ADR-0292 §1）。 */
  callTaint(name: string): TaintSource {
    const source = callTaintSource(this.deps.toolRegistry().mustContract(name));
    if (source === null) throw new Error(`${name} does not taint on call`);
    return source;
  }

  /** 不占每 Run tool 预算、各自单独计次的 tool（事实表 `budgetExempt`：`tool_search` ADR-0294 §5、`read_skill` ADR-0307 §4.2）。 */
  budgetExempt(name: string): boolean {
    return this.deps.toolRegistry().contract(name)?.facts.budgetExempt === true;
  }

  /**
   * Routine 来源绑定的那一台（SIGLA-2259，规格 §6，ADR-0267 §2 / ADR-0274 §9）：绑定了一台 ∧ 那台存在且开着「允许 Bot 使用
   * 这台电脑」→ 返回 `nodeId`；否则 null（`desktop` 包对这条 Routine 消失）。绑定的电脑被移除时字段保留原 id，这里自然判 false。
   * 非 Routine 来源恒 null——调用方按「有没有一台电脑开着开关」判。
   */
  routineDesktopBinding(run: Run): string | null {
    if (run.source !== "routine" || run.routineId === null) return null;
    // webhook 触发的 Routine 不能绑电脑（ADR-0305 §9）：来件唤起的 Run、以及触发器已是 webhook 的 Routine 一律拿不到 `desktop__*`
    //（写入时已清绑定，这里是执行期兜底）。
    if (run.delivery !== null) return null;
    const routine = this.deps.db().routines.get(run.routineId);
    if (routine?.trigger.type === "webhook") return null;
    const nodeId = routine?.desktopNodeId ?? null;
    if (nodeId === null) return null;
    return this.deps.desktopNodes().some((node) => node.nodeId === nodeId && node.enabled)
      ? nodeId
      : null;
  }

  /**
   * 写意图快照的在场 skill（ADR-0307 §6.3）：本 Run 的已加载 skill 版本集合（含已被清理水位清掉正文的）∪ 本 Run 触发消息上点名的版本 ∪ 从
   * 更早 Run 带进本次投影、尚未清理或压缩的 `read_skill` 结果。只由 harness 从 Run 记录与线程投影算，写 tool 的入参碰不到它。Routine 视图不带
   * 此前 Run 的 tool 输出（ADR-0242 §11），只取 Run 侧集合与触发消息。找不到 Run 时退回按热尾全量扫读取结果。版本信任与来源种类按版本表解析；
   * 版本已不存在（硬删 / 裁剪，线程副本已换占位）的不列。
   */
  async contextSkillsInContext(bot: Bot, run: Run | null): Promise<readonly SkillInContext[]> {
    const skills = this.deps.skills();
    const messages = this.visibleMessages(bot, await this.hotMessages(bot));
    if (run === null) {
      return skillsInContextOf({
        runLoaded: [],
        trigger: [],
        projectedReads: skills.mentionLoaded(projectedReadSkillRefs(messages)),
      });
    }
    const start =
      run.firstMessageId === null
        ? -1
        : messages.findIndex((message) => message.id === run.firstMessageId);
    const trigger = start === -1 ? null : messages[start]!;
    const earlier = run.source === "routine" || start === -1 ? [] : messages.slice(0, start);
    return skillsInContextOf({
      runLoaded: run.loadedSkills,
      trigger:
        trigger === null || trigger.role !== "user"
          ? []
          : skills.mentionLoaded(skillRefsOfMetadata(trigger.metadata)),
      projectedReads: skills.mentionLoaded(projectedReadSkillRefs(earlier)),
    });
  }

  /** 本次调用可见的 user 消息上点名的不可信 skill 版本带来的污染来源（加载即污染）。 */
  mentionTaint(messages: readonly UIMessage[]): TaintSource[] {
    const refs = messages.flatMap((message) =>
      message.role === "user" ? skillRefsOfMetadata(message.metadata) : [],
    );
    return refs.length === 0 ? [] : this.deps.skills().mentionTaint(refs);
  }

  /** 触发消息上点名的 skill 版本：并入 Run 的已加载集合、刷新 `lastLoadedAt`、写线程副本索引（kind = mention）。 */
  recordSkillMentions(bot: Bot, context: ThinkTurnContext, run: Run): void {
    const message = context.messages.findLast((item) => item.role === "user");
    if (message === undefined) return;
    const refs = skillRefsOfMetadata(message.metadata);
    if (refs.length === 0) return;
    const db = this.deps.db();
    const loaded = this.deps.skills().mentionLoaded(refs);
    if (loaded.length === 0) return;
    db.runs.addLoadedSkills(run.runId, loaded);
    this.runMentionedSkills.set(run.runId, new Set(loaded.map((item) => item.skillId)));
    db.skills.markLoaded(
      loaded.map((item) => item.skillId),
      new Date(),
    );
    db.skills.addThreadRefs(
      loaded.map((item) => ({
        skillId: item.skillId,
        botId: bot.botId,
        messageId: message.id,
        kind: "mention" as const,
      })),
    );
  }

  /**
   * 惰性内容检查认作「来源内容」的 tool（SIGLA-2395）：带第三方内容的读 tool。写 / propose tool 的结果回显模型给的入参、线程回读能取回模型
   * 自己写过的话、执行端（云电脑 / 桌面）能先写后读，都会让模型拼的 URL「原样出现过」，一律不算。
   */
  isProvenanceSource(name: string): boolean {
    const facts = this.deps.toolRegistry().contract(name)?.facts;
    return (
      facts !== undefined &&
      facts.effect === "read" &&
      facts.taintSource &&
      facts.layer !== "execution" &&
      name !== THREAD_SEARCH_TOOL
    );
  }

  /** 记下这次来源 tool 结果里的文本（模型看到的那份，截断后）。 */
  recordToolTexts(session: string, name: string, toolCallId: string, output: unknown): void {
    if (!this.isProvenanceSource(name)) return;
    const bot = this.deps.db().bots.getBySession(session);
    const runId = bot === null ? null : this.currentRunId(bot, toolCallId);
    if (runId === null) return;
    let texts = this.runToolTexts.get(runId);
    if (texts === undefined) {
      texts = [];
      this.runToolTexts.set(runId, texts);
      for (const old of this.runToolTexts.keys()) {
        if (this.runToolTexts.size <= RUN_TOOL_TEXT_RUNS) break;
        this.runToolTexts.delete(old);
      }
    }
    for (const text of stringsIn(output)) {
      if (texts.length >= RUN_TOOL_TEXT_MAX) break;
      texts.push(text);
    }
  }

  /** 惰性内容检查的依据：这一轮的上下文（所有者消息 + 之前轮次的 tool 结果）+ 本 Run 已执行的 tool 结果。 */
  provenanceOf(runId: string | null, messages: readonly ModelMessage[]): ContentProvenance {
    const fromContext = contentProvenanceOf(messages, (name) => this.isProvenanceSource(name));
    const fromRun = runId === null ? [] : (this.runToolTexts.get(runId) ?? []);
    return {
      ownerTexts: fromContext.ownerTexts,
      toolTexts: [...fromContext.toolTexts, ...fromRun],
    };
  }

  /** 这次 tool 调用所属的 Run；驱逐后重跑没有在跑登记：退回该 bot 正在跑的 Run（一个 session 同时只跑一个 operation）。 */
  currentRunId(bot: Bot, toolCallId: string): string | null {
    return (
      this.gate.inFlight(toolCallId)?.runId ??
      this.deps
        .db()
        .runs.listByBot(bot.botId, 1)
        .find((run) => run.status === "running")?.runId ??
      null
    );
  }

  /**
   * 写意图带进审批的污染来源（ADR-0292 §1）：Run 的持久来源集合（beforeTurn 在这次模型调用前已落盘，同 Run 读过的外部内容由
   * afterToolCall 并入）；Run 带端点来源位时并一条 `custom_endpoint`（只上卡，判定仍走端点位，见 `taintsContext`）。找不到 Run 时退回按模型
   * 会看到的上下文判：前置的摘要（ADR-0242 §10.1）+ 热尾。
   */
  async contextTaintSources(bot: Bot, run: Run | null): Promise<readonly TaintSource[]> {
    if (run !== null) {
      return writeIntentTaintSources({
        taintSources: run.taintSources,
        customEndpointProvider: run.customContext
          ? run.modelOrigin === "custom"
            ? run.provider
            : ""
          : null,
      });
    }
    const db = this.deps.db();
    const messages = this.visibleMessages(bot, await this.hotMessages(bot));
    return modelContextTaintSources({
      summary: db.compactions.latest(bot.botId),
      archived: db.threadArchive.get(bot.botId)?.taintSources ?? [],
      messages,
      sourcesByOutputMessageId: db.runs.listTaintSourcesByOutputMessageIds(
        bot.botId,
        messages.map((message) => message.id),
      ),
    });
  }

  /** 按 id 读一条已落盘的消息：先热尾，再归档（Routine 视图取上次产出用）；都没有 → null。 */
  async storedMessage(bot: Bot, messageId: string): Promise<UIMessage | null> {
    const hot = await this.sessions.handle(bot.sessionName, messageId);
    const inHot = await hot.getMessage(messageId);
    if (inHot !== null) return inHot as unknown as UIMessage;
    return this.coldArchive.message(bot, messageId);
  }
}
