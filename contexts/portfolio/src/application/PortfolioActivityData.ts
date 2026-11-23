import type { Address } from "@sigla/shared-kernel";

import type {
  PortfolioTransferActionKind,
  PortfolioTransferActionToken,
  PortfolioTransferLocation,
} from "../domain/PortfolioActivity";
import type { PortfolioAssetContract } from "../domain/PortfolioAssetContract";
import type { AccountActivityRowIdentity } from "./account-activity/accountActivityProjection";
import type { HistoricalOrderStatus } from "./account-activity/historicalOrderStatus";

/**
 * Spot 余额行（按 USDC 估值降序，估不出值的沉底）。数值口径对齐 web Balances；`null` = 无值语义，
 * 壳印占位，不嗅探字面量。
 */
export interface PortfolioBalanceActivityRow {
  readonly id: string;
  /** token 显示名（Spot Token Display Name，testnet `TZERO` → `USDT`）；只进渲染，定位 token 用 `tokenIndex`。 */
  readonly coin: string;
  /** HL spot token index（`spotMeta.tokens[i].index`）——资产动作（Send 等）按它定位 token。 */
  readonly tokenIndex: number;
  /** HL spot 发布的 token 全称（`spotMeta.tokens[i].fullName`）；未发布为 `null`。 */
  readonly fullName: string | null;
  /** 总量（无单位，按 weiDecimals 向下截断）；token 精度未知为 `null`。 */
  readonly total: string | null;
  /** 可用量 = 总量 − 挂单占用（同 `total` 口径）。 */
  readonly available: string | null;
  /** USDC 估值 `$1,234.56`；无报价为 `null`（不臆造 `$0.00`）。 */
  readonly value: string | null;
  /** `+$10.00 (+20.0%)`；无成本口径（USDC / entryNtl 为 0）或无估值为 `null`。 */
  readonly pnl: string | null;
  readonly pnlTone: "up" | "down" | "neutral";
  readonly contract: PortfolioAssetContract;
}

export interface PortfolioPositionActivityRow {
  readonly id: string;
  readonly coin: string;
  readonly side: "long" | "short";
  readonly leverage: string;
  readonly size: string;
  readonly value: string;
  readonly entry: string;
  readonly mark: string;
  readonly pnl: string;
  readonly pnlTone: "up" | "down" | "neutral";
  readonly liq: string;
  readonly margin: string;
  readonly funding: string;
}

export interface PortfolioOpenOrderActivityRow {
  readonly id: string;
  readonly time: string;
  readonly type: string;
  readonly coin: string;
  readonly direction: string;
  readonly directionSide: "long" | "short";
  readonly size: string;
  readonly orderValue: string;
  readonly price: string;
  /** 挂单是否只减仓（HL `frontendOpenOrders.reduceOnly`）；与 History 行同一套稳定令牌，壳照此穷尽映射。 */
  readonly reduceOnly: "Yes" | "No";
  readonly trigger: string;
}

export interface PortfolioTwapActivityRow {
  readonly id: string;
  readonly coin: string;
  readonly direction: string;
  readonly directionSide: "long" | "short";
  readonly totalSize: string;
  readonly executed: string;
  readonly averagePrice: string;
  readonly elapsed: string;
  readonly runtime: string;
  readonly reduceOnly: string;
  readonly created: string;
}

/**
 * TWAP 母单状态令牌（HL `twapHistory.status`，与 perps `TwapStatus` 同集：含 testnet 实测、官方文档
 * 未列的 `waitingForTrigger` / `stopped`，及 wire 越界值收敛成的 `unknown`）；壳按它穷尽映射文案与状态色。
 */
export type PortfolioTwapHistoryStatus =
  "activated" | "finished" | "terminated" | "error" | "waitingForTrigger" | "stopped" | "unknown";

/**
 * TWAP History 行（SIGLA-834 照 mockup `screen-history.jsx` 重塑，当前只有 mobile 消费）：
 * 表头 `market · direction · TWAP / time` + 右侧状态，KV 数值不带单位——单位（coin）由壳插进
 * 本地化标签（`Total Size (BTC)`）。`null` = 无值语义（零成交没有已成交量与均价），壳弱化并印占位，
 * 不嗅探 `"--"` 字面量。
 */
