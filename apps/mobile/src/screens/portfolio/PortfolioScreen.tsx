// Account tab（路由内部名 `portfolio`）—— 照稿 screen-portfolio.jsx：Header（身份 + 复制 + 铃铛 + 齿轮）
// + 吸顶子 tab「Portfolio / Perps / Assets」+ 按子 tab 渲染的子视图（SIGLA-1060）。
// 身份读法经 `AuthGate` 三分支统一判定（pending/guest/authed，SIGLA-824）；guest 按 `reason` 再分叉
// 出「未配置」诊断文案与「确已登出」disconnected 版（SIGLA-1065）两条视觉。
//
// 子 tab 点按与横滑双向切换（SIGLA-1097，同 Markets 版式：`SwipePager` 邻页挂真实内容），选择是屏内
// 本地状态、不持久化。原「不横滑」是怕与持仓卡手势、曲线交互抢轴，而本屏没有横向手势（曲线无 scrub、
// Perps 页持仓面板的 tab 只点按），故放开。骨架态（pending）没有 pager，仍只点按。
// 每个子视图自带滚动容器与下拉刷新通道（各刷自己读的来源，不扇出）。
// 隐私遮罩不在本屏持有状态：Hide balances 是共享持久化偏好（`@sigla/trade-settings`，ADR-0137
// 全仓唯一隐私眼睛），由需要它的各区自读。
import { useRef, useState } from "react";
import { View } from "react-native";
import type PagerView from "react-native-pager-view";
import { SafeAreaView } from "react-native-safe-area-context";
import { useLingui } from "@lingui/react/macro";

import type { Address } from "@sigla/shared-kernel";

import { useAuthGateBranch } from "../../platform/auth/AuthGate";
import { ScreenDemandBoundary } from "../../platform/navigation/ScreenDemandBoundary";
import { ScreenErrorBoundary } from "../../platform/navigation/ScreenErrorBoundary";
import { IconHero, Screen, SwipePager, useSwipeTabsPager } from "../../ui";
import { AccountSummaryReadSource } from "./account-summary/AccountSummaryReadSource";
import { AccountModeSummarySkeleton, AccountValueSkeleton } from "./AccountSummaryStatus";
import { AssetsSubView } from "./assets/AssetsSubView";
import { DisconnectedAccountView } from "./DisconnectedAccountView";
import { AccountHeader, type AccountSubTab } from "./header/AccountHeader";
import { AccountTopNotices } from "./header/AccountTopNotices";
import { PortfolioSubView } from "./overview/PortfolioSubView";
import { PerpsSubView } from "./PerpsSubView";

function PortfolioFrame({ children }: { children: React.ReactNode }) {
  return (
    <Screen surface="plain">
      <SafeAreaView className="flex-1" edges={["top"]}>
        {children}
      </SafeAreaView>
    </Screen>
  );
}

/**
 * 屏级需求边界包在最外层（ADR-0130）：本屏有多条 read-identity 分支各自 early return，
 * 包在分支里必然漏掉其余分支；屏体拆成内层组件，`useScreenDemand()` 才都在边界之内。
 */
export function PortfolioScreen() {
  return (
    <ScreenErrorBoundary scope="portfolio">
      <ScreenDemandBoundary>
        <PortfolioScreenBody />
      </ScreenDemandBoundary>
    </ScreenErrorBoundary>
  );
}

function PortfolioScreenBody() {
  const { t } = useLingui();
  const branch = useAuthGateBranch();
  const [subTab, setSubTab] = useState<AccountSubTab>("portfolio");

  // 状态分支用 early return 而非嵌套三元（react.md 反「三元地狱」）。`pending` 收编原 loading +
  // 「已认证但地址未就绪」两态（SIGLA-824）：出与就绪态同一版式的骨架（头部 + 价值区），下一态
  // 是同一屏，骨架 → 内容一跳（SIGLA-643）。子 tab 此刻已可点，选择在身份就绪后保留（Perps 出摘要组骨架，余者出价值区骨架）。
  if (branch.kind === "pending") {
    return (
      <Screen surface="plain">
        <AccountHeader subTab={subTab} onSubTabChange={setSubTab} />
        {subTab === "perps" ? <AccountModeSummarySkeleton /> : <AccountValueSkeleton />}
      </Screen>
    );
  }

  // `guest` 且 `unconfigured`（不在账户 provider 树内，只会发生在开发/测试）要出诊断文案，不与「确已登出」
  // 共用 disconnected 版——它的登录 CTA 在这里点了也签不了，会让排障者误判是账号问题。
  if (branch.kind === "guest" && branch.reason === "unconfigured") {
    return (
      <PortfolioFrame>
        <View className="flex-1 justify-center px-6">
          <IconHero icon="key-outline" tone="neutral" title={t`Login isn’t configured`} />
        </View>
      </PortfolioFrame>
    );
  }

  // guest 且确已登出：照稿 disconnected 版，全字面量占位、所有可点元素拉起登录（SIGLA-1065）。
  if (branch.kind === "guest") return <DisconnectedAccountView />;

  return <AuthedAccountBody address={branch.address} subTab={subTab} onSubTabChange={setSubTab} />;
}

const SUB_TABS: readonly AccountSubTab[] = ["portfolio", "perps", "assets"];

/**
 * 已认证态：头部 + 横滑 pager。pager 接线单独成件，`position` 在挂载那一刻按当前子 tab 起步
 * （骨架态里点过的子 tab 原样带进来）。
 *
 * 摘要读源包在 pager 外：Portfolio / Perps 两页同时在场时共用这一份读，不因邻页预挂载多起一条。
 */
function AuthedAccountBody({
  address,
  subTab,
  onSubTabChange,
}: {
  address: Address;
  subTab: AccountSubTab;
  onSubTabChange: (tab: AccountSubTab) => void;
}) {
  const pagerRef = useRef<PagerView>(null);
  const pager = useSwipeTabsPager(SUB_TABS, subTab, onSubTabChange, pagerRef);
  return (
    <Screen surface="plain">
      <AccountHeader subTab={subTab} onSubTabChange={onSubTabChange} position={pager.position} />
      <AccountTopNotices address={address} />
      <AccountSummaryReadSource address={address}>
        {(read, refresh) => (
          <SwipePager
            values={SUB_TABS}
            binding={pager}
            pagerRef={pagerRef}
            testID="portfolio"
            renderPage={(page) => {
              const active = page === subTab;
              switch (page) {
                case "portfolio":
                  return (
                    <PortfolioSubView
                      address={address}
                      read={read}
                      refresh={refresh}
                      active={active}
                    />
                  );
                case "perps":
                  return (
                    <PerpsSubView address={address} read={read} refresh={refresh} active={active} />
                  );
                case "assets":
                  return <AssetsSubView address={address} active={active} />;
              }
            }}
          />
        )}
      </AccountSummaryReadSource>
    </Screen>
  );
}
