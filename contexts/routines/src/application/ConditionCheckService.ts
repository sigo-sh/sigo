import { ConnectorToolError, type ModelSlot } from "@sigla/agent-tooling";
import type { Address } from "@sigla/shared-kernel/server";

import { isCheckDue, nextCheckAt } from "../domain/calculators/routine/checkCadence";
import {
  evaluate,
  priceWindowStart,
  runtimeStateOf,
  type AccountReading,
  type CheckReading,
  type ConditionEvaluation,
} from "../domain/calculators/routine/conditionEvaluator";
import {
  withoutShortIdentifiers,
  type CalendarConnectionReading,
} from "../domain/calculators/routine/connector/calendarUpcoming";
import { conditionConnectionsUsable } from "../domain/calculators/routine/connector/conditionConnections";
import {
  historyAfter,
  withoutSenders,
} from "../domain/calculators/routine/connector/emailReceived";
import {
  routineBlocker,
  type RoutineActivationInput,
  type RoutineBlocker,
} from "../domain/calculators/routine/routineActivation";
import type { Routine } from "../domain/entities/routine";
import { isConnectorCondition, type Condition } from "../domain/value-objects/routine/condition";
import type {
  CalendarEventReading,
  ConnectorConnectionFact,
  MailboxReading,
} from "../domain/value-objects/routine/connectorFacts";
import { ownerSchedulable } from "../domain/value-objects/routine/hostVocab";
import type { CheckError } from "../domain/value-objects/routine/routineEnums";
import type { RunHit } from "../domain/value-objects/routine/runHit";
import {
  CHECK_INTERVALS_MIN,
  type CheckInterval,
  type ConditionTrigger,
} from "../domain/value-objects/routine/trigger";
import type { RoutinesRepositories } from "../infrastructure/sqlite/routinesDatabase";
import {
  RunRejectedError,
  type ConnectorConditionReader,
  type MarketConditionReader,
  type RoutineHost,
} from "./ports";

type Connection = ConnectorConnectionFact;

// 条件 Routine 的检查（SIGLA-1661）：所有者 DO 每个间隔档一个节拍（`CheckTicks`，apps/bot 用 Agents SDK 一次性
// schedule 链实现），同一拍里该档全部开着的条件 Routine 共用一次 HL 读取（按数据源去重），逐条用 domain 纯函数评估。
//
// - **只读、不调模型**：未命中什么都不发生（不产生 Run、不落线程）；命中才以 routine 来源发起一个 Run，同一次检查里
//   成立的条件合进它的 `hits`，模型据此写解读。
// - **失败**（429 / 网络 / 上游错误）：这次检查不产生 Run，只写 `last_error` 与连续失败计数，下次指数退避，不补跑
//  （裁决 1）；连续 3 次起 Routine 视图带 `checkUnavailable`，线程据此提示一次，恢复后清掉。
// - **生效式**：节拍照走（恒排下一拍），不生效就整拍跳过、不读 HL；恢复后下一拍自然检查。
// - **connector 条件**（ADR-0297）：同一拍里同一连接的同一个日历只读一次（窗口 = 该连接上各条件的最大提前量），经 `ConnectorHttp`、不经模型、
//   不经每日调用上限的 `admit`、不扣平台额度。引用的连接授予为关 / 已断开 / connector 关着 → 这条 Routine 不生效（不读、条件状态回基线，恢复后首检
//   只定基线）；连接待重新授权 → 检查失败（退避），推送沿用连接级的 `connection_needs_reauth`（24 h 去重）。
//   收到邮件（ADR-0297 §4）：同一拍同一 Gmail 连接只读一次增量，起点 = 到期条件里最小的游标（各条件只认自己游标之后的记录）。
// - 🔒 零金融算术：强平距离与保证金率由 `MarketConditionReader` 端口的实现给（perps `calcLiquidationDistance`、portfolio `marginRatioFromAccountModeSummary`，
//   与 App 账户卡同一份），比较与回差在 routines domain 的评估器里。

