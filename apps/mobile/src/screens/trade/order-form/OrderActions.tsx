// 下单动作（issue 05 + issue 02 门 morph + SIGLA-485 入口模式）—— maxMargin 行 + 提交入口。
// 按钮态**只**读 perps 成品写动作的 `disabled` / `reason`（ADR-0108 决策 3）：门与逐侧裁决怎么组合
// 归 action，本组件拿不到 canAttempt / canSubmit，因此写不出第二套判据。
//
// **提交尝试（ADR-0107 Addendum B2）**：不可提交的草稿点下去照样跑 `run()`——裁决在确认 sheet
// 之前就拦下，返回本次尝试「该聚焦哪格 + 主原因」：聚焦（弹键盘）+ toast 原因。聚焦哪格、
// 哪些原因置灰按钮都归内核；真正 disabled 只留给点了也不会有下文的门态与行情未就绪 / tab 不支持。
//
// **下单入口模式（SIGLA-485，共享 `@sigla/trade-settings`）**：
//   `dual-submit` = 两颗直接提交的 Buy / Long·Sell / Short，各自跑**自己那侧**的 action；
//   `single-submit` = 方向由上方 SideToggle 先选好（只改草稿），这里只剩一颗 Place Order，跑当前 side 的 action。
// 两种模式共用同一套逐侧 verdict / 成品写动作，本组件不新增第二套金融计算或提交门。
//
// **下单门 morph（ADR-0058）**：差授权（reason 为 gate 层的 NeedsEnableTrading，外部钱包差
// approveAgent+builderFee / embedded 差 builderFee）时，两种模式都 morph 成单颗「开启交易」CTA
// → run() 自己拉起说明窗连签。一套 TradingGateKind 词汇吃两种 master（embedded 直签 / external agent 代签）。
import { View } from "react-native";
import { Trans, useLingui } from "@lingui/react/macro";
import { useStore } from "zustand";

import { abortBlockReason } from "@sigla/account/shell";
import {
  useOrderTicketSelection,
  type OrderSide,
  type PerpMarket,
  type PerpsOrderTicketController,
  type PerpsPlaceOrderAction,
  type PerpsSideVerdict,
} from "@sigla/perps";
import { formatOrderFeedback } from "@sigla/perps/shell";
import type { OrderEntryMode } from "@sigla/trade-settings";

import { Button } from "../../../ui";
import { useOrderFormFocus } from "../orderFormFocus";
import { orderSubmitSubtitle } from "../orderSubmitSubtitle";
import { useSizeFieldDisplay } from "../sizeFieldDisplay";
import type { WriteReceiptPresenter } from "../useWriteReceiptPresenter";
import { WriteVerifyNotice } from "../WriteVerifyNotice";
import { perpsOrderIssueText } from "./perpsOrderFeedbackText";
import type { PerpsPlaceOrderRunOutcome } from "./usePerpsPlaceOrderActions";

