import { safeBN } from "@sigla/shared-kernel/server";

import type { ModelPricing } from "../../value-objects/model/modelCatalog";

// 一次模型调用的「约花费」（SIGLA-1625「预计花费」实测部分）：按白名单静态价格表换算，单价是 USD / 百万
// token。输入 token 含缓存命中部分——命中部分按缓存读价计，其余按普通输入价计。结果是十进制字符串（铁律 3）。

const TOKENS_PER_PRICE_UNIT = 1_000_000;

export interface ModelCallTokens {
  /** 输入 token 总数，含缓存命中。 */
  readonly inputTokens: number;
  /** 其中缓存命中读取的部分。 */
  readonly cachedTokens: number;
  readonly outputTokens: number;
}

export function estimateModelCostUsd(pricing: ModelPricing, tokens: ModelCallTokens): string {
  const cached = Math.min(tokens.cachedTokens, tokens.inputTokens);
  return safeBN(tokens.inputTokens - cached)
    .times(pricing.inputPerMTok)
    .plus(safeBN(cached).times(pricing.cachedInputPerMTok))
    .plus(safeBN(tokens.outputTokens).times(pricing.outputPerMTok))
    .div(TOKENS_PER_PRICE_UNIT)
    .toFixed();
}
