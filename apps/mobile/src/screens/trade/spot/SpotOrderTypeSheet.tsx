// 现货订单类型 sheet body（SIGLA-594）—— 订阅打开它的 Order Ticket，关闭动画期间仍回读真实选中态；sheet 由
// 现货下单表单自持（ADR-0233），选中 / 点当前档经 `onDone` 交回持有者关闭。
//
// 档位集 = `SpotOrderAssessment` 的全集 **Market / Limit / Chase / Scale / TWAP**，不多不少：
// 现货没有条件单（HL 现货侧不收 trigger），也没有 Trailing Stop，故 Pro 段只有三项。
// 呈现件与 perps 同一份 `OrderTypeSheetView`（ADR-0117：能力差异靠**清单**表达，不靠分叉组件）。
import { View } from "react-native";
import { Trans } from "@lingui/react/macro";

import {
  useSpotOrderTicketSelection,
  type SpotOrderTicketController,
  type SpotOrderTypeTab,
} from "@sigla/spot";

import { SheetHeader } from "../../../ui";
import { OrderTypeSheetView } from "../OrderTypeSheetView";
import { useDismissSheetAfterSelectionCommit } from "../useDismissSheetAfterSelectionCommit";

const SPOT_BASIC: readonly SpotOrderTypeTab[] = ["market", "limit"];
const SPOT_PRO: readonly SpotOrderTypeTab[] = ["chase", "scale", "twap"];

export function SpotOrderTypeSheet({
  ticket,
  onDone,
}: {
  readonly ticket: SpotOrderTicketController;
  /** 选择已生效（或点的就是当前档）：请持有者关闭 sheet。须是稳定引用（如 `sheet.confirm`）。 */
  readonly onDone: () => void;
}) {
  const value = useSpotOrderTicketSelection(ticket, ({ fields }) => fields.orderType);
  const dismissAfterCommit = useDismissSheetAfterSelectionCommit(value, onDone);
  const onSelect = (orderType: SpotOrderTypeTab) => {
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
      <View testID="spot-order-type-sheet" className="px-5">
        <OrderTypeSheetView value={value} basic={SPOT_BASIC} pro={SPOT_PRO} onSelect={onSelect} />
      </View>
    </>
  );
}
