// 逐侧按钮只订阅提交门与提示，行情估算由按钮子树消费。
import { Trans, useLingui } from "@lingui/react/macro";

import { useOrderTicketSelection, type PerpMarket } from "@sigla/perps";
import { useOrderEntryMode } from "@sigla/trade-settings";

import { Button, FieldError } from "../../../ui";
import {
  usePerpsOrderTicketContext,
  usePerpsOrderTicketInteractionIdentity,
} from "../PerpsOrderTicketContext";
import { OrderConfirmSheet } from "./confirm/OrderConfirmSheet";
import { OrderActions } from "./OrderActions";
import { perpsOrderIssueText } from "./perpsOrderFeedbackText";
import { usePerpsPlaceOrderActions } from "./usePerpsPlaceOrderActions";

export function PerpsOrderActions({
  market,
  onOpenLeverage,
}: {
  readonly market: PerpMarket;
  /** 超当前杠杆档位上限时的直达入口（SIGLA-724）。 */
  readonly onOpenLeverage: () => void;
}) {
  const { i18n } = useLingui();
  const ticket = usePerpsOrderTicketContext();
  const entryMode = useOrderEntryMode();
  const interactionIdentity = usePerpsOrderTicketInteractionIdentity();
  const { placeOrder, onSide, presenter, confirmSheet } = usePerpsPlaceOrderActions({
    ticket,
    interactionIdentity,
  });
  // 表单级反馈（最小子单额 / chase 限额等，已经过提交尝试门控）。
  const formFeedback = useOrderTicketSelection(
    ticket,
    (view) => view[view.fields.side].formFeedback,
  );
  // 可直达补救由内核随问题发布：超当前杠杆档位上限 → 调杠杆（SIGLA-724），壳不按 code 推断。
  const showExceedsMaxPosition = useOrderTicketSelection(
    ticket,
    (view) => view[view.fields.side].feedback.get("size")?.remedy === "adjustLeverage",
  );
  return (
    <>
      <OrderActions
        market={market}
        ticket={ticket}
        entryMode={entryMode}
        placeOrder={placeOrder}
        onSide={onSide}
        presenter={presenter}
      />
      {/* 下单确认 sheet 归本面（ADR-0233）：body 在票据子树里，账户 / 市场作用域天然可达。 */}
      <OrderConfirmSheet sheet={confirmSheet} />
      {formFeedback.map((issue) => (
        <FieldError key={issue.code} size="sm" centered>
          {perpsOrderIssueText(issue, i18n)}
        </FieldError>
      ))}
      {showExceedsMaxPosition && (
        <FieldError testID="order-exceeds-max-position" size="sm" centered>
          <Trans>Order size exceeds the max position at your current leverage.</Trans>
        </FieldError>
      )}
      {showExceedsMaxPosition && (
        <Button
          testID="order-exceeds-max-position-adjust-leverage"
          variant="link"
          size="small"
          onPress={onOpenLeverage}
          className="self-center"
        >
          <Trans>Adjust Leverage</Trans>
        </Button>
      )}
    </>
  );
}
