/**
 * 现货 TWAP 母单状态（HL `TwapState`；`twapStates` 订阅项与 `twapHistory` 条目共形）。
 * `side` 已由 infra mapper 从 HL "B"/"A" 归一为 "buy"/"sell"。
 * ⚠️ HL 无均价字段——均价 = `executedNtl ÷ executedSz`，在 `SpotTwapOrder` entity 派生。
 * `coin` 为 spot pair identifier（`@{index}` 或 `PURR/USDC`），**不是**显示名。
 * @see https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint
 */
export interface SpotTwapStateDto {
  readonly coin: string;
  readonly side: "buy" | "sell";
  /** TWAP 总量（base coin）。 */
  readonly sz: string;
  /** 已成交量（base coin）。 */
  readonly executedSz: string;
  /** 已成交名义价值（quote token）。 */
  readonly executedNtl: string;
  /** 总运行时长（分钟）。 */
  readonly minutes: number;
  readonly randomize: boolean;
  /** 起始时间（ms since epoch）。 */
  readonly timestamp: number;
}

/** 运行中的现货 TWAP 一行（`twapStates` 订阅项）：权威 `twapId` + 状态。 */
export interface SpotTwapActive {
  readonly twapId: number;
  readonly state: SpotTwapStateDto;
}

/**
 * 现货 TWAP 历史一行（HL `twapHistory`）：创建时间 + 状态快照 + 终态。
 * `time` 已由 infra mapper 从 HL 秒级转为 ms。
 */
export interface SpotTwapHistoryEntry {
  readonly time: number;
  readonly state: SpotTwapStateDto;
  readonly status: "finished" | "activated" | "terminated" | "error";
  /** status="error" 时的错误描述。 */
  readonly errorDescription?: string;
  readonly twapId?: number;
}

/**
 * 现货 TWAP 子单成交（HL `userTwapSliceFills` 项的 `.fill` + 母单 `twapId`）。
 * ⚠️ `hash` 对 TWAP 子单是全 0 占位符（非真实 L1 tx hash）——见 `SpotTwapFill.hasTxHash`。
 */
export interface SpotTwapSliceFillDto {
  readonly twapId: number;
  readonly tid: number;
  readonly oid: number;
  readonly coin: string;
  readonly side: "buy" | "sell";
  readonly px: string;
  readonly sz: string;
  readonly timestamp: number;
  /** 手续费（负数 = maker 返佣），以 `feeToken` 计价（现货非 USDC 侧可能收 base token）。 */
  readonly fee: string;
  readonly feeToken: string;
  readonly hash: string;
}

/**
 * 现货订单快照（HL `frontendOpenOrders` 项 / `historicalOrders` 与 `orderStatus` 的 `order`，同一 wire 形状）。
 * 价格 / 数量保留 HL 原串；`cloid` 未设为 null；非触发单 `triggerCondition = "N/A"`、`triggerPx = "0.0"`（HL 原值）。
 * 服务端读（bot `hl__get_orders`，SIGLA-1823）用；壳的实时挂单走 WS `SpotOpenOrder`。
 * @see https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint#retrieve-a-users-open-orders-with-additional-frontend-info
 */
export interface SpotOrderSnapshot {
  readonly oid: number;
  readonly cloid: string | null;
  readonly coin: string;
  readonly side: "buy" | "sell";
  readonly limitPx: string;
  /** 剩余量（base）。 */
  readonly sz: string;
  readonly origSz: string;
  readonly timestamp: number;
  readonly orderType: string;
  readonly tif: string | null;
  readonly isTrigger: boolean;
  readonly triggerCondition: string;
  readonly triggerPx: string;
  readonly reduceOnly: boolean;
  readonly isPositionTpsl: boolean;
}

/** 一次订单状态事件（HL `historicalOrders` 项 / `orderStatus.order`）：`status` 为 HL 原值（~30 个细分值，开放 string）。 */
export interface SpotOrderStatusEntry {
  readonly order: SpotOrderSnapshot;
  readonly status: string;
  readonly statusTimestamp: number;
}
