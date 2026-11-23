// Perps ⇄ Spot 划转 sheet 容器（SIGLA-886，ADR-0147 决策 2：USD Class Transfer 无链、无费、即时、
// 表单极小，走 sheet 而不是路由）。由 Portfolio 的 Transfer 快捷操作自持（`QuickActions`，ADR-0233）。
//
// 边界：本容器只做「装配 + 呈现分叉」，body 纯视觉（`InternalTransferForm`）。与 web
// `InternalTransferDialogHost` 同一套 headless：余额口径（Perps = withdrawable / Spot = USDC available）、
// `useInternalTransfer` 真签 `usdClassTransfer`、成功后刷 perps account + spot account 两份读模型。
//
// signer = Account 发布的 **Master Wallet**（user-signed 资金动作，ADR-0108 把转账排除在交易写意图之外：
// 不要 Agent Wallet、不走 Enable Trading 门）。
//
// 反馈：成功 toast + `onDone()` 请持有者关闭（两侧余额回读即结果）；失败内联在 CTA 上方——HL 明确拒绝给原文，
// 其余（签名 / 传输层）给本地化稳定摘要，不透传自由文本（SIGLA-501）。
import { useState } from "react";
import { View } from "react-native";
import type { I18n } from "@lingui/core";
import { useLingui } from "@lingui/react/macro";
import BigNumber from "bignumber.js";

import { useAccountContext, useAccountMode } from "@sigla/account";
import { unconfirmedWriteText, usesUnifiedBalance } from "@sigla/account/shell";
import {
  useInternalTransfer,
  type InternalTransferBalances,
  type InternalTransferDirection,
} from "@sigla/funds";
import { hyperCoreUsdcAvailable, readFundingError } from "@sigla/funds/shell";
import { useAccountSummary } from "@sigla/perps";
import { useRefreshAccountBalances } from "@sigla/portfolio";
import { isAmbiguousUserSignedWrite, UserSignedWriteError } from "@sigla/shared-kernel";
import { useRefreshSpotAccount, useSpotBalanceList } from "@sigla/spot";

import { useAuthGateBranch } from "../../../platform/auth/AuthGate";
import { notify } from "../../../platform/feedback/feedback";
import { useScreenDemand } from "../../../platform/navigation/screenDemandContext";
import { useAccountGate } from "../../../platform/trading-write-intent/accountGate";
import { Button, LoadingPanel, SheetHeader, StatePanel, useSheetBodyAlive } from "../../../ui";
import { fundingWriteErrorText, useFundingWriteErrorSummary } from "../fundingRoutePresentation";
import { InternalTransferForm } from "./InternalTransferForm";

export function InternalTransferSheet({
  onDone,
}: {
  /** 划转已受理：请持有者关闭 sheet。 */
  readonly onDone: () => void;
}) {
  const { t } = useLingui();
  return (
    <>
      <SheetHeader title={t`Transfer USDC`} titleTestID="internal-transfer-title" />
      <View className="px-5 pt-2">
        <InternalTransferBody onDone={onDone} />
      </View>
    </>
  );
}

/** executor 已把失败包成 UserSignedWriteError：HL 原文挂在 cause 上，剥一层再认。 */
function unwrapUserSignedWrite(error: unknown): unknown {
  return error instanceof UserSignedWriteError ? error.cause : error;
}

/** HL 明确拒绝给原文；签名 / 传输层失败给本地化稳定摘要，不透传自由文本（SIGLA-501）。渲染期用。 */
function useTransferErrorText(error: unknown): string {
  const exchangeMessage = readFundingError(unwrapUserSignedWrite(error)).exchangeMessage;
  const summary = useFundingWriteErrorSummary(error);
  return exchangeMessage ?? summary;
}

/** 同 {@link useTransferErrorText}，写回调里（`onError` 当场 toast）用。 */
function transferErrorTextOf(i18n: I18n, error: unknown): string {
  return (
    readFundingError(unwrapUserSignedWrite(error)).exchangeMessage ??
    fundingWriteErrorText(i18n, error)
  );
}

