import {
  LoadedSkillVersionsSchema,
  mergeLoadedSkills,
  mergeTaintSources,
  modelOriginOfProvider,
  TaintSourcesSchema,
  type LoadedSkillVersion,
  type ModelAccessMode,
  type ModelOrigin,
  type ModelSlot,
  type RunEntry,
  type RunFailureReason,
  type RunSource,
  type RunStatus,
  type TaintSource,
} from "@sigla/agent-tooling";
import { fromFlag, fromJson, isoTime, toFlag, toJson } from "@sigla/do-sqlite";
import { DecimalStringSchema, safeBN } from "@sigla/shared-kernel/server";

import {
  RunDeliveryPayloadSchema,
  RunHitsPayloadSchema,
  ToolSourceUrlsPayloadSchema,
  type RoutineRunPayload,
  type Run,
  type RunToolCall,
} from "../../../domain/entities/run";
import type { RepositoryContext } from "./context";

type RunRow = {
  run_id: string;
  bot_id: string;
  source: RunSource;
  routine_id: string | null;
  status: RunStatus;
  failure_reason: RunFailureReason | null;
  started_at: string;
  finished_at: string | null;
  model_slot: ModelSlot;
  model_access: ModelAccessMode;
  provider: string;
  model_id: string;
  model_origin: ModelOrigin;
  input_tokens: number;
  output_tokens: number;
  cached_tokens: number;
  max_call_input_tokens: number;
  context_start_tokens: number | null;
  cost_estimate_usd: string | null;
  plan_allowance_usd: string | null;
  tool_call_count: number;
  search_count: number;
  read_untrusted: number;
  taint_sources_json: string;
  custom_context: number;
  hits_json: string | null;
  delivery_json: string | null;
  first_message_id: string | null;
  last_message_id: string | null;
  operation_id: string | null;
  loaded_skills_json: string;
  entry: RunEntry;
};

type ToolCallRow = {
  run_id: string;
  seq: number;
  tool: string;
  ok: number;
  error_code: string | null;
  duration_ms: number;
  hl_weight: number;
  source_urls_json: string | null;
};

const RUN_COLUMNS = `run_id, bot_id, source, routine_id, status, failure_reason, started_at, finished_at,
  model_slot, model_access, provider, model_id, model_origin, input_tokens, output_tokens, cached_tokens, max_call_input_tokens,
  context_start_tokens, cost_estimate_usd, plan_allowance_usd, tool_call_count, search_count, read_untrusted, taint_sources_json, custom_context, hits_json, delivery_json, first_message_id, last_message_id, operation_id, loaded_skills_json, entry`;

export interface StartRunInput {
  /** 缺省由服务端生成 UUIDv7；服务端自己提交的 Run（`AgentRuntime.submit`）由调用方给定。 */
  readonly runId?: string;
  readonly botId: string;
  /** 对应的 harness operation（schema v2）；同一 bot 内唯一。缺省 null。 */
  readonly operationId?: string | null;
  readonly source: RunSource;
  /** 所有者从哪个面发起（schema v81，SIG-80）；缺省 `app`，只有 Telegram Channel 来文给 `telegram`。 */
  readonly entry?: RunEntry;
  /** 仅 routine 来源可带（DDL 有 CHECK 兜底）。 */
  readonly routineId: string | null;
  readonly modelSlot: ModelSlot;
  readonly modelAccess: ModelAccessMode;
  readonly provider: string;
  readonly modelId: string;
  readonly hits: readonly RoutineRunPayload[] | null;
  /** 仅 webhook Routine 的来件（缺省 null）。 */
  readonly delivery?: RoutineRunPayload | null;
  readonly firstMessageId: string | null;
}

export interface RunUsageDelta {
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly cachedTokens: number;
  /** 十进制字符串；null = 这次模型调用估不出价（不改累计值）。 */
  readonly costEstimateUsd: string | null;
  /** 十进制字符串；本次调用计入订阅套餐的额度（美元，ADR-0287 §8）。null = 不是套餐 / 响应没给（不改累计值）。 */
  readonly planAllowanceUsd: string | null;
}

