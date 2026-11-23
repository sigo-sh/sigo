import { describe, expect, it } from "vitest";

import { perpDexMultiverseDto } from "../__fixtures__/perpDexMultiverseDto";
import { PerpMarket } from "../../domain/entities/PerpMarket";
import { projectPerpAnnotations, projectPerpCategories } from "./perpCatalogDto";
import { projectPerpDexMultiverse } from "./perpDexMultiverseDto";

const DTO = perpDexMultiverseDto([
  {
    perpDex: null,
    universe: [
      { name: "BTC", marginTableId: 40 },
      { name: "OLD", isDelisted: true },
    ],
  },
  {
    perpDex: "xyz",
    collateralToken: 1452,
    universe: [{ name: "xyz:NVDA" }, { name: "xyz:DEAD", isDelisted: true }],
  },
]);

describe("projectPerpDexMultiverse（ADR-0169 记忆化投影）", () => {
  it("DTO 经 JSON 往返后投影结果与原 DTO 等价——缓存单元可安全落盘", () => {
    const roundTripped = JSON.parse(JSON.stringify(DTO)) as typeof DTO;
    const live = projectPerpDexMultiverse(DTO);
    const restored = projectPerpDexMultiverse(roundTripped);

    expect(restored.markets.map((m) => [m.coin, m.assetIndex, m.perpDex])).toEqual(
      live.markets.map((m) => [m.coin, m.assetIndex, m.perpDex]),
    );
    expect(restored.markets[0]).toBeInstanceOf(PerpMarket);
    expect(restored.markets[0]?.marginTiers[0]?.maxLeverage).toBe(40);
    expect([...restored.collateralTokens]).toEqual([
      ["", 0],
      ["xyz", 1452],
    ]);
    expect([...restored.universeCoinsByDex]).toEqual([...live.universeCoinsByDex]);
    expect(restored.dexRosterComplete).toBe(true);
  });

  it("HIP-3 delisted 不发布、主 DEX delisted 保留；universeCoinsByDex 按 wire 下标含 delisted", () => {
    const { markets, universeCoinsByDex } = projectPerpDexMultiverse(DTO);
    expect(markets.map((m) => m.coin)).toEqual(["BTC", "OLD", "xyz:NVDA"]);
    expect(universeCoinsByDex.get("xyz")).toEqual(["xyz:NVDA", "xyz:DEAD"]);
    expect(markets.find((m) => m.coin === "xyz:NVDA")?.assetIndex).toBe(110_000);
  });

  it("同一 DTO 引用恒返回同一实体引用；内容相同的新 DTO 才重建", () => {
    const first = projectPerpDexMultiverse(DTO);
    for (let i = 0; i < 99; i += 1) expect(projectPerpDexMultiverse(DTO)).toBe(first);
    expect(projectPerpDexMultiverse({ ...DTO })).not.toBe(first);
  });
});

describe("projectPerpCategories / projectPerpAnnotations", () => {
  it("同一 DTO 引用恒返回同一 map；新 DTO 才重建", () => {
    const categories = [["xyz:NVDA", "stocks"]] as const;
    expect(projectPerpCategories(categories)).toBe(projectPerpCategories(categories));
    expect(projectPerpCategories(categories).get("xyz:NVDA")).toBe("stocks");
    expect(projectPerpCategories([...categories])).not.toBe(projectPerpCategories(categories));

    const annotations = [{ coin: "xyz:NVDA", category: "stocks", displayName: "NVIDIA" }];
    expect(projectPerpAnnotations(annotations)).toBe(projectPerpAnnotations(annotations));
    expect(projectPerpAnnotations(annotations).get("xyz:NVDA")?.displayName).toBe("NVIDIA");
  });
});