function InternalTransferBody({ onDone }: { readonly onDone: () => void }) {
  const { t, i18n } = useLingui();
  const branch = useAuthGateBranch();
  const { requestLogin } = useAccountGate();
  const { masterWallet } = useAccountContext();
  const masterAddress = masterWallet?.address;
  const demand = useScreenDemand();
  const accountMode = useAccountMode(masterAddress, demand);
  const accountSummary = useAccountSummary(masterAddress, demand);
  const spotBalances = useSpotBalanceList(masterAddress, demand);
  const spotUsdcAvailable = hyperCoreUsdcAvailable(spotBalances.balances);
  const refreshSpotAccount = useRefreshSpotAccount(masterAddress);
  const refreshAccountBalances = useRefreshAccountBalances(masterAddress);
  const transfer = useInternalTransfer();
  const transferErrorText = useTransferErrorText(transfer.error);
  const alive = useSheetBodyAlive();
  // 结果未确认（超时 / 断线）后锁定本次打开的 sheet，关掉重开才能再提交（SIGLA-1398 包 A）。
  const [unconfirmed, setUnconfirmed] = useState(false);
  const unifiedBalance = usesUnifiedBalance(accountMode.data);

  if (branch.kind === "guest") {
    return (
      <View className="gap-3 pb-2">
        <StatePanel
          testID="internal-transfer-guest"
          message={t`Log in first to transfer funds between Perps and Spot.`}
        />
        <Button size="large" full onPress={() => void requestLogin()}>
          {t`Log in`}
        </Button>
      </View>
    );
  }
  if (branch.kind === "pending") return <LoadingPanel testID="internal-transfer-loading" />;
  if (masterWallet === null) {
    return <LoadingPanel testID="internal-transfer-loading" label={t`Preparing wallet…`} />;
  }

  if (accountMode.isError || accountSummary.isError || spotBalances.isError) {
    return (
      <StatePanel
        testID="internal-transfer-balance-unavailable"
        message={t`Your balances could not be loaded. Try again.`}
        onRetry={() => {
          void accountMode.refetch();
          void accountSummary.refetch();
          void refreshSpotAccount();
        }}
      />
    );
  }

  const summary = accountSummary.data;
  if (accountMode.data === undefined || summary === undefined || spotBalances.isLoading) {
    return <LoadingPanel testID="internal-transfer-loading" />;
  }
  // unified / portfolio margin 账户没有 Perps / Spot 两个钱包之分（与 web 同口径）。
  if (unifiedBalance) {
    return (
      <StatePanel
        testID="internal-transfer-unavailable"
        message={t`Internal transfers are unavailable for unified accounts.`}
      />
    );
  }

  const balances: InternalTransferBalances = {
    perps: summary.withdrawable,
    spot: spotUsdcAvailable,
  };

  const handleSubmit = (vars: {
    readonly amountUsdc: string;
    readonly direction: InternalTransferDirection;
  }) => {
    // pending 防重复：in-flight 期间不再入队第二笔。
    if (transfer.isPending || unconfirmed) return;
    // 签名期间用户仍可下拉关 sheet：结果回调挂在 promise 上而不是 `mutate` 的 per-call 选项
    // （后者在组件卸载后不再触发 ⇒ 余额不刷、无反馈）。关过就不再 `onDone`，免得关掉随后重开的那一次。
    void transfer
      .mutateAsync({
        ...vars,
        balances: { perpsWithdrawableUsdc: balances.perps, spotAvailableUsdc: balances.spot },
      })
      .then(
        () => {
          void refreshAccountBalances();
          notify(t`Transfer submitted`, "success");
          if (alive.current) onDone();
        },
        (error: unknown) => {
          if (isAmbiguousUserSignedWrite(error)) setUnconfirmed(true);
          // sheet 还在：错误由 mutation 状态内联展示；已关：只剩 toast 能告诉用户。
          if (!alive.current) notify(transferErrorTextOf(i18n, error), "error");
        },
      );
  };

  const errorText = unconfirmed
    ? unconfirmedWriteText(i18n)
    : transfer.error === null
      ? null
      : transferErrorText;

  return (
    <InternalTransferForm
      balances={balances}
      pending={transfer.isPending}
      locked={unconfirmed}
      errorText={errorText}
      onSubmit={handleSubmit}
    />
  );
}
