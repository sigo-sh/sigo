/**
 * PerpsOrderForm —— perps 下单面板（重建为 codex 全量形态）。
 *
 * 结构：交易模式行（全仓/逐仓 + 杠杆）→ 订单类型 tab → 可用余额 / 当前仓位 → 触发价/价格(中间价) →
 * 数量(basis+滑块) → 预估数量 → 只减仓 → TIF → TP/SL → 买入·卖出（即提交）→ footer。
 * 自洽组合 Account 门裁决(useTradingWriteIntent) + 签名(useTradingSigner) + 写路径(内核回执 → useOrderReceiptPresenter)；
 * 状态、双向裁决与提交统一走 `useOrderTicket()` controller。
 *
 * 可提交：limit / market / trigger / attached TP/SL / scale / TWAP / Trailing Stop，统一走
 * application 提交模块。
 * Trailing Stop：回撤（`%` / `USDC` 双档）+ 可选激活价 + Reduce Only，经 HL 原生 `trailingStop`
 * action 提交（服务端持有并追踪水位线，无 cloid / 无 builder）；⚠️ 签名活路径需 testnet QA。
 * TWAP：运行时长 + Randomize + SCHEDULE 摘要 + 写路径全实现，经 `twapOrder` 提交（无 cloid/builder，
 * 市价滑点执行）；⚠️ 签名活路径需 testnet QA 跑通方可上生产。
 * TP/SL：随入场单以 normalTpsl grouping 一次 bulk placement，parent/legs 各有稳定 cloid。
 * TP/SL 段与「只减仓」**不互相隐藏**（对齐 HL 官方下单区：两者恒可见、勾一个自动取消另一个）；
 * 互斥本身是草稿不变量，住 `@sigla/perps` 下单票 reducer，本壳不重复实现。
 *
 * 装配壳（ADR-0049 issue 06）：消费 `@sigla/perps`（`.` headless 门）的草稿 store / 评估编排 /
 * 各类型派生 + 壳级 `useOrderReceiptPresenter` 呈现回执；JSX 留壳。
 */
import type { JSX } from "react";
import { msg } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { useStore } from "zustand";

import { useAccountMode, useEnableTrading, useMasterAddress } from "@sigla/account";
import { abortBlockReason, isTransferToPerpsCtaVisible } from "@sigla/account/shell";
import {
  useAccountSummary,
  useOrderTicketSelection,
  usePlaceOrderAction,
  type OrderDraftIssue,
  type OrderDraftIssueField,
  type OrderSide,
  type PerpsPlaceOrderAction,
  type PerpsPlaceOrderConfirmPayload,
  type PerpsSideVerdict,
} from "@sigla/perps";
import { ACTIVE_MARKET_DATA_DEMAND, formatCapacityQuote, safeBN } from "@sigla/shared-kernel";
import {
  useConfirmBeforeOrder,
  useOrderEntryMode,
  type OrderEntryMode,
} from "@sigla/trade-settings";
import { resolveChaseBoundary } from "@sigla/trading-kernel";
import { orderSubmittedMessage } from "@sigla/trading-kernel/headless";
import { BuyButton, SellButton } from "@sigla/uikit/ui/buy-sell-button";
import { Checkbox } from "@sigla/uikit/ui/checkbox";
import { toast } from "@sigla/uikit/ui/sonner";
import { BuySellToggle } from "@sigla/widgets";

import { OnboardingGateCTA } from "@/account";
import {
  ChaseBoundaryInput,
  formatChaseBoundaryPreview,
} from "@/account/components/account-activity/chase/ChaseBoundaryInput";
import { useOrderReceiptPresenter } from "@/account/components/account-activity/useOrderReceiptPresenter";
import { useConfirmationWriteSurface } from "@/account/components/account-activity/useWriteSurfaceLifecycle";
import { useOpenInternalTransfer } from "@/platform/shell/fundingDialogStore";

