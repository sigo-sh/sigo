// `hl__set_position_tpsl` 的线上契约（SIGLA-1837，spec `docs/bot/tool-architecture.md` §6.2）。零运行时依赖（除常量）：本文件经
// `.` 门进两壳，确认卡按 `HlPositionTpslIntent` + `HlPositionTpslPreview` 渲染、回执按 `HlPositionTpslResult` 渲染。
// 判官：https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/exchange-endpoint#place-an-order（`positionTpsl`）·
// https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/exchange-endpoint#place-a-trailing-stop-order ·
// 实测 docs/spikes/hl-modify-trailing-tpsl/FINDINGS.md（`activationPx` 方向按 isBuy、已越过即立即激活；positionTpsl 重复下不替换）

import type { HlOrderErrorCode, HlOrderSide } from "./hlOrderProtocol";

export const HL_SET_POSITION_TPSL_TOOL = "hl__set_position_tpsl";

/** trailing 的回撤：百分比（`pct`，如 "2" = 2%）或价差（`px`，USD）。 */
export type HlTrailingRetracement =
  | { readonly kind: "pct"; readonly value: string }
  | { readonly kind: "px"; readonly value: string };

/** 止损腿：固定触发价，或 trailing（回撤 + 可选激活价）。 */
export type HlPositionStop =
  | { readonly kind: "trigger"; readonly triggerPx: string }
  | {
      readonly kind: "trailing";
      readonly retracement: HlTrailingRetracement;
      /** 平多：mark 升到它才开始追踪；平空：跌到它。null = 立即追踪。 */
      readonly activationPx: string | null;
    };

/** 会被这次设置替换掉的现有单（快照）：整仓 TP（设 tp 时）/ 整仓 SL + reduce-only trailing（设 sl 时）。 */
export interface HlPositionTpslReplaced {
  readonly oid: number;
  readonly slot: "tp" | "sl";
  /** HL `orderType` 原值（`Take Profit Market` / `Stop Market` / `Trailing Stop Market` …）。 */
  readonly orderType: string;
  /** 触发价（trailing 未激活为 null）。 */
  readonly triggerPx: string | null;
}

/**
 * 写意图 `WriteIntent`（HL `order` positionTpsl + `trailingStop`，替换时再加一个 `cancel`）：`intentHash` 按它算。只限主 DEX perp、
 * reduce-only、整仓：触发腿 size 0（HL 跟随整仓），trailing 的数量在执行那一刻按 |仓位| 现填（HL 不跟仓位变）。
 */
export interface HlPositionTpslIntent {
  readonly venue: "hl";
  readonly network: "mainnet" | "testnet";
  /** 被代理账户（master，小写）。 */
  readonly account: string;
  readonly action: "position_tpsl";
  readonly coin: string;
  readonly asset: number;
  readonly label: string;
  /** 平仓方向（建意图时仓位的反向）：执行时仓位翻了向即 `no_position`。 */
  readonly side: HlOrderSide;
  readonly tpTriggerPx: string | null;
  readonly sl: HlPositionStop | null;
  /** 按 oid 升序。 */
  readonly replaces: readonly HlPositionTpslReplaced[];
}

/** 报价（展示快照）：发给 HL 的 wire 值。 */
export interface HlPositionTpslQuote {
  readonly asOf: string;
  readonly markPx: string;
  readonly entryPx: string | null;
  /** 此刻的 |仓位|（trailing 的下单数量）。 */
  readonly positionSize: string;
  readonly tpTriggerPx: string | null;
  readonly slTriggerPx: string | null;
  /** trailing 的激活价（wire 值）；不是 trailing / 没给为 null。 */
  readonly activationPx: string | null;
}

export type HlPositionTpslPreview = HlPositionTpslQuote;

/** 新下的一腿的结论。 */
export interface HlPositionTpslLegOutcome {
  readonly slot: "tp" | "sl";
  readonly kind: "trigger" | "trailing";
  /** `placed` = HL 收下了；`rejected` = 拒了（`hlMessage`）；`unknown` = 未确认。 */
  readonly status: "placed" | "rejected" | "unknown";
  readonly oid: number | null;
  readonly hlMessage: string | null;
}

/** 被替换的旧单的结论：撤掉 / 撤前已不在（成交 / 已撤 / 已触发）/ 没撤（新单没下成，保留旧的）/ 未确认。 */
export const HL_TPSL_REPLACED_STATUSES = ["cancelled", "gone", "kept", "unknown"] as const;
export type HlTpslReplacedStatus = (typeof HL_TPSL_REPLACED_STATUSES)[number];

export interface HlPositionTpslReplacedOutcome {
  readonly oid: number;
  readonly status: HlTpslReplacedStatus;
}

export type HlPositionTpslErrorCode =
  | HlOrderErrorCode
  | "invalid_input"
  | "connector_rate_limited"
  | "connector_unavailable"
  | "internal";

/** 执行结果（`Approval.result`）。`ok` = 至少一腿挂上了（逐腿看 `legs`，旧单看 `replaced`）。 */
export type HlPositionTpslResult =
  | {
      readonly ok: true;
      readonly legs: readonly HlPositionTpslLegOutcome[];
      readonly replaced: readonly HlPositionTpslReplacedOutcome[];
      readonly quote: HlPositionTpslQuote;
      readonly message: string;
    }
  | {
      readonly ok: false;
      readonly error: HlPositionTpslErrorCode;
      readonly legs: readonly HlPositionTpslLegOutcome[] | null;
      readonly replaced: readonly HlPositionTpslReplacedOutcome[] | null;
      readonly quote: HlPositionTpslQuote | null;
      readonly message: string;
    };