export type FinishRunInput =
  | { readonly status: "succeeded"; readonly lastMessageId: string | null }
  | {
      readonly status: "failed" | "cancelled";
      readonly failureReason: RunFailureReason;
      readonly lastMessageId: string | null;
    };

/**
 * `runs` + `run_tool_calls`（SIGLA-1648 §1.7 / §1.8）。花费只收发十进制字符串，累计用 BigNumber；
 * tool 调用明细与 Run 计数在同一事务里写，保证运行详情与计数一致。
 */
export class RunRepository {
  private readonly ctx: RepositoryContext;

  constructor(ctx: RepositoryContext) {
    this.ctx = ctx;
  }

  start(input: StartRunInput): Run {
    // hits 只属于条件 Routine 的命中；routine_id 的同类约束由 DDL CHECK 兜底，hits 在这里挡。
    if (input.hits !== null && input.source !== "routine") {
      throw new Error("only routine runs carry condition hits");
    }
    const hitsJson =
      input.hits === null ? null : toJson(RunHitsPayloadSchema.parse({ v: 1, hits: input.hits }));
    const delivery = input.delivery ?? null;
    if (delivery !== null && input.source !== "routine") {
      throw new Error("only routine runs carry a webhook delivery");
    }
    const deliveryJson =
      delivery === null ? null : toJson(RunDeliveryPayloadSchema.parse({ v: 1, delivery }));
    const runId = input.runId ?? this.ctx.newId();
    const origin = modelOriginOfProvider(input.provider);
    this.ctx.storage.sql.exec(
      `INSERT INTO bot_runs (run_id, bot_id, source, routine_id, status, started_at, model_slot, model_access, provider,
         model_id, model_origin, taint_sources_json, custom_context, hits_json, delivery_json, first_message_id, operation_id, entry)
       VALUES (?, ?, ?, ?, 'running', ?, ?, ?, ?, ?, ?, '[]', ?, ?, ?, ?, ?, ?)`,
      runId,
      input.botId,
      input.source,
      input.routineId,
      isoTime(this.ctx.now()),
      input.modelSlot,
      input.modelAccess,
      input.provider,
      input.modelId,
      origin,
      // 端点 Run 自己就是端点来源（ADR-0242 §14，DDL CHECK 兜底）
      toFlag(origin === "custom"),
      hitsJson,
      deliveryJson,
      input.firstMessageId,
      input.operationId ?? null,
      input.entry ?? "app",
    );
    return this.get(runId)!;
  }

  findByOperation(botId: string, operationId: string): Run | null {
    const [row] = this.ctx.storage.sql
      .exec<RunRow>(
        `SELECT ${RUN_COLUMNS} FROM bot_runs WHERE bot_id = ? AND operation_id = ?`,
        botId,
        operationId,
      )
      .toArray();
    return row ? toRun(row) : null;
  }

  /** 写下这条 bot 消息的 Run（续跑与原 Run 可同挂一条消息，故可能多个）。 */
  listByLastMessage(botId: string, messageId: string): Run[] {
    return this.ctx.storage.sql
      .exec<RunRow>(
        `SELECT ${RUN_COLUMNS} FROM bot_runs WHERE bot_id = ? AND last_message_id = ?`,
        botId,
        messageId,
      )
      .toArray()
      .map(toRun);
  }

  /**
   * 首或尾消息是这些 id 之一的 Run（线程推送时投影 Run 摘要，SIGLA-1896）。id 列表经 `json_each` 一个绑定参数传入：
   * DO SQLite 每条语句的绑定参数有上限（100）。
   */
  listByMessages(botId: string, messageIds: readonly string[]): Run[] {
    if (messageIds.length === 0) return [];
    const ids = JSON.stringify(messageIds);
    return this.ctx.storage.sql
      .exec<RunRow>(
        `SELECT ${RUN_COLUMNS} FROM bot_runs WHERE bot_id = ?
           AND (first_message_id IN (SELECT value FROM json_each(?))
             OR last_message_id IN (SELECT value FROM json_each(?)))`,
        botId,
        ids,
        ids,
      )
      .toArray()
      .map(toRun);
  }