/** 每档一个节拍的一次性 schedule。`arm` 先撤掉该档已挂的再挂到 `at`（UTC ISO），到点回调 `tick`。 */
export interface CheckTicks {
  arm(intervalMin: CheckInterval, at: string): Promise<void>;
  disarm(intervalMin: CheckInterval): Promise<void>;
}

export interface ConditionCheckServiceDeps {
  readonly db: RoutinesRepositories;
  /** 宿主（核心 bot）事实：所有者状态。 */
  readonly host: RoutineHost;
  /** connector 条件读的连接事实。 */
  readonly connectors: ConnectorConditionReader;
  readonly ticks: CheckTicks;
  readonly now: () => Date;
  readonly newRunId: () => string;
  /** 所有者键（节拍错开的哈希输入）。 */
  readonly ownerId: () => string;
}

/** 一拍里 DO 之外 / 会变的那几项，现读。 */
export interface CheckTickContext {
  /** 生效式里 DO 之外 / 会变的那几项，按模型槽现算（BYOK 只看这个槽引用的凭证，ADR-0241 §2）。 */
  activation(slot: ModelSlot): Promise<Omit<RoutineActivationInput, "enabled">>;
  /** 本拍的市场读端口（实现自带本拍内的读去重；每拍调一次）。 */
  readers(): MarketConditionReader;
  /** 所有者的 master 地址（账户类读只读它）。 */
  owner(): Address;
  /** 以 routine 来源发起 Run（`AgentRuntime.submit`，task 为输入、hits 随附）；没有可用凭证抛 `RunRejectedError`。 */
  submit(routine: Routine, runId: string, hits: readonly RunHit[]): Promise<void>;
  /** connector 条件的读端口（只在有到期的 connector 条件时调）。 */
  connectors(): Promise<ConditionConnectorPorts>;
}

/** connector 条件这一拍要的外部事实。 */
export interface ConditionConnectorPorts {
  /** 发布闸 / 紧急关停关着的 connector（现读）。 */
  readonly closed: ReadonlySet<string>;
  /** 读一个连接的一个日历的 `[timeMin, timeMax]`；本环境没配 Google → 抛 `connector_unavailable`。 */
  calendarEvents(
    connection: Connection,
    input: { readonly calendarId: string; readonly timeMin: string; readonly timeMax: string },
  ): Promise<{
    readonly timeZone: string | null;
    readonly events: readonly CalendarEventReading[];
  }>;
  /**
   * 读一个 Gmail 连接从 `startHistoryId` 起的增量（null = 只取当前游标定基线）；本环境没配 Google → 抛 `connector_unavailable`。
   */
  mailboxDelta(
    connection: Connection,
    input: { readonly startHistoryId: string | null; readonly checkedAt: string },
  ): Promise<MailboxReading>;
  /** 这条 Routine 走的模型是不是不训练的模型（ADR-0299 §5）：不是时命中快照只带 (a)。 */
  noTrainingModel(routine: Routine): boolean;
  /** 撞上待重新授权的连接：给所有者推一次（连接级 24 h 去重，ADR-0289 §7）。 */
  needsReauth(connection: Connection): Promise<void>;
}

/** 检查读到的连接待重新授权：按检查失败处理（ADR-0297 §6）。 */
class ConnectionNeedsReauthError extends Error {
  readonly connection: Connection;

  constructor(connection: Connection) {
    super("connection needs reauthorization");
    this.name = "ConnectionNeedsReauthError";
    this.connection = connection;
  }
}

