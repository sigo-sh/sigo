import type { InfoClient } from "@nktkas/hyperliquid";
import { describe, expect, it, vi } from "vitest";

import { PerpsInfoRepository } from "./PerpsInfoRepository";

/**
 * 线格式取自 2026-09-06 testnet `POST /info {"type":"perpConciseAnnotations"}` 真实响应片段。
 * https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint/perpetuals
 */
describe("PerpsInfoRepository.getPerpAnnotations", () => {
  it("透传 category / displayName / keywords，三者各自缺省时不伪造", async () => {
    const perpConciseAnnotations = vi.fn().mockResolvedValue([
      ["xyz:NVDA", { category: "stocks", displayName: "NVDA", keywords: ["nvidia", "ai"] }],
      ["xyz:XYZ100", { category: "indices", displayName: "XYZ100", keywords: ["nasdaq", "qqq"] }],
      ["flx:NVDA", { category: "stocks" }],
    ]);
    const repository = new PerpsInfoRepository({
      perpConciseAnnotations,
    } as unknown as InfoClient);

    const annotations = await repository.getPerpAnnotations();

    expect(perpConciseAnnotations).toHaveBeenCalledOnce();
    expect(annotations).toEqual([
      { coin: "xyz:NVDA", category: "stocks", displayName: "NVDA", keywords: ["nvidia", "ai"] },
      {
        coin: "xyz:XYZ100",
        category: "indices",
        displayName: "XYZ100",
        keywords: ["nasdaq", "qqq"],
      },
      { coin: "flx:NVDA", category: "stocks" },
    ]);
  });

  it("空数组 / null / 非数组的 keywords 一律当缺省 —— 一行脏数据不许拖垮整张注解表", async () => {
    // SDK 只校验请求、不校验 `/info` 响应体 ⇒ 这三种脏值都可能真的到手上。
    const perpConciseAnnotations = vi.fn().mockResolvedValue([
      ["cfbx:TST", { category: "", keywords: [] }],
      ["aura:a2YY", { category: "test", keywords: null }],
      ["osrs:ETEST", { category: "stocks", displayName: "ETEST", keywords: "nvidia" }],
    ]);
    const repository = new PerpsInfoRepository({
      perpConciseAnnotations,
    } as unknown as InfoClient);

    const annotations = await repository.getPerpAnnotations();

    expect(annotations).toEqual([
      { coin: "cfbx:TST", category: "" },
      { coin: "aura:a2YY", category: "test" },
      { coin: "osrs:ETEST", category: "stocks", displayName: "ETEST" },
    ]);
    expect(annotations.some((a) => "keywords" in a)).toBe(false);
  });
});
