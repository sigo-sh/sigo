// Earn 屏（SIGLA-1045）—— 对照设计稿 screen-explore.jsx：Earn / Vaults / Staking 三子 tab（与 web Earn 页同构）。
// SIGLA-2081：屏是 root Stack 的 push 页 `/earn`（原生导航栏 + 返回；深链 `sigla://earn?tab=vaults`
// 落到对应子 tab）。Leaderboard 自 SIG-159 起是一级路由 `/leaderboard`，不再挂在本屏。
// 子 tab 状态即 URL 参数 `tab`（`earnTabs.ts`），不另存 state：入口与深链直接落到对应子 tab，
// 屏内切换（点击与横滑落定）走 `router.setParams`。
// 横滑（SIGLA-1097）：`SwipePager` 邻页在场但只给**已提交**的子 tab 挂真实内容，拖拽途中邻页是空壳——
// 三页是三条互不相干的读，不因「碰巧滑到隔壁」白发请求。页内二级 tab（Staking / Earn 的视图切换）仍只点按。
// 顶部 = 原生导航栏（标题 Earn）+ 一条 tab 条（`LineTabs` lg 档）；tab 条右槽不挂 Bot 入口（Bot 自 SIGLA-1654 起是底栏第 1 格）。
// Earn（借贷）见 `lend/EarnTab`（SIGLA-1047），Vaults 列表见 `vaults/browse/VaultTab`（SIGLA-1050），Staking 见 `staking/StakingTab`（SIGLA-1053）。
import { useRef } from "react";
import type PagerView from "react-native-pager-view";
import type { SharedValue } from "react-native-reanimated";
import { useLingui } from "@lingui/react/macro";
import { useLocalSearchParams, useRouter } from "expo-router";

import { ScreenDemandBoundary } from "../../platform/navigation/ScreenDemandBoundary";
import { ScreenErrorBoundary } from "../../platform/navigation/ScreenErrorBoundary";
import { Header, LineTabs, Screen, SwipePager, useSwipeTabsPager } from "../../ui";
import { EARN_SCREEN_TABS, resolveEarnScreenTab, type EarnScreenTab } from "./earnTabs";
import { EarnTab } from "./lend/EarnTab";
import { StakingTab } from "./staking/StakingTab";
import { VaultTab } from "./vaults/browse/VaultTab";

export function EarnScreen() {
  // 边界包调用点、屏体零 hook（SIGLA-713 设备档实证发现的坑）：hook 抛出若发生在这一层，
  // `ScreenErrorBoundary` 的 JSX 描述符还没构造，逃出边界命中根边界，殃及其余常驻 tab。
  return (
    <ScreenErrorBoundary scope="earn">
      <EarnScreenBody />
    </ScreenErrorBoundary>
  );
}

function EarnScreenTabs({
  tab,
  onChange,
  position,
}: {
  readonly tab: EarnScreenTab;
  readonly onChange: (tab: EarnScreenTab) => void;
  readonly position: SharedValue<number>;
}) {
  const { t } = useLingui();
  const labels: Record<EarnScreenTab, string> = {
    earn: t`Earn`,
    vaults: t`Vaults`,
    staking: t`Staking`,
  };
  return (
    // tab 条作页头 `sub` 行（`Header` 自带稿的 18px 页槽 + 底 12 留白）；tab 条自带底 hair 线与选中下划线。
    <Header
      title={t`Earn`}
      border={false}
      sub={
        <LineTabs
          size="lg"
          options={EARN_SCREEN_TABS.map((value) => ({ value, label: labels[value] }))}
          value={tab}
          onChange={onChange}
          position={position}
          testID="earn-tab"
        />
      }
    />
  );
}

function EarnScreenTabBody({ tab }: { readonly tab: EarnScreenTab }) {
  switch (tab) {
    case "earn":
      return <EarnTab />;
    case "vaults":
      return <VaultTab />;
    case "staking":
      return <StakingTab />;
  }
}

function EarnScreenBody() {
  const router = useRouter();
  const params = useLocalSearchParams<{ tab?: string | string[] }>();
  const tab = resolveEarnScreenTab(params.tab);
  const changeTab = (next: EarnScreenTab) => router.setParams({ tab: next });
  const pagerRef = useRef<PagerView>(null);
  const pager = useSwipeTabsPager(EARN_SCREEN_TABS, tab, changeTab, pagerRef);

  return (
    <ScreenDemandBoundary>
      <Screen surface="plain">
        <EarnScreenTabs tab={tab} onChange={changeTab} position={pager.position} />
        <SwipePager
          values={EARN_SCREEN_TABS}
          binding={pager}
          pagerRef={pagerRef}
          testID="earn"
          renderPage={(page) => (page === tab ? <EarnScreenTabBody tab={page} /> : null)}
        />
      </Screen>
    </ScreenDemandBoundary>
  );
}
