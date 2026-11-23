import { describe, expect, it } from "vitest";

import { mobileAppIdentity, parseMobileNetwork } from "./appIdentity";

// ADR-0303 §1 的身份表：两个网络是两个 App，字段逐一钉死（改任何一格都要回到 ADR 改表）。
describe("mobileAppIdentity（ADR-0303 §1）", () => {
  it("mainnet = Sigla：pro.sigla.mobile / sigla:// / sigla.pro / 主图标", () => {
    expect(mobileAppIdentity("mainnet")).toEqual({
      network: "mainnet",
      bundleId: "pro.sigla.mobile",
      displayName: "Sigla",
      icon: "./assets/icon.png",
      adaptiveIconForeground: "./assets/adaptive-icon.png",
      scheme: "sigla",
      associatedDomain: "sigla.pro",
    });
  });

  it("testnet = Sigla Testnet：pro.sigla.mobile.testnet / sigla-testnet:// / testnet.sigla.pro / 与主网同一图标（ADR-0342）", () => {
    expect(mobileAppIdentity("testnet")).toEqual({
      network: "testnet",
      bundleId: "pro.sigla.mobile.testnet",
      displayName: "Sigla Testnet",
      icon: "./assets/icon.png",
      adaptiveIconForeground: "./assets/adaptive-icon.png",
      scheme: "sigla-testnet",
      associatedDomain: "testnet.sigla.pro",
    });
  });

  it("两网身份除图标外没有任何一格相同（同装一台设备不抢 bundle / scheme / 链接；图标共用，ADR-0342）", () => {
    const mainnet = mobileAppIdentity("mainnet");
    const testnet = mobileAppIdentity("testnet");
    const shared = new Set(["icon", "adaptiveIconForeground"]);
    for (const key of Object.keys(mainnet) as (keyof typeof mainnet)[]) {
      if (shared.has(key)) continue;
      expect(testnet[key], key).not.toBe(mainnet[key]);
    }
  });
});

describe("parseMobileNetwork", () => {
  it("只认 mainnet / testnet", () => {
    expect(parseMobileNetwork("mainnet")).toBe("mainnet");
    expect(parseMobileNetwork("testnet")).toBe("testnet");
  });

  it.each([undefined, "", "Mainnet", "devnet", 1])(
    "缺失或非法（%s）直接抛，不回落任何网",
    (raw) => {
      expect(() => parseMobileNetwork(raw)).toThrow(/EXPO_PUBLIC_HL_NETWORK/);
    },
  );
});
