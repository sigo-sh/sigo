/**
 * CoreEvmTransferFlowStatus — 账户内划转 Flow 提交后的阶段页（ADR-0238；版式复用资金流程的时间线 / 回执原语）。
 *
 * - 签名中不进本组件：由表单 CTA 承载。
 * - 处理中 / 较慢：金额卡 + 路线 + 三步时间线（已发出 → 正在到账 → 可用）。Flow 活过弹窗：关掉后台照常判到账，
 *   重开即见进度。过了结束阈值才给「Stop tracking」，附 HL 历史链接先核对。
 * - 已到账：对勾 + 回执（金额 / 路线 / 到账交易）+「Done」/「New transfer」。Spot→EVM 的到账交易是 system tx，
 *   浏览器打不开它（ADR-0159 决策 10），只给可复制的 hash；EVM→Spot 给 HL 账本交易链接。
 * - 失败（EVM→Spot 的 HyperEVM 交易 revert）：确定失败，钱留在 HyperEVM（只花了 gas），附交易链接。
 * - 未核实（Spot→EVM 匹配到 system tx，但复查发现代币合约会拒绝这笔 `transfer`）：HyperEVM 侧可能没到账，
 *   不宣称成功，让用户核对 HyperEVM 余额；给「Done」结束 Flow。
 *
 * 阶段、链接全部由 `@sigla/funds` 派生，本组件只做格式化。
 */
import CopyToClipboard from "react-copy-to-clipboard";
import { msg } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { AlertTriangle, Check, X } from "lucide-react";

import type { CoreEvmTransferDirection, CoreEvmTransferFlowView } from "@sigla/funds";
import { shortenAddress, withThousands } from "@sigla/shared-kernel";
import { Button } from "@sigla/uikit/ui/button";
import { Icon } from "@sigla/uikit/ui/icon";
import { useToast } from "@sigla/uikit/ui/sonner";

import copyIcon from "@/assets/icons/copy.svg";
import { platformRuntime } from "@/boot/platformRuntime";
import {
  FundingFlowAmountCard,
  FundingFlowReceipt,
  FundingFlowReceiptRow,
  FundingFlowTimeline,
  FundingFlowTimelineStep,
  FundingFlowTxLink,
} from "@/pages/funding";

function coreEvmTransferRouteText(direction: CoreEvmTransferDirection): React.ReactNode {
  return direction === "coreToEvm" ? (
    <Trans>HyperCore Spot → HyperEVM {platformRuntime.network.getHyperEvmChainId()}</Trans>
  ) : (
    <Trans>HyperEVM {platformRuntime.network.getHyperEvmChainId()} → HyperCore Spot</Trans>
  );
}

/** 缩写 hash + 复制按钮；完整 hash 放 title，避免长串撑破弹窗。 */
function TransferTxHash({ txHash }: { txHash: string }) {
  const { t, i18n } = useLingui();
  const { toast } = useToast();
  return (
    <span className="inline-flex items-center gap-1" title={txHash}>
      <span data-testid="core-evm-transfer-tx-hash">{shortenAddress(txHash)}</span>
      <CopyToClipboard text={txHash} onCopy={() => toast.show(i18n._(msg`Copied`))}>
        <Button
          type="button"
          variant="ghost"
          size="small"
          iconOnly
          aria-label={t`Copy transaction hash`}
          title={t`Copy transaction hash`}
          className="text-muted-foreground hover:text-foreground -my-1.5 -mr-1.5"
          data-testid="core-evm-transfer-tx-copy"
        >
          <Icon icon={copyIcon} className="size-3.5" aria-hidden="true" />
        </Button>
      </CopyToClipboard>
    </span>
  );
}

/** 交易行：浏览器打得开给外链，打不开给可复制的 hash。 */
function TransferTx({ hash, url, testId }: { hash: string; url: string | null; testId: string }) {
  return url === null ? (
    <TransferTxHash txHash={hash} />
  ) : (
    <FundingFlowTxLink href={url} hash={hash} testId={testId} />
  );
}

interface CoreEvmTransferFlowStatusProps {
  readonly flow: CoreEvmTransferFlowView;
  readonly onClose: () => void;
  /** 看完结论后关闭弹窗（结束 Flow）。 */
  readonly onDone: () => void;
  /** 看完结论后回到表单再划一笔（结束 Flow）。 */
  readonly onTransferMore: () => void;
  readonly onEndTracking: () => void;
}