export interface PortfolioTwapHistoryActivityRow extends AccountActivityRowIdentity {
  readonly id: string;
  /** 数量单位（壳插进 `Total Size (X)`）：perps = coin，spot = base token 显示名。 */
  readonly coin: string;
  /** 来源市场的 canonical 展示名（`BTC-USDC`），同 {@link PortfolioTradeActivityRow.market}；市场未解析退回 coin。 */
  readonly market: string;
  readonly direction: string;
  readonly directionSide: "long" | "short";
  readonly totalSizeValue: string;
  readonly executedSizeValue: string | null;
  readonly averagePriceValue: string | null;
  /** 母单设定总时长，`HH:MM:SS`（照稿 `00:30:00`）。 */
  readonly totalRuntime: string;
  /** 触发价（带触发条件、尚未触发时才有；HL 触发后置 null）。 */
  readonly triggerPriceValue: string | null;
  /** 止价（HL `stopPx`：买单最高价 / 卖单最低价），照稿标签 `Max / Min Price`。 */
  readonly maxMinPriceValue: string | null;
  readonly randomize: "Yes" | "No";
  /** 母单是否只减仓（HL twap state `reduceOnly`）；终态不改变该事实，故 History 行照发。 */
  readonly reduceOnly: "Yes" | "No";
  readonly status: PortfolioTwapHistoryStatus;
  readonly time: string;
}

/**
 * TWAP Fill History 行（SIGLA-835）：与 Trade History 同一张卡的展示行，外加筛选身份
 * （Market / Type / Side 谓词只认它，见 `projectAccountTwap`）。
 */
export type PortfolioTwapFillActivityRow = PortfolioTradeActivityRow & AccountActivityRowIdentity;

export interface PortfolioTradeActivityRow {
  readonly id: string;
  readonly time: string;
  readonly coin: string;
  /**
   * 来源市场的 canonical 展示名（`BTC-USDC` / `HYPE/USDC` / `问题 · 选项`）。
   * 跨 Perps / Spot / Outcomes 的历史里，`coin` 本身不足以区分同名基础资产的现货与永续行。
   */
  readonly market: string;
  readonly direction: string;
  readonly directionSide: "long" | "short";
  /**
   * 成交角色（HL `crossed`：跨过 spread 即 taker，否则 maker）。与 Web Trade History 的 Role 列
   * 及其筛选器同一事实，壳照此穷尽映射到译文——不许从 fee 正负 / 费率反推。
   * SIGLA-831：mobile 新卡不再渲染这个字段（Role 只留作筛选轴），web 表格照旧消费。
   */
  readonly role: "maker" | "taker";
  readonly price: string;
  readonly size: string;
  readonly tradeValue: string;
  readonly fee: string;
  readonly closedPnl: string;
  readonly closedPnlTone: "up" | "down" | "neutral";
  /** L1 tx hash（explorer 跳转用；TWAP 子单为全 0 占位符）。 */
  readonly hash: string;
  /** hash 是否可链 explorer（全 0 占位符不可链）。 */
  readonly hasExplorerLink: boolean;
  /**
   * 是否平仓方向（HL 原生 `closedPnl` ≠ 0）：平仓成交兑现盈亏，开仓成交恒为 0（负手续费另计）。
   * 口径见 portfolio `CONTEXT.md` 的 **Closed PnL** 词条——mobile 新卡据此决定右上显示
   * Closed PNL 还是 `--`，不按 `dir` 字符串猜测方向。
   */
  readonly isClosing: boolean;
  /** 成交额的计价资产：perps 恒 USDC，spot / outcome 各取自己的报价 token。 */
  readonly quoteAsset: string;
  /** 手续费的计价资产（HL `feeToken`）；与 `quoteAsset` 可能不同（spot / outcome 可能以别的 token 计费）。 */
  readonly feeAsset: string;
  /**
   * 无单位数值（SIGLA-831，同 `PortfolioOrderHistoryActivityRow` 的 `*Value` 系列）：
   * 单位由壳插进本地化标签（如 `Size (SOL)` / `Trade Value (USDC)`），故这里只发裸数值，
   * 与上面保留单位的字符串字段（web 表格消费）并存不冲突。
   */
  readonly sizeValue: string;
  readonly tradeValueValue: string;
  readonly feeValue: string;
}

