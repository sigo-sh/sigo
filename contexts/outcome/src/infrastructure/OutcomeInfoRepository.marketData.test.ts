import type { InfoClient } from "@nktkas/hyperliquid";
import { describe, expect, it, vi } from "vitest";

import { isOutcomeCoin } from "../domain/entities/OutcomeQuestion";
import { OutcomeInfoRepository } from "./OutcomeInfoRepository";

describe("OutcomeInfoRepository 实时市场数据（SIGLA-1153）", () => {
  it("只留 outcome coin（#<n>），不依赖 meta、不发 outcomeMeta 请求", async () => {
    const outcomeMeta = vi.fn();
    const infoClient = {
      outcomeMeta,
      allMids: async () => ({ BTC: "1", "@1": "2", "#10": "0.4", "#11": "0.6", "xyz:A": "3" }),
      spotMetaAndAssetCtxs: async () => [
        {},
        [
          { coin: "@1", dayNtlVlm: "9", circulatingSupply: "1", markPx: "1" },
          { coin: "#10", dayNtlVlm: "5", circulatingSupply: "7", markPx: "0.4", midPx: "x" },
        ],
      ],
    } as unknown as InfoClient;

    const dto = await new OutcomeInfoRepository(infoClient).getOutcomeMarketDataDto();

    expect(dto.mids).toEqual({ "#10": "0.4", "#11": "0.6" });
    expect(dto.assetCtxs).toEqual([
      { coin: "#10", dayNtlVlm: "5", circulatingSupply: "7", markPx: "0.4" },
    ]);
    expect(outcomeMeta).not.toHaveBeenCalled();
  });

  it("isOutcomeCoin 只认 # + 数字", () => {
    expect(["#0", "#102360", "#10"].every(isOutcomeCoin)).toBe(true);
    expect(["BTC", "@1", "xyz:#1", "#", "#1a", "PURR/USDC"].some(isOutcomeCoin)).toBe(false);
  });
});
