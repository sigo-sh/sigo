import { useLayoutEffect, useRef, useState } from "react";
import { msg } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";

import { useMasterAddress } from "@sigla/account";
import {
  useEarnTablesModel,
  useLendingWriteEntryAction,
  type EarnActionKind,
  type EarnActionSelection,
} from "@sigla/lending";
import { resolveEarnActionSession } from "@sigla/lending/shell";
import { ACTIVE_MARKET_DATA_DEMAND } from "@sigla/shared-kernel";
import {
  useRefreshSpotAccount,
  useSpotBalanceList,
  useSpotMarkets,
  useSpotUsdcTradeLocatorOf,
} from "@sigla/spot";
import { Button } from "@sigla/uikit/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@sigla/uikit/ui/tabs";

import { PortfolioMarginRepayDialog } from "@/account";

import { EarnBorrowDialogSession } from "./dialogs/EarnBorrowDialogSession";
import { EarnRepayDialogSession } from "./dialogs/EarnRepayDialogSession";
import { EarnSupplyDialogSession } from "./dialogs/EarnSupplyDialogSession";
import { EarnWithdrawDialogSession } from "./dialogs/EarnWithdrawDialogSession";
import { EarnActionHistoryTab } from "./EarnActionHistoryTab";
import { EarnBorrowTable } from "./EarnBorrowTable";
import { EarnHeader } from "./EarnHeader";
import { EarnInterestTab } from "./EarnInterestTab";
import { EarnSummary } from "./EarnSummary";
import { EarnSupplyTable } from "./EarnSupplyTable";

