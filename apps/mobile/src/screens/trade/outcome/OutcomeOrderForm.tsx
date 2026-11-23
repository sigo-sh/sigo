// Outcome 下单卡（SIGLA-1557）：买 / 卖 × 两侧 × 市价 / 限价。形态取原生交易面（同 spot 的单颗提交），
// 业务全部来自内核 `OutcomeOrderTicketRuntime`：数量口径（市价买按金额、其余按份额）、lot 折算、
// 余额 / 最小名义价值裁决、摘要与主原因都由票据发布，壳只摆放与格式化。
import { useState } from "react";
import { View } from "react-native";
import { msg, ph } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { useStore } from "zustand";

import { abortBlockReason } from "@sigla/account/shell";
import {
  useOutcomeOrderTicketSelection,
  useOutcomePlaceOrderAction,
  type ActiveOutcomeMarket,
  type OutcomeOrderTicketSubmitOutcome,
} from "@sigla/outcome";
import {
  formatOutcomeCents,
  outcomeCentsValue,
  outcomeSideLabels,
  sanitizeCentsInput,
} from "@sigla/outcome/shell";
import {
  acceptsHlSizeInput,
  centsToUnitPrice,
  formatCapacityQuote,
  formatInputQuote,
  formatOfficialQuote,
  formatRatioPercent,
  unitPriceToCents,
  withThousands,
} from "@sigla/shared-kernel";
import { useHideBalances } from "@sigla/trade-settings";

import { useAuthedAddress } from "../../../platform/auth/AuthGate";
import { maskBalance } from "../../../platform/format/maskPnl";
import {
  Button,
  Field,
  FieldError,
  PercentSlider,
  Segmented,
  Sheet,
  SideToggle,
  useSheet,
} from "../../../ui";
import { formatFeeRate } from "../feeRatePresentation";
import { InputRejectionAnnouncer } from "../InputRejectionAnnouncer";
import { useOrderFormFieldFocus, useOrderFormFocus } from "../orderFormFocus";
import { OrderFormFocusProvider } from "../OrderFormFocusProvider";
import { useOutcomeOrderTicketContext } from "../OutcomeOrderTicketContext";
import { quoteLotValidator } from "../sizeLotGate";
import { TICKET_DASH, TicketAvailableRow, TicketSummaryRow } from "../TicketRows";
import { TicketTifRow } from "../TicketTifRow";
import { TIF_LABEL } from "../tifPresentation";
import { TifSheet } from "../TifSheet";
import { useCancelSheetOnIdentityChange } from "../useCancelSheetOnIdentityChange";
import { useSizeInputGate } from "../useSizeInputGate";
import { useWriteReceiptPresenter } from "../useWriteReceiptPresenter";
import { WriteResultRow } from "../WriteResultRow";
import { WriteVerifyNotice } from "../WriteVerifyNotice";
import {
  outcomeBlockerLabel,
  outcomeIssueText,
  outcomeOrderFeedbackMessage,
  type OutcomeFeedbackNames,
} from "./outcomeOrderText";

export function OutcomeOrderForm({ market }: { readonly market: ActiveOutcomeMarket }) {
  return (
    <OrderFormFocusProvider>
      <OutcomeOrderFormContent market={market} />
    </OrderFormFocusProvider>
  );
}

