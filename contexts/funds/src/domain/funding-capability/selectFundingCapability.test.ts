import { describe, expect, it } from "vitest";

import { getFundingRoutes, type FundingRoute } from "../FundingRoute";
import { resolveUsdcRouting } from "../usdcRouting";
import type { FundingCapability } from "./FundingCapability";
import {
  selectFundingCapability,
  type FundingCapabilitySelectionInput,
} from "./selectFundingCapability";

// testnet 形状：usdcRouting 默认 cctp 时 deposit 方向同时带出 CCTP + 显式 Legacy Bridge 兼容项。
const ROUTES = getFundingRoutes(
  {
    getCurrentNetwork: () => "testnet",
    getChainId: () => 421_614,
    getRpcUrl: () => "https://rpc.example",
    getUsdcDecimals: () => 6,
    getMinDepositUsdc: () => "5",
    getCircleUsdcAddress: () => "0x1111111111111111111111111111111111111111",
    getCctpExtensionAddress: () => "0x2222222222222222222222222222222222222222",
    getCctpForwarderAddress: () => "0x3333333333333333333333333333333333333333",
    getCoreDepositWalletAddress: () => "0x4444444444444444444444444444444444444444",
    getHyperEvmRpcUrl: () => "https://hyperevm.example",
    getHyperEvmChainId: () => 998,
    getLegacyUsdcAddress: () => "0x5555555555555555555555555555555555555555",
    getLegacyBridgeAddress: () => "0x6666666666666666666666666666666666666666",
    isCctpFundingEnabled: () => true,
  },
  "deposit",
  resolveUsdcRouting({ depositRoute: "cctp", withdrawalRoute: "cctp" }, true),
);

function route(index: number): FundingRoute {
  const found = ROUTES[index];
  if (found === undefined) throw new Error("missing route fixture");
  return found;
}

function usdcCapability(index: number): FundingCapability {
  const bound = route(index);
  return {
    id: bound.id,
    kind: bound.id === "cctp" ? "usdc-cctp" : "usdc-legacy",
    direction: "deposit",
    asset: "USDC",
    chain: { id: String(bound.chainId), label: bound.labelKey },
    form: "amount",
    minimum: null,
    fee: null,
    eta: null,
    route: bound,
  };
}

/** vendor 族：没有绑定 first-party route。 */
const UNIT_BTC: FundingCapability = {
  id: "unit-deposit:BTC:bitcoin",
  kind: "unit-deposit",
  direction: "deposit",
  asset: "BTC",
  chain: { id: "bitcoin", label: "Bitcoin" },
  form: "address",
  minimum: "0.0003",
  fee: { amount: "0.00001", asset: "BTC" },
  eta: "20m",
  route: null,
};

function select(overrides: Partial<FundingCapabilitySelectionInput> = {}) {
  return selectFundingCapability({
    published: [usdcCapability(0)],
    configuredRoutes: ROUTES,
    isVendorPending: false,
    isUsdcRoutingFetched: true,
    assetSymbol: null,
    capabilityId: null,
    ...overrides,
  });
}

describe("selectFundingCapability", () => {
  it("资产选项逐字等于已发布资产集合，每项带该资产的全部 capability；未选取首项", () => {
    const selection = select({ published: [usdcCapability(0), usdcCapability(1), UNIT_BTC] });

    expect(selection.assetOptions).toEqual([
      { symbol: "USDC", capabilities: [usdcCapability(0), usdcCapability(1)] },
      { symbol: "BTC", capabilities: [UNIT_BTC] },
    ]);
    expect(selection.asset).toBe("USDC");
    expect(selection.capability).toEqual(usdcCapability(0));
    expect(selection.routes).toEqual([route(0), route(1)]);
  });

  it("选中资产不在已发布集合 ⇒ 回落首项（fail closed）", () => {
    const selection = select({ assetSymbol: "BTC" });

    expect(selection.asset).toBe("USDC");
    expect(selection.isRequestedAssetPending).toBe(false);
  });

  it("capabilityId 选中同资产下的另一条，route 随之生效；不认识的 id 回落首项", () => {
    const published = [usdcCapability(0), usdcCapability(1)];

    expect(select({ published, capabilityId: route(1).id }).route).toEqual(route(1));
    expect(select({ published, capabilityId: "nope" }).route).toEqual(route(0));
  });

  it("vendor 资产无 route ⇒ routes / route 落 configuredRoutes 默认占位，capability 照样可用", () => {
    const selection = select({ published: [usdcCapability(0), UNIT_BTC], assetSymbol: "BTC" });

    expect(selection.capability).toEqual(UNIT_BTC);
    expect(selection.routes).toBe(ROUTES);
    expect(selection.route).toEqual(route(0));
    expect(selection.isUnavailable).toBe(false);
  });

  it("发布集合为空 ⇒ isUnavailable，asset 为空串，route 仍有占位", () => {
    const selection = select({ published: [] });

    expect(selection.assetOptions).toEqual([]);
    expect(selection.asset).toBe("");
    expect(selection.capability).toBeNull();
    expect(selection.route).toEqual(route(0));
    expect(selection.isUnavailable).toBe(true);
  });

  it("vendor 报价在路上时不报不可用", () => {
    expect(select({ published: [], isVendorPending: true }).isUnavailable).toBe(false);
  });

  it("请求资产等 vendor 报价 ⇒ isRequestedAssetPending；已发布或报价已定案则不挂", () => {
    expect(select({ assetSymbol: "BTC", isVendorPending: true }).isRequestedAssetPending).toBe(
      true,
    );
    expect(
      select({ published: [UNIT_BTC], assetSymbol: "BTC", isVendorPending: true })
        .isRequestedAssetPending,
    ).toBe(false);
    expect(select({ assetSymbol: null, isVendorPending: true }).isRequestedAssetPending).toBe(
      false,
    );
  });

  it("usdcRouting 未读回 ⇒ 仅绑 route 的 capability 报 isRouteResolving", () => {
    const published = [usdcCapability(0), UNIT_BTC];

    expect(select({ published, isUsdcRoutingFetched: false }).isRouteResolving).toBe(true);
    expect(
      select({ published, isUsdcRoutingFetched: false, assetSymbol: "BTC" }).isRouteResolving,
    ).toBe(false);
    expect(select({ published }).isRouteResolving).toBe(false);
  });
});
