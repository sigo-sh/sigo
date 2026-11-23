import type BigNumber from "bignumber.js";

// 账户活动历史行的**平台中立展示投影**（SIGLA-517）。
//
// 🔒 为什么它必须在 application 而不是各壳：`AccountFillRow` / `AccountFundingRow` /
// `AccountHistoricalOrderRow` 是跨 Perps / Spot / Outcomes 的判别联合，每一支的市场实体
// 各有各的格式化 API（perps 有 `formatSizeFormatted`，outcome 只有 `formatSize`；报价资产
// perps 恒 USDC、spot 取 `market.quoteDisplayName`、outcome 取 `market.quoteToken`）。这套分叉写进壳里，
// 就会在 web 表格与 mobile 卡片之间漂成两份口径——同一笔成交在两端印出不同的数量或报价单位。
// 投影做一次，壳只渲染（ADR-0049：金融派生不进 JSX）。
//
// 发布的是既有的 `Portfolio*ActivityRow` 形状，不另开第二套卡片视图模型：mobile History 的卡片
// 组件已经按它渲染，TWAP 子表也在发同一形状。
import {
  formatDateTime,
  formatOfficialQuote,
  formatPercent,
  withThousands,
  type Numeric,
} from "@sigla/shared-kernel";

import type {
  AccountOrderValue,
  PortfolioFundingActivityRow,
  PortfolioOrderHistoryActivityRow,
  PortfolioTradeActivityRow,
} from "../PortfolioActivityData";
import { DASH, directionSide, toneFor, withExplicitSign } from "../portfolioActivityFormat";
import {
  accountActivityDirectionLabel,
  accountActivityTableMarketLabel,
  type AccountFillRow,
  type AccountFundingRow,
  type AccountHistoricalOrderRow,
} from "./accountActivityRows";
import {
  presentHistoricalOrderStatus,
  type HistoricalOrderStatusPresentation,
} from "./historicalOrderStatus";

/**
 * Market execution / 买卖方向的展示文案，与 `projectPortfolioTradingActivity` 的
 * `Close Position` / `Yes` / `N/A` 同属一类：壳无关的裸英文串，壳只渲染不再解释。
 */
const MARKET_EXECUTION = "Market";

/** 成交行的报价资产：perps 恒 USDC，spot / outcome 各取自己的报价 token（spot 取显示名，ADR-0167）。 */
export function accountActivityQuoteAsset(row: AccountFillRow | AccountHistoricalOrderRow): string {
  if (row.type === "perps") return "USDC";
  return row.type === "spot" ? row.market.quoteDisplayName : row.market.quoteToken;
}

/** 数量单位（基础资产；spot 取显示名）。 */
export function accountActivityBaseAsset(row: AccountFillRow | AccountHistoricalOrderRow): string {
  if (row.type === "perps") return row.market.coin;
  return row.type === "spot" ? row.market.baseDisplayName : row.outcomeUnit;
}

/** 手续费的计价资产：perps 恒 USDC；spot / outcome 由成交自己带（HL `feeToken`，spot 映射成显示名）。 */
export function accountActivityFeeAsset(row: AccountFillRow): string {
  if (row.type === "perps") return "USDC";
  return row.type === "spot" ? row.market.tokenDisplayName(row.fill.feeToken) : row.fill.feeToken;
}

/**
 * 成交行净 Closed PNL（quote 计）。spot 的 fee 可能以 base 计价（买单），折 quote 由 domain 按
 * market.quote 判定；perps / outcome fee 恒 quote，沿用 entity 的净额（SIGLA-1242）。
 * 表格 / CSV / 卡 / 排序同源，别在壳里重算。
 */
export function accountFillNetClosedPnl(row: AccountFillRow): BigNumber {
  return row.type === "spot" ? row.fill.netClosedPnl(row.market.quote) : row.fill.netClosedPnl;
}

/**
 * 成交行 Fee 数值串（无单位）：spot 且 fee 以 base 计价时按 base weiDecimals 印（PURR `0.00210`，
 * 对齐官方）；其余维持 4dp（SIGLA-726 裁决）。weiDecimals 未知时退回 4dp。
 */