  /**
   * 该 bot 全部 routine / 后台命令唤起（`desktop_command`，SIGLA-2256）来源 Run 的输入消息 id：线程里这些消息 role 是 user，
   * 但不是用户本人发言（`fetch_url` 来源白名单只认用户本人消息，SIGLA-1659）。
   */
  listRoutineInputMessageIds(botId: string): Set<string> {
    return new Set(
      this.ctx.storage.sql
        .exec<{ first_message_id: string }>(
          `SELECT first_message_id FROM bot_runs
           WHERE bot_id = ? AND source IN ('routine', 'desktop_command') AND first_message_id IS NOT NULL`,
          botId,
        )
        .toArray()
        .map((row) => row.first_message_id),
    );
  }

  /**
   * `messageIds` 里属于该 bot 自定义端点来源 Run 的回复消息（ADR-0241 §5，SIGLA-1996）：模型上下文里还有这些消息时，后续 Run 的交易写也转人审。
   * 一个 Run 的模型输出（含 tool 调用）都在它的回复消息里，收尾时挂到 `last_message_id`。只查调用方给的窗口（按 `bot_runs_bot_last_message`
   * 索引逐条命中），开销随窗口大小、不随 Run 总数增长（SIGLA-2010）。
   */
  listCustomOriginMessageIds(botId: string, messageIds: readonly string[]): Set<string> {
    return this.outputMessageIdsWhere(botId, messageIds, "model_origin = 'custom'");
  }

  /**
   * `messageIds` 里属于该 bot 污染 Run 的回复消息 → 写下它的 Run 的污染来源（ADR-0242 §10.3 传递，SIGLA-2005；ADR-0292 §1）：模型上下文里
   * 还有这些消息时，本次调用的上下文带这些来源。续跑与原 Run 同挂一条消息时合并。查询范围同 {@link listCustomOriginMessageIds}。
   */
  /**
   * `messageIds` 里由调用过 `tools` 中任一 tool 的 Run 写下的回复消息（SIGLA-2397：读过不可训练内容的 Run，按 tool 调用判，不靠污染位——
   * 只有结构化字段的读不打污染）。查询范围同 {@link listTaintSourcesByOutputMessageIds}。
   */
  listOutputMessageIdsCallingTools(
    botId: string,
    messageIds: readonly string[],
    tools: readonly string[],
  ): Set<string> {
    if (messageIds.length === 0 || tools.length === 0) return new Set();
    return new Set(
      this.ctx.storage.sql
        .exec<{ last_message_id: string }>(
          `SELECT DISTINCT r.last_message_id FROM bot_runs r
           WHERE r.bot_id = ? AND r.last_message_id IN (SELECT value FROM json_each(?))
             AND EXISTS (SELECT 1 FROM bot_run_tool_calls c
                         WHERE c.run_id = r.run_id AND c.tool IN (SELECT value FROM json_each(?)))`,
          botId,
          JSON.stringify(messageIds),
          JSON.stringify(tools),
        )
        .toArray()
        .map((row) => row.last_message_id),
    );
  }

  listTaintSourcesByOutputMessageIds(
    botId: string,
    messageIds: readonly string[],
  ): Map<string, TaintSource[]> {
    const bySource = new Map<string, TaintSource[]>();
    if (messageIds.length === 0) return bySource;
    const rows = this.ctx.storage.sql
      .exec<{ last_message_id: string; taint_sources_json: string }>(
        `SELECT last_message_id, taint_sources_json FROM bot_runs
         WHERE bot_id = ? AND last_message_id IN (SELECT value FROM json_each(?)) AND taint_sources_json <> '[]'`,
        botId,
        JSON.stringify(messageIds),
      )
      .toArray();
    for (const row of rows) {
      bySource.set(
        row.last_message_id,
        mergeTaintSources(
          bySource.get(row.last_message_id) ?? [],
          decodeTaintSources(row.taint_sources_json),
        ),
      );
    }
    return bySource;
  }