export type RoutineCheckOutcome =
  | { readonly routineId: string; readonly kind: "hit"; readonly runId: string }
  | { readonly routineId: string; readonly kind: "miss" }
  | { readonly routineId: string; readonly kind: "failed"; readonly error: CheckError }
  /** 这条 Routine 的模型槽不可用（key 失效），同拍别的槽照常：不读数、不动条件状态。 */
  | { readonly routineId: string; readonly kind: "blocked" }
  /** 退避中，这一拍不检查。 */
  | { readonly routineId: string; readonly kind: "backoff" }
  /** 读数期间被改 / 关 / 删，或派活时凭证没了：本拍不落任何结果。 */
  | { readonly routineId: string; readonly kind: "discarded" }
  /** 命中了但派活出错（非凭证原因）：本拍不落条件状态，下一拍照报。 */
  | { readonly routineId: string; readonly kind: "submit_failed" };

export type CheckTickOutcome =
  /** 这一档已没有开着的条件 Routine：撤掉节拍。 */
  | { readonly kind: "idle" }
  | { readonly kind: "skipped"; readonly blocker: RoutineBlocker }
  | { readonly kind: "checked"; readonly routines: readonly RoutineCheckOutcome[] };

const MINUTE_MS = 60_000;

/** 429 = 被限流；其余（网络 / 5xx / 解码 / 连接待重新授权）= 上游错误。 */
export function checkErrorOf(error: unknown): CheckError {
  if (error instanceof ConnectorToolError) {
    return error.code === "connector_rate_limited" ? "rate_limited" : "upstream_error";
  }
  const message = error instanceof Error ? error.message : String(error);
  return /\b429\b/.test(message) ? "rate_limited" : "upstream_error";
}

function conditionRoutines(db: RoutinesRepositories, intervalMin: CheckInterval) {
  return db.routines
    .list()
    .flatMap((routine) =>
      routine.enabled &&
      routine.trigger.type === "condition" &&
      routine.trigger.intervalMin === intervalMin
        ? [{ routine, trigger: routine.trigger }]
        : [],
    );
}

/** 一拍里所有 Routine 共用的读取上下文。 */
interface TickReadContext {
  readonly reads: TickReads;
  readonly readers: MarketConditionReader;
  readonly owner: Address;
  readonly candleStarts: ReadonlyMap<string, number>;
  readonly checkedAt: string;
  readonly intervalMin: CheckInterval;
  /** connector 条件：按连接的读取窗口（各条件最大提前量）与端口；没有到期的 connector 条件 → null。 */
  readonly connectorReads: ConnectorTickReads | null;
}

interface ConnectorTickReads {
  readonly ports: ConditionConnectorPorts;
  /** 连接 id → 窗口终点（ISO）。 */
  readonly windowEnds: ReadonlyMap<string, string>;
  /** Gmail 连接 id → 增量起点（到期收到邮件条件里最小的游标；都要定基线 → null）。 */
  readonly mailboxStarts: ReadonlyMap<string, string | null>;
}

/** 一拍里按数据源去重的读：同一个键只打一次（并发调用共享同一个 Promise）。 */
class TickReads {
  private readonly cache = new Map<string, Promise<unknown>>();

  once<T>(key: string, load: () => Promise<T>): Promise<T> {
    let pending = this.cache.get(key) as Promise<T> | undefined;
    if (pending === undefined) {
      pending = load();
      this.cache.set(key, pending);
    }
    return pending;
  }
}

export class ConditionCheckService {
  private readonly deps: ConditionCheckServiceDeps;

  constructor(deps: ConditionCheckServiceDeps) {
    this.deps = deps;
  }

  /**
   * 按开着的条件 Routine 对齐节拍：有 Routine 的档挂上下一拍（节拍时刻确定，重挂即同一时刻）、没有的撤掉。
   * Routine 增删改 / 开关后调。
   */
  async syncTicks(): Promise<void> {
    const { db, ticks } = this.deps;
    const schedulable = ownerSchedulable(this.deps.host.ownerStatus());
    for (const intervalMin of CHECK_INTERVALS_MIN) {
      if (!schedulable || conditionRoutines(db, intervalMin).length === 0)
        await ticks.disarm(intervalMin);
      else await ticks.arm(intervalMin, this.nextTick(intervalMin));
    }
  }

