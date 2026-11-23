// 提现表单本体（SIGLA-504）——Asset / 提现网络 / Amount / fee / 预计净到账 + 吸底 CTA。
// 版式与 Deposit 面共用三件（`TransferPanelShell` / `FundingNetworkChoice` / `FundingAmountField`）：
// 同一组 tabs 下的两个面，同一个控件不该长成两副样子。
//
// 本组件**只呈现**：可提上限、最低额、净到账、执行计划进度全部来自 `@sigla/funds` 与 perps
// AccountSummary 的 mode-aware 读模型，壳内零金融派生（`maxUsdc` 已由容器量化好）。
// amount state 住在这里而不是容器：容器换 route 时用 `key={route.id}` 整块重挂，
// 上一条 route 的金额、校验态与 CTA 一并作废（AC「切 route 同步重置」），不靠 effect 追平。
import { useState } from "react";
import { Text, View } from "react-native";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import type BigNumber from "bignumber.js";

import {
  useWithdrawDestinationEntry,
  type FundingAssetOption,
  type FundingRoute,
  type FundingRouteId,
  type FundingRouteQuote,
  type WithdrawDestinationMode,
  type WithdrawProgress,
} from "@sigla/funds";
import { withdrawAmountVerdict } from "@sigla/funds/shell";
import { formatWireQuote, withThousands, type Address } from "@sigla/shared-kernel";

import { PresentationErrorText } from "../../../platform/errors/PresentationErrorText";
import { Button, FieldError, Row } from "../../../ui";
import { FundingAmountField } from "../FundingAmountField";
import { FundingAssetChoice } from "../FundingAssetChoice";
import { FundingNetworkChoice } from "../FundingNetworkChoice";
import {
  fundingFeeErrorText,
  fundingRouteLabel,
  useFundingWriteErrorSummary,
  withdrawAmountIssueText,
  withdrawProgressText,
} from "../fundingRoutePresentation";
import { TransferPanelShell } from "../TransferPanelShell";
import { WithdrawDestinationAddress } from "./WithdrawDestinationAddress";
import { WithdrawDestinationField } from "./WithdrawDestinationField";

/** 本次提交的落地态（容器持有；`error` 只会是「确定没提交」那一档，结果未知走 Withdrawal Flow 的阶段页）。 */
export interface WithdrawSubmissionState {
  readonly pending: boolean;
  readonly progress: WithdrawProgress | null;
  readonly error: Error | null;
  /** 结果未知后经账本核实确认没发出（容器 `useWithdrawalFlow().notSent`）。 */
  readonly notSent: boolean;
}

interface Props {
  /** 已按协议精度向下量化的 mode-aware 可提上限；MAX 展示、填入与手输校验共用它。 */
  readonly maxUsdc: BigNumber;
  /** Asset / Withdrawal network 均来自容器的 capability 投影（SIGLA-871），本组件不持有清单。 */
  readonly asset: string;
  readonly assetOptions: readonly FundingAssetOption[];
  readonly onAssetChange: (symbol: string) => void;
  /** 容器保证只传 CCTP/Legacy——HyperEVM route 走专属 `HyperEvmWithdrawPanel`
   * （`routes` 用于单选组仍是完整 `FundingRoute[]`，含 HyperEVM）。 */
  readonly route: FundingRoute;
  readonly routes: readonly FundingRoute[];
  /** 本 route 的提现报价；CCTP route fee 未取到为 null（此时 fail closed 不可提交）。 */
  readonly quote: FundingRouteQuote | null;
  readonly feeError: Error | null;
  /** 拒签 / 核实确认没发出后回到表单时带回上次金额。 */
  readonly defaultAmount?: string | undefined;
  /** 目的地口径（ADR-0160）：外部钱包固定为已连钱包，内嵌钱包由用户填写。 */
  readonly destination: {
    readonly mode: WithdrawDestinationMode;
    readonly master: Address;
    /** 拒签 / 核实没发出后回到表单时带回上次提交的地址。 */
    readonly defaultValue: string | undefined;
  };
  readonly submission: WithdrawSubmissionState;
  readonly onRouteChange: (routeId: FundingRouteId) => void;
  readonly onSubmit: (amountUsdc: string, destination: Address) => void;
}

