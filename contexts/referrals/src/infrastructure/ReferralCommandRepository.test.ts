import { ApiRequestError } from "@nktkas/hyperliquid";
import { describe, expect, it, vi } from "vitest";

import {
  ReferralCommandRepository,
  type ReferralExchangeClient,
} from "./ReferralCommandRepository";

function fakeClient(overrides: Partial<ReferralExchangeClient> = {}): ReferralExchangeClient {
  return {
    setReferrer: vi.fn().mockResolvedValue({}),
    registerReferrer: vi.fn().mockResolvedValue({}),
    claimRewards: vi.fn().mockResolvedValue({}),
    ...overrides,
  };
}

describe("ReferralCommandRepository", () => {
  it("三个动作成功都归一为 success，并带正确 code", async () => {
    const client = fakeClient();
    const repo = new ReferralCommandRepository(client);

    await expect(repo.setReferrer("ABC")).resolves.toEqual({ status: "success" });
    await expect(repo.registerReferrer("XYZ")).resolves.toEqual({ status: "success" });
    await expect(repo.claimRewards()).resolves.toEqual({ status: "success" });
    expect(client.setReferrer).toHaveBeenCalledWith({ code: "ABC" });
    expect(client.registerReferrer).toHaveBeenCalledWith({ code: "XYZ" });
  });

  it("HL 拒绝（ApiRequestError）透传原文", async () => {
    const rejected = new ApiRequestError({ status: "err", response: "No rewards to claim" });
    const repo = new ReferralCommandRepository(
      fakeClient({ claimRewards: vi.fn().mockRejectedValue(rejected) }),
    );

    await expect(repo.claimRewards()).resolves.toEqual({
      status: "error",
      error: "No rewards to claim",
    });
  });

  it("非 HL 异常取 message", async () => {
    const repo = new ReferralCommandRepository(
      fakeClient({ setReferrer: vi.fn().mockRejectedValue(new Error("network down")) }),
    );

    await expect(repo.setReferrer("ABC")).resolves.toEqual({
      status: "error",
      error: "network down",
    });
  });
});
