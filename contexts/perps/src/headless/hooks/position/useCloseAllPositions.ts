/**
 * useCloseAllPositions —— 「全部平仓」的提交内核（ADR-0311：提交并分类成交易写回执，壳只呈现）。
 *
 * 命令自包含：caller 只传 `CloseAllItem[]`（position + market），**mid 由内核从 allMids
 * 全币种快照解析**——平仓「需 mid 派生激进限价」是 perps 领域知识，不外泄给装配层。
 * 用 allMids（非 per-coin assetCtx）：assetCtx 只对活跃币 retain，跨币种全平会缺价（mid=""）；
 * allMids 一份订阅覆盖主 DEX 全市场（mid 缺失的币经 buildBulkCloseOrders 守卫自动跳过）；
 * HIP-3 DEX 的 coin 不在其中，确认时按 DEX 补取一次（`resolveCloseAllMids`）。
 *
 * 提交 = 跨币 N 个 reduce-only FrontendMarket / Gtc 单**一次签名批量**（`submitCloseAllForReceipt`
 * → `OrderSubmitter.submitBatch`），对齐 HL 官方 Close All（一个 order action 含 N 单、grouping "na"
 * 逐单独立成败）。与下单共用提交 / 恢复链路：传输失败不当拒绝，按 cloid 回读仍不明的腿记 `unknown`。
 * 结果一律 resolve 为 `PerpsCloseAllReceipt`（永不抛）；toast / 触觉在壳里按回执呈现。
 */
import { useEffect } from "react";
import { useMutation } from "@tanstack/react-query";

import { useTradingSigner } from "@sigla/account";

import type { CloseAllItem, CloseAllMode } from "../../../application/order/close/closeAll";
import {
  submitCloseAllForReceipt,
  type PerpsCloseAllReceipt,
} from "../../../application/order/close/closeAllReceipt";
import { usePerpsRuntime } from "../../providers/perpsRuntimeSlot";
import { useExchangeBundle } from "../order/useExchangeRepo";
import { createOrderSubmitter } from "../order/useOrderSubmitOutcome";

export function useCloseAllPositions() {
  const signer = useTradingSigner();
  const { mids, info, isOnline } = usePerpsRuntime();
  const bundle = useExchangeBundle(signer);
  // Close All 自己持有全市场行情生命周期，不能依赖 Trade 页其他行情组件代为 retain。
  useEffect(() => mids.retain(), [mids]);
  // 下单不 invalidate：成交靠账户/订单 WS 下一帧驱动（同 usePlaceOrder）。
  const mutation = useMutation<
    PerpsCloseAllReceipt,
    Error,
    { readonly items: ReadonlyArray<CloseAllItem>; readonly mode: CloseAllMode }
  >({
    mutationFn: ({ items, mode }) =>
      submitCloseAllForReceipt({
        items,
        mode,
        isOnline,
        submission: bundle ? createOrderSubmitter(bundle, info) : undefined,
        // 确认时刻快照 allMids（主 DEX 全币种），覆盖非活跃币；HIP-3 仓按 DEX 补取 mid（SIGLA-1076）
        mids: () => mids.store.getState().mids,
        fetchDexMids: (dex) => info.getAllMids(dex),
      }),
  });

  const closeAll = (items: ReadonlyArray<CloseAllItem>, mode: CloseAllMode = "market") =>
    mutation.mutateAsync({ items, mode });

  return { closeAll, isPending: mutation.isPending };
}
