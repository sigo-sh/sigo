import { describe, expect, it } from "vitest";

import {
  CHASE_BROWSER_LIFECYCLE_WARNING,
  countHiddenWarningsOnNetwork,
  DISMISSIBLE_WARNING_IDS,
  hiddenWarningKey,
  isWarningHidden,
  parseHiddenWarningKey,
  recoverHiddenWarningKeys,
  withHiddenWarning,
  withoutNetworkHiddenWarnings,
} from "./hiddenWarnings";

describe("hidden warning identity", () => {
  it("registry 只登记 chase.browserLifecycle 一条", () => {
    expect(DISMISSIBLE_WARNING_IDS).toEqual(["chase.browserLifecycle"]);
  });

  it("持久化键带 network 段，两网络互不相认", () => {
    expect(hiddenWarningKey("testnet", CHASE_BROWSER_LIFECYCLE_WARNING)).toBe(
      "testnet:chase.browserLifecycle@*",
    );
    expect(hiddenWarningKey("mainnet", CHASE_BROWSER_LIFECYCLE_WARNING)).toBe(
      "mainnet:chase.browserLifecycle@*",
    );

    const hiddenOnTestnet = withHiddenWarning([], "testnet", CHASE_BROWSER_LIFECYCLE_WARNING);
    expect(isWarningHidden(hiddenOnTestnet, "testnet", CHASE_BROWSER_LIFECYCLE_WARNING)).toBe(true);
    expect(isWarningHidden(hiddenOnTestnet, "mainnet", CHASE_BROWSER_LIFECYCLE_WARNING)).toBe(
      false,
    );
  });

  it("重复隐藏不会写第二条", () => {
    const once = withHiddenWarning([], "testnet", CHASE_BROWSER_LIFECYCLE_WARNING);
    expect(withHiddenWarning(once, "testnet", CHASE_BROWSER_LIFECYCLE_WARNING)).toBe(once);
  });

  it("scopeKey 允许含冒号（HIP-3 identifier），按末个 @ 切分", () => {
    expect(parseHiddenWarningKey("mainnet:chase.browserLifecycle@felix:CRCL")).toEqual({
      network: "mainnet",
      identity: { warningId: "chase.browserLifecycle", scopeKey: "felix:CRCL" },
    });
  });

  it("脏键与 registry 外的 id 恢复时丢弃，重复键去重", () => {
    expect(
      recoverHiddenWarningKeys([
        "testnet:chase.browserLifecycle@*",
        "testnet:chase.browserLifecycle@*",
        "testnet:some.unknownWarning@*",
        "devnet:chase.browserLifecycle@*",
        "chase.browserLifecycle@*",
        "testnet:chase.browserLifecycle@",
        42,
      ]),
    ).toEqual(["testnet:chase.browserLifecycle@*"]);
    expect(recoverHiddenWarningKeys("nope")).toEqual([]);
    expect(recoverHiddenWarningKeys(undefined)).toEqual([]);
  });

  it("恢复全部只清当前网络，另一网络保留", () => {
    const keys = ["testnet:chase.browserLifecycle@*", "mainnet:chase.browserLifecycle@*"];

    expect(withoutNetworkHiddenWarnings(keys, "testnet")).toEqual([
      "mainnet:chase.browserLifecycle@*",
    ]);
    expect(countHiddenWarningsOnNetwork(keys, "testnet")).toBe(1);
    expect(
      countHiddenWarningsOnNetwork(withoutNetworkHiddenWarnings(keys, "testnet"), "testnet"),
    ).toBe(0);
    expect(
      countHiddenWarningsOnNetwork(withoutNetworkHiddenWarnings(keys, "testnet"), "mainnet"),
    ).toBe(1);
  });
});
