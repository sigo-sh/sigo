// 永续 TIF sheet body —— 订阅打开它的 Order Ticket，关闭动画期间仍回读真实选中态；sheet 由下单表单自持
// （ADR-0233），生效后经 `onDone` 交回持有者关闭；dispatch 被 order-ticket 不变量拒（如 ALO 撞当前订单类型）时不关。
import { useOrderTicketSelection, type PerpsOrderTicketController } from "@sigla/perps";

import type { TifCode } from "../../tifPresentation";
import { TifSheet } from "../../TifSheet";
import { useDismissSheetAfterSelectionCommit } from "../../useDismissSheetAfterSelectionCommit";

export function OrderTifSheet({
  ticket,
  onDone,
}: {
  readonly ticket: PerpsOrderTicketController;
  /** 选择已生效：请持有者关闭 sheet。须是稳定引用（如 `sheet.confirm`）。 */
  readonly onDone: () => void;
}) {
  const value = useOrderTicketSelection(ticket, ({ fields }) => fields.tif);
  const dismissAfterCommit = useDismissSheetAfterSelectionCommit(value, onDone);
  const onSelect = (timeInForce: TifCode) => {
    dismissAfterCommit.prepare(timeInForce);
    const outcome = ticket.dispatch({ type: "setTimeInForce", timeInForce });
    if (outcome.status === "rejected" || !outcome.changed) dismissAfterCommit.cancel();
  };

  return <TifSheet value={value} onSelect={onSelect} testID="order-time-in-force" />;
}
