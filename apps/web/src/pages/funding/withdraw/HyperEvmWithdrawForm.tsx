/**
 * HyperEvmWithdrawForm — HyperEVM route 的提现表单（SIGLA-875；提交后走 Withdrawal Flow，ADR-0159），
 * 与 HyperEvmDepositForm 同构。
 *
 * 余额 / MAX / 精度校验 / HYPE gas 预估复用 Core↔EVM transfer 的读侧（`useCoreEvmTransfer`，方向钉死
 * `coreToEvm`），无需目的地址输入（协议目的地固定为发起方自己的地址）。提交由宿主的 `useHyperEvmWithdraw`
 * 执行并写入 Withdrawal Flow——签名开始后宿主即切到 Flow 阶段页（签名 → 处理中 → 已到账），本表单只负责
 * 输入与提交，不持有任何进度状态。提交前闸挡下时（Circle 暂停 / 收款人受限 / 读不到）表单说明原因。
 *
 * 本 route 只对能在 App 外动用资金的钱包发布（宿主按 `offersHyperEvmRoute` 判，ADR-0160 修订）：
 * 内嵌 master 在 HyperEVM 无 gas、App 无转回，提过去即搁浅。
 */
import { useState } from "react";
import type { I18n } from "@lingui/core";
import { msg, ph } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import type BigNumber from "bignumber.js";
import { Wallet } from "lucide-react";

import {
  useCoreEvmTransfer,
  type CoreEvmTransferAmountValidation,
  type CoreEvmTransferAsset,
  type FundingRoute,
  type FundingRouteId,
  type HyperEvmWithdrawalGateBlock,
} from "@sigla/funds";
import {
  coreEvmTransferBalanceText,
  hypeGasText,
  hyperEvmWithdrawalBlockOf,
  withdrawalFlowArrivalEta,
} from "@sigla/funds/shell";
import { shortenAddress } from "@sigla/shared-kernel";
import { maskBalance } from "@sigla/trade-settings";
import { Field, FieldLabel } from "@sigla/uikit/ui/field";

import { useMaskBalances } from "@/account";

import { fundingAmountPresets } from "../fundingAmountInput";
import type { FundingAssetOption } from "../FundingAssets";
import {
  FundingAmountWell,
  FundingAssetPicker,
  FundingCta,
  FundingNetworkRow,
  FundingNote,
  FundingSummary,
} from "../FundingFormBlocks";
import { fundingRouteWarning } from "../FundingRouteText";
import { WithdrawWalletError } from "../FundingWalletError";

const DIRECTION = "coreToEvm" as const;

/** 提交前闸挡下的原因（ADR-0159 决策 9）：都发生在签名之前，确定什么都没发出。 */
function gateBlockedText(reason: HyperEvmWithdrawalGateBlock): React.ReactNode {
  switch (reason) {
    case "coreDepositWalletPaused":
      return <Trans>Circle has paused USDC withdrawals to HyperEVM. Nothing was sent.</Trans>;
    case "usdcPaused":
      return <Trans>Circle has paused USDC on HyperEVM. Nothing was sent.</Trans>;
    case "recipientBlacklisted":
      return <Trans>This address can&apos;t receive USDC on HyperEVM. Nothing was sent.</Trans>;
    case "unreadable":
      return (
        <Trans>
          We couldn&apos;t check HyperEVM before sending. Nothing was sent — try again in a moment.
        </Trans>
      );
  }
}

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
    return i18n._(msg`Amount exceeds withdrawable balance`);
  }
  return amount.length > 0 ? i18n._(msg`Enter a finite amount greater than zero`) : null;
}

function ctaLabelText(
  i18n: I18n,
  pending: boolean,
  hasAmountError: boolean,
  amount: string,
  asset: string,
): string {
  if (pending) return i18n._(msg`Confirming withdrawal…`);
  if (hasAmountError || amount.trim() === "") return i18n._(msg`Enter an amount`);
  const CURRENT_ASSET = asset;
  return i18n._(
    msg({ message: `Withdraw ${ph({ amount: amount.trim() })} ${ph({ CURRENT_ASSET })}` }),
  );
}

