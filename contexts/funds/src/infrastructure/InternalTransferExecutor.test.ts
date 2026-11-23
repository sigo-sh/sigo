import { describe, expect, it, vi } from "vitest";

import { isAmbiguousUserSignedWrite } from "@sigla/shared-kernel";

import { executeInternalTransfer, type InternalTransferExchange } from "./InternalTransferExecutor";

function makeExchange(): {
  readonly exchange: InternalTransferExchange;
  readonly usdClassTransfer: ReturnType<typeof vi.fn>;
} {
  const usdClassTransfer = vi.fn().mockResolvedValue({ status: "ok" });
  return { exchange: { usdClassTransfer }, usdClassTransfer };
}

describe("executeInternalTransfer", () => {
  it("Spot→Perps 使用 Spot 可用余额并映射 toPerp=true", async () => {
    const { exchange, usdClassTransfer } = makeExchange();

    await expect(
      executeInternalTransfer({
        exchange,
        direction: "spot-to-perps",
        amountUsdc: "12.3456789",
        balances: { spotAvailableUsdc: "20", perpsWithdrawableUsdc: "1" },
      }),
    ).resolves.toEqual({ amountUsdc: "12.345678", direction: "spot-to-perps" });
    expect(usdClassTransfer).toHaveBeenCalledWith({ amount: "12.345678", toPerp: true });
  });

  it("Perps→Spot 使用 Perps 可划余额并映射 toPerp=false", async () => {
    const { exchange, usdClassTransfer } = makeExchange();

    await executeInternalTransfer({
      exchange,
      direction: "perps-to-spot",
      amountUsdc: "3",
      balances: { spotAvailableUsdc: "100", perpsWithdrawableUsdc: "4" },
    });
    expect(usdClassTransfer).toHaveBeenCalledWith({ amount: "3", toPerp: false });
  });

  it("超过当前方向来源余额时不发 action", async () => {
    const { exchange, usdClassTransfer } = makeExchange();

    await expect(
      executeInternalTransfer({
        exchange,
        direction: "perps-to-spot",
        amountUsdc: "5",
        balances: { spotAvailableUsdc: "100", perpsWithdrawableUsdc: "4" },
      }),
    ).rejects.toThrow("exceeds available balance");
    expect(usdClassTransfer).not.toHaveBeenCalled();
  });

  it("Exchange API 失败时标注落地口径并保留原错误为 cause", async () => {
    const failure = Object.assign(new Error("Insufficient balance"), {
      name: "ApiRequestError",
      response: { status: "err", response: "Insufficient balance" },
    });
    const exchange: InternalTransferExchange = {
      usdClassTransfer: vi.fn().mockRejectedValue(failure),
    };

    await expect(
      executeInternalTransfer({
        exchange,
        direction: "spot-to-perps",
        amountUsdc: "2",
        balances: { spotAvailableUsdc: "10", perpsWithdrawableUsdc: "10" },
      }),
    ).rejects.toMatchObject({ kind: "rejected", cause: failure });
  });

  it("超时 / 断线 = ambiguous（结果未确认，壳据此禁一键重发）", async () => {
    const exchange: InternalTransferExchange = {
      usdClassTransfer: vi.fn().mockRejectedValue(new TypeError("fetch failed")),
    };

    const error = await executeInternalTransfer({
      exchange,
      direction: "spot-to-perps",
      amountUsdc: "2",
      balances: { spotAvailableUsdc: "10", perpsWithdrawableUsdc: "10" },
    }).catch((e: unknown) => e);

    expect(isAmbiguousUserSignedWrite(error)).toBe(true);
  });
});
