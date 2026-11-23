/**
 * UsdtSwapDepositForm — USDT 兑换充值表单（SIGLA-879，仅 mainnet + 白名单，ADR-0145 决策 5）。
 *
 * 编排全在 `@sigla/funds` 的 `useUsdtSwapDeposit`：本壳只渲染金额井、quote 摘要（预计到手 USDC /
 * 最少到手 / 滑点）与 approve / swap / deposit 三步状态。swap 成功 deposit 失败时明确告知「资金已是
 * 钱包里的 USDC」并给「重试充值」——绝不引导用户重走整条兑换。deposit 上链后 headless 写入 Deposit Flow，
 * 宿主改渲染 Flow 的入账时间线（SIGLA-932）。
 */
import { useState } from "react";
import type { I18n } from "@lingui/core";
import { msg, ph } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import BigNumber from "bignumber.js";

import {
  useUsdtSwapDeposit,
  type DepositWallet,
  type FundingCapability,
  type UsdtSwapAmountIssue,
  type UsdtSwapDepositControl,
} from "@sigla/funds";
import { ratioToPercent } from "@sigla/shared-kernel";

import { fundingAmountPresets } from "../fundingAmountInput";
import type { FundingAssetOption } from "../FundingAssets";
import {
  FundingAmountWell,
  FundingAssetPicker,
  FundingCta,
  FundingLockedNetworkRow,
  FundingNote,
  FundingSummary,
} from "../FundingFormBlocks";
import { FundingWalletError } from "../FundingWalletError";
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

function quoteRows(i18n: I18n, control: UsdtSwapDepositControl) {
  const { quote, quoteStatus } = control;
  const pending =
    quoteStatus === "loading"
      ? i18n._(msg`Fetching quote…`)
      : quoteStatus === "unavailable" || quoteStatus === "invalid"
        ? i18n._(msg`Quote unavailable`)
        : "—";
  const slippage = quote === null ? null : ratioToPercent(quote.slippage).toFixed();
  return [
    {
      label: i18n._(msg`You'll receive`),
      value: quote === null ? pending : `≈ ${quote.toAmountUsdc} USDC`,
      strong: true,
    },
    {
      label: i18n._(msg`Minimum received`),
      value: quote === null ? "—" : `${quote.toAmountMinUsdc} USDC`,
    },
    { label: i18n._(msg`Max slippage`), value: slippage === null ? "—" : `${slippage}%` },
  ];
}

interface Props {
  readonly capability: FundingCapability;
  readonly wallet: DepositWallet | null;
  readonly asset: string;
  readonly assetOptions: readonly FundingAssetOption[];
  readonly onAssetChange: (symbol: string) => void;
}

export function UsdtSwapDepositForm({
  capability,
  wallet,
  asset,
  assetOptions,
  onAssetChange,
}: Props) {
  const { t, i18n } = useLingui();
  const [amount, setAmount] = useState("");
  const minimum = capability.minimum ?? "0";
  const control = useUsdtSwapDeposit({
    wallet,
    amount,
    minimumUsdt: minimum,
    enabled: true,
  });

  const balance = control.usdtBalance;
  const presets =
    balance === null
      ? null
      : fundingAmountPresets(new BigNumber(balance), control.usdtDecimals, t`Max`);
  const minimumOutError =
    control.isOutputBelowDepositMinimum && control.depositMinimumUsdc !== null
      ? i18n._(
          msg({
            message: `Estimated USDC after the swap is below the ${ph({ minimum: control.depositMinimumUsdc })} USDC deposit minimum`,
          }),
        )
      : null;
  const { failure } = control.progress;
  const failureCause = failure !== null && "error" in failure ? failure.error : undefined;
  // 钱包 provider 的拒绝常是 `{ code: 4001 }` 这类非 Error 对象；包一层交给既有分类器按 cause 读码。
  const walletError =
    failureCause === undefined
      ? null
      : failureCause instanceof Error
        ? failureCause
        : new Error("Funding wallet request failed", { cause: failureCause });

  return (
    <div className="flex flex-col gap-2.5" data-testid="deposit-usdt-swap">
      <FundingAssetPicker
        asset={asset}
        assetOptions={assetOptions}
        onAssetChange={onAssetChange}
        disabled={control.isFlowUnresolved}
      />
      <FundingLockedNetworkRow
        label={t`Deposit from network`}
        value={t`Arbitrum (Swap USDT for USDC)`}
        testId="deposit-network"
      />

      <FundingAmountWell
        value={amount}
        onChange={setAmount}
        symbol="USDT"
        presets={presets}
        available={balance}
        error={amountIssueText(i18n, control.amountIssue, minimum) ?? minimumOutError}
        decimals={control.usdtDecimals}
        testId="deposit-usdt-swap-amount-input"
      />

      <FundingSummary rows={quoteRows(i18n, control)} />

      <FundingNote>
        {t`Your USDT is swapped to USDC on Arbitrum via LI.FI, then deposited to Hyperliquid. You'll confirm up to three wallet requests: an approval for exactly this amount, the swap, and the deposit.`}
      </FundingNote>

      <UsdtSwapDepositSteps progress={control.progress} />

      {walletError !== null ? <FundingWalletError error={walletError} /> : null}

      {control.canRetryDeposit ? (
        <FundingCta onClick={() => control.retryDeposit()} data-testid="deposit-usdt-swap-retry">
          <Trans>Retry deposit</Trans>
        </FundingCta>
      ) : (
        <FundingCta
          loading={control.isPending}
          disabled={!control.canSubmit}
          onClick={() => control.submit()}
          data-testid="deposit-usdt-swap-submit"
        >
          <Trans>Swap and Deposit</Trans>
        </FundingCta>
      )}
    </div>
  );
}
