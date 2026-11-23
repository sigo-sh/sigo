import type { JSX, ReactNode } from "react";
import type { I18n } from "@lingui/core";
import { msg } from "@lingui/core/macro";
import { useLingui } from "@lingui/react";
import { Trans } from "@lingui/react/macro";
import { useStore } from "zustand";

import { useEnableTrading } from "@sigla/account";
import {
  useActiveOutcomeMarket,
  useOutcomeOrderTicketSelection,
  useOutcomePlaceOrderAction,
  type OutcomeOrderReceipt,
  type OutcomeOrderTicketController,
  type OutcomeOrderTicketSubmitOutcome,
  type OutcomeOrderType,
} from "@sigla/outcome";
import { formatOutcomeCents, outcomeSideLabels } from "@sigla/outcome/shell";
import {
  ACTIVE_MARKET_DATA_DEMAND,
  formatCapacityQuote,
  formatOfficialQuote,
  formatRatioPercent,
  withThousands,
} from "@sigla/shared-kernel";
import { maskBalance } from "@sigla/trade-settings";
import { formatFeeRatePercent, formatMakerFeePercent } from "@sigla/trading-kernel";
import { BuyButton, SellButton } from "@sigla/uikit/ui/buy-sell-button";

import { OnboardingGateCTA, OutcomeConvertDialog, useMaskBalances } from "@/account";
import { useReceiptToastPresenter } from "@/account/components/account-activity/useOrderReceiptPresenter";
import { useWriteBlockNotifier } from "@/account/components/account-activity/useWriteSurfaceLifecycle";

import { OrderFeeExplanation } from "../OrderFeeExplanation";
import { useOrderFieldFocus } from "../orderFieldFocus";
import { OrderFieldFocusProvider } from "../OrderFieldFocusProvider";
import { OrderInfoLabel } from "../OrderInfoLabel";
import { OrderRecoveryActions } from "../OrderRecoveryActions";
import { TimeInForceSelect } from "../TimeInForceSelect";
import { outcomeOrderButtonLabel } from "./order/outcomeOrderButtonLabels";
import { OutcomeOrderTypeTabs } from "./order/OutcomeOrderTypeTabs";
import { OutcomePriceInput } from "./order/OutcomePriceInput";
import { OutcomeSideToggle } from "./order/OutcomeSideToggle";
import { OutcomeSizeInput } from "./order/OutcomeSizeInput";
import { OutcomeYesNoToggle } from "./order/OutcomeYesNoToggle";
import { useOptionalOutcomeOrderTicketContext } from "./OutcomeOrderTicketContext";
import { formatOutcomeOrderFeedback } from "./outcomeOrderToastText";

// 带插值的文案走组件外纯函数 + `msg`：组件内带插值的 tagged template React Compiler 不支持。
function sharesText(i18n: I18n, shares: string): string {
  return i18n._(msg`${shares} shares`);
}

export function OutcomeOrderForm(): JSX.Element {
  const context = useOptionalOutcomeOrderTicketContext();
  return context === null ? (
    <div data-testid="outcome-order-form-loading" className="min-h-96" />
  ) : (
    <OrderFieldFocusProvider>
      <ReadyOutcomeOrderForm ticket={context.ticket} />
    </OrderFieldFocusProvider>
  );
}