import { OrderConfirmDialog } from "../OrderConfirmDialog";
import { useOrderFieldFocus, useOrderFieldFocusRef } from "../orderFieldFocus";
import { OrderFieldFocusProvider } from "../OrderFieldFocusProvider";
import { OrderRecoveryActions } from "../OrderRecoveryActions";
import {
  useOptionalPerpsOrderTicketContext,
  type PerpsOrderTicketContextValue,
} from "../PerpsOrderTicketContext";
import { ConditionalTriggerPriceField } from "./ConditionalTriggerPriceField";
import { ChasePriceDisplay } from "./order/ChasePriceDisplay";
import { NetPositionPreview } from "./order/NetPositionPreview";
import { OptionsRow } from "./order/OptionsRow";
import { OrderAccountLines } from "./order/OrderAccountLines";
import { OrderBasisInput } from "./order/OrderBasisInput";
import { OrderFooter } from "./order/OrderFooter";
import { OrderTypeTabs } from "./order/OrderTypeTabs";
import { PriceInput } from "./order/PriceInput";
import { ScaleLadderSummary } from "./order/ScaleLadderSummary";
import { ScaleRangeInput } from "./order/ScaleRangeInput";
import { TpslSection } from "./order/TpslSection";
import { TradingModeRow } from "./order/TradingModeRow";
import { TrailingActivationPriceField } from "./order/TrailingActivationPriceField";
import {
  TrailingRetracementHint,
  TrailingRetracementInput,
} from "./order/TrailingRetracementInput";
import { TransferToPerpsCta } from "./order/TransferToPerpsCta";
import { PerpsTwapRunningTime } from "./order/twap/PerpsTwapRunningTime";
import { PerpsTwapSummary } from "./order/twap/PerpsTwapSummary";
import { TwapAdvancedSettings } from "./order/twap/TwapAdvancedSettings";
import {
  orderDraftIssueText,
  orderSubmitAttemptToasts,
  orderSubmitButtonLabels,
} from "./orderDraftIssueMessages";
import { PerpsOrderFormPending } from "./PerpsOrderFormPending";
import { ExceedsMaxPositionHint } from "./SizeLimitFeedback";

function OrderSubmitActions({
  mode,
  side,
  disabled,
  reasonLabel,
  sizeHint,
  onSubmit,
}: {
  readonly mode: OrderEntryMode;
  readonly side: OrderSide;
  readonly disabled: Readonly<Record<OrderSide, boolean>>;
  /** 主原因写在按钮上时的文案（`orderSubmitButtonLabels`）；null = 默认文案。 */
  readonly reasonLabel: Readonly<Record<OrderSide, string | null>>;
  /** 稿：单按钮第二行「≈ 预估 base 数量」，无量时为 null 不占行。 */
  readonly sizeHint: string | null;
  readonly onSubmit: (side: OrderSide) => void;
}): JSX.Element {
  if (mode === "dual-submit") {
    return (
      <div className="grid grid-cols-2 gap-2">
        <BuyButton
          type="button"
          size="large"
          data-testid="submit-buy"
          disabled={disabled.buy}
          onClick={() => {
            onSubmit("buy");
          }}
        >
          {reasonLabel.buy ?? <Trans>Buy / Long</Trans>}
        </BuyButton>
        <SellButton
          type="button"
          size="large"
          data-testid="submit-sell"
          disabled={disabled.sell}
          onClick={() => {
            onSubmit("sell");
          }}
        >
          {reasonLabel.sell ?? <Trans>Sell / Short</Trans>}
        </SellButton>
      </div>
    );
  }

  const SubmitButton = side === "buy" ? BuyButton : SellButton;
  const currentReasonLabel = reasonLabel[side];
  return (
    // jojo 稿 CTA 走 lg 默认 14 / 500。两行竖排（Place Order / ≈ 数量，第二行是现网功能）：
    // 22 + 1 + 16 收在 40px 内；无量时只剩一行、高度不变
    <SubmitButton
      type="button"
      size="large"
      data-testid="submit-order"
      data-side={side}
      disabled={disabled[side]}
      className="w-full flex-col gap-px"
      onClick={() => {
        onSubmit(side);
      }}
    >
      {currentReasonLabel !== null ? (
        currentReasonLabel
      ) : (
        <>
          <span>
            <Trans>Place Order</Trans>
          </span>
          {sizeHint !== null && (
            <span
              className="text-label leading-4 font-normal opacity-80"
              data-testid="submit-order-size-hint"
            >
              ≈ {sizeHint}
            </span>
          )}
        </>
      )}
    </SubmitButton>
  );
}

type FormVerdict = Pick<PerpsSideVerdict, "reason" | "feedback" | "formFeedback">;

