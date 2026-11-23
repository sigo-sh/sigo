// `hl__place_twap` 的线上契约（SIGLA-1838，spec `docs/bot/tool-architecture.md` §6.2）。零运行时依赖（除常量）：本文件经 `.` 门进两壳，
// 确认卡按 `HlTwapIntent` + `HlTwapPreview` 渲染、回执按 `HlTwapResult` 渲染。
// 判官：https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/exchange-endpoint#place-a-twap-order ·
// https://hyperliquid.gitbook.io/hyperliquid-docs/trading/order-types（TWAP 段：子单 30 s、单片滑点上限 3%）·
// 实测 docs/spikes/hl-twap-margin-leverage/FINDINGS.md（spot 能跑；$100 下限 perp / spot / reduce-only 都适用；spot 拒 reduceOnly）

import type { HlOrderErrorCode, HlOrderMarketType, HlOrderSide } from "./hlOrderProtocol";

export const HL_PLACE_TWAP_TOOL = "hl__place_twap";

/**
 * 写意图 `WriteIntent`（HL `twapOrder`）：`size` / `notionalUsd` 恰有一个非 null（金额在报价时按 mark 换数量，批准时按现 mark 重算）。
 * `reduceOnly` 只对 perp 有意义（spot 恒 false）。
 */
export interface HlTwapIntent {
  readonly venue: "hl";
  readonly network: "mainnet" | "testnet";
  /** 被代理账户（master，小写）。 */
  readonly account: string;
  readonly action: "twap";
  readonly marketType: HlOrderMarketType;
  /** HL wire 标识（perp ticker / spot universe name `@N`）。 */
  readonly coin: string;
  /** `/exchange` 的 asset id（perp = 主 DEX 下标，spot = 10000 + spot index）。 */
  readonly asset: number;
  readonly label: string;
  readonly side: HlOrderSide;
  readonly size: string | null;
  readonly notionalUsd: string | null;
  /** 运行时长（分钟，[5, 10080]）。 */
  readonly minutes: number;
  /** 子单数量随机 ±20%（HL `t`）。 */
  readonly randomize: boolean;
  readonly reduceOnly: boolean;
}

/** 报价（展示快照）：总量是发给 HL 的 wire 值，notional 按 mark。 */
export interface HlTwapQuote {
  readonly asOf: string;
  readonly markPx: string;
  /** 总量（`szDecimals` 截断后）。 */
  readonly size: string;
  /** 总额 = 总量 × mark，USD 2 位。 */
  readonly notionalUsd: string;
  /** 子单数（客户端估算：⌊总秒 ÷ 30⌋ + 1，实际由 HL 定）。 */
  readonly suborders: number;
  /** 每子单约多少（base，估算）。 */
  readonly suborderSize: string;
  /** perp 才有：该币当前杠杆。 */
  readonly leverage: number | null;
}

export type HlTwapPreview = HlTwapQuote;

export type HlTwapErrorCode =
  | HlOrderErrorCode
  | "invalid_input"
  | "connector_rate_limited"
  | "connector_unavailable"
  | "internal";

/** 执行结果（`Approval.result`）：HL 收下了（`twapId`，之后按 30 s 一片执行）/ 没做成。 */
export type HlTwapResult =
  | {
      readonly ok: true;
      readonly status: "running";
      readonly twapId: number;
      readonly quote: HlTwapQuote;
      readonly message: string;
    }
  | {
      readonly ok: false;
      readonly error: HlTwapErrorCode;
      readonly quote: HlTwapQuote | null;
      readonly message: string;
    };
