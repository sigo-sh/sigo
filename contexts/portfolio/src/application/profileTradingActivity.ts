// 个人主页「交易表现」下半部的读模型形状与「没交易过」判据（SIGLA-2088）。取数在
// `headless/hooks/useProfileTradingActivity`；判据是纯函数，两壳渲染期经 `@sigla/portfolio/shell` 调。
import type { ClosedTradeRow } from "../domain/calculators/ProfileTradeHistory";
import type {
  PortfolioBalanceActivityRow,
  PortfolioPositionActivityRow,
} from "./PortfolioActivityData";

export type ProfileReadStatus = "loading" | "error" | "ready";

export interface ProfileTradingActivity {
  readonly perps: {
    readonly status: ProfileReadStatus;
    readonly rows: ReadonlyArray<PortfolioPositionActivityRow>;
  };
  /** 现货持仓（不含 USDC 余额：它是现金，不是一笔「持仓」）。 */
  readonly spot: {
    readonly status: ProfileReadStatus;
    readonly rows: ReadonlyArray<PortfolioBalanceActivityRow>;
  };
  readonly closed: {
    readonly status: ProfileReadStatus;
    readonly rows: ReadonlyArray<ClosedTradeRow>;
  };
  /** 近 30 日成交笔数；成交读失败 / 未到位为 `undefined`，不印 0 冒充。 */
  readonly trades30d: number | undefined;
}

/**
 * 「没交易过」= 持仓、成交都读到了且全空、近 30 日零成交。还在加载 / 读失败不算——不拿未知冒充没交易。
 * 个人主页据此给空态（本人引导「和 Bot 聊开第一笔」）。
 */
export function hasNoTrades(activity: ProfileTradingActivity): boolean {
  return (
    activity.perps.status === "ready" &&
    activity.spot.status === "ready" &&
    activity.closed.status === "ready" &&
    activity.perps.rows.length === 0 &&
    activity.spot.rows.length === 0 &&
    activity.closed.rows.length === 0 &&
    activity.trades30d === 0
  );
}