  /** 节拍到点：先排下一拍（不补跑），再按生效式现算；生效才读 HL、逐条评估。 */
  async tick(intervalMin: CheckInterval, context: CheckTickContext): Promise<CheckTickOutcome> {
    const { db, ticks } = this.deps;
    // 停用 / 休眠期间节拍已撤；竞态漏进来的这一拍不读 HL、不再往下排（恢复 / 唤醒时重挂）。
    if (!ownerSchedulable(this.deps.host.ownerStatus())) {
      await ticks.disarm(intervalMin);
      return { kind: "skipped", blocker: "owner_inactive" };
    }
    const routines = conditionRoutines(db, intervalMin);
    if (routines.length === 0) {
      await ticks.disarm(intervalMin);
      return { kind: "idle" };
    }
    await ticks.arm(intervalMin, this.nextTick(intervalMin));

    // 按槽判定（ADR-0241 §2）：一个槽不可用只停走它的 Routine；全停才算整拍跳过，这时不读 HL。
    const blockers = new Map<ModelSlot, RoutineBlocker | null>();
    for (const slot of new Set(routines.map(({ routine }) => routine.modelSlot))) {
      blockers.set(slot, routineBlocker({ enabled: true, ...(await context.activation(slot)) }));
    }
    const blocked = (routine: Routine) => (blockers.get(routine.modelSlot) ?? null) !== null;
    if (routines.every(({ routine }) => blocked(routine))) {
      return { kind: "skipped", blocker: blockers.get(routines[0]!.routine.modelSlot)! };
    }

    const now = this.deps.now();
    const checkedAt = now.toISOString();
    const outcomes: RoutineCheckOutcome[] = [];
    const hasConnectorConditions = routines.some(({ trigger }) =>
      trigger.conditions.some(isConnectorCondition),
    );
    const ports = hasConnectorConditions ? await context.connectors() : null;
    const due = routines.filter(({ routine }) => {
      if (blocked(routine)) {
        outcomes.push({ routineId: routine.routineId, kind: "blocked" });
        return false;
      }
      if (ports !== null && !this.connectionsUsable(routine, ports.closed)) {
        // 不生效：不读；条件状态回基线，恢复后首检只定基线（ADR-0297 §6，错过即跳过）
        db.conditionStates.resetRoutineToBaseline(routine.routineId);
        outcomes.push({ routineId: routine.routineId, kind: "blocked" });
        return false;
      }
      if (isCheckDue(routine, intervalMin, now)) return true;
      outcomes.push({ routineId: routine.routineId, kind: "backoff" });
      return false;
    });

    const reads = new TickReads();
    const readers = context.readers();
    const owner = context.owner();
    const candleStarts = this.candleWindowStarts(due, intervalMin, now);
    const connectorReads =
      ports === null
        ? null
        : {
            ports,
            windowEnds: calendarWindowEnds(due, now),
            mailboxStarts: this.mailboxStarts(due),
          };
    const readings = await Promise.allSettled(
      due.map(({ trigger }) =>
        this.readingFor(trigger, {
          reads,
          readers,
          owner,
          candleStarts,
          checkedAt,
          intervalMin,
          connectorReads,
        }),
      ),
    );
    // 撞上待重新授权的连接：推送所有者（连接级去重，同一拍多条 Routine 只推一次）
    const reauth = new Map<string, Connection>();
    for (const reading of readings) {
      if (reading.status === "rejected" && reading.reason instanceof ConnectionNeedsReauthError) {
        reauth.set(reading.reason.connection.connectionId, reading.reason.connection);
      }
    }
    for (const connection of reauth.values()) {
      await ports?.needsReauth(connection).catch(() => undefined);
    }

    for (const [index, { routine }] of due.entries()) {
      const reading = readings[index]!;
      // 读数期间（await 让出了 DO）被改 / 关 / 删：这一拍的读数作废，免得把旧条件的状态写回新条件。
      const current = db.routines.get(routine.routineId);
      if (current === null || !current.enabled || current.updatedAt !== routine.updatedAt) {
        outcomes.push({ routineId: routine.routineId, kind: "discarded" });
        continue;
      }
      if (reading.status === "rejected") {
        const error = checkErrorOf(reading.reason);
        db.routines.recordCheck(routine.routineId, error);
        outcomes.push({ routineId: routine.routineId, kind: "failed", error });
        continue;
      }
      outcomes.push(await this.settleRoutine(current, reading.value, checkedAt, context, ports));
    }
    return { kind: "checked", routines: outcomes };
  }

