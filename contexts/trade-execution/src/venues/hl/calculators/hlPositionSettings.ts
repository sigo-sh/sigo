import BigNumber from "bignumber.js";

import { ratioToPct, toUsd } from "@sigla/agent-tooling";
import { calcLiquidationPrice, calcMaintenanceMarginRate } from "@sigla/perps/server";
import { safeBN } from "@sigla/shared-kernel/server";

import type {
  HlIsolatedMarginIntent,
  HlIsolatedMarginQuote,
  HlLeverageIntent,
  HlMarginMode,
} from "../protocol/hlPositionSettingsProtocol";

// `hl__adjust_isolated_margin` / `hl__set_leverage` 的报价与预检（SIGLA-1838）：纯函数、BigNumber 全程（铁律 3）。强平价公式与 App 逐仓调
// 保证金预览同一份（perps `calcLiquidationPrice` / `calcMaintenanceMarginRate`，单 tier 近似）：有 HL 权威强平价时只叠「公式位移」
//（MarginService.previewIsolatedMarginAdjustment 同口径），没有时按 mark 口径算绝对值。
// 判官：https://hyperliquid.gitbook.io/hyperliquid-docs/trading/liquidations ·
// https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/exchange-endpoint#update-isolated-margin ·
// 实测 docs/spikes/hl-twap-margin-leverage/FINDINGS.md（Δliq 与公式一致；目标杠杆不走 topUpIsolatedOnlyMargin）

/** 该币逐仓 / 全仓仓位此刻的快照（HL `clearinghouseState`）。 */
export interface MarginPosition {
  readonly side: "long" | "short";
  readonly absSize: string;
  readonly marginMode: HlMarginMode;
  /** HL `marginUsed`（逐仓含未实现盈亏，随 mark 浮动）。 */
  readonly marginUsed: string;
  readonly liquidationPx: string | null;
  /** HL `leverage.rawUsd`（逐仓现金腿，只随保证金划转变：回读用它判生效，实测）。 */
  readonly rawUsd: string | null;
}

export interface MarginMarket {
  readonly assetId: number;
  readonly markPx: string;
  readonly maxLeverage: number;
}

export type IsolatedMarginQuoteResult =
  | {
      readonly ok: true;
      readonly quote: HlIsolatedMarginQuote;
      /** HL `ntli`：带符号整数微 USDC 的十进制串（执行适配器转 number）。 */
      readonly ntli: string;
    }
  | {
      readonly ok: false;
      readonly error: "invalid_input" | "connector_unavailable" | "no_position" | "not_isolated";
      readonly message: string;
    };

/**
 * 减保证金后仓位至少要留的保证金：`max(维持保证金, 10% 名义价值)`（HL testnet 实测地板，perps `MarginService.maxReducibleMargin`
 * 同口径）。低于它 HL 拒（`Position does not have sufficient margin for reduction.`）。
 */
function marginFloorOf(positionValue: BigNumber, mmr: BigNumber): BigNumber {
  return BigNumber.max(positionValue.times(mmr), positionValue.div(10));
}

/**
 * 意图 + 现读 mark / 仓位 → 这次划转多少、前后保证金 / 强平价 / 强平距离 / 实际杠杆。金额按 2 位 USD **向零**取整（减保证金不因取整多减；
 * HL `ntli` 精度是 6 位，这里只发卡上看得到的那个数）。
 */