export function OrderActions({
  market,
  ticket,
  entryMode,
  placeOrder,
  onSide,
  presenter,
}: {
  market: PerpMarket;
  ticket: PerpsOrderTicketController;
  entryMode: OrderEntryMode;
  /** 逐侧成品写动作（一个按钮一个 action，ADR-0108 决策 5）。 */
  placeOrder: Readonly<Record<OrderSide, PerpsPlaceOrderAction>>;
  onSide: (side: OrderSide) => Promise<PerpsPlaceOrderRunOutcome | undefined>;
  /** 本面写结果 presenter（门挡下提示 + verify 态提示，ADR-0204 决策 4）。 */
  presenter: WriteReceiptPresenter;
}) {
  const { i18n, t } = useLingui();
  const focusApi = useOrderFormFocus();
  // Qty 框正印着百分比（SIGLA-818 改按显示口径判定）：此时副标恒印 base 数量，不印名义额。
  const showsSizeRatio = useSizeFieldDisplay().display.kind === "ratio";
  const side = useOrderTicketSelection(ticket, (view) => view.fields.side);
  const verdict: Readonly<Record<OrderSide, PerpsSideVerdict>> = {
    buy: useOrderTicketSelection(ticket, (view) => view.buy),
    sell: useOrderTicketSelection(ticket, (view) => view.sell),
  };
  // 买卖同门，取任一侧的门层 reason 即可。
  const gateReason = placeOrder.buy.reason?.kind === "gate" ? placeOrder.buy.reason.gate : null;
  const runSide = (orderSide: OrderSide) => {
    void onSide(orderSide).then((outcome) => {
      if (outcome === undefined || outcome.ran) return;
      const blocked = abortBlockReason(outcome.reason);
      // 门挡下 / 确认后作废 / 被未决写尝试挡下：同一张穷尽文案表（ADR-0204 决策 4）。
      const notified = presenter.presentBlocked(outcome.reason, placeOrder[orderSide].unresolved);
      if (blocked?.kind !== "action") return;
      const attempt = blocked.reason;
      // 作废与未决尝试已出提示；其余动作臂 = 一次提交尝试，toast 主原因（内核已置尝试位亮逐格原因）。
      if (!notified) presenter.presentIssue(perpsOrderIssueText(attempt.issue, i18n));
      if (attempt.focus !== "form") focusApi?.focus(attempt.focus);
    });
  };
  const clickDisabled = {
    buy: placeOrder.buy.disabled,
    sell: placeOrder.sell.disabled,
  };
  // 按钮副标：恒印数量框没在用的那个计价（判定归 `orderSubmitSubtitle`，两个面共用一份）。
  // 按不下去的按钮不印副标——这一单根本下不出去，再挂「你下了多少」是噪音。
  const draftSize = useOrderTicketSelection(ticket, (view) => view.fields.size);
  const orderBasis = useOrderTicketSelection(ticket, (view) => view.fields.orderBasis);
  const subtitleFor = (orderSide: OrderSide) =>
    clickDisabled[orderSide]
      ? null
      : orderSubmitSubtitle({
          orderBasis,
          showsSizeRatio,
          size: draftSize,
          orderValue:
            verdict[orderSide].footer.orderValue.kind === "value"
              ? verdict[orderSide].footer.orderValue.value
              : null,
          formatSize: (value) => market.formatSizeFormatted(value),
          base: market.coin,
          quote: "USDC",
        });
  // verify 态：该侧写目标仍锁着（内核未决写尝试，关了再开照样在）；「关闭」只收提示、不解锁。
  // 两侧各自一把锁：先提示当前草稿那侧，「我已核实」只解除提示所指的那一侧。
  const otherSide = side === "buy" ? "sell" : "buy";
  const lockedSide = placeOrder[side].unresolved.isUnresolved
    ? side
    : placeOrder[otherSide].unresolved.isUnresolved
      ? otherSide
      : undefined;
  const isRecovering = useStore(ticket.runtime.recoveryStatus, (state) => state.isPending);
  return (
    <View className="gap-2.5 pt-1">
      {!presenter.verifyDismissed && lockedSide !== undefined && (
        <WriteVerifyNotice
          testID="order-verify"
          // 🔴 未知结果只引导核实（`recoverUnknownOrder` 只回读原 cloid），永不重发；得出结论即走受理
          // 收尾解锁——内核不再后台静默解锁（ADR-0204 修订）。
          onRecover={() => {
            if (ticket.runtime.recoveryStatus.getState().isPending) return;
            presenter.clear();
            void ticket.runtime.recoverUnknownOrder(lockedSide).then((outcome) => {
              if (outcome.status === "withheld") return;
              presenter.present(outcome, formatOrderFeedback(outcome, i18n));
            });
          }}
          isRecovering={isRecovering}
          onClose={presenter.dismissVerify}
          onVerified={() => {
            placeOrder[lockedSide].unresolved.resolve();
            presenter.dismissVerify();
          }}
        />
      )}
      {gateReason === "NeedsEnableTrading" ? (
        // 差授权：提交入口 morph 成单颗「开启交易」——点了才走连签，不让用户点买卖却签不了。
        <Button
          variant="primary"
          size="large"
          full
          onPress={() => {
            void onSide(side);
          }}
        >
          <Trans>Enable trading</Trans>
        </Button>
      ) : entryMode === "single-submit" ? (
        // 单颗提交：方向已由 SideToggle 定在草稿上，按钮配色与裁决都读同一个 side。
        <Button
          testID="order-submit"
          variant={side === "buy" ? "buy" : "sell"}
          size="large"
          full
          disabled={clickDisabled[side]}
          accessibilityLabel={t`Place Order`}
          sub={subtitleFor(side)}
          onPress={() => runSide(side)}
        >
          <Trans>Place Order</Trans>
        </Button>
      ) : (
        // Buy/Sell 各自 disable：硬禁用（行情缺失 / 角色不对）仍按侧；可拦截的非法保持可点。
        <>
          <Button
            testID="order-submit-buy"
            variant="buy"
            size="large"
            full
            disabled={clickDisabled.buy}
            accessibilityLabel={t`Buy / Long`}
            sub={subtitleFor("buy")}
            onPress={() => runSide("buy")}
          >
            <Trans>Buy / Long</Trans>
          </Button>
          <Button
            testID="order-submit-sell"
            variant="sell"
            size="large"
            full
            disabled={clickDisabled.sell}
            accessibilityLabel={t`Sell / Short`}
            sub={subtitleFor("sell")}
            onPress={() => runSide("sell")}
          >
            <Trans>Sell / Short</Trans>
          </Button>
        </>
      )}
    </View>
  );
}
