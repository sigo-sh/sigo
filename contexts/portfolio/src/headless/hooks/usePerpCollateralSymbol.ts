import { usePerpCollateralTokenIndex, type PerpMarket } from "@sigla/perps";
import type { MarketDataDemand } from "@sigla/shared-kernel";
import { useSpotTokenDirectory } from "@sigla/spot";

/**
 * 持仓所属 DEX 的抵押币显示名（SIGLA-1076 / SIGLA-1312）：perps `.` 门给 DEX 抵押币 token index，这里 join spot
 * tokens（perps 与 spot 并列、无依赖边，跨两者的账户级 join 归 portfolio，ADR-0331 §1）。
 * 主 DEX `collateralToken === 0` 恒解析成 USDC；multiverse 未就绪 / 查不到 → undefined，
 * 展示侧不显示单位，不得臆造 USDC（官方持仓行 Position Value 同口径）。
 */
export function usePerpCollateralSymbol(
  market: PerpMarket,
  demand: MarketDataDemand,
): string | undefined {
  const tokenIndex = usePerpCollateralTokenIndex(market);
  const tokens = useSpotTokenDirectory(demand);
  return tokenIndex === undefined ? undefined : tokens.tokenFor(tokenIndex)?.displayName;
}
