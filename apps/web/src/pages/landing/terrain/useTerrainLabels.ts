/** 把 HL 报价投影成山脊标签（下标对齐 `TERRAIN_COINS`）；没取到的峰 = `undefined`，不画。 */
import {
  formatTerrainChange,
  formatTerrainPrice,
  TERRAIN_COINS,
  terrainChangeTone,
} from "./terrainQuotes";
import type { TerrainLabel } from "./terrainRenderer";
import { useTerrainQuotes } from "./useTerrainQuotes";

export function useTerrainLabels(): readonly (TerrainLabel | undefined)[] {
  const { data } = useTerrainQuotes();
  return TERRAIN_COINS.map((coin) => {
    const quote = data?.find((row) => row.coin === coin);
    if (!quote) return undefined;
    const tone = terrainChangeTone(quote.change24h);
    const change = formatTerrainChange(quote.change24h);
    return {
      coin,
      price: formatTerrainPrice(quote.markPx),
      // 设计稿：▲ +4.51% / ▼ -2.78%；平盘不带箭头。
      change: tone === "up" ? `▲ ${change}` : tone === "down" ? `▼ ${change}` : change,
      tone,
    };
  });
}