  /** 评估一条 Routine 的全部条件；命中先派活、再落条件状态（派活失败宁可下一拍再报一次，不丢命中）。 */
  private async settleRoutine(
    routine: Routine,
    reading: CheckReading,
    checkedAt: string,
    context: CheckTickContext,
    ports: ConditionConnectorPorts | null,
  ): Promise<RoutineCheckOutcome> {
    const { db } = this.deps;
    const trigger = routine.trigger as ConditionTrigger;
    const states = new Map(
      db.conditionStates.listByRoutine(routine.routineId).map((state) => [state.idx, state]),
    );
    const evaluations = trigger.conditions.map((condition, idx) =>
      evaluate(condition, runtimeStateOf(states.get(idx) ?? null), reading),
    );
    // 不可训练内容只进不训练的模型（ADR-0299 §5 第 2 条）：不是时日程的 (b)（日程 id / 日历 id）、邮件的发件地址不进快照
    const onlyStructured = ports !== null && !ports.noTrainingModel(routine);
    const hits = evaluations.flatMap((evaluation, idx) =>
      hitOf(trigger.conditions[idx]!, evaluation, idx, checkedAt, onlyStructured),
    );

    let runId: string | null = null;
    if (hits.length > 0) {
      runId = this.deps.newRunId();
      try {
        await context.submit(routine, runId, hits);
      } catch (error) {
        // 读生效式与派活之间凭证变了：同「不生效」。其余派活失败也只作废这一条、不拖垮同拍的别的 Routine。两种都不动条件
        // 状态（下一拍照报）。
        return {
          routineId: routine.routineId,
          kind: error instanceof RunRejectedError ? "discarded" : "submit_failed",
        };
      }
      // 派活让出了 DO：期间被改 / 关 / 删的，条件状态已按新触发器重建，不能拿旧条件的结果盖回去。
      const current = db.routines.get(routine.routineId);
      if (current === null || current.updatedAt !== routine.updatedAt) {
        return { routineId: routine.routineId, kind: "hit", runId };
      }
    }
    for (const [idx, evaluation] of evaluations.entries()) {
      db.conditionStates.save({
        routineId: routine.routineId,
        idx,
        armed: evaluation.nextState.armed,
        baselinePending: evaluation.nextState.baselinePending,
        snapshot: evaluation.nextState.snapshot,
      });
    }
    db.routines.recordCheck(routine.routineId, null);
    return runId === null
      ? { routineId: routine.routineId, kind: "miss" }
      : { routineId: routine.routineId, kind: "hit", runId };
  }

  /** connector 条件引用的连接对所属 bot 可用（ADR-0297 §6）。 */
  private connectionsUsable(routine: Routine, closed: ReadonlySet<string>): boolean {
    const { db } = this.deps;
    return conditionConnectionsUsable(routine.trigger, {
      connections: this.deps.connectors.list(),
      grants: this.deps.connectors.grantsForBot(routine.botId),
      closed,
    });
  }

