import type { InfoClient } from "@nktkas/hyperliquid";
import { describe, expect, it, vi } from "vitest";

import { PerpsInfoRepository } from "./PerpsInfoRepository";

/** 三个 DEX：主 DEX + 两个 HIP-3；HIP-3 各带一个 delisted 市场用于验证过滤。 */
function multiverseClient() {
  const allPerpMetas = vi.fn().mockResolvedValue([
    {
      collateralToken: 0,
      universe: [
        { name: "BTC", szDecimals: 5, maxLeverage: 40 },
        { name: "ZRO", szDecimals: 1, maxLeverage: 10, marginMode: "strictIsolated" },
        { name: "OLD", szDecimals: 1, maxLeverage: 10, isDelisted: true },
      ],
    },
    {
      collateralToken: 5,
      universe: [
        { name: "xyz:XYZ100", szDecimals: 4, maxLeverage: 30 },
        { name: "xyz:NVDA", szDecimals: 3, maxLeverage: 20, marginMode: "noCross" },
        { name: "xyz:DEAD", szDecimals: 3, maxLeverage: 20, isDelisted: true },
      ],
    },
    {
      collateralToken: 7,
      universe: [{ name: "hyna:GOLD", szDecimals: 4, maxLeverage: 25 }],
    },
  ]);
  const perpDexs = vi
    .fn()
    .mockResolvedValue([null, { name: "xyz" }, { name: "hyna" }, { name: "unused" }]);
  return { allPerpMetas, perpDexs };
}

describe("PerpsInfoRepository.getPerpDexMultiverse（markets 投影）", () => {
  it("一次 allPerpMetas 拿全 DEX 的市场，不逐 DEX 发请求", async () => {
    const client = multiverseClient();
    const metaAndAssetCtxs = vi.fn();
    const repository = new PerpsInfoRepository({
      ...client,
      meta: vi.fn(),
      metaAndAssetCtxs,
    } as unknown as InfoClient);

    const { markets } = await repository.getPerpDexMultiverse();

    expect(client.allPerpMetas).toHaveBeenCalledTimes(1);
    expect(metaAndAssetCtxs).not.toHaveBeenCalled();
    expect(markets.map((m) => m.coin)).toEqual([
      "BTC",
      "ZRO",
      "OLD",
      "xyz:XYZ100",
      "xyz:NVDA",
      "hyna:GOLD",
    ]);
  });

  it("perpDex 标注归属：主 DEX 为 null，HIP-3 为 dex 名", async () => {
    const repository = new PerpsInfoRepository(multiverseClient() as unknown as InfoClient);

    const byCoin = new Map(
      (await repository.getPerpDexMultiverse()).markets.map((m) => [m.coin, m]),
    );

    expect(byCoin.get("BTC")?.perpDex).toBeNull();
    expect(byCoin.get("xyz:NVDA")?.perpDex).toBe("xyz");
    expect(byCoin.get("hyna:GOLD")?.perpDex).toBe("hyna");
  });

  it("assetIndex 是 HL wire asset id：主 DEX 用下标，HIP-3 用 100000 + dexIndex*10000 + i", async () => {
    const repository = new PerpsInfoRepository(multiverseClient() as unknown as InfoClient);

    const byCoin = new Map(
      (await repository.getPerpDexMultiverse()).markets.map((m) => [m.coin, m]),
    );

    expect(byCoin.get("BTC")?.assetIndex).toBe(0);
    expect(byCoin.get("ZRO")?.assetIndex).toBe(1);
    expect(byCoin.get("xyz:XYZ100")?.assetIndex).toBe(110_000);
    expect(byCoin.get("xyz:NVDA")?.assetIndex).toBe(110_001);
    expect(byCoin.get("hyna:GOLD")?.assetIndex).toBe(120_000);
  });

  it("HIP-3 的 delisted 市场不发布；主 DEX 的 delisted 保留（历史行为）", async () => {
    const repository = new PerpsInfoRepository(multiverseClient() as unknown as InfoClient);

    const coins = (await repository.getPerpDexMultiverse()).markets.map((m) => m.coin);

    expect(coins).not.toContain("xyz:DEAD");
    expect(coins).toContain("OLD");
  });

  it("marginMode 透出；meta 未带时为 null", async () => {
    const repository = new PerpsInfoRepository(multiverseClient() as unknown as InfoClient);

    const byCoin = new Map(
      (await repository.getPerpDexMultiverse()).markets.map((m) => [m.coin, m]),
    );

    expect(byCoin.get("ZRO")?.marginMode).toBe("strictIsolated");
    expect(byCoin.get("xyz:NVDA")?.marginMode).toBe("noCross");
    expect(byCoin.get("BTC")?.marginMode).toBeNull();
  });

  it("perpDexs 挂掉（429）仍发布主 DEX 市场——不让限流把交易页打空", async () => {
    const allPerpMetas = vi.fn().mockResolvedValue([
      { collateralToken: 0, universe: [{ name: "BTC", szDecimals: 5, maxLeverage: 40 }] },
      { collateralToken: 5, universe: [{ name: "xyz:NVDA", szDecimals: 3, maxLeverage: 20 }] },
    ]);
    const perpDexs = vi.fn().mockRejectedValue(new Error("429 Too Many Requests"));
    const repository = new PerpsInfoRepository({
      allPerpMetas,
      perpDexs,
    } as unknown as InfoClient);

    const { markets } = await repository.getPerpDexMultiverse();

    expect(markets.map((m) => m.coin)).toEqual(["BTC"]);
    expect(markets[0]?.perpDex).toBeNull();
  });

  it("perpDexs 同序断裂时整份 meta 跳过，绝不把 coin 挂到错误 DEX 上", async () => {
    const allPerpMetas = vi.fn().mockResolvedValue([
      { collateralToken: 0, universe: [{ name: "BTC", szDecimals: 5, maxLeverage: 40 }] },
      { collateralToken: 5, universe: [{ name: "xyz:NVDA", szDecimals: 3, maxLeverage: 20 }] },
    ]);
    const perpDexs = vi.fn().mockResolvedValue([null]);
    const repository = new PerpsInfoRepository({
      allPerpMetas,
      perpDexs,
    } as unknown as InfoClient);

    expect((await repository.getPerpDexMultiverse()).markets.map((m) => m.coin)).toEqual(["BTC"]);
  });
});