export interface PortfolioFundingActivityRow {
  readonly id: string;
  readonly time: string;
  readonly coin: string;
  /** 来源市场的 canonical 展示名，同 {@link PortfolioTradeActivityRow.market}。 */
  readonly market: string;
  readonly size: string;
  readonly positionSide: string;
  readonly payment: string;
  readonly paymentTone: "up" | "down" | "neutral";
  readonly rate: string;
  /**
   * 无单位数值（SIGLA-832，同 {@link PortfolioTradeActivityRow} 的 `*Value` 系列）：单位由壳插进
   * 本地化标签（`Size (coin)`）或旁注（payment 恒 USDC）。`paymentValue` 显式带 `+`/`-` 号。
   */
  readonly sizeValue: string;
  readonly paymentValue: string;
}

/**
 * 历史订单额的展示判别（SIGLA-1118）：`value` = 无单位格式化值；`market` = 触发市价单
 * （订单价值不可确定，印 `Market`）；`none` = 无值（协议零 size / 整仓 TP/SL），印占位符。
 * 壳按 `kind` 分支，不嗅探 `"Market"` / `"--"` 字面量。
 */
export type AccountOrderValue =
  | { readonly kind: "value"; readonly value: string }
  | { readonly kind: "market" }
  | { readonly kind: "none" };

export interface PortfolioOrderHistoryActivityRow {
  readonly id: string;
  readonly time: string;
  readonly type: string;
  readonly coin: string;
  /** 来源市场的 canonical 展示名，同 {@link PortfolioTradeActivityRow.market}。 */
  readonly market: string;
  readonly direction: string;
  readonly directionSide: "long" | "short";
  readonly size: string;
  readonly filledSize: string;
  readonly orderValue: string;
  readonly price: string;
  /**
   * 只减仓（HL perps `reduceOnly`）。`null` = **该来源不发布这条事实**（spot / outcome 的
   * historicalOrders 没有这个字段），壳须印占位符——当成 `No` 等于凭空断言「这不是只减仓单」。
   */
  readonly reduceOnly: "Yes" | "No" | null;
  readonly triggerCondition: string;
  readonly tpsl: string;
  readonly status: HistoricalOrderStatus;
  /** 细分原因（HL 原始 status）；`null` = 官方无 tooltip。 */
  readonly statusReason: string | null;
  readonly rawStatus: string;
  readonly orderId: string;
  /**
   * Order Value 的计价资产符号（perps 恒 USDC，spot / outcome 各取自己的报价 token）。
   * SIGLA-830：mobile 新卡把单位挪进本地化标签（如 `Order Value (USDC)`），故需要裸符号；
   * 上面的 `orderValue` 保留单位不变，web 表格照旧消费，两套并存不冲突。
   */
  readonly quoteAsset: string;
  /** 无单位限价；`null` = 市价单（无限价），壳据此显示本地化 `Market` 占位（SIGLA-830）。 */
  readonly priceValue: string | null;
  /** 无单位数量；`null` = 无值（协议零值哨兵，含整仓 TP/SL，官方印 `--`）。 */
  readonly sizeValue: string | null;
  /** 无单位已成交数量；`null` = 无值。 */
  readonly filledSizeValue: string | null;
  /** 订单额三态（无单位值 / 触发市价单 / 无值），壳按 `kind` 印本地化文案（SIGLA-1118）。 */
  readonly orderValueCell: AccountOrderValue;
  /** 触发条件；`null` = 非触发单，壳整行隐藏。 */
  readonly triggerConditionValue: string | null;
  /** 附腿 TP/SL 缩写；`null` = 无附腿，壳整行隐藏。 */
  readonly tpslValue: string | null;
}

