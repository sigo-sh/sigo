import { describe, expect, it } from "vitest";

import {
  connectionsDoneCode,
  connectionsDoneCodeFromArgv,
  deepLinkRouteFromArgv,
  launchRoute,
  parseDeepLink,
} from "./deepLink";

describe("parseDeepLink", () => {
  const scheme = "sigla-testnet";

  it("白名单路径 → 不含 locale 段的 App 内路由", () => {
    expect(parseDeepLink("sigla-testnet://trade/BTC", scheme)).toBe("/trade/BTC");
    expect(parseDeepLink("sigla-testnet:///trade/BTC", scheme)).toBe("/trade/BTC");
    expect(parseDeepLink("sigla-testnet://trade/BTC/", scheme)).toBe("/trade/BTC");
    expect(parseDeepLink("sigla-testnet://portfolio", scheme)).toBe("/portfolio");
    expect(parseDeepLink(`sigla-testnet://vaults/0x${"a".repeat(40)}`, scheme)).toBe(
      `/vaults/0x${"a".repeat(40)}`,
    );
  });

  it("HL coin 原文（HIP-3 `:` / spot pair `/` / `@` 索引 / 转义的 `#`）保留", () => {
    for (const coin of ["xyz:TSLA", "PURR/USDC", "@107", "%23123", "kPEPE"])
      expect(parseDeepLink(`sigla-testnet://trade/${coin}`, scheme)).toBe(`/trade/${coin}`);
  });

  it("query / hash 一律丢弃", () => {
    expect(parseDeepLink("sigla-testnet://trade/BTC?x=1#y", scheme)).toBe("/trade/BTC");
  });

  it("非白名单路径 / 别的 scheme / 畸形链接 → null", () => {
    for (const url of [
      "sigla-testnet://pair/abc",
      "sigla-testnet://settings",
      "sigla-testnet://devices",
      "sigla-testnet://trade",
      "sigla-testnet://trade/BTC/USDC/X",
      "sigla-testnet://trade/B TC",
      "sigla-testnet://trade/%2F..%2Fpair",
      "sigla-testnet://en/trade/BTC",
      "sigla-testnet://vaults/0xabc",
      "sigla-testnet://",
      "sigla://trade/BTC",
      "siglaio://trade/BTC",
      "https://sigla.pro/trade/BTC",
      "not a url",
      `sigla-testnet://trade/${"A".repeat(200)}`,
    ])
      expect(parseDeepLink(url, scheme), url).toBeNull();
  });
});

describe("deepLinkRouteFromArgv", () => {
  it("Windows 冷启动 / second-instance：从命令行里挑出本 scheme 的链接", () => {
    const argv = ["C:\\Sigla Testnet\\Sigla Testnet.exe", "--flag", "sigla-testnet://trade/ETH"];
    expect(deepLinkRouteFromArgv(argv, "sigla-testnet")).toBe("/trade/ETH");
  });

  it("没有链接、链接非法或是别的 scheme → null", () => {
    expect(deepLinkRouteFromArgv(["/Applications/Sigla Testnet.app"], "sigla-testnet")).toBeNull();
    expect(deepLinkRouteFromArgv(["x", "sigla-testnet://settings"], "sigla-testnet")).toBeNull();
    expect(deepLinkRouteFromArgv(["x", "sigla://trade/ETH"], "sigla-testnet")).toBeNull();
  });
});

describe("connectionsDoneCode", () => {
  const CODE = "a".repeat(43);

  it("只认本 scheme 的 connections/done（两种写法），没带码回 null", () => {
    expect(connectionsDoneCode("sigla-testnet://connections/done", "sigla-testnet")).toBeNull();
    expect(connectionsDoneCode("sigla-testnet:///connections/done/", "sigla-testnet")).toBeNull();
    expect(connectionsDoneCode("sigla://connections/done", "sigla-testnet")).toBe(false);
  });

  it("带单个形状正确的完成码 → 码（ADR-0302）", () => {
    expect(connectionsDoneCode(`sigla://connections/done?c=${CODE}`, "sigla")).toBe(CODE);
  });

  it("别的参数 / 坏码 / hash / 别的路径 / 坏链接一律不认，也不进导航白名单", () => {
    expect(connectionsDoneCode("sigla://connections/done?x=1", "sigla")).toBe(false);
    expect(connectionsDoneCode("sigla://connections/done?c=short", "sigla")).toBe(false);
    expect(connectionsDoneCode(`sigla://connections/done?c=${CODE}&x=1`, "sigla")).toBe(false);
    expect(connectionsDoneCode("sigla://connections/done#c", "sigla")).toBe(false);
    expect(connectionsDoneCode("sigla://connections", "sigla")).toBe(false);
    expect(connectionsDoneCode("sigla://connections/done/x", "sigla")).toBe(false);
    expect(connectionsDoneCode("not a url", "sigla")).toBe(false);
    expect(parseDeepLink("sigla://connections/done", "sigla")).toBeNull();
    expect(parseDeepLink(`sigla://connections/done?c=${CODE}`, "sigla")).toBeNull();
  });

  it("Windows argv 取本 scheme 的那个参数", () => {
    expect(
      connectionsDoneCodeFromArgv(["Sigla.exe", `sigla://connections/done?c=${CODE}`], "sigla"),
    ).toBe(CODE);
    expect(
      connectionsDoneCodeFromArgv(["Sigla.exe", "sigla://connections/done"], "sigla"),
    ).toBeNull();
    expect(connectionsDoneCodeFromArgv(["Sigla.exe", "sigla://trade/BTC"], "sigla")).toBe(false);
    expect(connectionsDoneCodeFromArgv(["Sigla.exe"], "sigla")).toBe(false);
  });
});

describe("launchRoute", () => {
  it("无深链：恢复上次路由，首启进系统 locale 的 ETH 交易页", () => {
    expect(launchRoute({ lastRoute: "/ja-JP/portfolio", systemLocale: "en-US" })).toBe(
      "/ja-JP/portfolio",
    );
    expect(launchRoute({ lastRoute: undefined, systemLocale: "zh-CN" })).toBe("/zh-CN/trade/ETH");
  });

  it("有深链：沿用上次路由的 locale，取不到才用系统 locale", () => {
    expect(
      launchRoute({
        lastRoute: "/ja-JP/portfolio",
        deepLinkRoute: "/trade/BTC",
        systemLocale: "en-US",
      }),
    ).toBe("/ja-JP/trade/BTC");
    expect(
      launchRoute({ lastRoute: undefined, deepLinkRoute: "/trade/BTC", systemLocale: "zh-CN" }),
    ).toBe("/zh-CN/trade/BTC");
    expect(
      launchRoute({
        lastRoute: "/xx/portfolio",
        deepLinkRoute: "/trade/BTC",
        systemLocale: "en-US",
      }),
    ).toBe("/en-US/trade/BTC");
  });
});
