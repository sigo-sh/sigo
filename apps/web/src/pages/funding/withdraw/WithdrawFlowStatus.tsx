/**
 * WithdrawFlowStatus — Withdrawal Flow 提交后的阶段页（与充值阶段页同一套版式，稿
 * `https://github.com/berthlab/berth/blob/design-legacy-final/docs/design-system/Berth/pc/deposit-flow.jsx`；回执参照 mobile 稿 `screen-transfer.jsx`「Withdrawal Sent」；ADR-0156）。
 *
 * - 签名中不进本组件：由表单 CTA 承载（含分离账户两签的「Step x of 2」，见 WithdrawForm）。
 * - 确认中（提交结果未知，ADR-0156 决策 4）：「Confirming your withdrawal…」，由 HL 账本核实，不让用户自己去翻历史。
 *   CCTP / HyperEVM 通常一分钟内有结论；Legacy 账本要等桥 finalize，文案写明可能要 15 分钟，免得被当成失败再提一次。
 *   核实命中转处理中；确认没发出由宿主回到表单说「Nothing was sent」。
 * - 无法确认（窗口到期仍无定论）：不再转圈，给出明确指引 + HL 账户历史链接；后台照常核实，读到定论自动转走。
 *   不给「放弃核实、回到表单」的出口——那等于在钱可能已出账时放行重提。
 * - 无法确认到账（HyperEVM 匹配到 system tx 但复查提交前闸翻转，ADR-0159 决策 9）：不宣称已到账，让用户核对
 *   HyperEVM 余额，附 HL 交易链接；给「Done」结束 Flow（结论已定，不能永久占着提现名额）。
 * - 处理中 / 较慢：金额卡 +「Hyperliquid → {目标链}」+ 三步时间线（已从 Hyperliquid 发出 → 正在转到目标链 →
 *   可用）。第一步挂 HL 交易链接（CCTP / HyperEVM 账本出账到了才有；Legacy 的账本 hash 即目标链 tx，不单列）；
 *   常规时长按 domain 给的档位选文案（HyperEVM 秒级三步几乎同时亮起，如实呈现）。较慢时第二步转警示色，写明资金
 *   安全、会到账，有区块浏览器时附目的地址链接，流程仍在等（`slow` 不是终态）。
 *   等到账超过路线的结束阈值（判据失配 / 读源长期失败，SIGLA-944）再给「Stop tracking」：钱可能仍会到账，附 HL 历史
 *   链接让用户先核对；结束后宿主回到表单，不再占着提现名额。
 * - 已到账：对勾 + 回执（金额 / 手续费（带币种：HyperEVM 为 HYPE）/ 实到 / 目的地址（可复制）/ 路线 / HL 交易 /
 *   目标链交易（浏览器打得开才列））+「Done」/「Withdraw more」。
 *
 * 阶段、金额、手续费、链接全部由 `@sigla/funds` 的 `useWithdrawalFlow` 派生，本组件只做格式化。
 * 标题字重按 ADR-0061 现状（400），不照稿 700。
 */
import CopyToClipboard from "react-copy-to-clipboard";
import { msg } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { AlertTriangle, Check } from "lucide-react";

import type { SettledWithdrawalFlowView } from "@sigla/funds";
import { shortenAddress } from "@sigla/shared-kernel";
import { Button } from "@sigla/uikit/ui/button";
import { Icon } from "@sigla/uikit/ui/icon";
import { useToast } from "@sigla/uikit/ui/sonner";
import { Spinner } from "@sigla/uikit/ui/spinner";

import copyIcon from "../copy.svg";
import {
  FundingFlowAmountCard,
  FundingFlowReceipt,
  FundingFlowReceiptRow,
  FundingFlowTimeline,
  FundingFlowTimelineStep,
  FundingFlowTxLink,
} from "../FundingFlowPrimitives";
import { formatWithdrawAmount, useWithdrawTargetChainLabel } from "./withdrawFlowLabels";

interface WithdrawFlowStatusProps {
  readonly flow: SettledWithdrawalFlowView;
  readonly onClose: () => void;
  readonly onDone: () => void;
  readonly onWithdrawMore: () => void;
  /** 等到账超过结束阈值后用户放弃跟踪：结束 Flow，宿主回到表单。 */
  readonly onEndTracking: () => void;
}

/** 各阶段子视图的入参：目标链的用户侧链名（如「Arbitrum」「HyperEVM」）由入口按 Flow 的目标网络取。 */
type StageProps = WithdrawFlowStatusProps & { readonly targetChainLabel: string };