export function CoreEvmTransferFlowStatus(props: CoreEvmTransferFlowStatusProps) {
  switch (props.flow.phase) {
    case "arrived":
      return <ArrivedStatus {...props} />;
    case "failed":
      return <FailedStatus {...props} />;
    case "unverified":
      return <UnverifiedStatus {...props} />;
    case "signing":
    case "processing":
    case "slow":
      return <ProcessingStatus {...props} />;
  }
}

function amountText(flow: CoreEvmTransferFlowView): string {
  return `${withThousands(flow.amount)} ${flow.asset.displayName}`;
}

function ProcessingStatus({ flow, onClose, onEndTracking }: CoreEvmTransferFlowStatusProps) {
  const slow = flow.phase === "slow";
  const toEvm = flow.direction === "coreToEvm";
  return (
    <div
      className="flex flex-col"
      data-testid={slow ? "core-evm-transfer-flow-slow" : "core-evm-transfer-flow-processing"}
    >
      <FundingFlowAmountCard
        asset={flow.asset.displayName}
        amount={amountText(flow)}
        route={coreEvmTransferRouteText(flow.direction)}
      />
      <FundingFlowTimeline>
        <FundingFlowTimelineStep
          state="done"
          testId="core-evm-transfer-flow-step-sent"
          title={toEvm ? <Trans>Sent from HyperCore</Trans> : <Trans>Sent from HyperEVM</Trans>}
          detail={
            flow.evmTxHash === null ? null : (
              <TransferTx
                hash={flow.evmTxHash}
                url={flow.evmTxUrl}
                testId="core-evm-transfer-flow-evm-tx-link"
              />
            )
          }
        />
        <FundingFlowTimelineStep
          state="active"
          isWarning={slow}
          testId="core-evm-transfer-flow-step-moving"
          title={
            slow ? (
              <Trans>Taking longer than usual</Trans>
            ) : toEvm ? (
              <Trans>Moving to HyperEVM</Trans>
            ) : (
              <Trans>Moving to HyperCore</Trans>
            )
          }
          detail={
            slow ? (
              <Trans>We&apos;re still checking for it.</Trans>
            ) : (
              <Trans>Usually a few seconds</Trans>
            )
          }
        />
        <FundingFlowTimelineStep
          state="todo"
          isLast
          testId="core-evm-transfer-flow-step-available"
          title={
            toEvm ? (
              <Trans>Available in your HyperEVM wallet</Trans>
            ) : (
              <Trans>Available in your HyperCore Spot balance</Trans>
            )
          }
          detail={null}
        />
      </FundingFlowTimeline>

      <p className="text-muted-foreground text-label px-0.5 pt-3.5 leading-4">
        <Trans>You can close this window — the transfer keeps going in the background.</Trans>
      </p>
      {flow.canEndTracking && (
        <p
          className="text-muted-foreground text-label px-0.5 pt-2 leading-4"
          data-testid="core-evm-transfer-flow-end-tracking-hint"
        >
          <Trans>
            Still not here? It may still arrive. Check your{" "}
            <a
              href={flow.hlHistoryUrl}
              target="_blank"
              rel="noreferrer"
              className="text-foreground hover:underline"
            >
              Hyperliquid history ↗
            </a>{" "}
            and balances before transferring again.
          </Trans>
        </p>
      )}

      <div className="mt-4 flex w-full flex-col gap-2">
        <Button
          variant="secondary"
          size="large"
          className="w-full"
          onClick={onClose}
          data-testid="core-evm-transfer-flow-close"
        >
          <Trans context="dialog-action">Close</Trans>
        </Button>
        {flow.canEndTracking && (
          <Button
            variant="ghost"
            size="large"
            className="w-full"
            onClick={onEndTracking}
            data-testid="core-evm-transfer-flow-end-tracking"
          >
            <Trans>Stop tracking</Trans>
          </Button>
        )}
      </div>
    </div>
  );
}

