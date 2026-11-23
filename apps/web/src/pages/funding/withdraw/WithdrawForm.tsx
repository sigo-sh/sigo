/**
 * WithdrawForm — 提现表单（09-14 稿 `pc/withdraw-modal.jsx`，与 DepositForm 同构，SIGLA-711）。
 *
 * 资产卡 → 锁定网络行 → 资产计价金额井（25% / 50% / Max）→ 目的地（外部钱包固定已连钱包；
 * 内嵌钱包必填，ADR-0160，见 `WithdrawDestinationField`）→ summary → 注记 → CTA。Asset / route 由宿主按 `@sigla/funds` capability 投影传入
 * （SIGLA-294）；MAX 由 funds domain 向下量化为协议安全值后传入。route fee 从提现金额中扣，
 * summary 恒显费用 / 到账净额。签名进度不在表单里：提交后宿主换成 Withdrawal Flow 的签名阶段页；
 * 拒签回到表单时带回上次金额（`defaultAmount`），错误区给出落地说明（`WithdrawWalletError`）。
 */
import { useState } from "react";
import type { I18n } from "@lingui/core";
import { msg, ph } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import type BigNumber from "bignumber.js";

import {
  useWithdrawDestinationEntry,
  type FundingRoute,
  type FundingRouteId,
  type FundingRouteQuote,
  type WithdrawalSigningStep,
  type WithdrawAmountIssue,
  type WithdrawDestinationMode,
} from "@sigla/funds";
import { withdrawAmountVerdict } from "@sigla/funds/shell";
import {
  formatCapacityQuote,
  withThousands,
  type Address,
  type Network,
} from "@sigla/shared-kernel";
import { maskBalance } from "@sigla/trade-settings";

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
import { getFundingNetworkTitleChainLabel } from "../FundingNetwork";
import { fundingRouteNetworkLabel } from "../FundingRouteText";
import { WithdrawWalletError } from "../FundingWalletError";
import { WithdrawDestinationField } from "./WithdrawDestinationField";
import { withdrawDestinationCtaText } from "./withdrawDestinationText";
import { formatWithdrawAmount } from "./withdrawFlowLabels";

/** 金额井内红字（稿：Minimum withdrawal is … / Exceeds withdrawable balance）；空 / 未知不报。 */
function withdrawInlineError(
  i18n: I18n,
  issue: WithdrawAmountIssue | null,
  minimum: string,
  asset: string,
): string | null {
  if (issue === "below-fee") {
    return i18n._(msg({ message: `Minimum withdrawal is ${ph({ minimum })} ${ph({ asset })}` }));
  }
  if (issue === "exceeds-max") return i18n._(msg`Exceeds withdrawable balance`);
  return null;
}

/** 稿注记：`Withdrawn from your account to Arbitrum. Minimum 2 USDC.` */
function withdrawNoteText(i18n: I18n, chain: string, minimum: string, asset: string): string {
  return i18n._(
    msg({
      message: `Withdrawn from your account to ${ph({ chain })}. Minimum ${ph({ minimum })} ${ph({ asset })}.`,
    }),
  );
}

interface Props {
  /** 已按 withdraw3 精度向下量化的 mode-aware 可提总额。 */
  maxUsdc: BigNumber;
  /** 已连钱包 master；null = 未就绪。`connected-wallet` 模式下即提现目的地。 */
  masterAddress: string | null;
  /** 外部钱包 = 固定已连钱包；内嵌钱包 = 用户必填（ADR-0160）。 */
  destinationMode: WithdrawDestinationMode;
  /** `custom` 模式输入框初值：拒签回到表单带回上次所填，否则为该账户上次用过的地址；无则空。 */
  defaultDestination?: string | undefined;
  network: Network;
  /** 当前选中资产（宿主按已发布 capability 收敛后传入）。 */
  asset: string;
  assetOptions: readonly FundingAssetOption[];
  onAssetChange: (symbol: string) => void;
  /** 宿主保证只传 CCTP/Legacy——HyperEVM route 走专属 `HyperEvmWithdrawForm`
   * （`routes` 用于下拉仍是完整 `FundingRoute[]`，包含 HyperEVM）。 */
  route: FundingRoute;
  /** 本 route 的提现报价；null = CCTP 费未就绪（fail closed 不可提交）。 */
  quote: FundingRouteQuote | null;
  routes: readonly FundingRoute[];
  onRouteChange?: (routeId: FundingRouteId) => void;
  pending: boolean;
  /** 在途执行计划的当前签名步骤（分离账户 spot→perp 划转 + 提现两签）；非 pending 为 null。 */
  progress?: WithdrawalSigningStep | null;
  /** 上次提交的金额（拒签 / 提交前失败回到表单时带回，便于直接重试）。 */
  defaultAmount?: string | undefined;
  error: Error | null;
  /** 提交结果未知、经 HL 账本核实确认没发出：说「Nothing was sent」，可直接重试。 */
  notSent?: boolean;
  onSubmit: (amount: string, destination: Address) => void;
}