export function LendTab() {
  const { i18n } = useLingui();
  const [selectedAction, setSelectedAction] = useState<EarnActionSelection>();
  const address = useMasterAddress();
  const currentAddress = useRef(address);
  useLayoutEffect(() => {
    currentAddress.current = address;
  }, [address]);
  const spot = useSpotMarkets(ACTIVE_MARKET_DATA_DEMAND);
  // 资产名跳 BASE/USDC 现货，URL 段用规范定位串（显示名 pair，撞车输家 `@NNN`，ADR-0167）；
  // USDC 自身无此市场 ⇒ 不可点。
  const tradeCoinFor = useSpotUsdcTradeLocatorOf(ACTIVE_MARKET_DATA_DEMAND);
  const spotBalances = useSpotBalanceList(address, ACTIVE_MARKET_DATA_DEMAND);
  const refreshSpotBalances = useRefreshSpotAccount(address);
  // Earn 页是借贷权威视图：reserves / 账户状态挂载与窗口聚焦总回读（写后回读由 mutation 负责）；
  // 网络级借款闸（ADR-0165 §5）由读模型取自注入的 platform runtime。
  const {
    reserves,
    account,
    accountMode,
    tables,
    view,
    candidates,
    defaultTokens: { supply: defaultSupply, borrow: defaultBorrow },
    repayKind,
    summary,
    headerDisabledReasons,
  } = useEarnTablesModel({
    address,
    demand: ACTIVE_MARKET_DATA_DEMAND,
    tokens: { data: spot.tokens, isLoading: spot.isLoading, isError: spot.isError },
    spotBalances: {
      data: spotBalances.balances,
      isLoading: spotBalances.isLoading,
      isError: spotBalances.isError,
    },
  });
  // 动作资格逐条由 Earn Action Eligibility 裁定；这里只剩签名门（账户模式未知时不开门）。
  const writeEntry = useLendingWriteEntryAction(accountMode.data !== undefined);
  const portfolioMargin = accountMode.data === "portfolioMargin";
  const supplyGroups = tables?.dialogs.supply ?? [];
  // 换地址后旧弹窗不再属于当前会话，选中项失效。
  const session = resolveEarnActionSession(selectedAction, { address, candidates });
  const openDialog = (kind: EarnActionKind, token: number) => {
    void writeEntry.run().then((outcome) => {
      if (outcome.ran) setSelectedAction({ kind, token, address });
    });
  };
  const sessionCallbacks = (current: NonNullable<typeof session>) => {
    const close = () =>
      setSelectedAction((latest) =>
        latest?.kind === current.kind && latest.address === current.address ? undefined : latest,
      );
    return {
      onSelectToken: (token: number) => setSelectedAction({ ...current, token }),
      onClose: close,
      onSuccess: close,
      isCurrentSession: () => currentAddress.current === current.address,
    };
  };

  const retryReserves = () => {
    void reserves.refetch();
    spot.refetch();
    void accountMode.refetch();
  };

  return (
    <div data-testid="earn-lend-tab" className="flex min-w-0 flex-col gap-5">
      <EarnHeader
        actions={tables?.header}
        disabledReasons={headerDisabledReasons}
        portfolioMargin={portfolioMargin}
        writeDisabled={writeEntry.disabled}
        onSupply={
          defaultSupply === undefined ? undefined : () => openDialog("supply", defaultSupply)
        }
        onWithdraw={(token) => openDialog("withdraw", token)}
        onBorrow={
          defaultBorrow === undefined ? undefined : () => openDialog("borrow", defaultBorrow)
        }
        onRepay={(token) => openDialog(repayKind, token)}
      />
      <EarnSummary
        healthFactorPercent={summary.healthFactorPercent}
        totalSuppliedUsdc={summary.totalSuppliedUsdc}
        totalBorrowedUsdc={summary.totalBorrowedUsdc}
      />
      <Tabs defaultValue="supplyBorrow" className="gap-3">
        <TabsList variant="line">
          <TabsTrigger value="supplyBorrow">
            <Trans>Supply and Borrow</Trans>
          </TabsTrigger>
          <TabsTrigger value="interest">
            <Trans>Interest</Trans>
          </TabsTrigger>
          <TabsTrigger value="history">
            <Trans>Earn Action History</Trans>
          </TabsTrigger>
        </TabsList>
        <TabsContent value="supplyBorrow" className="flex min-w-0 flex-col gap-4">
          {view.kind === "error" ? (
            <section
              role="alert"
              className="border-border bg-card rounded-container flex flex-col items-center gap-3 border px-4 py-10"
            >
              <p>
                <Trans>Supply assets are unavailable.</Trans>
              </p>
              {view.diagnostic && (
                <code className="text-muted-foreground text-label">{view.diagnostic.message}</code>
              )}
              <Button type="button" variant="secondary" onClick={retryReserves}>
                <Trans>Retry</Trans>
              </Button>
            </section>
          ) : view.kind === "loading" ? (
            <section
              aria-label={i18n._(msg`Supply`)}
              className="border-border bg-card text-muted-foreground rounded-container border px-4 py-10 text-center"
            >
              <Trans>Loading supply assets…</Trans>
            </section>
          ) : (
            <>
              {account.isError && (
                <div
                  role="alert"
                  className="border-border bg-card rounded-container text-body flex items-center justify-between border px-4 py-3"
                >
                  <Trans>Account lending data is unavailable.</Trans>
                  <Button
                    type="button"
                    variant="secondary"
                    size="small"
                    onClick={() => void account.refetch()}
                  >
                    <Trans>Retry</Trans>
                  </Button>
                </div>
              )}
              <EarnSupplyTable
                rows={view.tables.supply.rows}
                columns={view.tables.supply.columns}
                actionsEnabled={!writeEntry.disabled}
                tradeCoinFor={tradeCoinFor}
                onSupply={(token) => openDialog("supply", token)}
                onWithdraw={(token) => openDialog("withdraw", token)}
              />
              <EarnBorrowTable
                rows={view.tables.borrow.rows}
                columns={view.tables.borrow.columns}
                actionsEnabled={!writeEntry.disabled}
                tradeCoinFor={tradeCoinFor}
                onBorrow={(token) => openDialog("borrow", token)}
                onRepay={(token) => openDialog(repayKind, token)}
              />
            </>
          )}
        </TabsContent>
        <TabsContent value="interest">
          <EarnInterestTab key={address} address={address} tokens={spot.tokens} />
        </TabsContent>
        <TabsContent value="history">
          <EarnActionHistoryTab
            key={address}
            address={address}
            accountMode={accountMode.data}
            tokens={spot.tokens}
          />
        </TabsContent>
      </Tabs>
      {session?.kind === "supply" ? (
        <EarnSupplyDialogSession
          key={address}
          selection={{ groups: supplyGroups, selectedToken: session.token }}
          capability={{ refreshSpotBalances }}
          callbacks={sessionCallbacks(session)}
        />
      ) : null}
      {session?.kind === "withdraw" ? (
        <EarnWithdrawDialogSession
          key={address}
          selection={{ options: candidates.withdraw, selectedToken: session.token }}
          capability={{ refreshSpotBalances }}
          callbacks={sessionCallbacks(session)}
        />
      ) : null}
      {session?.kind === "borrow" ? (
        <EarnBorrowDialogSession
          key={address}
          selection={{ options: candidates.borrow, selectedToken: session.token }}
          capability={{ refreshSpotBalances }}
          callbacks={sessionCallbacks(session)}
        />
      ) : null}
      {session?.kind === "repay" ? (
        <EarnRepayDialogSession
          key={address}
          selection={{ options: candidates.repay, selectedToken: session.token }}
          capability={{ refreshSpotBalances }}
          callbacks={sessionCallbacks(session)}
        />
      ) : null}
      {session?.kind === "portfolioMarginRepay" ? (
        <PortfolioMarginRepayDialog
          key={address}
          open
          debtToken={session.token}
          onOpenChange={(open) => {
            if (!open) sessionCallbacks(session).onClose();
          }}
        />
      ) : null}
    </div>
  );
}
