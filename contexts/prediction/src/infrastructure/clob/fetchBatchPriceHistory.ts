/**
 * fetchBatchPriceHistory — CLOB `POST /batch-prices-history`：**一发拿多条腿**的概率历史（多结果组图数据源）。
 *
 * 多线图不做 N 次并发——官方给了批量面。返回 `Map<clobTokenId, PricePoint[]>`。
 * ⚠️ **参数命名与单条版不一致**：批量版是 `start_ts`/`end_ts`（snake_case），单条版是 `startTs`/`endTs`；
 * `interval`/`fidelity` 两版同名（本函数只用后两者）。
 * ⚠️ POST 不幂等 → ky 默认不重试（与 GET 面的 2 次重试不同），符合预期不另配。
 * 判官 = <https://docs.polymarket.com/api-reference/markets/get-batch-prices-history.md>
 */
import type { PricePoint } from "../../domain/entities/PricePoint";
import { clobClient } from "./clobClient";
import type { BatchPricesHistoryDto } from "./clobDto";
import { mapBatchPriceHistory } from "./mapBatchPriceHistory";
import { DEFAULT_FIDELITY_MINUTES, type PriceHistoryInterval } from "./priceHistoryQuery";

/** 官方硬上限：一次最多 20 个 asset id（spec `maxItems: 20`）。图最多画 4 条 → 实际从不逼近。 */
export const MAX_BATCH_MARKETS = 20;

export interface FetchBatchPriceHistoryOptions {
  /** clobTokenId 列表（≤ `MAX_BATCH_MARKETS`）。 */
  readonly markets: readonly string[];
  readonly interval: PriceHistoryInterval;
  /** 采样精度（分钟）；缺省按 interval 默认。 */
  readonly fidelity?: number;
  readonly signal?: AbortSignal;
}

export async function fetchBatchPriceHistory(
  options: FetchBatchPriceHistoryOptions,
): Promise<Map<string, PricePoint[]>> {
  const { markets, interval, fidelity = DEFAULT_FIDELITY_MINUTES[interval], signal } = options;
  const dto = await clobClient
    .post("batch-prices-history", {
      json: { markets, interval, fidelity },
      ...(signal ? { signal } : {}),
    })
    .json<BatchPricesHistoryDto>();
  return mapBatchPriceHistory(dto);
}