export function accountFillFeeValue(row: AccountFillRow): string {
  const digits =
    row.type === "spot" && !row.fill.isFeeInQuote(row.market.quote)
      ? (row.market.baseWeiDecimals ?? 4)
      : 4;

  return withThousands(row.fill.totalFee.toFixed(digits));
}

/** 数量展示值 + 单位；缺失哨兵（`--`）不加单位。 */
function withBaseAsset(value: string, row: AccountFillRow | AccountHistoricalOrderRow): string {
  return value === DASH ? DASH : `${value} ${accountActivityBaseAsset(row)}`;
}

function fillPrice(row: AccountFillRow): string {
  return row.market.formatOfficialPriceFormatted(row.fill.price);
}

function fillSize(row: AccountFillRow): string {
  // outcome 市场没有 `formatSizeFormatted`（份额无千分位需求），退到 `formatSize`。
  return row.type === "outcomes"
    ? row.market.formatSize(row.fill.size)
    : row.market.formatSizeFormatted(row.fill.size);
}

/**
 * 成交额展示值。
 *
 * 三类（perps / spot / outcome）都是 HL 快照直读的只读值、不会被再提交 → 「镜像权威值」门
 * （HALF_UP，ADR-0132 决策 1）。
 *
 * ⚠️ 方向的实证口径：`docs/spikes/hl-display-rounding/FINDINGS.md` 实测的是官方 HL 前端的
 * **perps 六字段**，spot / outcome 的 Trade Value 逐字段未单独取样——三者权威源同为官方 HL 前端，
 * 故按 ADR-0132 决策 2「权威源随 context 变」判为同向。**上生产前的 testnet QA 要对这两列各取一个
 * 半位样本与官方逐位对账**；若实测不同向，按 ADR 决策 2 的约束由市场实体提供方向，**不得**回落成
 * callsite 可选参、也不得新增第五道门。（非-HL 的 `contexts/prediction` 另有 SIGLA-740 的 spike。）
 */
function fillValue(row: AccountFillRow): string {
  return formatOfficialQuote(row.fill.tradeValue);
}

/** 无单位数量；`null` = 协议零值哨兵，无值（SIGLA-830：mobile 新卡按此发「无值」语义）。 */
function orderSizeValue(row: AccountHistoricalOrderRow): string | null {
  if (row.order.size.isZero()) return null;
  return row.type === "outcomes"
    ? row.market.formatSize(row.order.size)
    : row.market.formatSizeFormatted(row.order.size);
}

function orderSize(row: AccountHistoricalOrderRow): string {
  return orderSizeValue(row) ?? DASH;
}

function orderFilledSizeValue(row: AccountHistoricalOrderRow): string | null {
  if (row.order.filledSize.isZero()) return null;
  return row.type === "outcomes"
    ? row.market.formatSize(row.order.filledSize)
    : row.market.formatSizeFormatted(row.order.filledSize);
}

function orderFilledSize(row: AccountHistoricalOrderRow): string {
  return orderFilledSizeValue(row) ?? DASH;
}

const NO_ORDER_VALUE: AccountOrderValue = { kind: "none" };
const MARKET_ORDER_VALUE: AccountOrderValue = { kind: "market" };

/**
 * 历史订单额（无单位）：已成往事、不会被再提交 → 只读对账，「镜像权威值」门。
 * 方向口径同 {@link fillValue}。
 *
 * 三态与 Open Orders 投影（`projectPortfolioTradingActivity`）同口径（SIGLA-1118）：
 * - 协议零 size（Filled 行 / 整仓 TP/SL）→ 无值；
 * - perps 触发市价单（Stop / Take Market）→ `market`：HL 下发的 limitPx 只是滑点保护价，
 *   订单价值不可确定，官方在有剩余量的行上印 `Market`
 *   （https://hyperliquid.gitbook.io/hyperliquid-docs/trading/order-types）；
 * - 其余 → size × limit。
 * 执行价语义只认实体已发布的谓词（perps `executionPrice` / spot·outcome `hasLimitPrice`），
 * 不按 `orderType` 字符串自行判断。
 */
