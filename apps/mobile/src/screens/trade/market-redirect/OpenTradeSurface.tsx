import { useEffect } from "react";
import { useRouter } from "expo-router";

import {
  useTradeTargetSelection,
  type TradeSurfaceTarget,
} from "../../../platform/market-picker/tradeTarget";

/**
 * deeplink 落地：定位串原样写入对应 context 的 active store 并 replace 进 Trade tab；非规范形 /
 * 查无此市场由该 context 的 reconciler 改写或回落默认（ADR-0180 §2）。
 */
export function OpenTradeSurface({ target }: { target: TradeSurfaceTarget }) {
  const tradeTarget = useTradeTargetSelection();
  const router = useRouter();
  const { kind, locator } = target;
  useEffect(() => {
    tradeTarget.open({ kind, locator }, { openTrade: () => router.replace("/(tabs)/trade") });
  }, [kind, locator, router, tradeTarget]);
  return null;
}
