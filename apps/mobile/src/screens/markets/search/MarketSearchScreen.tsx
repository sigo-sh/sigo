// 统一市场搜索屏 = 底栏的原生搜索 tab（SIGLA-2080；ADR-0248 起是 `role="search"` 的真 tab，路由 `/search`，深链 `sigla://search`）。
// 搜索框是本屏导航栏上的原生搜索栏（`Header search`）：iOS 26+ 系统把它摆到底部贴键盘、选中 tab 即激活弹键盘、
// 取消即回上一个 tab（HIG「button appearance」搜索 tab）；Android 无此角色，退化为普通 tab + 挂载即聚焦。
// 点市场 → 币种详情全屏 sheet（本屏持有，SIGLA-2082）；Browse all → All markets push 页；
// Ask Bot → 默认 bot 的对话（原话预填不发）。搜索本体 `MarketSearch` 不认路由；Trade / 看图切币走
// `MarketPickerSheet`（`MarketList` 分类全表），不经搜索空态。
import { useState } from "react";
import { useLingui } from "@lingui/react/macro";
import { useRouter } from "expo-router";

import { MarketSearch } from "../../../platform/market-search/MarketSearch";
import { useAskBot } from "../../../platform/market-search/useAskBot";
import { ScreenDemandBoundary } from "../../../platform/navigation/ScreenDemandBoundary";
import { ScreenErrorBoundary } from "../../../platform/navigation/ScreenErrorBoundary";
import { useOpenTrader } from "../../../platform/navigation/useOpenTrader";
import { Header, Screen } from "../../../ui";
import { ChartDetailSheet, useChartDetailSheet } from "../../trade/chart/ChartDetailSheet";
import { useOpenMarketDetail } from "../useOpenMarketDetail";

export function MarketSearchScreen() {
  // 边界包调用点、屏体零 hook（同 AllMarketsScreen，SIGLA-713）
  return (
    <ScreenErrorBoundary scope="markets">
      <ScreenDemandBoundary>
        <MarketSearchScreenBody />
      </ScreenDemandBoundary>
    </ScreenErrorBoundary>
  );
}

function MarketSearchScreenBody() {
  const { t } = useLingui();
  const router = useRouter();
  const [query, setQuery] = useState("");
  const detail = useChartDetailSheet();
  const openDetail = useOpenMarketDetail(detail.open);
  const openTrader = useOpenTrader();
  const askBot = useAskBot();
  return (
    <Screen surface="plain" underHeader testID="market-search-screen">
      <Header
        title={t`Search`}
        border={false}
        // 不放抽屉触发件（ADR-0286 §4 2026-11-19 修订）：抽屉靠左缘手势打开。搜索激活时整条导航栏由系统收起
        // （`Header` 的 hideNavigationBar），标题只作读屏屏名；不开大标题——它压在导航栏下，收不干净
        search={{
          placeholder: t`Search markets, traders or ask Bot`,
          onChangeText: setQuery,
          autoFocus: true,
        }}
      />
      <MarketSearch
        entry="tab"
        query={query}
        onSelect={openDetail}
        onOpenTrader={openTrader}
        onAskBot={askBot}
        onBrowseAll={() => router.push("/all-markets")}
        onOpenLeaderboard={() => router.push("/leaderboard")}
        onOpenGroup={(groupId) =>
          router.push({ pathname: "/groups/[groupId]", params: { groupId } })
        }
        onSeeAllGroups={(q) => router.push({ pathname: "/groups", params: { q } })}
      />
      <ChartDetailSheet sheet={detail} host="tab" />
    </Screen>
  );
}