function orderValueCell(row: AccountHistoricalOrderRow): AccountOrderValue {
  if (row.order.size.isZero()) return NO_ORDER_VALUE;
  if (row.type === "perps") {
    if (row.order.closesEntirePosition) return NO_ORDER_VALUE;
    if (row.order.executionPrice.kind === "market") return MARKET_ORDER_VALUE;
  } else if (!row.order.hasLimitPrice) {
    // spot / outcome 市价单（FrontendMarket，`orderType: "Market"`）：limitPx 只是滑点保护价，
    // 官方 Order Value 印 `Market`（SIGLA-1244）。判据 `hasLimitPrice` 与 perps 同名同语义。
    return MARKET_ORDER_VALUE;
  }
  const orderValue = row.order.orderValue;
  if (orderValue === undefined) return NO_ORDER_VALUE;
  return { kind: "value", value: formatOfficialQuote(orderValue) };
}

/** 带单位的字符串口径（`PortfolioOrderHistoryActivityRow.orderValue`）。 */
function orderValueText(row: AccountHistoricalOrderRow, cell: AccountOrderValue): string {
  switch (cell.kind) {
    case "value":
      return `${cell.value} ${accountActivityQuoteAsset(row)}`;
    case "market":
      return MARKET_EXECUTION;
    case "none":
      return DASH;
  }
}

/** 无单位限价；`null` = 市价单（无限价）。 */
function orderPriceValue(row: AccountHistoricalOrderRow): string | null {
  if (!row.order.hasLimitPrice) return null;
  return row.market.formatOfficialPriceFormatted(row.order.limitPrice);
}

function orderPrice(row: AccountHistoricalOrderRow): string {
  return orderPriceValue(row) ?? MARKET_EXECUTION;
}

export const accountFillFormat = {
  price: fillPrice,
  size: fillSize,
  baseAsset: accountActivityBaseAsset,
  value: fillValue,
};

export const accountOrderFormat = {
  size: orderSize,
  filledSize: orderFilledSize,
  value: orderValueCell,
  price: orderPrice,
};

/**
 * 历史订单行 → 官方 Status 列（主文案 + 细分原因），perps / spot / outcomes 同一条规则。
 * 映射表见 `historicalOrderStatus.ts`（官方前端 `hse`）。
 */
export function presentAccountOrderStatus(
  row: AccountHistoricalOrderRow,
): HistoricalOrderStatusPresentation {
  return presentHistoricalOrderStatus(row.order.status, row.order.size);
}

/** `null` = 无附腿（或非 perps 来源，该事实只有 perps 读模型发布，SIGLA-516）。 */
function attachedTpslLabelValue(row: AccountHistoricalOrderRow): string | null {
  if (row.type !== "perps") return null;
  const hasTakeProfit = row.order.attachedTpslLegs.some((leg) => leg.kind === "takeProfit");
  const hasStopLoss = row.order.attachedTpslLegs.some((leg) => leg.kind === "stopLoss");
  if (hasTakeProfit && hasStopLoss) return "TP/SL";
  if (hasTakeProfit) return "TP";
  if (hasStopLoss) return "SL";
  return null;
}