function OutcomeOrderFormContent({ market }: { readonly market: ActiveOutcomeMarket }) {
  const { i18n, t } = useLingui();
  const ticket = useOutcomeOrderTicketContext();
  const focusApi = useOrderFormFocus();
  const hideBalances = useHideBalances();
  // TIF sheet 归本表单（ADR-0233）：选中即关，取消不改值；结果 / 侧一变即收起。
  const tifSheet = useSheet();
  useCancelSheetOnIdentityChange(tifSheet, market.slug);
  const om = market.outcomeMarket;
  const {
    side,
    outcomeSide,
    orderType,
    orderBasis,
    tif,
    mid,
    availableQuote,
    availableShares,
    feeRates,
    verdict,
    isSubmitting,
  } = useOutcomeOrderTicketSelection(ticket, ({ fields, buy, sell, isSubmitting: submitting }) => ({
    side: fields.side,
    outcomeSide: fields.outcomeSide,
    orderType: fields.orderType,
    orderBasis: fields.orderBasis,
    tif: fields.tif,
    mid: fields.mid,
    availableQuote: fields.availableQuote,
    availableShares: fields.availableShares,
    feeRates: fields.feeRates,
    verdict: fields.side === "buy" ? buy : sell,
    isSubmitting: submitting,
  }));

  const sideLabels = outcomeSideLabels(market.slot.sides);
  const sideLabel = sideLabels[outcomeSide] ?? (outcomeSide === "yes" ? t`Yes` : t`No`);
  // 回执归属 / 可见性归 runtime（SIGLA-1571）：壳不手拼 scope。结果行由 `visibleSubmission` 推导；
  // presenter 只负责门挡下 toast、触觉 / effect，以及 verify 收起态——不用 effect 监听回执触触觉。
  const submission = useWriteReceiptPresenter({ surface: "inline" });
  const visibleSubmission = useStore(ticket.runtime.visibleSubmission);
  const names: OutcomeFeedbackNames = {
    sideLabel,
    slotName: market.browseMarket.slots.length > 1 ? market.slot.name : "",
  };
  const resultNotice =
    visibleSubmission === null
      ? null
      : {
          severity: visibleSubmission.receipt.tone,
          message: outcomeOrderFeedbackMessage(visibleSubmission.receipt, names, i18n),
        };
  // `withheld`（回执不属于当前会话 / 无可重查）什么都不呈现；触觉在提交完成回调里触发。
  const presentOutcome = (outcome: OutcomeOrderTicketSubmitOutcome): void => {
    if (outcome.status === "withheld") return;
    submission.present(outcome, outcomeOrderFeedbackMessage(outcome, names, i18n));
  };
  // 门 × 逐侧裁决 × in-flight 全在成品写动作里（ADR-0108）——与永续 / 现货同一处判定。
  const placeOrder = useOutcomePlaceOrderAction({ ticket, side });
  const isRecovering = useStore(ticket.runtime.recoveryStatus, (state) => state.isPending);
  const gate = placeOrder.reason?.kind === "gate" ? placeOrder.reason.gate : null;
  const isGateCta = gate === "NotReady" || gate === "NeedsEnableTrading";
  const footer = verdict.footer;
  const isAmount = orderBasis === "value";
  const quoteToken = om.quoteToken;

  // 点击 = 跑成品动作；动作侧被拦 = 一次提交尝试：内核已置尝试位亮出逐格反馈，这里只按它给的字段聚焦。
  const handleSubmit = (): void => {
    // 门挡下的 inline 结果行仍走 presenter；成功路径的结果行由 runtime 回执覆盖。
    submission.clear();
    void placeOrder.run().then((outcome) => {
      if (outcome.ran) {
        presentOutcome(outcome.result);
        return;
      }
      // 门挡下 / 被未决写尝试挡下：同一张穷尽文案表（ADR-0204 决策 4）。
      submission.presentBlocked(outcome.reason, placeOrder.unresolved);
      const blocked = abortBlockReason(outcome.reason);
      if (blocked?.kind === "action" && blocked.reason.focus !== "form") {
        focusApi?.focus(blocked.reason.focus);
      }
    });
  };

  const reasonLabel =
    verdict.reason === null
      ? null
      : outcomeBlockerLabel(verdict.reason.code, { side, minNotional: om.minNotional }, i18n);
  // 多档问题（一题多 slot）CTA 带上档名；单 slot 二元题只报侧名。
  const target =
    market.browseMarket.slots.length > 1 ? `${sideLabel} · ${market.slot.name}` : sideLabel;
  const defaultLabel =
    side === "buy"
      ? i18n._(msg({ message: `Buy ${ph({ target })}` }))
      : i18n._(msg({ message: `Sell ${ph({ target })}` }));
  const submitLabel = isSubmitting ? t`Submitting…` : (reasonLabel ?? defaultLabel);

  const available = maskBalance(
    side === "buy"
      ? `${formatCapacityQuote(availableQuote)} ${quoteToken}`
      : i18n._(
          msg({ message: `${ph({ size: om.formatSizeForDisplay(availableShares) })} shares` }),
        ),
    hideBalances,
  );

  const orderValueText =
    footer.orderValue.kind === "value"
      ? `${formatOfficialQuote(footer.orderValue.value)} ${quoteToken}`
      : TICKET_DASH;
  const payoutText =
    footer.payoutIfWin.kind === "value"
      ? `${formatOfficialQuote(footer.payoutIfWin.value)} ${quoteToken}`
      : TICKET_DASH;
  const potentialReturn =
    footer.potentialReturn.kind === "value"
      ? `+${withThousands(formatRatioPercent(footer.potentialReturn.value, 0))}%`
      : null;
  const fieldFeedback = (field: "price" | "size"): string | null => {
    const issue = verdict.feedback.get(field);
    return issue === undefined
      ? null
      : outcomeIssueText(issue.code, { side, minNotional: om.minNotional, quoteToken }, i18n);
  };

  return (
    <View testID="outcome-order-form" className="gap-2.5">
      <OrderTypeSegment
        value={orderType}
        onChange={(next) => ticket.dispatch({ type: "switchOrderType", orderType: next })}
      />
      {/* 方向只改未提交草稿（dispatch chooseSide）——不签名、不提交。 */}
      <SideToggle
        testID="outcome-order-side-selector"
        side={side}
        disabled={isSubmitting}
        onChange={(next) => ticket.dispatch({ type: "chooseSide", side: next })}
        buyTestID="outcome-order-side-buy"
        sellTestID="outcome-order-side-sell"
        buyLabel={<Trans>Buy</Trans>}
        sellLabel={<Trans>Sell</Trans>}
      />

      {orderType === "limit" && (
        <OutcomePriceInput market={om} side={side} mid={mid} feedback={fieldFeedback("price")} />
      )}
      <OutcomeSizeInput
        market={market}
        isAmount={isAmount}
        feedback={fieldFeedback("size")}
        identity={`${market.outcomeMarket.outcomeId}:${outcomeSide}`}
      />
      <TicketAvailableRow testID="outcome-order-available" value={available} />

      {orderType === "limit" && (
        <TicketTifRow
          testID="outcome-order-time-in-force"
          label={TIF_LABEL[tif]}
          onPress={() => void tifSheet.present()}
        />
      )}
      <Sheet controller={tifSheet} testID="outcome-order-tif-native-sheet">
        <TifSheet
          testID="outcome-order-tif"
          value={tif}
          onSelect={(timeInForce) => {
            ticket.dispatch({ type: "setTimeInForce", timeInForce });
            tifSheet.confirm();
          }}
        />
      </Sheet>

      <View testID="outcome-order-summary" className="gap-0.5">
        {orderType === "market" ? (
          <>
            <TicketSummaryRow
              // 市价 = 含滑点的 IOC 限价：订单价值 = 数量 × 此价，故这里印它而不是 mid，两行才对得上。
              label={side === "buy" ? <Trans>Max price</Trans> : <Trans>Min price</Trans>}
              value={
                footer.executionPrice.kind === "value"
                  ? formatOutcomeCents(footer.executionPrice.value, 1)
                  : TICKET_DASH
              }
              testID="outcome-order-avg-price"
            />
            {side === "buy" ? (
              <>
                <TicketSummaryRow
                  label={<Trans>Est. shares</Trans>}
                  value={footer.effectiveSize ?? TICKET_DASH}
                />
                <TicketSummaryRow
                  label={<Trans>Total cost</Trans>}
                  value={orderValueText}
                  testID="outcome-order-value"
                />
              </>
            ) : (
              <TicketSummaryRow
                label={<Trans>Est. proceeds</Trans>}
                value={orderValueText}
                testID="outcome-order-value"
              />
            )}
          </>
        ) : (
          <TicketSummaryRow
            label={side === "buy" ? <Trans>Total cost</Trans> : <Trans>Proceeds</Trans>}
            value={orderValueText}
            testID="outcome-order-value"
          />
        )}
        <TicketSummaryRow
          label={<Trans>Fee</Trans>}
          value={`${formatFeeRate(feeRates.takerRate)} / ${formatFeeRate(feeRates.makerRate)}`}
        />
        {side === "buy" && (
          <TicketSummaryRow
            label={<Trans>To win</Trans>}
            value={potentialReturn === null ? payoutText : `${payoutText} ${potentialReturn}`}
            testID="outcome-order-payout"
          />
        )}
      </View>

      {/* 成功 / unknown / 拒单结果行只认 runtime 可见回执；门挡下走 toast（inline 面）。 */}
      <WriteResultRow notice={resultNotice} testIDPrefix="outcome-order-result" />

      {placeOrder.unresolved.isUnresolved && !submission.verifyDismissed && (
        <WriteVerifyNotice
          testID="outcome-order-verify"
          // 🔴 未知结果只引导核实（`recoverUnknownOrder` 只回读原 cloid），永不重发。
          onRecover={() => {
            if (isSubmitting || ticket.runtime.recoveryStatus.getState().isPending) return;
            void ticket.runtime.recoverUnknownOrder().then(presentOutcome);
          }}
          isRecovering={isRecovering}
          onClose={submission.dismissVerify}
          onVerified={() => {
            placeOrder.unresolved.resolve();
            submission.dismissVerify();
          }}
        />
      )}

      {isGateCta ? (
        // 差身份 / 差授权：提交入口 morph 成单颗 CTA——点了才走连签，不让用户点买卖却签不了。
        <Button
          testID="outcome-order-gate-action"
          variant="primary"
          size="large"
          full
          onPress={handleSubmit}
        >
          {gate === "NotReady" ? <Trans>Sign in to trade</Trans> : <Trans>Enable trading</Trans>}
        </Button>
      ) : (
        <Button
          testID="outcome-order-submit"
          variant={side === "buy" ? "buy" : "sell"}
          size="large"
          full
          disabled={placeOrder.disabled}
          onPress={handleSubmit}
        >
          {submitLabel}
        </Button>
      )}
    </View>
  );
}