export function PerpsOrderForm(): JSX.Element | null {
  // 下单票只在 market 解析后发布；未发布 = 合法过渡态，铺 disabled 卡而非抛（SIGLA-1087）。
  const context = useOptionalPerpsOrderTicketContext();
  if (context === null) return <PerpsOrderFormPending />;
  // 下架市场 HL 不再接受任何新订单：整块下单区清空（镜像官方），下架提示由交易页横幅给出。
  if (!context.market.isTradable) return null;
  return (
    <OrderFieldFocusProvider>
      <ReadyPerpsOrderForm context={context} />
    </OrderFieldFocusProvider>
  );
}

function ReadyPerpsOrderForm({
  context,
}: {
  readonly context: PerpsOrderTicketContextValue;
}): JSX.Element {
  const { i18n } = useLingui();
  const enableTrading = useEnableTrading();
  // market 取自下单票本身：与 ticket 同源同快照。另订活跃市场 store 会在路由过渡里与票的
  // 发布时序撕裂（store 已空、票还没撤），那一帧就是 SIGLA-1087 的整页错误边界。
  const { market, ticket, chaseBoundary } = context;
  const submissionPhase = useOrderTicketSelection(ticket, (view) => view.submissionPhase);
  const submission = useConfirmationWriteSurface<PerpsPlaceOrderConfirmPayload>(submissionPhase);
  const draft = useOrderTicketSelection(ticket, (view) => ({
    available: view.fields.available,
    bbo: view.fields.bbo,
    capabilities: view.fields.capabilities,
    position: view.fields.position,
    // 只取读态的状态位（原始对象每次投影都是新引用，会击穿浅比较）：区分「无仓」与「未读到」
    positionLoaded: view.fields.positionReadState.status === "loaded",
    reduceOnly: view.fields.reduceOnly,
    side: view.fields.side,
    slippageSize: view.fields.slippageSize,
    tab: view.fields.tab,
    twapRandomize: view.fields.twapRandomize,
  }));
  const { bbo: marketBbo } = draft;
  const confirmBeforeOrder = useConfirmBeforeOrder();
  // 回执由内核分类，壳只呈现（ADR-0187）；loading toast 读票据快照的提交相位，文案按订单类型。
  const presenter = useOrderReceiptPresenter({
    phase: submissionPhase,
    loading:
      draft.tab === "chase"
        ? i18n._(msg`Starting chase order…`)
        : orderSubmittedMessage(draft.tab, i18n),
  });
  const placeOrder: Readonly<Record<OrderSide, PerpsPlaceOrderAction>> = {
    buy: usePlaceOrderAction({
      ticket,
      side: "buy",
      confirmBeforeOrder,
      requestConfirmation: submission.requestConfirmation,
    }),
    sell: usePlaceOrderAction({
      ticket,
      side: "sell",
      confirmBeforeOrder,
      requestConfirmation: submission.requestConfirmation,
    }),
  };
  // verify 态（ADR-0204 修订）：票据写目标结果不明时提交锁死，解除只走显式重查（按原 cloid 回读，
  // 得出结论即走受理收尾）或「我已核实」——内核不再后台静默解锁。先提示当前方向那侧。
  const isRecovering = useStore(ticket.runtime.recoveryStatus, (state) => state.isPending);
  const otherSide: OrderSide = draft.side === "buy" ? "sell" : "buy";
  const lockedSide = placeOrder[draft.side].unresolved.isUnresolved
    ? draft.side
    : placeOrder[otherSide].unresolved.isUnresolved
      ? otherSide
      : undefined;
  const { tab, reduceOnly, twapRandomize } = draft;
  const orderEntryMode = useOrderEntryMode();
  const focusField = useOrderFieldFocus();
  const chaseDistanceRef = useOrderFieldFocusRef("chaseDistance");

  const showPrice = draft.capabilities.needsLimitPrice;
  const showTrigger = draft.capabilities.needsTriggerPrice;
  const twapMode = draft.capabilities.isTwap;
  const scaleMode = draft.capabilities.isScale;
  const trailingMode = draft.capabilities.isTrailingStop;
  const chaseMode = tab === "chase";
  // 独立条件单：无 TIF 轴（HL trigger 结构体无 tif，D6）、无 attached TP/SL（条件单是分开的
  // 第三条路径，D9）——故 OptionsRow / TpslSection 对 trigger tab 不渲染（对齐 HL 表单）。
  const isTriggerTab = draft.capabilities.trigger !== null;
  // 门态只从成品动作的 reason 读（壳取不到 canAttempt / canSubmit，ADR-0108 决策 3）。
  const gateKind = placeOrder.buy.reason?.kind === "gate" ? placeOrder.buy.reason.gate : null;
  // Manual 账户 perps 余额为 0 时，下单区主 CTA 换成 Transfer to Perps（SIGLA-1282，判据见
  // `isTransferToPerpsCtaVisible`）。只在门已放行（gateKind===null，等价官方 ConnectWallet /
  // needs-deposit 骨架已让位）时才算，避免和 onboarding 门抢位置。
  const masterAddress = useMasterAddress();
  const accountMode = useAccountMode(masterAddress, ACTIVE_MARKET_DATA_DEMAND).data;
  const accountValue = useAccountSummary(masterAddress, ACTIVE_MARKET_DATA_DEMAND).data
    ?.accountValue;
  const openInternalTransfer = useOpenInternalTransfer();
  const transferToPerpsCtaVisible = isTransferToPerpsCtaVisible(
    accountMode,
    accountValue?.isZero() === true,
  );
  const showTransferToPerps =
    gateKind === null && accountValue !== undefined && transferToPerpsCtaVisible;

  const chaseBoundaryResult = resolveChaseBoundary({
    market,
    side: draft.side,
    bbo: marketBbo,
    enabled: chaseBoundary.enabled,
    unit: chaseBoundary.unit,
    value: chaseBoundary.value,
  });
  const buyAssessment = useOrderTicketSelection(ticket, (view) => ({
    reason: view.buy.reason,
    feedback: view.buy.feedback,
    formFeedback: view.buy.formFeedback,
  }));
  const sellAssessment = useOrderTicketSelection(ticket, (view) => ({
    reason: view.sell.reason,
    feedback: view.sell.feedback,
    formFeedback: view.sell.formFeedback,
  }));
  const assessment = draft.side === "buy" ? buyAssessment : sellAssessment;
  // 字段反馈已经过内核的提交尝试门控（空必填尝试前不亮），壳只译文案。
  const issueText = (issue: OrderDraftIssue | undefined): string | undefined =>
    issue === undefined ? undefined : orderDraftIssueText(issue, i18n);
  const errorForField = (
    field: OrderDraftIssueField,
    source: FormVerdict = assessment,
  ): string | undefined => issueText(source.feedback.get(field));
  const buttonLabelFor = (verdict: FormVerdict): string | null => {
    const label = verdict.reason === null ? null : orderSubmitButtonLabels[verdict.reason.code];
    return label === null ? null : i18n._(label);
  };
  const sizeIssue = assessment.feedback.get("size");
  // 同一条问题已由补救提示或按钮文案呈现时，不在数量框下重复。按 code 比而非引用：
  // 实时页面上 reason 与 feedback 的 issue 不保证同一对象（SIGLA-1091 testnet 实测引用比较漏判）。
  const sizeError =
    sizeIssue === undefined ||
    sizeIssue.remedy !== undefined ||
    (sizeIssue.code === assessment.reason?.code && buttonLabelFor(assessment) !== null)
      ? undefined
      : issueText(sizeIssue);
  const priceError = errorForField("price");
  const triggerError = errorForField("triggerPrice");
  const twapTriggerError = errorForField("twapTriggerPrice");
  const twapMaxError = errorForField("twapMaxPrice", buyAssessment);
  const twapMinError = errorForField("twapMinPrice", sellAssessment);
  const chaseDistanceError = errorForField("chaseDistance");
  const trailingRetracementError = errorForField("trailingRetracement");
  const trailingActivationPriceError = errorForField("trailingActivationPrice");
  const scaleRangeError = errorForField("scaleStartPrice") ?? errorForField("scaleEndPrice");
  const formErrors = assessment.formFeedback.map((issue) => ({
    code: issue.code,
    message: orderDraftIssueText(issue, i18n),
  }));

  const slippageSizeAsset = draft.slippageSize;
  // 稿：按钮第二行「≈ 预估 base 数量」——取 slippageSize（限价空价 / 市价按标记价折算，与 footer 同口径），
  // 有量才印。
  const submitSizeHint = safeBN(slippageSizeAsset).gt(0)
    ? `${market.formatSizeFormatted(slippageSizeAsset)} ${market.coin}`
    : null;
  // 可直达补救（超当前杠杆档位上限 → 调杠杆）由内核随问题发布，壳不按 code 推断（当前方向）。
  const adjustLeverageRemedy = sizeIssue?.remedy === "adjustLeverage";

  // HL 逐侧容量仍各自保留；单按钮已有唯一当前方向，只投影该侧给用户。
  const available =
    draft.available.buy !== undefined && draft.available.sell !== undefined
      ? orderEntryMode === "single-submit"
        ? `${formatCapacityQuote(draft.available[draft.side] ?? 0)} USDC`
        : `${formatCapacityQuote(draft.available.buy)} / ${formatCapacityQuote(draft.available.sell)} USDC`
      : "--";
  const currentPosition = draft.position;

  // 点击 = 跑成品动作；门 / 确认 / in-flight 都在 run() 里，壳只按结果决定展示（ADR-0108 决策 1）。
  const submit = (side: OrderSide): void => {
    const action = placeOrder[side];
    // confirm 关闭时也可能落 unknown → 复用同一个弹窗展示内核随结果带回的本次尝试载荷。
    void submission
      .run(action, { present: presenter.present, attemptedPayloadOf: (result) => result.attempt })
      .then((outcome) => {
        if (outcome.ran) return;
        // 动作侧被拦 = 一次提交尝试：内核已置尝试位亮出逐格原因，这里按它给的字段聚焦；
        // 官方点击即 toast 拦截的原因（ALO 穿价，SIGLA-1073）再补一条 error toast。
        // 确认后被裁决拦下（superseded.cause）同样聚焦：写确认面已先关窗，聚焦才有意义。
        const blocked = abortBlockReason(outcome.reason);
        if (blocked?.kind !== "action") return;
        const { focus, issue } = blocked.reason;
        focusField(focus);
        // superseded 已由写确认面报过「请重新确认」，不再叠第二条 toast。
        if (outcome.reason?.kind === "superseded") return;
        const attemptToast = orderSubmitAttemptToasts[issue.code];
        if (attemptToast !== null) toast.error(i18n._(attemptToast));
      });
  };
  const showReduceOnly = draft.tab === "limit" || draft.tab === "market";
  const showTif = (showPrice && !isTriggerTab) || scaleMode;
  const reduceOnlyOption = (
    <label className="text-muted-foreground text-label flex cursor-pointer items-center gap-2">
      <Checkbox
        data-testid="reduce-only-checkbox"
        checked={reduceOnly}
        onCheckedChange={(c) => {
          ticket.dispatch({ type: "toggleReduceOnly", enabled: c === true });
        }}
      />
      <span>
        <Trans>Reduce Only</Trans>
      </span>
    </label>
  );

  return (
    <div className="text-label flex flex-col gap-3 leading-4" data-testid="create-order-panel">
      <TradingModeRow market={market} />

      {/* 方向是第一决策，放在订单类型之前；订单类型 tabs 紧挨它控制的字段（设计稿 pc/order-form.jsx） */}
      {orderEntryMode === "single-submit" && (
        <div data-testid="order-side-selector">
          <BuySellToggle
            side={draft.side}
            onSideChange={(side) => {
              ticket.dispatch({ type: "chooseSide", side });
            }}
            buyLabel={<Trans>Long</Trans>}
            sellLabel={<Trans>Short</Trans>}
          />
        </div>
      )}

      <OrderTypeTabs />

      <OrderAccountLines
        market={market}
        available={available}
        position={currentPosition}
        positionLoaded={draft.positionLoaded}
      />

      {showTrigger && <ConditionalTriggerPriceField error={triggerError} />}

      {showPrice && <PriceInput market={market} error={priceError} />}

      {chaseMode && <ChasePriceDisplay market={market} />}

      {trailingMode && <TrailingRetracementInput error={trailingRetracementError} />}

      <OrderBasisInput market={market} error={sizeError} />

      {trailingMode && (
        <>
          <TrailingActivationPriceField error={trailingActivationPriceError} />
          <TrailingRetracementHint />
        </>
      )}

      {twapMode && <PerpsTwapRunningTime />}

      {scaleMode && (
        <ScaleRangeInput
          rangeError={scaleRangeError}
          ordersError={errorForField("scaleOrders")}
          skewError={errorForField("scaleSizeSkew")}
        />
      )}

      {/* 稿：Reduce Only 靠左、TIF 下拉靠右，同一行（OptionsRow 自带 ml-auto） */}
      {(showReduceOnly || showTif) && (
        <div className="flex items-center gap-3">
          {showReduceOnly && reduceOnlyOption}
          {showTif && <OptionsRow />}
        </div>
      )}

      {!twapMode && !scaleMode && !chaseMode && !trailingMode && !isTriggerTab && (
        <TpslSection
          tpError={errorForField("attachedTp") ?? errorForField("attachedTpsl")}
          slError={errorForField("attachedSl")}
        />
      )}

      {twapMode && (
        <label className="text-muted-foreground text-label flex cursor-pointer items-center gap-2">
          <Checkbox
            data-testid="twap-randomize-checkbox"
            checked={twapRandomize}
            onCheckedChange={(c) => {
              ticket.dispatch({
                type: "editTwapSchedule",
                patch: { twapRandomize: c === true },
              });
            }}
          />
          <span>
            <Trans>Randomize</Trans>
          </span>
        </label>
      )}

      {draft.tab !== "limit" && draft.tab !== "market" && reduceOnlyOption}

      {twapMode && (
        <TwapAdvancedSettings
          entryMode={orderEntryMode}
          side={draft.side}
          triggerError={twapTriggerError}
          maxError={twapMaxError}
          minError={twapMinError}
        />
      )}

      {chaseMode && (
        <ChaseBoundaryInput
          controller={{ ...chaseBoundary, error: chaseDistanceError }}
          inputRef={chaseDistanceRef}
          boundaryPreview={formatChaseBoundaryPreview(
            market,
            draft.side,
            chaseBoundaryResult.boundaryPrice,
          )}
        />
      )}

      {adjustLeverageRemedy && <ExceedsMaxPositionHint market={market} />}

      {formErrors.map((error) => (
        <p key={error.code} role="alert" className="text-destructive text-label text-center">
          {error.message}
        </p>
      ))}

      {lockedSide !== undefined && (
        <OrderRecoveryActions
          testIdPrefix="perps-order"
          isRecovering={isRecovering}
          disabled={submissionPhase !== null}
          onRecover={() => {
            if (isRecovering) return;
            // 🔴 只回读原 cloid，永不重发；`withheld` = 无可重查，什么都不呈现。
            void ticket.runtime.recoverUnknownOrder(lockedSide).then((outcome) => {
              if (outcome.status !== "withheld") presenter.present(outcome);
            });
          }}
          onVerified={placeOrder[lockedSide].unresolved.resolve}
        />
      )}

      {/* 提交区吸底（SIGLA-1128）：紧凑 drawer 里长表单不把 CTA 挤出首屏；无条件 sticky，非滚动容器下为 no-op（ADR-0021 禁 variant 分支）。 */}
      <div className="bg-card sticky bottom-0 z-10 py-1">
        {showTransferToPerps ? (
          <TransferToPerpsCta
            onPress={() => {
              openInternalTransfer("spot-to-perps");
            }}
          />
        ) : gateKind === null ? (
          <OrderSubmitActions
            mode={orderEntryMode}
            side={draft.side}
            disabled={{ buy: placeOrder.buy.disabled, sell: placeOrder.sell.disabled }}
            reasonLabel={{
              buy: buttonLabelFor(buyAssessment),
              sell: buttonLabelFor(sellAssessment),
            }}
            sizeHint={submitSizeHint}
            onSubmit={submit}
          />
        ) : (
          <OnboardingGateCTA
            gate={gateKind}
            enableTrading={enableTrading}
            onPress={() => {
              void placeOrder[draft.side].run();
            }}
          />
        )}
      </div>

      <NetPositionPreview market={market} />

      {twapMode ? (
        <PerpsTwapSummary market={market} />
      ) : scaleMode ? (
        <ScaleLadderSummary market={market} />
      ) : (
        <OrderFooter market={market} />
      )}

      <OrderConfirmDialog
        confirmation={submission.pending?.confirmation ?? null}
        market={market}
        liquidationPrice={submission.pending?.verdict.footer.liquidationPrice}
        ticket={submission.pending}
        state={submission.state}
        onConfirm={submission.confirm}
        onVerified={submission.markVerified}
        onOpenChange={(open) => {
          if (open) return;
          submission.dismiss();
        }}
      />
    </div>
  );
}