export interface PortfolioInterestActivityRow {
  readonly id: string;
  readonly time: string;
  /** token 显示名（Spot Token Display Name）。 */
  readonly token: string;
  /** 借款付息，−borrow（同官方与 Earn Interest tab 口径）。 */
  readonly paid: string;
  readonly paidTone: "up" | "down" | "neutral";
  readonly earned: string;
  readonly earnedTone: "up" | "down" | "neutral";
  /** 显式带符号的无单位计提额（SIGLA-832 mobile 卡，单位 = `token`）；0 为占位符。 */
  readonly earnedValue: string;
}

export interface PortfolioTransferActivityRow {
  readonly id: string;
  readonly time: string;
  readonly status: string;
  readonly statusTone: "up" | "warn";
  /**
   * Action 列的稳定令牌（SIGLA-1286，取代原先在 infrastructure 里拼好的英文文案）：
   * 壳按令牌查自己的本地化表（同 `PortfolioTwapHistoryStatus` 的令牌→文案口径），不直接渲染。
   */
  readonly action: PortfolioTransferActionToken;
  /** Action 筛选轴的稳定令牌（SIGLA-833/1286）：壳筛选只认它，不反向解析 `action` 展示串。 */
  readonly actionKind: PortfolioTransferActionKind;
  /** Source / Destination 的位置令牌（SIGLA-1286，取代原先塞进列里的短地址）；壳按令牌本地化。 */
  readonly source: PortfolioTransferLocation;
  readonly destination: PortfolioTransferLocation;
  /** 对方地址（HL 原生 user/destination 取非当前用户一端）；无对方地址语义的 delta 为 `null`。 */
  readonly counterpartyAddress: Address | null;
  /** 带符号、带资产单位的账户价值变动展示串（原生数量，不折美元，SIGLA-1286）。 */
  readonly valueChange: string;
  readonly valueChangeTone: "up" | "down" | "neutral";
  readonly fee: string;
  /** L1 tx hash（HL `userNonFundingLedgerUpdates` 原生携带），explorer 跳转用。 */
  readonly hash: string;
  /** hash 是否可链 explorer（全 0 占位符不可链）。 */
  readonly hasExplorerLink: boolean;
  /**
   * 桥腿目的 / 源链 explorer tx 链接（SIGLA-1305）；`null` = 非桥腿行，或该行尚未匹配到
   * Across 记录（`status` 为 Pending）——与 `hash`/`hasExplorerLink` 指向的 HL 自身 explorer 独立。
   */
  readonly bridgeExplorerTxUrl: string | null;
  /**
   * 无单位数值（SIGLA-832，同 {@link PortfolioTradeActivityRow} 的 `*Value` 系列）：
   * 账户价值变动显式带符号、原生精度（不折美元，SIGLA-1286）；单位另见 `valueChangeAsset`。
   * 费用单位由壳按 `feeAsset` 插进本地化标签。
   * `feeValue === null` = 该 ledger delta 不携带费用字段（deposit 等），壳印占位符，不断言免费。
   */
  readonly valueChangeValue: string;
  /** `valueChangeValue` 的计价资产显示名（mobile `SignedAmount` 的 `unit` 槛单独消费）。 */
  readonly valueChangeAsset: string;
  readonly feeValue: string | null;
  readonly feeAsset: string;
}

export interface PortfolioActivityData {
  readonly balances: ReadonlyArray<PortfolioBalanceActivityRow>;
  readonly positions: ReadonlyArray<PortfolioPositionActivityRow>;
  readonly openOrders: ReadonlyArray<PortfolioOpenOrderActivityRow>;
  readonly twap: ReadonlyArray<PortfolioTwapActivityRow>;
  readonly tradeHistory: ReadonlyArray<PortfolioTradeActivityRow>;
  readonly fundingHistory: ReadonlyArray<PortfolioFundingActivityRow>;
  readonly orderHistory: ReadonlyArray<PortfolioOrderHistoryActivityRow>;
  readonly interest: ReadonlyArray<PortfolioInterestActivityRow>;
  readonly transfers: ReadonlyArray<PortfolioTransferActivityRow>;
}
