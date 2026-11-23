// `hl__modify_order` 的线上契约（SIGLA-1837，spec `docs/bot/tool-architecture.md` §6.2）。零运行时依赖（除常量）：本文件经 `.` 门
// 进两壳，确认卡按 `HlModifyIntent` + `HlModifyPreview` 渲染、回执按 `HlModifyResult` 渲染，都不读模型的复述。
// 数值一律十进制字符串；`from` 是 HL 原值（`frontendOpenOrders`），`to` / 预览是发给 HL 的 wire 值（5 位有效数字 / `szDecimals`）。
// 判官：https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/exchange-endpoint#modify-multiple-orders ·
// 实测 docs/spikes/hl-modify-trailing-tpsl/FINDINGS.md（一律 `batchModify`、不带 `always_place`，oid 换新）

import type { HlOrderErrorCode, HlOrderMarketType, HlOrderSide } from "./hlOrderProtocol";

export const HL_MODIFY_ORDER_TOOL = "hl__modify_order";

/** 被改的单是哪一类：普通限价挂单 / 触发单（止盈止损，市价或限价触发）。 */
export type HlModifyOrderKind = "limit" | "trigger";

/** 一笔改单（意图里的快照项）：建意图那一刻读到的原单要素 + 要改成什么。 */
export interface HlModifyTarget {
  /** 原单 oid（cloid 入参在建意图时就解析成 oid）。 */
  readonly oid: number;
  readonly marketType: HlOrderMarketType;
  /** HL wire coin（perp ticker / spot `@N`）。 */
  readonly coin: string;
  /** `/exchange` 的 asset id（perp = 主 DEX 下标，spot = 10000 + spot index）。 */
  readonly asset: number;
  /** 给人看的市场名（spot token 名过白名单清洗，不过即用 wire coin）。 */
  readonly label: string;
  readonly side: HlOrderSide;
  /** HL 的 `orderType` 原值（`Limit` / `Stop Market` / `Take Profit Limit` …）。 */
  readonly orderType: string;
  readonly kind: HlModifyOrderKind;
  /** 触发单：tp / sl 与是否市价触发；限价挂单为 null。 */
  readonly tpsl: "tp" | "sl" | null;
  readonly isMarket: boolean;
  readonly reduceOnly: boolean;
  /** 整仓 TP/SL（`positionTpsl`，`sz` 0 = 跟随整仓）：只能改触发价，数量恒 0。 */
  readonly isPositionTpsl: boolean;
  /** 原单的 cloid（改后新单沿用它；没有为 null，执行时给新单配一个派生 cloid）。 */
  readonly cloid: string | null;
  readonly from: {
    readonly limitPx: string;
    /** 剩余未成交量（整仓 TP/SL 为 "0"）。 */
    readonly size: string;
    readonly triggerPx: string | null;
  };
  /** 要改成的值（入参原样，人类单位）；不改的为 null。 */
  readonly to: {
    readonly limitPx: string | null;
    readonly size: string | null;
    readonly triggerPx: string | null;
  };
}

/**
 * 写意图 `WriteIntent`（HL `batchModify`）：`intentHash` 按它算。按原 oid 升序：同一批改单不论模型列的先后都是同一意图。
 * 一次改单 = 1 个 `batchModify` action（1 笔也用它：单笔 `modify` 成功只回 `default`、拿不到新 oid）。
 */
export interface HlModifyIntent {
  readonly venue: "hl";
  readonly network: "mainnet" | "testnet";
  /** 被代理账户（master，小写）。 */
  readonly account: string;
  readonly action: "modify";
  readonly targets: readonly HlModifyTarget[];
}

/** 一笔改单的报价（与 `targets` 同序）：发给 HL 的新单 wire 值 + 风控口径。 */
export interface HlModifyQuoteRow {
  readonly oid: number;
  readonly markPx: string;
  /** 新单的限价（市价触发单 = 新触发价按原单的滑点比例推出的保护价）。 */
  readonly limitPx: string;
  readonly size: string;
  readonly triggerPx: string | null;
  /** 新单 size × 参考价（限价单按限价、触发单按触发价），USD 2 位；整仓 TP/SL 为 null。 */
  readonly notionalUsd: string | null;
  /** 相对原单剩余部分的 notional 增量（只算非 reduce-only 的单，减少记 0），USD 2 位。 */
  readonly addedNotionalUsd: string;
  /** 限价对 mark 的不利偏离（买高于 mark / 卖低于 mark 为正），百分数 4 位；触发单为 null。 */
  readonly adverseDeviationPct: string | null;
}

/** 报价归一的展示快照：确认卡与回执都读它。 */
export interface HlModifyQuote {
  readonly asOf: string;
  readonly rows: readonly HlModifyQuoteRow[];
  /** 全部行的 `addedNotionalUsd` 之和（计入当日累计 notional / Routine 预算）。 */
  readonly addedNotionalUsd: string;
  /** 开仓方向的行里最大的新单 notional（对单笔 notional 上限）；全是 reduce-only 为 "0"。 */
  readonly maxOrderNotionalUsd: string;
  /** perp 才有：涉及开仓方向的币里最高的当前杠杆。 */
  readonly leverage: number | null;
}

export type HlModifyPreview = HlModifyQuote;

/**
 * 每笔改单的结论：
 * - `modified`：改成了（原单撤掉、新单挂上，`newOid`）；
 * - `not_open`：改之前原单已成交 / 已撤 / 已触发（HL `Cannot modify canceled or filled order`，`hlStatus` 是原单状态）；
 * - `rejected_kept`：HL 拒了新单，原单仍挂着；
 * - `rejected_cancelled`：**原单已被撤掉、新单没挂上**（如新价越过盘口被 post-only 拒），要明确告诉用户；
 * - `unknown`：结论未确认。
 */
export const HL_MODIFY_TARGET_STATUSES = [
  "modified",
  "not_open",
  "rejected_kept",
  "rejected_cancelled",
  "unknown",
] as const;
export type HlModifyTargetStatus = (typeof HL_MODIFY_TARGET_STATUSES)[number];

export interface HlModifyTargetOutcome {
  readonly oid: number;
  readonly status: HlModifyTargetStatus;
  readonly newOid: number | null;
  /** HL 的逐笔 error 原句（截断）；没有为 null。 */
  readonly hlMessage: string | null;
  /** 原单回读到的 HL 状态（`filled` / `canceled` …）；读不到为 null。 */
  readonly hlStatus: string | null;
}

export type HlModifyErrorCode =
  | HlOrderErrorCode
  | "invalid_input"
  | "connector_rate_limited"
  | "connector_unavailable"
  | "internal";

/** 执行结果（`Approval.result`）。`ok` = HL 受理了 `batchModify`（各笔结论逐个看 `targets`，可能部分失败）。 */
export type HlModifyResult =
  | {
      readonly ok: true;
      readonly targets: readonly HlModifyTargetOutcome[];
      readonly quote: HlModifyQuote;
      readonly message: string;
    }
  | {
      readonly ok: false;
      readonly error: HlModifyErrorCode;
      /** 发出过才有（逐笔结论）；执行前就失败的为 null。 */
      readonly targets: readonly HlModifyTargetOutcome[] | null;
      readonly quote: HlModifyQuote | null;
      readonly message: string;
    };