function ArrivedStatus({ flow, onDone, onTransferMore }: CoreEvmTransferFlowStatusProps) {
  const transferred = amountText(flow);
  return (
    <div
      className="flex flex-col items-center text-center"
      role="status"
      data-testid="core-evm-transfer-succeeded"
    >
      <span className="bg-long/15 text-long flex size-16 items-center justify-center rounded-full">
        <Check className="size-7.5" aria-hidden="true" />
      </span>
      <p className="text-foreground text-title-lg mt-4 leading-6">
        <Trans>Transfer succeeded</Trans>
      </p>
      <p className="text-muted-foreground text-body-lg mt-1 leading-5">
        {flow.direction === "coreToEvm" ? (
          <Trans>{transferred} arrived in your HyperEVM wallet.</Trans>
        ) : (
          <Trans>{transferred} arrived in your HyperCore Spot balance.</Trans>
        )}
      </p>

      <FundingFlowReceipt className="mt-4.5">
        <FundingFlowReceiptRow
          label={<Trans>Amount</Trans>}
          valueStyle="mono"
          testId="core-evm-transfer-receipt-amount"
        >
          {transferred}
        </FundingFlowReceiptRow>
        <FundingFlowReceiptRow label={<Trans>Route</Trans>}>
          {coreEvmTransferRouteText(flow.direction)}
        </FundingFlowReceiptRow>
        {flow.arrivalTxHash !== null ? (
          <FundingFlowReceiptRow
            label={<Trans>Transaction</Trans>}
            valueStyle={flow.arrivalTxUrl === null ? "mono" : "link"}
          >
            <TransferTx
              hash={flow.arrivalTxHash}
              url={flow.arrivalTxUrl}
              testId="core-evm-transfer-receipt-tx-link"
            />
          </FundingFlowReceiptRow>
        ) : null}
      </FundingFlowReceipt>

      <div className="mt-4.5 flex w-full flex-col gap-2">
        <Button variant="primary" size="large" className="w-full" onClick={onDone}>
          <Trans>Done</Trans>
        </Button>
        <Button
          variant="secondary"
          size="large"
          className="w-full"
          onClick={onTransferMore}
          data-testid="core-evm-transfer-new"
        >
          <Trans>New transfer</Trans>
        </Button>
      </div>
    </div>
  );
}

function FailedStatus({ flow, onDone }: CoreEvmTransferFlowStatusProps) {
  const transferred = amountText(flow);
  return (
    <div
      className="flex flex-col items-center text-center"
      role="alert"
      data-testid="core-evm-transfer-flow-failed"
    >
      <span className="bg-destructive/15 text-destructive flex size-16 items-center justify-center rounded-full">
        <X className="size-7" aria-hidden="true" />
      </span>
      <p className="text-foreground text-title-lg mt-4 leading-6">
        <Trans>Transfer failed on HyperEVM</Trans>
      </p>
      <p className="text-muted-foreground text-body-lg mt-1.5 leading-5">
        <Trans>
          The HyperEVM transaction reverted, so {transferred} stayed in your HyperEVM wallet. Only
          the gas fee was spent.
        </Trans>
      </p>
      {flow.evmTxHash !== null ? (
        <FundingFlowReceipt className="mt-4.5">
          <FundingFlowReceiptRow
            label={<Trans>Transaction</Trans>}
            valueStyle={flow.evmTxUrl === null ? "mono" : "link"}
          >
            <TransferTx
              hash={flow.evmTxHash}
              url={flow.evmTxUrl}
              testId="core-evm-transfer-flow-failed-tx-link"
            />
          </FundingFlowReceiptRow>
        </FundingFlowReceipt>
      ) : null}
      <Button variant="primary" size="large" className="mt-4.5 w-full" onClick={onDone}>
        <Trans>Done</Trans>
      </Button>
    </div>
  );
}

function UnverifiedStatus({ flow, onDone }: CoreEvmTransferFlowStatusProps) {
  const transferred = amountText(flow);
  return (
    <div
      className="flex flex-col items-center text-center"
      role="alert"
      data-testid="core-evm-transfer-flow-unverified"
    >
      <span className="bg-warning/15 text-warning flex size-16 items-center justify-center rounded-full">
        <AlertTriangle className="size-7" aria-hidden="true" />
      </span>
      <p className="text-foreground text-title-lg mt-4 leading-6">
        <Trans>Transfer may have failed on HyperEVM</Trans>
      </p>
      <p className="text-muted-foreground text-body-lg mt-1.5 leading-5">
        <Trans>
          HyperCore sent {transferred}, but the token contract on HyperEVM is now rejecting this
          transfer, so it may not have arrived. Check your HyperEVM balance before transferring
          again.
        </Trans>
      </p>
      {flow.arrivalTxHash !== null ? (
        <FundingFlowReceipt className="mt-4.5">
          <FundingFlowReceiptRow label={<Trans>Transaction</Trans>} valueStyle="mono">
            <TransferTxHash txHash={flow.arrivalTxHash} />
          </FundingFlowReceiptRow>
        </FundingFlowReceipt>
      ) : null}
      <Button variant="primary" size="large" className="mt-4.5 w-full" onClick={onDone}>
        <Trans>Done</Trans>
      </Button>
    </div>
  );
}
