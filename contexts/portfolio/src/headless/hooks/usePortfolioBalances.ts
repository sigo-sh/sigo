// 余额行的窄读口（SIGLA-1075）—— 只订阅余额行真正依赖的三条来源：spot 账户帧（数量）、
// 持仓所在市场的 spot markPx（估值）、spot meta 拓扑（全称 / 精度 / Contract）。
//
// 只要余额行的消费方（mobile Assets 列表 / 资产详情）走这里，不走 `usePortfolioActivity`：
// 后者还订着持仓 / 挂单 / 成交 / 历史表 / 全市场 spot ctx 帧，任一推帧都会把余额表整表重渲。
// 行身份经 `createPortfolioBalanceRowCache` 跨轮稳定，只有真变的行换新对象。
import { useState } from "react";

import {
  worstFreshness,
  type Address,
  type FeedFreshness,
  type MarketDataDemand,
} from "@sigla/shared-kernel";
import {
  useSpotAssetCtxsFreshness,
  useSpotBalanceList,
  useSpotBalanceMarkPx,
  useSpotTokenDirectory,
} from "@sigla/spot";

import type { PortfolioBalanceActivityRow } from "../../application/PortfolioActivityData";
import { createPortfolioBalanceRowCache } from "../../application/portfolioBalanceRowCache";
import { projectPortfolioBalances } from "../../application/projectPortfolioBalances";
import { useSpotPnlBlankContext } from "./useSpotPnlBlankContext";

const NO_ROWS: ReadonlyArray<PortfolioBalanceActivityRow> = [];

export interface PortfolioBalancesRead {
  readonly balances: ReadonlyArray<PortfolioBalanceActivityRow>;
  /**
   * 余额行自己的读状态（SIGLA-1060）：只看 spot 账户帧这一条权威来源。壳据此分出加载中 / 读失败 /
   * 确实为空——不靠 `balances.length === 0` 反推。
   */
  readonly status: "loading" | "error" | "ready";
  /**
   * 余额表的新鲜度（ADR-0324）：数量来自 `spotState`、估值来自全市场 `spotAssetCtxs`，取两路**最差态**——
   * 任一路断流整表不新鲜。无地址时恒 `fresh`（没有数据可陈旧）。
   */
  readonly freshness: FeedFreshness;
}

export function usePortfolioBalances(
  user: Address | undefined,
  demand: MarketDataDemand,
): PortfolioBalancesRead {
  const spot = useSpotBalanceList(user, demand);
  const ctxsFreshness = useSpotAssetCtxsFreshness();
  const markPxFor = useSpotBalanceMarkPx(spot.balances, demand);
  const spotTokens = useSpotTokenDirectory(demand);
  const pnlBlank = useSpotPnlBlankContext(user, demand);
  const [rowCache] = useState(createPortfolioBalanceRowCache);
  const hasUser = user !== undefined;
  const balances = rowCache.reconcile(
    hasUser
      ? projectPortfolioBalances({
          balances: spot.balances,
          markPxFor,
          pnlBlank,
          tokenFor: (token) => spotTokens.tokenFor(token),
        }).balances
      : NO_ROWS,
  );
  return {
    balances,
    status: hasUser && spot.isLoading ? "loading" : hasUser && spot.isError ? "error" : "ready",
    freshness: hasUser ? worstFreshness(spot.freshness, ctxsFreshness) : "fresh",
  };
}
