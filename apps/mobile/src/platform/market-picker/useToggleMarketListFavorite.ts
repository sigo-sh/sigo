// 列表行的收藏切换：三个 context 各自一份收藏集（ADR-0093），按行的 favorite.kind 分发。
// 市场列表（picker / Markets）与统一搜索共用。
import { useToggleOutcomeFavorite } from "@sigla/outcome";
import { useToggleCoinFavorite } from "@sigla/perps";
import { useToggleSpotFavorite } from "@sigla/spot";

import type { MarketListRow } from "./marketListProjection";

export function useToggleMarketListFavorite(): (row: MarketListRow) => void {
  const togglePerpFavorite = useToggleCoinFavorite();
  const toggleSpotFavorite = useToggleSpotFavorite();
  const toggleOutcomeFavorite = useToggleOutcomeFavorite();
  return (row) => {
    const favorite = row.display.favorite;
    if (favorite.kind === "perp") togglePerpFavorite(favorite.key);
    else if (favorite.kind === "spot") toggleSpotFavorite(favorite.key);
    else toggleOutcomeFavorite(favorite.key);
  };
}
