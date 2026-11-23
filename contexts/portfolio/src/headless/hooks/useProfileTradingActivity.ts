// 个人主页「交易表现」下半部的窄读口（SIGLA-2088）：未平仓（永续 + 现货）、已平仓、近 30 日成交笔数。
// 只接这几条来源——不走 `usePortfolioActivity`（它还会带起挂单 / 资金费 / 历史单 / 转账 / 利息整扇读，
// 看别人主页不需要）。数据按地址直读 HL（ADR-0247），行格式与 Account 页同一份 `buildPositions` /
// `usePortfolioBalances`，公式在 `domain/calculators/ProfileTradeHistory`。
import { useState } from "react";

import {
  useAccountSummary,
  useAllPerpMarkets,
  useMarkPrices,
  usePerpsDexPositions,
  useUserFills,
} from "@sigla/perps";
import type { Address, MarketDataDemand } from "@sigla/shared-kernel";
import { useSpotTokenDirectory } from "@sigla/spot";

import type { ProfileTradingActivity } from "../../application/profileTradingActivity";
import { closedTradesOf, countTradesSince } from "../../domain/calculators/ProfileTradeHistory";
import { buildPositions } from "./usePortfolioActivity";
import { usePortfolioBalances } from "./usePortfolioBalances";

const DAY_MS = 86_400_000;
const TRADE_WINDOW_DAYS = 30;
const NO_FILLS: ReadonlyArray<never> = [];

export function useProfileTradingActivity(
  address: Address | undefined,
  demand: MarketDataDemand,
): ProfileTradingActivity {
  const positions = usePerpsDexPositions(address, demand);
  const markets = useAllPerpMarkets();
  // 持仓走 WS，没有失败通道；失败信号取账户快照 REST（同 `useAccountPositionsRead`），仅在尚无帧时算数。
  const summary = useAccountSummary(address, demand);
  const spotTokens = useSpotTokenDirectory(demand);
  const dexes = positions.data ?? [];
  const markPxByCoin = useMarkPrices(
    dexes.flatMap(({ account }) => account.getOpenPositions().map((p) => p.coin)),
    demand,
  );
  const balances = usePortfolioBalances(address, demand);
  const fills = useUserFills(address, demand);
  // 窗口终点随页面挂载定一次；成交帧更新不挪窗口，避免笔数随渲染抖动。
  const [now] = useState(Date.now);

  const marketByCoin = new Map(markets.markets.map((market) => [market.coin, market]));
  const perpRows = buildPositions({
    dexes,
    markets: marketByCoin,
    markPxByCoin,
    collateralSymbolFor: (token) => spotTokens.tokenFor(token)?.displayName,
  });
  const fillRows = fills.data ?? NO_FILLS;

  return {
    perps: {
      status:
        positions.data !== undefined && markets.isReady
          ? "ready"
          : summary.isError || markets.isError
            ? "error"
            : "loading",
      rows: perpRows,
    },
    spot: {
      status: balances.status,
      rows: balances.balances.filter((row) => row.coin !== "USDC" && row.value !== null),
    },
    closed: {
      status: fills.data !== undefined ? "ready" : fills.isError ? "error" : "loading",
      rows: closedTradesOf(fillRows),
    },
    trades30d:
      fills.data === undefined
        ? undefined
        : countTradesSince(fills.data, now - TRADE_WINDOW_DAYS * DAY_MS),
  };
}
