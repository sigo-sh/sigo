import { describe, expect, it } from "vitest";

import { NETWORK_PROFILE, readEasJson, resolveSubmitIos } from "../../../scripts/easJson.mjs";
import { ASC_APP_IDS, upgradeLinks } from "./appStoreLink";

describe("强制升级页的商店落点（ADR-0319 §6 / ADR-0303）", () => {
  it("两个 App 的 Apple ID 与 eas.json submit profile 的 ascAppId 一致", () => {
    const easJson = readEasJson();
    for (const network of ["mainnet", "testnet"] as const)
      expect(resolveSubmitIos(easJson, NETWORK_PROFILE[network]).ascAppId).toBe(
        ASC_APP_IDS[network],
      );
  });

  it("mainnet 去 App Store、testnet 去 TestFlight、Android 去 Google Play，各有 https 备用", () => {
    expect(upgradeLinks("mainnet", "ios", "pro.sigla.mobile")).toEqual({
      primary: "itms-apps://apps.apple.com/app/id6835119912",
      fallback: "https://apps.apple.com/app/id6835119912",
    });
    expect(upgradeLinks("testnet", "ios", "pro.sigla.mobile.testnet")).toEqual({
      primary: "itms-beta://beta.itunes.apple.com/v1/app/6835120216",
      fallback: "https://beta.itunes.apple.com/v1/app/6835120216",
    });
    expect(upgradeLinks("testnet", "android", "pro.sigla.mobile.testnet").fallback).toBe(
      "https://play.google.com/store/apps/details?id=pro.sigla.mobile.testnet",
    );
  });
});
