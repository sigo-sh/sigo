import type { PresetProvider } from "@sigla/agent-tooling";

import { catalogPricing, type ModelPricing } from "./modelCatalog";

// 托管扣账的价格口径（ADR-0312 §3）：托管候选先查影子价，再查目录静态价。影子价给「目录里无按 token 价、平台按订阅采购」的托管候选
// 配一份对用户的计价——OpenCode Go 的 `deepseek-v4.1-flash` 取 DeepSeek 官方 `deepseek-flash` 的白名单价，免费档额度口径不随平台
// 采购方式漂移。只服务托管：BYOK 的计价与 Run 展示仍读目录（Go 是 `pricing: null`，Run 显示「占套餐额度约 $x」，ADR-0287 §8）。
//
// 零运行时依赖：同 modelCatalog，本文件可能经 `.` 门进 mobile。

const SHADOW_PRICING: readonly {
  readonly provider: PresetProvider;
  readonly modelId: string;
  readonly priceOf: { readonly provider: PresetProvider; readonly modelId: string };
}[] = [
  {
    provider: "opencode_go",
    modelId: "deepseek-v4.1-flash",
    priceOf: { provider: "deepseek", modelId: "deepseek-flash" },
  },
];

/** 托管候选的单价：影子价 → 目录静态价；都没有 → null（这样的候选过不了托管路由校验，`hostedRoutesOf`）。 */
export function hostedPricing(provider: PresetProvider, modelId: string): ModelPricing | null {
  const shadow = SHADOW_PRICING.find(
    (entry) => entry.provider === provider && entry.modelId === modelId,
  );
  return shadow === undefined
    ? catalogPricing(provider, modelId)
    : catalogPricing(shadow.priceOf.provider, shadow.priceOf.modelId);
}
