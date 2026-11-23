import { bucketStart } from "../archive/aggregation";
import type { TimeRange } from "../archive/coverage";
import type { MarketObservationCoverage } from "../archive/marketMinutes";
import {
  compareBacktestSamples,
  type BacktestSampleComparison,
} from "../calculators/backtestSampleComparison";
import type { BacktestError, BacktestResult } from "../engine/backtest";
import type { ParamDeclaration } from "../signal/dsl";
import type { StructuredStrategyDefinition } from "../structured/definition";
import type { RunConfig } from "../value-objects/runConfig";
import { TIMEFRAME_MS, type Timeframe } from "../value-objects/timeframe";

// 策略脚本的持久化对象（CONTEXT.md / spec §1）。全部归所有者，存在所有者自己的 DO 里；不属于任何 bot。

/** 策略脚本：名称与描述；代码在它的各个版本里。 */
export interface StrategyScript {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly createdAt: number;
}

/**
 * 出处（SIGLA-2187）：谁发起的——某个 Bot 的某个对话（AI 代写的版本、确认卡发起的部署），或所有者自己在策略页。只用于展示与
 * 筛选，归属不变：策略仍归所有者、不属于任何 Bot，删 Bot 不连带删策略（ADR-0224「前端呈现：归属 Bot」）。记出处之前的旧记录、
 * 以及没带 Bot 信息的编写入口调用为 null（不回填）。
 */
export type Provenance =
  /** `threadId` 为 null：调用方只给了 Bot、不在某段对话里发起的（SIGLA-2188）。 */
  | { readonly kind: "bot"; readonly botId: string; readonly threadId: string | null }
  | { readonly kind: "user" };

/** 所有者自己在策略页做的。 */
export const USER_PROVENANCE: Provenance = { kind: "user" };

/** 归属 Bot：建这条策略（第一版）的那个 Bot 与对话。模板建的、用户在策略页建的策略没有归属 Bot。 */
export interface StrategyBot {
  readonly botId: string;
  /** 建它的对话；不在某段对话里建的为 null。 */
  readonly threadId: string | null;
}

/** 编写入口带了 Bot 信息 → Bot 出处（没带对话的，对话记 null）；没带 → null（不知道是谁）。 */
export function botProvenance(
  bot: { readonly botId: string; readonly threadId?: string | undefined } | undefined,
): Provenance | null {
  return bot === undefined
    ? null
    : { kind: "bot", botId: bot.botId, threadId: bot.threadId ?? null };
}

/** 版本的来源：官方模板（记下模板 id，模板只增不删），或所有者 / AI 代写的脚本。 */
export type VersionOrigin =
  { readonly kind: "official_template"; readonly templateId: string } | { readonly kind: "user" };

/**
 * 策略版本：保存时固定、不可修改（spec §1）。同时存源码和转译产物（ADR-0225 第 4 条）：沙箱里执行的是产物，给人看、给 AI
 * 改的是源码。
 */
export interface StrategyVersion {
  readonly id: string;
  readonly scriptId: string;
  /** 该脚本内从 1 递增。 */
  readonly number: number;
  readonly createdAt: number;
  readonly dslVersion: number;
  readonly source: string;
  /** 转译产物（`domain/script/compileScript.ts`）。 */
  readonly compiled: string;
  /** 结构化版本的定义（SIG-197）；代码与旧模板版本省略。 */
  readonly definition?: StructuredStrategyDefinition;
  readonly origin: VersionOrigin;
  readonly params: readonly ParamDeclaration[];
  /** 谁存的这个版本（SIGLA-2187）；旧记录为 null。 */
  readonly provenance: Provenance | null;
}

export type StrategyVersionSummary = Omit<StrategyVersion, "source" | "compiled" | "definition">;

export function summarizeVersion(version: StrategyVersion): StrategyVersionSummary {
  const { source: _source, compiled: _compiled, definition: _definition, ...summary } = version;
  return summary;
}

/** 策略的归属 Bot = 第一版的 Bot 出处。 */
export function strategyBotOf(
  versions: readonly Pick<StrategyVersionSummary, "number" | "provenance">[],
): StrategyBot | null {
  const provenance = versions.find((version) => version.number === 1)?.provenance;
  return provenance?.kind === "bot"
    ? { botId: provenance.botId, threadId: provenance.threadId }
    : null;
}

/** 保存下来的运行配置：改它不产生新版本，回测时取快照。 */
export interface StoredRunConfig {
  readonly id: string;
  readonly scriptId: string;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly config: RunConfig;
}

