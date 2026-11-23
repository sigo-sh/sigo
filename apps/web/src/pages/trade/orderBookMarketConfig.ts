/**
 * toOrderBookMarketConfig —— market entity → `@sigla/widgets` OrderBookPanel 的 `MarketConfig`。
 *
 * ADR-0028/0098：盘口 widget 保持 entity-agnostic，adapter 只做格式化闭包映射。
 * 此前 perps（OrderBook / OrderBookView）+ spot（SpotOrderBookView）三个 adapter 各手拼一份
 * 逐字相同的 MarketConfig 字面量；收成一处后 adapter 只声明币种标签，格式化投影单一源头。
 * perps `PerpMarket` 与 spot `SpotMarket` 结构同构（同名 formatter，SpotMarket 刻意镜像 perps），
 * 故用结构化 `OrderBookMarketLike` 收两者；outcome 盘口是 0~1 概率的 bespoke formatter，不走本 helper。
 */
import type BigNumber from "bignumber.js";

import type { MarketConfig } from "@sigla/widgets";

/** 盘口 MarketConfig 所需的 market 投影面（perps/spot entity 均满足）。 */
export interface OrderBookMarketLike {
  readonly formatOfficialPriceFormatted: (value: string) => string;
  readonly formatSizeFormatted: (value: string) => string;
  readonly formatOrderBookQuoteValue: (value: BigNumber) => string;
}

/**
 * market 缺省（undefined/null）= 该 kind 的市场还没解析出来。此时盘口**照常渲染**（tabs + 列头 + 空表），
 * 只是没有市场 formatter 可用。
 *
 * 🔴 identity 格式化器只在「零行」时可达：行情订阅按 coin 建立，没有 market 就没有 coin、
 * 也就没有任何 level 会流进来。它们不是「缺省精度」——**禁止**给金融数值编一个默认精度
 * 去凑（那正是金融算术硬规则要拦的）。
 *
 * 档位按 grouping 或参考 mid 改写格式时，`formatSpread` 显式保留独立价差格式：
 * spread 是价格差，不能随价格列补零规则变化而掉位（SIGLA-395 / SIGLA-1168）。
 * 不传时 widget 自动回落 `formatOfficialPrice`。
 */
export function toOrderBookMarketConfig(
  market: OrderBookMarketLike | null | undefined,
  coins: {
    readonly baseCoin: string;
    readonly quoteCoin: string;
    readonly supportsQuoteUnit?: boolean | undefined;
  },
  formatOfficialPrice: ((value: string) => string) | undefined = undefined,
  formatSpread: ((value: BigNumber) => string) | undefined = undefined,
): MarketConfig {
  if (!market) {
    return {
      baseCoin: coins.baseCoin,
      quoteCoin: coins.quoteCoin,
      ...(coins.supportsQuoteUnit === false ? { supportsQuoteUnit: false } : {}),
      formatOfficialPrice: (px) => px,
      formatSize: (sz) => sz,
      formatOrderBookQuoteValue: (n) => n.toFixed(),
    };
  }
  return {
    baseCoin: coins.baseCoin,
    quoteCoin: coins.quoteCoin,
    ...(coins.supportsQuoteUnit === false ? { supportsQuoteUnit: false } : {}),
    formatOfficialPrice: formatOfficialPrice ?? ((px) => market.formatOfficialPriceFormatted(px)),
    ...(formatSpread ? { formatSpread } : {}),
    formatSize: (sz) => market.formatSizeFormatted(sz),
    formatOrderBookQuoteValue: (n) => market.formatOrderBookQuoteValue(n),
  };
}
