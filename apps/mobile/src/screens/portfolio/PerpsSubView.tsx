// Account · Perps 子视图（SIGLA-1060 骨架 → SIGLA-1064 照稿成形，设计稿 `MPerpsTab`）：
//   ① 账户模式感知账户卡（`AccountModeSummaryCard`）——读与 Portfolio 子视图是**同一份** `AccountSummaryRead`；
//   ② Positions (n) / Open Orders (n)——直接复用 Trade 屏的 `PositionsOrdersPanel`（平仓 / 反手 / TP/SL /
//      调保证金 / 撤改单同一份装配），只按 `embed="account"` 换外壳，不复制卡片。
//
// 列表不挂在账户摘要读的五态之下：持仓 / 挂单是各自的读（perps 账户帧 + 账户活动挂单），
// 摘要读失败不该连带藏掉用户的仓位与平仓入口。
//
// 点卡片市场名 = 选该永续市场并跳 Trade tab（canonical `openTradeTarget`，与 Home / Markets 同一入口）。
//
// 下拉刷新 = 账户摘要手势刷新：其来源集已含 perps 账户风险帧（持仓同源）；不扇出到账户活动。
import { View } from "react-native";
import { useLingui } from "@lingui/react/macro";
import { useRouter } from "expo-router";

import { useAccountSummary } from "@sigla/perps";
import type { AccountSummaryRead, AccountSummaryRefresh } from "@sigla/portfolio";
import type { Address } from "@sigla/shared-kernel";

import { useTradeTargetSelection } from "../../platform/market-picker/tradeTarget";
import { useScreenDemand } from "../../platform/navigation/screenDemandContext";
import { FreshnessFrame } from "../../platform/realtime/FreshnessMark";
import { PositionsOrdersPanel } from "../trade/positions/PositionsOrdersPanel";
import { AccountModeSummaryCard } from "./account-summary/AccountModeSummaryCard";
import { AccountSubViewScroll } from "./AccountSubViewScroll";
import {
  AccountModeSummarySkeleton,
  AccountSummaryDegradedNoticeOf,
  AccountSummaryReadView,
} from "./AccountSummaryStatus";

export function PerpsSubView({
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
  const tradeTarget = useTradeTargetSelection();
  const router = useRouter();
  const { t } = useLingui();
  // 摘要 = perp + spot 两条 channel 的最差态（ADR-0324 决定 1）；共享同一份 feed，不多开订阅。
  const { freshness } = useAccountSummary(address, useScreenDemand());
  return (
    <AccountSubViewScroll refresh={refresh} active={active} testID="portfolio-view-perps">
      <AccountSummaryReadView read={read} skeleton={<AccountModeSummarySkeleton />}>
        {(snapshot) => (
          <View>
            <AccountSummaryDegradedNoticeOf read={read} />
            <FreshnessFrame
              freshness={freshness}
              notice={{
                stale: t`Account data is delayed.`,
                lost: t`Live account updates lost. Showing the last known values.`,
              }}
            >
              <AccountModeSummaryCard summary={snapshot.modeSummary} balances={snapshot.balances} />
            </FreshnessFrame>
          </View>
        )}
      </AccountSummaryReadView>
      <PositionsOrdersPanel
        address={address}
        embed="account"
        onSelectMarket={(coin) =>
          tradeTarget.open(
            { kind: "perp", locator: coin },
            { openTrade: () => router.navigate("/(tabs)/trade") },
          )
        }
      />
    </AccountSubViewScroll>
  );
}