  /** 首条消息在 `messageIds` 里的 Run（摘要输入按 Run 分组用）。 */
  listByFirstMessageIds(botId: string, messageIds: readonly string[]): Run[] {
    if (messageIds.length === 0) return [];
    return this.ctx.storage.sql
      .exec<RunRow>(
        `SELECT ${RUN_COLUMNS} FROM bot_runs
         WHERE bot_id = ? AND first_message_id IN (SELECT value FROM json_each(?))`,
        botId,
        JSON.stringify(messageIds),
      )
      .toArray()
      .map(toRun);
  }

  private outputMessageIdsWhere(
    botId: string,
    messageIds: readonly string[],
    predicate: string,
  ): Set<string> {
    if (messageIds.length === 0) return new Set();
    return new Set(
      this.ctx.storage.sql
        .exec<{ last_message_id: string }>(
          `SELECT last_message_id FROM bot_runs
           WHERE bot_id = ? AND last_message_id IN (SELECT value FROM json_each(?)) AND ${predicate}`,
          botId,
          JSON.stringify(messageIds),
        )
        .toArray()
        .map((row) => row.last_message_id),
    );
  }

  /** 该 bot 在跑 Run 的首条消息（冷归档切点不得越过它们，ADR-0242 不变量 1）。 */
  listRunningFirstMessageIds(botId: string): string[] {
    return this.ctx.storage.sql
      .exec<{ first_message_id: string }>(
        `SELECT first_message_id FROM bot_runs
         WHERE bot_id = ? AND status = 'running' AND first_message_id IS NOT NULL`,
        botId,
      )
      .toArray()
      .map((row) => row.first_message_id);
  }

  /**
   * 本 Run 的模型输入上下文判为污染（ADR-0242 §10.3）：把上下文里的污染来源并入本 Run 的来源集合（ADR-0292 §1），只增不减。在模型调用前写，
   * Run 中途被驱逐后醒来照样读得到，不靠内存重判。
   */
  addTaintSources(runId: string, sources: readonly TaintSource[]): void {
    if (sources.length === 0) return;
    this.ctx.storage.transactionSync(() => this.mergeTaintSourcesInto(runId, sources));
  }

  /** 读-并-写回本 Run 的来源集合（调用方负责在事务里）。 */
  private mergeTaintSourcesInto(runId: string, sources: readonly TaintSource[]): void {
    if (sources.length === 0) return;
    const [row] = this.ctx.storage.sql
      .exec<{ taint_sources_json: string }>(
        "SELECT taint_sources_json FROM bot_runs WHERE run_id = ?",
        runId,
      )
      .toArray();
    if (row === undefined) return;
    const current = decodeTaintSources(row.taint_sources_json);
    const merged = mergeTaintSources(current, sources);
    if (JSON.stringify(merged) === JSON.stringify(current)) return;
    this.ctx.storage.sql.exec(
      "UPDATE bot_runs SET taint_sources_json = ? WHERE run_id = ?",
      toJson(TaintSourcesSchema.parse(merged)),
      runId,
    );
  }

  /**
   * 本 Run 的模型输入里有自定义端点的内容（ADR-0242 §14，SIGLA-2025）：落持久的端点来源位，只增不减。同 {@link addTaintSources} 在模型调用前写，
   * 驱逐后醒来照样读得到。
   */
  /**
   * 到期的 Run 记录里 connector 污染来源的 `ref` 只留对象 id（ADR-0299 §2，SIGLA-2398）：`started_at` 早于 `before`、来源里还带邮箱的行
   * 逐行改写（`rewrite` 由调用方给，判定与传递不变：集合非空照旧非空）。回改了几行。
   */
  rewriteTaintSourcesBefore(
    before: Date,
    rewrite: (sources: readonly TaintSource[]) => TaintSource[],
    limit: number,
  ): number {
    const rows = this.ctx.storage.sql
      .exec<{ run_id: string; taint_sources_json: string }>(
        `SELECT run_id, taint_sources_json FROM bot_runs
         WHERE started_at < ? AND instr(taint_sources_json, '@') > 0 LIMIT ?`,
        isoTime(before),
        limit,
      )
      .toArray();
    for (const row of rows) {
      const next = rewrite(decodeTaintSources(row.taint_sources_json));
      this.ctx.storage.sql.exec(
        "UPDATE bot_runs SET taint_sources_json = ? WHERE run_id = ?",
        toJson(TaintSourcesSchema.parse(next)),
        row.run_id,
      );
    }
    return rows.length;
  }

