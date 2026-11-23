import { useLayoutEffect, useRef, useState } from "react";
import { Trans, useLingui } from "@lingui/react/macro";

import type { AccountAbstractionMode, TradingWriteAction } from "@sigla/account";
import type {
  EarnRepayRoute,
  LendingAccountState,
  LendingActionFactory,
  LendingWriteBlocker,
  SubmitLendingRepayInput,
} from "@sigla/lending";
import { lendingRepayEntryView } from "@sigla/lending/shell";
import type { SpotBalance } from "@sigla/spot";
import { FlatButton } from "@sigla/uikit/ui/flat";

import { PortfolioMarginRepayDialog } from "../../lending/PortfolioMarginRepayDialog";
import { RepayDialog } from "../../lending/RepayDialog";

export interface RepayViewData {
  readonly address: string | undefined;
  readonly accountMode: AccountAbstractionMode | undefined;
  readonly accountState: {
    readonly data: LendingAccountState | undefined;
    readonly isLoading: boolean;
    readonly isFetching: boolean;
    readonly isError: boolean;
    readonly refetch: () => Promise<{
      readonly data: LendingAccountState | undefined;
      readonly isError: boolean;
    }>;
  };
  readonly actions: LendingActionFactory<SubmitLendingRepayInput>;
  /** 开窗前的签名门（`useLendingWriteEntryAction`）：门未开时 run() 自己开授权说明窗，不静默。 */
  readonly entry: TradingWriteAction<void, LendingWriteBlocker>;
}

interface RepayBalanceControlProps {
  readonly balance: SpotBalance;
  readonly decimals: number | null;
  readonly repayData: RepayViewData | undefined;
}

export function RepayBalanceControl({ balance, decimals, repayData }: RepayBalanceControlProps) {
  const { t } = useLingui();
  const [isOpening, setIsOpening] = useState(false);
  const [openFor, setOpenFor] = useState<
    { readonly address: string | undefined; readonly route: EarnRepayRoute } | undefined
  >(undefined);
  const currentAddress = useRef(repayData?.address);
  useLayoutEffect(() => {
    currentAddress.current = repayData?.address;
  }, [repayData?.address]);
  // 与 Earn 页同一 Repay 资格口径与选项投影：MAX = min(borrowed + 10^-wei, Spot available)。
  const { entry, option, reverify } = lendingRepayEntryView({
    accountMode: repayData?.accountMode,
    accountState: repayData?.accountState,
    isRefreshBlocked: repayData?.actions.refreshBlocked ?? false,
    token: balance.token,
    asset: balance.displayName,
    decimals,
    spotAvailable: balance.available,
  });
  const canOpen = entry.kind === "eligible";
  const dialogOpen = openFor !== undefined && openFor.address === repayData?.address;

  const openRepayFlow = async (): Promise<void> => {
    if (repayData === undefined) return;
    setIsOpening(true);
    const refreshed = await repayData.accountState.refetch();
    setIsOpening(false);
    if (refreshed.isError) return;
    const route = reverify(refreshed.data);
    if (route === undefined) return;
    // 新一张票：清上一张的回执与「结果不明」锁（开窗前刚重读过权威账户状态）。
    repayData.actions.release();
    // Portfolio Margin 走官方「卖币还款」市价单（SIGLA-1003），其余走 borrowLend RepayDialog。
    setOpenFor({ address: repayData.address, route });
  };

  return (
    <>
      {canOpen && repayData ? (
        <FlatButton
          type="button"
          variant="link"
          size="small"
          className="h-auto p-0"
          data-testid={`repay-action-${String(balance.token)}`}
          aria-label={`${t`Repay`} ${balance.displayName}`}
          loading={isOpening}
          disabled={repayData.entry.disabled || isOpening}
          onClick={() => {
            void repayData.entry.run().then((outcome) => {
              if (outcome.ran) void openRepayFlow();
            });
          }}
        >
          <Trans>Repay</Trans>
        </FlatButton>
      ) : null}
      {dialogOpen && openFor?.route === "portfolioMarginSell" ? (
        <PortfolioMarginRepayDialog
          open
          debtToken={balance.token}
          onOpenChange={(nextOpen) => {
            if (!nextOpen) setOpenFor(undefined);
          }}
        />
      ) : null}
      {dialogOpen && openFor?.route === "borrowLend" && repayData && option ? (
        <RepayDialog
          open
          selection={{ options: [option], selectedToken: balance.token }}
          capability={{
            actions: repayData.actions,
            isCurrentSession: () => currentAddress.current === openFor?.address,
          }}
          onSelectToken={() => undefined}
          onOpenChange={(nextOpen) => {
            if (!nextOpen) setOpenFor(undefined);
          }}
          onSuccess={() => setOpenFor(undefined)}
        />
      ) : null}
    </>
  );
}
