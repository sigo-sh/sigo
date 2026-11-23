import { describe, expect, it } from "vitest";

import type { ChartDrawingMarketIdentity, SerializedChartDrawings } from "./chartDrawingState";
import {
  chartDrawingStorageKey,
  createMobileChartDrawingStorage,
  type MobileDrawingStringStorage,
} from "./mobileChartDrawingStorage";

const ethPerp: ChartDrawingMarketIdentity = {
  network: "testnet",
  kind: "perp",
  identifier: "ETH",
};

const ethDrawings: SerializedChartDrawings = {
  symbol: "ETH",
  sources: [
    [
      "trend-eth",
      { id: "trend-eth", ownerSource: "ETH", state: { name: "Trend Line" }, symbol: "ETH" },
    ],
  ],
  groups: [],
};

function memoryStorage(): MobileDrawingStringStorage & { readonly values: Map<string, string> } {
  const values = new Map<string, string>();
  return {
    values,
    getItem: async (key) => values.get(key) ?? null,
    setItem: async (key, value) => {
      values.set(key, value);
    },
  };
}

describe("mobile chart drawing storage", () => {
  it("按 network、market kind 与 canonical identifier 分桶保存和恢复", async () => {
    const backend = memoryStorage();
    const storage = createMobileChartDrawingStorage(backend);
    const solPerp = { ...ethPerp, identifier: "SOL" };
    const ethSpot = { ...ethPerp, kind: "spot" as const };
    const mainnetEth = { ...ethPerp, network: "mainnet" as const };

    await storage.save(ethPerp, ethDrawings);

    await expect(storage.load(ethPerp)).resolves.toEqual(ethDrawings);
    await expect(storage.load(solPerp)).resolves.toBeUndefined();
    await expect(storage.load(ethSpot)).resolves.toBeUndefined();
    await expect(storage.load(mainnetEth)).resolves.toBeUndefined();
    expect([...backend.values.keys()]).toEqual([chartDrawingStorageKey(ethPerp)]);
  });

  it("拒绝旧版本、identity 不匹配与损坏 drawing 内容，之后仍可覆盖保存", async () => {
    const backend = memoryStorage();
    const storage = createMobileChartDrawingStorage(backend);
    const key = chartDrawingStorageKey(ethPerp);
    const invalidPayloads = [
      JSON.stringify({ version: 0, market: ethPerp, drawings: ethDrawings }),
      JSON.stringify({
        version: 1,
        market: { ...ethPerp, identifier: "SOL" },
        drawings: ethDrawings,
      }),
      JSON.stringify({
        version: 1,
        market: ethPerp,
        drawings: { sources: [["trend-eth", 1]], groups: [] },
      }),
      JSON.stringify({
        version: 1,
        market: ethPerp,
        drawings: { sources: [["trend-eth", null]], groups: [] },
      }),
      "{not-json",
    ];

    for (const invalid of invalidPayloads) {
      backend.values.set(key, invalid);
      await expect(storage.load(ethPerp)).resolves.toBeUndefined();
    }

    await storage.save(ethPerp, ethDrawings);
    await expect(storage.load(ethPerp)).resolves.toEqual(ethDrawings);
  });

  it("存储读写不可用时 fail-safe，图表调用方可继续工作", async () => {
    const unavailable: MobileDrawingStringStorage = {
      getItem: async () => Promise.reject(new Error("read unavailable")),
      setItem: async () => Promise.reject(new Error("write unavailable")),
    };
    const storage = createMobileChartDrawingStorage(unavailable);

    await expect(storage.load(ethPerp)).resolves.toBeUndefined();
    await expect(storage.save(ethPerp, ethDrawings)).resolves.toBe(false);
    await expect(storage.clear(ethPerp)).resolves.toBe(false);
  });

  it("清空只把当前 market 原子覆盖为空存档", async () => {
    const backend = memoryStorage();
    const storage = createMobileChartDrawingStorage(backend);
    const solPerp = { ...ethPerp, identifier: "SOL" };
    await storage.save(ethPerp, ethDrawings);
    await storage.save(solPerp, { ...ethDrawings, symbol: "SOL" });

    await expect(storage.clear(ethPerp)).resolves.toBe(true);
    await expect(storage.load(ethPerp)).resolves.toEqual({ sources: [], groups: [] });
    await expect(storage.load(solPerp)).resolves.toMatchObject({ symbol: "SOL" });
  });
});