  /** 每个 Gmail 连接这一拍的增量起点：到期 Routine 里引用它的收到邮件条件的最小游标（定基线的条件不算；全都要定基线 → null）。 */
  private mailboxStarts(
    due: readonly { readonly routine: Routine; readonly trigger: ConditionTrigger }[],
  ): ReadonlyMap<string, string | null> {
    const starts = new Map<string, string | null>();
    for (const { routine, trigger } of due) {
      const states = new Map(
        this.deps.db.conditionStates
          .listByRoutine(routine.routineId)
          .map((state) => [state.idx, runtimeStateOf(state)]),
      );
      for (const [idx, condition] of trigger.conditions.entries()) {
        if (condition.kind !== "email_received") continue;
        const state = states.get(idx);
        const cursor =
          state === undefined || state.baselinePending ? null : (state.snapshot?.historyId ?? null);
        const current = starts.get(condition.connectionId) ?? null;
        starts.set(
          condition.connectionId,
          cursor === null
            ? current
            : current === null || historyAfter(current, cursor)
              ? cursor
              : current,
        );
      }
    }
    return starts;
  }

  private nextTick(intervalMin: CheckInterval): string {
    return nextCheckAt(this.deps.ownerId(), intervalMin, this.deps.now()).toISOString();
  }

  /**
   * 价格穿越要读的 1m K 线起点（按币取最早的那条条件的窗口起点 `priceWindowStart`，对齐到分钟——同一分钟内各所有者的请求体
   * 一致，colo 缓存才命中）；评估器再按各自窗口裁。
   */
  private candleWindowStarts(
    due: readonly { readonly routine: Routine; readonly trigger: ConditionTrigger }[],
    intervalMin: CheckInterval,
    now: Date,
  ): ReadonlyMap<string, number> {
    const starts = new Map<string, number>();
    for (const { routine, trigger } of due) {
      const states = new Map(
        this.deps.db.conditionStates
          .listByRoutine(routine.routineId)
          .map((state) => [state.idx, runtimeStateOf(state)]),
      );
      for (const [idx, condition] of trigger.conditions.entries()) {
        if (condition.kind !== "price_cross") continue;
        const start = priceWindowStart(
          states.get(idx)?.snapshot ?? null,
          now.getTime(),
          intervalMin,
        );
        const aligned = start - (start % MINUTE_MS) - MINUTE_MS;
        starts.set(condition.coin, Math.min(starts.get(condition.coin) ?? aligned, aligned));
      }
    }
    return starts;
  }

  /** 一条 Routine 的读数：只读它的条件用得到的数据源；任一源失败即整条失败（这一拍不判）。 */
  private async readingFor(
    trigger: ConditionTrigger,
    tick: TickReadContext,
  ): Promise<CheckReading> {
    const { reads, readers, owner, checkedAt } = tick;
    const needs = sourcesOf(trigger.conditions);

    const [candles, account, funding, calendars, mailboxes] = await Promise.all([
      needs.candleCoins.size === 0
        ? undefined
        : Promise.all(
            [...needs.candleCoins].map(async (coin) => {
              const startTime = tick.candleStarts.get(coin) ?? Date.parse(checkedAt);
              const endTime = Date.parse(checkedAt);
              const rows = await reads.once(`candles:${coin}`, () =>
                readers.candles({
                  coin,
                  startTime,
                  // 对齐到下一分钟起点：同一分钟内请求体一致（colo 缓存键），也包住正在走的那根。
                  endTime: endTime - (endTime % MINUTE_MS) + MINUTE_MS,
                }),
              );
              return [coin, rows] as const;
            }),
          ).then((entries) => new Map(entries)),
      needs.account
        ? this.accountReading(reads, readers, owner, needs.marginRatio, checkedAt)
        : undefined,
      needs.funding
        ? reads
            .once("fundingRates", () => readers.fundingRates())
            .then((hourlyRates) => ({ dataTime: checkedAt, hourlyRates }))
        : undefined,
      needs.calendars.size === 0 ? undefined : this.calendarReadings(needs.calendars, tick),
      needs.mailboxes.size === 0 ? undefined : this.mailboxReadings(needs.mailboxes, tick),
    ]);
    return {
      checkedAt,
      intervalMin: tick.intervalMin,
      ...(candles === undefined ? {} : { candles }),
      ...(account === undefined ? {} : { account }),
      ...(funding === undefined ? {} : { funding }),
      ...(calendars === undefined ? {} : { calendars }),
      ...(mailboxes === undefined ? {} : { mailboxes }),
    };
  }

