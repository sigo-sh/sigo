import { describe, expect, it, vi } from "vitest";

import { readDestinationPreTransferCheck } from "./PreTransferCheckReader";

const SENDER = "0x1234567890abcdef1234567890abcdef12345678" as const;
const DESTINATION = "0x00000000000000000000000000000000000000ff" as const;

describe("readDestinationPreTransferCheck", () => {
  it("请求形状逐字：user 是目的地、source 是发送方", async () => {
    const client = {
      preTransferCheck: vi.fn().mockResolvedValue({
        fee: "0.0",
        isSanctioned: false,
        userExists: true,
        userHasSentTx: true,
      }),
    };

    await readDestinationPreTransferCheck(client, {
      destination: DESTINATION,
      sender: SENDER,
    });

    expect(client.preTransferCheck).toHaveBeenCalledWith({
      user: DESTINATION,
      source: SENDER,
    });
  });

  it("解析出的费用是接口返回值，不是写死常量", async () => {
    const client = {
      preTransferCheck: vi.fn().mockResolvedValue({
        fee: "1.0",
        isSanctioned: false,
        userExists: false,
        userHasSentTx: false,
      }),
    };

    const check = await readDestinationPreTransferCheck(client, {
      destination: DESTINATION,
      sender: SENDER,
    });

    expect(check.feeUsdc?.toFixed()).toBe("1");
    expect(check.userExists).toBe(false);
    expect(check.userHasSentTx).toBe(false);
    expect(check.isSanctioned).toBe(false);
  });
});
