import { useEffect, useState } from "react";
import BigNumber from "bignumber.js";

import type { PerpMarket, PerpTrade, RecentTradesResult } from "@sigla/perps";

import { perpChartMarketView } from "../chartMarket";
import { ChartRecentTradesContent } from "../ChartRecentTradesView";

// Maestro 的 iOS tap settle 约 3 秒；待其支持 tap 后立即断言时恢复为短延迟。
const RECOVERY_DELAY_MS = 8_000;

function fixtureTrade(coin: string): PerpTrade {
  const timestamp = 1_788_400_000_000;
  return {
    coin,
    price: new BigNumber("2450.25"),
    size: new BigNumber("0.125"),
    side: "buy",
    hash: "0x0",
    timestamp,
    tid: 1,
    identity: `recent-trades-fixture-${coin}`,
    time: timestamp,
    hasExplorerLink: false,
  };
}

function useFailureRecoveryFixture(market: PerpMarket): RecentTradesResult {
  const [status, setStatus] = useState<"failed" | "loading" | "ready">("failed");

  useEffect(() => {
    if (status !== "loading") return undefined;
    const timeout = setTimeout(() => setStatus("ready"), RECOVERY_DELAY_MS);
    return () => clearTimeout(timeout);
  }, [status]);

  return {
    status,
    trades: status === "ready" ? [fixtureTrade(market.coin)] : [],
    retry: () => setStatus((current) => (current === "failed" ? "loading" : current)),
  };
}

/** 仅供 dev-client Maestro 确定性验证 failed → Retry → loading → ready。 */
export function RecentTradesFailureFixture({ market }: { market: PerpMarket }) {
  const result = useFailureRecoveryFixture(market);
  return (
    <ChartRecentTradesContent
      market={perpChartMarketView(market)}
      result={result}
      formatPrice={market.createOfficialPriceFormatterForDisplay("2450.25")}
      isReferencePriceReady
    />
  );
}
