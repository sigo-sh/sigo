// All markets（SIGLA-2080，稿 mobile-markets）：统一搜索空态底部「Browse all markets」push 进来的分类浏览页——
// 与 Trade 选币 sheet 共用同一个 `MarketList`（`container="page"`），同一份偏好与分类 tab；本页是 push 容器：
// 原生导航栏 + 返回回搜索，无底栏、无搜索框（搜索归统一搜索页）。点市场打开本屏自持的币种详情 sheet（Buy / Sell
// 连本屏与搜索页整栈收起落 Trade，SIGLA-2082），打开的市场同样进搜索的「最近」。
import { recordRecentMarket } from "@sigla/market-selector";

import { MarketList } from "../../platform/market-picker/MarketList";
import { ScreenDemandBoundary } from "../../platform/navigation/ScreenDemandBoundary";
import { ScreenErrorBoundary } from "../../platform/navigation/ScreenErrorBoundary";
import { Screen } from "../../ui";
import { ChartDetailSheet, useChartDetailSheet } from "../trade/chart/ChartDetailSheet";
import { useOpenMarketDetail } from "./useOpenMarketDetail";

export function AllMarketsScreen() {
  return (
    <ScreenErrorBoundary scope="markets">
      <ScreenDemandBoundary>
        <AllMarketsBody />
      </ScreenDemandBoundary>
    </ScreenErrorBoundary>
  );
}

function AllMarketsBody() {
  const detail = useChartDetailSheet();
  const openDetail = useOpenMarketDetail(detail.open);
  return (
    <Screen surface="plain" testID="all-markets-screen">
      <MarketList
        container="page"
        onSelect={(row) => {
          recordRecentMarket(row.key);
          openDetail(row);
        }}
      />
      <ChartDetailSheet sheet={detail} />
    </Screen>
  );
}
