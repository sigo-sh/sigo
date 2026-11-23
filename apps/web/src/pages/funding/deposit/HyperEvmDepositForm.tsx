/**
 * HyperEvmDepositForm — HyperEVM route 的充值表单（SIGLA-875；提交后走 Deposit Flow，ADR-0158）。
 *
 * 余额 / MAX / 精度校验 / HYPE gas 预估复用 Core↔EVM transfer 的读侧（`useCoreEvmTransfer`，方向钉死
 * `evmToCore`）；提交由宿主的 `useHyperEvmDeposit` 执行并写入 Deposit Flow——签名开始后宿主即切到
 * Flow 阶段页（签名 → 入账中 → 已到账），本表单只负责输入与提交，不持有任何进度状态。
 * USDC 在 allowance 不足时要先 approve 再 deposit，CTA 下方提前告知两次钱包确认。
 *
 * 只服务 external 钱包分支——embedded 自动桥（B1）的 gas 判据钉死 Arbitrum ETH，未随本
 * route 泛化，弹窗宿主在 embedded 分支不把该 route 传进下拉（见 `HyperEvmFundingRoute`
 * 的 domain 注释）。
 */
import { useState } from "react";
import type { I18n } from "@lingui/core";
import { msg, ph } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import type BigNumber from "bignumber.js";

import {
  useCoreEvmTransfer,
  type CoreEvmTransferAmountValidation,
  type CoreEvmTransferAsset,
  type DepositFlowSigningStep,
  type FundingRoute,
  type FundingRouteId,
} from "@sigla/funds";
import { coreEvmTransferBalanceText, hypeGasText } from "@sigla/funds/shell";

import { fundingAmountPresets } from "../fundingAmountInput";
import type { FundingAssetOption } from "../FundingAssets";
import { FundingAmountWell, FundingCta, FundingNote, FundingSummary } from "../FundingFormBlocks";
import { fundingRouteWarning } from "../FundingRouteText";
import { FundingWalletError } from "../FundingWalletError";
import { DepositSelectors } from "./DepositForm";

const DIRECTION = "evmToCore" as const;

/** 金额井内红字；保持既有 ICU placeholder 名，避免动态资产接线让已译文失效。 */
function amountErrorText(
  i18n: I18n,
  validation: CoreEvmTransferAmountValidation,
  amount: string,
): string | null {
  if (validation.valid) return null;
  if (validation.reason === "unrepresentable") {
    return i18n._(
      msg`Amount cannot be represented on both Core and EVM without burning a decimal tail`,
    );
  }
  if (validation.reason === "insufficientBalance") {
    return i18n._(msg`Amount exceeds wallet balance`);
  }
  return amount.length > 0 ? i18n._(msg`Enter a finite amount greater than zero`) : null;
}

function ctaLabelText(
  i18n: I18n,
  pending: boolean,
  signingStep: DepositFlowSigningStep | null,
  hasAmountError: boolean,
  amount: string,
  asset: string,
): string {
  // 签名中留在表单：两签按子步骤写这一签在签什么（文案与旧签名阶段页一致）。
  if (pending && signingStep === "approve") {
    return i18n._(msg({ message: `Approve ${ph({ asset })} in your wallet` }));
  }
  if (pending && signingStep === "deposit") return i18n._(msg`Confirm in your wallet`);
  if (pending) return i18n._(msg`Confirming deposit…`);
  if (hasAmountError || amount.trim() === "") return i18n._(msg`Enter an amount`);
  const CURRENT_ASSET = asset;
  return i18n._(
    msg({ message: `Deposit ${ph({ amount: amount.trim() })} ${ph({ CURRENT_ASSET })}` }),
  );
}

interface Props {
  readonly asset: CoreEvmTransferAsset;
  readonly coreBalance: BigNumber;
  readonly coreHypeBalance: BigNumber;
  readonly refreshCoreBalances: () => Promise<void>;
  readonly fundingAsset: string;
  readonly assetOptions: readonly FundingAssetOption[];
  readonly onAssetChange: (symbol: string) => void;
  readonly route: FundingRoute;
  readonly routes: readonly FundingRoute[];
  readonly onRouteChange: (routeId: FundingRouteId) => void;
  /** 宿主 `useHyperEvmDeposit` 的进行态 / 上一次提交的错误（拒签 ⇒「Nothing was sent」）。 */
  readonly pending: boolean;
  /** HyperEVM 两签（approve → deposit）当前子步骤；单签或非签名阶段 null。 */
  readonly signingStep?: DepositFlowSigningStep | null;
  readonly error: Error | null;
  readonly onSubmit: (amount: string) => void;
}

