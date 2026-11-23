// HyperEvmWithdrawPanel — HyperEVM route 的提现面（SIGLA-875；提交后走 Withdrawal Flow，ADR-0159），
// 与 HyperEvmDepositPanel 同构。
//
// 余额 / MAX / 精度校验 / HYPE gas 预估复用 Core↔EVM transfer 的读侧（`useCoreEvmTransfer`，方向钉死
// `coreToEvm`），无需目的地址输入（协议目的地固定为发起方自己的地址）。提交由宿主的 `useHyperEvmWithdraw`
// 执行并写入 Withdrawal Flow——签名之后宿主即切到 Flow 阶段页（处理中 → 已到账），本面板只负责输入与提交，
// 不持有任何进度状态。提交前闸挡下时（Circle 暂停 / 收款人受限 / 读不到）面板说明原因。
import { useState } from "react";
import { Text } from "react-native";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import type BigNumber from "bignumber.js";

import {
  useCoreEvmTransfer,
  type CoreEvmTransferAsset,
  type FundingAssetOption,
  type FundingRoute,
  type FundingRouteId,
} from "@sigla/funds";
import {
  coreEvmTransferBalanceText,
  hypeGasText,
  hyperEvmWithdrawalBlockOf,
  withdrawalFlowArrivalEta,
} from "@sigla/funds/shell";
import { withThousands, type Address } from "@sigla/shared-kernel";

import { PresentationErrorText } from "../../../platform/errors/PresentationErrorText";
import { Button, Chip, FieldError, Input, Row } from "../../../ui";
import { FundingAssetChoice } from "../FundingAssetChoice";
import { FundingNetworkChoice } from "../FundingNetworkChoice";
import {
  retainValidFundingAmountInput,
  useFundingWriteErrorSummary,
} from "../fundingRoutePresentation";
import { hyperEvmGateBlockedText } from "../hyperEvmGateBlockedText";
import { TransferPanelShell } from "../TransferPanelShell";
import { WithdrawDestinationAddress } from "./WithdrawDestinationAddress";

const DIRECTION = "coreToEvm" as const;

interface Props {
  readonly asset: CoreEvmTransferAsset;
  readonly coreBalance: BigNumber;
  readonly coreHypeBalance: BigNumber;
  readonly refreshCoreBalances: () => Promise<void>;
  /** 账户自身地址：Core → HyperEVM 协议只能到发送方自身地址（ADR-0160），不可编辑；本 route 只对外部钱包发布。 */
  readonly accountAddress: Address;
  readonly fundingAsset: string;
  readonly assetOptions: readonly FundingAssetOption[];
  readonly onAssetChange: (symbol: string) => void;
  readonly route: FundingRoute;
  readonly routes: readonly FundingRoute[];
  readonly onRouteChange: (routeId: FundingRouteId) => void;
  /** 宿主 `useHyperEvmWithdraw` 的进行态（读闸 / 签名 / 提交期）。 */
  readonly pending: boolean;
  /** 拒签 / 闸挡下后回到面板时带回上次金额。 */
  readonly defaultAmount?: string | undefined;
  /** 上一次提交的错误（拒签 / 提交前闸 ⇒「Nothing was sent」）。 */
  readonly error: Error | null;
  /** 结果未知后经账本核实确认没发出（宿主 `useWithdrawalFlow().notSent`）。 */
  readonly notSent: boolean;
  readonly onSubmit: (amount: string) => void;
}

