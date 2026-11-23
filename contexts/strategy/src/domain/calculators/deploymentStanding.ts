import BigNumber from "bignumber.js";

import type { Deployment, DeploymentEvent } from "../entities/deployment";
import type { Direction } from "../signal/dsl";
import type { DailyPnl } from "./deploymentPerformance";

// 部署当前的状况（SIGLA-1882 / SIGLA-1884，两壳共用）：部署页顶部的权益收益、自峰值回撤，以及回撤离上限还有多远；
// 暂停中的部署能不能直接恢复（决定恢复按钮与横幅，服务端恢复时仍会再判一次）；每日盈亏图上方的最好 / 最差 / 上涨天数。
// 金额全程 BigNumber，百分比出 4 位小数（同 `deploymentPerformance`）。

const PCT_DECIMALS = 4;

export interface DeploymentStandingInput {
  readonly initialCapital: string;
  /** 当前权益（`DeploymentAccount.equity`）。 */
  readonly equity: string;
  /** 启动以来最高的收盘权益（`Deployment.peakEquity`）。 */
  readonly peakEquity: string;
  /** 回撤上限（%）；null = 不设。 */
  readonly maxDrawdownPct: string | null;
}

export interface DeploymentStanding {
  /** 权益相对初始资金的收益（%）。 */
  readonly returnPct: string;
  /** 权益 − 初始资金（USDC）。 */
  readonly returnAbs: string;
  /** 权益相对最高收盘权益的回撤（%，≥ 0）。 */
  readonly drawdownPct: string;
  /** 回撤占上限的比例（%）；不设上限为 null。 */
  readonly capUsedPct: string | null;
  /** 收盘权益跌到这里就触发回撤上限、自动停止（峰值 × (1 − 上限%)）；不设上限或没有可比峰值为 null。 */
  readonly stopEquity: string | null;
}

export function deploymentStanding(input: DeploymentStandingInput): DeploymentStanding {
  const initial = new BigNumber(input.initialCapital);
  const equity = new BigNumber(input.equity);
  // 峰值只在收盘时更新，两根之间权益可能已高过它：按更高的那个算，回撤不出负数
  const peak = BigNumber.max(input.peakEquity, equity);
  // 峰值不为正（上游缺数）：没有可比的高点，回撤记 0，不把 NaN 交给界面
  const drawdown = peak.gt(0) ? peak.minus(equity).div(peak).times(100) : new BigNumber(0);
  const cap = input.maxDrawdownPct;
  return {
    returnPct: equity.minus(initial).div(initial).times(100).toFixed(PCT_DECIMALS),
    returnAbs: equity.minus(initial).toFixed(),
    drawdownPct: drawdown.toFixed(PCT_DECIMALS),
    capUsedPct: cap === null ? null : drawdown.div(cap).times(100).toFixed(PCT_DECIMALS),
    stopEquity:
      cap === null || !peak.gt(0)
        ? null
        : peak.times(new BigNumber(100).minus(cap)).div(100).toFixed(),
  };
}

/**
 * 暂停中的部署怎么恢复（spec §11.5 / §11.6）。服务端恢复时看的是当下状况——还有没查清的下单结果、委托在不在有效期、仓位有没有
 * 偏差——不看当初的暂停原因（原因不会随状况好转而改），所以这里不把恢复锁死，只决定先走哪条路、提醒什么：
 * - 仓位偏差：先在「记录 vs 交易所」两边之间二选一（按实际仓位继续，或停止）；
 * - 委托快到期 / 已失效、下单结果没查清、kill switch 拉着（SIGLA-2051）：照常可以点恢复，旁边提醒要先续期 / 重新授权 / 等对账 /
 *   在 Bot 设置里解除，没好转时服务端回 409 再说明；
 * - 其余（用户暂停、连续出错、连续被拒、30 天没打开 App）：直接恢复。
 */
export type ResumeGate =
  | { readonly kind: "none" }
  | { readonly kind: "review_drift" }
  | {
      readonly kind: "resume";
      readonly caution:
        "delegation_expiring" | "delegation_revoked" | "unknown" | "kill_switch" | null;
    };

export function resumeGate(deployment: Pick<Deployment, "status" | "pauseReason">): ResumeGate {
  if (deployment.status !== "paused" || deployment.pauseReason === null) return { kind: "none" };
  switch (deployment.pauseReason) {
    case "drift":
      return { kind: "review_drift" };
    case "delegation_expiring":
    case "delegation_revoked":
    case "unknown":
    case "kill_switch":
      return { kind: "resume", caution: deployment.pauseReason };
    case "user":
    case "errors":
    case "dormant":
    case "rejections":
      return { kind: "resume", caution: null };
  }
}

