// 挂单行动作 sheet（ADR-0233，SIGLA-1913）—— 挂单区（`OpenOrdersSection`）自持的唯一一只原生 sheet，
// 主体按动作分派：永续改单（按 oid 从权威挂单投影现读）· 随单 TP/SL 只读详情（点击那一刻的订单快照）。
// 一只 sheet 而不是每行一只：在场时别的行再点被 `declined`（不换掉正在看的内容），关闭中再点排队接续。
import type { Order, PerpMarket } from "@sigla/perps";

import { Sheet, type SubjectSheet } from "../../../ui";
import { AttachedTpslSheet } from "./attached-tpsl/AttachedTpslSheet";
import { PerpOrderModifySheet } from "./modify/PerpOrderModifySheet";

export type OrderSheetSubject =
  | { readonly kind: "modify"; readonly oid: number }
  | { readonly kind: "attachedTpsl"; readonly order: Order; readonly market: PerpMarket };

export function OrderActionSheet({
  sheet,
}: {
  readonly sheet: SubjectSheet<OrderSheetSubject, void>;
}) {
  const subject = sheet.subject;
  return (
    <Sheet controller={sheet.controller} testID="order-action-sheet">
      {subject?.kind === "modify" && (
        <PerpOrderModifySheet oid={subject.oid} onClose={sheet.controller.confirm} />
      )}
      {subject?.kind === "attachedTpsl" && (
        <AttachedTpslSheet order={subject.order} market={subject.market} />
      )}
    </Sheet>
  );
}
