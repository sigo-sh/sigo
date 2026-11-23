import { useLingui } from "@lingui/react";
import { Trans } from "@lingui/react/macro";

import { useEnableTrading } from "@sigla/account";
import { abortBlockReason } from "@sigla/account/shell";
import { ACTIVE_MARKET_DATA_DEMAND, formatCapacityQuote } from "@sigla/shared-kernel";
import {
  useActiveSpotMarket,
  useSpotOrderTicketSelection,
  type SpotOrderIssueField,
} from "@sigla/spot";
import { maskBalance } from "@sigla/trade-settings";
import { BuyButton, SellButton } from "@sigla/uikit/ui/buy-sell-button";
import { toast } from "@sigla/uikit/ui/sonner";

import { OnboardingGateCTA, useMaskBalances } from "@/account";
import {
  ChaseBoundaryInput,
  formatChaseBoundaryPreview,
} from "@/account/components/account-activity/chase/ChaseBoundaryInput";
import { ChasePriceInfoRow } from "@/account/components/account-activity/chase/ChasePriceInfoRow";

import { useOrderFieldFocus, useOrderFieldFocusRef } from "../orderFieldFocus";
import { OrderFieldFocusProvider } from "../OrderFieldFocusProvider";
import { OrderRecoveryActions } from "../OrderRecoveryActions";
import { TimeInForceSelect } from "../TimeInForceSelect";
import { SpotOrderFooter } from "./order/SpotOrderFooter";
import {
  spotOrderIssueText,
  spotSubmitAttemptToasts,
  spotSubmitButtonLabels,
} from "./order/spotOrderIssueMessages";
import { SpotOrderTypeTabs } from "./order/SpotOrderTypeTabs";
import { SpotPriceInput } from "./order/SpotPriceInput";
import { SpotScaleFields } from "./order/SpotScaleFields";
import { SpotScaleSummary } from "./order/SpotScaleSummary";
import { SpotSideToggle } from "./order/SpotSideToggle";
import { SpotSizeInput } from "./order/SpotSizeInput";
import { SpotTwapFields } from "./order/SpotTwapFields";
import { SpotTwapSummary } from "./order/SpotTwapSummary";
import { SpotOrderConfirmDialog } from "./SpotOrderConfirmDialog";
import {
  useOptionalSpotOrderTicketContext,
  type SpotOrderTicketContextValue,
} from "./SpotOrderTicketContext";
import { useSpotOrderSubmission } from "./useSpotOrderSubmission";

export function SpotOrderForm() {
  const context = useOptionalSpotOrderTicketContext();
  return context === null ? (
    <div className="min-h-full" data-testid="spot-order-form-loading" />
  ) : (
    <OrderFieldFocusProvider>
      <ReadySpotOrderForm context={context} />
    </OrderFieldFocusProvider>
  );
}