export function HyperEvmWithdrawPanel({
  asset,
  coreBalance,
  coreHypeBalance,
  refreshCoreBalances,
  accountAddress,
  fundingAsset,
  assetOptions,
  onAssetChange,
  route,
  routes,
  onRouteChange,
  pending,
  defaultAmount,
  error,
  notSent,
  onSubmit,
}: Props) {
  const { t, i18n } = useLingui();
  const errorSummary = useFundingWriteErrorSummary(error);
  const [amount, setAmount] = useState(defaultAmount ?? "");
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
        ? i18n._(msg`Amount exceeds withdrawable balance`)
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
  const ctaLabel = pending
    ? i18n._(msg`Confirming withdrawal…`)
    : amountError !== null || amount.trim() === ""
      ? i18n._(msg`Enter an amount`)
      : i18n._(
          msg({ message: `Withdraw ${ph({ amount: amount.trim() })} ${ph({ CURRENT_ASSET })}` }),
        );

  const arrivalEta = withdrawalFlowArrivalEta(route.id);
  const blockedReason = hyperEvmWithdrawalBlockOf(error);
  return (
    <TransferPanelShell
      footer={
        <Button
          loading={pending}
          testID="withdraw-hyperevm-submit"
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
        testID="withdraw-asset"
        direction="withdraw"
        assetOptions={assetOptions}
        selected={fundingAsset}
        onSelect={onAssetChange}
      />
      <FundingNetworkChoice
        direction="withdraw"
        testID="withdraw-network"
        label={t`Withdraw to network`}
        routes={routes}
        selectedId={route.id}
        onSelect={onRouteChange}
      />

      <WithdrawDestinationAddress
        testID="withdraw-destination"
        title={t`Destination`}
        caption={t`Your account address on HyperEVM`}
        address={accountAddress}
      />

      <Input
        testID="withdraw-hyperevm-amount-input"
        accessibilityLabel={t`Amount`}
        value={amount}
        onChangeText={(next) => {
          const value = retainValidFundingAmountInput(next, amount);
          setAmount(value);
          control.quoteGas(DIRECTION, value);
        }}
        placeholder="0.00"
        keyboardType="decimal-pad"
        className="rounded-card bg-fill-2 px-4 py-3.5 text-display-sm font-bold tabular-nums text-foreground"
      />
      {sourceBalanceText !== null && (
        <Text
          testID="withdraw-hyperevm-amount-capacity"
          className="font-mono px-1 text-label text-text-3"
        >
          {`${withThousands(sourceBalanceText)} ${asset.displayName} available`}
        </Text>
      )}
      {(amountError ?? gasError) !== null && (
        <FieldError testID="withdraw-hyperevm-amount-error" className="mx-1">
          {amountError ?? gasError}
        </FieldError>
      )}
      {maximum !== null && (
        <Chip
          testID="withdraw-hyperevm-amount-max"
          onPress={() => {
            const value = maximum.toFixed();
            setAmount(value);
            control.quoteGas(DIRECTION, value);
          }}
        >
          {t`Max`}
        </Chip>
      )}

      <Row size="sm" label={t`Network fee`} testID="withdraw-hyperevm-fee" value={gasDisplay} />
      <Row size="sm" mono={false} label={t`Network`} value={t`HyperEVM`} />
      <Row
        size="sm"
        label={t`You'll receive`}
        testID="withdraw-hyperevm-net"
        value={amount.trim() === "" ? "—" : `${amount.trim()} ${asset.displayName}`}
      />
      <Row
        size="sm"
        mono={false}
        label={t`Est. arrival`}
        // 档位由 domain 给（与 Withdrawal Flow 的 slow 阈值同源），壳只选文案。
        value={arrivalEta === "seconds" ? t`A few seconds` : t`~1 min`}
      />

      {notSent && (
        <FieldError testID="withdraw-not-sent" className="mx-1">
          {t`We checked Hyperliquid and this withdrawal didn't go through. Nothing was sent — you can try again.`}
        </FieldError>
      )}
      {blockedReason !== null ? (
        <FieldError testID="withdraw-hyperevm-blocked" className="mx-1">
          {hyperEvmGateBlockedText(i18n, blockedReason)}
        </FieldError>
      ) : error !== null ? (
        <PresentationErrorText
          testID="withdraw-hyperevm-error"
          summary={errorSummary}
          cause={error}
        />
      ) : null}
    </TransferPanelShell>
  );
}
