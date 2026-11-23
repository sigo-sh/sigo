/**
 * usePerpsOrderBookQuote —— perps 盘口 quote 币符号解析（SIGLA-595，方案 2 壳内合成）。
 *
 * 链：perps `.` 门补发「某 dex 抵押币 token index」（`usePerpCollateralTokenIndex`），
 * 本 hook 在壳内 join spot tokens（`useSpotMarkets().tokens`，index → name）出符号。
 * 主 dex `collateralToken===0` 恒解析成 `tokens[0].name === "USDC"`，无需特判（SIGLA-706）。
 *
 * 解析失败（multiverse 未就绪 / index 在 spot tokens 查不到）→ `quoteCoin` 为 undefined，
 * 调用方据此 `supportsQuoteUnit:false` 降级只显示 base 单位，不得臆造 USDC。
 */
import { usePerpCollateralTokenIndex, type PerpMarket } from "@sigla/perps";
import { ACTIVE_MARKET_DATA_DEMAND } from "@sigla/shared-kernel";
import { useSpotMarkets } from "@sigla/spot";

export function usePerpsOrderBookQuote(market: PerpMarket | undefined): {
  readonly quoteCoin: string | undefined;
  readonly supportsQuoteUnit: boolean;
} {
  const collateralTokenIndex = usePerpCollateralTokenIndex(market);
  const { tokens } = useSpotMarkets(ACTIVE_MARKET_DATA_DEMAND);
  const token =
    collateralTokenIndex === undefined
      ? undefined
      : tokens.find((t) => t.index === collateralTokenIndex);
  return { quoteCoin: token?.displayName, supportsQuoteUnit: token !== undefined };
}
