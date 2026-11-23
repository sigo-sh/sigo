/**
 * marginAdjustTicket —— 逐仓「加/减保证金」票的纯核（CONTEXT.md「逐仓保证金调整」）。
 *
 * 草稿只有两格（tab + 金额串）；上限、百分比、越界、有符号提交串、live 预览与**唯一的可提交裁决**
 * 都从「草稿 × 打开时上下文」派生。两壳与成品写动作读同一份裁决，不再各判一遍。
 *
 * 口径：Max Addable = caller 传入 account.availableToTrade（缺省按 0）；Max Reducible =
 * MarginService.maxReducibleMargin（marginUsed − max(维持保证金,10%notional)）；预览锚 HL liq。
 * mark 由 caller 打开时快照（编辑期预览不跳）；缺省时 max=0、预览禁用、不可提交。金额全程 BigNumber，NaN 守卫。
 */
import BigNumber from "bignumber.js";

import { safeBN } from "@sigla/shared-kernel";

import { floorToUsdcPrecision } from "../../domain/calculators/usdcPrecision";
import type { PerpMarket } from "../../domain/entities/PerpMarket";
import type { Position } from "../../domain/entities/Position";
import { MarginService, type IsolatedMarginAdjustPreview } from "./MarginService";

export type MarginAdjustTab = "add" | "reduce";

export interface MarginAdjustDraft {
  readonly tab: MarginAdjustTab;
  /** 用户输入的金额原串（非法/空按 0 判定）。 */
  readonly amount: string;
}

export type MarginAdjustIntent =
  /** 切 tab 并清空金额（add/reduce 上限不同，避免残留越界）。 */
  | { readonly type: "setTab"; readonly tab: MarginAdjustTab }
  /** 编辑金额；越界保留原串（不夹取），裁决由 `overMax` 挡住。 */
  | { readonly type: "setAmount"; readonly amount: string }
  /** 从百分比（0~100）反填金额（6dp ROUND_FLOOR）。 */
  | { readonly type: "setPercent"; readonly percent: number };

export interface MarginAdjustContext {
  readonly position: Position;
  readonly market: PerpMarket;
  /** 打开时 mark 快照（notional / liq 预览口径）。 */
  readonly markPrice: string | undefined;
  /** 加保证金上限 = account.availableToTrade。 */
  readonly maxAddable: BigNumber | undefined;
}

export interface MarginAdjustAssessment {
  /** 当前 tab 的上限（add=maxAddable / reduce=maxReducible）。 */
  readonly max: BigNumber;
  /** 金额相对 max 的百分比（0~100，供滑块）。 */
  readonly percent: number;
  /** 提交串：有符号（加正减负）6dp ROUND_FLOOR toFixed（对齐 repo ntli 换算）。 */
  readonly deltaUsdc: string;
  /** live 预览（新 margin / 新 liq）；markPrice 缺省、金额为 0 或越界时 undefined。 */
  readonly preview: IsolatedMarginAdjustPreview | undefined;
  /** 有 mark、金额 >0、未越界、且提交串非零（add 侧 <1e-6 会被取整成 0）——成品写动作的唯一裁决。 */
  readonly canSubmit: boolean;
  /** 金额超过当前 tab 的上限——壳给原因并置灰，不回写 max。 */
  readonly overMax: boolean;
}

export const INITIAL_MARGIN_ADJUST_DRAFT: MarginAdjustDraft = { tab: "add", amount: "" };

function maxFor(tab: MarginAdjustTab, ctx: MarginAdjustContext): BigNumber {
  if (tab === "add") return ctx.maxAddable ?? new BigNumber(0);
  return ctx.markPrice
    ? MarginService.maxReducibleMargin({
        position: ctx.position,
        market: ctx.market,
        markPrice: ctx.markPrice,
      })
    : new BigNumber(0);
}

export function reduceMarginAdjust(
  draft: MarginAdjustDraft,
  intent: MarginAdjustIntent,
  ctx: MarginAdjustContext,
): MarginAdjustDraft {
  const max = maxFor(draft.tab, ctx);
  switch (intent.type) {
    case "setTab":
      return { tab: intent.tab, amount: "" };
    case "setAmount":
      // 不夹取：超 max 保留原串，由 assess 的 overMax 挡提交并给原因。
      return { ...draft, amount: intent.amount };
    case "setPercent":
      return {
        ...draft,
        amount: floorToUsdcPrecision(max.times(intent.percent).dividedBy(100)).toString(),
      };
  }
}

export function assessMarginAdjust(
  draft: MarginAdjustDraft,
  ctx: MarginAdjustContext,
): MarginAdjustAssessment {
  const max = maxFor(draft.tab, ctx);
  const amount = safeBN(draft.amount); // 非法/空 → 0
  const overMax = amount.gt(max);
  const percent =
    max.gt(0) && amount.gt(0) ? BigNumber.min(100, amount.dividedBy(max).times(100)).toNumber() : 0;
  const signedDelta = draft.tab === "add" ? amount : amount.negated();
  const roundedDelta = floorToUsdcPrecision(signedDelta);
  const preview =
    ctx.markPrice && amount.gt(0) && !overMax
      ? MarginService.previewIsolatedMarginAdjustment({
          position: ctx.position,
          market: ctx.market,
          markPrice: ctx.markPrice,
          deltaMargin: signedDelta,
        })
      : undefined;
  return {
    max,
    percent,
    overMax,
    deltaUsdc: roundedDelta.toFixed(),
    preview,
    canSubmit: ctx.markPrice !== undefined && amount.gt(0) && !overMax && !roundedDelta.isZero(),
  };
}
