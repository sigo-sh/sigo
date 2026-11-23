// 现货 TIF sheet body —— 与永续的 `OrderTifSheet` 同形：订阅 ticket、被拒不关；sheet 由现货下单表单自持
// （ADR-0233），生效后经 `onDone` 交回持有者关闭。
import {
  useSpotOrderTicketSelection,
  type SpotOrderTicketController,
  type TimeInForce,
} from "@sigla/spot";

import { TifSheet } from "../TifSheet";
import { useDismissSheetAfterSelectionCommit } from "../useDismissSheetAfterSelectionCommit";

export function SpotTifSheet({
  ticket,
  onDone,
}: {
  readonly ticket: SpotOrderTicketController;
  /** 选择已生效：请持有者关闭 sheet。须是稳定引用（如 `sheet.confirm`）。 */
  readonly onDone: () => void;
}) {
  const value = useSpotOrderTicketSelection(ticket, ({ fields }) => fields.tif);
  const dismissAfterCommit = useDismissSheetAfterSelectionCommit(value, onDone);
  const onSelect = (timeInForce: TimeInForce) => {
    dismissAfterCommit.prepare(timeInForce);
    const outcome = ticket.dispatch({ type: "setTimeInForce", timeInForce });
    if (outcome.status === "rejected" || !outcome.changed) dismissAfterCommit.cancel();
  };

  return <TifSheet value={value} onSelect={onSelect} testID="spot-order-time-in-force" />;
}
