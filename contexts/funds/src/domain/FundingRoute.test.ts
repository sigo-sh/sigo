import { describe, expect, it } from "vitest";

import type { Address } from "@sigla/shared-kernel";

import { createCoreEvmTransferAsset } from "./CoreEvmTransferAsset";
import { getDefaultFundingRoute, getFundingRoutes, offersHyperEvmRoute } from "./FundingRoute";
import { resolveUsdcRouting } from "./usdcRouting";

const CIRCLE_USDC = "0x75faf114eafb1BDbe2F0316DF893fd58CE46AA4d";
const USDC2 = "0x1baAbB04529D43a73232B713C0FE471f7c7334d5";
const HYPEREVM_USDC = "0xB68b48EF4A65e2c4A55D6a5B5D6E7E75Fb6A9d3f";

function makeNetwork(cctpEnabled: boolean) {
  return {
    getCurrentNetwork: () => (cctpEnabled ? ("testnet" as const) : ("mainnet" as const)),
    getChainId: () => (cctpEnabled ? 421614 : 42161),
    getRpcUrl: () => "https://example.invalid",
    getUsdcDecimals: () => 6,
    getMinDepositUsdc: () => "5",
    getCircleUsdcAddress: () => CIRCLE_USDC as Address,
    getCctpExtensionAddress: () => "0x8E4e3d0E95C1bEC4F3eC7F69aa48473E0Ab6eB8D" as Address,
    getCctpForwarderAddress: () => "0x02e39ECb8368b41bF68FF99ff351aC9864e5E2a2" as Address,
    getCoreDepositWalletAddress: () => "0x0B80659a4076E9E93C7DbE0f10675A16a3e5C206" as Address,
    getHyperEvmRpcUrl: () => "https://rpc.hyperliquid-testnet.xyz/evm",
    getHyperEvmChainId: () => (cctpEnabled ? 998 : 999),
    getLegacyUsdcAddress: () => USDC2 as Address,
    getLegacyBridgeAddress: () => "0x08cfc1B6b2dCF36A1480b99353A354AA8AC56f89" as Address,
    isCctpFundingEnabled: () => cctpEnabled,
  };
}

const CCTP_BOTH_WAYS = resolveUsdcRouting({ depositRoute: "cctp", withdrawalRoute: "cctp" }, true);
const LEGACY_BOTH_WAYS = resolveUsdcRouting(null, true);

function makeHyperEvmUsdcAsset() {
  const availability = createCoreEvmTransferAsset({
    name: "USDC",
    tokenIndex: 0,
    tokenId: "0x6d1e7cde53ba9467b783cb7c530ce054",
    coreWeiDecimals: 8,
    evmContract: { address: HYPEREVM_USDC as Address, extraWeiDecimals: -2 },
    isHyperEvmNative: false,
    coreDepositWallet: {
      walletAddress: "0x6b9e773128f453f5c2c60935ee2de2cbc5390a24",
      usdcAddress: "0xb88339CB7199b77E23DB6E890353E22632Ba630f",
    },
  });
  if (!availability.available) throw new Error("test fixture asset is not available");
  return availability.asset;
}