function ReadySpotOrderForm({ context }: { readonly context: SpotOrderTicketContextValue }) {
  const { i18n } = useLingui();
  const enableTrading = useEnableTrading();
  const market = useActiveSpotMarket(ACTIVE_MARKET_DATA_DEMAND);
  const { ticket, chaseBoundary } = context;
  const submission = useSpotOrderSubmission(ticket);
  const focusField = useOrderFieldFocus();
  const maskBalances = useMaskBalances();
  const chaseDistanceRef = useOrderFieldFocusRef("chaseDistance");
  const draft = useSpotOrderTicketSelection(ticket, ({ fields }) => ({
    side: fields.side,
    orderType: fields.orderType,
    tif: fields.tif,
    hasAvailableQuote: fields.hasAvailableQuote,
    availableQuote: fields.availableQuote,
    hasAvailableBase: fields.hasAvailableBase,
    availableBase: fields.availableBase,
    chasePrice: fields.orderType === "chase" ? fields.chasePrice : "",
    chaseBoundaryPrice: fields.orderType === "chase" ? fields.chaseBoundaryPrice : "",
  }));
  const selectedVerdict = useSpotOrderTicketSelection(
    ticket,
    (snapshot) => snapshot[snapshot.fields.side],
  );
  const feeRates = useSpotOrderTicketSelection(ticket, ({ fields }) => fields.feeRates);
  const { side, orderType } = draft;
  const selectedAction = submission.placeOrder[side];
  // 两侧各自一把锁：先提示当前方向那侧，「我已核实」只解除提示所指的那一侧。
  const otherSide = side === "buy" ? "sell" : "buy";
  const lockedSide = submission.placeOrder[side].unresolved.isUnresolved
    ? side
    : submission.placeOrder[otherSide].unresolved.isUnresolved
      ? otherSide
      : undefined;
  const gateKind = selectedAction.reason?.kind === "gate" ? selectedAction.reason.gate : null;
  const chaseMode = orderType === "chase";
  const scaleMode = orderType === "scale";
  const twapMode = orderType === "twap";

  // 可提交 ⇔ Ready；壳取不到门的布尔量（ADR-0108 决策 3）。
  const isWalletReady = gateKind === null;
  const chasePrice = draft.chasePrice;
  const chasePriceDisplay =
    chasePrice !== "" && market
      ? market.formatOfficialPriceFormattedForDisplay(chasePrice, chasePrice)
      : "—";
  // 字段反馈已经过内核的提交尝试门控（空必填尝试前不亮），壳只译文案。
  const errorFor = (field: SpotOrderIssueField): string | undefined =>
    spotOrderIssueText(selectedVerdict.feedback.get(field), i18n);
  const formErrors = selectedVerdict.formFeedback.map((issue) => ({
    code: issue.code,
    message: spotOrderIssueText(issue, i18n),
  }));

  // 仅用于「可用」行显示：resolveSpotOrderSize 不在这里调用，不作金融判断
  const availableDisplay = market
    ? side === "buy"
      ? draft.hasAvailableQuote
        ? `${formatCapacityQuote(draft.availableQuote)} ${market.quoteDisplayName}`
        : "—"
      : draft.hasAvailableBase
        ? `${market.formatSizeForDisplay(draft.availableBase)} ${market.baseDisplayName}`
        : "—"
    : "—";

  // 主原因写在按钮上（余额不足，SIGLA-1092）；按钮不置灰，点击仍是一次提交尝试。
  const buttonLabel =
    selectedVerdict.reason === null ? null : spotSubmitButtonLabels[selectedVerdict.reason.code];
  const SubmitButton = side === "buy" ? BuyButton : SellButton;

  // 点击 = 跑成品动作：门 / 确认 / in-flight / 真提交全在 run() 里（ADR-0108）。
  function handleSubmit() {
    void submission.run(side).then((outcome) => {
      // 动作侧被拦 = 一次提交尝试：内核已置尝试位亮出逐格原因，这里按它给的字段聚焦；
      // 行内文案点击前就亮着的原因（低于最小名义额）再补一条 error toast，不让点击静默。
      // 确认后被裁决拦下（superseded.cause）同样聚焦：写确认面已先关窗，聚焦才有意义。
      if (outcome.ran) return;
      const blocked = abortBlockReason(outcome.reason);
      if (blocked?.kind !== "action") return;
      const { focus, issue } = blocked.reason;
      focusField(focus);
      // superseded 已由写确认面报过「请重新确认」，不再叠第二条 toast。
      if (outcome.reason?.kind === "superseded") return;
      const attemptToast = spotSubmitAttemptToasts[issue.code];
      if (attemptToast !== null) toast.error(i18n._(attemptToast));
    });
  }
  return (
    <div className="text-body-lg flex min-h-full flex-col" data-testid="spot-order-form">
      <div className="flex flex-col gap-3 p-3">
        <SpotSideToggle />
        <SpotOrderTypeTabs />

        <div className="text-muted-foreground text-label flex items-center justify-between">
          <span className="underline underline-offset-2">
            <Trans>Available to Trade</Trans>
          </span>
          <span className="font-mono">{maskBalance(availableDisplay, maskBalances)}</span>
        </div>

        {orderType === "limit" && market && (
          <SpotPriceInput market={market} error={errorFor("price")} />
        )}
        {chaseMode && (
          <ChasePriceInfoRow price={chasePriceDisplay} testId="spot-chase-price-display" />
        )}

        {market && (
          <SpotSizeInput
            market={market}
            error={errorFor("size")}
            effectiveSize={selectedVerdict.footer.effectiveSize}
          />
        )}

        {orderType === "limit" && (
          <div className="flex">
            <TimeInForceSelect
              value={draft.tif}
              testId="spot-limit-tif"
              onChange={(value) => ticket.dispatch({ type: "setTimeInForce", timeInForce: value })}
            />
          </div>
        )}

        {scaleMode && market && (
          <SpotScaleFields
            market={market}
            startError={errorFor("scaleStartPrice")}
            endError={errorFor("scaleEndPrice")}
            ordersError={errorFor("scaleOrders")}
            skewError={errorFor("scaleSizeSkew")}
          />
        )}

        {twapMode && (
          <SpotTwapFields
            quoteLabel={market?.quoteDisplayName}
            triggerError={errorFor("twapTriggerPrice")}
            boundError={errorFor(side === "sell" ? "twapMinPrice" : "twapMaxPrice")}
          />
        )}

        {chaseMode && (
          <ChaseBoundaryInput
            controller={{ ...chaseBoundary, error: errorFor("chaseDistance") }}
            inputRef={chaseDistanceRef}
            boundaryPreview={
              market ? formatChaseBoundaryPreview(market, side, draft.chaseBoundaryPrice) : null
            }
          />
        )}

        {formErrors.map((error) => (
          <p key={error.code} role="alert" className="text-destructive text-label text-center">
            {error.message}
          </p>
        ))}

        {lockedSide !== undefined && (
          <OrderRecoveryActions
            testIdPrefix="spot-order"
            isRecovering={submission.isRecovering}
            disabled={submission.isSubmitting}
            onRecover={() => {
              submission.recover(lockedSide);
            }}
            onVerified={submission.placeOrder[lockedSide].unresolved.resolve}
          />
        )}

        {isWalletReady ? (
          <SubmitButton
            data-testid="submit-order"
            className="w-full"
            size="regular"
            disabled={selectedAction.disabled}
            loading={submission.isSubmitting}
            onClick={() => {
              void handleSubmit();
            }}
          >
            {buttonLabel === null ? <Trans>Place Order</Trans> : i18n._(buttonLabel)}
          </SubmitButton>
        ) : (
          <OnboardingGateCTA
            gate={gateKind ?? "Ready"}
            enableTrading={enableTrading}
            onPress={() => {
              void selectedAction.run();
            }}
          />
        )}
      </div>

      {market && (
        <div className="mt-auto">
          {scaleMode ? (
            <SpotScaleSummary
              feeRates={feeRates}
              market={market}
              ladder={selectedVerdict.footer.scaleLadder}
              orderValue={selectedVerdict.footer.orderValue}
            />
          ) : twapMode ? (
            <SpotTwapSummary
              feeRates={feeRates}
              market={market}
              schedule={selectedVerdict.footer.twapSchedule}
            />
          ) : (
            <SpotOrderFooter
              feeRates={feeRates}
              market={market}
              orderType={orderType}
              orderValue={selectedVerdict.footer.orderValue}
              slippage={selectedVerdict.footer.slippage}
            />
          )}
        </div>
      )}
      <SpotOrderConfirmDialog
        confirmation={submission.pending?.confirmation ?? null}
        state={submission.confirmState}
        onConfirm={() => {
          submission.confirm();
        }}
        onVerified={submission.markVerified}
        onOpenChange={(open) => {
          if (!open) submission.dismiss();
        }}
      />
    </div>
  );
}