/** 成交行 → 卡片 / 表格视图模型（跨 Perps / Spot / Outcomes）。 */
export function presentAccountFillRow(
  row: AccountFillRow,
  locale: string,
): PortfolioTradeActivityRow {
  const { fill } = row;
  const quoteAsset = accountActivityQuoteAsset(row);
  const feeAsset = accountActivityFeeAsset(row);
  // 每个无单位数值只算一次，字符串字段（web 表格）与 mobile 新卡的 `*Value` 字段共用同一份结果
  // （同 SIGLA-830 对历史订单行的处理，不重复触发 BigNumber 格式化）。
  const sizeValue = fillSize(row);
  const tradeValueValue = fillValue(row);
  const feeValue = accountFillFeeValue(row);
  const netClosedPnl = accountFillNetClosedPnl(row);
  return {
    // 身份取 domain 的 `key`（完整 wire fingerprint）而不是 tid：HL 的 tid 在 liquidation
    // fills 里会退化成 0，同一毫秒的多笔清算成交会撞成同一个 React key。前缀 type
    // 是为了跨 context 也不撞。
    id: `${row.type}-${fill.key}`,
    time: formatDateTime(fill.timestamp, locale),
    coin: accountActivityBaseAsset(row),
    market: row.marketLabel,
    direction: fill.directionLabel,
    directionSide: directionSide(fill.directionLabel, fill.isBuy),
    // 角色是 domain 已发布的 canonical 值（源头 HL `crossed`），投影原样转发。
    role: row.role,
    price: fillPrice(row),
    size: `${sizeValue} ${accountActivityBaseAsset(row)}`,
    tradeValue: `${tradeValueValue} ${quoteAsset}`,
    fee: `${feeValue} ${feeAsset}`,
    /* eslint-disable-next-line quote-format-gate/no-manual-quote-rounding -- closed PnL 按官方 4dp 印，同上 */
    closedPnl: `${withThousands(netClosedPnl.toFixed(4))} ${quoteAsset}`,
    closedPnlTone: toneFor(netClosedPnl),
    hash: fill.hash,
    hasExplorerLink: fill.hasExplorerLink,
    isClosing: fill.hasRealizedPnl,
    quoteAsset,
    feeAsset,
    sizeValue,
    tradeValueValue,
    feeValue,
  };
}

/** 资金费行 → 卡片视图模型（资金费只有 perps 一个来源）。 */
export function presentAccountFundingRow(
  row: AccountFundingRow,
  locale: string,
): PortfolioFundingActivityRow {
  const { event, market } = row;
  return {
    id: row.id,
    time: formatDateTime(event.time, locale),
    coin: event.coin,
    market: row.marketLabel,
    size: `${market.formatSizeFormatted(event.absSize)} ${event.coin}`,
    positionSide: event.positionSide,
    /* eslint-disable-next-line quote-format-gate/no-manual-quote-rounding -- 资金费按官方 4dp 印，不是 quote 金额的 2dp 展示口径 */
    payment: `${withThousands(event.payment.toFixed(4))} USDC`,
    paymentTone: toneFor(event.payment),
    rate: `${withThousands(formatPercent(event.ratePercent, 4))}%`,
    sizeValue: market.formatSizeFormatted(event.absSize),
    /* eslint-disable-next-line quote-format-gate/no-manual-quote-rounding -- 同 payment：资金费按官方 4dp 印 */
    paymentValue: withExplicitSign(event.payment, withThousands(event.payment.abs().toFixed(4))),
  };
}

/** 是否触发单：perps 走实体判据；spot / outcome 以 wire 为准（非触发单为 `N/A`）。 */
function isTriggerOrder(row: AccountHistoricalOrderRow): boolean {
  return row.type === "perps" ? row.order.isTrigger : row.order.triggerCondition !== "N/A";
}

