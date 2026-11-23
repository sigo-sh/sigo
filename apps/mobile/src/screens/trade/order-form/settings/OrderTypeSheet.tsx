// 订单类型 sheet body —— 订阅打开它的 Order Ticket，关闭动画期间仍回读真实选中态；sheet 由下单表单自持
// （ADR-0233），选中 / 点当前档经 `onDone` 交回持有者关闭。
import { View } from "react-native";
import { Trans } from "@lingui/react/macro";

import {
  useOrderTicketSelection,
  type OrderTypeTab,
  type PerpsOrderTicketController,
} from "@sigla/perps";

import { SheetHeader } from "../../../../ui";
import { PERPS_BASIC_ORDER_TYPES, PERPS_PRO_ORDER_TYPES } from "../../orderTypeLabels";
import { OrderTypeSheetView } from "../../OrderTypeSheetView";
import { useDismissSheetAfterSelectionCommit } from "../../useDismissSheetAfterSelectionCommit";

export function OrderTypeSheet({
  ticket,
  onDone,
}: {
  readonly ticket: PerpsOrderTicketController;
  /** 选择已生效（或点的就是当前档）：请持有者关闭 sheet。须是稳定引用（如 `sheet.confirm`）。 */
  readonly onDone: () => void;
}) {
  const value = useOrderTicketSelection(ticket, ({ fields }) => fields.tab);
  const dismissAfterCommit = useDismissSheetAfterSelectionCommit(value, onDone);
  const onSelect = (orderType: OrderTypeTab) => {
    // 点的就是当前档：没有状态要变，直接关，别跟未选中项区别对待。
    if (orderType === value) {
      onDone();
      return;
    }
    dismissAfterCommit.prepare(orderType);
    const outcome = ticket.dispatch({ type: "switchOrderType", orderType });
    if (outcome.status === "rejected" || !outcome.changed) dismissAfterCommit.cancel();
  };
  return (
    <>
      <SheetHeader title={<Trans>Order type</Trans>} />
      <View testID="order-type-sheet" className="px-5">
        <OrderTypeSheetView
          value={value}
          basic={PERPS_BASIC_ORDER_TYPES}
          pro={PERPS_PRO_ORDER_TYPES}
          onSelect={onSelect}
        />
      </View>
    </>
  );
}
