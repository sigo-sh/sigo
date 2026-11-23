import { describe, expect, it } from "vitest";

import { deployerDocsUrl } from "./deployerDocsUrl";

describe("deployerDocsUrl", () => {
  it("使用当前官方 mainnet 的独立部署者 Docs 映射", () => {
    expect(deployerDocsUrl("xyz")).toBe(
      "https://docs.trade.xyz/consolidated-resources/specification-index",
    );
    expect(deployerDocsUrl("mkts")).toBe("https://docs.markets.xyz");
    expect(deployerDocsUrl("io")).toBe("https://docs.entropy.io/");
    expect(deployerDocsUrl("para")).toBe("https://docs.paragon.trade/");
  });

  it("未登记部署者回 Google 搜索，特殊字符完整编码且不误用对象原型", () => {
    expect(deployerDocsUrl("ez")).toBe("https://www.google.com/search?q=ez");
    expect(deployerDocsUrl("a&b/研究")).toBe(
      "https://www.google.com/search?q=a%26b%2F%E7%A0%94%E7%A9%B6",
    );
    expect(deployerDocsUrl("toString")).toBe("https://www.google.com/search?q=toString");
  });
});