/** 历史订单行 → 卡片 / 表格视图模型（跨 Perps / Spot / Outcomes）。 */
export function presentAccountHistoricalOrderRow(
  row: AccountHistoricalOrderRow,
  locale: string,
): PortfolioOrderHistoryActivityRow {
  const { order } = row;
  const isPerps = row.type === "perps";
  // 每个字段的无单位数值只算一次，字符串字段（供 web）与 mobile 新字段共用同一份结果，
  // 不重复触发 BigNumber 格式化（SIGLA-830 code review：原实现对同一订单额调用了 3 次）。
  const priceValue = orderPriceValue(row);
  const sizeValue = orderSizeValue(row);
  const filledSizeValue = orderFilledSizeValue(row);
  const orderValueResult = orderValueCell(row);
  const orderStatus = presentAccountOrderStatus(row);
  const tpslValue = attachedTpslLabelValue(row);
  return {
    id: `${row.type}-${String(order.oid)}-${String(order.statusTimestamp)}-${order.status}`,
    time: formatDateTime(order.statusTimestamp, locale),
    type: order.orderType,
    coin: accountActivityBaseAsset(row),
    market: row.marketLabel,
    // 方向标签只有 perps 历史单发布（`Open Long` / `Close Short` 之类的仓位语义）；
    // spot / outcome 没有仓位概念，退到裸买卖串——与本文件其余裸英文串同一口径，
    // 与排序键（`sortOrderHistoryRows`）共用同一派生，避免两处分叉。
    direction: accountActivityDirectionLabel(row),
    directionSide: row.side === "buy" ? "long" : "short",
    size: withBaseAsset(sizeValue ?? DASH, row),
    filledSize: withBaseAsset(filledSizeValue ?? DASH, row),
    orderValue: orderValueText(row, orderValueResult),
    price: priceValue ?? MARKET_EXECUTION,
    // 只减仓是 perps 协议事实；spot / outcome 的 historicalOrders 不发这个字段，
    // 发 `null` 让壳印占位符——把它当成 `No` 等于凭空断言「这不是只减仓单」。
    reduceOnly: isPerps ? (row.order.reduceOnly ? "Yes" : "No") : null,
    // 三类都直出 HL 的 `triggerCondition`（非触发单 wire 值 `N/A`，官方原样印）。
    triggerCondition: row.order.triggerCondition,
    tpsl: tpslValue ?? DASH,
    status: orderStatus.status,
    statusReason: orderStatus.reason,
    rawStatus: order.status,
    orderId: String(order.oid),
    quoteAsset: accountActivityQuoteAsset(row),
    priceValue,
    sizeValue,
    filledSizeValue,
    orderValueCell: orderValueResult,
    triggerConditionValue: isTriggerOrder(row) ? row.order.triggerCondition : null,
    tpslValue,
  };
}

// —— 表格行视图（web 账户活动表格与「Export as CSV」同源）——
//
// 与上面的卡片视图模型共用同一批无单位数值，只多两处表格口径：Market 格印
// `accountActivityTableMarketLabel`（perps 只印 coin），价格保留官方尾零（`2,800.0`，
// FINDINGS「展示约定」，perps / spot 走市场实体的展示门，outcome 实体没有该门沿用共享投影）。
// 卡片视图模型（mobile）不动。

/** 价格保留官方尾零：perps / spot 走市场实体展示门（参考价取价格自身）；outcome 返回 `null` 交回调用方。 */
function officialPriceForDisplay(
  row: AccountFillRow | AccountHistoricalOrderRow,
  price: Numeric,
): string | null {
  return row.type === "outcomes"
    ? null
    : row.market.formatOfficialPriceFormattedForDisplay(price, price);
}

/** 成交行的表格单元格文本（Trade History 表与 CSV 导出共用）。 */
export interface AccountFillTableView {
  readonly marketLabel: string;
  readonly price: string;
  /** 数量 + 基础资产单位。 */
  readonly size: string;
  /** 成交额 + 报价资产单位。 */
  readonly tradeValue: string;
  /** 手续费 + 计价资产单位。 */
  readonly fee: string;
  /** 净 Closed PNL（4dp）+ 报价资产单位。 */
  readonly closedPnl: string;
  readonly closedPnlTone: "up" | "down" | "neutral";
}

export function presentAccountFillTableRow(row: AccountFillRow): AccountFillTableView {
  const quoteAsset = accountActivityQuoteAsset(row);
  const netClosedPnl = accountFillNetClosedPnl(row);
  return {
    marketLabel: accountActivityTableMarketLabel(row),
    price: officialPriceForDisplay(row, row.fill.price) ?? fillPrice(row),
    size: `${fillSize(row)} ${accountActivityBaseAsset(row)}`,
    tradeValue: `${fillValue(row)} ${quoteAsset}`,
    fee: `${accountFillFeeValue(row)} ${accountActivityFeeAsset(row)}`,
    /* eslint-disable-next-line quote-format-gate/no-manual-quote-rounding -- closed PnL 按官方 4dp 印（SIGLA-726 裁决保留 4dp） */
    closedPnl: `${withThousands(netClosedPnl.toFixed(4))} ${quoteAsset}`,
    closedPnlTone: toneFor(netClosedPnl),
  };
}