function ReadyOutcomeOrderForm({
  ticket,
}: {
  readonly ticket: OutcomeOrderTicketController;
}): JSX.Element {
  const { i18n } = useLingui();
  const enableTrading = useEnableTrading();
  const { market } = useActiveOutcomeMarket(ACTIVE_MARKET_DATA_DEMAND);
  const om = market?.outcomeMarket;
  const focusField = useOrderFieldFocus();
  const maskBalances = useMaskBalances();
  const {
    side,
    outcomeSide,
    orderType,
    orderBasis,
    tif,
    availableQuote,
    availableShares,
    feeRates,
    verdict,
    isSubmitting,
    submissionPhase,
  } = useOutcomeOrderTicketSelection(
    ticket,
    ({ fields, buy, sell, isSubmitting: submitting, ...snapshot }) => ({
      side: fields.side,
      outcomeSide: fields.outcomeSide,
      orderType: fields.orderType,
      orderBasis: fields.orderBasis,
      tif: fields.tif,
      availableQuote: fields.availableQuote,
      availableShares: fields.availableShares,
      feeRates: fields.feeRates,
      verdict: fields.side === "buy" ? buy : sell,
      isSubmitting: submitting,
      submissionPhase: snapshot.submissionPhase,
    }),
  );
  const footer = verdict.footer;
  const isAmount = orderBasis === "value";

  // 「可用」：买入看 quoteToken 余额（容量上限门 FLOOR，永不夸大可用量），卖出看所持 share。
  // 隐私模式打码（余额属 Hide Balances 辖域）。
  const available = maskBalance(
    side === "buy"
      ? `$${formatCapacityQuote(availableQuote)}`
      : sharesText(i18n, availableShares.toFixed(om?.szDecimals ?? 1)),
    maskBalances,
  );

  const slot = market?.slot;
  const metadataSideLabels = outcomeSideLabels(slot?.sides);
  const sideLabels = {
    yes: metadataSideLabels.yes ?? i18n._(msg`Yes`),
    no: metadataSideLabels.no ?? i18n._(msg`No`),
  };
  // 单 slot 的 slot 名是协议模板名（如 `Recurring`），不是用户可识别的结果，不带。
  const slotName = (market?.browseMarket.slots.length ?? 0) > 1 && slot ? slot.name : "";

  // 门 × 逐侧裁决 × in-flight 全在成品写动作里（ADR-0108）——与永续 / 现货同一处判定。
  const placeOrder = useOutcomePlaceOrderAction({ ticket, side });
  const notifyBlock = useWriteBlockNotifier();
  const isRecovering = useStore(ticket.runtime.recoveryStatus, (state) => state.isPending);
  // 回执由内核分类，壳只呈现（ADR-0187）；loading 读提交相位，重查在途同样转圈（只回读原 cloid）。
  const presenter = useReceiptToastPresenter<OutcomeOrderReceipt>(
    {
      phase: submissionPhase ?? (isRecovering ? "confirming" : null),
      loading: i18n._(msg`Submitting…`),
    },
    (receipt, receiptI18n) =>
      formatOutcomeOrderFeedback(receipt, { sideLabels, slotName }, receiptI18n),
  );
  // `withheld` = 回执不属于当前编辑会话 / 无可重查：什么都不呈现。
  const present = (outcome: OutcomeOrderTicketSubmitOutcome): void => {
    if (outcome.status !== "withheld") presenter.present(outcome);
  };

  // 门态只从成品动作的 reason 读（壳取不到 canAttempt / canSubmit，ADR-0108 决策 3）。
  const gateKind = placeOrder.reason?.kind === "gate" ? placeOrder.reason.gate : null;
  const isWalletReady = gateKind === null;

  // 点击 = 跑成品动作；动作侧被拦 = 一次提交尝试：内核已置尝试位亮出逐格反馈，这里只按它给的字段聚焦。
  function handleSubmit() {
    void placeOrder.run().then((outcome) => {
      if (outcome.ran) {
        present(outcome.result);
        return;
      }
      // 门挡下 / 被未决尝试锁住的提示与其余写入口同一张表（ADR-0204）。
      notifyBlock(outcome.reason, placeOrder.unresolved);
      if (outcome.reason?.kind === "action") focusField(outcome.reason.reason.focus);
    });
  }

  // 多档问题（一题多 slot）CTA 带上档名，单 slot 二元题只报侧名（稿：`Buy Up` / `Buy Yes · 25 bps cut`）。
  const target =
    slotName === "" ? sideLabels[outcomeSide] : `${sideLabels[outcomeSide]} · ${slotName}`;
  // 主原因（优先级归内核）写在按钮上；字段反馈已经过内核的提交尝试门控，壳只画红框。
  const reasonLabel = outcomeOrderButtonLabel(
    verdict.reason,
    { side, minNotional: om?.minNotional ?? 1 },
    i18n,
  );
  const submitLabel =
    reasonLabel !== null ? (
      reasonLabel
    ) : side === "buy" ? (
      <Trans>Buy {target}</Trans>
    ) : (
      <Trans>Sell {target}</Trans>
    );
  const SubmitButton = side === "buy" ? BuyButton : SellButton;

  const quoteToken = om?.quoteToken ?? "";
  const orderValueText =
    footer.orderValue.kind === "value"
      ? `${formatOfficialQuote(footer.orderValue.value)} ${quoteToken}`
      : "—";
  // To win：每份结算 1 quoteToken；回报率由内核按成交参考价发布。
  const payoutText =
    footer.payoutIfWin.kind === "value"
      ? `${formatOfficialQuote(footer.payoutIfWin.value)} ${quoteToken}`
      : "—";
  const potentialReturn = footer.potentialReturn;
  const makerFee = formatMakerFeePercent(feeRates.makerRate, 4);

  return (
    <div className="text-body-lg flex flex-col gap-3 p-3" data-testid="outcome-order-form">
      {/* 稿 09-29：类型 tab 与买卖 pill 同一行，底线 + 30px 行高由这行画 */}
      <div
        data-testid="outcome-form-top"
        className="border-border flex h-7.5 items-center justify-between gap-3 border-b pb-[5px]"
      >
        <div className="flex items-center gap-2">
          <OutcomeOrderTypeTabs />
          {om && market && <OutcomeConvertDialog market={om} browseMarket={market.browseMarket} />}
        </div>
        <OutcomeSideToggle />
      </div>

      {om && <OutcomeYesNoToggle market={om} labels={sideLabels} />}

      {orderType === "limit" && om && (
        <OutcomePriceInput market={om} invalid={verdict.feedback.has("price")} />
      )}

      <div className="flex flex-col gap-1.5">
        <div className="text-muted-foreground text-label flex items-center justify-between gap-2">
          <span>{isAmount ? <Trans>Amount</Trans> : <Trans>Shares</Trans>}</span>
          <span className="whitespace-nowrap">
            <Trans>
              Avail. <span className="text-foreground tabular-nums">{available}</span>
            </Trans>
          </span>
        </div>
        {om && (
          <OutcomeSizeInput
            market={om}
            invalid={verdict.feedback.has("size")}
            label={isAmount ? i18n._(msg`Amount`) : i18n._(msg`Shares`)}
          />
        )}
      </div>

      {orderType === "limit" && (
        <div className="flex">
          <TimeInForceSelect
            value={tif}
            testId="outcome-limit-tif"
            onChange={(timeInForce) => ticket.dispatch({ type: "setTimeInForce", timeInForce })}
          />
        </div>
      )}

      <div className="text-label flex flex-col gap-1.5">
        <OutcomeOrderValueRows
          orderType={orderType}
          side={side}
          executionPrice={
            footer.executionPrice.kind === "value" ? footer.executionPrice.value : null
          }
          effectiveSize={footer.effectiveSize}
          orderValueText={orderValueText}
        />
        {side === "buy" ? (
          <InfoRow label={<Trans>Fee</Trans>} value="0%" />
        ) : (
          <InfoRow
            label={<Trans>Fee</Trans>}
            value={`${formatFeeRatePercent(feeRates.takerRate, 4)} / ${makerFee.percent}`}
            tooltip={
              <OrderFeeExplanation
                takerFee={formatFeeRatePercent(feeRates.takerRate, 4)}
                makerFee={makerFee.percent}
                makerIsRebate={makerFee.isRebate}
              />
            }
          />
        )}
      </div>

      {side === "buy" && (
        <div
          data-testid="outcome-payout"
          className="border-border flex items-center justify-between gap-2 border-t pt-2.5"
        >
          <span className="text-muted-foreground text-label">
            <Trans>To win</Trans>
          </span>
          <span className="text-long flex items-baseline gap-1.5 tabular-nums">
            <span className="text-title-lg leading-6 font-medium">{payoutText}</span>
            {potentialReturn.kind === "value" && (
              <span className="text-label">{`+${withThousands(formatRatioPercent(potentialReturn.value, 0))}%`}</span>
            )}
          </span>
        </div>
      )}

      {placeOrder.unresolved.isUnresolved && (
        <OrderRecoveryActions
          testIdPrefix="outcome-order"
          isRecovering={isRecovering}
          disabled={isSubmitting}
          onRecover={() => {
            if (isRecovering) return;
            void ticket.runtime.recoverUnknownOrder().then(present);
          }}
          onVerified={placeOrder.unresolved.resolve}
        />
      )}

      {isWalletReady ? (
        <SubmitButton
          data-testid="submit-order"
          className="w-full"
          size="regular"
          disabled={placeOrder.disabled}
          loading={isSubmitting}
          onClick={() => {
            void handleSubmit();
          }}
        >
          {submitLabel}
        </SubmitButton>
      ) : (
        <OnboardingGateCTA
          gate={gateKind ?? "Ready"}
          enableTrading={enableTrading}
          onPress={() => {
            void placeOrder.run();
          }}
        />
      )}
    </div>
  );
}

