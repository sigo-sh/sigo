/**
 * DepositFlowStatus — Deposit Flow 提交后的阶段页（稿 `https://github.com/berthlab/berth/blob/design-legacy-final/docs/design-system/Berth/pc/deposit-flow.jsx`
 * 的 `PCDepositStatus`；ADR-0155）。
 *
 * - 签名中不进本组件：由表单 CTA 承载（HyperEVM 两签的「Step n of 2」见 HyperEvmDepositForm）。
 * - 入账中 / 较慢：金额卡 +「{来源网络} → {入账目的地}」+ 三步时间线（第一步挂来源链 tx 链接；
 *   embedded 自动桥来源写「Received on {network}」、链到我们签的桥 tx，ADR-0155 决策 5）；
 *   较慢时第二步转警示色并附区块浏览器链接，流程仍在等（`slow` 不是终态）。
 * - 已到账：对勾 + Amount / Route / Transaction 汇总 +「Start trading」/「Deposit more」。
 * - 来源 tx 回滚：失败页 + tx 链接 +「Try again」/「Close」，明确资金未动（ADR-0158 决策 4）。
 * - HyperEVM（ADR-0158）：常规时长按 route 取。
 *
 * 阶段、金额、tx 链接、入账目的地全部由 `@sigla/funds` 的 `useDepositFlow` 派生，本组件只做格式化。
 * 标题字重按 ADR-0061 现状（400），不照稿 700。
 */
import { Trans } from "@lingui/react/macro";
import { Check, X } from "lucide-react";

import type { DepositFlowView, SettledDepositFlowView } from "@sigla/funds";
import { Button } from "@sigla/uikit/ui/button";

import {
  FundingFlowAmountCard,
  FundingFlowReceipt,
  FundingFlowReceiptRow,
  FundingFlowTimeline,
  FundingFlowTimelineStep,
  FundingFlowTxLink,
} from "../FundingFlowPrimitives";
import {
  formatDepositAmount,
  useDepositDestinationLabel,
  useDepositSourceChainLabel,
} from "./depositFlowLabels";

interface DepositFlowStatusProps {
  readonly flow: SettledDepositFlowView;
  readonly onClose: () => void;
  readonly onStartTrading: () => void;
  readonly onDepositMore: () => void;
  /** 来源 tx 回滚后回到表单重试（结束本次 Flow）。 */
  readonly onTryAgain: () => void;
}

interface StageProps {
  readonly flow: DepositFlowView;
  /** 来源网络的用户侧链名（如「Arbitrum」「HyperEVM」）。 */
  readonly sourceChainLabel: string;
}

function CreditingStatus({
  flow,
  sourceChainLabel,
  destinationLabel,
  onClose,
}: StageProps & { destinationLabel: string; onClose: () => void }) {
  const slow = flow.phase === "slow";
  const amount = formatDepositAmount(flow.amount, flow.asset);
  return (
    <div
      className="flex flex-col"
      data-testid={slow ? "deposit-flow-slow" : "deposit-flow-crediting"}
    >
      <FundingFlowAmountCard
        asset={flow.asset}
        amount={amount}
        route={
          <Trans>
            {sourceChainLabel} → {destinationLabel}
          </Trans>
        }
      />

      <FundingFlowTimeline>
        <FundingFlowTimelineStep
          state="done"
          testId="deposit-flow-step-sent"
          title={
            flow.origin === "receive-address" ? (
              <Trans>Received on {sourceChainLabel}</Trans>
            ) : (
              <Trans>Sent on {sourceChainLabel}</Trans>
            )
          }
          detail={
            flow.txHash !== null && flow.sourceTxUrl !== null ? (
              <FundingFlowTxLink
                href={flow.sourceTxUrl}
                hash={flow.txHash}
                testId="deposit-flow-tx-link"
              />
            ) : null
          }
        />
        <FundingFlowTimelineStep
          state="active"
          isWarning={slow}
          testId="deposit-flow-step-crediting"
          title={
            slow ? (
              <Trans>Taking longer than usual</Trans>
            ) : (
              <Trans>Crediting to {destinationLabel}</Trans>
            )
          }
          detail={
            slow ? (
              flow.creditEta === "seconds" ? (
                <Trans>Your funds are safe and will arrive.</Trans>
              ) : (
                <Trans>The bridge is busy. Your funds are safe and will arrive.</Trans>
              )
            ) : flow.creditEta === "seconds" ? (
              <Trans>Usually a few seconds</Trans>
            ) : (
              <Trans>Usually about 1 minute</Trans>
            )
          }
        />
        <FundingFlowTimelineStep
          state="todo"
          isLast
          testId="deposit-flow-step-ready"
          title={<Trans>Ready to trade</Trans>}
          detail={null}
        />
      </FundingFlowTimeline>

      <p className="text-muted-foreground text-label px-0.5 pt-3.5 leading-4">
        {slow && flow.sourceTxUrl !== null ? (
          <Trans>
            Track it on the{" "}
            <a
              href={flow.sourceTxUrl}
              target="_blank"
              rel="noreferrer"
              className="text-foreground hover:underline"
              data-testid="deposit-flow-explorer-link"
            >
              block explorer ↗
            </a>
            . You can close this window.
          </Trans>
        ) : (
          <Trans>You can close this window — the deposit keeps going in the background.</Trans>
        )}
      </p>

      <Button
        variant="secondary"
        size="large"
        className="mt-4 w-full"
        onClick={onClose}
        data-testid="deposit-flow-close"
      >
        <Trans context="dialog-action">Close</Trans>
      </Button>
    </div>
  );
}

