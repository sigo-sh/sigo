import { describe, expect, it } from "vitest";

import { categoryKeyForTags } from "./eventCategory";

describe("categoryKeyForTags", () => {
  it("root-universe 面认父 tag（politics / geopolitics）", () => {
    expect(categoryKeyForTags(["politics", "trump"])).toBe("politics");
    expect(categoryKeyForTags(["geopolitics"])).toBe("geopolitics");
  });

  /**
   * 🔴 `economics` 面的父 gamma tag 是 `economy`——**key ≠ tag slug**。直接拿 key 去比 `tags[]`
   * 会永远不命中，本条就是那个坑的回归闸（口径转问 registry 才自动躲开）。
   */
  it("key ≠ tag slug 的面照样命中", () => {
    expect(categoryKeyForTags(["economy"])).toBe("economics");
    expect(categoryKeyForTags(["economics"])).toBeNull();
  });

  it("union 面认名册里任一子 tag（tech 的 `ai` / culture 的 `music`）", () => {
    expect(categoryKeyForTags(["ai"])).toBe("tech");
    expect(categoryKeyForTags(["music"])).toBe("culture");
  });

  it("bespoke 面（不在 facet 注册表里）各自的展示口径", () => {
    expect(categoryKeyForTags(["crypto", "bitcoin"])).toBe("crypto");
    expect(categoryKeyForTags(["climate-change"])).toBe("weather");
  });

  it("多命中取优先序靠前的那个——顺序镜像一级导航条", () => {
    // 官方实拍的 `Crypto · Bitcoin` / `Finance · Business` 都是多 root tag ⇒ 必须定序，否则徽标会抖。
    expect(categoryKeyForTags(["finance", "politics"])).toBe("politics");
    expect(categoryKeyForTags(["tech", "crypto"])).toBe("crypto");
  });

  /**
   * root-universe 面只认**父** tag（`surfaceRootTags` 对该形态返 `[parent]`）⇒ 只挂 `elections`
   * 不挂 `politics` 的事件**没有徽标**。刻意如此：宁可不渲，也不靠子 tag 猜父面。
   */
  it("一个都没命中 / 空名册 → null（壳不渲徽标，不编造分类）", () => {
    expect(categoryKeyForTags(["mentions", "elections"])).toBeNull();
    expect(categoryKeyForTags([])).toBeNull();
  });
});
