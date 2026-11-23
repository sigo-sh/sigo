// EVM ⇄ Core 划转 sheet 的两屏 body（SIGLA-1068）——纯呈现，装配在 `CoreEvmTransferSheet`。
//
// 表单：方向（Spot to EVM / EVM to Spot + 路线说明）→ 两侧余额卡（HyperCore Spot / HyperEVM）→ 金额卡
// （MAX + 数量 / gas 错误）→ 预估 gas →（ERC-20 Spot→EVM）HL Caveats 风险说明 → 没发出的原因 → CTA。
// 签名之后由账户内划转 Flow 接管（`CoreEvmTransferFlowStatus`，ADR-0238），本表单不再承载阶段与回执。
//
// 校验结论、来源余额、MAX、gas 报价全取 `useCoreEvmTransfer`（与 web 同一个 hook），文案逐字对齐 web
// `CoreEvmTransferDialog`；空金额不印错误（未填由 CTA 置灰承载）。设计稿无划转表单，版式沿用 mobile
// 资金表单（Send sheet / 划转 sheet）的井色填充卡。
//
// 隐私：与 Send / 划转 / 提现表单同口径不遮——用户主动发起的资金动作，额度是填写依据。
import { Text, View } from "react-native";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import type BigNumber from "bignumber.js";

import type {
  CoreEvmTransferAsset,
  CoreEvmTransferControl,
  CoreEvmTransferDirection,
} from "@sigla/funds";
import { coreEvmTransferBalanceText, hypeGasText } from "@sigla/funds/shell";
import { withThousands } from "@sigla/shared-kernel";

import { Button, Callout, Chip, FieldError, Input, Row, Segmented } from "../../../../ui";
import { retainValidFundingAmountInput } from "../../../funding/fundingRoutePresentation";
import {
  coreEvmTransferFailedText,
  coreEvmTransferSubmitFailureText,
} from "./coreEvmTransferResultText";
import { coreEvmTransferRouteText } from "./coreEvmTransferRouteText";

interface CoreEvmTransferFormProps {
  readonly control: CoreEvmTransferControl;
  readonly asset: CoreEvmTransferAsset;
  readonly coin: string;
  readonly direction: CoreEvmTransferDirection;
  readonly amount: string;
  readonly onDirectionChange: (direction: CoreEvmTransferDirection) => void;
  readonly onAmountChange: (amount: string) => void;
  /** 提交本身抛错（拿不到任何结果）：按失败给安全重试提示。 */
  readonly submitThrew: boolean;
  /**
   * 表单开着之后入口闸又不再就绪（gas 余额掉线等）时的说明；读中为 null 但仍置灰。表单不因此卸载——
   * 进行中的划转与回执不能被读态翻转吞掉。
   */
  readonly unavailableReason: string | null;
  readonly isEntryReady: boolean;
  /** 只在校验全过时调用，带上已校验的金额。 */
  readonly onSubmit: (amount: BigNumber) => void;
}

