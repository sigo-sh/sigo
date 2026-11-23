import { describe, expect, it } from "vitest";

import { NetworkConfig } from "@sigla/shared-kernel";

import { fundingCapabilityAssets } from "./FundingCapability";
import {
  FUNDING_CAPABILITY_MANIFEST,
  type FundingCapabilityManifestEntry,
} from "./fundingCapabilityManifest";
import {
  resolveFundingCapabilities,
  type FundingCapabilityInput,
  type FundingVendorQuotes,
} from "./resolveFundingCapabilities";

// 首发资产范围（SIGLA-961，ADR-0145 Addendum 2026-10-04）。其余发布门见 resolveFundingCapabilities.test.ts。

const UNIT_ETH_DEPOSIT: FundingCapabilityManifestEntry = {
  kind: "unit-deposit",
  asset: "ETH",
  chain: { id: "ethereum", label: "Ethereum" },
  quoteKey: "ethereum",
  minimum: "0.007",
  feeAsset: "ETH",
};

const UNIT_ETH_WITHDRAW: FundingCapabilityManifestEntry = {
  ...UNIT_ETH_DEPOSIT,
  kind: "unit-withdraw",
  coreTokens: {
    mainnet: { name: "UETH", tokenId: "0xe1edd30daaf5caac3fe63569e24748da" },
    testnet: { name: "UETH", tokenId: "0xe4371d8166f362d6578725f11e0a14f3" },
  },
};

const USDT_SWAP_DEPOSIT = FUNDING_CAPABILITY_MANIFEST.find((entry) => entry.kind === "usdt-swap")!;
const ALLOWLISTED = "0x00000000000000000000000000000000000000aa";
const OPEN_USDT_RELEASE = { networkEnabled: true, allowlist: null, account: null } as const;

// 报价表铺满生产 manifest 的全部 network key ⇒ 被拦只可能是首发范围，不是漂移。
const ALL_QUOTES: FundingVendorQuotes = {
  quotes: new Map(
    FUNDING_CAPABILITY_MANIFEST.map((entry) => [
      entry.quoteKey,
      { depositFee: "0.1", withdrawalFee: "0.1", depositEta: "3m", withdrawalEta: "3m" },
    ]),
  ),
};

// routes 置空：USDC first-party 发布与本门无关（见主测试文件「既有 USDC 零回归」）。
function input(overrides: Partial<FundingCapabilityInput> = {}): FundingCapabilityInput {
  return {
    direction: "deposit",
    authorization: { unit: true, usdtSwap: true },
    unitWithdrawEnabled: true,
    network: "testnet",
    launchAssets: null,
    routes: [],
    manifest: [UNIT_ETH_DEPOSIT],
    quotes: ALL_QUOTES,
    ...overrides,
  };
}

describe("resolveFundingCapabilities — 首发资产范围（SIGLA-961）", () => {
  const UNIT_BTC_DEPOSIT: FundingCapabilityManifestEntry = {
    ...UNIT_ETH_DEPOSIT,
    asset: "BTC",
    chain: { id: "bitcoin", label: "Bitcoin" },
  };

  it("范围为 null（全开）⇒ 不额外拦截", () => {
    const { published } = resolveFundingCapabilities(
      input({ manifest: [UNIT_BTC_DEPOSIT, UNIT_ETH_DEPOSIT] }),
    );

    expect(fundingCapabilityAssets(published)).toEqual(["BTC", "ETH"]);
  });

  it("不在范围内的 vendor 资产 ⇒ not-launched，在范围内的照常发布", () => {
    const { published, rejected } = resolveFundingCapabilities(
      input({ manifest: [UNIT_BTC_DEPOSIT, UNIT_ETH_DEPOSIT], launchAssets: ["ETH"] }),
    );

    expect(fundingCapabilityAssets(published)).toEqual(["ETH"]);
    expect(rejected).toEqual([
      {
        id: "unit-deposit:BTC:bitcoin",
        kind: "unit-deposit",
        asset: "BTC",
        reason: "not-launched",
      },
    ]);
  });

  it("空范围 ⇒ vendor 资产全拦", () => {
    const { published, rejected } = resolveFundingCapabilities(input({ launchAssets: [] }));

    expect(published).toEqual([]);
    expect(rejected.map((rejection) => rejection.reason)).toEqual(["not-launched"]);
  });

  it("首发范围与签名路径闸相互独立：提现闸开着也只放出范围内资产", () => {
    const { published, rejected } = resolveFundingCapabilities(
      input({
        direction: "withdraw",
        unitWithdrawEnabled: true,
        launchAssets: ["ETH"],
        manifest: [{ ...UNIT_ETH_WITHDRAW, asset: "BTC" }, UNIT_ETH_WITHDRAW],
      }),
    );

    expect(fundingCapabilityAssets(published)).toEqual(["ETH"]);
    expect(rejected.map((rejection) => rejection.reason)).toEqual(["not-launched"]);
  });

  it("USDT 在范围内也仍受既有白名单门约束", () => {
    const { rejected } = resolveFundingCapabilities(
      input({
        manifest: [USDT_SWAP_DEPOSIT],
        quotes: null,
        launchAssets: ["USDT"],
        usdtSwapRelease: { networkEnabled: true, allowlist: [], account: ALLOWLISTED },
      }),
    );

    expect(rejected[0]?.reason).toBe("account-not-allowlisted");
  });

  it("owner 授权关 ⇒ vendor-not-authorized 优先于 not-launched", () => {
    const { rejected } = resolveFundingCapabilities(
      input({ authorization: { unit: false, usdtSwap: false }, launchAssets: [] }),
    );

    expect(rejected[0]?.reason).toBe("vendor-not-authorized");
  });
});

describe("生产配置钉死：mainnet 首发 vendor 资产只有 ETH（USDT 另受白名单门，SIGLA-961）", () => {
  const mainnet = new NetworkConfig(null);

  it.each(["deposit", "withdraw"] as const)(
    "%s：签名路径闸全开 + USDT 已放量时，mainnet 发布的资产也只有 USDC / ETH（USDT 仅充值）",
    (direction) => {
      const { published } = resolveFundingCapabilities({
        direction,
        authorization: { unit: true, usdtSwap: true },
        unitWithdrawEnabled: true,
        network: mainnet.getCurrentNetwork(),
        usdtSwapRelease: OPEN_USDT_RELEASE,
        launchAssets: mainnet.getFundingLaunchAssets(),
        routes: [],
        manifest: FUNDING_CAPABILITY_MANIFEST,
        quotes: ALL_QUOTES,
      });

      expect(fundingCapabilityAssets(published)).toEqual(
        direction === "deposit" ? ["USDT", "ETH"] : ["ETH"],
      );
    },
  );
});
