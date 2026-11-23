// HyperEvmDepositPanel — HyperEVM route 的充值面（SIGLA-875），与 web
// `apps/web/src/pages/funding/deposit/HyperEvmDepositForm.tsx` 同构。
//
// 余额 / MAX / 精度校验 / HYPE gas 预估复用 Core↔EVM transfer 的读侧（`useCoreEvmTransfer`，方向钉死
// `evmToCore`）；提交由 Deposit 屏的 `useHyperEvmDeposit` 执行并写入 Deposit Flow（ADR-0158）——
// deposit tx 发出后屏幕切到 Flow 的入账中 / 已到账页，本面只负责输入与签名期 CTA。签名期 CTA 按
// Flow 的子步骤如实显示 approve → deposit 两次钱包确认。mobile 无 external/embedded 分叉——
// Deposit 屏本就是「输入金额→手动签」单一流程（与 DepositPanel 的 `useDeposit` 手动 mutate 同一形态）。
import { useState } from "react";
import { Text, View } from "react-native";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import type BigNumber from "bignumber.js";

import {
  useCoreEvmTransfer,
  type CoreEvmTransferAsset,
  type DepositFlowSigningStep,
  type FundingAssetOption,
  type FundingRoute,
  type FundingRouteId,
} from "@sigla/funds";
import { coreEvmTransferBalanceText, hypeGasText } from "@sigla/funds/shell";
import { withThousands } from "@sigla/shared-kernel";

import { PresentationErrorText } from "../../../platform/errors/PresentationErrorText";
import { Button, Chip, FieldError, Input, Row } from "../../../ui";
import { FundingAssetChoice } from "../FundingAssetChoice";
import { FundingNetworkChoice } from "../FundingNetworkChoice";
import {
  retainValidFundingAmountInput,
  useFundingWriteErrorSummary,
} from "../fundingRoutePresentation";
import { TransferPanelShell } from "../TransferPanelShell";

const DIRECTION = "evmToCore" as const;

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
  /** Deposit 屏 `useHyperEvmDeposit` 的进行态 / 上一次提交的错误。 */
  readonly pending: boolean;
  readonly error: Error | null;
  /** 签名期 Flow 的子步骤（approve → deposit）；单签或未在签名时为 `null`。 */
  readonly signingStep: DepositFlowSigningStep | null;
  readonly onSubmit: (amount: string) => void;
}

export function HyperEvmDepositPanel({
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
  error,
  signingStep,
  onSubmit,
}: Props) {
  const { t, i18n } = useLingui();
  const errorSummary = useFundingWriteErrorSummary(error);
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
  const canSubmit =
    control.isEnabled && validation.amount.valid && validation.gas?.valid === true && !pending;

  const amountError = !validation.amount.valid
    ? validation.amount.reason === "unrepresentable"
      ? i18n._(
          msg`Amount cannot be represented on both Core and EVM without burning a decimal tail`,
        )
      : validation.amount.reason === "insufficientBalance"
        ? i18n._(msg`Amount exceeds wallet balance`)
        : amount.length > 0
          ? i18n._(msg`Enter a finite amount greater than zero`)
          : null
    : null;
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

  const gasDisplay = control.isGasLoading
    ? t`Estimating gas…`
    : gasCost !== null
      ? `${gasCost} HYPE`
      : "—";

  const CURRENT_ASSET = asset.displayName;
  const ctaLabel = !pending
    ? amountError !== null || amount.trim() === ""
      ? i18n._(msg`Enter an amount`)
      : i18n._(
          msg({ message: `Deposit ${ph({ amount: amount.trim() })} ${ph({ CURRENT_ASSET })}` }),
        )
    : signingStep === "approve"
      ? i18n._(msg({ message: `Approve ${ph({ CURRENT_ASSET })} in wallet (1/2)…` }))
      : signingStep === "deposit"
        ? i18n._(msg`Confirm deposit in wallet (2/2)…`)
        : null;

  return (
    <TransferPanelShell
      footer={
        <Button
          loading={pending}
          testID="deposit-hyperevm-submit"
          variant="primary"
          size="large"
          full
          disabled={!canSubmit}
          onPress={() => canSubmit && onSubmit(amount.trim())}
        >
          {ctaLabel}
        </Button>
      }
    >
      <FundingAssetChoice
        testID="deposit-asset"
        direction="deposit"
        assetOptions={assetOptions}
        selected={fundingAsset}
        onSelect={onAssetChange}
      />
      <FundingNetworkChoice
        direction="deposit"
        testID="deposit-network"
        label={t`Deposit from network`}
        routes={routes}
        selectedId={route.id}
        onSelect={onRouteChange}
      />

      <View className="rounded-card bg-fill-2 px-4 py-3.5">
        <View className="flex-row items-center justify-between gap-3">
          <Text className="font-normal text-body text-muted-foreground">{t`Amount`}</Text>
          {sourceBalanceText !== null && (
            <Text
              testID="deposit-hyperevm-amount-capacity"
              className="font-mono text-label text-text-3"
            >
              {`${withThousands(sourceBalanceText)} ${asset.displayName} available`}
            </Text>
          )}
        </View>
        <View className="mt-1.5 flex-row items-baseline gap-2">
          <Input
            testID="deposit-hyperevm-amount-input"
            accessibilityLabel={t`Amount`}
            value={amount}
            onChangeText={(next) => {
              const value = retainValidFundingAmountInput(next, amount);
              setAmount(value);
              control.quoteGas(DIRECTION, value);
            }}
            placeholder="0.00"
            keyboardType="decimal-pad"
            className="flex-1 p-0 text-display-sm font-bold tabular-nums text-foreground"
          />
          <Text className="font-normal text-body text-text-3">{asset.displayName}</Text>
        </View>
        {(amountError ?? gasError) !== null && (
          <FieldError testID="deposit-hyperevm-amount-error" className="mt-2">
            {amountError ?? gasError}
          </FieldError>
        )}
        {maximum !== null && (
          <View className="mt-3 flex-row items-center gap-2">
            <Chip
              testID="deposit-hyperevm-amount-max"
              onPress={() => {
                const value = maximum.toFixed();
                setAmount(value);
                control.quoteGas(DIRECTION, value);
              }}
            >
              {t`Max`}
            </Chip>
          </View>
        )}
      </View>

      <View className="px-1">
        <Row size="sm" label={t`Network fee`} testID="deposit-hyperevm-fee" value={gasDisplay} />
        <Row size="sm" mono={false} label={t`Network`} value={t`HyperEVM`} />
        <Row
          size="sm"
          label={t`You'll receive`}
          testID="deposit-hyperevm-net"
          value={amount.trim() === "" ? "—" : `${amount.trim()} ${asset.displayName}`}
        />
        <Row size="sm" mono={false} label={t`Est. arrival`} value={t`A few seconds`} />
      </View>

      {asset.kind === "coreDepositWallet" && (
        <Text
          testID="deposit-hyperevm-two-confirmations"
          className="font-normal text-label text-muted-foreground"
        >
          {i18n._(
            msg({
              message: `Your wallet may ask you to confirm twice: approve ${ph({ CURRENT_ASSET })}, then deposit.`,
            }),
          )}
        </Text>
      )}

      {error && (
        <PresentationErrorText
          testID="deposit-hyperevm-error"
          summary={errorSummary}
          cause={error}
        />
      )}
    </TransferPanelShell>
  );
}
