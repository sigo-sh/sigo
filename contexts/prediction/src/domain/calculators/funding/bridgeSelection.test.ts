/**
 * Bridge Selection 归一化（充值 / 提现共用，ADR-0082 决策 16）。**唯一要钉死的是那条不变量**：输出的 (token, chain) 恒对应
 * `/supported-assets` 里真实存在的一行 —— 屏幕上永远不出现一个「打过去收不到」的组合。
 *
 * 为什么这条必须在纯函数层测（ADR-0051「能低层抓的 bug 不上高层」）：组合空间是 **137 币 × 13 链**，
 * 在浏览器里穷举不现实。e2e 只验两条代表性联动，剩下的规则全在这里。
 */
import BigNumber from "bignumber.js";
import { describe, expect, it } from "vitest";

import { groupAssetsByChain, SupportedAsset } from "../../entities/SupportedAsset";
import {
  evmBridgeChains,
  reconcileBridgeSelection,
  reconcileBridgeSelectionDraft,
  type BridgeSelection,
} from "./bridgeSelection";

/** 一行 `/supported-assets`。最小额同链同值（实测），此处一律 $2，与本模块无关。 */
const row = (chainId: string, chainName: string, symbol: string): SupportedAsset =>
  new SupportedAsset({
    chainId,
    chainName,
    symbol,
    tokenName: symbol,
    tokenAddress: `0x${chainId}${symbol}`,
    decimals: 6,
    minCheckoutUsd: 2,
  });

/**
 * 照实测形状裁的小全集（**保持响应顺序**——「响应顺序第一条」是规则本身的一部分）：
 * - Ethereum 首条、收 USDC / USDT
 * - Polygon 收 USDC（USDC 跨链 ⇒ 改币不必跳链的对照组）
 * - Tron 只收 USDT、Bitcoin 只收 BTC —— **「该链无 USDC」的回退分支实测一定会被走到**
 */
const CHAINS = groupAssetsByChain([
  row("1", "Ethereum", "USDC"),
  row("1", "Ethereum", "USDT"),
  row("137", "Polygon", "USDC"),
  row("728126428", "Tron", "USDT"),
  row("8253038", "Bitcoin", "BTC"),
]);

/** 不变量断言：输出必须真实存在于全集里的某一行。 */
const expectRealRow = (selection: BridgeSelection | null): void => {
  expect(selection).not.toBeNull();
  const chain = CHAINS.find((c) => c.chainId === selection?.chainId);
  expect(chain, `chainId ${selection?.chainId} 不在全集里`).toBeDefined();
  expect(
    chain?.assets.some((a) => a.symbol === selection?.symbol),
    `${selection?.symbol} 不在 ${chain?.chainName} 上`,
  ).toBe(true);
};

describe("reconcileBridgeSelection — 默认值", () => {
  it("无当前意图 → USDC + 响应顺序第一条链", () => {
    const next = reconcileBridgeSelection({ chains: CHAINS, current: null });
    expect(next).toEqual({ symbol: "USDC", chainId: "1" });
    expectRealRow(next);
  });

  it("首条链不收 USDC → 退该链响应顺序第一个资产（默认值也守不变量，不硬塞 USDC）", () => {
    const btcFirst = groupAssetsByChain([
      row("8253038", "Bitcoin", "BTC"),
      row("1", "Ethereum", "USDC"),
    ]);
    expect(reconcileBridgeSelection({ chains: btcFirst, current: null })).toEqual({
      symbol: "BTC",
      chainId: "8253038",
    });
  });
});