interface Props {
  readonly asset: CoreEvmTransferAsset;
  readonly coreBalance: BigNumber;
  readonly coreHypeBalance: BigNumber;
  readonly refreshCoreBalances: () => Promise<void>;
  /** 目的地 = 账户自身 master 在 HyperEVM 上的同一地址；null = 未就绪。 */
  readonly masterAddress: string | null;
  readonly fundingAsset: string;
  readonly assetOptions: readonly FundingAssetOption[];
  readonly onAssetChange: (symbol: string) => void;
  readonly route: FundingRoute;
  readonly routes: readonly FundingRoute[];
  readonly onRouteChange: (routeId: FundingRouteId) => void;
  /** 宿主 `useHyperEvmWithdraw` 的进行态 / 上一次提交的错误（拒签 / 提交前闸 ⇒「Nothing was sent」）。 */
  readonly pending: boolean;
  /** 拒签 / 闸挡下后回到表单时带回上次金额。 */
  readonly defaultAmount?: string | undefined;
  readonly error: Error | null;
  /** 结果未知后经账本核实确认没发出（宿主 `useWithdrawalFlow().notSent`）。 */
  readonly notSent: boolean;
  readonly onSubmit: (amount: string) => void;
}

export function HyperEvmWithdrawForm({
  asset,
  coreBalance,
  coreHypeBalance,
  refreshCoreBalances,
  masterAddress,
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
  const maskBalances = useMaskBalances();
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

  const ctaLabel = ctaLabelText(i18n, pending, amountError !== null, amount, asset.displayName);

  const handleSubmit = (): void => {
    if (!canSubmit) return;
    onSubmit(amount.trim());
  };

  const arrivalEta = withdrawalFlowArrivalEta(route.id);
  const blockedReason = hyperEvmWithdrawalBlockOf(error);
  return (
    <div className="flex flex-col gap-2.5" data-testid="withdraw-hyperevm">
      <FundingAssetPicker
        asset={fundingAsset}
        assetOptions={assetOptions}
        onAssetChange={onAssetChange}
      />
      <FundingNetworkRow
        label={t`Withdraw to network`}
        route={route}
        routes={routes}
        onRouteChange={onRouteChange}
        testId="withdraw-network"
      />

      <FundingAmountWell
        value={amount}
        onChange={changeAmount}
        symbol={asset.displayName}
        presets={presets}
        available={sourceBalanceText === null ? null : maskBalance(sourceBalanceText, maskBalances)}
        error={amountError ?? gasError}
        decimals={asset.transferableDecimals}
        testId="withdraw-hyperevm-amount-input"
      />

      <Field className="gap-1.5">
        <FieldLabel className="text-muted-foreground text-label leading-4 font-normal">
          {t`Destination`}
        </FieldLabel>
        <div
          className="bg-fill-2 border-input-well-edge rounded-container flex items-center gap-2 border px-3.5 py-[11px]"
          data-testid="withdraw-hyperevm-destination"
        >
          <span className="bg-fill-2 text-muted-foreground flex size-5 shrink-0 items-center justify-center rounded-full">
            <Wallet className="size-3" aria-hidden="true" />
          </span>
          <span
            className="text-foreground text-label leading-4 font-normal"
            title={masterAddress ?? undefined}
          >
            {shortenAddress(masterAddress ?? undefined) || "—"}
          </span>
          <span className="text-muted-foreground text-label ml-auto leading-4 font-normal whitespace-nowrap">
            {/* 协议只能到账户自身地址（ADR-0160）；内嵌钱包用户没有「连接」的钱包，不叫 Connected wallet */}
            {t`Your account address on HyperEVM`}
          </span>
        </div>
      </Field>

      <FundingSummary
        rows={[
          { label: t`Network fee`, value: gasDisplay },
          { label: t`Network`, value: t`HyperEVM` },
          {
            label: t`You'll receive`,
            value: amount.trim() === "" ? "…" : `${amount.trim()} ${asset.displayName}`,
            strong: true,
          },
          {
            label: t`Est. arrival`,
            // 档位由 domain 给（与 Withdrawal Flow 的 slow 阈值同源），壳只选文案。
            value: arrivalEta === "seconds" ? t`A few seconds` : t`~1 min`,
          },
        ]}
      />

      <FundingNote>{fundingRouteWarning(i18n, route)}</FundingNote>

      {notSent && (
        <p className="text-short text-label" data-testid="withdraw-not-sent">
          <Trans>
            We checked Hyperliquid and this withdrawal didn&apos;t go through. Nothing was sent —
            you can try again.
          </Trans>
        </p>
      )}
      {blockedReason !== null ? (
        <p className="text-short text-label" role="alert" data-testid="withdraw-hyperevm-blocked">
          {gateBlockedText(blockedReason)}
        </p>
      ) : error ? (
        <WithdrawWalletError error={error} />
      ) : null}

      <FundingCta
        loading={pending}
        disabled={!canSubmit}
        onClick={handleSubmit}
        data-testid="withdraw-hyperevm-submit"
      >
        {ctaLabel}
      </FundingCta>
    </div>
  );
}
