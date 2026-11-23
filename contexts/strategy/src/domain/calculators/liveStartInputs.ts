import BigNumber from "bignumber.js";

import type { TimeRange } from "../archive/coverage";
import { TIMEFRAME_MS } from "../value-objects/timeframe";

// 开实盘时所有者能改的两项输入（初始资金、回撤上限）的判定（spec §11.2）：服务端启动预检与 App 开实盘的设置步共用一份
//（SIGLA-2043 / 2053）。另有开实盘所用回测的样本偏少判定（spec §11.1，SIGLA-2271）。

/** 开实盘时和初始资金有关的上限（null = 没读到，不判）。 */
export interface LiveCapitalLimits {
  /** 主账户可用 USDC（HL 读到的）。 */
  readonly availableUsdc: string | null;
  /** 所有者 Trading Policy 的单笔名义上限（USD）。 */
  readonly maxOrderNotionalUsd: string | null;
  /** 所有者 Trading Policy 的当日名义上限（USD）。 */
  readonly maxDailyNotionalUsd: string | null;
}

/** 单笔名义 = 初始资金 × 杠杆；一天开平各一次 = 两倍单笔名义。 */
export function liveNotional(
  capital: string,
  leverage: number,
): { readonly orderNotional: string; readonly roundTripNotional: string } {
  const notional = new BigNumber(capital).times(leverage);
  return { orderNotional: notional.toFixed(), roundTripNotional: notional.times(2).toFixed() };
}

/**
 * 开实盘的资金类检查（SIGLA-2043 / 2053）：余额不够、单笔名义超上限挡启动；当日额度装不下一次开平只是警告。改初始资金时 App 的
 * 设置步即时校验也用它。
 */
export function liveCapitalCheck(
  capital: string,
  leverage: number,
  limits: LiveCapitalLimits,
): {
  readonly orderNotional: string;
  readonly roundTripNotional: string;
  readonly insufficientUsdc: boolean;
  readonly orderNotionalExceeded: boolean;
  readonly dailyNotionalLow: boolean;
} {
  const notional = liveNotional(capital, leverage);
  return {
    ...notional,
    insufficientUsdc:
      limits.availableUsdc !== null && new BigNumber(limits.availableUsdc).lt(capital),
    orderNotionalExceeded:
      limits.maxOrderNotionalUsd !== null &&
      new BigNumber(notional.orderNotional).gt(limits.maxOrderNotionalUsd),
    dailyNotionalLow:
      limits.maxDailyNotionalUsd !== null &&
      new BigNumber(notional.roundTripNotional).gt(limits.maxDailyNotionalUsd),
  };
}

/** 实盘回撤上限的允许范围：5%–90%（含边界）。 */
export function liveDrawdownInRange(maxDrawdownPct: string): boolean {
  const value = new BigNumber(maxDrawdownPct);
  return value.isFinite() && value.gte(5) && value.lte(90);
}

/**
 * 回测样本偏少的阈值（SIGLA-2271，2026-11-12 大佬确认）：交易笔数不到 30，或数据段不到 90 天，任一条即偏少。只提示、不拦启动。
 * 15m 现在只有约 7 周历史（spec §6），15m 策略会一律被提示。
 */
const SMALL_SAMPLE_MIN_TRADES = 30;
const SMALL_SAMPLE_MIN_DAYS = 90;

/** 开实盘所用那次回测的样本量：数据段天数（只计满一天的）、已平仓交易笔数、是否偏少。 */
export interface BacktestSample {
  readonly days: number;
  readonly tradeCount: number;
  readonly small: boolean;
}

/** 回测样本量（`range` = 实际用到的数据段，`tradeCount` = 回测摘要里的已平仓交易笔数）。 */
export function backtestSample(range: TimeRange, tradeCount: number): BacktestSample {
  const day = TIMEFRAME_MS["1d"];
  const periodMs = Math.max(0, range.to - range.from);
  // 天数是整数计数，不是金融值；按满一天整除
  const days = (periodMs - (periodMs % day)) / day;
  return {
    days,
    tradeCount,
    small: tradeCount < SMALL_SAMPLE_MIN_TRADES || periodMs < SMALL_SAMPLE_MIN_DAYS * day,
  };
}