describe("FundingRoute", () => {
  it("usdcRouting 默认 cctp 时，deposit 出 [cctp, legacy]（legacy 是显式 Legacy Bridge 兼容项）", () => {
    const routes = getFundingRoutes(makeNetwork(true), "deposit", CCTP_BOTH_WAYS);

    expect(getDefaultFundingRoute(routes).id).toBe("cctp");
    expect(routes).toMatchObject([
      {
        id: "cctp",
        balance: { tokenAddress: CIRCLE_USDC },
        deposit: { kind: "cctp" },
        withdraw: { kind: "cctp" },
        destinationAsset: "Circle USDC",
      },
      {
        id: "legacy-bridge",
        labelKey: "arbitrum-legacy",
        balance: { tokenAddress: USDC2 },
        deposit: { kind: "legacy-transfer" },
        withdraw: { kind: "legacy-withdraw3" },
        destinationAsset: "USDC2",
      },
    ]);
    expect(routes[0]?.labelKey).toBe("arbitrum");
  });

  it("usdcRouting 默认 cctp 时，withdraw 只出默认单项——不给用户手选 Legacy（ADR-0145 决策 4）", () => {
    const routes = getFundingRoutes(makeNetwork(true), "withdraw", CCTP_BOTH_WAYS);
    expect(routes.map((route) => route.id)).toEqual(["cctp"]);
  });

  it("usdcRouting 按 Legacy 兜底（读失败 / mainnet 安全门关闭）时不发布可误触的 CCTP route", () => {
    const routes = getFundingRoutes(makeNetwork(false), "deposit", LEGACY_BOTH_WAYS);
    expect(routes.map((route) => route.id)).toEqual(["legacy-bridge"]);
    // Legacy 作为默认 route 时标签就是链名，不带 (Legacy Bridge) 后缀；mainnet bridge2 收原生
    // USDC，无额外警示（ADR-0145 决策 4）。
    expect(getDefaultFundingRoute(routes)).toMatchObject({
      id: "legacy-bridge",
      labelKey: "arbitrum",
      destinationAsset: "Circle USDC",
      warning: null,
    });
  });

  it("CCTP 关键合约地址错误时 fail closed，不发布可执行 route", () => {
    expect(() =>
      getFundingRoutes(
        {
          ...makeNetwork(true),
          getCctpForwarderAddress: () => "0x0000000000000000000000000000000000000000" as Address,
        },
        "deposit",
        CCTP_BOTH_WAYS,
      ),
    ).toThrow("Invalid funding route CCTP forwarder address");
  });

  it("不传 hyperEvmUsdcAsset 时不追加 HyperEVM route（零回归既有两条 Arbitrum route）", () => {
    const deposit = getFundingRoutes(makeNetwork(true), "deposit", CCTP_BOTH_WAYS);
    const withdraw = getFundingRoutes(makeNetwork(true), "withdraw", CCTP_BOTH_WAYS);
    expect(deposit.map((route) => route.id)).toEqual(["cctp", "legacy-bridge"]);
    expect(withdraw.map((route) => route.id)).toEqual(["cctp"]);
  });

  it("传 hyperEvmUsdcAsset 时 deposit/withdraw 都追加 HyperEVM 作为显式第二项（ADR-0145 决策 4）", () => {
    const asset = makeHyperEvmUsdcAsset();
    const deposit = getFundingRoutes(makeNetwork(true), "deposit", CCTP_BOTH_WAYS, asset);
    const withdraw = getFundingRoutes(makeNetwork(true), "withdraw", CCTP_BOTH_WAYS, asset);

    expect(deposit.map((route) => route.id)).toEqual(["cctp", "legacy-bridge", "hyperevm"]);
    expect(withdraw.map((route) => route.id)).toEqual(["cctp", "hyperevm"]);

    const hyperEvm = deposit.find((route) => route.id === "hyperevm");
    expect(hyperEvm).toMatchObject({
      id: "hyperevm",
      labelKey: "hyperevm",
      chainId: 998,
      balance: { tokenAddress: HYPEREVM_USDC, decimals: 6 },
      deposit: { kind: "core-evm-transfer" },
      withdraw: { kind: "core-evm-transfer" },
      destinationAsset: "USDC",
      warning: "hyperevm-same-address",
    });
    // getDefaultFundingRoute 恒取第一项——HyperEVM 只作为显式追加项，从不篡位默认 route。
    expect(getDefaultFundingRoute(deposit).id).toBe("cctp");
    expect(getDefaultFundingRoute(withdraw).id).toBe("cctp");
  });

  it("null 与 undefined 的 hyperEvmUsdcAsset 都视为「不追加」", () => {
    expect(
      getFundingRoutes(makeNetwork(true), "deposit", CCTP_BOTH_WAYS, null).map((r) => r.id),
    ).toEqual(["cctp", "legacy-bridge"]);
  });
});

describe("offersHyperEvmRoute —— 按托管形态发布 HyperEVM route", () => {
  it.each([
    // phone 非静默但不能签链上交易 ⇒ 不发布 HyperEVM（会渲染必失败表单，SIGLA-1800）
    ["deposit", "phone", false],
    // local 静默签名，充值走 Arbitrum 自动桥，gas 判据钉死 Arbitrum ETH（SIGLA-875）
    ["deposit", "local", false],
    // 🔴 phone / local 提到自己的 HyperEVM 地址：本机无 HYPE gas、App 无转回 ⇒ 搁浅（ADR-0160）
    ["withdraw", "phone", false],
    ["withdraw", "local", false],
  ] as const)("%s × %s ⇒ %s", (direction, custody, expected) => {
    expect(offersHyperEvmRoute(direction, { custody })).toBe(expected);
  });

  it.each(["deposit", "withdraw"] as const)(
    "%s 钱包未就绪 ⇒ 不发布（fail closed）",
    (direction) => {
      expect(offersHyperEvmRoute(direction, null)).toBe(false);
    },
  );
});
