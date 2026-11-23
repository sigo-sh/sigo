import { describe, expect, it, vi } from "vitest";

import type { Address, Cloid } from "@sigla/shared-kernel";

import { SpotOrderSession } from "../../domain/order/SpotOrderSession";
import { cancelSpotChaseLeg, createSpotChaseUnknownResolver } from "./spotChaseAuthority";

const address = "0x0000000000000000000000000000000000000001" as Address;
const cloid = "0x00000000000000000000000000000001" as Cloid;

function session() {
  const value = new SpotOrderSession({ cloidGen: { next: () => cloid } });
  value.register("HYPE/USDC", cloid);
  return value;
}

describe("Spot Chase 权威订单状态", () => {
  it("unknown reconcile 为 open 时恢复原腿", async () => {
    const orderSession = session();
    const resolver = createSpotChaseUnknownResolver({
      address,
      session: orderSession,
      read: vi.fn().mockResolvedValue({
        status: "existing",
        orderStatus: "open",
        oid: 42,
        remainingSize: "1",
      }),
    });

    await expect(resolver.resolve({} as never, cloid)).resolves.toEqual({
      status: "open",
      oid: 42,
    });
    expect(orderSession.get(cloid)).toMatchObject({ status: "open", oid: 42 });
  });

  it("cancel 已不存在仍读取权威 terminal remaining", async () => {
    const read = vi.fn().mockResolvedValue({
      status: "existing",
      orderStatus: "filled",
      oid: 42,
      remainingSize: "0.25",
    });
    await expect(
      cancelSpotChaseLeg({
        address,
        cloid,
        fallbackRemainingSize: "1",
        read,
        cancel: vi.fn().mockRejectedValue(new Error("Order does not exist")),
      }),
    ).resolves.toEqual({ remainingSize: "0.25" });
    expect(read).toHaveBeenCalledWith(address, cloid);
  });

  it("cancel 已不存在且 authority unknown 时按幂等成功", async () => {
    await expect(
      cancelSpotChaseLeg({
        address,
        cloid,
        fallbackRemainingSize: "0.75",
        read: vi.fn().mockResolvedValue({ status: "unknown" }),
        cancel: vi.fn().mockRejectedValue(new Error("Order does not exist")),
      }),
    ).resolves.toEqual({ remainingSize: "0.75" });
  });
});
