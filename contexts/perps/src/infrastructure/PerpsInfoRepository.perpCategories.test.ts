import type { InfoClient } from "@nktkas/hyperliquid";
import { describe, expect, it, vi } from "vitest";

import { PerpsInfoRepository } from "./PerpsInfoRepository";

describe("PerpsInfoRepository.getPerpCategories", () => {
  it("调用 perpCategories，并把合法值与脏值原样发布为 tuple 表（缓存单元，JSON 往返安全）", async () => {
    const perpCategories = vi.fn().mockResolvedValue([
      ["xyz:NVDA", "stocks"],
      ["flx:TSLA", "Equities"],
      ["nova:BTC", "Crypto"],
      ["rawr:BIGMENG", "BIG MEONG"],
    ]);
    const repository = new PerpsInfoRepository({ perpCategories } as unknown as InfoClient);

    const categories = await repository.getPerpCategories();

    expect(perpCategories).toHaveBeenCalledOnce();
    expect([...categories]).toEqual([
      ["xyz:NVDA", "stocks"],
      ["flx:TSLA", "Equities"],
      ["nova:BTC", "Crypto"],
      ["rawr:BIGMENG", "BIG MEONG"],
    ]);
  });
});
