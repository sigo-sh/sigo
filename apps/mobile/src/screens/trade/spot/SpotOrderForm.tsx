// 现货下单卡（SIGLA-594 / ADR-0117）—— **形态基准是 mobile 设计稿**，不再是 web 现货页。
//
// 现货 = perps 骨架**减去**内核不支持的能力块：无 pills 行 / 无 funding / 无 Liq. Price /
// 无数量 Margin 档 / 无 Reduce only / 无随单 TP·SL / 无 Current Position。这些是**缺席**，
// 不是留空或置灰（ADR-0117）。
//
// 提交形态同吃 `orderEntryMode`（SIGLA-485 的共享偏好）：
//   `dual-submit`   → 底部双按钮 `Buy` / `Sell`（不带 Long/Short——现货没有方向仓位）
//   `single-submit` → 顶部切换器 + 单颗 `Place Order`
// ⚠️ 这推翻 SIGLA-523「现货恒切换器 + 单颗」——那条结论的前提是「形态基准 = web 现货」，
// 前提被 ADR-0117 换掉了，不是它当时判错。方向切换器两种模式都在：`Best` 键按 side 改绑，
// 没有切 side 的入口这颗键就废了。
import type { ReactNode } from "react";
import { Text, View, type LayoutChangeEvent } from "react-native";
import { Trans, useLingui } from "@lingui/react/macro";
import { useStore } from "zustand";

import { abortBlockReason } from "@sigla/account/shell";
import {
  useSpotOrderTicketSelection,
  useSpotPlaceOrderAction,
  type SpotMarket,
  type SpotPlaceOrderAction,
  type SpotPlaceOrderConfirmPayload,
} from "@sigla/spot";
import { formatSpotOrderFeedback } from "@sigla/spot/shell";
import { useConfirmBeforeOrder, useOrderEntryMode } from "@sigla/trade-settings";

import { Button, Sheet, SideToggle, useSheet } from "../../../ui";
import { useOrderFormFocus } from "../orderFormFocus";
import { OrderFormFocusProvider } from "../OrderFormFocusProvider";
import { orderSubmitSubtitle } from "../orderSubmitSubtitle";
import { useOrderTypeLabels } from "../orderTypeLabels";
import { OrderTypeTrigger } from "../OrderTypeTrigger";
import { useSizeFieldDisplay } from "../sizeFieldDisplay";
import {
  useSpotOrderTicketContext,
  useSpotOrderTicketInteractionIdentity,
} from "../spotOrderTicketContext";
import { TicketChaseExecutionRow, TicketTifRow } from "../TicketTifRow";
import { TIF_LABEL } from "../tifPresentation";
import { useCancelSheetOnIdentityChange } from "../useCancelSheetOnIdentityChange";
import { useOrderConfirmationSheet } from "../useOrderConfirmationSheet";
import { useWriteReceiptPresenter } from "../useWriteReceiptPresenter";
import { WriteResultRow } from "../WriteResultRow";
import { WriteVerifyNotice } from "../WriteVerifyNotice";
import { SpotOrderAccount } from "./SpotOrderAccount";
import { SpotOrderConfirmSheet } from "./SpotOrderConfirmSheet";
import { SpotOrderDetails } from "./SpotOrderDetails";
import { SpotOrderInputs } from "./SpotOrderInputs";
import {
  spotOrderBlockReasonText,
  spotSubmitAttemptText,
  spotSubmitButtonLabel,
} from "./spotOrderStatusText";
import { SpotOrderSummary } from "./SpotOrderSummary";
import { SpotOrderTypeSheet } from "./SpotOrderTypeSheet";
import { SpotTifSheet } from "./SpotTifSheet";

export function SpotOrderForm({
  market,
  onLayout,
}: {
  readonly market: SpotMarket;
  /** 上区两列拿本卡片的高度当盘口档数的权威（SIGLA-591）；卡片自身不读它。 */
  readonly onLayout?: (event: LayoutChangeEvent) => void;
}) {
  return (
    <OrderFormFocusProvider>
      <SpotOrderFormContent market={market} onLayout={onLayout}>
        <SpotOrderInputs market={market} />
        <SpotOrderAccount market={market} />
        <SpotOrderDetails market={market} />
      </SpotOrderFormContent>
    </OrderFormFocusProvider>
  );
}

