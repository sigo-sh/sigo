import type { ToolNetwork } from "@sigla/agent-tooling";
import type { HlOrderStatus } from "@sigla/shared-kernel/server";

import type { DelegateAccount } from "../../../../infrastructure/crypto/delegationKeyCustody";
import type { HlModifyWire } from "../../calculators/hlModify";
import type { HlOrderWire, HlOrderWireLeg } from "../../calculators/hlOrderQuote";
import type { HlTrailingStopWire } from "../../calculators/hlPositionTpsl";
import type { HlTwapWire } from "../../calculators/hlTwap";

// 写管线执行阶段的 HL 端口（SIGLA-1832）：infrastructure `hlOrderExecution.ts` 实现，测试换替身。

/** 一次提交的结局：HL 逐腿回执 / 整单被拒 / 确定没发出 / 结果未知（不得重发，只能按单号回读）。 */
export type HlPlaceOutcome =
  | { readonly kind: "statuses"; readonly statuses: readonly HlOrderStatus[] }
  | { readonly kind: "rejected"; readonly message: string }
  | { readonly kind: "not_sent" }
  | { readonly kind: "unknown" };

/**
 * 一次撤单 action（`cancel` / `twapCancel`）的结局：逐笔回执（`success` / HL error 原句，与提交顺序对应）/ 整单被拒 / 确定没
 * 发出 / 结果未知（只能回读，判官 https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/exchange-endpoint#cancel-order-s）。
 */
export type HlCancelOutcome =
  | {
      readonly kind: "statuses";
      readonly statuses: ReadonlyArray<
        { readonly kind: "success" } | { readonly kind: "error"; readonly message: string } | null
      >;
    }
  | { readonly kind: "rejected"; readonly message: string }
  | { readonly kind: "not_sent" }
  | { readonly kind: "unknown" };

/** `trailingStop` 的结局（受理回 oid，判官 https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/exchange-endpoint#place-a-trailing-stop-order）。 */
export type HlTrailingStopOutcome =
  | { readonly kind: "placed"; readonly oid: number }
  | { readonly kind: "rejected"; readonly message: string }
  | { readonly kind: "not_sent" }
  | { readonly kind: "unknown" };

/** `twapOrder` 的结局（受理回 `twapId`；协议无 cloid，结果未知只能按 `twapHistory` 回读）。 */
export type HlTwapOutcome =
  | { readonly kind: "running"; readonly twapId: number }
  | { readonly kind: "rejected"; readonly message: string }
  | { readonly kind: "not_sent" }
  | { readonly kind: "unknown" };

/** 回 `{type: "default"}` 的设置类 action（`updateIsolatedMargin` / `updateLeverage`）的结局。 */
export type HlDefaultOutcome =
  | { readonly kind: "ok" }
  | { readonly kind: "rejected"; readonly message: string }
  | { readonly kind: "not_sent" }
  | { readonly kind: "unknown" };

export interface HlOrderGateway {
  place(input: {
    readonly account: DelegateAccount;
    readonly network: ToolNetwork;
    readonly wire: HlOrderWire;
    readonly cloid: `0x${string}`;
    readonly nonce: number;
  }): Promise<HlPlaceOutcome>;
  /**
   * 批量下单（SIGLA-2209，ADR-0260 §3）：多笔（可跨币）一个 `order` action，grouping `na`，builder code 照常注入；每笔带自己的
   * cloid。回执逐笔与提交顺序对应；整个 action 被拒时 HL 只回 1 条 `statuses`（不是逐笔 N 条，SIGLA-2194）。
   */
  placeOrders(input: {
    readonly account: DelegateAccount;
    readonly network: ToolNetwork;
    readonly orders: ReadonlyArray<{
      readonly asset: number;
      readonly leg: HlOrderWireLeg;
      readonly cloid: `0x${string}`;
    }>;
    readonly nonce: number;
  }): Promise<HlPlaceOutcome>;
  /** `cancel`：一批挂单（asset + oid），一个 L1 action。 */
  cancel(input: {
    readonly account: DelegateAccount;
    readonly network: ToolNetwork;
    readonly cancels: ReadonlyArray<{ readonly asset: number; readonly oid: number }>;
    readonly nonce: number;
  }): Promise<HlCancelOutcome>;
  /** `twapCancel`：一个 TWAP 一个 L1 action。 */
  cancelTwap(input: {
    readonly account: DelegateAccount;
    readonly network: ToolNetwork;
    readonly asset: number;
    readonly twapId: number;
    readonly nonce: number;
  }): Promise<HlCancelOutcome>;
  /**
   * `batchModify`（SIGLA-1837）：一批改单一个 L1 action，**不带 `always_place`**（带了会在原单已成交 / 已撤时照样下新单，实测）。
   * 逐笔回执同 `order`（`resting` / `filled` / `error`）。
   */
  batchModify(input: {
    readonly account: DelegateAccount;
    readonly network: ToolNetwork;
    readonly modifies: readonly HlModifyWire[];
    readonly nonce: number;
  }): Promise<HlPlaceOutcome>;
  /** `order`（grouping `positionTpsl`）：整仓 TP/SL 触发腿（size "0"），每腿带自己的 cloid（回执只回 `waitingForTrigger`，靠 cloid 回读）。 */
  placePositionTpsl(input: {
    readonly account: DelegateAccount;
    readonly network: ToolNetwork;
    readonly asset: number;
    readonly legs: readonly (HlOrderWireLeg & { readonly cloid: `0x${string}` })[];
    readonly nonce: number;
  }): Promise<HlPlaceOutcome>;
  /** `trailingStop`：一个 L1 action（协议无 builder 字段、无 cloid）。 */
  trailingStop(input: {
    readonly account: DelegateAccount;
    readonly network: ToolNetwork;
    readonly wire: HlTrailingStopWire;
    readonly nonce: number;
  }): Promise<HlTrailingStopOutcome>;
  /** `twapOrder`（SIGLA-1838）：经 kernel 直发出口（SDK schema 的 `m` 卡 1440 已过期），协议无 builder / cloid。 */
  placeTwap(input: {
    readonly account: DelegateAccount;
    readonly network: ToolNetwork;
    readonly wire: HlTwapWire;
    readonly nonce: number;
  }): Promise<HlTwapOutcome>;
  /** `updateIsolatedMargin`（SIGLA-1838）：`ntli` = 带符号整数微 USDC 的十进制串，`isBuy` = 仓位方向（hedge mode 前无效）。 */
  updateIsolatedMargin(input: {
    readonly account: DelegateAccount;
    readonly network: ToolNetwork;
    readonly asset: number;
    readonly isBuy: boolean;
    readonly ntli: string;
    readonly nonce: number;
  }): Promise<HlDefaultOutcome>;
  /** `updateLeverage`（SIGLA-1838）。 */
  updateLeverage(input: {
    readonly account: DelegateAccount;
    readonly network: ToolNetwork;
    readonly asset: number;
    readonly isCross: boolean;
    readonly leverage: number;
    readonly nonce: number;
  }): Promise<HlDefaultOutcome>;
}
