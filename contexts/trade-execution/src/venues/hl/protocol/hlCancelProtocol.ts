// `hl__cancel_orders` 的线上契约（SIGLA-1836，spec `docs/bot/tool-architecture.md` §6.2）。零运行时依赖（除常量）：本文件经
// `.` 门进两壳，确认卡按 `HlCancelIntent` + `HlCancelPreview` 渲染、回执按 `HlCancelResult` 渲染，都不读模型的复述。
// 数值一律十进制字符串、HL 原值（价格 / 数量照 `frontendOpenOrders` / `twapHistory`）。
// 判官：https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/exchange-endpoint#cancel-order-s ·
// https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/exchange-endpoint#cancel-a-twap-order

import type { HlOrderErrorCode, HlOrderMarketType, HlOrderSide } from "./hlOrderProtocol";

export const HL_CANCEL_ORDERS_TOOL = "hl__cancel_orders";

/**
 * 一个撤单目标（意图里的快照项）：挂单按 oid、运行中的 TWAP 按 twapId；`asset` 是 `/exchange` 的 asset id（perp = 主 DEX
 * 下标，spot = 10000 + spot index）。cloid 入参在建意图时就解析成 oid——一次撤单只发一个 `cancel` action（外加每个 TWAP
 * 一个 `twapCancel`），不混发 `cancelByCloid`。
 */
export type HlCancelTarget =
  | {
      readonly kind: "order";
      readonly marketType: HlOrderMarketType;
      /** HL wire coin（perp ticker / spot `@N`）。 */
      readonly coin: string;
      readonly asset: number;
      readonly oid: number;
    }
  | {
      readonly kind: "twap";
      readonly marketType: HlOrderMarketType;
      readonly coin: string;
      readonly asset: number;
      readonly twapId: number;
    };

/**
 * 写意图 `WriteIntent`（HL `cancel` / `twapCancel`）：`intentHash` 按它算。`all` 在建意图那一刻展开成 oid / twapId 快照写进
 * `targets`——批准时只撤快照里的，之后新挂的单不会被带走。
 */
export interface HlCancelIntent {
  readonly venue: "hl";
  readonly network: "mainnet" | "testnet";
  /** 被代理账户（master，小写）。 */
  readonly account: string;
  readonly action: "cancel";
  /** 模型怎么点的：逐笔列出 / `all`（已展开）。 */
  readonly selection: "orders" | "all";
  /** `all` 的市场过滤（请求的 coin，规范成 wire coin）；没给 = 主 DEX perp + spot 全部。逐笔时为 null。 */
  readonly coinFilter: string | null;
  /** 按 (kind, id) 升序：同一批单不论模型列的先后都是同一意图。 */
  readonly targets: readonly HlCancelTarget[];
}

/** 确认卡上一行（与 `targets` 同序）：建意图那一刻读到的订单要素。 */
export interface HlCancelRow {
  readonly kind: "order" | "twap";
  /** oid 或 twapId。 */
  readonly id: number;
  readonly marketType: HlOrderMarketType;
  /** 给人看的市场名：perp = ticker，spot = `BASE/QUOTE`（token 名过白名单清洗，不过即用 wire coin）。 */
  readonly label: string;
  readonly side: HlOrderSide;
  /** HL 的 `orderType`（`Limit` / `Stop Market` / `Take Profit Limit` …）；TWAP 为 null。 */
  readonly orderType: string | null;
  readonly limitPx: string | null;
  readonly triggerPx: string | null;
  /** 挂单 = 剩余未成交量；TWAP = 母单总量（base）。 */
  readonly size: string;
  readonly reduceOnly: boolean;
}

/** 建审批时随 `awaiting_approval` 回给模型 / 卡的预览（`Approval.preview`）。 */
export interface HlCancelPreview {
  readonly asOf: string;
  readonly rows: readonly HlCancelRow[];
}

/**
 * 每个目标撤完的结论：
 * - `cancelled`：这次撤掉了（`filledSize` 非 0 = 撤之前已部分成交）；
 * - `filled`：撤之前已全部成交；
 * - `already_cancelled`：撤之前已被撤（用户 / HL 自己撤的：保证金不足、reduce-only、兄弟单成交……，`hlStatus` 是 HL 原值）；
 * - `triggered`：触发单撤之前已触发、变成了另一笔单；
 * - `still_open`：撤单没生效，仍挂着（结果未知后回读到的）；
 * - `unknown`：查不到结论。
 */
export const HL_CANCEL_TARGET_STATUSES = [
  "cancelled",
  "filled",
  "already_cancelled",
  "triggered",
  "still_open",
  "unknown",
] as const;
export type HlCancelTargetStatus = (typeof HL_CANCEL_TARGET_STATUSES)[number];

export interface HlCancelTargetOutcome {
  readonly kind: "order" | "twap";
  readonly id: number;
  readonly status: HlCancelTargetStatus;
  /** 已成交量（base）：挂单 = 原始量 − 剩余量，TWAP = 子单累计；读不到为 null。 */
  readonly filledSize: string | null;
  /** HL `orderStatus` 的原状态（TWAP 为 `twapHistory` 状态）；读不到为 null。 */
  readonly hlStatus: string | null;
}

export type HlCancelErrorCode =
  | HlOrderErrorCode
  | "invalid_input"
  | "connector_rate_limited"
  | "connector_unavailable"
  | "internal";

/** 执行结果（`Approval.result`）。`ok` = HL 受理了撤单 action（各目标的结论逐个看 `targets`）。 */
export type HlCancelResult =
  | {
      readonly ok: true;
      readonly targets: readonly HlCancelTargetOutcome[];
      readonly message: string;
    }
  | {
      readonly ok: false;
      readonly error: HlCancelErrorCode;
      /** 发出过才有（按快照回读的各目标现状）；执行前就失败的为 null。 */
      readonly targets: readonly HlCancelTargetOutcome[] | null;
      readonly message: string;
    };

/** 撤单在执行账本里的 `request`（SIGLA-1836）：1 个 `cancel` + 每个 TWAP 一个 `twapCancel`，用量口径按 `actions` 计（`tradingUsage.ts`）。 */
export interface HlCancelExecutionRequest {
  readonly kind: "cancel";
  readonly targets: readonly HlCancelTarget[];
  readonly actions: number;
}
