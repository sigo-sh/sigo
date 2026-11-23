/**
 * Funding Comparison 行投影（SIGLA-1368）：跨聚合编排——join predictedFundings 快照、
 * 主 DEX market 名单（isTradable 判据来源）与 WS assetCtxs（OI 名义价值来源）。
 *
 * 过滤规则（官方页实测原文）：
 * - 已下架（`PerpMarket.isDelisted`）的币不显示；
 * - Binance 与 Bybit 都无数据的币不显示（HL 自己缺数据不影响显示）；
 * - predictedFundings 覆盖的 coin 不在主 DEX universe 里（HIP-3 理论不会出现，稳妥起见仍按
 *   universe 过滤，不臆造 isTradable）。
 */
import {
  fundingComparisonOiUsd,
  hourlyFundingRate,
} from "../../domain/calculators/FundingComparisonCalculator";
import type { AssetCtx } from "../../domain/entities/AssetCtx";
import { FundingComparisonRow } from "../../domain/entities/FundingComparisonRow";
import type { PerpMarket } from "../../domain/entities/PerpMarket";
import type {
  PredictedFundingsDto,
  PredictedFundingVenueDto,
} from "../../infrastructure/catalog/predictedFundingsDto";

function toHourlyRate(venue: PredictedFundingVenueDto | undefined) {
  return venue === undefined
    ? undefined
    : hourlyFundingRate(venue.fundingRate, venue.fundingIntervalHours);
}

export function projectFundingComparisonRows(
  predictedFundings: PredictedFundingsDto,
  mainDexMarketsByCoin: ReadonlyMap<string, PerpMarket>,
  assetCtxsByCoin: ReadonlyMap<string, AssetCtx>,
): ReadonlyArray<FundingComparisonRow> {
  const rows: FundingComparisonRow[] = [];
  for (const dto of predictedFundings) {
    const market = mainDexMarketsByCoin.get(dto.coin);
    if (market === undefined || market.isDelisted) continue;
    const ctx = assetCtxsByCoin.get(dto.coin);
    const row = new FundingComparisonRow({
      coin: dto.coin,
      isTradable: market.isTradable,
      oiUsd: fundingComparisonOiUsd(ctx?.openInterest ?? "0", ctx?.oraclePx ?? "0"),
      hlHourlyRate: toHourlyRate(dto.hl),
      binanceHourlyRate: toHourlyRate(dto.binance),
      bybitHourlyRate: toHourlyRate(dto.bybit),
    });
    if (row.hasAnyVenueData) rows.push(row);
  }
  return rows;
}