describe("reconcileBridgeSelection — 改 token", () => {
  it("当前链支持新币 → 链不动", () => {
    const next = reconcileBridgeSelection({
      chains: CHAINS,
      current: { symbol: "USDC", chainId: "1" },
      change: { kind: "token", symbol: "USDT" },
    });
    expect(next).toEqual({ symbol: "USDT", chainId: "1" });
    expectRealRow(next);
  });

  it("🔴 当前链不收新币 → 跳到支持该币的**响应顺序第一条**链", () => {
    // Polygon 只收 USDC；选 USDT ⇒ 必须跳走，否则屏幕上出现「往 Polygon 打 USDT」这个收不到的组合。
    const next = reconcileBridgeSelection({
      chains: CHAINS,
      current: { symbol: "USDC", chainId: "137" },
      change: { kind: "token", symbol: "USDT" },
    });
    expect(next).toEqual({ symbol: "USDT", chainId: "1" }); // Ethereum 在 Tron 之前
    expectRealRow(next);
  });

  it("单链币（BTC）→ 链被强制跳到 Bitcoin", () => {
    const next = reconcileBridgeSelection({
      chains: CHAINS,
      current: { symbol: "USDC", chainId: "1" },
      change: { kind: "token", symbol: "BTC" },
    });
    expect(next).toEqual({ symbol: "BTC", chainId: "8253038" });
    expectRealRow(next);
  });

  it("全集里根本没有的币 → 不接受它，退回当前链的合法组合（绝不吐一个不存在的行）", () => {
    const next = reconcileBridgeSelection({
      chains: CHAINS,
      current: { symbol: "USDC", chainId: "1" },
      change: { kind: "token", symbol: "NOPE" },
    });
    expect(next).toEqual({ symbol: "USDC", chainId: "1" });
    expectRealRow(next);
  });
});

describe("reconcileBridgeSelection — 改 chain", () => {
  it("新链收当前币 → 币不动", () => {
    const next = reconcileBridgeSelection({
      chains: CHAINS,
      current: { symbol: "USDC", chainId: "1" },
      change: { kind: "chain", chainId: "137" },
    });
    expect(next).toEqual({ symbol: "USDC", chainId: "137" });
    expectRealRow(next);
  });

  it("🔴 新链不收当前币 → 换成该链上的 **USDC**", () => {
    const next = reconcileBridgeSelection({
      chains: CHAINS,
      current: { symbol: "USDT", chainId: "1" },
      change: { kind: "chain", chainId: "137" },
    });
    expect(next).toEqual({ symbol: "USDC", chainId: "137" });
    expectRealRow(next);
  });

  it("🔴 新链无 USDC → 退该链响应顺序第一个资产（Bitcoin 只有 BTC，这支一定会被走到）", () => {
    const next = reconcileBridgeSelection({
      chains: CHAINS,
      current: { symbol: "USDC", chainId: "1" },
      change: { kind: "chain", chainId: "8253038" },
    });
    expect(next).toEqual({ symbol: "BTC", chainId: "8253038" });
    expectRealRow(next);
  });

  it("Tron 只有 USDT → 同一支回退（不是 Bitcoin 一条链的特例）", () => {
    const next = reconcileBridgeSelection({
      chains: CHAINS,
      current: { symbol: "USDC", chainId: "1" },
      change: { kind: "chain", chainId: "728126428" },
    });
    expect(next).toEqual({ symbol: "USDT", chainId: "728126428" });
    expectRealRow(next);
  });

  it("全集里没有的链 → 退响应顺序第一条链（不吐一个不存在的 chainId）", () => {
    const next = reconcileBridgeSelection({
      chains: CHAINS,
      current: { symbol: "USDT", chainId: "1" },
      change: { kind: "chain", chainId: "999999" },
    });
    expectRealRow(next);
    expect(next?.chainId).toBe("1");
  });
});

describe("reconcileBridgeSelection — 无 change 的再归一化（资产表刷新后）", () => {
  it("当前组合仍合法 → 原样返回", () => {
    expect(
      reconcileBridgeSelection({ chains: CHAINS, current: { symbol: "USDT", chainId: "1" } }),
    ).toEqual({ symbol: "USDT", chainId: "1" });
  });

  it("🔴 当前组合已失效（上游把该币从该链下架）→ 就地修成合法组合", () => {
    // 用户手上握着 (USDT, Polygon)，而刷新回来的表里 Polygon 只剩 USDC。
    const next = reconcileBridgeSelection({
      chains: CHAINS,
      current: { symbol: "USDT", chainId: "137" },
    });
    expect(next).toEqual({ symbol: "USDC", chainId: "137" });
    expectRealRow(next);
  });
});

