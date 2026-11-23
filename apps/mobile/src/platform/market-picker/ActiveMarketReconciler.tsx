// active-market 自愈接线（issue 02/03）—— 挂 @sigla/perps 的 useActiveMarketReconciler：
// universe 就绪后若 activeCoin 非空非法（如 deeplink 传入 well-formed 但不存在的币）→ 回落 default。
// 渲染 null，仅为在 providers 子树内常驻挂这个 hook（不持有 UI）。
import { useEffect } from "react";

import { useActiveCoin, useActiveMarketReconciler } from "@sigla/perps";
import { DEFAULT_PERP_COIN, selectPerpMarket } from "@sigla/perps/shell";
import { useActiveSpotMarketReconciler } from "@sigla/spot";

export function ActiveMarketReconciler(): null {
  const activeCoin = useActiveCoin();
  useActiveMarketReconciler();
  useActiveSpotMarketReconciler();

  // Domain reconciler 只修复「非空但非法」的 coin；Native 无 URL adapter，须在根入口补首次种子。
  useEffect(() => {
    if (activeCoin === null) selectPerpMarket(DEFAULT_PERP_COIN, { replace: true });
  }, [activeCoin]);

  return null;
}