function OutcomeOrderValueRows({
  orderType,
  side,
  executionPrice,
  effectiveSize,
  orderValueText,
}: {
  readonly orderType: OutcomeOrderType;
  readonly side: "buy" | "sell";
  readonly executionPrice: string | null;
  readonly effectiveSize: string | null;
  readonly orderValueText: string;
}): JSX.Element {
  const infoRows: ReadonlyArray<{
    readonly id: string;
    readonly label: ReactNode;
    readonly value: string;
  }> =
    orderType === "market"
      ? [
          // 市价 = 含滑点的 IOC 限价：订单价值 = 数量 × 此价，故印它而不是 mid，几行才对得上。
          {
            id: "avg-price",
            label: side === "buy" ? <Trans>Max price</Trans> : <Trans>Min price</Trans>,
            value: formatOutcomeCents(executionPrice, 1),
          },
          side === "buy"
            ? {
                id: "est-shares",
                label: <Trans>Est. shares</Trans>,
                value: effectiveSize ?? "—",
              }
            : { id: "est-proceeds", label: <Trans>Est. proceeds</Trans>, value: orderValueText },
          ...(side === "buy"
            ? [{ id: "total-cost", label: <Trans>Total cost</Trans>, value: orderValueText }]
            : []),
        ]
      : [
          {
            id: "order-value",
            label: side === "buy" ? <Trans>Total cost</Trans> : <Trans>Proceeds</Trans>,
            value: orderValueText,
          },
        ];

  return (
    <>
      {infoRows.map((row) => (
        <InfoRow key={row.id} label={row.label} value={row.value} />
      ))}
    </>
  );
}

function InfoRow({
  label,
  value,
  tooltip,
}: {
  label: ReactNode;
  value: ReactNode;
  tooltip?: ReactNode;
}): JSX.Element {
  return (
    <div className="flex items-center justify-between">
      {tooltip === undefined ? (
        <span className="text-muted-foreground">{label}</span>
      ) : (
        <OrderInfoLabel tooltip={tooltip}>{label}</OrderInfoLabel>
      )}
      <span className="text-foreground tabular-nums">{value}</span>
    </div>
  );
}