function SpotOrderFormContent({
  market,
  children,
  onLayout,
}: {
  readonly market: SpotMarket;
  readonly children: ReactNode;
  readonly onLayout?: (event: LayoutChangeEvent) => void;
}) {
  const { i18n } = useLingui();
  const ticket = useSpotOrderTicketContext();
  const orderTypeLabels = useOrderTypeLabels();
  // 订单类型 / TIF 选择 sheet 由本表单自持（ADR-0233）：body 在票据子树里，选中生效后经 `confirm` 关闭，
  // 取消（下拉 / 遮罩 / ✕）不改值；票据身份（账户 × 市场）一变即收起。
  const orderTypeSheet = useSheet();
  const tifSheet = useSheet();
  const interactionIdentity = useSpotOrderTicketInteractionIdentity();
  useCancelSheetOnIdentityChange(orderTypeSheet, interactionIdentity);
  useCancelSheetOnIdentityChange(tifSheet, interactionIdentity);
  // 「下单前确认」共享偏好（SIGLA-500）——与 perps 下单面、web 同一个值；关掉后直接提交，不开确认 sheet。
  const confirmBeforeOrder = useConfirmBeforeOrder();
  const entryMode = useOrderEntryMode();
  // 回执由内核分类，壳只呈现（ADR-0187）：表单内结果行 + 触觉同批（等确认 sheet 退出）+ 授权类 effect。
  const submission = useWriteReceiptPresenter({ surface: "inline" });
  // 下单确认 sheet 归本表单（ADR-0233）：确认恰好结算一次，run() 落地后才收起（同永续）。
  const { requestConfirmation, runWithConfirmation, confirmSheet } =
    useOrderConfirmationSheet<SpotPlaceOrderConfirmPayload>({ interactionIdentity });
  const actions: Readonly<Record<"buy" | "sell", SpotPlaceOrderAction>> = {
    buy: useSpotPlaceOrderAction({
      ticket,
      side: "buy",
      confirmBeforeOrder,
      requestConfirmation,
    }),
    sell: useSpotPlaceOrderAction({
      ticket,
      side: "sell",
      confirmBeforeOrder,
      requestConfirmation,
    }),
  };
  const focusApi = useOrderFormFocus();
  const fields = useSpotOrderTicketSelection(ticket, ({ fields }) => ({
    side: fields.side,
    orderType: fields.orderType,
    // Scale 的 TIF 是独立字段（内核单一事实源），切类型不污染普通 Limit。
    tif: fields.orderType === "scale" ? fields.scaleTif : fields.tif,
    orderBasis: fields.orderBasis,
    size: fields.size,
  }));
  const side = fields.side;
  // 按钮副标：恒印数量框没在用的那个计价（判定归 `orderSubmitSubtitle`，与永续共用一份）。
  // 计价币读 market——现货 quote 不恒是 USDC（mainnet 有 USDH / USDT0 / USDE 的 pair）。
  // Size 框正印着百分比（SIGLA-819 照 SIGLA-818 对齐）：此时副标恒印 base 数量。
  const showsSizeRatio = useSizeFieldDisplay().display.kind === "ratio";
  const orderValue = {
    buy: useSpotOrderTicketSelection(ticket, (snapshot) => snapshot.buy.footer.orderValue),
    sell: useSpotOrderTicketSelection(ticket, (snapshot) => snapshot.sell.footer.orderValue),
  };
  // 余额不足写在该侧按钮上（SIGLA-1092）；只换文案不置灰，点击照跑提交尝试。
  const submitLabelOverride = (orderSide: "buy" | "sell"): string | null => {
    const reason = actions[orderSide].reason;
    return reason?.kind === "action" ? spotSubmitButtonLabel(reason.reason.issue.code, i18n) : null;
  };
  // 置灰只读成品写动作的 `disabled`：哪些原因可尝试归内核（ADR-0107 Addendum B3）。
  const clickDisabled = {
    buy: actions.buy.disabled,
    sell: actions.sell.disabled,
  };
  const subtitleFor = (orderSide: "buy" | "sell") =>
    clickDisabled[orderSide]
      ? null
      : orderSubmitSubtitle({
          orderBasis: fields.orderBasis,
          showsSizeRatio,
          size: fields.size,
          orderValue: orderValue[orderSide].kind === "value" ? orderValue[orderSide].value : null,
          formatSize: (value) => market.formatSizeFormatted(value),
          base: market.baseDisplayName,
          quote: market.quoteDisplayName,
        });
  const selectedAction = actions[side];
  // 🔴 `isPending` 覆盖「按下 → 确认页 → 真提交」整段，单看它会在确认页还开着时就印「提交中…」，
  // 把「还没决定」说成「已经发出去了」。`submissionPhase` 才分得开：acquire 之后恒 null，
  // 真走签名 / 上链那一刻才变 confirming（`SpotOrderTicketRuntime.executeVars`）。
  const submissionPhase = useSpotOrderTicketSelection(
    ticket,
    (snapshot) => snapshot.submissionPhase,
  );
  const pendingLabel = (isPending: boolean, idle: ReactNode): ReactNode =>
    !isPending ? (
      idle
    ) : submissionPhase === null ? (
      <Trans>Awaiting confirmation…</Trans>
    ) : (
      <Trans>Submitting…</Trans>
    );
  const statusText =
    selectedAction.reason?.kind === "gate" &&
    selectedAction.reason.gate !== "NeedsEnableTrading" &&
    selectedAction.reason.gate !== "NotReady"
      ? spotOrderBlockReasonText(selectedAction.reason, i18n)
      : null;
  // 买卖同门，取任一侧的门层 reason 即可。
  const gateReason = actions.buy.reason?.kind === "gate" ? actions.buy.reason.gate : null;
  // verify 态：该侧写目标仍锁着（内核未决写尝试，关了再开照样在）；「关闭」只收提示、不解锁。
  // 两侧各自一把锁：先提示当前草稿那侧，「我已核实」只解除提示所指的那一侧。
  const isRecovering = useStore(ticket.runtime.recoveryStatus, (state) => state.isPending);
  const otherSide = side === "buy" ? "sell" : "buy";
  const lockedSide = actions[side].unresolved.isUnresolved
    ? side
    : actions[otherSide].unresolved.isUnresolved
      ? otherSide
      : undefined;
  // TIF 只对「挂在簿上」的两类有意义：普通限价与 Scale。Chase 每条腿都是新的 ALO，同一位置
  // 印不可点的执行陈述（稿 L577）；市价 / TWAP 没有可选的 TIF，整行缺席。
  const showTif = fields.orderType === "limit" || fields.orderType === "scale";

  // 点击即跑成品动作：不可提交的草稿也照跑——内核置尝试位亮出逐格原因，并给出该聚焦的字段
  // （ADR-0107 Addendum B2）；壳只 toast 主原因 + 聚焦。
  const runSide = (orderSide: "buy" | "sell") => {
    void runWithConfirmation(
      () => {
        submission.clear();
        return actions[orderSide].run();
      },
      (outcome) => {
        if (outcome.ran) {
          submission.present(outcome.result, formatSpotOrderFeedback(outcome.result, i18n));
          return;
        }
        const blocked = abortBlockReason(outcome.reason);
        // 门挡下 / 确认后作废 / 被未决写尝试挡下：同一张穷尽文案表（ADR-0204 决策 4）。
        const notified = submission.presentBlocked(outcome.reason, actions[orderSide].unresolved);
        if (blocked?.kind !== "action") return;
        const attempt = blocked.reason;
        // 作废与未决尝试已出提示；其余动作臂 = 一次提交尝试，toast 主原因（内核已置尝试位亮逐格原因）。
        if (!notified) submission.presentIssue(spotSubmitAttemptText(attempt.issue, i18n));
        if (attempt.focus !== "form") focusApi?.focus(attempt.focus);
      },
    );
  };

  return (
    <View testID="spot-order-form" className="flex-1 gap-2.5" onLayout={onLayout}>
      <OrderTypeTrigger
        testID="spot-order-type-trigger"
        label={orderTypeLabels[fields.orderType]}
        onPress={() => void orderTypeSheet.present()}
      />

      {/* 方向只改未提交草稿（dispatch chooseSide）——不开确认 sheet、不签名、不提交。 */}
      <SideToggle
        testID="spot-order-side-selector"
        side={side}
        disabled={selectedAction.isPending}
        onChange={(next) => ticket.dispatch({ type: "chooseSide", side: next })}
        buyTestID="spot-order-side-buy"
        sellTestID="spot-order-side-sell"
        buyLabel={<Trans>Buy</Trans>}
        sellLabel={<Trans>Sell</Trans>}
      />

      {children}

      {showTif && (
        <TicketTifRow
          testID="spot-order-time-in-force"
          label={TIF_LABEL[fields.tif]}
          onPress={() => void tifSheet.present()}
        />
      )}
      {fields.orderType === "chase" && (
        <TicketChaseExecutionRow testID="spot-order-chase-execution" />
      )}

      {statusText !== null && (
        <Text
          testID="spot-order-gate-status"
          accessibilityRole="alert"
          className="font-normal text-caption text-muted-foreground"
        >
          {statusText}
        </Text>
      )}
      <WriteResultRow notice={submission.notice} testIDPrefix="spot-order-result" />
      {!submission.verifyDismissed && lockedSide !== undefined && (
        <WriteVerifyNotice
          testID="spot-order-verify"
          // 🔴 未知结果只引导核实（`recoverUnknownOrder` 只回读原 cloid），永不重发；得出结论即走受理
          // 收尾（清草稿）解锁——内核不再后台静默解锁（ADR-0204 修订）。
          onRecover={() => {
            if (ticket.runtime.recoveryStatus.getState().isPending) return;
            submission.clear();
            void ticket.runtime.recoverUnknownOrder(lockedSide).then((outcome) => {
              if (outcome.status === "withheld") return;
              submission.present(outcome, formatSpotOrderFeedback(outcome, i18n));
            });
          }}
          isRecovering={isRecovering}
          onClose={submission.dismissVerify}
          onVerified={() => {
            actions[lockedSide].unresolved.resolve();
            submission.dismissVerify();
          }}
        />
      )}

      {/* 摘要 → 提交；Available 已上移到 Size 输入下方（`SpotOrderAccount`，稿 L533）。 */}
      <SpotOrderSummary market={market} />
      <View className="gap-2.5">
        {gateReason === "NotReady" || gateReason === "NeedsEnableTrading" ? (
          // 差身份 / 差授权：提交入口 morph 成单颗 CTA——点了才走连签，不让用户点买卖却签不了。
          <Button
            testID="spot-order-gate-action"
            variant="primary"
            size="large"
            full
            onPress={() => runSide(side)}
          >
            {gateReason === "NotReady" ? (
              <Trans>Sign in to trade</Trans>
            ) : (
              <Trans>Enable trading</Trans>
            )}
          </Button>
        ) : entryMode === "single-submit" ? (
          // 单颗提交：方向已由 SideToggle 定在草稿上，`disabled` / `reason` 仍全读该侧成品写动作。
          <Button
            testID="spot-order-submit"
            variant={side === "buy" ? "buy" : "sell"}
            size="large"
            full
            disabled={clickDisabled[side]}
            sub={subtitleFor(side)}
            onPress={() => runSide(side)}
          >
            {pendingLabel(
              selectedAction.isPending,
              submitLabelOverride(side) ?? <Trans>Place Order</Trans>,
            )}
          </Button>
        ) : (
          <>
            <Button
              testID="spot-order-submit-buy"
              variant="buy"
              size="large"
              full
              disabled={clickDisabled.buy}
              sub={subtitleFor("buy")}
              onPress={() => runSide("buy")}
            >
              {pendingLabel(
                actions.buy.isPending,
                submitLabelOverride("buy") ?? <Trans>Buy</Trans>,
              )}
            </Button>
            <Button
              testID="spot-order-submit-sell"
              variant="sell"
              size="large"
              full
              disabled={clickDisabled.sell}
              sub={subtitleFor("sell")}
              onPress={() => runSide("sell")}
            >
              {pendingLabel(
                actions.sell.isPending,
                submitLabelOverride("sell") ?? <Trans>Sell</Trans>,
              )}
            </Button>
          </>
        )}
      </View>

      {/* 本表单自持的 sheet：选择类选中生效后各自经 `confirm` 关闭；下单确认见 `useOrderConfirmationSheet`。 */}
      <Sheet controller={orderTypeSheet} testID="spot-order-type-native-sheet">
        <SpotOrderTypeSheet ticket={ticket} onDone={orderTypeSheet.confirm} />
      </Sheet>
      <Sheet controller={tifSheet} testID="spot-order-time-in-force-native-sheet">
        <SpotTifSheet ticket={ticket} onDone={tifSheet.confirm} />
      </Sheet>
      <SpotOrderConfirmSheet sheet={confirmSheet} />
    </View>
  );
}
