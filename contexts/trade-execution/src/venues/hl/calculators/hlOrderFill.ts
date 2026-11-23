import { safeBN } from "@sigla/shared-kernel/server";

// 按单号回读的订单（HL `orderStatus`：`origSz` 原始量、`sz` 剩余量）→ 已成交量（SIGLA-1832 驱逐恢复）。BigNumber，铁律 3。
// https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint#query-order-status-by-oid-or-cloid

export function filledSizeOf(order: { readonly origSz: string; readonly sz: string }): string {
  const filled = safeBN(order.origSz).minus(order.sz);
  return filled.gt(0) ? filled.toFixed() : "0";
}
