// 行情详情屏底部三 tab 的 perps 容器 —— Order Book / Recent Trades / Funding。
// 摆放全归 ChartBottomTabsShell；每个面板复用 @sigla/perps headless 数据切片，纯只读。
import { useLingui } from "@lingui/react/macro";

import type { PerpMarket } from "@sigla/perps";

import { ChartBottomTabsShell } from "./ChartBottomTabsShell";
import { ChartFundingTab } from "./funding/ChartFundingTab";
import { ChartOrderBookGroupingTrigger } from "./order-book/ChartOrderBookGroupingTrigger";
import { ChartOrderBookTab } from "./order-book/ChartOrderBookTab";
import { ChartRecentTradesTab } from "./recent-trades/ChartRecentTradesTab";
import { RecentTradesFailureFixture } from "./recent-trades/RecentTradesFailureFixture";

export function ChartBottomTabs({
  market,
  recentTradesFailureFixture = false,
}: {
  market: PerpMarket;
  recentTradesFailureFixture?: boolean;
}) {
  const { t } = useLingui();

  return (
    <ChartBottomTabsShell
      tabs={[
        {
          key: "book",
          label: t`Order book`,
          right: <ChartOrderBookGroupingTrigger market={market} />,
          render: () => <ChartOrderBookTab market={market} />,
        },
        {
          key: "trades",
          label: t`Recent trades`,
          render: () =>
            recentTradesFailureFixture ? (
              <RecentTradesFailureFixture market={market} />
            ) : (
              <ChartRecentTradesTab market={market} />
            ),
        },
        { key: "funding", label: t`Funding`, render: () => <ChartFundingTab market={market} /> },
      ]}
    />
  );
}
