import { describe, expect, it } from "vitest";

import { hostedPricing } from "./hostedPricing";
import { catalogPricing } from "./modelCatalog";

describe("hostedPricing（托管扣账口径：影子价优先，再看目录静态价，ADR-0312 §3）", () => {
  it("OpenCode Go 的 deepseek-v4.1-flash：目录无价，托管按 DeepSeek 直连 deepseek-flash 的白名单价", () => {
    expect(catalogPricing("opencode_go", "deepseek-v4.1-flash")).toBeNull();
    expect(hostedPricing("opencode_go", "deepseek-v4.1-flash")).toEqual(
      catalogPricing("deepseek", "deepseek-flash"),
    );
    expect(hostedPricing("opencode_go", "deepseek-v4.1-flash")).toEqual({
      inputPerMTok: "0.3",
      cachedInputPerMTok: "0.006",
      outputPerMTok: "1.2",
    });
  });

  it("没有影子价的候选按目录静态价；Go 的其他套餐模型仍无价", () => {
    expect(hostedPricing("deepseek", "deepseek-v4-pro")).toEqual(
      catalogPricing("deepseek", "deepseek-v4-pro"),
    );
    expect(hostedPricing("opencode_go", "deepseek-v4-pro")).toBeNull();
    expect(hostedPricing("deepseek", "gpt-9")).toBeNull();
  });
});