  markCustomContext(runId: string): void {
    this.ctx.storage.sql.exec(
      "UPDATE bot_runs SET custom_context = 1 WHERE run_id = ? AND custom_context = 0",
      runId,
    );
  }

  /** 新到旧；线程里的「运行详情」按 `last_message_id` 挂到气泡下。 */
  listByBot(botId: string, limit: number): Run[] {
    return this.ctx.storage.sql
      .exec<RunRow>(
        `SELECT ${RUN_COLUMNS} FROM bot_runs WHERE bot_id = ? ORDER BY started_at DESC, run_id DESC LIMIT ?`,
        botId,
        limit,
      )
      .toArray()
      .map(toRun);
  }

  get(runId: string): Run | null {
    const [row] = this.ctx.storage.sql
      .exec<RunRow>(`SELECT ${RUN_COLUMNS} FROM bot_runs WHERE run_id = ?`, runId)
      .toArray();
    return row ? toRun(row) : null;
  }

  /** 该 Routine 有没有还在跑的 Run（webhook 串行队列，SIGLA-2444：同一 Routine 同一时刻至多一个 Run）。 */
  hasRunningForRoutine(routineId: string): boolean {
    return (
      this.ctx.storage.sql
        .exec(
          `SELECT 1 FROM bot_runs WHERE routine_id = ? AND status = 'running' LIMIT 1`,
          routineId,
        )
        .toArray().length > 0
    );
  }

  /** 删 Routine 后把 Run 上指向它的 `routine_id` 置空（Run 保留；原外键 `ON DELETE SET NULL` 的应用层替身，routines 经宿主端口调它，SIG-144）。 */
  detachRoutine(routineId: string): void {
    this.ctx.storage.sql.exec(
      "UPDATE bot_runs SET routine_id = NULL WHERE routine_id = ?",
      routineId,
    );
  }

  /** 新到旧；Routine 详情页取最近 20 个（SIGLA-1646）。 */
  listByRoutine(routineId: string, limit: number): Run[] {
    return this.ctx.storage.sql
      .exec<RunRow>(
        `SELECT ${RUN_COLUMNS} FROM bot_runs WHERE routine_id = ? ORDER BY started_at DESC, run_id DESC LIMIT ?`,
        routineId,
        limit,
      )
      .toArray()
      .map(toRun);
  }

  /** 时间窗 `[fromIso, toIso)` 内的 Run，用量页按日 × bot 聚合的原料。 */
  listStartedBetween(fromIso: string, toIso: string): Run[] {
    return this.ctx.storage.sql
      .exec<RunRow>(
        `SELECT ${RUN_COLUMNS} FROM bot_runs WHERE started_at >= ? AND started_at < ? ORDER BY started_at, run_id`,
        fromIso,
        toIso,
      )
      .toArray()
      .map(toRun);
  }

  /** 记下实际服务这次模型调用的候选（托管故障切换，SIGLA-1950）；同值不写。 */
  setServedModel(runId: string, provider: string, modelId: string): void {
    this.ctx.storage.sql.exec(
      `UPDATE bot_runs SET provider = ?1, model_id = ?2, model_origin = CASE model_origin WHEN 'custom' THEN 'custom' ELSE ?3 END,
         custom_context = CASE WHEN ?3 = 'custom' THEN 1 ELSE custom_context END
       WHERE run_id = ?4 AND (provider <> ?1 OR model_id <> ?2)`,
      provider,
      modelId,
      modelOriginOfProvider(provider),
      runId,
    );
  }

