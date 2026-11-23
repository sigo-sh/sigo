// `hl__place_order` 的线上契约（SIGLA-1832，ADR-0218 §1，spec `docs/bot/tool-architecture.md` §6.2）。零运行时依赖：本文件经
// `.` 门进两壳，确认卡按 `HlOrderIntent` + `HlOrderQuote` 渲染、回执卡按 `HlOrderResult` 渲染，都不读模型的复述。
// 数值一律十进制字符串、人类单位；价格 / 数量是**发给 HL 的 wire 值**（5 位有效数字 / `szDecimals` 换算后），USD 2 位、比率 4 位。

import type {
  MarketType,
  OrderSide,
  OrderType,
} from "../../../domain/value-objects/write/writeIntentShape";

export const HL_PLACE_ORDER_TOOL = "hl__place_order";
/** 平仓（SIGLA-1836）：同一份 `order` 意图（reduce-only 市价 IOC），数量按批准那一刻的仓位 × `closeFraction` 现算。 */
export const HL_CLOSE_POSITION_TOOL = "hl__close_position";
/** 走 `order` 写管线的 tool（下单 + 平仓）：同一种意图 / 报价 / 结果，同一种确认卡。 */
export const HL_ORDER_TOOLS = [HL_PLACE_ORDER_TOOL, HL_CLOSE_POSITION_TOOL] as const;
export type HlOrderToolName = (typeof HL_ORDER_TOOLS)[number];

export type HlOrderSide = OrderSide;
export type HlOrderType = OrderType;
/** HL limit 单的 time-in-force（https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/exchange-endpoint#place-an-order）。 */
export type HlOrderTif = "Gtc" | "Alo" | "Ioc";
export type HlOrderMarketType = MarketType;

/**
 * 写意图 `WriteIntent`（HL `order`）：规范化后的经济参数，`intentHash` 就按它算——参数变即新意图、旧审批不适用。
 * `coin` 是 HL wire 标识（perp ticker / spot universe name `@N`）。`size` / `notionalUsd` / `closeFraction` 恰有一个非 null。
 */
export interface HlOrderIntent {
  readonly venue: "hl";
  readonly network: "mainnet" | "testnet";
  /** 被代理账户（master，小写）。 */
  readonly account: string;
  readonly action: "order";
  readonly marketType: HlOrderMarketType;
  readonly coin: string;
  /** 给人看的市场名：perp = ticker，spot = `BASE/QUOTE`（HIP-1 token 名已过白名单清洗，不过即用 `coin`）。 */
  readonly label: string;
  readonly side: HlOrderSide;
  /** base 数量（人类单位）。 */
  readonly size: string | null;
  /** 按 quote（perp USDC / spot 限 USDC pair）计的目标金额；报价阶段按价格换成数量。 */
  readonly notionalUsd: string | null;
  readonly orderType: HlOrderType;
  /** 限价（market 单为 null：服务端按价格保护定限价）。 */
  readonly limitPx: string | null;
  /** 仅策略部署的独立突破开仓；与随单止盈止损分开。 */
  readonly triggerPx?: string;
  readonly triggerKind?: "tp";
  readonly reversalSize?: string;
  /** market 单恒 `Ioc`。 */
  readonly tif: HlOrderTif;
  readonly reduceOnly: boolean;
  /** perp 专属：随单止盈 / 止损触发价（市价触发、reduce-only、整单数量，grouping `normalTpsl`）。 */
  readonly tpTriggerPx: string | null;
  readonly slTriggerPx: string | null;
  /**
   * 平仓单（`hl__close_position`）：平掉仓位的比例（(0, 1]，1 = 全平）。数量不进意图——报价时按那一刻的仓位现算，仓位变了照样平
   * 「当时的这一比例」；`side` 是建意图时仓位的反向，仓位翻了向 HL 的 reduce-only 会拒。非平仓单为 null。
   */
  readonly closeFraction: string | null;
}