export function quoteIsolatedMargin(
  intent: HlIsolatedMarginIntent,
  market: MarginMarket,
  position: MarginPosition | null,
  asOf: string,
): IsolatedMarginQuoteResult {
  if (position === null || position.side !== intent.positionSide)
    return {
      ok: false,
      error: "no_position",
      message: `there is no open ${intent.label} ${intent.positionSide} position`,
    };
  if (position.marginMode !== "isolated")
    return {
      ok: false,
      error: "not_isolated",
      message: `the ${intent.label} position uses cross margin; only isolated positions have their own margin`,
    };
  const mark = safeBN(market.markPx);
  const size = safeBN(position.absSize);
  const margin = safeBN(position.marginUsed);
  if (!mark.gt(0) || !size.gt(0) || !margin.isFinite())
    return { ok: false, error: "connector_unavailable", message: "no live price for this market" };
  const positionValue = size.times(mark);
  if (intent.targetLeverage !== null && safeBN(intent.targetLeverage).gt(market.maxLeverage))
    return {
      ok: false,
      error: "invalid_input",
      message: `${intent.label} allows at most ${String(market.maxLeverage)}x`,
    };
  const raw =
    intent.amountUsd !== null
      ? safeBN(intent.amountUsd)
      : positionValue.div(safeBN(intent.targetLeverage)).minus(margin);
  const amount = raw.decimalPlaces(2, BigNumber.ROUND_DOWN);
  if (amount.isZero())
    return {
      ok: false,
      error: "invalid_input",
      message:
        intent.amountUsd !== null
          ? "the amount rounds to $0.00"
          : `the position is already at about ${intent.targetLeverage}x`,
    };
  const mmr = calcMaintenanceMarginRate(market.maxLeverage);
  const newMargin = margin.plus(amount);
  const floor = marginFloorOf(positionValue, mmr);
  if (amount.lt(0) && newMargin.lt(floor))
    return {
      ok: false,
      error: "invalid_input",
      message: `at most $${toUsd(BigNumber.max(margin.minus(floor), 0))} can be removed (Hyperliquid keeps at least ${toUsd(floor)} USDC in the position)`,
    };
  const liqAt = (value: BigNumber) =>
    calcLiquidationPrice({
      side: position.side,
      entryPrice: mark,
      absSize: size,
      marginAvailable: value.minus(positionValue.times(mmr)),
      maintenanceMarginRate: mmr,
    });
  const anchored =
    position.liquidationPx === null
      ? liqAt(newMargin)
      : safeBN(position.liquidationPx).plus(liqAt(newMargin).minus(liqAt(margin)));
  // 多仓的强平价 ≤ 0 / 空仓无上界之外：不会被强平
  const newLiquidation = anchored.gt(0) ? anchored : null;
  const distance = newLiquidation === null ? null : mark.minus(newLiquidation).abs().div(mark);
  return {
    ok: true,
    ntli: amount.times(1_000_000).integerValue(BigNumber.ROUND_DOWN).toFixed(),
    quote: {
      asOf,
      markPx: mark.toFixed(),
      positionSize: size.toFixed(),
      positionValueUsd: toUsd(positionValue),
      amountUsd: amount.toFixed(2),
      marginUsd: toUsd(margin),
      newMarginUsd: toUsd(newMargin),
      liquidationPx: liquidationPxOf(position.liquidationPx),
      newLiquidationPx: liquidationPxOf(newLiquidation),
      newLiquidationDistancePct: distance === null ? null : ratioToPct(distance),
      effectiveLeverage: positionValue.div(margin).toFixed(2),
      newEffectiveLeverage: positionValue.div(newMargin).toFixed(2),
    },
  };
}

/**
 * 强平价的展示口径：6 位有效数字（HL 权威值带十位小数，估算值是公式结果；前后两个值按同一口径出，卡上才对得齐）。null = 不会被强平。
 */
export function liquidationPxOf(value: BigNumber | string | null): string | null {
  return value === null ? null : safeBN(value).toPrecision(6);
}

/** 回读判定：`rawUsd` 相对执行前变了这次的金额（留 1 美分余量）→ 生效。读不到 → null（未知）。 */
export function marginApplied(
  rawBefore: string | null,
  rawAfter: string | null,
  amountUsd: string,
): boolean | null {
  if (rawBefore === null || rawAfter === null) return null;
  return safeBN(rawAfter).minus(rawBefore).minus(amountUsd).abs().lte("0.01");
}

/** 该币此刻的杠杆设置与仓位（HL `activeAssetData` + `clearinghouseState`）。 */
export interface LeverageState {
  readonly maxLeverage: number;
  readonly onlyIsolated: boolean;
  readonly currentLeverage: number;
  readonly currentMarginMode: HlMarginMode;
  /** 带符号 base；null = 没有仓位。 */
  readonly positionSize: string | null;
}

/**
 * 杠杆设置预检（实测）：超过该币 `maxLeverage` → HL `Invalid leverage value`；有仓位时换模式 → `Cannot switch leverage type with open
 * position.`；只许逐仓的币不能设全仓；与现设置完全相同 → 没什么可改（建意图时拦，批准时 `allowUnchanged` 放过：照发无副作用）。降杠杆的
 * 保证金是否够交 HL 判（拒单原句里会说先加保证金）。
 */
export function leverageProblemOf(
  intent: Pick<HlLeverageIntent, "leverage" | "marginMode" | "label">,
  state: LeverageState,
  options: { readonly allowUnchanged: boolean } = { allowUnchanged: false },
): { readonly error: "invalid_input" | "margin_mode_locked"; readonly message: string } | null {
  if (intent.leverage > state.maxLeverage)
    return {
      error: "invalid_input",
      message: `${intent.label} allows at most ${String(state.maxLeverage)}x`,
    };
  if (state.onlyIsolated && intent.marginMode === "cross")
    return { error: "invalid_input", message: `${intent.label} only supports isolated margin` };
  if (state.positionSize !== null && intent.marginMode !== state.currentMarginMode)
    return {
      error: "margin_mode_locked",
      message: `the margin mode cannot change while the ${intent.label} position is open (it is ${state.currentMarginMode}); close it first or keep ${state.currentMarginMode}`,
    };
  if (
    !options.allowUnchanged &&
    intent.leverage === state.currentLeverage &&
    intent.marginMode === state.currentMarginMode
  )
    return {
      error: "invalid_input",
      message: `${intent.label} is already ${state.currentMarginMode} ${String(state.currentLeverage)}x`,
    };
  return null;
}