  /** 记下本 Run 首次模型调用时的有效上下文（单 Run 增量预算起点）；已有值不覆盖（驱逐后醒来不清零）。 */
  setContextStartTokens(runId: string, tokens: number): void {
    this.ctx.storage.sql.exec(
      "UPDATE bot_runs SET context_start_tokens = ? WHERE run_id = ? AND context_start_tokens IS NULL",
      tokens,
      runId,
    );
  }

  /** 每次模型调用后累加用量（用量 middleware 落 DO），同时刷新单次最大输入（`delta` 是单次调用的量）。 */
  addUsage(runId: string, delta: RunUsageDelta): void {
    const cost =
      delta.costEstimateUsd === null ? null : DecimalStringSchema.parse(delta.costEstimateUsd);
    const allowance =
      delta.planAllowanceUsd === null ? null : DecimalStringSchema.parse(delta.planAllowanceUsd);
    this.ctx.storage.transactionSync(() => {
      const current = this.ctx.storage.sql
        .exec<{ cost_estimate_usd: string | null; plan_allowance_usd: string | null }>(
          "SELECT cost_estimate_usd, plan_allowance_usd FROM bot_runs WHERE run_id = ?",
          runId,
        )
        .one();
      const total =
        cost === null
          ? current.cost_estimate_usd
          : safeBN(current.cost_estimate_usd).plus(cost).toFixed();
      const allowanceTotal =
        allowance === null
          ? current.plan_allowance_usd
          : safeBN(current.plan_allowance_usd).plus(allowance).toFixed();
      this.ctx.storage.sql.exec(
        `UPDATE bot_runs SET input_tokens = input_tokens + ?, output_tokens = output_tokens + ?,
           cached_tokens = cached_tokens + ?, max_call_input_tokens = MAX(max_call_input_tokens, ?),
           cost_estimate_usd = ?, plan_allowance_usd = ? WHERE run_id = ?`,
        delta.inputTokens,
        delta.outputTokens,
        delta.cachedTokens,
        delta.inputTokens,
        total,
        allowanceTotal,
        runId,
      );
    });
  }

