import { safeBN } from "@sigla/shared-kernel";
import {
  resolveTwapAdvanced as resolveKernelTwapAdvanced,
  type TwapAdvancedResolution,
} from "@sigla/trading-kernel";

import type { PerpMarket } from "../../../domain/entities/PerpMarket";
import type { OrderDraft } from "../../../domain/value-objects/orderDraftTypes";

/** perps 适配：草稿字段 + mark 参考价喂给 kernel 的 TWAP Advanced 解析（公式归 kernel，ADR-0154）。 */
export function resolveTwapAdvanced(
  draft: OrderDraft,
  ctx: { readonly market: PerpMarket; readonly mark?: string | undefined },
): TwapAdvancedResolution {
  return resolveKernelTwapAdvanced(
    {
      enabled: draft.twapAdvancedEnabled,
      side: draft.side,
      triggerPrice: draft.twapTriggerPrice,
      maxPrice: draft.twapMaxPrice,
      minPrice: draft.twapMinPrice,
    },
    { ticks: ctx.market, referencePrice: ctx.mark },
  );
}

/** Trigger 相对 mark 的方向；trigger 为空 / 非法 / mark 不可靠 / 恰等于 mark 时为 null（标签保持原文案）。 */
export type TwapTriggerRelation = "above" | "below";

export function resolveTwapTriggerRelation(
  draft: OrderDraft,
  ctx: { readonly market: PerpMarket; readonly mark?: string | undefined },
): TwapTriggerRelation | null {
  const { trigger } = resolveTwapAdvanced(draft, ctx);
  if (trigger === undefined) return null;
  const triggerValue = safeBN(draft.twapTriggerPrice);
  const mark = safeBN(ctx.mark);
  if (triggerValue.eq(mark)) return null;
  return trigger.above ? "above" : "below";
}