/** 回测报告里存所有者 DO 的部分：摘要与小块字段（spec §4）。 */
export interface BacktestReport extends Omit<BacktestResult, BacktestDetailsKey> {
  /** 缺省为旧报告。新报告任一段缺收盘点时为 null。 */
  readonly sampleComparison?: BacktestSampleComparison | null;
  /** 本次引用的分钟行情来源及各币起始时刻；没有引用或旧报告时缺省。 */
  readonly marketObservationCoverage?: readonly MarketObservationCoverage[];
}

/** 回测报告里的大块：权益曲线、逐笔交易、成交、没成交的单子——存 R2，按回测 id 取（spec §4）。 */
export type BacktestDetails = Pick<BacktestResult, BacktestDetailsKey>;

type BacktestDetailsKey = "equityCurve" | "trades" | "fills" | "skippedOrders" | "notifications";

/** 引擎输出拆成存 DO 的报告与存 R2 的大块。 */
export function splitBacktestResult(
  result: BacktestResult,
  parameterCount: number,
): {
  readonly report: BacktestReport;
  readonly details: BacktestDetails;
} {
  const { equityCurve, trades, fills, skippedOrders, notifications, ...report } = result;
  return {
    report: { ...report, sampleComparison: compareBacktestSamples(result, parameterCount) },
    details: {
      equityCurve,
      trades,
      fills,
      skippedOrders,
      ...(notifications === undefined ? {} : { notifications }),
    },
  };
}

/**
 * 数据段是否比请求的区间缺了整根 K 线（spec §4「截断并在报告里注明」）：请求两端先按周期对齐——起点之后的第一根、终点时
 * 已收盘的最后一根——再和实际数据段比。终点落在还没收盘的那根里、起点不在周期边界上，都不算截断。
 */
export function isTruncated(requested: TimeRange, range: TimeRange, interval: Timeframe): boolean {
  const start = bucketStart(requested.from, interval);
  const firstBar = start === requested.from ? start : start + TIMEFRAME_MS[interval];
  return range.from > firstBar || range.to < bucketStart(requested.to, interval);
}

/** 「同一次回测」的身份（CONTEXT.md「回测」）：这几项都相同就复用已有结果（spec §4）。 */
export interface BacktestIdentity {
  readonly versionId: string;
  /** 运行配置的内容（不是 id：内容相同的两份配置是同一次回测）。 */
  readonly config: RunConfig;
  readonly range: TimeRange;
  /** 数据段里最后一条资金费的时刻：资金费可能比 K 线晚进归档，补齐之后不该再复用缺资金费的那次结果。 */
  readonly fundingThrough: number | null;
  readonly dataRevision: number | null;
  readonly engineVersion: string;
  readonly candleObservationDigest?: string;
}

/** 键按字母序排好的 JSON：同样内容得到同一个串（参数取值的键顺序不影响复用）。 */
function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value !== null && typeof value === "object") {
    const entries = Object.entries(value).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${canonicalJson(item)}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

/** 结果复用的键。 */
export function backtestReuseKey(identity: BacktestIdentity): string {
  // 报告口径独立于引擎：新请求须产出带样本对比的报告，旧记录仍可按 id 读取。
  return canonicalJson({ ...identity, reportVersion: 1 });
}

/** 运行配置内容的键：内容相同（参数取值的键顺序不同也算）就是同一份配置。 */
export function runConfigContentKey(config: RunConfig): string {
  return canonicalJson(config);
}

/** 一次回测：版本 + 运行配置快照 + 数据段 + 数据修订号 + 引擎版本 → 结果（spec §1 / §4）。 */
export interface BacktestRecord {
  readonly id: string;
  readonly versionId: string;
  readonly runConfigId: string;
  /** 发起时的运行配置快照（之后改配置不影响这条记录）。 */
  readonly config: RunConfig;
  /** 请求的区间 `[from, to)`；「最近 3 个月」这类相对区间已在发起时换算成具体时刻。 */
  readonly requestedRange: TimeRange;
  /**
   * 实际用到的数据段 `[from, to)`：首根开盘 → 末根收盘，即请求区间截到当时归档里有数据的部分（spec §4）；区间里没有
   * K 线时等于请求的区间。
   */
  readonly range: TimeRange;
  /** 数据段比请求的区间短（超出了可用数据，报告里注明）。 */
  readonly truncated: boolean;
  /** 用到的行情（K 线、资金费、市场参数）里最大的数据修订号；区间里没有数据为 null。按它读归档可复现。 */
  readonly dataRevision: number | null;
  /** 跑这次回测的引擎版本（失败的回测也记，spec §1）。 */
  readonly engineVersion: string;
  readonly createdAt: number;
  readonly outcome:
    | { readonly status: "completed"; readonly result: BacktestReport }
    | { readonly status: "failed"; readonly error: BacktestError };
}
