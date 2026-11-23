/**
 * fetchPriceHistory — CLOB `GET /prices-history`：一个 token 的概率历史（图数据源，findings/01 §3.2）。
 *
 * 主键 `market` = **clobTokenId**（77 位大整数字符串，惰性解析、绝不进 URL 路径）。取值范围两说
 * （`interval` 到当下 / `startTs`–`endTs` 确切区间，**互斥**）；`fidelity`（采样精度，分钟）缺省按
 * 范围推，控制点数在图可用区间。返回归一化 `PricePoint[]`。
 */
import type { PricePoint } from "../../domain/entities/PricePoint";
import { clobClient } from "./clobClient";
import type { PricesHistoryDto } from "./clobDto";
import { mapPriceHistory } from "./mapPriceHistory";
import {
  priceHistorySearchParams,
  type PriceHistoryInterval,
  type PriceHistoryRange,
} from "./priceHistoryQuery";

// 取值范围与 `fidelity` 默认表抽在 `priceHistoryQuery.ts`（`DEFAULT_FIDELITY_MINUTES` 由单条 +
// 批量两个 fetcher 同引一份，避免两处手抄漂移；区间参**只有单条版**是 camelCase，见批量那边的告警）。
export type { PriceHistoryInterval, PriceHistoryRange };

export interface FetchPriceHistoryOptions {
  /** clobTokenId。 */
  readonly market: string;
  readonly range: PriceHistoryRange;
  /** 采样精度（分钟）；缺省按取值范围推。 */
  readonly fidelity?: number;
  readonly signal?: AbortSignal;
}

export async function fetchPriceHistory(options: FetchPriceHistoryOptions): Promise<PricePoint[]> {
  const { market, range, fidelity, signal } = options;
  const dto = await clobClient
    .get("prices-history", {
      searchParams: { market, ...priceHistorySearchParams(range, fidelity) },
      ...(signal ? { signal } : {}),
    })
    .json<PricesHistoryDto>();
  return mapPriceHistory(dto);
}