/**
 * 运行中的部署是否卡在等行情（SIG-220）：最近一条 `bars_missing` 带 `waiting`，且游标还没推进到它等的那根（`from`）。
 * 游标到了 `from` 或更晚即解除；暂停 / 停止的部署不提示。返回在等的那根的开盘时刻。
 */
export function marketDataWait(
  deployment: Pick<Deployment, "status" | "cursor">,
  events: readonly DeploymentEvent[],
): { readonly from: number } | null {
  if (deployment.status !== "running") return null;
  const missing = events.find(
    (event): event is Extract<DeploymentEvent, { kind: "bars_missing" }> =>
      event.kind === "bars_missing",
  );
  if (missing?.waiting !== true || deployment.cursor >= missing.from) return null;
  return { from: missing.from };
}

export interface DailyPnlSummary {
  /** 盈亏最多的一天；还没有一天为 null。 */
  readonly best: string | null;
  readonly worst: string | null;
  /** 盈亏大于 0 的天数（0 不算上涨）。 */
  readonly upDays: number;
  readonly days: number;
}

export function dailyPnlSummary(daily: readonly DailyPnl[]): DailyPnlSummary {
  let best: BigNumber | null = null;
  let worst: BigNumber | null = null;
  let upDays = 0;
  for (const { pnl } of daily) {
    const value = new BigNumber(pnl);
    if (best === null || value.gt(best)) best = value;
    if (worst === null || value.lt(worst)) worst = value;
    if (value.gt(0)) upDays += 1;
  }
  return {
    best: best === null ? null : best.toFixed(),
    worst: worst === null ? null : worst.toFixed(),
    upDays,
    days: daily.length,
  };
}

/** 有符号数量（多正空负，实盘仓位偏差事件里的口径）→ 方向与数量；0 = 没有仓位（方向为 null）。 */
export function signedPosition(signed: string): {
  readonly direction: Direction | null;
  readonly size: string;
} {
  const size = new BigNumber(signed);
  if (size.isZero()) return { direction: null, size: "0" };
  return { direction: size.isPositive() ? "long" : "short", size: size.abs().toFixed() };
}

/** 仓位偏差一边的仓位：有符号数量（多正空负，空仓 "0"）与开仓价（空仓或不知道为 null）。 */
export interface DriftPosition {
  readonly size: string;
  readonly entryPrice: string | null;
}

/**
 * 仓位偏差 sheet 的对比（SIGLA-2053，稿 `mobile-deployment-sheet-drift`）：部署记录 vs 交易所实际两边的方向与数量，哪几项不同
 *（数量按绝对值比，开仓价按数值比、空仓算「没有」），以及偏差怎么来的——交易所上没仓位了 = 在策略之外全平（数量 = 部署记录的
 * 仓位）；否则按差额的符号算买入 / 卖出（数量 = 差额绝对值）。
 */
export function positionDriftComparison(
  recorded: DriftPosition,
  actual: DriftPosition,
): {
  readonly recorded: ReturnType<typeof signedPosition>;
  readonly actual: ReturnType<typeof signedPosition>;
  readonly differs: {
    readonly side: boolean;
    readonly size: boolean;
    readonly entryPrice: boolean;
  };
  readonly change: { readonly kind: "bought" | "sold" | "closed"; readonly size: string };
} {
  const before = signedPosition(recorded.size);
  const after = signedPosition(actual.size);
  const priceOf = (position: typeof before, entryPrice: string | null) =>
    position.direction === null ? null : entryPrice;
  const beforePrice = priceOf(before, recorded.entryPrice);
  const afterPrice = priceOf(after, actual.entryPrice);
  const delta = new BigNumber(actual.size).minus(recorded.size);
  return {
    recorded: before,
    actual: after,
    differs: {
      side: before.direction !== after.direction,
      size: !new BigNumber(before.size).eq(after.size),
      entryPrice:
        beforePrice === null || afterPrice === null
          ? beforePrice !== afterPrice
          : !new BigNumber(beforePrice).eq(afterPrice),
    },
    change:
      after.direction === null
        ? { kind: "closed", size: before.size }
        : { kind: delta.isPositive() ? "bought" : "sold", size: delta.abs().toFixed() },
  };
}
