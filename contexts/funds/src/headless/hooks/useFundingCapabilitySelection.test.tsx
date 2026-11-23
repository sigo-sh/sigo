// @vitest-environment jsdom
import { createElement, type PropsWithChildren } from "react";
import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { bindRuntime, platformRuntimeSlot, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { createTestPlatformRuntime } from "@sigla/shared-kernel/testing";

import { createCoreEvmTransferAsset } from "../../domain/CoreEvmTransferAsset";
import type { FundingCapability } from "../../domain/funding-capability/FundingCapability";
import { getFundingRoutes } from "../../domain/FundingRoute";
import { resolveUsdcRouting } from "../../domain/usdcRouting";
import type { UseFundingCapabilitiesOptions } from "./useFundingCapabilities";
import { useFundingCapabilitySelection } from "./useFundingCapabilitySelection";

const mocks = vi.hoisted(() => ({
  published: [] as FundingCapability[],
  isVendorPending: false,
  usdcRoutingFetched: true,
  capabilityReadsEnabled: undefined as boolean | undefined,
  capabilityOptions: null as UseFundingCapabilitiesOptions | null,
  usdcRoutingEnabled: undefined as boolean | undefined,
}));

vi.mock("./useFundingCapabilities", () => ({
  useFundingCapabilities: (options: UseFundingCapabilitiesOptions) => {
    mocks.capabilityReadsEnabled = options.enabled;
    mocks.capabilityOptions = options;
    return { published: mocks.published, rejected: [], isVendorPending: mocks.isVendorPending };
  },
}));

// 测试环境不发真实 /info 请求；夹具固定为 testnet 实测形状（两方向 cctp），
// 与下方 ROUTES 构造保持一致。
vi.mock("./useUsdcRouting", () => ({
  useUsdcRouting: (enabled?: boolean) => {
    mocks.usdcRoutingEnabled = enabled;
    return {
      isFetched: mocks.usdcRoutingFetched,
      data: { depositRouteId: "cctp", withdrawalRouteId: "cctp" },
    };
  },
}));

// 两条 USDC route 的夹具（testnet 才同时发布 CCTP + legacy——usdcRouting 默认 cctp 时，
// deposit 方向还会带出显式 Legacy Bridge 兼容项）。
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

function usdcCapability(index: number): FundingCapability {
  const route = ROUTES[index];
  if (route === undefined) throw new Error("missing route fixture");
  return {
    id: route.id,
    kind: route.id === "cctp" ? "usdc-cctp" : "usdc-legacy",
    direction: "deposit",
    asset: "USDC",
    chain: { id: String(route.chainId), label: route.labelKey },
    form: "amount",
    minimum: null,
    fee: null,
    eta: null,
    route,
  };
}

/** vendor 族（授权后才可能出现）：没有绑定 first-party route。 */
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

/** 平台 runtime：testnet NetworkConfig（锁定）；发布门断言读同一个实例。 */
const platform = createTestPlatformRuntime();

function wrapper({ children }: PropsWithChildren) {
  return createElement(
    RuntimeRegistryProvider,
    { create: () => [bindRuntime(platformRuntimeSlot, platform)] },
    children,
  );
}

function renderSelection<T>(hook: () => T) {
  return renderHook(hook, { wrapper });
}

beforeEach(() => {
  mocks.published = [usdcCapability(0)];
  mocks.isVendorPending = false;
  mocks.usdcRoutingFetched = true;
});

describe("useFundingCapabilitySelection", () => {
  it("Asset 下拉逐字等于已发布 capability 的资产集合", () => {
    mocks.published = [usdcCapability(0), UNIT_BTC];
    const { result } = renderSelection(() => useFundingCapabilitySelection("deposit"));

    expect(result.current.assetOptions.map((option) => option.symbol)).toEqual(["USDC", "BTC"]);
    expect(result.current.asset).toBe("USDC");
    expect(result.current.isUnavailable).toBe(false);
  });

  it("发布集合为空 ⇒ isUnavailable，宿主据此不铺表单", () => {
    mocks.published = [];
    const { result } = renderSelection(() => useFundingCapabilitySelection("deposit"));

    expect(result.current.assetOptions).toEqual([]);
    expect(result.current.isUnavailable).toBe(true);
  });

  it("选中 vendor 族资产（无 route，form=address）⇒ 照样可用，capability 即宿主渲染依据", () => {
    mocks.published = [usdcCapability(0), UNIT_BTC];
    const { result } = renderSelection(() => useFundingCapabilitySelection("deposit"));

    act(() => result.current.selectAsset("BTC"));

    expect(result.current.asset).toBe("BTC");
    expect(result.current.isUnavailable).toBe(false);
    expect(result.current.capability).toEqual(UNIT_BTC);

    act(() => result.current.selectAsset("USDC"));
    expect(result.current.isUnavailable).toBe(false);
    expect(result.current.capability?.kind).toBe("usdc-cctp");
  });

  it("发布集合里某资产确实一条 capability 都没有 ⇒ fail closed，但切回来即自愈", () => {
    mocks.published = [usdcCapability(0)];
    const { result, rerender } = renderSelection(() => useFundingCapabilitySelection("deposit"));

    mocks.published = [];
    rerender();
    expect(result.current.isUnavailable).toBe(true);

    mocks.published = [usdcCapability(0)];
    rerender();
    expect(result.current.isUnavailable).toBe(false);
  });

  it("vendor 报价还在路上时不报不可用——避免弹窗先闪一下不可用态再变回表单", () => {
    mocks.published = [];
    mocks.isVendorPending = true;
    const { result } = renderSelection(() => useFundingCapabilitySelection("deposit"));

    expect(result.current.assetOptions).toEqual([]);
    expect(result.current.isUnavailable).toBe(false);
  });

  it("usdcRouting 仍是占位 ⇒ USDC 报 isRouteResolving；vendor 资产不受影响", () => {
    mocks.published = [usdcCapability(0), UNIT_BTC];
    mocks.usdcRoutingFetched = false;
    const { result } = renderSelection(() => useFundingCapabilitySelection("deposit"));

    expect(result.current.isRouteResolving).toBe(true);
    act(() => result.current.selectAsset("BTC"));
    expect(result.current.isRouteResolving).toBe(false);
  });

  it("换资产会丢掉上一族的 route 选择，不把旧 route 带过去", () => {
    mocks.published = [usdcCapability(0), usdcCapability(1), UNIT_BTC];
    const { result } = renderSelection(() => useFundingCapabilitySelection("deposit"));

    act(() => result.current.selectRoute("legacy-bridge"));
    expect(result.current.route.id).toBe("legacy-bridge");

    act(() => result.current.selectAsset("BTC"));
    act(() => result.current.selectAsset("USDC"));

    expect(result.current.route.id).toBe(ROUTES[0]?.id);
  });

  it("上游能力漂移让当前选中资产消失时回落首项，不保留发布不出来的资产", () => {
    mocks.published = [usdcCapability(0), UNIT_BTC];
    const { result, rerender } = renderSelection(() => useFundingCapabilitySelection("deposit"));

    act(() => result.current.selectAsset("BTC"));
    expect(result.current.asset).toBe("BTC");

    mocks.published = [usdcCapability(0)];
    rerender();

    expect(result.current.asset).toBe("USDC");
  });
});

describe("useFundingCapabilitySelection — HyperEVM route（SIGLA-875）", () => {
  it("传 hyperEvmUsdcAsset 时 routes 带出该 route，可切选中并生效", () => {
    const availability = createCoreEvmTransferAsset({
      name: "USDC",
      tokenIndex: 0,
      tokenId: "0xusdc",
      coreWeiDecimals: 8,
      evmContract: {
        address: "0xaf88d065e77c8cC2239327C5EDb3A432268e5831",
        extraWeiDecimals: -2,
      },
      isHyperEvmNative: false,
      coreDepositWallet: {
        walletAddress: "0x6b9e773128f453f5c2c60935ee2de2cbc5390a24",
        usdcAddress: "0xb88339CB7199b77E23DB6E890353E22632Ba630f",
      },
    });
    if (!availability.available) throw new Error("test fixture asset is not available");

    const hyperEvmRoute = getFundingRoutes(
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
      availability.asset,
    ).find((candidate) => candidate.id === "hyperevm");
    if (!hyperEvmRoute) throw new Error("test fixture missing hyperevm route");

    const hyperEvmCapability: FundingCapability = {
      id: "hyperevm",
      kind: "usdc-hyperevm",
      direction: "deposit",
      asset: "USDC",
      chain: { id: String(hyperEvmRoute.chainId), label: hyperEvmRoute.labelKey },
      form: "amount",
      minimum: null,
      fee: null,
      eta: null,
      route: hyperEvmRoute,
    };
    mocks.published = [usdcCapability(0), hyperEvmCapability];

    const { result } = renderSelection(() =>
      useFundingCapabilitySelection("deposit", { hyperEvmUsdcAsset: availability.asset }),
    );

    expect(result.current.routes.map((route) => route.id)).toEqual(["cctp", "hyperevm"]);

    act(() => result.current.selectRoute("hyperevm"));
    expect(result.current.route.id).toBe("hyperevm");
  });
});

describe("useFundingCapabilitySelection — 读在场与入口预选", () => {
  it("enabled=false 时两条读都关（web 弹窗关着不发读）；缺省为开", () => {
    renderSelection(() => useFundingCapabilitySelection("deposit", { enabled: false }));
    expect(mocks.usdcRoutingEnabled).toBe(false);
    expect(mocks.capabilityReadsEnabled).toBe(false);

    renderSelection(() => useFundingCapabilitySelection("deposit"));
    expect(mocks.usdcRoutingEnabled).toBe(true);
    expect(mocks.capabilityReadsEnabled).toBe(true);
  });

  it("发布门全部从平台 runtime 的 NetworkConfig 自读，master 地址喂 USDT 放量白名单（SIGLA-879/880）", () => {
    const account = "0x7777777777777777777777777777777777777777";
    renderSelection(() => useFundingCapabilitySelection("deposit", { account }));
    const { network: config } = platform;
    const network = config.getCurrentNetwork();
    expect(mocks.capabilityOptions).toMatchObject({
      direction: "deposit",
      authorization: config.getFundingVendorAuthorization(),
      unitWithdrawEnabled: config.isUnitWithdrawEnabled(),
      usdtSwapRelease: {
        networkEnabled: config.isUsdtSwapEnabled(),
        allowlist: config.getUsdtSwapAllowlist(),
        account,
      },
      launchAssets: config.getFundingLaunchAssets(),
      network,
    });
  });

  it("requestedCoin 经 wrapped token 名反查显示符号并预选（SIGLA-887）", () => {
    mocks.published = [usdcCapability(0), UNIT_BTC];
    const coin = platform.network.getCurrentNetwork() === "mainnet" ? "UBTC" : "UNIT";
    const { result } = renderSelection(() =>
      useFundingCapabilitySelection("deposit", { requestedCoin: coin }),
    );
    expect(result.current.asset).toBe("BTC");
    expect(result.current.isRequestedAssetPending).toBe(false);
  });

  it("请求资产还等 vendor 报价 ⇒ isRequestedAssetPending，先不铺 USDC 表单", () => {
    mocks.published = [usdcCapability(0)];
    mocks.isVendorPending = true;
    const { result } = renderSelection(() =>
      useFundingCapabilitySelection("deposit", { requestedCoin: "BTC" }),
    );
    expect(result.current.asset).toBe("USDC");
    expect(result.current.isRequestedAssetPending).toBe(true);
  });

  it("请求资产确实不发布 ⇒ 回落首项，不挂加载态", () => {
    mocks.published = [usdcCapability(0)];
    const { result } = renderSelection(() =>
      useFundingCapabilitySelection("deposit", { requestedCoin: "DOGE" }),
    );
    expect(result.current.asset).toBe("USDC");
    expect(result.current.isRequestedAssetPending).toBe(false);
  });
});
