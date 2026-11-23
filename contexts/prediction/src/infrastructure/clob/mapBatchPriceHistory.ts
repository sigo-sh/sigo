/**
 * mapBatchPriceHistory — CLOB `/batch-prices-history` DTO → `Map<clobTokenId, PricePoint[]>` 的防腐边界（ACL）。
 *
 * 逐条腿复用单条版 `mapPriceHistory` 的点级归一（`safeBN`、缺 `t` 丢点、缺 `p` 兜底 0）；
 * `history` 缺失 / 某腿为 null → 该腿空数组（图渲空态，不崩）。React-free（infrastructure 铁律）。
 */
import type { PricePoint } from "../../domain/entities/PricePoint";
import type { BatchPricesHistoryDto } from "./clobDto";
import { mapPriceHistory } from "./mapPriceHistory";

export function mapBatchPriceHistory(dto: BatchPricesHistoryDto): Map<string, PricePoint[]> {
  const byToken = new Map<string, PricePoint[]>();
  const history = dto.history;
  if (!history) return byToken;
  for (const [tokenId, points] of Object.entries(history)) {
    byToken.set(tokenId, mapPriceHistory({ history: points }));
  }
  return byToken;
}