function ConfirmingStatus({ flow, onClose }: Pick<StageProps, "flow" | "onClose">) {
  const amount = (
    <span className="text-foreground font-mono" data-testid="withdraw-flow-confirming-amount">
      {formatWithdrawAmount(flow.amount, flow.asset)}
    </span>
  );
  return (
    <div className="flex flex-col items-center text-center" data-testid="withdraw-flow-confirming">
      <span className="bg-fill-2 rounded-surface flex size-16 items-center justify-center">
        <Spinner className="size-7" />
      </span>
      <p className="text-foreground text-title-lg mt-4.5 leading-6">
        <Trans>Confirming your withdrawal…</Trans>
      </p>
      <p className="text-muted-foreground text-body-lg mt-1.5 leading-5">
        <Trans>
          The connection dropped while submitting. We&apos;re checking Hyperliquid to see whether{" "}
          {amount} was sent.
        </Trans>
      </p>
      <p
        className="text-muted-foreground text-label mt-1 leading-4"
        data-testid="withdraw-flow-confirming-eta"
      >
        {flow.confirmingEta === "underAMinute" ? (
          <Trans>This usually takes under a minute. Please don&apos;t withdraw again yet.</Trans>
        ) : (
          <Trans>
            This can take up to 15 minutes on this route. Please don&apos;t withdraw again yet.
          </Trans>
        )}
      </p>
      <Button
        variant="secondary"
        size="large"
        className="mt-6 w-full"
        onClick={onClose}
        data-testid="withdraw-flow-confirming-close"
      >
        <Trans context="dialog-action">Close</Trans>
      </Button>
    </div>
  );
}

function UnverifiedStatus({ flow, onClose }: Pick<StageProps, "flow" | "onClose">) {
  const amount = (
    <span className="text-foreground font-mono">
      {formatWithdrawAmount(flow.amount, flow.asset)}
    </span>
  );
  return (
    <div className="flex flex-col items-center text-center" data-testid="withdraw-flow-unverified">
      <span className="bg-warning/15 text-warning flex size-16 items-center justify-center rounded-full">
        <AlertTriangle className="size-7" aria-hidden="true" />
      </span>
      <p className="text-foreground text-title-lg mt-4 leading-6">
        <Trans>We couldn&apos;t confirm your withdrawal</Trans>
      </p>
      <p className="text-muted-foreground text-body-lg mt-1.5 leading-5">
        <Trans>
          We couldn&apos;t reach Hyperliquid to check whether {amount} was sent. Check your
          Hyperliquid history before withdrawing again. We&apos;ll keep checking in the background.
        </Trans>
      </p>
      <a
        href={flow.hlHistoryUrl}
        target="_blank"
        rel="noreferrer"
        className="text-foreground text-body-lg mt-3 leading-5 hover:underline"
        data-testid="withdraw-flow-hl-history-link"
      >
        <Trans>View Hyperliquid history ↗</Trans>
      </a>
      <Button
        variant="secondary"
        size="large"
        className="mt-6 w-full"
        onClick={onClose}
        data-testid="withdraw-flow-unverified-close"
      >
        <Trans context="dialog-action">Close</Trans>
      </Button>
    </div>
  );
}