  /** 读数前核连接：生效式已挡掉不存在 / 断开的，这里只剩读数期间被断开的竞态；待重新授权 → 检查失败。 */
  private readableConnection(connectionId: string): Connection {
    const connection = this.deps.connectors.get(connectionId);
    if (connection === null || connection.status === "disconnected") {
      throw new ConnectorToolError("connection_unavailable", "connection is not available");
    }
    if (connection.status === "needs_reauth") throw new ConnectionNeedsReauthError(connection);
    return connection;
  }

  /** 读的途中刷新失败把连接转成了待重新授权：改抛 `ConnectionNeedsReauthError`。 */
  private reauthOr(connectionId: string, error: unknown): never {
    const now = this.deps.connectors.get(connectionId);
    if (now?.status === "needs_reauth") throw new ConnectionNeedsReauthError(now);
    throw error;
  }

  /**
   * 收到邮件的读（ADR-0297 §2 / §4）：每个 Gmail 连接这一拍只读一次增量（`TickReads` 去重，起点按连接取到期条件的最小游标）。连接待重新授权 →
   * 抛 `ConnectionNeedsReauthError`（检查失败）。
   */
  private async mailboxReadings(
    connectionIds: ReadonlySet<string>,
    tick: TickReadContext,
  ): Promise<ReadonlyMap<string, MailboxReading>> {
    const { connectorReads, reads, checkedAt } = tick;
    if (connectorReads === null) throw new Error("connector reads not prepared");
    const entries = await Promise.all(
      [...connectionIds].map(async (connectionId) => {
        const connection = this.readableConnection(connectionId);
        const startHistoryId = connectorReads.mailboxStarts.get(connectionId) ?? null;
        try {
          const reading = await reads.once(`mailbox:${connectionId}`, () =>
            connectorReads.ports.mailboxDelta(connection, { startHistoryId, checkedAt }),
          );
          return [connectionId, reading] as const;
        } catch (error) {
          return this.reauthOr(connectionId, error);
        }
      }),
    );
    return new Map(entries);
  }

  /**
   * 日程临近的读（ADR-0297 §2）：每个连接的每个日历这一拍只读一次（`TickReads` 去重，窗口按连接取各条件最大提前量）。连接待重新授权 →
   * 抛 `ConnectionNeedsReauthError`（检查失败）。
   */
  private async calendarReadings(
    needs: ReadonlyMap<string, ReadonlySet<string>>,
    tick: TickReadContext,
  ): Promise<ReadonlyMap<string, CalendarConnectionReading>> {
    const { connectorReads, reads, checkedAt } = tick;
    if (connectorReads === null) throw new Error("connector reads not prepared");
    const entries = await Promise.all(
      [...needs.entries()].map(async ([connectionId, calendarIds]) => {
        const connection = this.deps.connectors.get(connectionId);
        // 生效式已挡掉不存在 / 断开的；这里只剩读数期间被断开的竞态
        if (connection === null || connection.status === "disconnected") {
          throw new ConnectorToolError("connection_unavailable", "connection is not available");
        }
        if (connection.status === "needs_reauth") throw new ConnectionNeedsReauthError(connection);
        const timeMax = connectorReads.windowEnds.get(connectionId) ?? checkedAt;
        const calendars = await Promise.all(
          [...calendarIds].map(async (calendarId) => {
            try {
              const page = await reads.once(`calendar:${connectionId}:${calendarId}`, () =>
                connectorReads.ports.calendarEvents(connection, {
                  calendarId,
                  timeMin: checkedAt,
                  timeMax,
                }),
              );
              return [calendarId, page] as const;
            } catch (error) {
              // 读的途中刷新失败把连接转成了待重新授权
              const now = this.deps.connectors.get(connectionId);
              if (now?.status === "needs_reauth") throw new ConnectionNeedsReauthError(now);
              throw error;
            }
          }),
        );
        return [connectionId, { dataTime: checkedAt, calendars: new Map(calendars) }] as const;
      }),
    );
    return new Map(entries);
  }