describe("PerpsInfoRepository.getPerpDexMultiverse（universeCoinsByDex 投影）", () => {
  it("逐 DEX 按 wire 下标列 coin 名，含 delisted——WS ctx 帧按它对齐下标（ADR-0152）", async () => {
    const repository = new PerpsInfoRepository(multiverseClient() as unknown as InfoClient);

    const { universeCoinsByDex } = await repository.getPerpDexMultiverse();

    expect([...universeCoinsByDex]).toEqual([
      ["", ["BTC", "ZRO", "OLD"]],
      ["xyz", ["xyz:XYZ100", "xyz:NVDA", "xyz:DEAD"]],
      ["hyna", ["hyna:GOLD"]],
    ]);
  });

  it("同序断裂的 DEX 不进表——宁缺不错位", async () => {
    const allPerpMetas = vi.fn().mockResolvedValue([
      { collateralToken: 0, universe: [{ name: "BTC", szDecimals: 5, maxLeverage: 40 }] },
      { collateralToken: 5, universe: [{ name: "xyz:NVDA", szDecimals: 3, maxLeverage: 20 }] },
    ]);
    const perpDexs = vi.fn().mockResolvedValue([null]);
    const repository = new PerpsInfoRepository({
      allPerpMetas,
      perpDexs,
    } as unknown as InfoClient);

    expect([...(await repository.getPerpDexMultiverse()).universeCoinsByDex.keys()]).toEqual([""]);
  });
});

describe("PerpsInfoRepository.getPerpDexMultiverseDto（缓存单元，ADR-0169）", () => {
  const TIERS_56 = [
    56,
    {
      marginTiers: [
        { lowerBound: "0", maxLeverage: 20 },
        { lowerBound: "1000000", maxLeverage: 10 },
      ],
    },
  ] as const;
  const UNUSED_57 = [57, { marginTiers: [{ lowerBound: "0", maxLeverage: 3 }] }] as const;

  function client() {
    return {
      allPerpMetas: vi.fn().mockResolvedValue([
        {
          collateralToken: 0,
          universe: [{ name: "BTC", szDecimals: 5, maxLeverage: 20, marginTableId: 56, extra: 1 }],
          marginTables: [TIERS_56, UNUSED_57],
        },
      ]),
      perpDexs: vi.fn().mockResolvedValue([null]),
    } as unknown as InfoClient;
  }

  it("只留 universe 引用到的 margin table、只留投影用得到的字段；margin tiers 结果不变", async () => {
    const repository = new PerpsInfoRepository(client());
    const dto = await repository.getPerpDexMultiverseDto();

    expect(dto.dexes[0]?.marginTables).toEqual([TIERS_56]);
    expect(dto.dexes[0]?.universe).toEqual([
      { name: "BTC", szDecimals: 5, maxLeverage: 20, marginTableId: 56 },
    ]);
    const [btc] = (await repository.getPerpDexMultiverse()).markets;
    expect(btc?.marginTiers.map((t) => [t.lowerBound.toFixed(), t.maxLeverage])).toEqual([
      ["0", 20],
      ["1000000", 10],
    ]);
  });

  it("DTO 是纯 JSON：JSON 往返前后深相等", async () => {
    const dto = await new PerpsInfoRepository(client()).getPerpDexMultiverseDto();
    expect(JSON.parse(JSON.stringify(dto))).toEqual(dto);
  });
});
