import { ApiRequestError } from "@nktkas/hyperliquid";
import { describe, expect, it, vi } from "vitest";

import { cancelChaseLeg } from "./chaseCancel";
import type { ChaseLeg } from "./ChaseRunner";

const leg: ChaseLeg = {
  cloid: "0x00000000000000000000000000000001",
  oid: 101,
  price: "2000",
  size: "0.25",
};

describe("cancelChaseLeg", () => {
  it("订单已不存在时幂等成功，不再等待可能永远 unknownOid 的查询", async () => {
    const waitForTerminal = vi.fn();
    await expect(
      cancelChaseLeg({
        leg,
        cancel: vi
          .fn()
          .mockRejectedValue(new Error("Order was never placed, already canceled, or filled")),
        waitForTerminal,
      }),
    ).resolves.toEqual({ remainingSize: "0.25" });
    expect(waitForTerminal).not.toHaveBeenCalled();
  });

  it("SDK 真实 ApiRequestError（带 bulk-error 前缀，SIGLA-1316）同样幂等成功", async () => {
    const waitForTerminal = vi.fn();
    const error = new ApiRequestError(
      {
        status: "ok",
        response: {
          type: "cancel",
          data: {
            statuses: [{ error: "Order was never placed, already canceled, or filled. asset=5" }],
          },
        },
      },
      "cancel 0: Order was never placed, already canceled, or filled. asset=5",
    );
    await expect(
      cancelChaseLeg({ leg, cancel: vi.fn().mockRejectedValue(error), waitForTerminal }),
    ).resolves.toEqual({ remainingSize: "0.25" });
    expect(waitForTerminal).not.toHaveBeenCalled();
  });

  it("正常 cancel 后等待权威终态", async () => {
    const waitForTerminal = vi.fn().mockResolvedValue({ remainingSize: "0.1" });
    await expect(
      cancelChaseLeg({ leg, cancel: vi.fn().mockResolvedValue(undefined), waitForTerminal }),
    ).resolves.toEqual({ remainingSize: "0.1" });
    expect(waitForTerminal).toHaveBeenCalledOnce();
  });
});