/** 资金费行的表格单元格文本（Funding History 表与 CSV 导出共用）。 */
export interface AccountFundingTableView {
  readonly marketLabel: string;
  /** 数量 + coin。 */
  readonly size: string;
  /** 只给数值（4dp、带负号）：单位 `USDC` 由壳本地化后拼接。 */
  readonly payment: string;
  readonly paymentTone: "up" | "down" | "neutral";
  readonly rate: string;
}

export function presentAccountFundingTableRow(row: AccountFundingRow): AccountFundingTableView {
  const { event, market } = row;
  return {
    marketLabel: accountActivityTableMarketLabel(row),
    size: `${market.formatSizeFormatted(event.absSize)} ${event.coin}`,
    /* eslint-disable-next-line quote-format-gate/no-manual-quote-rounding -- 资金费按官方 4dp 印（R2 对账 Payment 逐行相同），不是 quote 金额的 2dp 展示口径 */
    payment: withThousands(event.payment.toFixed(4)),
    paymentTone: toneFor(event.payment),
    rate: `${withThousands(formatPercent(event.ratePercent, 4))}%`,
  };
}

/** 历史订单行的表格单元格（Order History 表）。 */
export interface AccountHistoricalOrderTableView {
  readonly marketLabel: string;
  /** 无单位数量；协议零值印 `--`。 */
  readonly size: string;
  readonly filledSize: string;
  /** Order Value 三态（值 / `Market` / 无值），单位由壳拼 `quoteAsset`。 */
  readonly orderValue: AccountOrderValue;
  readonly quoteAsset: string;
  /** 限价（官方尾零）；市价单印 `Market`。 */
  readonly price: string;
  /** 只减仓：perps 才发布该事实，其余来源 `null`（壳印占位符）。 */
  readonly reduceOnly: boolean | null;
  readonly status: HistoricalOrderStatusPresentation["status"];
  readonly statusReason: HistoricalOrderStatusPresentation["reason"];
}

export function presentAccountHistoricalOrderTableRow(
  row: AccountHistoricalOrderRow,
): AccountHistoricalOrderTableView {
  const { status, reason } = presentAccountOrderStatus(row);
  return {
    marketLabel: accountActivityTableMarketLabel(row),
    size: orderSize(row),
    filledSize: orderFilledSize(row),
    orderValue: orderValueCell(row),
    quoteAsset: accountActivityQuoteAsset(row),
    // 市价单（无真实限价，三类同一谓词）沿用共享投影的 `Market`。
    price: !row.order.hasLimitPrice
      ? orderPrice(row)
      : (officialPriceForDisplay(row, row.order.limitPrice) ?? orderPrice(row)),
    reduceOnly: row.type === "perps" ? row.order.reduceOnly : null,
    status,
    statusReason: reason,
  };
}

/** 表格行视图：行 + 已格式化的单元格文本（列定义只读 `row.view.*`，不在壳里逐行调格式化）。 */
export type AccountFillTableRow = AccountFillRow & { readonly view: AccountFillTableView };
export type AccountFundingTableRow = AccountFundingRow & { readonly view: AccountFundingTableView };
export type AccountHistoricalOrderTableRow = AccountHistoricalOrderRow & {
  readonly view: AccountHistoricalOrderTableView;
};

export function presentAccountFillTableRows(
  rows: ReadonlyArray<AccountFillRow>,
): ReadonlyArray<AccountFillTableRow> {
  return rows.map((row) => ({ ...row, view: presentAccountFillTableRow(row) }));
}

export function presentAccountFundingTableRows(
  rows: ReadonlyArray<AccountFundingRow>,
): ReadonlyArray<AccountFundingTableRow> {
  return rows.map((row) => ({ ...row, view: presentAccountFundingTableRow(row) }));
}

export function presentAccountHistoricalOrderTableRows(
  rows: ReadonlyArray<AccountHistoricalOrderRow>,
): ReadonlyArray<AccountHistoricalOrderTableRow> {
  return rows.map((row) => ({ ...row, view: presentAccountHistoricalOrderTableRow(row) }));
}
