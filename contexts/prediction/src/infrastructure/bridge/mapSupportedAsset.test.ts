/**
 * mapSupportedAsset —— fixture 全部是**实测真数据**（2026-07-17 实调 `GET /supported-assets` 抓取）。
 *
 * 这些行同时是「文档不可信」的证据载体（findings §7）：Ethereum 最小额**实际 $5**（文档写 $7）、
 * Bitcoin/Tron **$7**（文档写 $9）、**Ink / Robinhood 文档压根没列**。别照文档「修正」它们。
 */
import { describe, expect, it } from "vitest";

import { bridgeFamilyOfChain, groupAssetsByChain } from "../../domain/entities/SupportedAsset";
import type { SupportedAssetDto } from "./bridgeDto";
import { mapSupportedAsset } from "./mapSupportedAsset";

/** 实测真行：Ethereum 的 BAT。 */
const ETH_BAT: SupportedAssetDto = {
  chainId: "1",
  chainName: "Ethereum",
  token: {
    name: "Basic Attention Token",
    symbol: "BAT",
    address: "0x0D8775F648430679A709E98d2b0Cb6250d2887EF",
    decimals: 18,
  },
  minCheckoutUsd: 5,
};

/** 实测真行：Solana 的原生 SOL —— ⚠️ 它用 **EVM 哨兵地址**表示原生币。 */
const SOL_NATIVE: SupportedAssetDto = {
  chainId: "1151111081099710",
  chainName: "Solana",
  token: {
    name: "SOL",
    symbol: "SOL",
    address: "0xEeeeeEeeeEeEeeEeEeEeeEEEeeeeEeeeeeeeEEeE",
    decimals: 9,
  },
  minCheckoutUsd: 2,
};

/** 实测真行：Tron 的 USDT（该链**只有这一个**资产）。 */
const TRON_USDT: SupportedAssetDto = {
  chainId: "728126428",
  chainName: "Tron",
  token: {
    name: "USDT",
    symbol: "USDT",
    address: "TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t",
    decimals: 6,
  },
  minCheckoutUsd: 7,
};

/** 实测真行：Bitcoin 的原生 BTC —— 同样用 EVM 哨兵地址。 */
const BTC_NATIVE: SupportedAssetDto = {
  chainId: "8253038",
  chainName: "Bitcoin",
  token: {
    name: "BTC",
    symbol: "BTC",
    address: "0xEeeeeEeeeEeEeeEeEeEeeEEEeeeeEeeeeeeeEEeE",
    decimals: 8,
  },
  minCheckoutUsd: 7,
};

describe("mapSupportedAsset — 实测行", () => {
  it("Ethereum BAT → 最小额 $5（🔴 文档写 $7，以实测为准）", () => {
    const asset = mapSupportedAsset(ETH_BAT);
    expect(asset?.chainName).toBe("Ethereum");
    expect(asset?.symbol).toBe("BAT");
    expect(asset?.minCheckoutUsd.toFixed(0)).toBe("5");
  });

  it("Tron USDT → 最小额 $7（🔴 文档写 $9）", () => {
    expect(mapSupportedAsset(TRON_USDT)?.minCheckoutUsd.toFixed(0)).toBe("7");
  });

  it("🔴 chainId 保持**字符串**（Solana 是 1151111081099710，转 number 无意义且有精度风险）", () => {
    expect(mapSupportedAsset(SOL_NATIVE)?.chainId).toBe("1151111081099710");
  });
});

describe("mapSupportedAsset — 残行兜底", () => {
  it("缺 chainId → 丢弃", () => {
    expect(mapSupportedAsset({ ...ETH_BAT, chainId: null })).toBeNull();
  });

  it("缺 symbol → 丢弃（无 identity）", () => {
    expect(mapSupportedAsset({ ...ETH_BAT, token: { ...ETH_BAT.token, symbol: null } })).toBeNull();
  });

  it("🔴 缺 minCheckoutUsd → 丢弃，**不兜底 0**（兜 0 = 告诉用户「多少都行」= 让他打一笔进不去的钱）", () => {
    expect(mapSupportedAsset({ ...ETH_BAT, minCheckoutUsd: null })).toBeNull();
  });

  it("缺 chainName → 退回 chainId（不渲空白）", () => {
    expect(mapSupportedAsset({ ...ETH_BAT, chainName: null })?.chainName).toBe("1");
  });
});

describe("bridgeFamilyOfChain — 🔴 打错地址族 = 钱进虚空", () => {
  it.each([
    ["1151111081099710", "svm"],
    ["728126428", "tron"],
    ["8253038", "btc"],
  ] as const)("非-EVM 链 %s → %s", (chainId, family) => {
    expect(bridgeFamilyOfChain(chainId)).toBe(family);
  });

  it.each([
    ["1", "Ethereum"],
    ["137", "Polygon"],
    ["8453", "Base"],
    ["42161", "Arbitrum"],
    ["57073", "Ink"],
    ["4663", "Robinhood"],
  ] as const)("EVM 链 %s（%s）→ evm（所有 EVM 链共用同一个地址）", (chainId, _name) => {
    expect(bridgeFamilyOfChain(chainId)).toBe("evm");
  });

  it("⚠️ 未知链默认 evm —— 有意的权衡（新 EVM 链是常见情况，新非-EVM 链由探针盯，见 SupportedAsset 注释）", () => {
    expect(bridgeFamilyOfChain("999999")).toBe("evm");
  });

  it("🔴 代币地址格式不可用作判据：Solana / Bitcoin 的原生币都用 EVM 哨兵地址", () => {
    // 这条钉的是「为什么家族映射必须是本地表」——若哪天有人想「按地址长得像不像 0x 来推」，先看这条。
    expect(mapSupportedAsset(SOL_NATIVE)?.tokenAddress).toBe(
      mapSupportedAsset(BTC_NATIVE)?.tokenAddress,
    );
    expect(bridgeFamilyOfChain("1151111081099710")).not.toBe(bridgeFamilyOfChain("8253038"));
  });
});

describe("groupAssetsByChain", () => {
  const assets = [
    ETH_BAT,
    SOL_NATIVE,
    TRON_USDT,
    BTC_NATIVE,
    { ...ETH_BAT, token: { ...ETH_BAT.token, symbol: "DAI" } },
  ]
    .map(mapSupportedAsset)
    .filter((a) => a !== null);

  it("按链分组，保持 API 给的顺序（不自作主张排序）", () => {
    const chains = groupAssetsByChain(assets);
    expect(chains.map((c) => c.chainName)).toEqual(["Ethereum", "Solana", "Tron", "Bitcoin"]);
  });

  it("同链多资产合到一组", () => {
    const eth = groupAssetsByChain(assets).find((c) => c.chainId === "1");
    expect(eth?.assets.map((a) => a.symbol)).toEqual(["BAT", "DAI"]);
  });

  it("每条链带上它的地址族与最小额（用户据此知道往哪打、打多少）", () => {
    const chains = groupAssetsByChain(assets);
    expect(chains.find((c) => c.chainId === "8253038")).toMatchObject({ family: "btc" });
    expect(chains.find((c) => c.chainId === "8253038")?.minCheckoutUsd.toFixed(0)).toBe("7");
  });

  it("空表 → 空数组（不炸）", () => {
    expect(groupAssetsByChain([])).toEqual([]);
  });
});
