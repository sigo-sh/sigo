// 挂单可改字段矩阵（SIGLA-514）—— 卡面「这一格有没有改单入口」的唯一判据。
//
// 判据只读 `Order` 的 published language，与内核计划器 `prepareOpenOrderModify` 的兜底拦截
// 一一对应（同一矩阵，见 orderModifyFields.test.ts 的对拍）：
//   - price：触发**市价**单的 `p` 是协议滑点保护价、不是用户可编辑限价 → 不发入口；
//   - size：整仓 TP/SL 的 `sz="0"` 是跟随仓位的协议哨兵、不是数量 → 不发入口。
// TIF 支持度不在这里判——那是计划器提交前的裁决（`unsupportedTif`），壳不复制这条规则。
// 与 web `OpenOrdersView` 的 `editable` 同口径：两壳同一份可编辑矩阵。
import type { OpenOrderModifyField, Order } from "@sigla/perps";

export function canModifyOrderField(order: Order, field: OpenOrderModifyField): boolean {
  // Chase 腿官方不提供 Modify（撤腿即终止会话，SIGLA-1316），先于其它格判据整体关掉。
  if (order.isChaseLeg) return false;
  return field === "price" ? order.executionPrice.kind === "limit" : !order.size.isZero();
}