describe("reconcileBridgeSelection — 边界", () => {
  it("空资产表 → null（**不编造**一个 (USDC, Ethereum) 出来让人对着它打钱）", () => {
    expect(reconcileBridgeSelection({ chains: [], current: null })).toBeNull();
    expect(
      reconcileBridgeSelection({
        chains: [],
        current: { symbol: "USDC", chainId: "1" },
        change: { kind: "chain", chainId: "137" },
      }),
    ).toBeNull();
  });

  it("最小额等域外字段不参与归一化（纯 (symbol, chainId) 的事）", () => {
    const next = reconcileBridgeSelection({ chains: CHAINS, current: null });
    const chain = CHAINS.find((c) => c.chainId === next?.chainId);
    expect(chain?.minCheckoutUsd).toBeInstanceOf(BigNumber);
  });
});

describe("evmBridgeChains —— 提现目的地只放 EVM（ADR-0082 决策 7）", () => {
  it("非 EVM 族被滤掉；EVM 链保持响应顺序", () => {
    const evm = evmBridgeChains(CHAINS);
    expect(evm.map((c) => c.chainName)).toEqual(["Ethereum", "Polygon"]);
    // 🔴 Tron / Bitcoin 不在列表里——**不列、不画灰项**（画灰项等于承诺「以后会有」）。
    expect(evm.some((c) => c.family !== "evm")).toBe(false);
  });

  it("在 EVM-only 表上，归一化的既有不变量仍然成立", () => {
    const evm = evmBridgeChains(CHAINS);
    // 选一个 EVM 表里不存在的币（BTC 只在 Bitcoin 上）⇒ 不接受它，链不动、币按链规则回退。
    const next = reconcileBridgeSelection({
      chains: evm,
      current: { symbol: "USDC", chainId: "1" },
      change: { kind: "token", symbol: "BTC" },
    });
    expect(next).toEqual({ symbol: "USDC", chainId: "1" });
    // 输出仍恒对应 EVM 表里真实存在的一行。
    const chain = evm.find((c) => c.chainId === next?.chainId);
    expect(chain?.assets.some((a) => a.symbol === next?.symbol)).toBe(true);
  });
});

describe("reconcileBridgeSelectionDraft —— 未选态（提现的初始形态）", () => {
  const empty = { symbol: null, chainId: null };

  it("只选了一个轴 → 原样保留，**不替用户补另一个**（钱的去向必须是他主动决定的）", () => {
    expect(
      reconcileBridgeSelectionDraft({
        chains: CHAINS,
        current: empty,
        change: { kind: "token", symbol: "USDT" },
      }),
    ).toEqual({ symbol: "USDT", chainId: null });
    expect(
      reconcileBridgeSelectionDraft({
        chains: CHAINS,
        current: empty,
        change: { kind: "chain", chainId: "137" },
      }),
    ).toEqual({ symbol: null, chainId: "137" });
  });

  it("两轴齐了 → 交给不变量的唯一守卫：选一条不收当前币的链，币被自动换掉", () => {
    const next = reconcileBridgeSelectionDraft({
      chains: CHAINS,
      current: { symbol: "USDT", chainId: "1" },
      change: { kind: "chain", chainId: "137" },
    });
    // Polygon 不收 USDT ⇒ 币换成该链上的 USDC。屏幕上永远不出现「往 Polygon 提 USDT」。
    expect(next).toEqual({ symbol: "USDC", chainId: "137" });
  });

  it("第二个轴补齐时同样过守卫（先选币再选链）", () => {
    const withToken = reconcileBridgeSelectionDraft({
      chains: CHAINS,
      current: empty,
      change: { kind: "token", symbol: "USDT" },
    });
    const next = reconcileBridgeSelectionDraft({
      chains: CHAINS,
      current: withToken,
      change: { kind: "chain", chainId: "137" },
    });
    expect(next).toEqual({ symbol: "USDC", chainId: "137" });
  });
});