export function WithdrawForm({
  maxUsdc,
  asset,
  assetOptions,
  onAssetChange,
  route,
  routes,
  quote,
  feeError,
  defaultAmount,
  destination,
  submission,
  onRouteChange,
  onSubmit,
}: Props) {
  const { t, i18n } = useLingui();
  const errorSummary = useFundingWriteErrorSummary(submission.error);
  const [amount, setAmount] = useState(defaultAmount ?? "");
  const destinationEntry = useWithdrawDestinationEntry(destination);

  // 容器保证 route.id !== "hyperevm"（该 route 走专属 HyperEvmWithdrawPanel）；误传是接线错误。
  if (route.id === "hyperevm") {
    throw new Error("WithdrawForm: HyperEVM route must render via HyperEvmWithdrawPanel instead");
  }

  const trimmed = amount.trim();
  // CCTP 的最低额与净额都要真实 route fee；fee 未就绪时不猜一个默认值（fail closed 到不可提交）。
  // summary 的净到账恒显示：金额非法时按 0 算（与 Deposit 面同一口径）。
  const verdict = withdrawAmountVerdict(trimmed, quote, maxUsdc);
  const issue = verdict.issue;
  // 目的地：已连钱包恒可用；用户填写的须校验通过且制裁闸 `clear`（checking / sanctioned / unavailable 都不可提交）。
  const destinationAddress = destinationEntry.address;
  const screeningChecking =
    destinationEntry.mode === "custom" && destinationEntry.screening.status === "checking";
  const canSubmit = verdict.canSubmit && destinationAddress !== null && !submission.pending;

  const minimumUsdc = quote ? withThousands(quote.minimum.toFixed()) : "…";
  const feeUsdc = quote?.fee.toFixed() ?? "…";
  const chainLabel = fundingRouteLabel(i18n, route);

  // 报错归字段、CTA 归动作（与 Deposit 同一 pattern）：金额非法的原因印在金额框下，
  // CTA 只宣告动作 + 置灰。pending 期间 CTA 转 loading，文案即真实执行计划的一签 / 两签进度。
  const ctaLabel =
    submission.pending && submission.progress !== null
      ? withdrawProgressText(i18n, submission.progress)
      : submission.pending
        ? t`Submitting…`
        : issue === null
          ? i18n._(
              msg({
                message: `Withdraw ${ph({ net: verdict.net ? withThousands(verdict.net.toFixed()) : "" })} ${ph({ asset })} to ${ph({ chainLabel })}`,
              }),
            )
          : i18n._(msg({ message: `Withdraw ${ph({ asset })}` }));

  return (
    <TransferPanelShell
      footer={
        <Button
          loading={submission.pending || screeningChecking}
          testID="withdraw-submit"
          variant="primary"
          size="large"
          full
          disabled={!canSubmit}
          onPress={() => canSubmit && onSubmit(trimmed, destinationAddress)}
        >
          {ctaLabel}
        </Button>
      }
    >
      <FundingAssetChoice
        testID="withdraw-asset"
        direction="withdraw"
        assetOptions={assetOptions}
        selected={asset}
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

      {destinationEntry.mode === "custom" && (
        <WithdrawDestinationField entry={destinationEntry} chainLabel={chainLabel} />
      )}

      {feeError !== null && (
        <FieldError testID="withdraw-fee-error">{fundingFeeErrorText(i18n)}</FieldError>
      )}

      {/* 金额：容量展示、快捷填入与手输校验共用同一个已量化的 mode-aware 上限，壳不另算一份。 */}
      <FundingAmountField
        testID="withdraw-amount"
        asset={asset}
        value={amount}
        onChange={setAmount}
        capacity={maxUsdc}
        decimals={route.balance.decimals}
        errorText={withdrawAmountIssueText(i18n, issue, minimumUsdc, asset)}
      />

      {submission.notSent && (
        <FieldError testID="withdraw-not-sent">
          {t`We checked Hyperliquid and this withdrawal didn't go through. Nothing was sent — you can try again.`}
        </FieldError>
      )}
      {/* 确定没提交的失败：稳定摘要恒显示，技术原因只在 Display Verbose Errors 命中 allowlist 时追加。 */}
      {submission.error !== null && (
        <PresentationErrorText
          testID="withdraw-error"
          summary={errorSummary}
          cause={submission.error}
        />
      )}

      {/* 四行 summary 与 Deposit 面同形（稿同形）：金额非法时按净额 0 算，表不消失。 */}
      <View className="px-1">
        <Row
          size="sm"
          label={t`Network fee`}
          testID="withdraw-fee"
          value={feeUsdc === "…" ? "—" : `${formatWireQuote(feeUsdc)} ${asset}`}
        />
        <Row size="sm" mono={false} label={t`Network`} value={chainLabel} />
        <Row
          size="sm"
          label={t`You'll receive`}
          testID="withdraw-net"
          value={verdict.net === null ? "—" : `${formatWireQuote(verdict.net)} ${asset}`}
        />
        {/* 「约 5 分钟」与本面脚注同源，不是这里新造的协议主张。 */}
        <Row size="sm" mono={false} label={t`Est. arrival`} value={t`~5 min`} />
      </View>

      {/* 提交前展示完整目的地址（ADR-0160 决策 4）：已连钱包恒显示；用户填写的过了格式 / 协议地址校验才显示。 */}
      {destinationEntry.validAddress !== null && (
        <WithdrawDestinationAddress
          testID="withdraw-destination"
          title={t`Destination`}
          caption={
            destinationEntry.mode === "connected-wallet" ? t`Your connected wallet` : undefined
          }
          address={destinationEntry.validAddress}
        />
      )}

      <Text className="font-normal px-2 text-center text-label leading-4 text-muted-foreground">
        {destinationEntry.mode === "connected-wallet"
          ? i18n._(
              msg({
                message: `${ph({ asset })} is sent over ${ph({ chainLabel })} to your connected wallet and should arrive in about 5 minutes. A ${ph({ fee: withThousands(feeUsdc) })} ${ph({ unit: asset })} fee is deducted from the amount you withdraw.`,
              }),
            )
          : i18n._(
              msg({
                message: `${ph({ asset })} is sent over ${ph({ chainLabel })} to the destination address you entered and should arrive in about 5 minutes. A ${ph({ fee: withThousands(feeUsdc) })} ${ph({ unit: asset })} fee is deducted from the amount you withdraw.`,
              }),
            )}
      </Text>
    </TransferPanelShell>
  );
}