  /** 仓位（szi + 强平距离）+ 按需的保证金率（账户模式汇总）；读与换算都在 `MarketConditionReader` 的实现里（perps / portfolio），这里只按拍去重。 */
  private async accountReading(
    reads: TickReads,
    readers: MarketConditionReader,
    owner: Address,
    withMarginRatio: boolean,
    checkedAt: string,
  ): Promise<AccountReading> {
    const [positions, marginRatio] = await Promise.all([
      reads.once("positions", () => readers.positions(owner)),
      withMarginRatio ? reads.once("marginRatio", () => readers.marginRatio(owner)) : null,
    ]);
    return { dataTime: checkedAt, positions, marginRatio };
  }
}

/** 条件 → 要读的数据源。 */
function sourcesOf(conditions: readonly Condition[]) {
  /** 连接 id → 要读的日历 id。 */
  const calendars = new Map<string, Set<string>>();
  /** 要读增量的 Gmail 连接 id。 */
  const mailboxes = new Set<string>();
  const candleCoins = new Set<string>();
  let account = false;
  let marginRatio = false;
  let funding = false;
  for (const condition of conditions) {
    switch (condition.kind) {
      case "price_cross":
        candleCoins.add(condition.coin);
        break;
      case "liquidation_distance":
      case "position_change":
        account = true;
        break;
      case "margin_ratio":
        account = true;
        marginRatio = true;
        break;
      case "funding_rate":
        funding = true;
        // held / 不利方向要知道持仓
        if (condition.target.scope === "held" || condition.side === "adverse") account = true;
        break;
      case "calendar_upcoming": {
        const ids = calendars.get(condition.connectionId) ?? new Set<string>();
        for (const id of condition.calendarIds) ids.add(id);
        calendars.set(condition.connectionId, ids);
        break;
      }
      case "email_received":
        mailboxes.add(condition.connectionId);
        break;
    }
  }
  return { candleCoins, account, marginRatio, funding, calendars, mailboxes };
}

/** 每个连接这一拍的读取窗口终点：到期 Routine 里引用它的日程临近条件的最大提前量（同一拍各 Routine 读同一个窗口，去重才成立）。 */
function calendarWindowEnds(
  due: readonly { readonly trigger: ConditionTrigger }[],
  now: Date,
): ReadonlyMap<string, string> {
  const leads = new Map<string, number>();
  for (const { trigger } of due) {
    for (const condition of trigger.conditions) {
      if (condition.kind !== "calendar_upcoming") continue;
      leads.set(
        condition.connectionId,
        Math.max(leads.get(condition.connectionId) ?? 0, condition.leadMin),
      );
    }
  }
  return new Map(
    [...leads.entries()].map(([connectionId, leadMin]) => [
      connectionId,
      new Date(now.getTime() + leadMin * MINUTE_MS).toISOString(),
    ]),
  );
}

function hitOf(
  condition: Condition,
  evaluation: ConditionEvaluation,
  conditionIndex: number,
  checkedAt: string,
  onlyStructured: boolean,
): RunHit[] {
  if (!evaluation.hit || evaluation.observed === null) return [];
  const events =
    evaluation.events === undefined
      ? undefined
      : onlyStructured
        ? withoutShortIdentifiers(evaluation.events)
        : [...evaluation.events];
  const emails =
    evaluation.emails === undefined
      ? undefined
      : onlyStructured
        ? withoutSenders(evaluation.emails)
        : [...evaluation.emails];
  return [
    {
      conditionIndex,
      kind: condition.kind,
      coin: evaluation.coin,
      observed: evaluation.observed,
      threshold: evaluation.threshold,
      checkedAt,
      dataTime: evaluation.dataTime,
      ...(events === undefined ? {} : { events }),
      ...(emails === undefined ? {} : { emails }),
    },
  ];
}
