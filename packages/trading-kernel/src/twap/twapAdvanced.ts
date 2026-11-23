/**
 * TWAP Advanced Settings（Trigger / Max·Min Price）——perps / spot 共用唯一实现。
 *
 * - 草稿 → 按 side 坍缩成协议单槽（Buy=Trigger+Max，Sell=Trigger+Min）
 * - trigger 方向（above）= 触发价相对参考价；参考价由调用方给（perps=mark，spot=mid）
 * - dead-on-arrival 判定：边界在激活价就已越过，单子一开始即停
 * - `details` wire 编码：`{ t: {p,a} | null, s: string | null }`（SIGLA-141 官方 encoder 逆向 + testnet 实测）
 *
 * 市场的 tick 能力由 port 注入（`PerpMarket` / `SpotMarket` 都已具备）。全程 BigNumber。
 *
 * @see docs/spikes/hl-twap-trigger/FINDINGS.md
 */
import type BigNumber from "bignumber.js";

import { safeBN } from "@sigla/shared-kernel";

type TwapSide = "buy" | "sell";

/** 市场的价格 tick 能力（`PerpMarket` / `SpotMarket` 结构兼容）。 */
export interface TwapAdvancedTickPort {
  isValidPriceTick(value: string): boolean;
  roundToValidTick(value: BigNumber, side: TwapSide): string;
}

export interface TwapAdvancedDraft {
  readonly enabled: boolean;
  readonly side: TwapSide;
  readonly triggerPrice: string;
  readonly maxPrice: string;
  readonly minPrice: string;
}

export interface TwapAdvancedTrigger {
  readonly price: string;
  readonly above: boolean;
}

export interface TwapAdvancedResolution {
  readonly trigger?: TwapAdvancedTrigger;
  readonly priceBound?: string;
  readonly invalidTrigger: boolean;
  readonly invalidPriceBound: boolean;
}

/** HL `twapOrder.details`：trigger 与价格边界各一槽，缺省为 null。 */
export interface TwapOrderDetails {
  readonly t: { readonly p: string; readonly a: boolean } | null;
  readonly s: string | null;
}

/** Advanced 草稿坍缩为当前 side 的协议单槽；关闭时完全隔离隐藏值。 */
export function resolveTwapAdvanced(
  draft: TwapAdvancedDraft,
  ctx: { readonly ticks: TwapAdvancedTickPort; readonly referencePrice?: string | undefined },
): TwapAdvancedResolution {
  if (!draft.enabled) {
    return { invalidTrigger: false, invalidPriceBound: false };
  }

  const triggerRaw = draft.triggerPrice;
  const boundRaw = draft.side === "buy" ? draft.maxPrice : draft.minPrice;
  const reference = safeBN(ctx.referencePrice);
  const hasReliableReference =
    ctx.referencePrice !== undefined && reference.isFinite() && reference.gt(0);
  const triggerValue = safeBN(triggerRaw);
  const boundValue = safeBN(boundRaw);
  const triggerValid =
    triggerRaw === "" ||
    (triggerValue.isFinite() && triggerValue.gt(0) && ctx.ticks.isValidPriceTick(triggerRaw));
  const boundValid =
    boundRaw === "" ||
    (boundValue.isFinite() && boundValue.gt(0) && ctx.ticks.isValidPriceTick(boundRaw));
  const invalidTrigger = !triggerValid || (triggerRaw !== "" && !hasReliableReference);

  if (invalidTrigger || !boundValid) {
    return { invalidTrigger, invalidPriceBound: !boundValid };
  }

  const trigger =
    triggerRaw === ""
      ? undefined
      : {
          price: ctx.ticks.roundToValidTick(triggerValue, draft.side),
          above: triggerValue.gt(reference),
        };
  const activationPrice = trigger ? triggerValue : reference;
  const cannotAssessBound = boundRaw !== "" && !trigger && !hasReliableReference;
  const deadOnArrival =
    boundRaw !== "" &&
    !cannotAssessBound &&
    (draft.side === "buy"
      ? trigger
        ? activationPrice.gte(boundValue)
        : activationPrice.gt(boundValue)
      : trigger
        ? activationPrice.lte(boundValue)
        : activationPrice.lt(boundValue));

  return {
    ...(trigger ? { trigger } : {}),
    ...(boundRaw !== "" ? { priceBound: ctx.ticks.roundToValidTick(boundValue, draft.side) } : {}),
    invalidTrigger: false,
    invalidPriceBound: cannotAssessBound || deadOnArrival,
  };
}

/** 坍缩结果 → wire `details`；两槽都空返回 undefined（不发 `details`）。 */
export function encodeTwapDetails(advanced: {
  readonly trigger?: TwapAdvancedTrigger | undefined;
  readonly priceBound?: string | undefined;
}): TwapOrderDetails | undefined {
  if (advanced.trigger === undefined && advanced.priceBound === undefined) return undefined;
  return {
    t: advanced.trigger ? { p: advanced.trigger.price, a: advanced.trigger.above } : null,
    s: advanced.priceBound ?? null,
  };
}
