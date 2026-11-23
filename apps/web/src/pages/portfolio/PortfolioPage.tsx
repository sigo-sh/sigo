// Portfolio 页面装配骨架（ADR-0010 整页归 app）——头部动作簇 + 总览卡 + 共用账户活动面板 + 总览弹窗。
// 业务派生/格式化在 @sigla/portfolio headless 与本目录 overview 模块；本文件只做布局与状态编排。
// 活动区与交易页是同一块面板（@/account OwnAccountActivityView，jojo 稿同一份），Portfolio 只在末尾追加
// Interest / Deposits & Withdrawals 两个 tab。
import type { ReactElement } from "react";
import { Trans, useLingui } from "@lingui/react/macro";

import { isPerpsSpotTransferVisible } from "@sigla/account/shell";
import { StatTileGroup } from "@sigla/uikit";

import { OwnAccountActivityView } from "@/account";
import { DashboardTemplate } from "@/layout/templates/DashboardTemplate";

import { portfolioLedgerTabs } from "./activity/PortfolioLedgerTabs";
import { LinkStakingDialog } from "./header/LinkStakingDialog";
import { PortfolioHeader } from "./header/PortfolioHeader";
import { ChartCard } from "./overview/ChartCard";
import { FeeDialog } from "./overview/FeeDialog";
import { FeesCard } from "./overview/FeesCard";
import { HealthCard } from "./overview/HealthCard";
import { PerformanceCard } from "./overview/PerformanceCard";
import { ReferralCard } from "./overview/ReferralCard";
import { VolumeCard } from "./overview/VolumeCard";
import { VolumeDialog } from "./overview/VolumeDialog";
import { ACTIVITY_TAB_FOR_ROUTE, ROUTE_FOR_ACTIVITY_TAB, type PortfolioPageProps } from "./types";
import { usePortfolioPageState } from "./usePortfolioPageState";

export type { PortfolioActivityTab, PortfolioPageData } from "./types";

export function PortfolioPage({
  onDeposit,
  onWithdraw,
  onInternalTransfer,
  initialTab,
  onActivityTabChange,
  portfolioData,
}: PortfolioPageProps): ReactElement {
  const { t } = useLingui();
  const [state, dispatch] = usePortfolioPageState();
  const { feeMarket, performanceRange, productScope, chartMetric, chartRange, openModal } = state;
  const activity = portfolioData?.activity;
  // 14D Volume 与费率同出自 userFees 一条查询
  const isUserFeesLoading = portfolioData?.isVolumeHistoryLoading ?? false;
  // 门未注入（无账户数据）按未连接钱包口径置灰，同顶栏兜底。
  const linkStaking = portfolioData?.accountActions?.linkStaking ?? {
    status: "unavailable",
    reason: "connectRequired",
  };
  const ledgerTabs = portfolioLedgerTabs({
    interest: activity?.interest ?? [],
    transfers: activity?.transfers ?? [],
    state: {
      isLoading: portfolioData?.isLoading ?? false,
      isError: portfolioData?.isError ?? false,
      onRetry: portfolioData?.onRefresh,
    },
  });
  const perpsSpotTransferVisible = isPerpsSpotTransferVisible(
    portfolioData?.accountAddress,
    portfolioData?.accountMode,
  );

  return (
    <DashboardTemplate
      title={<Trans>Portfolio</Trans>}
      actions={
        <PortfolioHeader
          onDeposit={onDeposit}
          onWithdraw={onWithdraw}
          onInternalTransfer={perpsSpotTransferVisible ? onInternalTransfer : undefined}
          actions={portfolioData?.accountActions}
        />
      }
      stats={
        <StatTileGroup aria-label={t`Account overview`}>
          <VolumeCard
            volume={portfolioData?.userFeeOverview?.rollingVolumeUsdc}
            isLoading={isUserFeesLoading}
            onViewVolume={() => dispatch({ type: "openModal", value: "volume" })}
          />
          <FeesCard
            market={feeMarket}
            rates={
              feeMarket === "Perps"
                ? portfolioData?.userFeeOverview?.perps
                : portfolioData?.userFeeOverview?.spot
            }
            isLoading={isUserFeesLoading}
            onMarketChange={(value) => dispatch({ type: "feeMarket", value })}
            linkStaking={linkStaking}
            onViewSchedule={() => dispatch({ type: "openModal", value: "fee" })}
            onLinkStaking={() => dispatch({ type: "openModal", value: "linkStaking" })}
          />
          <ReferralCard address={portfolioData?.accountAddress} />
          <HealthCard portfolioData={portfolioData} />
        </StatTileGroup>
      }
    >
      <section className="flex flex-wrap items-stretch gap-3">
        <PerformanceCard
          className="min-w-0 flex-[1_1_280px]"
          range={performanceRange}
          scope={productScope}
          portfolioData={portfolioData}
          onRangeChange={(value) => dispatch({ type: "performanceRange", value })}
          onScopeChange={(value) => dispatch({ type: "productScope", value })}
        />
        <ChartCard
          className="min-w-0 flex-[2.2_1_520px]"
          metric={chartMetric}
          range={chartRange}
          portfolioData={portfolioData}
          onMetricChange={(value) => dispatch({ type: "chartMetric", value })}
          onRangeChange={(value) => dispatch({ type: "chartRange", value })}
        />
      </section>

      <section
        data-testid="portfolio-activity"
        className="bg-card text-card-foreground ring-border rounded-container flex max-h-[640px] min-h-[420px] flex-col ring-1"
      >
        <OwnAccountActivityView
          address={portfolioData?.accountAddress}
          kind="perp"
          host="portfolio"
          extraTabs={ledgerTabs}
          initialTab={initialTab === undefined ? undefined : ACTIVITY_TAB_FOR_ROUTE[initialTab]}
          {...(onActivityTabChange
            ? {
                onActiveTabChange: (value: string) => {
                  const routeTab = ROUTE_FOR_ACTIVITY_TAB.get(value);
                  if (routeTab !== undefined) onActivityTabChange(routeTab);
                },
              }
            : {})}
        />
      </section>

      <VolumeDialog
        open={openModal === "volume"}
        history={portfolioData?.volumeHistory ?? []}
        isLoading={portfolioData?.isVolumeHistoryLoading ?? false}
        isError={portfolioData?.isVolumeHistoryError ?? false}
        onRetry={portfolioData?.onRefresh}
        onOpenChange={(open) => dispatch({ type: "openModal", value: open ? "volume" : null })}
      />
      <FeeDialog
        open={openModal === "fee"}
        tiers={portfolioData?.userFeeTiers}
        address={portfolioData?.accountAddress}
        onOpenChange={(open) => dispatch({ type: "openModal", value: open ? "fee" : null })}
      />
      {/* 弹窗自带 useStakingLink 读源，只在打开且门 ready 时挂载。 */}
      {openModal === "linkStaking" && linkStaking.status === "ready" ? (
        <LinkStakingDialog
          open
          onOpenChange={(open) =>
            dispatch({ type: "openModal", value: open ? "linkStaking" : null })
          }
        />
      ) : null}
    </DashboardTemplate>
  );
}
