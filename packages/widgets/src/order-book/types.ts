import type BigNumber from "bignumber.js";

import type { Address } from "@sigla/shared-kernel";
import type { OrderSizeUnit } from "@sigla/trade-settings";

/** 协议原始档位（L2 book 单行）。 */
export interface L2Level {
  readonly px: string;
  readonly sz: string;
  readonly hasMarker?: boolean | undefined;
}

/** 上游领域投影出的权威价差；显式 null 表示真值尚未就绪，不准回退到可视分组档。 */
export interface OrderBookSpreadMetrics {
  readonly spread: BigNumber | null;
  readonly spreadPct: BigNumber | null;
}

/** 成交记录（含方向、时间戳）。 */
export interface RecentTrade {
  readonly px: string;
  readonly sz: string;
  readonly side: "buy" | "sell";
  readonly hash: string;
  readonly time: number;
  readonly tid?: number;
  readonly identity?: string;
  readonly hasExplorerLink?: boolean;
  /** 成交买方；缺地址时不展示对应菜单项。 */
  readonly buyer?: Address;
  /** 成交卖方；缺地址时不展示对应菜单项。 */
  readonly seller?: Address;
}

/**
 * 壳注入的交易员页端口。widget 不认识 web 路由：
 * 不传整个对象时成交行保持不可点（outcome 等消费方）。
 */
export interface RecentTradeTraderLinks {
  readonly getTraderHref: (address: Address) => string;
  /** 普通点击走 SPA；缺省时链接只靠 href（⌘/中键仍由浏览器处理）。 */
  readonly onOpenTrader?: (address: Address) => void;
  /** 缺省时菜单显示完整地址。 */
  readonly formatTraderAddress?: (address: Address) => string;
}

export type RecentTradesStatus = "loading" | "failed" | "empty" | "ready";

/** 壳注入的中立 grouping control；ID/label 均不携带 HL descriptor 语义。 */
export interface OrderBookGroupingControl {
  readonly options: ReadonlyArray<{ readonly id: string; readonly label: string }>;
  readonly selectedOptionId: string | undefined;
  readonly disabled: boolean;
  readonly onSelect: (optionId: string) => void;
}

/** 市场配置——widget 与 HL 域解耦，只接收展示标签与格式化函数。 */
export interface MarketConfig {
  readonly baseCoin: string;
  readonly quoteCoin: string;
  /**
   * base 单位本身就是计量名时传入（outcome 的 `Shares`）：base 口径下数量列表头直接印它、
   * 累计列只印 `Total`，单位下拉的 base 项与成交列表数量列也用它——不再套 `Size (…)` /
   * `Total (…)`。缺省走 `baseCoin` 的币名口径（perps / spot）。
   * outcome 刻意偏离官方：side 名可由模板展开、不恒为 Yes/No，不适合作数量计量名；
   * 见 [盘口数量单位 Shares](../../../../contexts/outcome/CONTEXT.md#盘口数量单位-shares)。
   */
  readonly baseUnitLabel?: string | undefined;
  /**
   * quote 单位是否可信、数量列能否切到 quote 单位。**只管单位，不管布局**。
   *
   * false 的唯一现实来源是 HIP-3 builder-deployed dex 抵押币符号**解析失败**：抵押币可以不是
   * USDC——「Any quote asset can be used as the collateral asset for a dex」，见
   * https://hyperliquid.gitbook.io/hyperliquid-docs/hyperliquid-improvement-proposals-hips/hip-3-builder-deployed-perpetuals
   * ——壳 join spot tokens 也查不到该 index 的符号时，既不切 quote 单位、也不显示计价币标签：
   * 宁可留白，也不把一个可能是错的 `USDC` 印在盘口上（SIGLA-595）。
   * 缺省 `true`（spot / outcome 恒有 quote 符号）。
   */
  readonly supportsQuoteUnit?: boolean | undefined;
  /**
   * 档位价展示格式化——必须是壳传入的**镜像权威值门**（`HALF_UP`，ADR-0134 决策 1）。
   * widget 是无领域不变量的横向复用层（ADR-0102）：舍位方向随 market entity 的门走，
   * 组件只消费格式化结果，自己不做任何金融舍位。
   */
  readonly formatOfficialPrice: (px: string) => string;
  /**
   * 价差专用格式化；缺省回落 `formatOfficialPrice`。
   * spread 是**价格差**而非档位价：档位精度可以随 grouping 桶宽变粗，价差读数不许跟着掉精度。
   */
  readonly formatSpread?: ((value: BigNumber) => string) | undefined;
  readonly formatSize: (sz: string) => string;
  /**
   * 盘口 quote-unit 堆量格式化（含单位口径本身）。
   *
   * ⚠️ 位数**由市场决定、不是恒整数**：HL perps / spot 盘口按整数 quote 币堆量，
   * outcome（份额 × 0–1 概率价）的堆量常在个位数，走 2dp。故本 port 收的是「该市场的
   * 盘口 quote 展示函数」，widget 不假设精度。
   */
  readonly formatOrderBookQuoteValue: (notional: BigNumber) => string;
}

export type OrderBookSizeUnit = OrderSizeUnit;
export type OrderBookVariant = "stack" | "sideBySide";
export type OrderBookLevelColumn = "price" | "size" | "total";

export interface OrderBookLevelClick {
  // 刻意剥掉 hasMarker：档位标记是账户态，不属于 level-click intent 的语义（SIGLA-398 AC5）。
  readonly level: Omit<L2Level, "hasMarker"> & {
    readonly total: string;
    readonly totalQuote: string;
  };
  readonly side: "bid" | "ask";
  readonly column: OrderBookLevelColumn;
  readonly unit: OrderBookSizeUnit;
}
export type OrderBookPaneTab = "orderbook" | "trades" | "chat";