export function CoreEvmTransferForm({
  control,
  asset,
  coin,
  direction,
  amount,
  onDirectionChange,
  onAmountChange,
  submitThrew,
  unavailableReason,
  isEntryReady,
  onSubmit,
}: CoreEvmTransferFormProps) {
  const { t, i18n } = useLingui();
  const validation = control.validate(direction, amount);
  const maximum = control.maximum(direction);
  const coreBalance = control.sourceBalance("coreToEvm");
  const evmBalance = control.sourceBalance("evmToCore");
  const coreBalanceText = coreEvmTransferBalanceText(asset, coreBalance);
  const evmBalanceText = coreEvmTransferBalanceText(asset, evmBalance);
  const amountError = !validation.amount.valid
    ? validation.amount.reason === "unrepresentable"
      ? t`Amount cannot be represented on both Core and EVM without burning a decimal tail`
      : validation.amount.reason === "insufficientBalance"
        ? t`Amount exceeds the source balance`
        : amount.length > 0
          ? t`Enter a finite amount greater than zero`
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
  const submitFailure = control.submitFailure;
  const canSubmit =
    isEntryReady &&
    control.isEnabled &&
    validation.amount.valid &&
    validation.gas?.valid === true &&
    !control.isPending;
  const balanceText = (text: string | null): string =>
    text === null ? (control.isBalancesLoading ? "…" : "—") : `${withThousands(text)} ${coin}`;
  const gasDisplay = control.isGasLoading
    ? t`Estimating gas…`
    : gasCost !== null
      ? `${gasCost} HYPE`
      : "—";

  return (
    <View className="gap-3.5 pb-2">
      <Text className="font-normal px-0.5 text-label leading-[18px] text-muted-foreground">
        {t`Move this token between HyperCore Spot and HyperEVM.`}
      </Text>

      <View className="gap-1.5">
        <Text className="font-semibold px-1 text-label text-muted-foreground">{t`Direction`}</Text>
        <Segmented
          testID="core-evm-transfer-direction"
          options={[
            { value: "coreToEvm", label: t`Spot to EVM` },
            { value: "evmToCore", label: t`EVM to Spot` },
          ]}
          value={direction}
          onChange={(value) => {
            if (value === "coreToEvm" || value === "evmToCore") onDirectionChange(value);
          }}
        />
        <Text testID="core-evm-transfer-route" className="font-normal px-1 text-label text-text-3">
          {coreEvmTransferRouteText(i18n, direction)}
        </Text>
      </View>

      <View className="rounded-card bg-fill-2 px-3.5 py-1">
        <Row
          size="sm"
          label={t`HyperCore Spot`}
          value={balanceText(coreBalanceText)}
          testID="core-evm-transfer-core-balance"
        />
        <Row
          size="sm"
          divider
          label={t`HyperEVM`}
          value={balanceText(evmBalanceText)}
          testID="core-evm-transfer-evm-balance"
        />
      </View>

      <View className="rounded-card bg-fill-3 px-4 py-3.5">
        <Text className="font-normal text-body text-muted-foreground">{t`Amount`}</Text>
        <View className="mt-1.5 flex-row items-center gap-2">
          <Input
            testID="core-evm-transfer-amount"
            accessibilityLabel={t`Amount`}
            value={amount}
            onChangeText={(next) => onAmountChange(retainValidFundingAmountInput(next, amount))}
            placeholder="0.00"
            keyboardType="decimal-pad"
            className="flex-1 p-0 text-display-sm font-bold tabular-nums text-foreground"
          />
          <Text className="font-normal text-body text-text-3">{coin}</Text>
          {/* MAX 依赖 gas 报价（HYPE 自身要留 gas）：报价未到时不出，不给一个会被 gas 校验打回的值。 */}
          {maximum !== null && (
            <Chip testID="core-evm-transfer-max" onPress={() => onAmountChange(maximum.toFixed())}>
              {t`Max`}
            </Chip>
          )}
        </View>
        {amountError !== null && (
          <FieldError testID="core-evm-transfer-amount-error" className="mt-2">
            {amountError}
          </FieldError>
        )}
        {gasError !== null && (
          <FieldError testID="core-evm-transfer-gas-error" className="mt-2">
            {gasError}
          </FieldError>
        )}
      </View>

      <Row size="sm" label={t`Estimated gas`} value={gasDisplay} testID="core-evm-transfer-gas" />

      {asset.kind === "erc20" && direction === "coreToEvm" && (
        <Callout tone="warning" testID="core-evm-transfer-caveat">
          {i18n._(
            msg({
              message: `HyperCore credits ${ph({ coin })} by calling its HyperEVM contract. Hyperliquid notes: “There are no guarantees about what the transfer call does on the EVM.” We check the contract before you sign and again when it arrives.`,
            }),
          )}
        </Callout>
      )}
      {submitFailure !== null && (
        <FieldError testID="core-evm-transfer-error" className="mx-1">
          {coreEvmTransferSubmitFailureText(i18n, submitFailure)}
        </FieldError>
      )}
      {submitFailure === null && submitThrew && (
        <FieldError testID="core-evm-transfer-error" className="mx-1">
          {coreEvmTransferFailedText(i18n)}
        </FieldError>
      )}
      {unavailableReason !== null && (
        <FieldError testID="core-evm-transfer-unavailable" className="mx-1">
          {unavailableReason}
        </FieldError>
      )}

      <Button
        testID="core-evm-transfer-confirm"
        variant="primary"
        size="large"
        full
        disabled={!canSubmit}
        onPress={() => {
          if (canSubmit && validation.amount.valid) onSubmit(validation.amount.amount);
        }}
      >
        {control.isPending ? t`Transferring…` : t`Confirm transfer`}
      </Button>
    </View>
  );
}
