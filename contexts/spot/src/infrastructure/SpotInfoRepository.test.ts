import type { InfoClient } from "@nktkas/hyperliquid";
import { describe, expect, it, vi } from "vitest";

import { createInfoClient, NetworkConfig } from "@sigla/shared-kernel";

import { SpotInfoRepository } from "./SpotInfoRepository";

describe("SpotInfoRepository spot metadata", () => {
  it("按 token index 分别发布 szDecimals 与 weiDecimals，两者不混用", async () => {
    const spotMetaAndAssetCtxs = vi.fn().mockResolvedValue([
      {
        universe: [{ name: "@1035", index: 1035, tokens: [1105, 0] }],
        tokens: [
          {
            name: "USDC",
            index: 0,
            szDecimals: 8,
            weiDecimals: 8,
            tokenId: "0xusdc",
            isCanonical: true,
            evmContract: null,
          },
          {
            name: "HYPE",
            index: 1105,
            szDecimals: 2,
            weiDecimals: 8,
            tokenId: "0x7317beb7cceed72ef0b346074cc8e7ab",
            isCanonical: false,
            evmContract: {
              address: "0x0000000000000000000000000000000000000000",
              evm_extra_wei_decimals: 10,
            },
          },
        ],
      },
      [],
    ]);
    const repo = new SpotInfoRepository(
      { spotMetaAndAssetCtxs } as unknown as InfoClient,
      "testnet",
    );

    const metadata = await repo.getSpotMetadataDto();

    expect(metadata.tokens).toEqual([
      {
        name: "USDC",
        displayName: "USDC",
        index: 0,
        tokenId: "0xusdc",
        szDecimals: 8,
        weiDecimals: 8,
        evmContract: null,
        isHyperEvmNative: false,
      },
      {
        name: "HYPE",
        displayName: "HYPE",
        index: 1105,
        tokenId: "0x7317beb7cceed72ef0b346074cc8e7ab",
        szDecimals: 2,
        weiDecimals: 8,
        evmContract: {
          address: "0x0000000000000000000000000000000000000000",
          extraWeiDecimals: 10,
        },
        isHyperEvmNative: true,
      },
    ]);
    expect(metadata.markets[0]).toMatchObject({
      tokenIdx: 1105,
      szDecimals: 2,
      isStrict: true,
    });
  });

  it("mainnet HYPE 的 evmContract 为 null 时仍按网络 token index 认作 HyperEVM 原生 gas token", async () => {
    // 2026-10-04 两网 spotMeta 实测：mainnet HYPE(150) `evmContract: null`；官方前端按 index 认。
    const token = (name: string, index: number) => ({
      name,
      index,
      szDecimals: 2,
      weiDecimals: 8,
      tokenId: `0x${String(index).padStart(32, "0")}`,
      isCanonical: false,
      evmContract: null,
    });
    const spotMetaAndAssetCtxs = vi
      .fn()
      .mockResolvedValue([
        { universe: [], tokens: [token("USDC", 0), token("HYPE", 150), token("HYPE", 1105)] },
        [],
      ]);
    const repository = new SpotInfoRepository(
      { spotMetaAndAssetCtxs } as unknown as InfoClient,
      "mainnet",
    );

    const metadata = await repository.getSpotMetadataDto();

    expect(metadata.tokens.map(({ index, isHyperEvmNative }) => [index, isHyperEvmNative])).toEqual(
      [
        [0, false],
        [150, true],
        [1105, false],
      ],
    );
  });

  it("发布 token 全称 fullName；HL 回 null / 空白串时缺省", async () => {
    const token = (name: string, index: number, fullName: string | null) => ({
      name,
      index,
      szDecimals: 2,
      weiDecimals: 8,
      tokenId: `0x${String(index).padStart(32, "0")}`,
      isCanonical: false,
      evmContract: null,
      fullName,
    });
    const spotMetaAndAssetCtxs = vi.fn().mockResolvedValue([
      {
        universe: [],
        tokens: [token("USDC", 0, null), token("HYPE", 150, " Hyperliquid "), token("X", 7, " ")],
      },
      [],
    ]);
    const repository = new SpotInfoRepository(
      { spotMetaAndAssetCtxs } as unknown as InfoClient,
      "mainnet",
    );

    const { tokens } = await repository.getSpotMetadataDto();

    expect(tokens.map((t) => [t.name, t.fullName])).toEqual([
      ["USDC", undefined],
      ["HYPE", "Hyperliquid"],
      ["X", undefined],
    ]);
    expect(tokens[0]).not.toHaveProperty("fullName");
  });

  it("按 base tokenId 发布 SpotMarket.isStrict，缺失时也不使用 fallback", async () => {
    const spotMetaAndAssetCtxs = vi.fn().mockResolvedValue([
      {
        universe: [
          { name: "@1", index: 1, tokens: [1, 0] },
          { name: "@2", index: 2, tokens: [2, 0] },
          { name: "@3", index: 3, tokens: [3, 0] },
        ],
        tokens: [
          {
            name: "USDC",
            index: 0,
            szDecimals: 8,
            weiDecimals: 8,
            tokenId: "0xusdc",
            isCanonical: true,
            evmContract: null,
          },
          {
            name: "HYPE",
            index: 1,
            szDecimals: 2,
            weiDecimals: 8,
            tokenId: "0x7317beb7cceed72ef0b346074cc8e7ab",
            isCanonical: false,
            evmContract: null,
          },
          {
            name: "JUNK",
            index: 2,
            szDecimals: 2,
            weiDecimals: 8,
            tokenId: "0x00000000000000000000000000000000",
            isCanonical: true,
            evmContract: null,
          },
          {
            name: "NO_ID",
            index: 3,
            szDecimals: 2,
            weiDecimals: 8,
            isCanonical: true,
            evmContract: null,
          },
        ],
      },
      [],
    ]);
    const repository = new SpotInfoRepository(
      { spotMetaAndAssetCtxs } as unknown as InfoClient,
      "testnet",
    );

    const metadata = await repository.getSpotMetadataDto();

    expect(metadata.markets.map(({ isStrict }) => isStrict)).toEqual([true, false, false]);
  });

  it("按 universe.tokens[1] 发布 SpotMarket.quote（选择器 Spot 子类 facet），取 token 名原值去空白", async () => {
    const token = (name: string, index: number) => ({
      name,
      index,
      szDecimals: 2,
      weiDecimals: 8,
      tokenId: `0x${String(index).padStart(32, "0")}`,
      isCanonical: false,
      evmContract: null,
    });
    const spotMetaAndAssetCtxs = vi.fn().mockResolvedValue([
      {
        universe: [
          { name: "@1", index: 1, tokens: [1, 0] },
          { name: "@2", index: 2, tokens: [1, 2] },
          { name: "@3", index: 3, tokens: [1, 3] },
        ],
        tokens: [token("USDC", 0), token("HYPE", 1), token("USDT0", 2), token(" USDH ", 3)],
      },
      [],
    ]);
    const repository = new SpotInfoRepository(
      { spotMetaAndAssetCtxs } as unknown as InfoClient,
      "mainnet",
    );

    const metadata = await repository.getSpotMetadataDto();

    expect(metadata.markets.map(({ name, quote }) => `${name}/${quote}`)).toEqual([
      "HYPE/USDC",
      "HYPE/USDT0",
      "HYPE/USDH",
    ]);
  });

  it("token 与 base / quote 显示名按网络映射落进 DTO，L1 名 name / quote 不变（ADR-0167）", async () => {
    const token = (name: string, index: number) => ({
      name,
      index,
      szDecimals: 2,
      weiDecimals: 8,
      tokenId: `0x${String(index).padStart(32, "0")}`,
      isCanonical: false,
      evmContract: null,
    });
    const spotMetaAndAssetCtxs = vi.fn().mockResolvedValue([
      {
        universe: [
          { name: "@107", index: 107, tokens: [150, 0] },
          { name: "@166", index: 166, tokens: [150, 268] },
        ],
        tokens: [token("USDC", 0), token("HYPE", 150), token("USDT0", 268)],
      },
      [],
    ]);
    const repository = new SpotInfoRepository(
      { spotMetaAndAssetCtxs } as unknown as InfoClient,
      "mainnet",
    );

    const { markets, tokens } = await repository.getSpotMetadataDto();

    expect(tokens.map(({ name, displayName }) => [name, displayName])).toEqual([
      ["USDC", "USDC"],
      ["HYPE", "HYPE"],
      ["USDT0", "USDT"],
    ]);
    expect(
      markets.map(({ name, quote, baseDisplayName, quoteDisplayName }) => [
        `${name}/${quote}`,
        `${baseDisplayName}/${quoteDisplayName}`,
      ]),
    ).toEqual([
      ["HYPE/USDC", "HYPE/USDC"],
      ["HYPE/USDT0", "HYPE/USDT"],
    ]);
  });
});

