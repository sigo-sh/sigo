// Account · Portfolio 子视图（SIGLA-1060 骨架 → SIGLA-1062）—— 账户摘要的价值半边：Account Value / PNL
// 指标区（大数 + 区间盈亏行 + 曲线 + 区间档）+ Deposit / Withdraw / Transfer + Performance 区（含 14D Volume / Fees 行）。
// 读状态五态在此判一次，各块只渲染被告知的快照。
//
// 🔒 区间档是**一个**值、住在这里：它同时驱动区间盈亏行、曲线、Performance 三行与两处区间名，
// 拆成各块各一份就会出现「盈亏行说 30D、Performance 说 7D」。
// QuickActions 是导航不是数据，loading / error / unavailable 态照常在场；Performance 的区间三行只随快照出现
// （非 ready 态不出 `$0.00` / `0.00%` 假值），区头与 14D Volume / Fees 两行常驻。
// 下拉刷新 = 账户摘要手势刷新（整份 Current Equity Snapshot，图表与余额不会一新一旧）。
// 14D Volume / Fees 两行是另一条读（HL `userFees`，自带三态 + 60s 轮询），不挂账户摘要五态、不进下拉刷新通道：
// 它按 UTC 日结算，跟着摘要一起刷只会多扇出一条请求。
import { useState } from "react";
import { View } from "react-native";

import type {
  AccountSummaryRead,
  AccountSummaryRefresh,
  PortfolioRangeKey,
} from "@sigla/portfolio";
import { PORTFOLIO_RANGE_OPTIONS } from "@sigla/portfolio/shell";
import type { Address } from "@sigla/shared-kernel";

import { AccountSubViewScroll } from "../AccountSubViewScroll";
import {
  AccountSummaryDegradedNoticeOf,
  AccountSummaryReadView,
  AccountValueSkeleton,
} from "../AccountSummaryStatus";
import { AccountValueRegion } from "./AccountValueRegion";
import { PerformanceSection } from "./PerformanceSection";
import { QuickActions } from "./QuickActions";

export function PortfolioSubView({
  address,
  read,
  refresh,
  active,
}: {
  address: Address;
  read: AccountSummaryRead;
  refresh: AccountSummaryRefresh;
  active: boolean;
}) {
  const { defaultRange } = PORTFOLIO_RANGE_OPTIONS;
  const [rangeKey, setRangeKey] = useState<PortfolioRangeKey>(defaultRange);
  const snapshot = read.kind === "ready" || read.kind === "degraded" ? read.snapshot : undefined;
  return (
    <AccountSubViewScroll refresh={refresh} active={active} testID="portfolio-view-portfolio">
      <View>
        <AccountSummaryReadView read={read} skeleton={<AccountValueSkeleton />}>
          {(ready) => (
            <AccountValueRegion
              balances={ready.balances}
              history={ready.history}
              rangeKey={rangeKey}
              onRangeChange={setRangeKey}
            />
          )}
        </AccountSummaryReadView>
        <QuickActions />
        <PerformanceSection history={snapshot?.history} rangeKey={rangeKey} address={address} />
        <AccountSummaryDegradedNoticeOf read={read} />
      </View>
    </AccountSubViewScroll>
  );
}
