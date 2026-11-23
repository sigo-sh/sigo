// `hl__adjust_isolated_margin` / `hl__set_leverage` 的线上契约（SIGLA-1838，spec `docs/bot/tool-architecture.md` §6.2）。零运行时依赖（除
// 常量）：本文件经 `.` 门进两壳，确认卡按意图 + 预览渲染、回执按结果渲染。
// 判官：https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/exchange-endpoint#update-isolated-margin ·
// https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/exchange-endpoint#update-leverage ·
// 实测 docs/spikes/hl-twap-margin-leverage/FINDINGS.md

import type { HlOrderErrorCode } from "./hlOrderProtocol";

export const HL_ADJUST_ISOLATED_MARGIN_TOOL = "hl__adjust_isolated_margin";
export const HL_SET_LEVERAGE_TOOL = "hl__set_leverage";

export type HlMarginMode = "cross" | "isolated";

/**
 * 逐仓保证金调整的意图（HL `updateIsolatedMargin`）：`amountUsd`（带符号：正 = 加、负 = 减）/ `targetLeverage` 恰有一个非 null。目标杠杆
 * 在每次报价时按现 mark 换算成金额（Δ = |仓位| × mark ÷ 目标 − 现保证金），不走 `topUpIsolatedOnlyMargin`（对普通币拒，实测）。
 */
export interface HlIsolatedMarginIntent {
  readonly venue: "hl";
  readonly network: "mainnet" | "testnet";
  readonly account: string;
  readonly action: "isolated_margin";
  readonly coin: string;
  readonly asset: number;
  readonly label: string;
  /** 建意图时的仓位方向：执行时仓位翻了向 / 不在了即 `no_position`。 */
  readonly positionSide: "long" | "short";
  readonly amountUsd: string | null;
  readonly targetLeverage: string | null;
}

/** 保证金调整的报价：这次划转多少、前后保证金 / 强平价 / 实际杠杆。 */
export interface HlIsolatedMarginQuote {
  readonly asOf: string;
  readonly markPx: string;
  /** |仓位|（base）。 */
  readonly positionSize: string;
  /** 仓位价值 = |仓位| × mark，USD 2 位。 */
  readonly positionValueUsd: string;
  /** 这次划转（带符号，USD 2 位；正 = 加）。 */
  readonly amountUsd: string;
  readonly marginUsd: string;
  readonly newMarginUsd: string;
  /** HL 权威强平价（null = 当前不会被强平）。 */
  readonly liquidationPx: string | null;
  /** 调整后的强平价估算（HL 权威值 + 公式位移）；null = 不会被强平。 */
  readonly newLiquidationPx: string | null;
  /** 调整后 |mark − 强平价| ÷ mark（百分数 4 位）；null = 不会被强平。 */
  readonly newLiquidationDistancePct: string | null;
  /** 实际杠杆 = 仓位价值 ÷ 保证金（2 位）。 */
  readonly effectiveLeverage: string;
  readonly newEffectiveLeverage: string;
}

/** 杠杆设置的意图（HL `updateLeverage`）：整数杠杆 + 保证金模式；有仓位时不能换模式（HL 拒，建意图即拒）。 */
export interface HlLeverageIntent {
  readonly venue: "hl";
  readonly network: "mainnet" | "testnet";
  readonly account: string;
  readonly action: "leverage";
  readonly coin: string;
  readonly asset: number;
  readonly label: string;
  readonly leverage: number;
  readonly marginMode: HlMarginMode;
}

/** 杠杆设置的报价：现设置、该币上限、有没有仓位。 */
export interface HlLeverageQuote {
  readonly asOf: string;
  readonly markPx: string;
  readonly maxLeverage: number;
  readonly currentLeverage: number;
  readonly currentMarginMode: HlMarginMode;
  /** 该币仓位（带符号 base；null = 没有仓位）。 */
  readonly positionSize: string | null;
}

export type HlPositionSettingsErrorCode =
  | HlOrderErrorCode
  | "invalid_input"
  | "connector_rate_limited"
  | "connector_unavailable"
  | "internal";

/** 保证金调整结果：做成后附回读到的新保证金 / 强平价（读不到为 null）。 */
export type HlIsolatedMarginResult =
  | {
      readonly ok: true;
      readonly quote: HlIsolatedMarginQuote;
      readonly marginUsd: string | null;
      readonly liquidationPx: string | null;
      readonly message: string;
    }
  | {
      readonly ok: false;
      readonly error: HlPositionSettingsErrorCode;
      readonly quote: HlIsolatedMarginQuote | null;
      readonly message: string;
    };

/** 杠杆设置结果。 */
export type HlLeverageResult =
  | {
      readonly ok: true;
      readonly quote: HlLeverageQuote;
      readonly leverage: number;
      readonly marginMode: HlMarginMode;
      readonly message: string;
    }
  | {
      readonly ok: false;
      readonly error: HlPositionSettingsErrorCode;
      readonly quote: HlLeverageQuote | null;
      readonly message: string;
    };