describe("SpotInfoRepository recent trades", () => {
  it("真实 SDK 与共享 transport 撤销挂起 seed 后，相同 coin 可重新请求", async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockImplementationOnce(() => new Promise(() => undefined))
      .mockResolvedValueOnce(
        new Response("[]", { headers: { "Content-Type": "application/json" } }),
      );
    vi.stubGlobal("fetch", fetchMock);
    try {
      const network = new NetworkConfig(null);
      network.switchNetwork("testnet");
      const repository = new SpotInfoRepository(createInfoClient(network), "testnet");
      const controller = new AbortController();
      const pending = repository
        .getRecentTrades("@107", controller.signal)
        .catch((error: unknown) => error);
      await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
      controller.abort();
      expect(await pending).toMatchObject({ name: "AbortError" });
      await expect(
        repository.getRecentTrades("@107", new AbortController().signal),
      ).resolves.toEqual([]);
      expect(fetchMock).toHaveBeenCalledTimes(2);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("使用 raw coin 请求并保留 HL tid", async () => {
    const recentTrades = vi.fn().mockResolvedValue([
      {
        coin: "@107",
        side: "A",
        px: "38.12",
        sz: "2.5",
        hash: "0xshared",
        time: 1_785_024_240_000,
        tid: 98_765,
        users: [
          "0x1111111111111111111111111111111111111111",
          "0x2222222222222222222222222222222222222222",
        ],
      },
    ]);
    const repository = new SpotInfoRepository({ recentTrades } as unknown as InfoClient, "testnet");

    const signal = new AbortController().signal;
    await expect(repository.getRecentTrades("@107", signal)).resolves.toEqual([
      {
        side: "sell",
        px: "38.12",
        sz: "2.5",
        hash: "0xshared",
        time: 1_785_024_240_000,
        tid: 98_765,
        users: [
          "0x1111111111111111111111111111111111111111",
          "0x2222222222222222222222222222222222222222",
        ],
      },
    ]);
    expect(recentTrades).toHaveBeenCalledWith({ coin: "@107" }, signal);
  });
});

function historicalOrder(coin: string, statusTimestamp: number) {
  return {
    order: {
      oid: statusTimestamp,
      coin,
      side: "B" as const,
      limitPx: "5",
      sz: "3",
      origSz: "3",
      timestamp: 1,
      reduceOnly: false,
      orderType: "Limit",
      triggerCondition: "N/A",
      triggerPx: "0",
      tif: "Gtc" as const,
      isPositionTpsl: false,
    },
    status: "open" as const,
    statusTimestamp,
  };
}

describe("SpotInfoRepository historicalOrders", () => {
  it("同时保留 canonical PURR/USDC 与 @N Spot，并排除 perp", async () => {
    const historicalOrders = vi
      .fn()
      .mockResolvedValue([
        historicalOrder("BTC", 4),
        historicalOrder("PURR/USDC", 2),
        historicalOrder("@1035", 3),
      ]);
    const repo = new SpotInfoRepository({ historicalOrders } as unknown as InfoClient, "testnet");

    const result = await repo.getHistoricalOrders("0x1111111111111111111111111111111111111111");

    expect(result.map(({ coin }) => coin)).toEqual(["@1035", "PURR/USDC"]);
  });
});

describe("SpotInfoRepository userFills", () => {
  it("按 aggregateByTime 读取并只发布 spot fill", async () => {
    const fill = (coin: string, crossed: boolean) => ({
      oid: 1,
      tid: coin.length,
      coin,
      side: "A" as const,
      px: "2",
      sz: "3",
      time: 4,
      crossed,
      dir: "Sell",
      fee: "0.01",
      feeToken: "USDC",
      closedPnl: "0",
      hash: "0xabc",
    });
    const userFills = vi
      .fn()
      .mockResolvedValue([fill("ETH", false), fill("@1035", true), fill("#100", true)]);
    const repo = new SpotInfoRepository({ userFills } as unknown as InfoClient, "testnet");

    const result = await repo.getUserFills("0x1111111111111111111111111111111111111111", true);

    expect(userFills).toHaveBeenCalledWith({
      user: "0x1111111111111111111111111111111111111111",
      aggregateByTime: true,
    });
    expect(result).toEqual([
      expect.objectContaining({ coin: "@1035", side: "sell", role: "taker" }),
    ]);
  });
});

describe("SpotInfoRepository TWAP 读", () => {
  const state = (coin: string) => ({
    coin,
    side: "B" as const,
    sz: "10",
    executedSz: "0",
    executedNtl: "0",
    minutes: 30,
    randomize: false,
    reduceOnly: false,
    timestamp: 1_760_000_000_000,
  });

  it("twapHistory 只留 spot 母单并把秒级时间转 ms", async () => {
    const twapHistory = vi.fn().mockResolvedValue([
      { time: 1_760_000_000, state: state("BTC"), status: { status: "finished" } },
      { time: 1_760_000_100, state: state("@107"), status: { status: "terminated" }, twapId: 8 },
    ]);
    const repo = new SpotInfoRepository({ twapHistory } as unknown as InfoClient, "testnet");

    const result = await repo.getTwapHistory("0x1111111111111111111111111111111111111111");

    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({ time: 1_760_000_100_000, status: "terminated", twapId: 8 });
  });

  it("userTwapSliceFills 只留 spot 子单", async () => {
    const fill = (coin: string) => ({
      tid: 1,
      oid: 2,
      coin,
      side: "A" as const,
      px: "25",
      sz: "1",
      time: 1_760_000_050_000,
      fee: "0.01",
      feeToken: "USDC",
      hash: `0x${"0".repeat(64)}`,
    });
    const userTwapSliceFills = vi.fn().mockResolvedValue([
      { twapId: 1, fill: fill("BTC") },
      { twapId: 2, fill: fill("PURR/USDC") },
    ]);
    const repo = new SpotInfoRepository({ userTwapSliceFills } as unknown as InfoClient, "testnet");

    const result = await repo.getTwapSliceFills("0x1111111111111111111111111111111111111111");

    expect(result).toEqual([
      expect.objectContaining({ twapId: 2, coin: "PURR/USDC", side: "sell" }),
    ]);
  });
});

describe("SpotInfoRepository getTokenAnnotationLinks", () => {
  function clientWithTransport(request: ReturnType<typeof vi.fn>): InfoClient {
    return { config_: { transport: { request } } } as unknown as InfoClient;
  }

  it("response 为 null → undefined", async () => {
    const request = vi.fn().mockResolvedValue(null);
    const repo = new SpotInfoRepository(clientWithTransport(request), "testnet");

    expect(await repo.getTokenAnnotationLinks(1129)).toBeUndefined();
    expect(request).toHaveBeenCalledWith(
      "info",
      { type: "tokenAnnotation", token: 1129 },
      undefined,
    );
  });

  it("description 解出外链 → 原样转发", async () => {
    const request = vi
      .fn()
      .mockResolvedValue({ category: "meme", description: "x:https://x.com/foo" });
    const repo = new SpotInfoRepository(clientWithTransport(request), "testnet");

    expect(await repo.getTokenAnnotationLinks(1)).toEqual({ x: "https://x.com/foo" });
  });

  it("请求失败（非 abort）→ undefined，不抛给调用方", async () => {
    const request = vi.fn().mockRejectedValue(new Error("network down"));
    const repo = new SpotInfoRepository(clientWithTransport(request), "testnet");

    expect(await repo.getTokenAnnotationLinks(1)).toBeUndefined();
  });

  it("AbortError 直接重新抛出，不吞掉取消信号", async () => {
    const abortError = new DOMException("aborted", "AbortError");
    const request = vi.fn().mockRejectedValue(abortError);
    const repo = new SpotInfoRepository(clientWithTransport(request), "testnet");

    await expect(repo.getTokenAnnotationLinks(1)).rejects.toBe(abortError);
  });
});