function ProcessingStatus({
  flow,
  targetChainLabel,
  onClose,
  onEndTracking,
}: Pick<StageProps, "flow" | "targetChainLabel" | "onClose" | "onEndTracking">) {
  const slow = flow.phase === "slow";
  return (
    <div
      className="flex flex-col"
      data-testid={slow ? "withdraw-flow-slow" : "withdraw-flow-processing"}
    >
      <FundingFlowAmountCard
        asset={flow.asset}
        amount={formatWithdrawAmount(flow.amount, flow.asset)}
        route={<Trans>Hyperliquid → {targetChainLabel}</Trans>}
      />

      <FundingFlowTimeline>
        <FundingFlowTimelineStep
          state="done"
          testId="withdraw-flow-step-sent"
          title={<Trans>Sent from Hyperliquid</Trans>}
          detail={
            flow.hlTxHash !== null && flow.hlTxUrl !== null ? (
              <FundingFlowTxLink
                href={flow.hlTxUrl}
                hash={flow.hlTxHash}
                testId="withdraw-flow-hl-tx-link"
              />
            ) : null
          }
        />
        <FundingFlowTimelineStep
          state="active"
          isWarning={slow}
          testId="withdraw-flow-step-bridging"
          title={
            slow ? (
              <Trans>Taking longer than usual</Trans>
            ) : (
              <Trans>Moving to {targetChainLabel}</Trans>
            )
          }
          detail={
            slow ? (
              flow.arrivalEta === "seconds" ? (
                <Trans>Your funds are safe and will arrive.</Trans>
              ) : (
                <Trans>The bridge is busy. Your funds are safe and will arrive.</Trans>
              )
            ) : flow.arrivalEta === "seconds" ? (
              <Trans>Usually a few seconds</Trans>
            ) : flow.arrivalEta === "aboutAMinute" ? (
              <Trans>Usually within a minute</Trans>
            ) : (
              <Trans>Usually about 5 minutes</Trans>
            )
          }
        />
        <FundingFlowTimelineStep
          state="todo"
          isLast
          testId="withdraw-flow-step-available"
          title={<Trans>Available in your wallet</Trans>}
          detail={null}
        />
      </FundingFlowTimeline>

      <p className="text-muted-foreground text-label px-0.5 pt-3.5 leading-4">
        {slow && flow.destinationExplorerUrl !== null ? (
          <Trans>
            Track it on the{" "}
            <a
              href={flow.destinationExplorerUrl}
              target="_blank"
              rel="noreferrer"
              className="text-foreground hover:underline"
              data-testid="withdraw-flow-explorer-link"
            >
              block explorer ↗
            </a>
            . You can close this window.
          </Trans>
        ) : (
          <Trans>You can close this window — the withdrawal keeps going in the background.</Trans>
        )}
      </p>

      {flow.canEndTracking && (
        <p
          className="text-muted-foreground text-label px-0.5 pt-2 leading-4"
          data-testid="withdraw-flow-end-tracking-hint"
        >
          <Trans>
            Still not here? It may still arrive. Check your{" "}
            <a
              href={flow.hlHistoryUrl}
              target="_blank"
              rel="noreferrer"
              className="text-foreground hover:underline"
              data-testid="withdraw-flow-end-tracking-hl-history-link"
            >
              Hyperliquid history ↗
            </a>{" "}
            before withdrawing again.
          </Trans>
        </p>
      )}

      <div className="mt-4 flex w-full flex-col gap-2">
        <Button
          variant="secondary"
          size="large"
          className="w-full"
          onClick={onClose}
          data-testid="withdraw-flow-close"
        >
          <Trans context="dialog-action">Close</Trans>
        </Button>
        {flow.canEndTracking && (
          <Button
            variant="ghost"
            size="large"
            className="w-full"
            onClick={onEndTracking}
            data-testid="withdraw-flow-end-tracking"
          >
            <Trans>Stop tracking</Trans>
          </Button>
        )}
      </div>
    </div>
  );
}

function ArrivedStatus({
  flow,
  targetChainLabel,
  onDone,
  onWithdrawMore,
}: Omit<StageProps, "onClose">) {
  const { t, i18n } = useLingui();
  const { toast } = useToast();
  const arrived = formatWithdrawAmount(flow.arrivedAmount ?? flow.amount, flow.asset);
  return (
    <div className="flex flex-col items-center text-center" data-testid="withdraw-flow-arrived">
      <span className="bg-long/15 text-long flex size-16 items-center justify-center rounded-full">
        <Check className="size-7.5" aria-hidden="true" />
      </span>
      <p className="text-foreground text-title-lg mt-4 leading-6">
        <Trans>Withdrawal complete</Trans>
      </p>
      <p className="text-muted-foreground text-body-lg mt-1 leading-5">
        <Trans>
          {arrived} arrived in your wallet on {targetChainLabel}.
        </Trans>
      </p>

      <FundingFlowReceipt className="mt-4.5">
        <FundingFlowReceiptRow
          label={<Trans>Amount</Trans>}
          valueStyle="mono"
          testId="withdraw-flow-receipt-amount"
        >
          {formatWithdrawAmount(flow.amount, flow.asset)}
        </FundingFlowReceiptRow>
        <FundingFlowReceiptRow
          label={<Trans>Fee</Trans>}
          valueStyle="mono"
          testId="withdraw-flow-receipt-fee"
        >
          {flow.fee === null ? "—" : formatWithdrawAmount(flow.fee.amount, flow.fee.asset)}
        </FundingFlowReceiptRow>
        <FundingFlowReceiptRow
          label={<Trans>You received</Trans>}
          valueStyle="mono"
          testId="withdraw-flow-receipt-received"
        >
          {arrived}
        </FundingFlowReceiptRow>
        <FundingFlowReceiptRow label={<Trans>Destination</Trans>} valueStyle="mono">
          <span className="inline-flex items-center gap-1" title={flow.destination}>
            <span data-testid="withdraw-flow-receipt-destination">
              {shortenAddress(flow.destination)}
            </span>
            <CopyToClipboard text={flow.destination} onCopy={() => toast.show(i18n._(msg`Copied`))}>
              <Button
                type="button"
                variant="ghost"
                size="small"
                iconOnly
                aria-label={t`Copy address`}
                title={t`Copy address`}
                className="text-muted-foreground hover:text-foreground -my-1.5 -mr-1.5"
                data-testid="withdraw-flow-destination-copy"
              >
                <Icon icon={copyIcon} className="size-3.5" aria-hidden="true" />
              </Button>
            </CopyToClipboard>
          </span>
        </FundingFlowReceiptRow>
        <FundingFlowReceiptRow label={<Trans>Route</Trans>}>
          <Trans>Hyperliquid → {targetChainLabel}</Trans>
        </FundingFlowReceiptRow>
        {flow.hlTxHash !== null && flow.hlTxUrl !== null ? (
          <FundingFlowReceiptRow label={<Trans>Hyperliquid transaction</Trans>} valueStyle="link">
            <FundingFlowTxLink
              href={flow.hlTxUrl}
              hash={flow.hlTxHash}
              testId="withdraw-flow-receipt-hl-tx-link"
            />
          </FundingFlowReceiptRow>
        ) : null}
        {/* 目标链浏览器打不开时不列（HyperEVM 的 system tx hash 浏览器认不出，ADR-0159 决策 10）。 */}
        {flow.targetTxHash !== null && flow.targetTxUrl !== null ? (
          <FundingFlowReceiptRow
            label={<Trans>{targetChainLabel} transaction</Trans>}
            valueStyle="link"
          >
            <FundingFlowTxLink
              href={flow.targetTxUrl}
              hash={flow.targetTxHash}
              testId="withdraw-flow-receipt-target-tx-link"
            />
          </FundingFlowReceiptRow>
        ) : null}
      </FundingFlowReceipt>

      <div className="mt-4.5 flex w-full flex-col gap-2">
        <Button variant="primary" size="large" className="w-full" onClick={onDone}>
          <Trans>Done</Trans>
        </Button>
        <Button variant="secondary" size="large" className="w-full" onClick={onWithdrawMore}>
          <Trans>Withdraw more</Trans>
        </Button>
      </div>
    </div>
  );
}

