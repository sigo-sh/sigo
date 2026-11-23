import { describe, expect, it } from "vitest";

import { appRouteOf, isAppUrl, isExternalOpenable, originOf } from "./navigation";

describe("originOf", () => {
  it("对 app: 自定义 scheme 也给出 scheme://host", () => {
    expect(originOf("app://sigla/en-US/trade/ETH")).toBe("app://sigla");
    expect(originOf("http://localhost:7001/x")).toBe("http://localhost:7001");
    expect(originOf("not a url")).toBeNull();
  });
});

describe("isAppUrl", () => {
  it("只放行同一 origin", () => {
    expect(isAppUrl("app://sigla/en-US/trade/ETH?x=1#y", "app://sigla")).toBe(true);
    expect(isAppUrl("app://sigla-evil/", "app://sigla")).toBe(false);
    expect(isAppUrl("https://sigla.pro/", "app://sigla")).toBe(false);
    expect(isAppUrl("file:///etc/passwd", "app://sigla")).toBe(false);
    expect(isAppUrl("http://localhost:7002/", "http://localhost:7001")).toBe(false);
  });
});

describe("isExternalOpenable", () => {
  it("只放 http(s) / mailto", () => {
    expect(isExternalOpenable("https://hyperliquid.gitbook.io/")).toBe(true);
    expect(isExternalOpenable("http://example.com")).toBe(true);
    expect(isExternalOpenable("mailto:hi@sigla.pro")).toBe(true);
    expect(isExternalOpenable("file:///Applications/Calculator.app")).toBe(false);
    expect(isExternalOpenable("javascript:alert(1)")).toBe(false);
    expect(isExternalOpenable("smb://host/share")).toBe(false);
    expect(isExternalOpenable("garbage")).toBe(false);
  });
});

describe("appRouteOf", () => {
  it("取本 origin URL 的 path + search + hash", () => {
    expect(appRouteOf("app://sigla/zh-CN/trade/BTC?tab=positions#x", "app://sigla")).toBe(
      "/zh-CN/trade/BTC?tab=positions#x",
    );
    expect(appRouteOf("https://sigla.pro/zh-CN/trade/BTC", "app://sigla")).toBeNull();
  });
});
