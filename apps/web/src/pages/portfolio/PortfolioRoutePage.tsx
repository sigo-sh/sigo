import type { ReactElement } from "react";
import { useNavigate, useSearch } from "@tanstack/react-router";

import { useAccountMode, useMasterAddress } from "@sigla/account";
import { useUserFees } from "@sigla/perps";
import { projectUserFeeReadModel } from "@sigla/perps/shell";
import {
  useAccountModeSummary,
  usePortfolioActivity,
  usePortfolioHistory,
  usePortfolioOverview,
} from "@sigla/portfolio";
import { ACTIVE_MARKET_DATA_DEMAND } from "@sigla/shared-kernel";

import { useLocaleLang } from "@/platform/i18n/localeStore";
import {
  useOpenDeposit,
  useOpenInternalTransfer,
  useOpenWithdraw,
} from "@/platform/shell/fundingDialogStore";

import { usePortfolioAccountActions } from "./header/usePortfolioAccountActions";
import { PortfolioPage } from "./PortfolioPage";

export function PortfolioRoutePage(): ReactElement {
  const openDeposit = useOpenDeposit();
  const openWithdraw = useOpenWithdraw();
  const openInternalTransfer = useOpenInternalTransfer();
  const search = useSearch({ from: "/$locale/portfolio" });
  const navigate = useNavigate();
  const accountAddress = useMasterAddress();
  const accountMode = useAccountMode(accountAddress, ACTIVE_MARKET_DATA_DEMAND);
  const overview = usePortfolioOverview(accountAddress, ACTIVE_MARKET_DATA_DEMAND);
  const accountModeSummary = useAccountModeSummary(accountAddress, ACTIVE_MARKET_DATA_DEMAND);
  const history = usePortfolioHistory(accountAddress);
  const lang = useLocaleLang();
  // 活动区的标准 tab 由 OwnAccountActivityView（共用面板的当前账户装配）取数；这里只剩 Interest / Deposits & Withdrawals 两个 Portfolio tab 用。
  const activity = usePortfolioActivity(accountAddress, ACTIVE_MARKET_DATA_DEMAND, lang);
  const accountActions = usePortfolioAccountActions(accountAddress);
  const userFees = useUserFees(accountAddress, ACTIVE_MARKET_DATA_DEMAND);
  const {
    volumeHistory,
    overview: userFeeOverview,
    tiers: userFeeTiers,
  } = projectUserFeeReadModel(userFees.data, new Date());

  return (
    <PortfolioPage
      {...(search.tab === undefined ? {} : { initialTab: search.tab })}
      portfolioData={{
        accountAddress,
        ...(accountMode.data === undefined ? {} : { accountMode: accountMode.data }),
        accountActions,
        overview: overview.overview,
        accountModeSummary,
        history: history.data ?? [],
        volumeHistory,
        ...(userFeeOverview === undefined ? {} : { userFeeOverview }),
        ...(userFeeTiers === undefined ? {} : { userFeeTiers }),
        isVolumeHistoryLoading: userFees.isLoading,
        isVolumeHistoryError: userFees.isError,
        activity: activity.activity,
        isOverviewLoading: overview.isLoading,
        isHistoryLoading: history.isLoading,
        isLoading: overview.isLoading || history.isLoading || activity.isLoading,
        isError: overview.isError || history.isError || activity.isError,
        onRefresh: () => {
          overview.refetch();
          void history.refetch();
          activity.refetch();
          void userFees.refetch();
        },
      }}
      onDeposit={openDeposit}
      onWithdraw={openWithdraw}
      // 零参包装：prop 类型是 `() => void`，若直接塞带可选参的 openInternalTransfer，
      // React onClick 会把 MouseEvent 当 direction 写进 store（SIGLA-1802）。
      onInternalTransfer={() => openInternalTransfer()}
      // 合并现有 search 而不是整份替换——`PortfolioSearch` 目前只有 `tab`，但别让以后新增的
      // 别的 `?` 参数被这里悄悄冲掉。`replace` 不堆历史；`resetScroll: false`——活动面板在页面
      // 中段，默认会把页面弹回顶部。
      onActivityTabChange={(tab) => {
        void navigate({ to: ".", search: { ...search, tab }, replace: true, resetScroll: false });
      }}
    />
  );
}
