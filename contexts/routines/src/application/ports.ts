import type { Address } from "@sigla/shared-kernel/server";

import type {
  MinuteCandle,
  PositionReading,
} from "../domain/calculators/routine/conditionEvaluator";
import type {
  ConnectorConnectionFact,
  ConnectorGrantFact,
} from "../domain/value-objects/routine/connectorFacts";
import type {
  RoutineOwnerStatus,
  RoutineRunView,
  RoutineSourceRunFacts,
  RunRejectReason,
} from "../domain/value-objects/routine/hostVocab";

// routines 声明的端口（ADR-0327 规则一 / 规则四）：Routine 要的核心 / 其它能力 / 交易环境的事实，一律声明成本 context 的端口，由 `apps/bot`
// 组合根实现并注入。routines 不 import 核心、connectors、skills、trade-execution。

/**
 * 派活被拒：没有可用的模型接入（凭证失效 / 额度耗尽 / 熔断 / 存储满）。`RoutineRunLauncher` 的实现把核心的拒绝转成它。
 * 与核心聊天协议的拒绝原因同值；到点 / 检查 / 来件三个入口都按「不生效」处理（原因按此刻重算），不起 Run。
 */
export class RunRejectedError extends Error {
  readonly reason: RunRejectReason;

  constructor(reason: RunRejectReason) {
    super(reason);
    this.name = "RunRejectedError";
    this.reason = reason;
  }
}

/** 宿主（核心 bot）的事实：Bot 名单、所有者状态、Routine 产生的 Run 记录。 */
export interface RoutineHost {
  /** 这个 bot 存在（Routine 增删改与列表都先核它）。 */
  botExists(botId: string): boolean;
  /** 所有者状态；还没有所有者行 → null。 */
  ownerStatus(): RoutineOwnerStatus | null;
  /** 这条 Routine 最近产生的 Run（新到旧，含 tool 调用元数据），详情页与「上次执行」读它。 */
  recentRuns(routineId: string, limit: number): readonly RoutineRunView[];
  /** 这个 Run 还在（webhook 来件的 Run 被清掉 / 没落库时判 stale）。 */
  runExists(runId: string): boolean;
  /** 来源 Run 的持久污染位；查不到 → null（按不干净处理）。 */
  sourceRun(runId: string): RoutineSourceRunFacts | null;
  /** 这条 Routine 有没有正在跑的 Run（webhook 串行队列判忙）。 */
  hasRunningRun(routineId: string): boolean;
  /** 删 Routine 后，把 Run 上指向它的 `routine_id` 置空（Run 保留；原外键 `ON DELETE SET NULL` 的应用层替身）。 */
  detachRoutine(routineId: string): void;
}

/** connector 条件读的连接事实（实现用 `@sigla/connectors/server` 的连接仓储）。 */
export interface ConnectorConditionReader {
  list(): readonly ConnectorConnectionFact[];
  get(connectionId: string): ConnectorConnectionFact | null;
  /** 一个 bot 对各连接的授予。 */
  grantsForBot(botId: string): readonly ConnectorGrantFact[];
}

/**
 * 条件检查读的市场 / 账户事实（ADR-0327 规则三：routines 不依赖交易 context）：实现用 `@sigla/trade-execution/server` 的 HL 读（市场级读走 colo 缓存），
 * 强平距离 / 保证金率的换算用 perps / portfolio 的同一份公式（与 App 账户卡同口径）。每个检查节拍由 `CheckTickContext.readers()` 取一份，
 * 实现自己保证同一拍内的读不重复打上游。
 */
export interface MarketConditionReader {
  /** 一个币的 1m K 线（升序）；`endTime` 已对齐到下一分钟起点（同一分钟内请求体一致，colo 缓存键）。 */
  candles(input: {
    readonly coin: string;
    readonly startTime: number;
    readonly endTime: number;
  }): Promise<readonly MinuteCandle[]>;
  /** 全部 perp 币的当前小时 funding（比值，正 = 多付空），按币。 */
  fundingRates(): Promise<ReadonlyMap<string, string>>;
  /** 主 DEX 的非空仓位（szi + 强平距离，mark 取最新 assetCtxs），按币。 */
  positions(owner: Address): Promise<ReadonlyMap<string, PositionReading>>;
  /** 账户保证金率（比值，与 App 账户卡同口径）；算不出 → null。 */
  marginRatio(owner: Address): Promise<string | null>;
}