/** 报价归一 `PricedIntent` 的展示快照：确认卡与回执都读它。 */
export interface HlOrderQuote {
  /** 读行情的时刻（ISO）。 */
  readonly asOf: string;
  readonly markPx: string;
  /** 发给 HL 的限价（market 单 = mark ± 价格保护后的 IOC 限价）。 */
  readonly price: string;
  /** 发给 HL 的数量（`szDecimals` 截断后）。 */
  readonly size: string;
  /** size × 参考价（limit = 限价，market = mark），USD 2 位。 */
  readonly notionalUsd: string;
  /** 不利方向对 mark 的偏离（买单高于 mark / 卖单低于 mark 为正），百分数 4 位。 */
  readonly adverseDeviationPct: string;
  readonly breakoutTriggerPx?: string;
  readonly breakoutFallback?: "trigger_already_crossed";
  readonly openingNotionalUsd?: string;
  /** perp 才有：该币当前杠杆（`activeAssetData`）与该方向的可开量（base，按限价口径）。 */
  readonly leverage: number | null;
  readonly maxSize: string | null;
  readonly tpTriggerPx: string | null;
  readonly slTriggerPx: string | null;
}

/** 建审批时随 `awaiting_approval` 回给模型 / 卡的预览（`Approval.preview`）。 */
export type HlOrderPreview = HlOrderQuote;

/** HL 拒单与执行前失败的错误码（venue 追加码，ADR-0219 §5 只做加法）。 */
export const HL_ORDER_ERROR_CODES = [
  "delegation_required",
  "trading_paused",
  "price_protection",
  "price_moved",
  "breakout_trigger_unavailable",
  "leverage_above_limit",
  "below_min_notional",
  "market_not_allowed",
  /** 平仓时该币已没有（同方向的）仓位。 */
  "no_position",
  /** 撤单（SIGLA-1836）：点名的单此刻不在挂单里 / `all` 时没有可撤的单。 */
  "order_not_open",
  "no_open_orders",
  /** 改单（SIGLA-1837）：trailing / TWAP / 整仓 TP/SL 改数量等不能改的；新价会立即成交 / 触发、trailing 激活价已越过。 */
  "order_not_modifiable",
  "price_would_cross",
  /** TWAP（SIGLA-1838）：spot 余额不够（HL 下单时不查，子单会陆续失败）。 */
  "insufficient_balance",
  /** 逐仓保证金（SIGLA-1838）：该币仓位是全仓。 */
  "not_isolated",
  /** 杠杆（SIGLA-1838）：有仓位时不能换保证金模式（HL `Cannot switch leverage type with open position.`）。 */
  "margin_mode_locked",
  // 不可关底线（SIGLA-1833）
  "kill_switch",
  "forbidden_action",
  "daily_action_budget",
  "minute_action_limit",
  "daily_loss_limit",
  "daily_loss_unknown",
  "insufficient_margin",
  "no_immediate_match",
  "invalid_price_tick",
  "reduce_only_would_increase",
  "post_only_would_match",
  "builder_fee_not_approved",
  "delegation_invalid",
  "action_expired",
  "order_rejected",
  "submission_unresolved",
] as const;
export type HlOrderErrorCode = (typeof HL_ORDER_ERROR_CODES)[number];

/** 执行结果（`Approval.result`）：成交 / 挂单 / 失败。模型与回执卡同读这一份。 */
export type HlOrderResult =
  | {
      readonly ok: true;
      readonly status: "filled";
      readonly oid: number;
      readonly cloid: string;
      readonly filledSize: string;
      /** HL 回执给的成交均价；驱逐后按 cloid 回读收口的拿不到（`orderStatus` 不带均价）→ null。 */
      readonly avgPx: string | null;
      readonly quote: HlOrderQuote;
      readonly message: string;
    }
  | {
      readonly ok: true;
      readonly status: "resting";
      readonly oid: number;
      readonly cloid: string;
      readonly quote: HlOrderQuote;
      readonly message: string;
    }
  | {
      readonly ok: false;
      readonly error:
        | HlOrderErrorCode
        | "invalid_input"
        | "connector_rate_limited"
        | "connector_unavailable"
        | "internal";
      /** 已登记执行账本的才有（可拿去 `hl__get_orders` 核实）。 */
      readonly cloid: string | null;
      /** `insufficient_margin`：该方向此刻的可开量（base）。 */
      readonly maxSize?: string;
      /** `below_min_notional`：HL 给的最小金额。 */
      readonly minNotionalUsd?: string;
      /** 执行时的报价（执行前就失败的为 null）。 */
      readonly quote: HlOrderQuote | null;
      readonly message: string;
    };