export function HyperEvmDepositForm({
  asset,
  coreBalance,
  coreHypeBalance,
  refreshCoreBalances,
  fundingAsset,
  assetOptions,
  onAssetChange,
  route,
  routes,
  onRouteChange,
  pending,
  signingStep = null,
  error,
  onSubmit,
}: Props) {
  const { t, i18n } = useLingui();
  const [amount, setAmount] = useState("");
  const control = useCoreEvmTransfer({
    asset,
    coreBalance,
    coreHypeBalance,
    refreshCoreBalances,
  });

  const validation = control.validate(DIRECTION, amount);
  const sourceBalance = control.sourceBalance(DIRECTION);
  const sourceBalanceText = coreEvmTransferBalanceText(asset, sourceBalance);
  const maximum = control.maximum(DIRECTION);
  const amountError = amountErrorText(i18n, validation.amount, amount);
  const missingHype = hypeGasText(
    validation.gas?.valid === false ? validation.gas.missingHype : null,
  );
  const gasCost = hypeGasText(control.gasQuote?.costHype);
  const gasError =
    validation.gas?.valid === false
      ? i18n._(
          msg({
            message: `Insufficient HYPE for gas. Missing ${ph({ missing: missingHype ?? "" })} HYPE`,
          }),
        )
      : null;
  const canSubmit =
    control.isEnabled && validation.amount.valid && validation.gas?.valid === true && !pending;

  const changeAmount = (value: string): void => {
    setAmount(value);
    control.quoteGas(DIRECTION, value);
  };

  const presets = maximum
    ? fundingAmountPresets(maximum, asset.transferableDecimals, t`Max`)
    : null;
  const gasDisplay = control.isGasLoading
    ? t`Estimating gas…`
    : gasCost !== null
      ? `${gasCost} HYPE`
      : "—";

  const ctaLabel = ctaLabelText(
    i18n,
    pending,
    signingStep,
    amountError !== null,
    amount,
    asset.displayName,
  );

  const handleSubmit = (): void => {
    if (!canSubmit) return;
    onSubmit(amount.trim());
  };

  return (
    <div className="flex flex-col gap-2.5" data-testid="deposit-hyperevm">
      <DepositSelectors
        asset={fundingAsset}
        assetOptions={assetOptions}
        onAssetChange={onAssetChange}
        route={route}
        routes={routes}
        onRouteChange={onRouteChange}
      />

      <FundingAmountWell
        value={amount}
        onChange={changeAmount}
        symbol={asset.displayName}
        presets={presets}
        available={sourceBalanceText}
        error={amountError ?? gasError}
        decimals={asset.transferableDecimals}
        testId="deposit-hyperevm-amount-input"
      />

      <FundingSummary
        rows={[
          { label: t`Network fee`, value: gasDisplay },
          { label: t`Network`, value: t`HyperEVM` },
          {
            label: t`You'll receive`,
            value: amount.trim() === "" ? "…" : `${amount.trim()} ${asset.displayName}`,
            strong: true,
          },
          { label: t`Est. arrival`, value: t`A few seconds` },
        ]}
      />

      <FundingNote>{fundingRouteWarning(i18n, route)}</FundingNote>

      {pending && signingStep !== null && (
        <p
          className="text-muted-foreground text-label text-center leading-4"
          data-testid="deposit-hyperevm-signing-step"
        >
          {signingStep === "approve" ? <Trans>Step 1 of 2</Trans> : <Trans>Step 2 of 2</Trans>}
        </p>
      )}

      <FundingCta
        loading={pending}
        disabled={!canSubmit}
        onClick={handleSubmit}
        data-testid="deposit-hyperevm-submit"
      >
        {ctaLabel}
      </FundingCta>

      {asset.kind === "coreDepositWallet" ? (
        <p
          className="text-muted-foreground text-label leading-4"
          data-testid="deposit-hyperevm-two-confirmations"
        >
          <Trans>
            Your wallet may ask you to confirm twice: approve {asset.displayName}, then deposit.
          </Trans>
        </p>
      ) : null}

      {error && <FundingWalletError error={error} isExternalDeposit />}
    </div>
  );
}
