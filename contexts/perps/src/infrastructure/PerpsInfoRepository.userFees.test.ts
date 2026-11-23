import type { InfoClient } from "@nktkas/hyperliquid";
import { describe, expect, it, vi } from "vitest";

import type { Address } from "@sigla/shared-kernel";

import { PerpsInfoRepository } from "./PerpsInfoRepository";

describe("PerpsInfoRepository.getUserFees", () => {
  it("保留 dailyUserVlm 协议字段，perps / spot 费率叠加 referral 折扣", async () => {
    const userFees = vi.fn().mockResolvedValue({
      dailyUserVlm: [
        {
          date: "2026-08-22",
          exchange: "100.01",
          userAdd: "20.02",
          userCross: "30.03",
        },
      ],
      userCrossRate: "0.00045",
      userAddRate: "0.00015",
      userSpotCrossRate: "0.0007",
      userSpotAddRate: "0.0004",
      activeReferralDiscount: "0.04",
    });
    const repository = new PerpsInfoRepository({ userFees } as unknown as InfoClient);
    const address = "0x0000000000000000000000000000000000000000" as Address;

    await expect(repository.getUserFees(address)).resolves.toEqual({
      dailyUserVlm: [
        {
          date: "2026-08-22",
          exchange: "100.01",
          userAdd: "20.02",
          userCross: "30.03",
        },
      ],
      takerRate: "0.000432",
      makerRate: "0.000144",
      spotTakerRate: "0.000672",
      spotMakerRate: "0.000384",
      activeReferralDiscount: "0.04",
    });
    expect(userFees).toHaveBeenCalledWith({ user: address });
  });
});