function OrderTypeSegment({
  value,
  onChange,
}: {
  readonly value: "limit" | "market";
  readonly onChange: (next: "limit" | "market") => void;
}) {
  const { t } = useLingui();
  const options = [
    { value: "limit", label: t({ context: "order-type", message: "Limit" }) },
    { value: "market", label: t({ context: "order-type", message: "Market" }) },
  ] as const;
  return (
    <Segmented options={options} value={value} onChange={onChange} testID="outcome-order-type" />
  );
}

/** 限价输入：草稿 `price` 是 0~1 概率，¢ 只是展示单位；编辑中的原文留本地，失焦按 side 量化回 HL tick。 */
function OutcomePriceInput({
  market,
  side,
  mid,
  feedback,
}: {
  readonly market: ActiveOutcomeMarket["outcomeMarket"];
  readonly side: "buy" | "sell";
  readonly mid: string | undefined;
  /** 内核发布的字段反馈（已经过提交尝试门控）的本地化文案。 */
  readonly feedback: string | null;
}) {
  const { i18n, t } = useLingui();
  const ticket = useOutcomeOrderTicketContext();
  const inputRef = useOrderFormFieldFocus("price");
  const price = useOutcomeOrderTicketSelection(ticket, ({ fields }) => fields.price);
  const [editing, setEditing] = useState<string>();
  const cents = price === "" ? "" : (unitPriceToCents(price)?.toFixed() ?? "");
  const enterPrice = (value: string): void => {
    ticket.dispatch({ type: "enterPrice", value });
  };

  return (
    <View className="gap-1">
      {/* 稿上 ticket 框是 48、Mid 是 large（50.33）。两者不同高是稿自己的尺寸，行内垂直居中。 */}
      <View className="flex-row items-center gap-1.5">
        <Field
          size="ticket"
          className="flex-1"
          testID="outcome-price-input"
          label={t`Price (¢)`}
          accessibilityLabel={t`Limit price in cents`}
          value={editing ?? cents}
          inputRef={inputRef}
          inputMode="decimal"
          selectTextOnFocus
          onFocus={() => setEditing(cents)}
          onChangeText={(raw) => {
            const next = sanitizeCentsInput(raw);
            setEditing(next);
            enterPrice(centsToUnitPrice(next));
          }}
          onBlur={() => {
            const typed = centsToUnitPrice(editing ?? "");
            if (typed !== "") enterPrice(market.roundToValidTick(typed, side));
            setEditing(undefined);
          }}
        />
        <Button
          testID="outcome-mid-price"
          variant="secondary"
          size="large"
          disabled={mid === undefined}
          accessibilityLabel={t`Use mid price`}
          onPress={() => {
            if (mid !== undefined) enterPrice(market.roundToValidTick(mid, side));
          }}
        >
          {mid === undefined
            ? t`Mid`
            : i18n._(msg({ message: `Mid ${ph({ cents: outcomeCentsValue(mid, 1) ?? "" })}` }))}
        </Button>
      </View>
      {feedback !== null && (
        <FieldError testID="outcome-price-feedback" size="sm" className="mx-0.5">
          {feedback}
        </FieldError>
      )}
    </View>
  );
}