export function WithdrawForm({
  maxUsdc,
  masterAddress,
  destinationMode,
  defaultDestination,
  network,
  asset,
  assetOptions,
  onAssetChange,
  route,
  quote,
  routes,
  onRouteChange = () => undefined,
  pending,
  progress = null,
  defaultAmount = "",
  error,
  notSent = false,
  onSubmit,
}: Props) {
  const { t, i18n } = useLingui();
  const maskBalances = useMaskBalances();
  const [amount, setAmount] = useState(defaultAmount);
  const destination = useWithdrawDestinationEntry({
    mode: destinationMode,
    master: masterAddress,
    defaultValue: defaultDestination,
  });

  // 宿主保证 route.id !== "hyperevm"（该 route 走专属 HyperEvmWithdrawForm）；误传是接线错误。
  if (route.id === "hyperevm") {
    throw new Error("WithdrawForm: HyperEVM route must render via HyperEvmWithdrawForm instead");
  }

  const trimmed = amount.trim();
  // 净额恒显（稿 summary 常驻）：报价未就绪时显 "…"，非法金额按 0 算。
  const { issue, net, canSubmit: amountReady } = withdrawAmountVerdict(trimmed, quote, maxUsdc);
  const canSubmit = amountReady && destination.address !== null && !pending;

  // 仅展示格式化（业务校验/净额在 domain）
  // 🔒 可提取额度是容量上限，方向必须向下——向上会让用户提交超额请求吃 reject（ADR-0132）
  const maxDisplay = formatCapacityQuote(maxUsdc);
  const chain = getFundingNetworkTitleChainLabel(network);
  const minimumUsdc = quote ? withThousands(quote.minimum.toFixed()) : "…";
  // 预设按资产精度向下截断（USDC 6 位 = withdraw3 精度），Max 即宿主已量化的上限。
  const presets = fundingAmountPresets(maxUsdc, route.balance.decimals, t`Max`);

  const ctaLabel = pending
    ? i18n._(msg`Confirming withdrawal…`)
    : issue === "empty" || issue === "nan"
      ? i18n._(msg`Enter an amount`)
      : issue === "below-fee"
        ? i18n._(
            msg({
              message: `Minimum withdrawal: ${ph({ minimum: minimumUsdc })} ${ph({ asset })}`,
            }),
          )
        : issue === "exceeds-max"
          ? i18n._(msg`Insufficient balance`)
          : (withdrawDestinationCtaText(i18n, destination) ??
            i18n._(
              msg({
                message: `Withdraw ${ph({ amount: net ? withThousands(net.toFixed()) : "" })} ${ph({ asset })}`,
              }),
            ));

  const handleSubmit = () => {
    if (!canSubmit || destination.address === null) return;
    onSubmit(trimmed, destination.address);
  };

  return (
    <div className="flex flex-col gap-2.5">
      <FundingAssetPicker
        asset={asset}
        assetOptions={assetOptions}
        onAssetChange={onAssetChange}
        caption={i18n._(msg({ message: `${ph({ asset })} · Perp account` }))}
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
        onChange={setAmount}
        symbol={asset}
        presets={presets}
        available={maskBalance(maxDisplay, maskBalances)}
        error={withdrawInlineError(i18n, issue, minimumUsdc, asset)}
        decimals={route.balance.decimals}
        testId="withdraw-amount-input"
      />

      <WithdrawDestinationField entry={destination} />

      <FundingSummary
        rows={[
          {
            label: t`Network fee`,
            value: `${quote ? withThousands(quote.fee.toFixed()) : "…"} ${asset}`,
          },
          { label: t`Network`, value: fundingRouteNetworkLabel(i18n, route) },
          {
            label: t`You'll receive`,
            value: net === null ? "…" : `${withThousands(net.toFixed())} ${asset}`,
            strong: true,
          },
          { label: t`Est. arrival`, value: t`~5 min` },
          // 完整目的地址（不截断），提交前最后一眼核对。
          ...(destination.displayAddress === null
            ? []
            : [
                {
                  label: t`Destination`,
                  value: destination.displayAddress,
                  testId: "withdraw-summary-destination",
                },
              ]),
        ]}
      />

      <FundingNote>{withdrawNoteText(i18n, chain, minimumUsdc, asset)}</FundingNote>

      {notSent && (
        <p className="text-short text-label" data-testid="withdraw-not-sent">
          <Trans>
            We checked Hyperliquid and this withdrawal didn&apos;t go through. Nothing was sent —
            you can try again.
          </Trans>
        </p>
      )}
      {error && <WithdrawWalletError error={error} />}

      {pending && progress !== null && progress.total > 1 && (
        <WithdrawSigningStep
          progress={progress}
          amount={formatWithdrawAmount(trimmed, asset)}
          targetChainLabel={chain}
        />
      )}

      <FundingCta
        loading={pending || destination.screening.status === "checking"}
        disabled={!canSubmit}
        onClick={handleSubmit}
        data-testid="withdraw-submit"
      >
        {ctaLabel}
      </FundingCta>
    </div>
  );
}

/** 两签执行计划的当前步骤（签名中留在表单，CTA 上方说明这一签在签什么；文案与旧签名阶段页一致）。 */
function WithdrawSigningStep({
  progress,
  amount,
  targetChainLabel,
}: {
  readonly progress: WithdrawalSigningStep;
  readonly amount: string;
  readonly targetChainLabel: string;
}) {
  const currentStep = progress.step;
  const totalSteps = progress.total;
  return (
    <div className="text-center" data-testid="withdraw-signing-step">
      <p className="text-muted-foreground text-label leading-4">
        <Trans>
          Step {currentStep} of {totalSteps}
        </Trans>
      </p>
      {progress.phase === "transfer" && (
        <p
          className="text-muted-foreground text-label mt-1 leading-4"
          data-testid="withdraw-signing-detail"
        >
          <Trans>
            Move funds from Spot to Perps to withdraw {amount} to {targetChainLabel}.
          </Trans>
        </p>
      )}
    </div>
  );
}
