/**
 * useSelectTradeMarket —— 交易页「用户主动切币」的唯一入口（收藏栏 / 选币器共用），web 壳唯一一处
 * 按 `kind` 的派发（ADR-0180 §3）。
 *
 * 跨 kind 必须直接导航，不能只写目标 context 的 store：非当前 kind 的 store 处于休眠态，
 * 值可能恰好等于目标（spot 默认 `HYPE/USDC`、上次停留的 perp coin…），`select*` 的等值
 * no-op 会吞掉这次写入 → 出向订阅不触发 → 点了没反应（SIGLA-402 收藏栏、选币器同因）。
 * 同 kind 才委托 store，由 useTradeUrlSync 出向反射到 URL；定位串的规范化 / 回落归各 context reconciler。
 */
import { useState } from "react";

import { selectOutcomeCoin } from "@sigla/outcome/shell";
import { selectPerpMarket } from "@sigla/perps/shell";
import type { MarketKind, TradeLocator } from "@sigla/shared-kernel";
import { selectSpotMarket } from "@sigla/spot/shell";

import { useNavigate } from "@/platform/routing/useNavigate";

import { buildTradeUrl } from "./routing/tradePairUrl";

/** 定位串 → 对应 context 的 active store（URL 入向与同 kind 切币共用）。 */
export function useWriteTradeLocator(): (
  target: TradeLocator,
  options?: { readonly replace?: boolean },
) => void {
  // 各 context 的写入口都是稳定引用：组件寿命内只装配一次，放进 effect 依赖不会每帧重跑。
  const [write] = useState(
    () => (target: TradeLocator, options?: { readonly replace?: boolean }) => {
      switch (target.kind) {
        case "perp":
          selectPerpMarket(target.locator, options);
          return;
        case "spot":
          selectSpotMarket(target.locator, options);
          return;
        case "outcome":
          selectOutcomeCoin(target.locator, options);
          return;
        default: {
          const exhaustive: never = target;
          return exhaustive;
        }
      }
    },
  );
  return write;
}

export function useSelectTradeMarket(kind: MarketKind): (target: TradeLocator) => void {
  const navigate = useNavigate();
  const writeLocator = useWriteTradeLocator();

  return (target) => {
    if (target.kind === kind) writeLocator(target);
    else navigate(buildTradeUrl(target.locator));
  };
}