  /**
   * 追加一条 tool 调用明细，并同步 Run 的计数与污染标记。`countsTowardBudget: false`（`tool_search`，ADR-0221 §5）
   * 只落明细、不加 `tool_call_count`——后者就是每 Run tool 预算的计数。
   */
  appendToolCall(
    call: Omit<RunToolCall, "seq">,
    flags: {
      readonly isSearch: boolean;
      /** 这次调用读进来的外部内容出处（ADR-0292 §1）：非空即打 `read_untrusted`、并入本 Run 的污染来源。 */
      readonly taintSources: readonly TaintSource[];
      readonly countsTowardBudget?: boolean;
    },
  ): RunToolCall {
    return this.ctx.storage.transactionSync(() => {
      const { seq } = this.ctx.storage.sql
        .exec<{ seq: number }>(
          "SELECT COALESCE(MAX(seq), 0) + 1 AS seq FROM bot_run_tool_calls WHERE run_id = ?",
          call.runId,
        )
        .one();
      this.ctx.storage.sql.exec(
        `INSERT INTO bot_run_tool_calls (run_id, seq, tool, ok, error_code, duration_ms, hl_weight, source_urls_json)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        call.runId,
        seq,
        call.tool,
        toFlag(call.ok),
        call.errorCode,
        call.durationMs,
        call.hlWeight,
        call.sourceUrls === null
          ? null
          : toJson(ToolSourceUrlsPayloadSchema.parse({ v: 1, urls: call.sourceUrls })),
      );
      // 先并来源再打 `read_untrusted`：DDL CHECK 要求读过 untrusted 的 Run 来源非空
      this.mergeTaintSourcesInto(call.runId, flags.taintSources);
      this.ctx.storage.sql.exec(
        `UPDATE bot_runs SET tool_call_count = tool_call_count + ?, search_count = search_count + ?,
           read_untrusted = MAX(read_untrusted, ?) WHERE run_id = ?`,
        flags.countsTowardBudget === false ? 0 : 1,
        flags.isSearch ? 1 : 0,
        toFlag(flags.taintSources.length > 0),
        call.runId,
      );
      return { ...call, seq };
    });
  }

  /** 本 Run 某个 tool 落盘的调用数（`tool_search` 单独的每 Run 上限据此判）。 */
  countToolCalls(runId: string, tool: string): number {
    return this.ctx.storage.sql
      .exec<{ count: number }>(
        "SELECT COUNT(*) AS count FROM bot_run_tool_calls WHERE run_id = ? AND tool = ?",
        runId,
        tool,
      )
      .one().count;
  }

  /** 本 Run 某 tool 成功（没带错误码）的调用次数：`save_skill` 每 Run 至多 2 次成功按它算（ADR-0307 §8）。 */
  countSuccessfulToolCalls(runId: string, tool: string): number {
    return this.ctx.storage.sql
      .exec<{ count: number }>(
        "SELECT COUNT(*) AS count FROM bot_run_tool_calls WHERE run_id = ? AND tool = ? AND ok = 1",
        runId,
        tool,
      )
      .one().count;
  }

  listToolCalls(runId: string): RunToolCall[] {
    return this.ctx.storage.sql
      .exec<ToolCallRow>(
        `SELECT run_id, seq, tool, ok, error_code, duration_ms, hl_weight, source_urls_json
         FROM bot_run_tool_calls WHERE run_id = ? ORDER BY seq`,
        runId,
      )
      .toArray()
      .map(toToolCall);
  }

  /**
   * 与 {@link listByBot} 同一窗口（最近 `limit` 个 Run）的 tool 明细一次读出，按 run_id 分组、组内按 seq。
   * 用子查询而不是 `IN (?, ?, …)`：DO SQLite 每条语句的绑定参数有上限（100）。
   */
  listToolCallsForBotRuns(botId: string, limit: number): ReadonlyMap<string, RunToolCall[]> {
    const grouped = new Map<string, RunToolCall[]>();
    const rows = this.ctx.storage.sql
      .exec<ToolCallRow>(
        `SELECT run_id, seq, tool, ok, error_code, duration_ms, hl_weight, source_urls_json
         FROM bot_run_tool_calls
         WHERE run_id IN (
           SELECT run_id FROM bot_runs WHERE bot_id = ? ORDER BY started_at DESC, run_id DESC LIMIT ?
         )
         ORDER BY run_id, seq`,
        botId,
        limit,
      )
      .toArray();
    for (const row of rows) {
      const call = toToolCall(row);
      const list = grouped.get(call.runId);
      if (list === undefined) grouped.set(call.runId, [call]);
      else list.push(call);
    }
    return grouped;
  }

  /** 收尾；只改仍在 running 的 Run，重复收尾是 no-op（驱逐恢复可能重放）。 */
  finish(runId: string, input: FinishRunInput): void {
    this.ctx.storage.sql.exec(
      `UPDATE bot_runs SET status = ?, failure_reason = ?, finished_at = ?,
         last_message_id = COALESCE(?, last_message_id)
       WHERE run_id = ? AND status = 'running'`,
      input.status,
      input.status === "succeeded" ? null : input.failureReason,
      isoTime(this.ctx.now()),
      input.lastMessageId,
      runId,
    );
  }

  /** 该 bot 的 Run 加载过的 skill（按 skill 去重，`lastAt` = 最近一次加载所在 Run 的开始时刻；ADR-0307 §4.3）。 */
  recentlyLoadedSkills(botId: string): { readonly skillId: string; readonly lastAt: string }[] {
    return this.ctx.storage.sql
      .exec<{ skill_id: string; last_at: string }>(
        `SELECT json_extract(j.value, '$.skillId') AS skill_id, MAX(r.started_at) AS last_at
         FROM bot_runs r, json_each(r.loaded_skills_json) j
         WHERE r.bot_id = ?
         GROUP BY skill_id`,
        botId,
      )
      .toArray()
      .map((row) => ({ skillId: row.skill_id, lastAt: row.last_at }));
  }

  /** 并入已加载 skill 版本（ADR-0307 §5.2）：同 skill 同版本只记一次。Run 不存在不写。 */
  addLoadedSkills(runId: string, loaded: readonly LoadedSkillVersion[]): void {
    if (loaded.length === 0) return;
    this.ctx.storage.transactionSync(() => {
      const [row] = this.ctx.storage.sql
        .exec<{ loaded_skills_json: string }>(
          "SELECT loaded_skills_json FROM bot_runs WHERE run_id = ?",
          runId,
        )
        .toArray();
      if (row === undefined) return;
      const current = LoadedSkillVersionsSchema.parse(fromJson(row.loaded_skills_json));
      const next = mergeLoadedSkills(current, loaded);
      if (next.length === current.length) return;
      this.ctx.storage.sql.exec(
        "UPDATE bot_runs SET loaded_skills_json = ? WHERE run_id = ?",
        toJson(LoadedSkillVersionsSchema.parse(next)),
        runId,
      );
    });
  }

  /** 已收尾、但当时还没有 bot 消息的 Run 补挂尾消息（只填空，不覆盖）。 */
  attachLastMessage(runId: string, messageId: string): void {
    this.ctx.storage.sql.exec(
      "UPDATE bot_runs SET last_message_id = ? WHERE run_id = ? AND last_message_id IS NULL",
      messageId,
      runId,
    );
  }

  /** 保留期清理（90 天，SIGLA-1648 §1.12）；tool 明细经外键级联。 */
  deleteStartedBefore(cutoffIso: string): void {
    this.ctx.storage.sql.exec("DELETE FROM bot_runs WHERE started_at < ?", cutoffIso);
  }
}

function toRun(row: RunRow): Run {
  return {
    runId: row.run_id,
    botId: row.bot_id,
    source: row.source,
    entry: row.entry,
    routineId: row.routine_id,
    status: row.status,
    failureReason: row.failure_reason,
    startedAt: row.started_at,
    finishedAt: row.finished_at,
    modelSlot: row.model_slot,
    modelAccess: row.model_access,
    provider: row.provider,
    modelId: row.model_id,
    modelOrigin: row.model_origin,
    inputTokens: row.input_tokens,
    outputTokens: row.output_tokens,
    cachedTokens: row.cached_tokens,
    maxCallInputTokens: row.max_call_input_tokens,
    contextStartTokens: row.context_start_tokens,
    costEstimateUsd: row.cost_estimate_usd,
    planAllowanceUsd: row.plan_allowance_usd,
    toolCallCount: row.tool_call_count,
    searchCount: row.search_count,
    readUntrusted: fromFlag(row.read_untrusted),
    ...taintOf(row.taint_sources_json),
    customContext: fromFlag(row.custom_context),
    hits: row.hits_json === null ? null : RunHitsPayloadSchema.parse(fromJson(row.hits_json)).hits,
    delivery:
      row.delivery_json === null
        ? null
        : RunDeliveryPayloadSchema.parse(fromJson(row.delivery_json)).delivery,
    firstMessageId: row.first_message_id,
    lastMessageId: row.last_message_id,
    operationId: row.operation_id,
    loadedSkills: LoadedSkillVersionsSchema.parse(fromJson(row.loaded_skills_json)),
  };
}

function toToolCall(row: ToolCallRow): RunToolCall {
  return {
    runId: row.run_id,
    seq: row.seq,
    tool: row.tool,
    ok: fromFlag(row.ok),
    errorCode: row.error_code,
    durationMs: row.duration_ms,
    hlWeight: row.hl_weight,
    sourceUrls:
      row.source_urls_json === null
        ? null
        : ToolSourceUrlsPayloadSchema.parse(fromJson(row.source_urls_json)).urls,
  };
}

function decodeTaintSources(json: string): TaintSource[] {
  return TaintSourcesSchema.parse(fromJson(json));
}

function taintOf(json: string): { tainted: boolean; taintSources: TaintSource[] } {
  const taintSources = decodeTaintSources(json);
  return { tainted: taintSources.length > 0, taintSources };
}
