// USDT 兑换充值面（SIGLA-880，移植 web `UsdtSwapDepositForm` SIGLA-879；仅 mainnet + 白名单，
// ADR-0145 决策 5）。
//
// 编排全在 `@sigla/funds` 的 `useUsdtSwapDeposit`（与 web 同一个 hook）：本壳只渲染金额卡、quote 摘要
// （预计到手 USDC / 最少到手 / 滑点）与 approve / swap / deposit 三步状态。swap 成功 deposit 失败时
// 明确告知「资金已是钱包里的 USDC」并只给「重试充值」——绝不引导用户重走整条兑换。deposit 上链后由
// headless 写入 Deposit Flow，宿主 `DepositPanel` 读 Flow 展示到账进度。
//
// 与 web 的差异：mobile 没有 embedded 自动桥（B1）状态机（`DepositPanel` 走手动签），故无需像 web 那样
// 在选中 USDT 时停桥；资产锁仍要——切走会卸载本面、丢掉进度。
import { useState } from "react";
import { Text, View } from "react-native";
import type { I18n } from "@lingui/core";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import BigNumber from "bignumber.js";

import {
  useUsdtSwapDeposit,
  type DepositWallet,
  type FundingAssetOption,
  type FundingCapability,
  type UsdtSwapAmountIssue,
  type UsdtSwapDepositControl,
} from "@sigla/funds";
import { ratioToPercent } from "@sigla/shared-kernel";

import { PresentationErrorText } from "../../../../platform/errors/PresentationErrorText";
import { Button, Row } from "../../../../ui";
import { FundingAmountField } from "../../FundingAmountField";
import { FundingAssetChoice } from "../../FundingAssetChoice";
import { FundingLockedNetworkRow } from "../../FundingNetworkChoice";
import { useFundingWriteErrorSummary } from "../../fundingRoutePresentation";
import { TransferPanelShell } from "../../TransferPanelShell";
import { useFundingLeaveGuard } from "../../useFundingLeaveGuard";
import { UsdtSwapDepositSteps } from "./UsdtSwapDepositSteps";

function amountIssueText(
  i18n: I18n,
  issue: UsdtSwapAmountIssue | null,
  minimum: string,
): string | null {
  switch (issue) {
    case null:
    case "empty":
      return null;
    case "nan":
    case "too-precise":
      return i18n._(msg`Enter a valid amount`);
    case "below-minimum":
      return i18n._(msg({ message: `Minimum deposit is ${ph({ minimum })} USDT` }));
    case "exceeds-balance":
      return i18n._(msg`Amount exceeds wallet balance`);
  }
}

function quotePendingText(i18n: I18n, control: UsdtSwapDepositControl): string {
  switch (control.quoteStatus) {
    case "loading":
      return i18n._(msg`Fetching quote…`);
    case "unavailable":
    case "invalid":
      return i18n._(msg`Quote unavailable`);
    case "idle":
    case "ready":
      return "—";
  }
}

interface Props {
  readonly capability: FundingCapability;
  readonly wallet: DepositWallet | null;
  readonly asset: string;
  readonly assetOptions: readonly FundingAssetOption[];
  readonly onAssetChange: (symbol: string) => void;
  /** 屏幕数据需求（ADR-0130）：失焦时停掉余额轮询与报价，进行中的链上流程不受影响。 */
  readonly enabled: boolean;
}

export function UsdtSwapDepositPanel({
  capability,
  wallet,
  asset,
  assetOptions,
  onAssetChange,
  enabled,
}: Props) {
  const { t, i18n } = useLingui();
  const [amount, setAmount] = useState("");
  const minimum = capability.minimum ?? "0";
  const control = useUsdtSwapDeposit({
    wallet,
    amount,
    minimumUsdt: minimum,
    enabled,
  });
  // approve → swap → deposit 由 headless 编排自动串行，步间没有停在「可离开」的空档：整条
  // in-flight 即每一步的签名 / 广播期，一并挡离开；某步失败停下后放行（ADR-0147 决策 3）。
  useFundingLeaveGuard(control.isPending);

  const { quote, progress } = control;
  const balance = control.usdtBalance === null ? null : new BigNumber(control.usdtBalance);
  const slippage = quote === null ? null : ratioToPercent(quote.slippage).toFixed();
  const minimumOutError =
    control.isOutputBelowDepositMinimum && control.depositMinimumUsdc !== null
      ? i18n._(
          msg({
            message: `Estimated USDC after the swap is below the ${ph({ minimum: control.depositMinimumUsdc })} USDC deposit minimum`,
          }),
        )
      : null;
  const failureCause =
    progress.failure !== null && "error" in progress.failure ? progress.failure.error : undefined;
  const failureSummary = useFundingWriteErrorSummary(failureCause);

  return (
    <TransferPanelShell
      footer={
        control.canRetryDeposit ? (
          <Button
            testID="deposit-usdt-swap-retry"
            variant="primary"
            size="large"
            full
            onPress={() => control.retryDeposit()}
          >
            {t`Retry deposit`}
          </Button>
        ) : (
          <Button
            loading={control.isPending}
            testID="deposit-usdt-swap-submit"
            variant="primary"
            size="large"
            full
            disabled={!control.canSubmit}
            onPress={() => control.submit()}
          >
            {t`Swap and Deposit`}
          </Button>
        )
      }
    >
      <View testID="deposit-usdt-swap" className="gap-3">
        <FundingAssetChoice
          testID="deposit-asset"
          direction="deposit"
          assetOptions={assetOptions}
          selected={asset}
          onSelect={onAssetChange}
          disabled={control.isFlowUnresolved}
        />

        <FundingLockedNetworkRow
          label={t`Deposit from network`}
          value={t`Arbitrum (Swap USDT for USDC)`}
          testID="deposit-network"
        />

        <FundingAmountField
          testID="deposit-usdt-swap-amount"
          asset="USDT"
          value={amount}
          onChange={setAmount}
          capacity={balance}
          decimals={control.usdtDecimals}
          errorText={amountIssueText(i18n, control.amountIssue, minimum) ?? minimumOutError}
        />

        <View className="px-1">
          <Row
            size="sm"
            label={t`You'll receive`}
            testID="deposit-usdt-swap-receive"
            value={
              quote === null ? quotePendingText(i18n, control) : `≈ ${quote.toAmountUsdc} USDC`
            }
          />
          <Row
            size="sm"
            label={t`Minimum received`}
            testID="deposit-usdt-swap-minimum"
            value={quote === null ? "—" : `${quote.toAmountMinUsdc} USDC`}
          />
          <Row
            size="sm"
            label={t`Max slippage`}
            testID="deposit-usdt-swap-slippage"
            value={slippage === null ? "—" : `${slippage}%`}
          />
        </View>

        <Text className="font-normal px-2 text-center text-caption leading-4 text-text-3">
          {t`Your USDT is swapped to USDC on Arbitrum via LI.FI, then deposited to Hyperliquid. You'll confirm up to three wallet requests: an approval for exactly this amount, the swap, and the deposit.`}
        </Text>

        <UsdtSwapDepositSteps progress={progress} />

        {/* 可证明未发出的钱包失败（拒签 / 切链 / gas）：稳定摘要恒显示，技术原因只在 Display Verbose
            Errors 命中 allowlist 时追加（SIGLA-501，与 USDC 充值同一分类器）。 */}
        {failureCause !== undefined && (
          <PresentationErrorText
            testID="deposit-usdt-swap-error"
            summary={failureSummary}
            cause={failureCause}
          />
        )}
      </View>
    </TransferPanelShell>
  );
}
