// 引擎读到的行情（spec §6 行情归档）。价格 / 量保留 HL 原样的十进制字符串：账本层直接转 BigNumber，
// 信号层才降成 number（ADR-0226）。

/** 一根已收盘的 K 线。`time` = 开盘时刻（ms，HL `candleSnapshot` 的 `t`）。 */
export interface ArchiveCandle {
  readonly time: number;
  readonly open: string;
  readonly high: string;
  readonly low: string;
  readonly close: string;
  readonly volume: string;
  /** 成交笔数；老修订没有记录。 */
  readonly n?: number;
}

/** 一次整点资金费结算（HL `fundingHistory`：每小时一次，费率为 8h 费率的 1/8）。 */
export interface FundingRate {
  readonly time: number;
  readonly rate: string;
  /** HL 同次结算返回的 premium；保留十进制原文，老修订没有记录。 */
  readonly premium?: string;
}

/**
 * 一档保证金（HL `meta.marginTables`）：名义价值下限（USDC，十进制字符串）与该档的最高杠杆；上限 = 下一档的下限。
 * https://hyperliquid.gitbook.io/hyperliquid-docs/trading/margin-tiers
 */
export interface MarginTierSpec {
  readonly lowerBound: string;
  readonly maxLeverage: number;
}

/** 回测标的的协议参数（主 DEX perp，HL `meta.universe` + `meta.marginTables`）。 */
export interface MarketSpec {
  readonly coin: string;
  /** 数量精度；价格小数位上限 = 6 − szDecimals（tick-and-lot-size）。 */
  readonly szDecimals: number;
  readonly maxLeverage: number;
  /** 保证金分档，按下限升序、首档下限 0。没有分档表的资产只有一档（最高杠杆 = `maxLeverage`）。 */
  readonly marginTiers: readonly MarginTierSpec[];
}

/** 不分档的资产：一档，下限 0、最高杠杆 = `maxLeverage`。 */
export function singleMarginTier(maxLeverage: number): readonly MarginTierSpec[] {
  return [{ lowerBound: "0", maxLeverage }];
}