/** 数量输入：市价买按金额（quoteToken），其余按份额；键入期闸按档位切精度源，比例滑杆只是数量的视图。 */
function OutcomeSizeInput({
  market,
  isAmount,
  feedback,
  identity,
}: {
  readonly market: ActiveOutcomeMarket;
  readonly isAmount: boolean;
  readonly feedback: string | null;
  readonly identity: string;
}) {
  const { t } = useLingui();
  const om = market.outcomeMarket;
  const ticket = useOutcomeOrderTicketContext();
  const address = useAuthedAddress();
  const inputRef = useOrderFormFieldFocus("size");
  const { sizeInput, valueInput, sizeRatio } = useOutcomeOrderTicketSelection(
    ticket,
    ({ fields }) => ({
      sizeInput: fields.sizeInput,
      valueInput: fields.valueInput,
      sizeRatio: fields.sizeRatio,
    }),
  );
  const value = isAmount ? valueInput : sizeInput;
  const gate = useSizeInputGate({
    value,
    lotValidator: isAmount
      ? quoteLotValidator
      : { acceptsSizeInput: (raw) => acceptsHlSizeInput(raw, om.szDecimals) },
    enabled: true,
    onAccept: (next) => void ticket.dispatch({ type: "enterSize", value: next }),
  });
  const enterSize = (next: string): void => {
    ticket.dispatch({ type: "enterSize", value: next });
  };

  return (
    <View className="gap-1">
      <Field
        size="ticket"
        testID="outcome-size-input"
        label={isAmount ? t`Amount` : t`Shares`}
        unit={isAmount ? om.quoteToken : undefined}
        value={value}
        inputRef={inputRef}
        inputMode="decimal"
        selectTextOnFocus
        onChangeText={gate.onChangeText}
        {...(gate.maxLength === undefined ? {} : { maxLength: gate.maxLength })}
        onBlur={() => {
          if (value === "") return;
          // 失焦对齐精度；formatSize 对 0 等会抛，吞掉保留原值（校验交票据 blocker）。
          try {
            enterSize(isAmount ? formatInputQuote(value) : om.formatSize(value));
          } catch {
            /* 保留原值 */
          }
        }}
      />
      {feedback !== null && (
        <FieldError testID="outcome-size-feedback" size="sm" className="mx-0.5">
          {feedback}
        </FieldError>
      )}
      <InputRejectionAnnouncer seq={gate.rejectionSeq} />
      <PercentSlider
        value={sizeRatio}
        interactionIdentity={JSON.stringify([address ?? null, identity])}
        onChange={(ratio) => ticket.dispatch({ type: "applySizeRatio", ratio })}
      />
    </View>
  );
}
