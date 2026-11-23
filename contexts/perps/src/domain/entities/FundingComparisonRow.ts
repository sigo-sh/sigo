/**
 * FundingComparisonRow —— Funding Comparison 页的读模型实体（SIGLA-1368）。
 *
 * 字段是边界归一化后的 raw（每小时费率 BigNumber，已由 `FundingComparisonCalculator` 算好；
 * entity 不再做 Funding 公式——公式归 calculator，entity 只存结果 + 做结构派生）。
 * 展示周期换算 / Arb / 三色阈值等公式见 `domain/calculators/FundingComparisonCalculator`；
 * 格式化（`±x.xxxx%` / `$` 整数）留 UI（entity-of-ddd.md）。
 */
import type BigNumber from "bignumber.js";

export interface FundingComparisonRowFields {
  readonly coin: string;
  /** `PerpMarket.isTradable`（`!isDelisted`）——壳不得自拼，直接取读模型字段。 */
  readonly isTradable: boolean;
  /** OI 名义价值 = openInterest × oraclePx（官方页口径，见 calculator 注释）。 */
  readonly oiUsd: BigNumber;
  readonly hlHourlyRate?: BigNumber | undefined;
  readonly binanceHourlyRate?: BigNumber | undefined;
  readonly bybitHourlyRate?: BigNumber | undefined;
}

export class FundingComparisonRow {
  readonly coin: string;
  readonly isTradable: boolean;
  readonly oiUsd: BigNumber;
  readonly hlHourlyRate: BigNumber | undefined;
  readonly binanceHourlyRate: BigNumber | undefined;
  readonly bybitHourlyRate: BigNumber | undefined;

  constructor(fields: FundingComparisonRowFields) {
    this.coin = fields.coin;
    this.isTradable = fields.isTradable;
    this.oiUsd = fields.oiUsd;
    this.hlHourlyRate = fields.hlHourlyRate;
    this.binanceHourlyRate = fields.binanceHourlyRate;
    this.bybitHourlyRate = fields.bybitHourlyRate;
  }

  /** 展示过滤判据：Binance 与 Bybit 都无数据的币不显示（官方页原文，HL 自己缺数据不影响显示）。 */
  get hasAnyVenueData(): boolean {
    return this.binanceHourlyRate !== undefined || this.bybitHourlyRate !== undefined;
  }
}