function CreditedStatus({
  flow,
  sourceChainLabel,
  destinationLabel,
  onStartTrading,
  onDepositMore,
}: StageProps & {
  destinationLabel: string;
  onStartTrading: () => void;
  onDepositMore: () => void;
}) {
  const amount = formatDepositAmount(flow.creditedAmount ?? flow.amount, flow.asset);
  return (
    <div className="flex flex-col items-center text-center" data-testid="deposit-flow-credited">
      <span className="bg-long/15 text-long flex size-16 items-center justify-center rounded-full">
        <Check className="size-7.5" aria-hidden="true" />
      </span>
      <p className="text-foreground text-title-lg mt-4 leading-6">
        <Trans>Deposit received</Trans>
      </p>
      <p className="text-muted-foreground text-body-lg mt-1 leading-5">
        <Trans>Funds are in your {destinationLabel} and ready to trade.</Trans>
      </p>

      <FundingFlowReceipt className="mt-4.5">
        <FundingFlowReceiptRow
          label={<Trans>Amount</Trans>}
          valueStyle="mono"
          testId="deposit-flow-summary-amount"
        >
          {amount}
        </FundingFlowReceiptRow>
        <FundingFlowReceiptRow label={<Trans>Route</Trans>}>
          <Trans>
            {sourceChainLabel} → {destinationLabel}
          </Trans>
        </FundingFlowReceiptRow>
        <FundingFlowReceiptRow label={<Trans>Transaction</Trans>} valueStyle="link">
          {flow.txHash !== null && flow.sourceTxUrl !== null ? (
            <FundingFlowTxLink
              href={flow.sourceTxUrl}
              hash={flow.txHash}
              testId="deposit-flow-summary-tx-link"
            />
          ) : null}
        </FundingFlowReceiptRow>
      </FundingFlowReceipt>

      <div className="mt-4.5 flex w-full flex-col gap-2">
        <Button variant="primary" size="large" className="w-full" onClick={onStartTrading}>
          <Trans>Start trading</Trans>
        </Button>
        <Button variant="secondary" size="large" className="w-full" onClick={onDepositMore}>
          <Trans>Deposit more</Trans>
        </Button>
      </div>
    </div>
  );
}

function RevertedStatus({
  flow,
  sourceChainLabel,
  onTryAgain,
  onClose,
}: StageProps & { onTryAgain: () => void; onClose: () => void }) {
  return (
    <div className="flex flex-col items-center text-center" data-testid="deposit-flow-reverted">
      <span className="bg-short/15 text-short flex size-16 items-center justify-center rounded-full">
        <X className="size-7.5" aria-hidden="true" />
      </span>
      <p className="text-foreground text-title-lg mt-4 leading-6">
        <Trans>Deposit failed</Trans>
      </p>
      <p className="text-muted-foreground text-body-lg mt-1 leading-5">
        <Trans>The transaction reverted on {sourceChainLabel}. No funds were moved.</Trans>
      </p>
      {flow.txHash !== null && flow.sourceTxUrl !== null ? (
        <p className="mt-2">
          <FundingFlowTxLink
            href={flow.sourceTxUrl}
            hash={flow.txHash}
            testId="deposit-flow-reverted-tx-link"
          />
        </p>
      ) : null}

      <div className="mt-4.5 flex w-full flex-col gap-2">
        <Button
          variant="primary"
          size="large"
          className="w-full"
          onClick={onTryAgain}
          data-testid="deposit-flow-try-again"
        >
          <Trans>Try again</Trans>
        </Button>
        <Button variant="secondary" size="large" className="w-full" onClick={onClose}>
          <Trans context="dialog-action">Close</Trans>
        </Button>
      </div>
    </div>
  );
}

export function DepositFlowStatus({
  flow,
  onClose,
  onStartTrading,
  onDepositMore,
  onTryAgain,
}: DepositFlowStatusProps) {
  const destinationLabel = useDepositDestinationLabel(flow.destination);
  const sourceChainLabel = useDepositSourceChainLabel(flow.sourceNetwork);
  switch (flow.phase) {
    case "credited":
      return (
        <CreditedStatus
          flow={flow}
          sourceChainLabel={sourceChainLabel}
          destinationLabel={destinationLabel}
          onStartTrading={onStartTrading}
          onDepositMore={onDepositMore}
        />
      );
    case "reverted":
      return (
        <RevertedStatus
          flow={flow}
          sourceChainLabel={sourceChainLabel}
          onTryAgain={onTryAgain}
          onClose={onClose}
        />
      );
    case "crediting":
    case "slow":
      return (
        <CreditingStatus
          flow={flow}
          sourceChainLabel={sourceChainLabel}
          destinationLabel={destinationLabel}
          onClose={onClose}
        />
      );
  }
}