/**
 * 到账复查翻转（HyperEVM）：已从 Hyperliquid 发出，但 Circle 在 HyperEVM 上的 USDC 合约当时暂停或限制了收款，
 * 无法确认到账。不宣称已到账；给 HL 交易链接与余额核对指引，「Done」结束 Flow。
 */
function UnverifiedArrivalStatus({
  flow,
  targetChainLabel,
  onDone,
}: Pick<StageProps, "flow" | "targetChainLabel" | "onDone">) {
  const amount = (
    <span className="text-foreground font-mono">
      {formatWithdrawAmount(flow.amount, flow.asset)}
    </span>
  );
  return (
    <div
      className="flex flex-col items-center text-center"
      data-testid="withdraw-flow-unverified-arrival"
    >
      <span className="bg-warning/15 text-warning flex size-16 items-center justify-center rounded-full">
        <AlertTriangle className="size-7" aria-hidden="true" />
      </span>
      <p className="text-foreground text-title-lg mt-4 leading-6">
        <Trans>We couldn&apos;t confirm your withdrawal arrived</Trans>
      </p>
      <p className="text-muted-foreground text-body-lg mt-1.5 leading-5">
        <Trans>
          {amount} was sent from Hyperliquid, but Circle&apos;s USDC contracts on {targetChainLabel}{" "}
          were paused or restricted at the time, so it may not have arrived. Check your{" "}
          {targetChainLabel} balance before withdrawing again.
        </Trans>
      </p>
      <a
        href={flow.hlTxUrl ?? flow.hlHistoryUrl}
        target="_blank"
        rel="noreferrer"
        className="text-foreground text-body-lg mt-3 leading-5 hover:underline"
        data-testid="withdraw-flow-unverified-arrival-hl-link"
      >
        {flow.hlTxUrl !== null ? (
          <Trans>View Hyperliquid transaction ↗</Trans>
        ) : (
          <Trans>View Hyperliquid history ↗</Trans>
        )}
      </a>
      <Button
        variant="secondary"
        size="large"
        className="mt-6 w-full"
        onClick={onDone}
        data-testid="withdraw-flow-unverified-arrival-done"
      >
        <Trans>Done</Trans>
      </Button>
    </div>
  );
}

export function WithdrawFlowStatus(baseProps: WithdrawFlowStatusProps) {
  const props: StageProps = {
    ...baseProps,
    targetChainLabel: useWithdrawTargetChainLabel(baseProps.flow.targetNetwork),
  };
  switch (props.flow.phase) {
    case "confirming":
      return <ConfirmingStatus {...props} />;
    case "unverified":
      return props.flow.unverifiedReason === "arrival" ? (
        <UnverifiedArrivalStatus {...props} />
      ) : (
        <UnverifiedStatus {...props} />
      );
    case "processing":
    case "slow":
      return <ProcessingStatus {...props} />;
    case "arrived":
      return <ArrivedStatus {...props} />;
  }
}
